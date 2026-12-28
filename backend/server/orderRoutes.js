// Sipariş, takip ve sürücü teslimat uçları

const { orderBarcode, canSign, proofProblem } = require('../accessRules');
const { evaluateOtif, recentForOtif } = require('../orderRules');
const { sendProblem } = require('../enterpriseRoutes');

function register(ctx) {
  const {
    app, prisma, io, TRUCK_AVG_SPEED_KMH, VEHICLE_SPEED_KMH, calculateHaversineDistance, isRoadVehicle,
    simNow, formatSimTime, simStampLabel, deliveryWindow, nextWindowTime, promiseLabel,
    customerNotification, driverRuntime, promiseOf
  } = ctx;

  // Müşteri Siparişleri Listesi
  // Genel bakış yalnızca sayıları kullanır; tüm siparişleri (yüzlerce KB) her yenilemede çekmesin
  app.get('/api/customer-orders/summary', async (req, res) => {
    try {
      const [open, dispatching] = await Promise.all([
        prisma.customerOrder.count({ where: { status: { not: 'TESLIM_EDILDI' } } }),
        prisma.customerOrder.count({ where: { status: 'DAGITIMDA' } })
      ]);
      res.json({ open, dispatching });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });
  app.get('/api/customer-orders', async (req, res) => {
    try {
      const orders = await prisma.customerOrder.findMany({
        include: { customer: true }
      });
      const enrichedOrders = orders.map(o => {
        let warehouseId = null;
        let warehouseName = null;
        let items = [];
        try {
          if (o.itemsJson) {
            items = JSON.parse(o.itemsJson);
            if (items.length > 0 && items[0].warehouseId) {
              warehouseId = items[0].warehouseId;
              warehouseName = items[0].warehouseName;
            }
          }
        } catch {}
        return {
          ...o,
          signatureData: undefined, // görsel yalnızca sipariş takibinde gönderilir
          warehouseId,
          warehouseName,
          itemsCount: items.length
        };
      });
      res.json(enrichedOrders);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Kimlik doğrulamasız müşteri takip uçları: yalnızca teslimat için gerekli alanları döndürür.
  async function buildTracking(orderNumber) {
    try {
      const order = (await prisma.customerOrder.findMany({ where: { orderNumber: { not: null } }, include: { customer: true } }))
        .find(candidate => String(candidate.orderNumber).toLowerCase() === orderNumber.toLowerCase());
      if (!order) return null;

      // Aracın geçmiş görevleri karışmasın: aktarma etapları (orderId) + atanan aracın bu siparişten sonra başlayan ilk görevi
      const orderLegs = await prisma.delivery.findMany({ where: { orderId: order.id }, include: { vehicle: true, warehouse: true }, orderBy: { id: 'asc' } });
      const vehicleMission = order.assignedVehicleId ? await prisma.delivery.findFirst({
        where: { vehicleId: order.assignedVehicleId, orderId: null, createdAt: { gte: new Date(new Date(orderLegs.at(-1)?.arrivedAt || order.createdAt).getTime() - 2000) } },
        include: { vehicle: true, warehouse: true }, orderBy: { id: 'asc' }
      }) : null;
      const deliveries = [...orderLegs, ...(vehicleMission ? [vehicleMission] : [])];
      const ownRoadStop = deliveries.find(d => d.customerId && isRoadVehicle(d.vehicle));
      const truckTripStops = ownRoadStop ? await prisma.delivery.findMany({
        where: { vehicleId: ownRoadStop.vehicleId, customerId: { not: null }, createdAt: { gte: new Date(ownRoadStop.createdAt.getTime() - 10000), lte: new Date(ownRoadStop.createdAt.getTime() + 10000) } },
        orderBy: { id: 'asc' }, select: { id: true, departedSimAt: true, status: true }
      }) : [];
      let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {}
      const originDelivery = deliveries.find(d => d.sourceId) || deliveries[0];
      const fallbackWhId = originDelivery?.warehouse?.isHub ? null : originDelivery?.warehouseId;
      const originId = Number(items[0]?.warehouseId || originDelivery?.sourceId || fallbackWhId);
      const origin = originId ? await prisma.warehouse.findUnique({ where: { id: originId }, select: { name: true, latitude: true, longitude: true } }) : null;
      const active = deliveries.find(d => d.status === 'Yolda' || d.status === 'Sırada') || deliveries[deliveries.length - 1] || null;
      const activeVehicle = active?.vehicle || (order.assignedVehicleId ? await prisma.vehicle.findUnique({ where: { id: order.assignedVehicleId } }) : null);
      const transferLeg = deliveries.find(d => d.orderId && !d.customerId && d.vehicle.type !== 'DRONE') || null;
      const transfer = Boolean(transferLeg);
      const isHubTransfer = Boolean(transferLeg?.warehouse?.isHub);
      const channel = activeVehicle?.type === 'DRONE'
        ? 'drone'
        : activeVehicle?.type === 'VAN'
          ? 'transit'
          : transfer
            ? 'aktarma'
            : activeVehicle
              ? 'kamyon'
              : null;
      let route = null;
      if (active?.routeJson) { try { route = JSON.parse(active.routeJson).map(([lng, lat]) => [lat, lng]); } catch {} }
      const delivered = order.status === 'TESLIM_EDILDI' || Boolean(order.deliveredAt);
      const progressPct = delivered ? 100 : active?.totalSteps ? Math.max(0, Math.min(100, Math.round((active.currentStep / active.totalSteps) * 100))) : 0;
      const remainingSteps = active && active.status !== 'Tamamlandı' ? Math.max(0, (active.totalSteps || 0) - (active.currentStep || 0)) : 0;
      const remainingKm = active ? Number(active.distanceKm || 0) * remainingSteps / Math.max(1, active.totalSteps || 1) : 0;
      // Tüm araçlar türünün ortalama hızıyla simülasyon saatine göre ilerler; gerçek dakika = sim dakika / hız
      const legSpeedKmh = VEHICLE_SPEED_KMH[active?.vehicle?.type] || TRUCK_AVG_SPEED_KMH;
      const remainingSimH = remainingKm / legSpeedKmh + (active?.vehicle?.restType === 'OLAY'
        ? driverRuntime.get(active.vehicleId)?.restRemainingH ?? active.vehicle.restRemainingH : 0);
      const now = simNow();
      const rawEta = new Date(now.getTime() + remainingSimH * 3600000);
      const eta = delivered || !active ? null : active.customerId && isRoadVehicle(active.vehicle)
        ? nextWindowTime(rawEta, deliveryWindow(active)) : rawEta;
      const etaMinutes = !eta || ctx.simulationSpeed === 0 ? null : Math.max(1, Math.ceil((eta - now) / 60000 / ctx.simulationSpeed));
      const etaSim = eta ? simStampLabel(eta) : null;
      const notificationRows = await prisma.notificationLog.findMany({ where: { orderId: order.id, channel: 'SMS' }, orderBy: { id: 'asc' } });
      const stop = deliveries.find(d => d.customerId) || null;
      const stopWindow = stop && deliveryWindow(stop);
      const arrived = stop?.arrivedSimAt ?? stop?.arrivedAt;
      const checkAt = arrived ?? simNow();
      const inWindow = nextWindowTime(checkAt, stopWindow) === checkAt;
      const windowStatus = !stop ? null : arrived ? (inWindow ? 'ZAMANINDA' : 'GEC') : (inWindow ? null : 'BEKLIYOR');
      const returnRequest = await prisma.returnRequest.findFirst({ where: { orderId: order.id, status: { not: 'IPTAL' } }, orderBy: { id: 'desc' } });
      // Zaman çizelgesi simülasyon saatiyle: alanlar yoksa (eski kayıtlar) saat gösterilmez
      const ownStop = deliveries.find(d => d.customerId && d.orderId === order.id) || null;
      const firstDeparture = truckTripStops[0]?.departedSimAt || deliveries.find(d => d.departedSimAt)?.departedSimAt || null;
      const transferAt = transferLeg?.arrivedSimAt || null;
      const deliveredSimAt = order.deliveredSimAt || ownStop?.arrivedSimAt || null;
      const timeline = [
        { key: 'received', label: 'Sipariş alındı', at: order.simAt, done: true },
        { key: 'preparing', label: 'Hazırlanıyor', at: order.status !== 'BEKLIYOR' ? (deliveries[0]?.createdSimAt || null) : null, done: order.status !== 'BEKLIYOR' },
        ...(transfer
          ? [isHubTransfer
              ? { key: 'hub', label: 'Dağıtım merkezinde', at: transferAt, done: Boolean(transferAt) || Boolean(deliveries.some(d => d.customerId || d.vehicle?.type === 'DRONE')) }
              : { key: 'transfer', label: 'Aktarma merkezinde', at: transferAt, done: Boolean(transferAt) || Boolean(active?.orderId) }]
          : []),
        ...(ownRoadStop ? [{ key: 'loaded', label: ownRoadStop.vehicle.type === 'VAN' ? 'Transite yüklendi' : 'Kamyona yüklendi', at: ownStop?.createdSimAt || null, done: true }] : []),
        { key: 'departed', label: 'Yola çıktı', at: firstDeparture, done: Boolean(firstDeparture) || delivered },
        { key: 'delivered', label: 'Teslim edildi', at: deliveredSimAt, done: delivered }
      ].map(step => ({ ...step, time: step.at ? simStampLabel(step.at) : null }));
      return {
        orderNumber: order.orderNumber, status: order.status, workflowStage: order.workflowStage,
        createdAt: order.createdAt, deliveredAt: order.deliveredAt,
        promisedSimAt: order.promisedSimAt, promisedLabel: promiseLabel(order.promisedSimAt),
        deliveredSimAt, deliveredSim: deliveredSimAt ? simStampLabel(deliveredSimAt) : null,
        proof: order.signatureData ? { signatureData: order.signatureData, recipientName: order.recipientName, signedBy: order.signedBy } : null,
        customer: { name: order.customer.name, latitude: order.customer.latitude, longitude: order.customer.longitude },
        origin: origin ? { warehouseName: origin.name, latitude: origin.latitude, longitude: origin.longitude } : null,
        channel, vehicle: activeVehicle ? { plate: activeVehicle.plate, type: activeVehicle.type, latitude: activeVehicle.latitude, longitude: activeVehicle.longitude } : null,
        progressPct, etaMinutes, etaSim, route, timeline,
        notifications: notificationRows.map(n => ({ simAt: n.simAt, time: formatSimTime(n.simAt || n.createdAt), type: n.subject, message: n.message })),
        window: stopWindow ? { start: `${String(Math.floor(stopWindow.windowStart / 60)).padStart(2, '0')}:${String(stopWindow.windowStart % 60).padStart(2, '0')}`, end: `${String(Math.floor(stopWindow.windowEnd / 60)).padStart(2, '0')}:${String(stopWindow.windowEnd % 60).padStart(2, '0')}` } : null,
        plannedArrival: stop?.plannedArrivalAt ? simStampLabel(stop.plannedArrivalAt) : null,
        arrivedSim: stop?.arrivedSimAt ? formatSimTime(stop.arrivedSimAt) : null,
        windowStatus,
        returnRequest: returnRequest ? { returnNumber: returnRequest.returnNumber, status: returnRequest.status, reason: returnRequest.reason, pickedUpAt: returnRequest.pickedUpAt, receivedAt: returnRequest.receivedAt } : null,
        truckRoute: truckTripStops.length ? (() => {
          return { plate: ownRoadStop?.vehicle?.plate || activeVehicle?.plate || null, stopIndex: Math.max(0, truckTripStops.findIndex(d => d.id === ownRoadStop?.id)), totalStops: truckTripStops.length,
            // Bitmiş duraklar sayılmaz: müşterinin önünde gerçekten kalan durak
            stopsAhead: truckTripStops.filter(d => d.id < ownRoadStop.id && d.status !== 'Tamamlandı').length };
        })() : null
      };
    } catch (error) {
      throw error;
    }
  }

  Object.assign(ctx, { buildTracking });
  require('./publicTrack').register(ctx);
  app.get('/api/track/:orderNumber', async (req, res) => {
    try {
      const tracking = await buildTracking(String(req.params.orderNumber || '').trim());
      if (!tracking) return res.status(404).json({ error: 'Sipariş bulunamadı.' });
      return res.json(tracking);
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });


  app.get('/api/track-recent', async (req, res) => {
    try {
      const orders = await prisma.customerOrder.findMany({ orderBy: { createdAt: 'desc' }, take: 8, include: { customer: true } });
      res.json(orders.map(o => ({ orderNumber: o.orderNumber, customerName: o.customer.name, status: o.status, createdAt: o.createdAt })));
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // SÜRÜCÜ MOBİL PANELİ (Driver Mobile App API - Sürücüye Atanmış Araç İlişkili)
  // 1. Sürücüye Atanmış Aktif Görev ve Dağıtım Listesi
  const distanceToCustomer = (vehicle, customer) => calculateHaversineDistance(vehicle.latitude, vehicle.longitude, customer.latitude, customer.longitude);

  app.get('/api/driver/active-shipment', async (req, res) => {
    try {
      const isDriver = req.user.role === 'DRIVER';
      // Sürücü yalnızca kendi aracını görür
      const targetVehicleId = isDriver ? req.user.vehicleId : (parseInt(req.query.vehicleId) || req.user.vehicleId);
      if (isDriver && !targetVehicleId) return sendProblem(res, 409, 'Araç Atanmadı', 'Hesabınıza araç atanmamış. Yöneticinize başvurun.', req);

      const deliveryWhere = targetVehicleId
        ? { vehicleId: targetVehicleId, status: { not: 'Sırada' } } // duraklı seferde henüz başlamamış etapları atla
        : { status: 'Yolda', vehicle: { type: { not: 'DRONE' } } }; // sürücü ekranı: drone'ların sürücüsü yok

      let activeDelivery = await prisma.delivery.findFirst({
        where: deliveryWhere,
        orderBy: { id: 'desc' },
        include: { vehicle: true, warehouse: true }
      });

      if (!activeDelivery && !isDriver) {
        activeDelivery = await prisma.delivery.findFirst({
          where: { status: 'Yolda' },
          include: { vehicle: true, warehouse: true }
        });
      }

      const vehicles = await prisma.vehicle.findMany({ where: { type: { not: 'DRONE' }, ...(isDriver ? { id: targetVehicleId } : {}) }, orderBy: { id: 'asc' } }); // sürücüsüz drone'lar listelenmez
      const shownVehicleId = targetVehicleId || activeDelivery?.vehicleId || vehicles[0]?.id || 0;
      const orders = await prisma.customerOrder.findMany({
        where: {
          assignedVehicleId: shownVehicleId,
          OR: [{ status: 'DAGITIMDA' }, { status: 'TESLIM_EDILDI', deliveredSimAt: { gte: new Date(simNow().getTime() - 86400000) } }]
        },
        include: { customer: true },
        orderBy: [{ status: 'asc' }, { id: 'desc' }],
        take: 50
      });
      const shownVehicle = vehicles.find(vehicle => vehicle.id === shownVehicleId);
      const orderStops = await prisma.delivery.findMany({ where: { orderId: { in: orders.map(order => order.id) }, vehicleId: shownVehicleId, customerId: { not: null } } });
      const stopByOrder = new Map(orderStops.map(stop => [stop.orderId, stop]));
      const tripDeliveries = activeDelivery ? await prisma.delivery.findMany({ where: { vehicleId: activeDelivery.vehicleId, createdAt: { gte: new Date(new Date(activeDelivery.createdAt).getTime() - 10000), lte: new Date(new Date(activeDelivery.createdAt).getTime() + 10000) }, customerId: { not: null } }, orderBy: { id: 'asc' } }) : [];
      const stopCustomers = tripDeliveries.length ? await prisma.customer.findMany({ where: { id: { in: tripDeliveries.map(delivery => delivery.customerId) } } }) : [];
      const stopCustomerById = new Map(stopCustomers.map(customer => [customer.id, customer]));

      res.json({
        activeDelivery,
        vehicles,
        selectedVehicleId: shownVehicleId || null,
        stops: tripDeliveries.map((delivery, index) => ({ deliveryId: delivery.id, stopIndex: index, status: delivery.status, customerId: delivery.customerId, customerName: stopCustomerById.get(delivery.customerId)?.name || 'Müşteri', latitude: stopCustomerById.get(delivery.customerId)?.latitude, longitude: stopCustomerById.get(delivery.customerId)?.longitude, orderId: delivery.orderId })),
        orders: orders.map(o => {
          let items = [];
          try { if (o.itemsJson) items = JSON.parse(o.itemsJson); } catch {}
          return {
            ...o,
            signatureData: undefined,
            barcode: orderBarcode(o),
            signed: Boolean(o.signatureData),
            canSign: Boolean(shownVehicle) && canSign({ order: o, delivery: stopByOrder.get(o.id), distanceKm: distanceToCustomer(shownVehicle, o.customer) }),
            items,
            customerName: o.customer.name,
            customerAddress: o.customer.address || 'Cadde Mah. No:12/A',
            customerLat: o.customer.latitude,
            customerLon: o.customer.longitude,
            demandKg: o.totalWeight || 50.0
          };
        })
      });
    } catch (error) {
      return sendProblem(res, 500, 'Sürücü Görevleri Alınamadı', error.message, req);
    }
  });

  // 2. Sürücü Teslimat ve Dijital İmza Onayı (Proof-of-Delivery - PoD)
  app.post('/api/driver/complete-delivery', async (req, res) => {
    try {
      const { recipientName, signatureData, barcodeScanned, isInFull = true } = req.body ?? {};
      const orderId = Number(req.body?.orderId);
      if (!Number.isInteger(orderId) || orderId <= 0) return sendProblem(res, 400, 'Geçersiz Sipariş', 'Sipariş kimliği zorunludur.', req);
      const order = await prisma.customerOrder.findUnique({ where: { id: orderId }, include: { customer: true } });
      if (!order) return sendProblem(res, 404, 'Sipariş Bulunamadı', 'Sipariş kaydı mevcut değil.', req);

      const delivery = order.assignedVehicleId ? await prisma.delivery.findFirst({
        where: { orderId, vehicleId: order.assignedVehicleId, customerId: { not: null }, vehicle: { type: { in: ['TRUCK', 'VAN'] } } },
        include: { vehicle: true }, orderBy: { id: 'desc' }
      }) : null;
      const problem = proofProblem({
        user: req.user, order, delivery, recipientName, signatureData, barcodeScanned,
        distanceKm: delivery ? distanceToCustomer(delivery.vehicle, order.customer) : Infinity
      });
      if (problem) return sendProblem(res, problem.status, 'Teslimat Onaylanamadı', problem.detail, req);

      // Durum şartı güncellemenin içinde: aynı anda gelen iki imzadan yalnızca biri yazılır
      const proof = { recipientName: recipientName.trim(), signatureData, signedBy: req.user.username, barcodeCode: orderBarcode(order) };
      const alreadyDelivered = order.status === 'TESLIM_EDILDI';
      const saved = await prisma.customerOrder.updateMany({
        where: { id: orderId, status: order.status, signatureData: null },
        data: alreadyDelivered ? proof : { ...proof, status: 'TESLIM_EDILDI', workflowStage: 'POD_TESLIM_EDILDI', isInFull: isInFull !== false, deliveredAt: new Date() }
      });
      if (!saved.count) return sendProblem(res, 409, 'Teslimat Onaylanamadı', 'Sipariş bu sırada değişti. Listeyi yenileyip tekrar deneyin.', req);

      await prisma.auditLog.create({
        data: {
          action: 'TESLIMAT_TAMAMLANDI_IMZALI',
          details: `${orderBarcode(order)} siparişini ${order.customer.name} adına ${proof.recipientName} teslim aldı ve imzaladı.`
        }
      });
      if (!alreadyDelivered) await customerNotification(order, 'TESLIM_EDILDI', `${orderBarcode(order)} siparişiniz ${formatSimTime(simNow())}'de teslim edildi.`);

      io.emit('delivery_signed', { orderId, recipientName: proof.recipientName });
      io.emit('data_changed');
      res.json({ success: true, message: 'Teslimat imzası kaydedildi.' });
    } catch (error) {
      return sendProblem(res, 500, 'Teslimat Kaydedilemedi', error.message, req);
    }
  });

  // 3. OTIF (On-Time In-Full) Lojistik SLA Performans Analitiği (Gerçek Veritabanı Kayıtlarına Dayalı)
  app.get('/api/stats/otif', async (req, res) => {
    try {
      const orders = recentForOtif(await prisma.customerOrder.findMany({ include: { customer: true } }), simNow(), promiseOf);
      const counts = evaluateOtif(orders, simNow(), promiseOf);
      const rate = (count, digits = 1) => counts.evaluated ? '%' + Number((100 * count / counts.evaluated).toFixed(digits)) : null;
      const samples = orders.filter(order => order.simAt && order.deliveredSimAt);
      const totalMs = samples.reduce((sum, order) => sum + (order.deliveredSimAt - order.simAt), 0);
      res.json({
        otifScore: rate(counts.otif, 2),
        onTimeRate: rate(counts.onTime),
        inFullRate: rate(counts.inFull),
        slaTarget: '%90.0',
        slaStatus: !counts.evaluated ? null : counts.otif * 100 >= counts.evaluated * 90 ? 'MÜKEMMEL (SLA Karşılandı)' : 'HEDEF ALTI',
        totalShipmentsEvaluated: counts.evaluated,
        completedShipmentsCount: counts.delivered,
        overdueOpenCount: counts.overdueOpen,
        averageDeliveryLeadTimeHours: samples.length ? Number((totalMs / samples.length / 3600000).toFixed(1)) : null
      });
    } catch (error) {
      return sendProblem(res, 500, 'OTIF İstatistik Hatası', error.message, req);
    }
  });
}

module.exports = { register };
