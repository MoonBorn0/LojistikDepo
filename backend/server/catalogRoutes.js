// Gösterge paneli, depo, araç, ürün ve müşteri uçları

const { Prisma } = require('@prisma/client');
const { sendProblem, checkWarehouseAccess } = require('../enterpriseRoutes');

function register(ctx) {
  const {
    app, prisma, io, AI_SERVICE_URL, DRONE_MAX_PAYLOAD_KG, DRONE_MAX_RANGE_KM, DRONE_HOME_RADIUS_KM,
    DRONE_BATTERY_RESERVE_PCT, calculateHaversineDistance, toPositiveInt, authenticateToken, weatherOverrides,
    getDroneWeather, computeDroneRoute, droneBatteryReservations, getDroneBattery, droneMissionConsumption,
    coldChainState, coldChainActiveVehicles, orderRequiresCold, truckOrderItems
  } = ctx;

  // AKTİF ARAÇ ROTALARI (Sayfa yenilendiğinde veya doğrudan harita açıldığında rotaların kaybolmasını önler)
  app.get('/api/active-routes', async (req, res) => {
    try {
      const activeDeliveries = await prisma.delivery.findMany({ 
        where: { status: 'Yolda' },
        include: { vehicle: true, warehouse: true }
      });
      const routes = {};
      activeDeliveries.forEach(d => {
        if (d.routeJson) {
          try {
            const coordinates = JSON.parse(d.routeJson);
            // Çizim için en çok ~400 nokta yeter; hareket rotanın tamamıyla sunucuda hesaplanır
            const stride = Math.max(1, Math.ceil(coordinates.length / 400));
            const sampled = coordinates.filter((_, i) => i % stride === 0 || i === coordinates.length - 1);
            routes[d.vehicleId] = {
              positions: sampled.map(c => [c[1], c[0]]),
              isFlight: d.isFlight,
              isDrone: d.vehicle.type === 'DRONE',
              isVan: d.vehicle.type === 'VAN'
            };
          } catch {
            // parse error
          }
        }
      });
      res.json(routes);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 2. DASHBOARD İSTATİSTİKLERİ (Gerçek Veritabanı Aggregate Sorguları & Gerçek Stok Hareketine Dayalı YZ Tahmini)
  app.get('/api/dashboard-stats', async (req, res) => {
    try {
      const [warehouses, logs, vehicles, fuelAgg, salesAgg, movementByProd] = await Promise.all([
        prisma.warehouse.findMany({ where: { isHub: false }, include: { products: true } }),
        prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 15 }),
        prisma.vehicle.findMany(),
        prisma.delivery.aggregate({ _sum: { fuelCost: true } }),
        prisma.stockMovement.aggregate({ where: { type: 'SALE' }, _sum: { totalAmount: true } }),
        prisma.stockMovement.groupBy({
          by: ['productId'],
          where: { type: { in: ['SALE', 'OUT', 'TRANSFER_OUT'] } },
          _sum: { quantity: true }
        })
      ]);

      const totalFuelCost = Math.round(fuelAgg._sum.fuelCost || 0);
      const totalRevenue = Math.round(salesAgg._sum.totalAmount || 0);

      const demandHistoryMap = new Map();
      movementByProd.forEach(m => {
        demandHistoryMap.set(m.productId, m._sum.quantity || 0);
      });

      const activeVehicles = vehicles.filter(v => v.status === 'Transferde' || v.status === 'Yolda').length;
      const idleVehicles = vehicles.length - activeVehicles;
      const fleetStatus = [
        { name: 'Transferde', value: activeVehicles, fill: '#f97316' },
        { name: 'Müsait', value: idleVehicles, fill: '#10b981' }
      ].filter(status => status.value > 0);

      const chartData = warehouses.map(w => {
        const totalStock = w.products.reduce((acc, p) => acc + (p.quantity || 0), 0);
        return { 
          name: w.name.split(' ')[0], 
          fullName: w.name,
          toplamUrun: totalStock,
          MevcutStok: totalStock 
        };
      });

      // Yapay Zeka Tahmini - StockMovement geçmişindeki gerçek çıkış verisiyle sorgula
      const aiPredictions = [];
      const criticalCandidates = [];
      for (const w of warehouses) {
        for (const p of w.products) {
          if (p.quantity > 0 && p.quantity <= Math.max(p.minQuantity * 1.5, 2100)) {
            criticalCandidates.push({ w, p });
          }
        }
      }

      if (criticalCandidates.length > 0) {
        const batch = criticalCandidates.slice(0, 4);
        const currentMonth = new Date().getMonth() + 1;
        const seasonalFactor = (currentMonth >= 9 || currentMonth <= 2) ? 1.35 : 1.15;

        await Promise.allSettled(batch.map(async ({ w, p }) => {
          try {
            const recordedSales = demandHistoryMap.get(p.id) || Math.floor(p.minQuantity * 1.4);
            const aiRes = await fetch(AI_SERVICE_URL + '/tahmin', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                gecmis_ay_satis: Math.max(recordedSales, p.minQuantity),
                kampanya_var_mi: p.abcClass === 'A' ? 1 : 0, 
                mevsim_etkisi: seasonalFactor
              }),
              signal: AbortSignal.timeout(1500)
            });
            if (aiRes.ok) {
              const aiData = await aiRes.json();
              const recommendedStock = aiData.tahmin_edilen_ihtiyac;
              aiPredictions.push(`[Gerçek YZ Tahmini]: ${w.name.split(' ')[0]} deposundaki ${p.name} (Lot: ${p.lotNumber || 'STD'}) için geçmiş hareket (${recordedSales} adet) bazlı beklenen ihtiyaç: ${recommendedStock} Adet. (Mevcut: ${p.quantity})`);
            }
          } catch {
            // AI servisi yanıt vermezse dashboard'un geri kalanı etkilenmez
          }
        }));
      }

      res.json({ chartData, logs, fleetStatus, totalFuelCost, aiPredictions, totalRevenue });
    } catch (error) {
      return sendProblem(res, 500, "Dashboard İstatistik Hatası", error.message, req);
    }
  });

  // 3. DEPOLAR LİSTESİ
  // Liste uçları yalnızca süren teslimatları rotasız döndürür: tüm geçmiş ve rota koordinatları yanıtı 14 MB'a çıkarıyordu.
  // Rotalar /api/active-routes ve route_started olayıyla ayrıca gelir.
  const ACTIVE_DELIVERY_SELECT = Object.fromEntries(Object.keys(Prisma.DeliveryScalarFieldEnum).filter(key => key !== 'routeJson').map(key => [key, true]));
  const activeDeliveriesInclude = { where: { status: { in: ['Yolda', 'Sırada'] } }, select: ACTIVE_DELIVERY_SELECT, orderBy: { id: 'asc' } };
  app.get('/api/warehouses', async (req, res) => {
    try {
      const warehouses = await prisma.warehouse.findMany({
        where: { isHub: false },
        include: { products: true, deliveries: activeDeliveriesInclude }
      });
      res.json(warehouses);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 4. DEPO DETAYI
  app.get('/api/warehouses/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const warehouse = await prisma.warehouse.findUnique({
        where: { id },
        include: { products: true, deliveries: { include: { vehicle: true } } }
      });
      if (!warehouse) return res.status(404).json({ error: "Depo bulunamadı" });
      res.json(warehouse);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 5. STOK UYARILARI
  app.get('/api/alerts', async (req, res) => {
    try {
      const products = await prisma.product.findMany({
        where: { quantity: { lte: prisma.product.fields.minQuantity } },
        include: { warehouse: true }
      });
      res.json(products);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 6. ARAÇLAR LİSTESİ
  app.get('/api/vehicles', async (req, res) => {
    try {
      const vehicles = await prisma.vehicle.findMany({
        include: { deliveries: activeDeliveriesInclude }
      });
      // Kamyonla müşteri dağıtımı duraklarına müşteri adını ekle (Delivery-Customer ilişkisi tanımlı değil)
      const customerIds = [...new Set(vehicles.flatMap(v => v.deliveries.map(d => d.customerId)).filter(Boolean))];
      const customers = customerIds.length ? await prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } }) : [];
      const customerName = new Map(customers.map(c => [c.id, c.name]));
      res.json(vehicles.map(v => ({ ...v, deliveries: v.deliveries.map(d => d.customerId ? { ...d, customerName: customerName.get(d.customerId) || null } : d) })));
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // DORSE YÜK PLANI: Aktif durakları 3D yükleme motoruna gönderir.
  app.get('/api/vehicles/:id/load-plan', async (req, res) => {
    try {
      const vehicleId = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(vehicleId)) return res.status(400).json({ error: 'Geçersiz araç kimliği.' });

      const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
      if (!vehicle) return res.status(404).json({ error: 'Araç bulunamadı.' });

      const allTripDeliveries = await prisma.delivery.findMany({
        where: { vehicleId, sourceId: { not: null }, status: { in: ['Yolda', 'Sırada', 'Tamamlandı'] } },
        include: { product: true, warehouse: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
      });
      const anchor = allTripDeliveries.find(d => d.status === 'Yolda' || d.status === 'Sırada') || allTripDeliveries[allTripDeliveries.length - 1];
      const trip = anchor ? allTripDeliveries.filter(d => Math.abs(new Date(d.createdAt).getTime() - new Date(anchor.createdAt).getTime()) <= 10000) : [];
      // Aynı yere arka arkaya bırakılan siparişler tek duraktır
      const stopNumbers = new Map();
      let stopCount = 0;
      let lastPlace = null;
      for (const d of trip) {
        const place = d.customerId ? `m${d.customerId}` : `d${d.warehouseId}`;
        if (!d.isLoading && place !== lastPlace) { stopCount += 1; lastPlace = place; }
        stopNumbers.set(d.id, Math.max(1, stopCount));
      }
      const mergeStops = list => [...list.reduce((map, item) => {
        const same = map.get(item.stop);
        if (!same) return map.set(item.stop, { ...item });
        for (const key of ['quantity', 'boxCount', 'weightKg']) if (item[key] != null) same[key] = Number(((same[key] || 0) + item[key]).toFixed(1));
        same.productName = [...new Set(`${same.productName}, ${item.productName}`.split(', '))].join(', ');
        same.requiresCold = same.requiresCold || item.requiresCold;
        if (item.status === 'Yolda') same.status = 'Yolda';
        return map;
      }, new Map()).values()];
      const deliveries = trip.filter(d => d.status === 'Yolda' || d.status === 'Sırada');
      const customerIds = [...new Set(trip.map(d => d.customerId).filter(Boolean))];
      const customers = customerIds.length ? await prisma.customer.findMany({ where: { id: { in: customerIds } } }) : [];
      const customerById = new Map(customers.map(customer => [customer.id, customer]));
      const orderIds = [...new Set(trip.map(d => d.orderId).filter(Boolean))];
      const orders = orderIds.length ? await prisma.customerOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, itemsJson: true } }) : [];
      const orderById = new Map(orders.map(order => [order.id, order]));
      // Koli başına birim sayısı tüm sefer için bir kez hesaplanır; böylece durak boşaltıldığında koli sayısı değişmez.
      const unitsPerBoxFor = (product) => {
        const unitWeight = Number(product.weight) > 0 ? Number(product.weight) : 2;
        const unitVolume = Number(product.volume) > 0 ? Number(product.volume) : 0.05;
        return Math.max(1, Math.min(Math.max(1, Math.floor(25 / unitWeight)), Math.max(1, Math.floor(0.12 / unitVolume))));
      };
      const tripWithProduct = trip.filter(d => d.product && d.quantity > 0);
      const tripBoxes = tripWithProduct.reduce((sum, d) => sum + Math.ceil(d.quantity / unitsPerBoxFor(d.product)), 0);
      const boxMultiplier = tripBoxes > 80 ? Math.ceil(tripBoxes / 80) : 1;
      const unitsPerBoxById = new Map(tripWithProduct.map(d => [d.id, unitsPerBoxFor(d.product) * boxMultiplier]));
      const completedStops = mergeStops(trip.filter(d => d.status === 'Tamamlandı').map((d, i) => ({
        stop: stopNumbers.get(d.id), deliveryId: d.id, warehouseName: customerById.get(d.customerId)?.name || d.warehouse.name, customerName: customerById.get(d.customerId)?.name || null, productName: d.product?.name || 'Ürün',
        quantity: d.quantity || 0, boxCount: d.product ? Math.ceil((d.quantity || 0) / (unitsPerBoxById.get(d.id) || unitsPerBoxFor(d.product))) : (d.quantity || 0), arrivedAt: d.arrivedAt
      })));
      const pickupDeliveries = deliveries.filter(d => d.returnRequestId);
      const activeDeliveries = deliveries.filter(d => !d.returnRequestId && !d.isLoading && (d.product || d.customerId || d.orderId) && d.quantity > 0);
      const initialBoxes = activeDeliveries.map(d => ({
        delivery: d,
        product: d.product,
        customer: customerById.get(d.customerId),
        order: orderById.get(d.orderId),
        unitWeight: Number(d.product?.weight) > 0 ? Number(d.product.weight) : Number(truckOrderItems(orderById.get(d.orderId) || {}).find(item => Number(item.weight) > 0)?.weight || 2),
        unitVolume: Number(d.product?.volume) > 0 ? Number(d.product.volume) : 0.05,
        unitsPerBox: d.product ? unitsPerBoxById.get(d.id) : 1
      }));
      const cargoBox = vehicle.type === 'VAN'
        ? { lengthCm: 340, widthCm: 175, heightCm: 185 }
        : { lengthCm: 1360, widthCm: 245, heightCm: 270 };
      const maxWeightKg = vehicle.capacity || (vehicle.type === 'VAN' ? 1200 : 5000);
      const base = {
        vehicle: { id: vehicle.id, plate: vehicle.plate, type: vehicle.type, status: vehicle.status },
        trailer: cargoBox,
        stops: [], completedStops, coldChain: coldChainActiveVehicles.has(vehicleId) ? coldChainState.get(vehicleId) : null
      };
      if (activeDeliveries.length === 0) return res.json({ ...base, stops: pickupDeliveries.map(d => ({ stop: stopNumbers.get(d.id), deliveryId: d.id, isPickup: true, customerName: customerById.get(d.customerId)?.name || null, boxCount: 0, quantity: d.quantity || 0 })), packing: null });


      const items = initialBoxes.map((x) => {
        const boxCount = Math.ceil(x.delivery.quantity / x.unitsPerBox);
        const volumePerBox = Math.max(0.001, x.unitVolume * x.unitsPerBox);
        const edge = Math.cbrt(volumePerBox * 1000000);
        const lengthCm = Math.max(20, Math.round(edge * 1.25));
        const widthCm = Math.max(15, Math.round(edge));
        const heightCm = Math.max(15, Math.round(edge * 0.8));
        return {
          id: `delivery-${x.delivery.id}`,
          name: x.product?.name || `${x.customer?.name || x.delivery.warehouse?.name || 'Müşteri'} siparişi`,
          sku: x.product?.sku || `ORDER-${x.delivery.orderId}`,
          quantity: boxCount,
          lengthCm, widthCm, heightCm,
          weightKg: Math.max(0.1, x.unitWeight * x.unitsPerBox),
          requiresCold: Boolean(x.product?.requiresCold || truckOrderItems(x.order).some(item => item.requiresCold)),
          isFragile: false,
          destinationStop: stopNumbers.get(x.delivery.id)
        };
      });

      const packingResponse = await fetch(AI_SERVICE_URL + '/api/optimize/bin-packing-3d', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          truck: { ...cargoBox, maxWeightKg },
          items
        }),
        signal: AbortSignal.timeout(15000)
      });
      if (!packingResponse.ok) {
        let detail = 'Yükleme motoru plan oluşturamadı.';
        try { detail = (await packingResponse.json()).detail || detail; } catch {}
        return res.status(503).json({ error: `Yükleme motoruna ulaşılamadı: ${detail}` });
      }
      const packing = await packingResponse.json();
      // Yükleme motoru requiresCold alanını geri döndürmüyor; SKU üzerinden yeniden ekle.
      const coldSkus = new Set(
        initialBoxes
          .filter(x => x.product?.requiresCold || truckOrderItems(x.order).some(item => item.requiresCold))
          .map(x => x.product?.sku || `ORDER-${x.delivery.orderId}`)
      );
      for (const item of [...(packing.placedItems || []), ...(packing.unplacedItems || [])]) item.requiresCold = coldSkus.has(item.sku);
      res.json({
        ...base,
        completedStops,
        stops: mergeStops(initialBoxes.map((x) => ({
          stop: stopNumbers.get(x.delivery.id),
          deliveryId: x.delivery.id,
          status: x.delivery.status,
          warehouseName: x.customer?.name || x.delivery.warehouse.name,
          productName: x.product?.name || truckOrderItems(x.order || {}).map(item => item.name).filter(Boolean).join(', ') || 'Sipariş',
          customerName: x.customer?.name || null,
          quantity: x.delivery.quantity,
          unitsPerBox: x.unitsPerBox,
          boxCount: Math.ceil(x.delivery.quantity / x.unitsPerBox),
          weightKg: Number((x.delivery.quantity * x.unitWeight).toFixed(1)),
          requiresCold: Boolean(x.product?.requiresCold || truckOrderItems(x.order).some(item => item.requiresCold))
        }))),
        packing
      });
    } catch (error) {
      console.error('Dorse yük planı hatası:', error.message);
      if (error.name === 'TimeoutError' || error.code === 'ECONNREFUSED' || error.cause?.code === 'ECONNREFUSED') {
        return res.status(503).json({ error: 'Yükleme motoruna ulaşılamadı. Lütfen biraz sonra tekrar deneyin.' });
      }
      res.status(500).json({ error: 'Dorse yük planı oluşturulamadı.' });
    }
  });

  // DRONE OPERASYONU: filo, aktif görevler ve son teslimatlar (Drone operasyonu sayfası için)
  app.get('/api/drones/overview', async (req, res) => {
    try {
      const drones = await prisma.vehicle.findMany({
        where: { type: 'DRONE' },
        include: { deliveries: { where: { status: { in: ['Yolda', 'Sırada'] } } } },
        orderBy: { plate: 'asc' }
      });
      const allWarehouses = await prisma.warehouse.findMany({ select: { id: true, name: true, latitude: true, longitude: true, isHub: true } });
      const warehouses = allWarehouses.filter(w => !w.isHub);
      const whById = new Map(allWarehouses.map(w => [w.id, w]));
      const droneWarehouseIds = new Set(drones.map(d => d.homeWarehouseId || allWarehouses.map(w => ({ w, km: calculateHaversineDistance(d.latitude, d.longitude, w.latitude, w.longitude) })).sort((a, b) => a.km - b.km)[0]?.w.id).filter(Boolean));
      const weatherByWarehouse = new Map(await Promise.all([...droneWarehouseIds].map(async id => { const w = whById.get(id); return [id, w ? await getDroneWeather(w.latitude, w.longitude, id) : null]; })));
      const history = await prisma.auditLog.findMany({
        where: { action: 'DRONE_TESLIMAT' },
        orderBy: { id: 'desc' },
        take: 20
      });
      const waitingOrders = await prisma.customerOrder.findMany({
        where: { status: 'DAGITIMDA', assignedVehicleId: null },
        include: { customer: true }, orderBy: { createdAt: 'asc' }
      });
      const queue = waitingOrders.filter(order => {
        let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {}
        const source = warehouses.find(w => w.id === Number(items[0]?.warehouseId));
        return source && !orderRequiresCold(order) && order.totalWeight <= DRONE_MAX_PAYLOAD_KG && calculateHaversineDistance(source.latitude, source.longitude, order.customer.latitude, order.customer.longitude) <= DRONE_MAX_RANGE_KM;
      }).map(order => {
        let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {}
        const source = warehouses.find(w => w.id === Number(items[0]?.warehouseId));
        const distanceKm = source ? calculateHaversineDistance(source.latitude, source.longitude, order.customer.latitude, order.customer.longitude) : 0;
        const required = droneMissionConsumption(distanceKm);
        const batteryReady = drones.some(d => d.status === 'Boşta' &&
          calculateHaversineDistance(d.latitude, d.longitude, source.latitude, source.longitude) <= DRONE_HOME_RADIUS_KM &&
          getDroneBattery(d.id).batteryPct - (droneBatteryReservations.get(d.id)?.requiredBattery || 0) >= required + DRONE_BATTERY_RESERVE_PCT);
        return { orderId: order.id, orderNumber: order.orderNumber, customerName: order.customer.name, totalWeight: order.totalWeight,
          waitingSince: order.createdAt, reason: !ctx.automationState.autoDispatch ? 'Otomatik dağıtım kapalı' : batteryReady ? 'Boş drone bekleniyor' : 'Batarya şarj oluyor' };
      });
      queue.forEach(item => {
        const order = waitingOrders.find(x => x.id === item.orderId);
        let items = []; try { items = JSON.parse(order?.itemsJson || '[]'); } catch {}
        const source = warehouses.find(w => w.id === Number(items[0]?.warehouseId));
        const weather = source ? weatherByWarehouse.get(source.id) : null;
        const route = source ? computeDroneRoute(source, order.customer) : null;
        item.reason = !ctx.automationState.autoDispatch ? 'Otomatik dağıtım kapalı' : weather && !weather.flyable ? `Hava uygun değil: ${weather.reason}` : route?.zone ? `Uçuşa yasak bölge: ${route.zone.name}` : item.reason;
      });
      res.json({
        limits: { maxPayloadKg: DRONE_MAX_PAYLOAD_KG, maxRangeKm: DRONE_MAX_RANGE_KM },
        drones: drones.map(d => {
          const mission = d.deliveries[0] || null;
          const home = (d.homeWarehouseId && whById.get(d.homeWarehouseId)) ||
            allWarehouses
              .map(w => ({ w, km: calculateHaversineDistance(d.latitude, d.longitude, w.latitude, w.longitude) }))
              .sort((a, b) => a.km - b.km)[0]?.w || null;
          return {
            id: d.id, plate: d.plate, status: d.status, latitude: d.latitude, longitude: d.longitude,
            homeWarehouse: mission ? whById.get(mission.warehouseId) || null : home,
            batteryPct: Math.round(getDroneBattery(d.id).batteryPct),
            charging: Boolean(ctx.simulationSpeed > 0 && d.status === 'Boşta' && getDroneBattery(d.id).batteryPct < 100),
            mission: mission ? {
              deliveryId: mission.id,
              progressPct: mission.totalSteps ? Math.min(100, Math.round((mission.currentStep / mission.totalSteps) * 100)) : 0,
              distanceKm: mission.distanceKm,
              phase: mission.orderId
                ? (mission.arrivedSimAt ? 'Depoya dönüyor' : 'Müşteriye gidiyor')
                : (mission.currentStep < Math.floor(mission.totalSteps / 2) ? 'Müşteriye gidiyor' : 'Depoya dönüyor')
            } : null
          };
        }),
        warehouses: warehouses.map(w => ({ ...w, ...(droneWarehouseIds.has(w.id) ? { weather: { ...weatherByWarehouse.get(w.id), overridden: weatherOverrides.get(w.id) === 'storm' } } : {}) })),
        history: history.map(h => ({ id: h.id, details: h.details, createdAt: h.createdAt })),
        queue,
        automation: ctx.getAutomationState()
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Tek drone'un o anki siparişi (3B canlı izleme sayfası için)
  app.get('/api/drones/:id/live', async (req, res) => {
    try {
      const id = toPositiveInt(req.params.id);
      const drone = id && await prisma.vehicle.findFirst({
        where: { id, type: 'DRONE' },
        include: { deliveries: { where: { status: 'Yolda' }, take: 1 } }
      });
      if (!drone) return res.status(404).json({ error: 'Drone bulunamadı.' });
      const delivery = drone.deliveries[0] || null;
      const homeId = delivery?.warehouseId || drone.homeWarehouseId;
      const [order, home] = await Promise.all([
        delivery?.orderId ? prisma.customerOrder.findUnique({ where: { id: delivery.orderId }, include: { customer: true } }) : null,
        homeId ? prisma.warehouse.findUnique({ where: { id: homeId }, select: { name: true, latitude: true, longitude: true } }) : null
      ]);
      res.json({
        drone: { id: drone.id, plate: drone.plate, status: drone.status, batteryPct: Math.round(getDroneBattery(drone.id).batteryPct) },
        home: home || { name: null, latitude: drone.latitude, longitude: drone.longitude },
        mission: order ? {
          deliveryId: delivery.id, orderId: order.id, orderNumber: order.orderNumber,
          customerId: order.customerId, customerName: order.customer.name, weightKg: order.totalWeight,
          latitude: order.customer.latitude, longitude: order.customer.longitude,
          phase: delivery.arrivedSimAt ? 'Depoya dönüyor' : 'Müşteriye gidiyor',
          progressPct: delivery.totalSteps ? Math.min(100, Math.round((delivery.currentStep / delivery.totalSteps) * 100)) : 0,
          distanceKm: delivery.distanceKm
        } : null
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 8. YENİ ÜRÜN EKLEME (Yetkilendirilmiş, Depo Bazlı IDOR Korumalı & Stok Hareket Defterli)
  app.post('/api/products', authenticateToken, async (req, res) => {
    const { warehouseId, name, sku, quantity, minQuantity, unitPrice, lotNumber, expiryDate, requiresCold, category } = req.body;
    try {
      const whId = toPositiveInt(warehouseId, 'depo kimliği (warehouseId)');
      const targetWh = await prisma.warehouse.findUnique({ where: { id: whId }, select: { id: true, isHub: true } });
      if (!targetWh || targetWh.isHub) {
        return sendProblem(res, 400, 'Geçersiz Depo', 'Dağıtım merkezlerine stok eklenemez; yalnızca ana depo seçilebilir.', req);
      }
      const access = await checkWarehouseAccess(prisma, req.user, whId);
      if (!access.allowed) {
        return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
      }

      const qty = Number(quantity);
      const minQty = Number(minQuantity);

      if (!name || typeof name !== 'string' || !name.trim() || !sku || typeof sku !== 'string' || !sku.trim()) {
        return sendProblem(res, 400, 'Eksik Ürün Bilgisi', 'Ürün adı ve SKU kodu zorunludur!', req);
      }
      if (!Number.isInteger(qty) || qty < 0 || !Number.isInteger(minQty) || minQty < 0) {
        return sendProblem(res, 400, 'Geçersiz Stok Miktarı', 'Stok miktarı ve kritik sınır negatif olmayan tam sayı olmalıdır!', req);
      }

      const price = Number(unitPrice) > 0 ? Number(unitPrice) : 150.0;
      const lot = lotNumber && String(lotNumber).trim() ? String(lotNumber).trim() : `LOT-2026-${whId}-${Date.now().toString().slice(-4)}`;
      const expDate = expiryDate ? new Date(expiryDate) : new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);

      const newProduct = await prisma.product.create({
        data: {
          warehouseId: whId,
          name: name.trim(),
          sku: sku.trim(),
          quantity: qty,
          minQuantity: minQty,
          unitPrice: price,
          lotNumber: lot,
          expiryDate: expDate,
          requiresCold: Boolean(requiresCold),
          category: category && String(category).trim() ? String(category).trim() : 'Genel'
        }
      });

      if (qty > 0) {
        await prisma.stockMovement.create({
          data: {
            productId: newProduct.id,
            warehouseId: whId,
            type: 'IN',
            quantity: qty,
            unitPrice: price,
            totalAmount: qty * price,
            lotNumber: lot,
            expiryDate: expDate,
            reference: `YENI-URUN-${newProduct.id}`,
            notes: 'Yeni ürün kartı açılışı ve başlangıç stoğu',
            performedBy: req.user.username
          }
        });
      }

      await prisma.auditLog.create({
        data: {
          action: 'YENI_URUN',
          details: `${newProduct.name} (SKU: ${newProduct.sku}, Lot: ${lot}) ürünü ${qty} adet olarak depoya eklendi.`
        }
      });

      io.emit('data_changed');
      res.json(newProduct);
    } catch (error) {
      return sendProblem(res, 400, 'Ürün Eklenemedi', error.message, req);
    }
  });

  // 9. ÜRÜN SİLME (Yetkilendirilmiş)
  app.delete('/api/products/:id', authenticateToken, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const product = await prisma.product.findUnique({ where: { id } });
      if (!product) return sendProblem(res, 404, 'Ürün Bulunamadı', 'Ürün bulunamadı!', req);

      const access = await checkWarehouseAccess(prisma, req.user, product.warehouseId);
      if (!access.allowed) {
        return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
      }

      await prisma.stockMovement.deleteMany({ where: { productId: id } });
      await prisma.purchaseOrder.deleteMany({ where: { productId: id } });
      await prisma.product.delete({ where: { id } });

      await prisma.auditLog.create({
        data: {
          action: 'URUN_SILINDI',
          details: `${product.name} (SKU: ${product.sku}) ürünü sistemden silindi.`
        }
      });

      io.emit('data_changed');
      res.json({ success: true, message: "Ürün başarıyla silindi." });
    } catch (error) {
      return sendProblem(res, 500, 'Ürün Silinemedi', error.message, req);
    }
  });

  // FAZ 3: Depo İçi Zonlama ve Raf Düzeni (2D Plan)
  app.get('/api/warehouses/:id/layout', async (req, res) => {
    try {
      const { ensureRacks } = require('./picking');
      const whId = parseInt(req.params.id);
      if (Number.isInteger(whId) && whId > 0) {
        await ensureRacks(prisma, whId);
      }
      const warehouse = await prisma.warehouse.findUnique({
        where: { id: whId },
        include: {
          zones: {
            include: {
              racks: {
                include: {
                  products: true
                }
              }
            }
          }
        }
      });

      if (!warehouse) return res.status(404).json({ error: 'Depo bulunamadı.' });
      res.json(warehouse);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Müşteri Dağıtım Noktaları Listesi
  app.get('/api/customers', async (req, res) => {
    try {
      const customers = await prisma.customer.findMany();
      res.json(customers);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
}

module.exports = { register };
