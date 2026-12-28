require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { PrismaClient } = require('@prisma/client');
const http = require('http');
const { Server } = require('socket.io');
const {
  sendProblem, ensureEnterpriseSeed, registerEnterpriseRoutes, receivePurchaseOrder
} = require('./enterpriseRoutes');
const { ensureCityFleet } = require('./cityFleet');

const app = express();
const prisma = new PrismaClient();
// Sipariş takibi simülasyon saatini gösterir: etap açılış/yola çıkış ve sipariş teslim anlarının
// simülasyon zamanı her yazma noktasında ayrı ayrı değil, burada tek yerden doldurulur.
prisma.$use(async (params, next) => {
  // Aynı istemcinin etkileşimli transaction sorguları da bu middleware'den geçer.
  const { model, action, args } = params;
  if (model === 'AuditLog' || model === 'NotificationLog' || model === 'PurchaseOrder') {
    const creating = action === 'upsert' ? args.create : ['create', 'createMany'].includes(action) ? args.data : null;
    const field = model === 'PurchaseOrder' ? 'createdSimAt' : 'simAt';
    for (const row of Array.isArray(creating) ? creating : [creating]) {
      if (row) row[field] ??= ctx.simNow();
      if (row && model === 'AuditLog') row.username ??= ctx.requestUser.getStore()?.username ?? null;
    }
    // Kabul işlemleri receivedAt'e gerçek zamanı yazar. Geçmiş kayıtların saatini değiştirme.
    if (model === 'PurchaseOrder') {
      const update = action === 'upsert' ? args.update : ['update', 'updateMany'].includes(action) ? args.data : null;
      if (update?.receivedAt !== undefined && update.receivedSimAt === undefined) {
        const value = update.receivedAt;
        update.receivedSimAt = (value && typeof value === 'object' && 'set' in value ? value.set : value) == null ? null : ctx.simNow();
      }
    }
  }
  if (ctx.simClockMs != null) {
    const stamp = (data) => {
      if (!data || typeof data !== 'object') return;
      if (params.model === 'Delivery') {
        if (params.action === 'create' && data.createdSimAt === undefined) data.createdSimAt = ctx.simNow();
        if (data.status === 'Yolda' && data.departedSimAt === undefined) data.departedSimAt = ctx.simNow();
      }
      if (params.model === 'CustomerOrder') {
        if (params.action === 'create' && data.simAt === undefined) data.simAt = ctx.simNow();
        if (data.deliveredAt && data.deliveredSimAt === undefined) data.deliveredSimAt = ctx.simNow();
      }
    };
    if (['create', 'update', 'updateMany'].includes(params.action)) stamp(params.args?.data);
  }
  return next(params);
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

const ctx = { app, prisma, server, io };

app.use(cors());
app.use(express.json());

// Sıra önemlidir: sonraki modüller öncekilerin ctx'e koyduğu yardımcıları kullanır
require('./server/constants').register(ctx);
require('./server/geo').register(ctx);
require('./server/auth').register(ctx);
require('./server/publicTrack').registerPublic(ctx); // müşteri bağlantısı: oturum istemez, imzalı anahtar ister
app.use('/api', ctx.requireSession);
require('./server/simClock').register(ctx);
require('./server/deliveryPromise').register(ctx);
require('./server/weather').register(ctx);
require('./server/routing').register(ctx);
require('./server/droneBattery').register(ctx);
require('./server/droneOrders').register(ctx);
require('./server/coldChain').register(ctx);
require('./server/driverHours').register(ctx);
require('./server/transfers').register(ctx);
require('./server/dispatch').register(ctx);
require('./server/breakdown').register(ctx);
require('./server/catalogRoutes').register(ctx);
require('./server/optimizationRoutes').register(ctx);
require('./server/dailyReport').register(ctx);
require('./server/orderRoutes').register(ctx);
require('./server/schedule').register(ctx);
require('./server/profit').register(ctx);
require('./server/rackHeat').register(ctx);
require('./server/automation').register(ctx);
require('./server/vanDispatch').register(ctx);
require('./server/worker').register(ctx);

io.use(async (socket, next) => {
  try {
    const user = await ctx.userFromToken(socket.handshake.auth?.token);
    if (!user) return next(new Error('unauthorized'));
    // Oturum bitince canlı yayın da kesilir
    const timer = setTimeout(() => socket.disconnect(true), Math.max(0, user.exp * 1000 - Date.now()));
    socket.on('disconnect', () => clearTimeout(timer));
    next();
  } catch (error) {
    next(new Error('unavailable'));
  }
});

io.on('connection', async (socket) => {
  // İstemci sayfayı yenilese bile yoldaki araçların rotalarını hemen geri çizdir
  try {
    const activeDeliveries = await prisma.delivery.findMany({ where: { status: 'Yolda' }, include: { vehicle: true } });
    activeDeliveries.forEach(delivery => {
      if (delivery.routeJson) {
        const coordinates = JSON.parse(delivery.routeJson);
        const routeLatLons = coordinates.map(c => [c[1], c[0]]);
        socket.emit('route_started', { vehicleId: delivery.vehicleId, route: routeLatLons, isFlight: delivery.isFlight, isDrone: delivery.vehicle.type === 'DRONE', isVan: delivery.vehicle.type === 'VAN' });
      }
    });
  } catch(err) {
    console.error('Socket bağlantı hatası:', err.message);
  }

  socket.on('disconnect', () => {});
});

// Kurumsal ERP, Stok Hareket Defteri, Tedarikçi/PO, FEFO, Uçtan Uca Sipariş ve Raporlama Rotalarını Kaydet
registerEnterpriseRoutes(app, { prisma, io, authenticateToken: ctx.authenticateToken, authorizeAdmin: ctx.authorizeAdmin, toPositiveInt: ctx.toPositiveInt, tryLaunchDroneDelivery: ctx.tryLaunchDroneDelivery, tryLaunchHubDelivery: ctx.tryLaunchHubDelivery, simNow: ctx.simNow, promiseFor: ctx.promiseFor, customerNotification: ctx.customerNotification, distance: ctx.calculateHaversineDistance, orderSourceId: ctx.orderSourceId });

// Araç bakım planı ve talebe göre stok yenileme modülleri (kendi zamanlayıcılarıyla çalışır)
const moduleContext = {
  app, prisma, io, simNow: ctx.simNow, simHoursPerTick: ctx.simHoursPerTick, getSimulationSpeed: () => ctx.simulationSpeed, automationState: ctx.automationState,
  authenticateToken: ctx.authenticateToken, authorizeAdmin: ctx.authorizeAdmin, sendProblem, toPositiveInt: ctx.toPositiveInt, calculateHaversineDistance: ctx.calculateHaversineDistance, triggerBreakdown: ctx.triggerBreakdown, receivePurchaseOrder,
  withWorkerPaused: ctx.withWorkerPaused, transferBreakdown: ctx.transferBreakdown, nearestCityName: ctx.nearestCityName, locativeName: ctx.locativeName, customerNotification: ctx.customerNotification, simStampLabel: ctx.simStampLabel,
  plannedWindowArrival: ctx.plannedWindowArrival, TRUCK_AVG_SPEED_KMH: ctx.TRUCK_AVG_SPEED_KMH,
  setPauseRuntime(vehicleId, hours) {
    ctx.driverRuntime.set(vehicleId, { idleH: 0, restRemainingH: hours });
    ctx.driverLastPersistAt.set(vehicleId, Date.now());
  }
};
const incidents = require('./incidents').register(moduleContext);
ctx.incidents = incidents;
require('./fleetMaintenance').register(moduleContext);
require('./replenishment').register(moduleContext);
// Talep tahmini ve depolar arası transfer önerileri
require('./forecast').register({ ...moduleContext, executeTransfer: ctx.executeTransfer });
// Gece 00:00 (gerçek saat) yedek ve geçmiş temizleme
require('./backupArchive').register({ ...moduleContext, buildDailyReport: ctx.buildDailyReport });

const PORT = process.env.PORT || 5000;
if (require.main === module) {
  server.listen(PORT, async () => {
    console.log(`Sunucu ${PORT} portunda çalışıyor...`);
    try {
      await ctx.initSimClock();
      await ctx.droneOrders.load();
      await ensureEnterpriseSeed(prisma);
      await ensureCityFleet(prisma);
      await ctx.refreshCityTopology();
      await ctx.loadDroneBatteryState();
      await ctx.emitDriverHours();
    } catch (err) {
      console.warn("Başlangıç senkronizasyonu uyarısı:", err.message);
    }
  });

  let isShuttingDown = false;
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    clearInterval(ctx.droneBatteryPersistenceTimer);
    clearInterval(ctx.vanDispatchTimer);
    const timeout = new Promise(resolve => setTimeout(resolve, 2000));
    try { await require('./server/droneFlight').kapat(); }
    catch (err) { console.error('[DRONE FLIGHT] Kapanış hatası:', err.message); }
    try {
      await Promise.race([ctx.persistDroneBatteries([], true), timeout]);
    } catch (err) {
      console.error('[DRONE BATTERY] Kapanis yazma hatasi:', err.message);
    }
    try { await prisma.$disconnect(); } catch (err) { console.error('Prisma kapanis hatasi:', err.message); }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 100);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { app, prisma, executeTransfer: ctx.executeTransfer, toPositiveInt: ctx.toPositiveInt };
