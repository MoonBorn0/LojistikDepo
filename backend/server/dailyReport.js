// Günlük operasyon raporu

const { evaluateOtif } = require('../orderRules');
const { sendProblem } = require('../enterpriseRoutes');

function register(ctx) {
  const {
    app, prisma, DAILY_REPORT_FUEL_PRICE_PER_LITER, DAILY_REPORT_TRUCK_CO2_KG_PER_LITER,
    DAILY_REPORT_PLANE_CO2_KG_PER_KM, DAILY_REPORT_DRONE_CO2_KG_PER_KM, authenticateToken, simNow,
    simMinuteOfDay, promiseFor, droneMissionConsumption, orderRequiresCold
  } = ctx;

  Object.assign(ctx, { promiseOf, buildDailyReport });

  function simRange(start, end, simField = 'simAt', realField = 'createdAt') {
    const range = { gte: start, lt: end };
    return { OR: [{ [simField]: range }, { [simField]: null, [realField]: range }] };
  }

  function newestSimFirst(a, b) {
    return (b.simAt ?? b.createdAt) - (a.simAt ?? a.createdAt);
  }

  app.get('/api/sales/today', async (req, res) => {
    try {
      const now = simNow();
      const start = new Date(now.getTime() - simMinuteOfDay(now) * 60000);
      start.setUTCSeconds(0, 0);
      const end = new Date(start.getTime() + 86400000);
      const orders = await prisma.customerOrder.findMany({ where: simRange(start, end), include: { customer: true } });
      orders.sort(newestSimFirst);
      const ids = orders.flatMap(o => { try { return JSON.parse(o.itemsJson || '[]').map(i => Number(i.productId)).filter(Boolean); } catch { return []; } });
      const products = await prisma.product.findMany({ where: { id: { in: [...new Set(ids)] } } });
      const productById = new Map(products.map(p => [p.id, p]));
      const autoLogs = await prisma.auditLog.findMany({ where: { action: 'YENI_MUSTERI_SIPARISI', ...simRange(start, end) }, select: { details: true } });
      const todayAutomatedOrders = new Set(ctx.automatedOrderNumbers);
      autoLogs.forEach(log => {
        const match = String(log.details || '').match(/ORD-[A-Z0-9-]+/i);
        if (match) todayAutomatedOrders.add(match[0].toLowerCase());
      });
      const summarize = order => {
        let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {}
        const amount = items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(productById.get(Number(item.productId))?.unitPrice || item.unitPrice || 0), 0);
        const totalWeight = Number(order.totalWeight || items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.weight || 0), 0));
        const vehicle = order.assignedVehicleId ? null : null;
        return { orderNumber: order.orderNumber, customerName: order.customer.name, totalWeight, amount: Number(amount.toFixed(2)), channel: vehicle, createdAt: order.simAt ?? order.createdAt };
      };
      // Sipariş başına ayrı sorgu (ve atanan aracın tüm geçmişi) yerine bugünün siparişlerinin teslimatları tek sorguda
      const orderIdList = orders.map(order => order.id);
      const dayDeliveries = [];
      for (let i = 0; i < orderIdList.length; i += 1000) dayDeliveries.push(...await prisma.delivery.findMany({ where: { orderId: { in: orderIdList.slice(i, i + 1000) } }, select: { orderId: true, customerId: true, vehicle: { select: { type: true } } } }));
      const assignedIds = [...new Set(orders.map(order => order.assignedVehicleId).filter(Boolean))];
      const assignedType = new Map((assignedIds.length ? await prisma.vehicle.findMany({ where: { id: { in: assignedIds } }, select: { id: true, type: true } }) : []).map(v => [v.id, v.type]));
      const deliveriesByOrder = new Map();
      for (const delivery of dayDeliveries) { if (!deliveriesByOrder.has(delivery.orderId)) deliveriesByOrder.set(delivery.orderId, []); deliveriesByOrder.get(delivery.orderId).push(delivery); }
      const enriched = orders.map(order => {
        const deliveries = deliveriesByOrder.get(order.id) || [];
        const vehicleType = assignedType.get(order.assignedVehicleId);
        const drone = vehicleType === 'DRONE' || deliveries.some(d => d.vehicle.type === 'DRONE');
        const transfer = deliveries.some(d => !d.customerId && d.vehicle.type !== 'DRONE');
        const row = summarize(order);
        row.channel = drone ? 'drone' : transfer ? 'aktarma' : (deliveries.length || vehicleType) ? 'kamyon' : null;
        row._auto = todayAutomatedOrders.has(String(order.orderNumber || '').toLowerCase());
        return row;
      });
      const autoCount = enriched.filter(o => o._auto).length;
      // Genel bakıştaki saat saat akış: bugün gelen siparişler ve bugün teslim edilenler
      const delivered = await prisma.customerOrder.findMany({ where: { deliveredSimAt: { gte: start, lt: end } }, select: { deliveredSimAt: true } });
      const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, deliveries: 0 }));
      const hourOf = date => Math.floor(simMinuteOfDay(new Date(date)) / 60);
      for (const order of orders) hourly[hourOf(order.simAt ?? order.createdAt)].orders++;
      for (const order of delivered) hourly[hourOf(order.deliveredSimAt)].deliveries++;
      res.json({ hourly, currentHour: hourOf(now), count: enriched.length, revenue: Number(enriched.reduce((sum, o) => sum + o.amount, 0).toFixed(2)), autoCount, droneCount: enriched.filter(o => o.channel === 'drone').length, recent: enriched.slice(0, 6).map(({ _auto, ...row }) => row) });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // FAZ 4.5: 3D Kamyon / Konteyner Yükleme Optimizasyonu (3D Bin Packing)
  // Gunluk operasyon raporu. Tarih araligi TR (UTC+3) gunune gore hesaplanir.
  // Günlük rapor: 'YYYY-AA-GG' Türkiye günü için; yedek modülü de silmeden önce bunu çağırıp yedeğe koyar
  function dailyReportError(message) { const error = new Error(message); error.status = 400; return error; }
  function promiseOf(order) {
    return order.simAt ? promiseFor(order, 'TRUCK', order.simAt) : null;
  }

  async function buildDailyReport(dateText) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText);
    if (!match) throw dailyReportError('Tarih YYYY-AA-GG biçiminde olmalıdır.');
    const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]);
    const checkDate = new Date(Date.UTC(year, month - 1, day));
    if (checkDate.getUTCFullYear() !== year || checkDate.getUTCMonth() !== month - 1 || checkDate.getUTCDate() !== day) throw dailyReportError('Geçerli bir takvim tarihi girilmelidir.');
    const start = new Date(Date.UTC(year, month - 1, day) - 3 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const round = (value, digits = 0) => Number(Number(value || 0).toFixed(digits));
    const trHour = value => (new Date(value).getUTCHours() + 3) % 24;
    {
      const [orders, allDeliveries, openedPos, receivedPos, logs, products, autoLogs, dayReturns, dayOpsCounts, dayRefuels, notificationCount, candidates] = await Promise.all([
        prisma.customerOrder.findMany({ where: simRange(start, end), select: { id: true, orderNumber: true, itemsJson: true, assignedVehicleId: true, simAt: true, createdAt: true } }),
        prisma.delivery.findMany({ where: simRange(start, end, 'arrivedSimAt', 'arrivedAt'), select: { vehicleId: true, orderId: true, customerId: true, quantity: true, deliveredQty: true, fuelCost: true, distanceKm: true, maxTempC: true, plannedArrivalAt: true, promisedAt: true, promisedSimAt: true, arrivedAt: true, arrivedSimAt: true, windowStart: true, windowEnd: true, isReturn: true, isLoading: true, product: { select: { requiresCold: true } }, vehicle: { select: { type: true } } } }),
        prisma.purchaseOrder.findMany({ where: simRange(start, end, 'createdSimAt'), select: { poNumber: true, totalCost: true } }),
        prisma.purchaseOrder.findMany({ where: simRange(start, end, 'receivedSimAt', 'receivedAt'), select: { poNumber: true } }),
        prisma.auditLog.findMany({ where: simRange(start, end), select: { action: true, details: true, simAt: true, createdAt: true } }),
        prisma.product.findMany({ select: { quantity: true, minQuantity: true, name: true, sku: true, warehouse: { select: { name: true } } } }),
        prisma.auditLog.findMany({ where: { action: 'YENI_MUSTERI_SIPARISI', ...simRange(start, end) }, select: { details: true } }),
        prisma.returnRequest.findMany({ where: simRange(start, end), select: { status: true } }),
        // Günün iade ve bakım olayları (olay listesi 50 kayıtla sınırlı olduğu için ayrıca sayılır)
        prisma.auditLog.groupBy({ by: ['action'], where: { ...simRange(start, end), action: { in: ['IADE_DEPODA', 'BAKIM_BASLADI', 'ARAC_ARIZASI'] } }, _count: true }),
        prisma.refuelLog.findMany({ where: simRange(start, end), select: { liters: true, cost: true, kind: true } }),
        prisma.notificationLog.count({ where: simRange(start, end) }),
        prisma.customerOrder.findMany({
          where: { OR: [
            { promisedSimAt: { gte: start, lt: end } },
            { promisedSimAt: null, simAt: { gte: new Date(end.getTime() - 3 * 86400000), lt: end } }
          ] },
          include: { customer: true }
        })
      ]);
      // Kamyon/transitin boş dönüşü ve depodan yükleme etabı teslimat sayılmaz; mesafe ve yakıtı araç moduna eklenir
      const returnLegs = allDeliveries.filter(delivery => delivery.isReturn);
      const loadingLegs = allDeliveries.filter(delivery => delivery.isLoading);
      const opsCount = action => dayOpsCounts.find(row => row.action === action)?._count || 0;
      // Saat aralığı uyumu: pencereli müşteri duraklarında simülasyon varış saati pencere içinde mi
      const windowStats = () => {
        const stops = allDeliveries.filter(d => d.windowStart != null && d.windowEnd != null);
        const inWindow = stops.filter(d => { const m = simMinuteOfDay(d.arrivedSimAt ?? d.arrivedAt); return m >= d.windowStart && m < d.windowEnd; }).length;
        return { windowStops: stops.length, windowCompliancePct: stops.length ? round(inWindow * 100 / stops.length, 1) : null };
      };
      const deliveries = allDeliveries.filter(delivery => !delivery.isReturn && !delivery.isLoading);
      const returnKm = returnLegs.reduce((sum, delivery) => sum + Number(delivery.distanceKm || 0), 0);
      const productIds = orders.flatMap(order => { try { return JSON.parse(order.itemsJson || '[]').map(item => Number(item.productId)).filter(Boolean); } catch { return []; } });
      const orderProducts = await prisma.product.findMany({ where: { id: { in: [...new Set(productIds)] } }, select: { id: true, unitPrice: true } });
      const priceById = new Map(orderProducts.map(product => [product.id, Number(product.unitPrice || 0)]));
      const relatedOrders = await prisma.customerOrder.findMany({ where: { id: { in: [...new Set(deliveries.map(delivery => delivery.orderId).filter(Boolean))] } }, select: { id: true, itemsJson: true } });
      const coldOrderIds = new Set(relatedOrders.filter(orderRequiresCold).map(order => order.id));
      const orderRevenue = order => { let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {} return items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(priceById.get(Number(item.productId)) ?? item.unitPrice ?? 0), 0); };
      const revenueByOrder = new Map(orders.map(order => [order.id, orderRevenue(order)]));
      const autoNumbers = new Set(autoLogs.map(log => (String(log.details || '').match(/ORD-[A-Z0-9-]+/i) || [])[0]?.toLowerCase()).filter(Boolean));
      const autoCount = orders.filter(order => autoNumbers.has(String(order.orderNumber || '').toLowerCase())).length;
      const orderDeliveries = orders.length ? await prisma.delivery.findMany({ where: { OR: [{ orderId: { in: orders.map(order => order.id) } }, { vehicleId: { in: orders.map(order => order.assignedVehicleId).filter(Boolean) } }] }, select: { orderId: true, vehicleId: true, vehicle: { select: { type: true } } } }) : [];
      const droneOrderCount = orders.filter(order => orderDeliveries.some(delivery => delivery.vehicle.type === 'DRONE' && (delivery.orderId === order.id || delivery.vehicleId === order.assignedVehicleId))).length;
      const revenue = orders.reduce((sum, order) => sum + revenueByOrder.get(order.id), 0);
      const byMode = { truck: 0, van: 0, plane: 0, drone: 0 };
      const distance = { truck: 0, van: 0, plane: 0, drone: 0 };
      const fuel = { truck: 0, van: 0, plane: 0 };
      for (const leg of [...returnLegs, ...loadingLegs]) {
        const mode = leg.vehicle.type === 'VAN' ? 'van' : 'truck';
        distance[mode] += Number(leg.distanceKm || 0);
        fuel[mode] += Number(leg.fuelCost || 0);
      }
      let coldTrips = 0; let maxTempC = null;
      const droneBatteryUse = []; // görev başı batarya tüketimi (%), batarya modeliyle aynı formül
      for (const delivery of deliveries) {
        const mode = delivery.vehicle.type === 'DRONE'
          ? 'drone'
          : delivery.vehicle.type === 'PLANE'
            ? 'plane'
            : delivery.vehicle.type === 'VAN'
              ? 'van'
              : 'truck';
        byMode[mode]++;
        distance[mode] += Number(delivery.distanceKm || 0);
        if (mode !== 'drone') fuel[mode] += Number(delivery.fuelCost || 0);
        else droneBatteryUse.push(droneMissionConsumption(Number(delivery.distanceKm || 0) / 2));
        if (delivery.product?.requiresCold || coldOrderIds.has(delivery.orderId)) coldTrips++;
        if (delivery.maxTempC != null) maxTempC = maxTempC == null ? Number(delivery.maxTempC) : Math.max(maxTempC, Number(delivery.maxTempC));
      }
      const dueOrders = candidates.filter(order => {
        const due = order.promisedSimAt ?? promiseOf(order);
        return due != null && due >= start && due < end;
      });
      const counts = evaluateOtif(dueOrders, simNow(), promiseOf);
      const pct = count => counts.evaluated ? round(count * 100 / counts.evaluated, 1) : null;
      const onTimePct = pct(counts.onTime);
      const inFullPct = pct(counts.inFull);
      const otifPct = pct(counts.otif);
      const fuelCost = fuel.truck + fuel.van + fuel.plane;
      const fuelLiters = fuelCost / DAILY_REPORT_FUEL_PRICE_PER_LITER;
      const co2Kg = {
        truck: round(fuel.truck / DAILY_REPORT_FUEL_PRICE_PER_LITER * DAILY_REPORT_TRUCK_CO2_KG_PER_LITER, 1),
        van: round(fuel.van / DAILY_REPORT_FUEL_PRICE_PER_LITER * DAILY_REPORT_TRUCK_CO2_KG_PER_LITER, 1),
        plane: round(distance.plane * DAILY_REPORT_PLANE_CO2_KG_PER_KM, 1),
        drone: round(distance.drone * DAILY_REPORT_DRONE_CO2_KG_PER_KM, 1),
        total: 0
      };
      co2Kg.total = round(co2Kg.truck + co2Kg.van + co2Kg.plane + co2Kg.drone, 1);
      const distanceSummary = {
        truck: round(distance.truck, 1),
        van: round(distance.van, 1),
        plane: round(distance.plane, 1),
        drone: round(distance.drone, 1)
      };
      const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, deliveries: 0, revenue: 0 }));
      for (const order of orders) { const bucket = hourly[trHour(order.simAt ?? order.createdAt)]; bucket.orders++; bucket.revenue += revenueByOrder.get(order.id); } for (const delivery of deliveries) hourly[trHour(delivery.arrivedSimAt ?? delivery.arrivedAt)].deliveries++; hourly.forEach(bucket => { bucket.revenue = round(bucket.revenue, 2); });
      const incidentActions = new Set(['ARAC_OLAYI', 'GEOFENCE_UYARI', 'ARAC_ARIZASI', 'ARAC_ONARILDI', 'YOL_KAPANDI', 'YOL_ACILDI', 'SOGUK_ZINCIR_ALARM', 'SOGUK_ZINCIR_NORMAL', 'DRONE_TESLIMAT', 'OTOMATIK_TEDARIK', 'YENIDEN_ROTA_BULUNAMADI', 'YENIDEN_ROTALAMA', 'SURUCU_MOLA', 'SURUCU_DINLENME', 'SURUCU_DEVAM']);
      const incidents = logs.sort(newestSimFirst).slice(0, 50).filter(log => incidentActions.has(log.action)).map(log => ({ time: new Date(log.simAt ?? log.createdAt).toISOString(), type: log.action.includes('GEOFENCE') ? 'GEOFENCE' : log.action.includes('ARAC_') ? 'ARIZA' : log.action.includes('YOL_') ? 'YOL_KAPAMA' : log.action.includes('SOGUK') ? 'SOGUK_ZINCIR' : log.action.startsWith('SURUCU_') ? 'SURUCU' : 'DIGER', text: String(log.details || '').replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, '').replace(/\s{2,}/g, ' ').trim() }));
      const criticalItems = products.filter(product => Number(product.quantity) <= Number(product.minQuantity)).slice(0, 20).map(product => ({ warehouse: product.warehouse.name, product: product.name, sku: product.sku, quantity: product.quantity, minQuantity: product.minQuantity }));
      const autoOpened = openedPos.filter(po => String(po.poNumber).startsWith('PO-AUTO-')); const manualOpened = openedPos.length - autoOpened.length; const autoReceived = receivedPos.filter(po => String(po.poNumber).startsWith('PO-AUTO-')).length;
      return { date: dateText, generatedAt: new Date().toISOString(), notifications: { count: notificationCount }, returns: { opened: dayReturns.length, received: opsCount('IADE_DEPODA') }, maintenance: { services: opsCount('BAKIM_BASLADI'), breakdowns: opsCount('ARAC_ARIZASI') }, fuel: { refuels: dayRefuels.length, onRoad: dayRefuels.filter(r => r.kind !== 'DEPODA').length, atDepot: dayRefuels.filter(r => r.kind === 'DEPODA').length, liters: round(dayRefuels.reduce((sum, r) => sum + r.liters, 0), 1), cost: Math.round(dayRefuels.reduce((sum, r) => sum + r.cost, 0)) }, sales: { count: orders.length, revenue: round(revenue, 2), autoCount, manualCount: orders.length - autoCount, droneCount: droneOrderCount, avgOrderValue: orders.length ? round(revenue / orders.length, 2) : 0 }, deliveries: { ...windowStats(), completedTrips: deliveries.length, byMode, distance: distanceSummary, truckCustomerDrops: deliveries.filter(delivery => delivery.customerId && delivery.vehicle.type === 'TRUCK').length, returnKm: round(returnKm, 1), totalKm: round(distance.truck + distance.van + distance.plane + distance.drone, 1), fuelCost: round(fuelCost, 2), fuelLiters: round(fuelLiters, 1), co2Kg, onTimePct, inFullPct, otifPct }, drone: { missions: byMode.drone, avgBatteryUsePct: droneBatteryUse.length ? round(droneBatteryUse.reduce((a, v) => a + v, 0) / droneBatteryUse.length, 1) : null, weatherBlocks: null }, procurement: { autoPoOpened: autoOpened.length, autoPoReceived: autoReceived, manualPoOpened: manualOpened, spend: round(openedPos.reduce((sum, po) => sum + Number(po.totalCost || 0), 0), 2) }, coldChain: { alarms: logs.filter(log => log.action === 'SOGUK_ZINCIR_ALARM').length, maxTempC: maxTempC == null ? null : round(maxTempC, 1), tripsWithColdCargo: coldTrips }, incidents, stock: { criticalCount: criticalItems.length, criticalItems }, hourly };
    }
  }
  app.get('/api/reports/daily', authenticateToken, async (req, res) => {
    const dateText = req.query.date ? String(req.query.date) : new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(simNow());
    try { res.json(await buildDailyReport(dateText)); } catch (error) {
      if (error.status === 400) return sendProblem(res, 400, 'Geçersiz tarih', error.message, req);
      return sendProblem(res, 500, 'Günlük rapor oluşturulamadı', error.message, req);
    }
  });
}

module.exports = { register };
