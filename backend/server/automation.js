// Otomatik satış, sevkiyat, dengeleme ve satın alma

const { pickNearestSource, demandWindow } = require('../orderRules');
const { stockTargets } = require('../replenishment');
const { scaledAutoSaleIntervalMin } = require('../vanPlan');
const { trucksInReach } = require('../lineHaulPlan');
const { sendProblem, receivePurchaseOrder } = require('../enterpriseRoutes');

function register(ctx) {
  const {
    app, prisma, io, AI_SERVICE_URL, DRONE_MAX_PAYLOAD_KG, DRONE_MAX_RANGE_KM, DRIVER_MAX_DAILY_H,
    TRUCK_AVG_SPEED_KMH, TRUCK_REACH_KM, AUTO_SALE_EVERY_SIM_MIN, calculateHaversineDistance, isTruck, authenticateToken,
    authorizeAdmin, simNow, isDeliveryHour, promiseFor, customerNotification, orderRequiresCold,
    executeTransfer, executeMultiStopTransfer, truckOrderItems, orderSourceId, isDroneSuitableFrom,
    hasSpareTruck, dispatchTruckDeliveries, tryLaunchDroneDelivery, tryLaunchHubDelivery
  } = ctx;

  app.get('/api/automation', (req, res) => res.json(getAutomationState()));
  app.post('/api/automation', authenticateToken, authorizeAdmin, (req, res) => {
    if (typeof req.body.autoSales === 'boolean') automationState.autoSales = req.body.autoSales;
    if (typeof req.body.autoDispatch === 'boolean') automationState.autoDispatch = req.body.autoDispatch;
    if (typeof req.body.autoIncidents === 'boolean') automationState.autoIncidents = req.body.autoIncidents;
    if (typeof req.body.autoTruckDispatch === 'boolean') automationState.autoTruckDispatch = req.body.autoTruckDispatch;
    if (typeof req.body.autoVanDispatch === 'boolean') automationState.autoVanDispatch = req.body.autoVanDispatch;
    if (typeof req.body.autoProcurement === 'boolean') automationState.autoProcurement = req.body.autoProcurement;
    const state = getAutomationState();
    io.emit('automation', state);
    res.json(state);
  });

  // Demo senaryosu: boştaki kamyonları şehirler arası seferlere (biri duraklı) çıkarır,
  // drone'ları da kendi depolarına yakın müşterilere gösterim uçuşuna gönderir (sipariş oluşturmaz).
  const DEMO_TRUCK_PLAN = [
    { from: 'İstanbul', stops: ['Kocaeli', 'Bursa'] }, // duraklı sefer
    { from: 'İzmir', stops: ['Antalya'] },
    { from: 'Ankara', stops: ['Eskişehir'] },
    { from: 'Bursa', stops: ['İstanbul'] }
  ];
  const DEMO_QTY = 120;

  app.post('/api/simulation/demo', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const warehouses = await prisma.warehouse.findMany({ where: { isHub: false }, include: { products: true } });
      const byCity = (city) => warehouses.find(w => w.name.startsWith(city));
      const idleTrucks = await prisma.vehicle.findMany({ where: { status: 'Boşta', type: 'TRUCK' }, orderBy: { id: 'asc' } });
      const results = [];

      for (const plan of DEMO_TRUCK_PLAN) {
        if (idleTrucks.length === 0) break;
        const source = byCity(plan.from);
        const stopWarehouses = plan.stops.map(byCity);
        if (!source || stopWarehouses.some(w => !w)) continue;
        const product = source.products.find(p => p.quantity >= DEMO_QTY * plan.stops.length && (p.weight || 2) * DEMO_QTY * plan.stops.length <= 4000);
        if (!product) continue;
        const estimatedTripHours = stopWarehouses.reduce((hours, warehouse, index) => {
          const from = index === 0 ? source : stopWarehouses[index - 1];
          return hours + calculateHaversineDistance(from.latitude, from.longitude, warehouse.latitude, warehouse.longitude) / TRUCK_AVG_SPEED_KMH;
        }, 0);
        const reachableTrucks = trucksInReach(idleTrucks, source, TRUCK_REACH_KM, calculateHaversineDistance);
        if (!reachableTrucks.length) continue;
        reachableTrucks.sort((a, b) => Number((DRIVER_MAX_DAILY_H - Number(b.drivingHours || 0)) >= estimatedTripHours) - Number((DRIVER_MAX_DAILY_H - Number(a.drivingHours || 0)) >= estimatedTripHours) || Number(b.drivingHours || 0) - Number(a.drivingHours || 0));
        const vehicle = reachableTrucks[0];
        idleTrucks.splice(idleTrucks.findIndex(truck => truck.id === vehicle.id), 1);
        try {
          await executeMultiStopTransfer({
            fromWarehouseId: source.id,
            vehicleId: vehicle.id,
            stops: stopWarehouses.map(w => ({ warehouseId: w.id, productId: product.id, quantity: DEMO_QTY }))
          });
          results.push(`🚚 ${vehicle.plate}: ${source.name} → ${stopWarehouses.map(w => w.name).join(' → ')}`);
        } catch (err) {
          idleTrucks.unshift(vehicle); // bu araç kullanılamadı, sıradaki plana kalsın
          console.warn('[DEMO] Sefer başlatılamadı:', err.message);
        }
      }

      const customers = await prisma.customer.findMany();
      for (const w of warehouses) {
        const customer = customers
          .map(c => ({ c, km: calculateHaversineDistance(w.latitude, w.longitude, c.latitude, c.longitude) }))
          .filter(x => x.km <= DRONE_MAX_RANGE_KM && x.km > 0.2)
          .sort((a, b) => b.km - a.km)[0]?.c;
        if (!customer) continue;
        const mission = await tryLaunchDroneDelivery({ customer, totalWeight: 0 }, w);
        if (mission) results.push(`🚁 ${mission.drone.plate}: ${w.name} → ${customer.name} (${mission.distanceKm} km)`);
      }

      if (results.length === 0) {
        return sendProblem(res, 409, 'Demo Başlatılamadı', 'Boşta kamyon veya drone yok; önce mevcut seferlerin bitmesini bekleyin.', req);
      }
      await prisma.auditLog.create({ data: { action: 'DEMO_SENARYOSU', details: `🎬 Demo senaryosu başlatıldı: ${results.length} araç yola çıktı.` } });
      io.emit('data_changed');
      res.json({ message: `Demo senaryosu başladı: ${results.length} araç yola çıktı.`, launched: results });
    } catch (error) {
      return sendProblem(res, 500, 'Demo Başlatılamadı', error.message, req);
    }
  });

  // ==========================================
  // ARKA PLAN SİMÜLATÖRLERİ & WORKER'LAR (Yarış Koşulları Korumalı)
  // ==========================================

  // 1. SATIŞ SİMÜLATÖRÜ
  const STORE_SALE_EVERY_SIM_MIN = 10;
  let lastStoreSaleAttemptAt = 0;
  let isSalesRunning = false;
  setInterval(async () => {
    if (!automationState.autoSales || ctx.simulationSpeed === 0 || isSalesRunning) return;
    const now = simNow().getTime();
    if (now - lastStoreSaleAttemptAt < STORE_SALE_EVERY_SIM_MIN * 60000) return;
    lastStoreSaleAttemptAt = now;
    isSalesRunning = true;
    try {
      const products = await prisma.product.findMany({ where: { quantity: { gt: 0 }, warehouse: { isHub: false } }, include: { warehouse: true } });
      if (products.length > 0) {
        const randomProduct = products[Math.floor(Math.random() * products.length)];
        const saleQty = Math.floor(Math.random() * 5) + 1;
        const actualSaleQty = Math.min(saleQty, randomProduct.quantity);
        
        const pricePerItem = randomProduct.unitPrice || (Math.floor(Math.random() * 200) + 50);
        const totalProfit = Math.round(actualSaleQty * pricePerItem);
        
        const saleResult = await prisma.product.updateMany({
          where: { id: randomProduct.id, quantity: { gte: actualSaleQty } },
          data: { quantity: { decrement: actualSaleQty } }
        });
        if (saleResult.count === 0) return;

        await prisma.stockMovement.create({
          data: {
            productId: randomProduct.id,
            warehouseId: randomProduct.warehouseId,
            type: 'SALE',
            quantity: actualSaleQty,
            unitPrice: pricePerItem,
            totalAmount: totalProfit,
            lotNumber: randomProduct.lotNumber,
            expiryDate: randomProduct.expiryDate,
            reference: `AUTO-SALE-${Date.now().toString().slice(-5)}`,
            notes: `${randomProduct.warehouse.name} otomatik satış simülasyonu`,
            performedBy: 'sistem'
          }
        });
        
        await prisma.auditLog.create({
          data: {
            action: 'SATIS_YAPILDI',
            details: `${randomProduct.warehouse.name} deposundan ${actualSaleQty} adet ${randomProduct.name} satıldı. Kazanç: ₺${totalProfit.toLocaleString('tr-TR')}`
          }
        });
        
        io.emit('new_sale', { 
          message: `${randomProduct.warehouse.name} deposundan ${actualSaleQty} adet ${randomProduct.name} satıldı!`, 
          profit: totalProfit 
        });
        io.emit('data_changed');
      }
    } catch (error) {
      console.error("Satış simülatörü hatası:", error.message);
    } finally {
      isSalesRunning = false;
    }
  }, 1000);

  // Otomatik müşteri satışı ve drone kuyruğu
  const automationState = { autoSales: true, autoDispatch: true, autoTruckDispatch: true, autoVanDispatch: true, autoIncidents: true, autoProcurement: true, lastSaleAt: null, salesToday: 0 };
  const automatedOrderNumbers = new Set();
  let isAutomatedSaleRunning = false;
  let isDroneDispatchRunning = false;
  let lastAutomatedSaleAttemptAt = 0;
  let lastCustomerCount = 9;
  const dispatchingDroneOrderIds = new Set();
  const getAutomationState = () => ({ ...automationState });

  async function createAutomatedCustomerOrder({ customer, warehouse, product, quantity }) {
    const totalWeight = Number(((product.weight || 2) * quantity).toFixed(1));
    // Drone'a (doğrudan ya da aktarma merkezi üzerinden) uygun olmayan ağır siparişler, elle girilenler gibi
    // 'BEKLIYOR' olarak açılır ve Sipariş akışından kamyonla ilerler; aksi halde hiçbir araç onları almaz.
    const droneEligible = totalWeight <= DRONE_MAX_PAYLOAD_KG && !product.requiresCold;
    const orderNumber = `ORD-2026-${Date.now().toString().slice(-9)}`;
    const items = [{ productId: product.id, sku: product.sku, name: product.name, quantity, weight: product.weight || 2, requiresCold: Boolean(product.requiresCold), lotNumber: product.lotNumber || 'LOT-FEFO-01', warehouseId: warehouse.id, warehouseName: warehouse.name }];
    return prisma.$transaction(async tx => {
      const stock = await tx.product.updateMany({ where: { id: product.id, quantity: { gte: quantity } }, data: { quantity: { decrement: quantity } } });
      if (!stock.count) return null;
      const simAt = simNow();
      const promisedSimAt = promiseFor({ customer, source: warehouse, totalWeight, itemsJson: JSON.stringify(items) }, null, simAt);
      const order = await tx.customerOrder.create({ data: { orderNumber, customerId: customer.id, status: droneEligible ? 'DAGITIMDA' : 'BEKLIYOR', workflowStage: droneEligible ? 'VRP_DAGITIM' : 'SIPARIS_ALINDI', totalWeight, itemsJson: JSON.stringify(items), barcodeCode: `SKU-${orderNumber}`, promisedAt: new Date(Date.now() + 6 * 3600 * 1000), simAt, promisedSimAt }, include: { customer: true } });
      await tx.stockMovement.create({ data: { productId: product.id, warehouseId: warehouse.id, type: 'OUT', quantity, unitPrice: product.unitPrice || 150, totalAmount: quantity * (product.unitPrice || 150), lotNumber: product.lotNumber, expiryDate: product.expiryDate, reference: orderNumber, notes: `${customer.name} otomatik siparişi`, performedBy: 'sistem' } });
      await tx.auditLog.create({ data: { action: 'YENI_MUSTERI_SIPARISI', details: `${customer.name} için ${orderNumber} otomatik siparişi oluşturuldu (${quantity} adet ${product.name}, ${totalWeight} kg).` } });
      automatedOrderNumbers.add(order.orderNumber);
      return order;
    });
  }

  // Yeni satış ve sabah kuyruğu aynı sırayla kaynak, alternatif stok ve aktarma dener.
  async function dispatchDroneOrder(order, source) {
    if (order.status !== 'DAGITIMDA' || !isDeliveryHour() || dispatchingDroneOrderIds.has(order.id)) return null;
    if (ctx.droneOrders.isBlocked(order.id)) {
      await prisma.customerOrder.updateMany({ where: { id: order.id, status: 'DAGITIMDA', assignedVehicleId: null }, data: { status: 'BEKLIYOR', workflowStage: 'SIPARIS_ALINDI' } });
      return null;
    }
    dispatchingDroneOrderIds.add(order.id);
    try {
      // Aktarması tamamlanan sipariş yalnızca dispatchWaitingHubOrders tarafından alınır.
      const existing = await prisma.delivery.findFirst({
        where: { orderId: order.id, status: { in: ['Yolda', 'Sırada', 'Tamamlandı'] } }, select: { id: true }
      });
      if (existing) return null;
      const nearby = isDroneSuitableFrom(order, source);
      let mission = nearby ? await tryLaunchDroneDelivery(order, source) : null;
      const sku = truckOrderItems(order)[0]?.sku;
      if (!mission && sku) {
        const stock = await prisma.product.findMany({ where: { sku, quantity: { gt: 0 }, warehouse: { isHub: false } }, include: { warehouse: true } });
        for (const { warehouse } of stock) {
          if (warehouse.id === source.id || !isDroneSuitableFrom(order, warehouse)) continue;
          const promisedSimAt = !nearby && order.simAt ? promiseFor(order, 'DRONE', order.simAt) : order.promisedSimAt;
          mission = await tryLaunchDroneDelivery(order, warehouse, promisedSimAt);
          if (mission) break;
        }
      }
      const where = { id: order.id, assignedVehicleId: null, status: 'DAGITIMDA' };
      if (mission) {
        await prisma.customerOrder.updateMany({ where, data: { assignedVehicleId: mission.drone?.id ?? mission.vehicle.id } });
        if (mission.drone) io.emit('drone_assigned', { vehiclePlate: mission.drone.plate, orderNumber: order.orderNumber, customerName: order.customer.name });
      } else if (!nearby && isDeliveryHour()) {
        await prisma.customerOrder.updateMany({ where, data: { status: 'BEKLIYOR', workflowStage: 'SIPARIS_ALINDI', promisedSimAt: order.simAt ? promiseFor({ ...order, source }, 'TRUCK', order.simAt) : order.promisedSimAt } });
        order.status = 'BEKLIYOR';
      } else return null;
      io.emit('data_changed');
      return mission;
    } finally { dispatchingDroneOrderIds.delete(order.id); }
  }

  async function runAutomaticSale() {
    if (!automationState.autoSales || ctx.simulationSpeed === 0 || isAutomatedSaleRunning) return;
    const intervalMin = scaledAutoSaleIntervalMin(lastCustomerCount, AUTO_SALE_EVERY_SIM_MIN);
    if (simNow().getTime() - lastAutomatedSaleAttemptAt < intervalMin * 60000) return;
    lastAutomatedSaleAttemptAt = simNow().getTime();
    isAutomatedSaleRunning = true;
    try {
      const [customers, products] = await Promise.all([
        prisma.customer.findMany(),
        prisma.product.findMany({ where: { quantity: { gt: 0 }, warehouse: { isHub: false } }, include: { warehouse: true } })
      ]);
      if (customers.length > 0) lastCustomerCount = customers.length;
      const pool = products.flatMap(product => customers.map(customer => ({ customer, product })));
      if (!pool.length) return;
      const selected = pool[Math.floor(Math.random() * pool.length)];
      const maxByWeight = Math.max(1, Math.floor(40 / (selected.product.weight || 2)));
      const quantity = Math.max(1, Math.min(Math.floor(Math.random() * 3) + 1, maxByWeight, selected.product.quantity));
      const product = pickNearestSource(products.filter(p => p.sku === selected.product.sku), selected.customer, quantity, calculateHaversineDistance);
      if (!product) return;
      const order = await createAutomatedCustomerOrder({ customer: selected.customer, product, warehouse: product.warehouse, quantity });
      if (!order) return;
      await customerNotification(order, 'SIPARIS_ALINDI', `${order.orderNumber} siparişiniz alındı.`);
      const mission = await dispatchDroneOrder(order, product.warehouse);
      automationState.lastSaleAt = new Date().toISOString(); automationState.salesToday += 1;
      io.emit('auto_sale', { orderNumber: order.orderNumber, customerName: order.customer.name, totalWeight: order.totalWeight, channel: mission?.drone ? 'drone' : mission?.hub ? 'aktarma' : order.status === 'BEKLIYOR' ? 'kamyon' : null });
      io.emit('data_changed');
    } catch (error) { console.error('Otomatik satış hatası:', error.message); } finally { isAutomatedSaleRunning = false; }
  }
  const autoReturnEvaluated = new Set();
  async function runAutomaticReturns() {
    if (!automationState.autoSales || ctx.simulationSpeed === 0) return;
    const since = new Date(simNow().getTime() - 24 * 3600000);
    const deliveries = await prisma.delivery.findMany({ where: { customerId: { not: null }, arrivedSimAt: { gte: since }, status: 'Tamamlandı', orderId: { not: null } }, select: { orderId: true } });
    for (const id of [...new Set(deliveries.map(d => d.orderId))]) {
      if (autoReturnEvaluated.has(id)) continue; autoReturnEvaluated.add(id);
      if (Math.random() > 0.05 || await prisma.returnRequest.findFirst({ where: { orderId: id, status: { not: 'IPTAL' } } })) continue;
      const order = await prisma.customerOrder.findUnique({ where: { id }, include: { customer: true } }); if (!order) continue;
      let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {} const warehouseId = Number(items[0]?.warehouseId); if (!warehouseId) continue;
      const rr = await prisma.returnRequest.create({ data: { returnNumber: `RET-2026-${String(Date.now()).slice(-6)}`, orderId: id, customerId: order.customerId, warehouseId, itemsJson: JSON.stringify(items), totalWeight: order.totalWeight, reason: ['Hasarlı ürün', 'Yanlış ürün', 'Eksik parça', 'Müşteri vazgeçti'][Math.floor(Math.random() * 4)], isAuto: true, simAt: simNow() } });
      await prisma.auditLog.create({ data: { action: 'IADE_TALEBI', details: `${rr.returnNumber} otomatik iade talebi açıldı.` } });
    }
  }
  setInterval(runAutomaticSale, 1000);
  setInterval(() => runAutomaticReturns().catch(error => console.error('Otomatik iade hatası:', error.message)), 5000);

  async function dispatchWaitingDroneOrders() {
    if (!isDeliveryHour() || !automationState.autoDispatch || ctx.simulationSpeed === 0 || isDroneDispatchRunning) return;
    isDroneDispatchRunning = true;
    try {
      const orders = await prisma.customerOrder.findMany({
        where: { status: { in: ['BEKLIYOR', 'DAGITIMDA'] }, assignedVehicleId: null },
        include: { customer: true }
      });
      // En eski söz verilen sipariş önce
      orders.sort((a, b) => {
        const aDue = a.promisedSimAt != null ? new Date(a.promisedSimAt).getTime() : Infinity;
        const bDue = b.promisedSimAt != null ? new Date(b.promisedSimAt).getTime() : Infinity;
        if (aDue !== bDue) return aDue - bDue;
        return new Date(a.createdAt) - new Date(b.createdAt);
      });
      for (const order of orders) {
        if (!isDeliveryHour()) break;
        const sourceId = orderSourceId(order);
        if (!sourceId || orderRequiresCold(order)) continue;
        const source = await prisma.warehouse.findUnique({ where: { id: sourceId } });
        if (!source || source.isHub) continue;
        if (Number(order.totalWeight || 0) > DRONE_MAX_PAYLOAD_KG) {
          const existing = await prisma.delivery.findFirst({ where: { orderId: order.id, status: { in: ['Yolda', 'Sırada', 'Tamamlandı'] } }, select: { id: true } });
          if (!existing && order.status === 'DAGITIMDA') await prisma.customerOrder.updateMany({ where: { id: order.id, status: 'DAGITIMDA', assignedVehicleId: null }, data: { status: 'BEKLIYOR', workflowStage: 'SIPARIS_ALINDI' } });
          continue;
        }
        if (order.status === 'BEKLIYOR') {
          if (!isDroneSuitableFrom(order, source)) continue;
          const existing = await prisma.delivery.findFirst({ where: { orderId: order.id, status: { in: ['Yolda', 'Sırada', 'Tamamlandı'] } }, select: { id: true } });
          if (existing) continue;
          const mission = await tryLaunchDroneDelivery(order, source);
          if (mission) {
            io.emit('drone_assigned', { vehiclePlate: mission.drone.plate, orderNumber: order.orderNumber, customerName: order.customer.name });
            io.emit('data_changed');
          }
          continue;
        }
        await dispatchDroneOrder(order, source);
      }
    } catch (error) { console.error('Drone dağıtıcı hatası:', error.message); } finally { isDroneDispatchRunning = false; }
  }
  setInterval(dispatchWaitingDroneOrders, 5000);
  setInterval(dispatchTruckDeliveries, 3000);

  // 2. YAPAY ZEKA OTONOM TRANSFER YÖNETİCİSİ (Akıllı Stok Dengeleme & Kısmi İkmal Algoritması)
  async function runAutonomousBalancing() {
    const warehouses = await prisma.warehouse.findMany({ where: { isHub: false }, include: { products: true } });
    const vehicles = await prisma.vehicle.findMany({ where: { status: 'Boşta', type: 'TRUCK' } });
    if (vehicles.length === 0) return { status: 'NO_VEHICLES', message: 'Boşta araç bulunamadı.' };

    // Eşik ve hedefler otomatik tedarikle (replenishment.js) aynı kuraldan gelir
    const now = simNow();
    const [suppliers, demandRows] = await Promise.all([
      prisma.supplier.findMany(),
      prisma.demandDaily.findMany({ where: { day: demandWindow(now) } })
    ]);
    const targetsOf = product => stockTargets(product, demandRows, suppliers, now);

    const actions = [];

    for (const targetWh of warehouses) {
      for (const p of targetWh.products) {
        const { reorderPoint, orderUpTo } = targetsOf(p);
        if (p.quantity <= reorderPoint) {
          // 1. Zaten bu depoya bu SKU için yolda olan bir sevkiyat var mı kontrol et
          const activeDeliveries = await prisma.delivery.findMany({
            where: { warehouseId: targetWh.id, status: 'Yolda' }
          });
          
          let inTransitQty = 0;
          for (const del of activeDeliveries) {
            if (del.productId) {
              const delProd = await prisma.product.findUnique({ where: { id: del.productId } });
              if (delProd && delProd.sku === p.sku) {
                inTransitQty += (del.quantity || 0);
              }
            }
          }

          // Eğer yoldaki ürünlerle stok sipariş noktasını aşıyorsa mükerrer transfer açma
          if (p.quantity + inTransitQty > reorderPoint) {
            continue;
          }

          // 2. İhtiyaç miktarını hesapla
          const neededAmount = orderUpTo - (p.quantity + inTransitQty);

          if (neededAmount <= 0) continue;

          // 3. Kaynak depo adaylarını belirle:
          // Kendi hedef stoğunun üzerinde fazlası (surplus) olan depolar
          const candidateSources = [];
          for (const w of warehouses) {
            if (w.id === targetWh.id) continue;
            const sp = w.products.find(item => item.sku === p.sku);
            const surplus = sp ? sp.quantity - targetsOf(sp).orderUpTo : 0;
            if (surplus > 0) {
              candidateSources.push({
                warehouse: w,
                product: sp,
                surplus: surplus
              });
            }
          }

          if (candidateSources.length === 0) continue;

          // En yüksek stok fazlası olan depoyu seç (Bursa vb.)
          candidateSources.sort((a, b) => b.surplus - a.surplus);
          const bestCandidate = candidateSources[0];
          const sourceWh = bestCandidate.warehouse;
          const sourceProduct = bestCandidate.product;

          // 4. Boşta olan aracı bul ve kapasite limitini uygula
          // Soğuk zincir kaynak ürüne göre belirlenir (hedef depodaki kayıt eski olabilir)
          const needsCold = sourceProduct.requiresCold || p.requiresCold;
          const estimatedTripHours = calculateHaversineDistance(sourceWh.latitude, sourceWh.longitude, targetWh.latitude, targetWh.longitude) / TRUCK_AVG_SPEED_KMH;
          const reachableVehicles = trucksInReach(vehicles, sourceWh, TRUCK_REACH_KM, calculateHaversineDistance);
          if (!reachableVehicles.length) continue;
          const idleVehicle = reachableVehicles
            .filter(v => isTruck(v) && v.status === 'Boşta' && (!needsCold || v.refrigerated))
            .sort((a, b) => {
              const aRemaining = DRIVER_MAX_DAILY_H - Number(a.drivingHours || 0);
              const bRemaining = DRIVER_MAX_DAILY_H - Number(b.drivingHours || 0);
              return Number(bRemaining >= estimatedTripHours) - Number(aRemaining >= estimatedTripHours) || bRemaining - aRemaining;
            })[0];
          if (!idleVehicle || !await hasSpareTruck()) break; // Boş araç bitti ya da kalanlar müşteri dağıtımına ayrıldı

          const unitWeight = sourceProduct.weight || 2.0;
          const vehicleMaxUnits = Math.floor((idleVehicle.capacity || 5000.0) / unitWeight);

          // Kısmi İkmal (Partial Balancing): İhtiyaç, kaynak deponun hedef stok fazlası ve araç kapasitesinin en küçüğü
          const transferAmount = Math.min(neededAmount, bestCandidate.surplus, vehicleMaxUnits);

          if (transferAmount <= 0) continue;

          // 5. Transferi başlat; kayıt ve bildirim yalnızca başarılı olursa
          await executeTransfer({
            fromWarehouseId: sourceWh.id,
            toWarehouseId: targetWh.id,
            productId: sourceProduct.id,
            quantity: transferAmount,
            vehicleId: idleVehicle.id
          });

          await prisma.auditLog.create({
            data: {
              action: 'YZ_OTONOM_EMIR',
              details: `🤖 Yapay Zeka, ${targetWh.name} deposunda ${p.name} eksikliği öngördü (İhtiyaç: ${neededAmount})! ${sourceWh.name} deposunun hedef stoğu (${targetsOf(sourceProduct).orderUpTo} adet) korunarak elde bulunan ${transferAmount} adet ürün ${idleVehicle.plate} plakalı araca yüklendi ve otonom transfer başlatıldı.`
            }
          });

          io.emit('transfer_completed', {
            message: `🤖 YZ Otonom Karar: ${targetWh.name} deposundaki kritik ${p.name} eksiği için ${sourceWh.name} deposundan ${transferAmount} adet transfer yola çıktı!`
          });


          idleVehicle.status = 'Transferde';
          actions.push({
            product: p.name,
            sku: p.sku,
            from: sourceWh.name,
            to: targetWh.name,
            amount: transferAmount,
            vehiclePlate: idleVehicle.plate
          });
        }
      }
    }

    return { success: true, transfersInitiated: actions };
  }

  // Otonom Dengelemeyi Manuel / Dashboard'dan Tetikleme Uç Noktası (Yönetici Yetkili)
  app.post('/api/ai/trigger-auto-transfer', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const result = await runAutonomousBalancing();
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  let isAutomaticProcurementRunning = false;
  let autoPoSequence = 0;
  async function runAutomaticProcurement() {
    if (!automationState.autoProcurement || ctx.simulationSpeed === 0 || isAutomaticProcurementRunning) return;
    isAutomaticProcurementRunning = true;
    try {
      const now = new Date();
      const [products, suppliers] = await Promise.all([
        prisma.product.findMany({ include: { warehouse: true } }),
        prisma.supplier.findMany()
      ]);
      if (!suppliers.length) return;
      const bySku = new Map();
      products.forEach(p => { if (!bySku.has(p.sku)) bySku.set(p.sku, []); bySku.get(p.sku).push(p); });
      for (const p of products) {
        if (p.quantity > p.minQuantity) continue;
        const skuProducts = bySku.get(p.sku) || [];
        if (skuProducts.some(other => other.warehouseId !== p.warehouseId && other.quantity > other.minQuantity)) continue;
        const open = await prisma.purchaseOrder.findFirst({ where: { productId: p.id, warehouseId: p.warehouseId, status: { in: ['BEKLIYOR', 'ONAYLANDI'] } } });
        if (open) continue;
        let forecast = null;
        try {
          const aiRes = await fetch(AI_SERVICE_URL + '/tahmin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gecmis_ay_satis: Math.floor(p.minQuantity * 1.5), kampanya_var_mi: 1, mevsim_etkisi: 1.2 }), signal: AbortSignal.timeout(2000) });
          if (aiRes.ok) forecast = Number((await aiRes.json()).tahmin_edilen_ihtiyac);
        } catch {}
        const quantity = Math.max(p.minQuantity, forecast > 0 ? Math.ceil(forecast - p.quantity) : p.minQuantity * 2 - p.quantity);
        // Önce ürünün kategorisini sağlayan tedarikçiler; hiçbiri yoksa tümü arasından seç.
        const category = (p.category || '').toLocaleLowerCase('tr-TR');
        const matching = suppliers.filter(sp => (sp.categories || '').split(',').some(c => c.trim().toLocaleLowerCase('tr-TR') === category));
        const supplier = (matching.length ? matching : suppliers).slice().sort((a, b) => Number(b.reliability || 0) - Number(a.reliability || 0) || Number(a.leadTimeDays || 0) - Number(b.leadTimeDays || 0))[0];
        const day = now.toISOString().slice(0, 10).replace(/-/g, '');
        const existingAutoCount = await prisma.purchaseOrder.count({ where: { poNumber: { startsWith: `PO-AUTO-${day}-` } } });
        autoPoSequence = Math.max(autoPoSequence + 1, existingAutoCount + 1) % 10000;
        const poNumber = `PO-AUTO-${day}-${String(autoPoSequence).padStart(4, '0')}`;
        const unitCost = Number((Number(p.unitPrice || 100) * 0.6).toFixed(2));
        const expectedDate = new Date(Date.now() + ((Number(supplier.leadTimeDays) || 2) * 2 * 60 * 1000) / Math.max(1, ctx.simulationSpeed));
        const po = await prisma.purchaseOrder.create({ data: { poNumber, supplierId: supplier.id, warehouseId: p.warehouseId, productId: p.id, quantity, unitCost, totalCost: Math.round(quantity * unitCost), status: 'ONAYLANDI', lotNumber: `LOT-AUTO-${day}-${p.id}`, expiryDate: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000), expectedDate }, include: { supplier: true, warehouse: true, product: true } });
        await prisma.auditLog.create({ data: { action: 'OTOMATIK_TEDARIK', details: `${po.poNumber} ile ${po.warehouse.name} deposuna ${quantity} adet ${po.product.name} siparişi açıldı.` } });
        io.emit('auto_purchase', { poNumber, supplierName: supplier.name, productName: p.name, warehouseName: p.warehouse.name, quantity });
        io.emit('data_changed');
      }
      const due = await prisma.purchaseOrder.findMany({ where: { poNumber: { startsWith: 'PO-AUTO-' }, status: { in: ['BEKLIYOR', 'ONAYLANDI'] }, expectedDate: { lte: new Date() } } });
      for (const po of due) { await receivePurchaseOrder(prisma, po.id, 'sistem'); io.emit('data_changed'); }
    } catch (error) { console.error('Otomatik tedarik hatası:', error.message); } finally { isAutomaticProcurementRunning = false; }
  }
  // Otomatik tedarik artık replenishment.js modülünde (talebe göre yeniden sipariş noktası).

  let isAutonomousRunning = false;
  setInterval(async () => {
    if (isAutonomousRunning) return;
    isAutonomousRunning = true;
    try {
      await runAutonomousBalancing();
    } catch (error) {
      console.error("Otonom Transfer Hatası:", error.message);
    } finally {
      isAutonomousRunning = false;
    }
  }, 30000);

  Object.assign(ctx, { automationState, automatedOrderNumbers, getAutomationState });
}

module.exports = { register };
