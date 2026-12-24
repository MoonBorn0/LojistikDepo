// Kamyon, drone ve aktarma merkezi sevkiyatı

const { clusterByRegion, selectTruckOrders } = require('../orderRules');

function register(ctx) {
  const {
    prisma, io, AI_SERVICE_URL, DRONE_MAX_PAYLOAD_KG, DRONE_MAX_RANGE_KM, DRONE_HOME_RADIUS_KM,
    PLANE_MIN_DISTANCE_KM, DRONE_BATTERY_RESERVE_PCT, DRIVER_MAX_DAILY_H, TRUCK_AVG_SPEED_KMH,
    TRUCK_FUEL_L_PER_KM, TRUCK_REFUEL_THRESHOLD, TRUCK_REFUEL_H, BREAKDOWN_REPAIR_H,
    DAILY_REPORT_FUEL_PRICE_PER_LITER, TRUCK_GROUP_WAIT_SIM_H, calculateHaversineDistance, simNow,
    formatSimTime, simStampLabel, simMinuteOfDay, isDeliveryHour, deliveryWindow, promiseFor, windowText,
    customerNotification, plannedWindowArrival, getDroneWeather, computeDroneRoute, droneBatteryReservations,
    getDroneBattery, persistDroneBatteries, droneMissionConsumption, emitDroneBattery, orderRequiresCold,
    computeLegRoute
  } = ctx;

  Object.assign(ctx, {
    truckOrderItems, orderSourceId, isDroneSuitableFrom, startTruckReturn, receiveVehicleReturns,
    hasSpareTruck, dispatchTruckDeliveries, tryLaunchDroneDelivery, tryLaunchHubDelivery,
    dispatchWaitingHubOrders
  });

  const droneLaunchReasons = new Map();

  function truckOrderItems(order) {
    try { return JSON.parse(order.itemsJson || '[]'); } catch { return []; }
  }

  function orderSourceId(order) {
    return Number(truckOrderItems(order)[0]?.warehouseId || 0);
  }

  function isDroneSuitableFrom(order, source) {
    return Boolean(source && !orderRequiresCold(order) && Number(order.totalWeight || 0) <= DRONE_MAX_PAYLOAD_KG &&
      calculateHaversineDistance(source.latitude, source.longitude, order.customer.latitude, order.customer.longitude) <= DRONE_MAX_RANGE_KM);
  }

  async function optimizeTruckStopOrder(source, orders, vehicle) {
    // Durak kimliği sipariş kimliğidir: aynı müşteriye birden çok sipariş gidebilir.
    const customers = orders.map(order => ({ id: order.id, name: order.customer.name, latitude: order.customer.latitude, longitude: order.customer.longitude, demand: Number(order.totalWeight || 0) || 1, order }));
    try {
      const response = await fetch(AI_SERVICE_URL + '/api/optimize/vrp', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          depot: { id: source.id, name: source.name, latitude: source.latitude, longitude: source.longitude },
          vehicles: [{ id: vehicle.id, plate: vehicle.plate, capacity: vehicle.capacity || 5000 }],
          customers: customers.map(customer => ({ id: customer.id, name: customer.name, latitude: customer.latitude, longitude: customer.longitude, demand: customer.demand || 50, timeWindowStart: customer.order.customer.windowStart, timeWindowEnd: customer.order.customer.windowEnd, serviceTimeMinutes: 15 })),
          startMinute: simMinuteOfDay(simNow())
        })
      });
      if (response.ok) {
        const result = await response.json();
        const stops = result.routes?.find(route => !route.vehicle_id || route.vehicle_id === vehicle.id || route.vehicleId === vehicle.id)?.stops;
        if (Array.isArray(stops) && stops.length) {
          const byId = new Map(customers.map(customer => [customer.id, customer]));
          const ordered = stops.map(stop => byId.get(Number(stop.id || stop.customer_id))).filter(Boolean);
          if (ordered.length === customers.length && new Set(ordered).size === customers.length) return ordered.map(stop => stop.order);
        }
      }
    } catch {}
    // Yedek sıralama: önce pencere bitişi erken olan; aynı pencerede en yakın komşu (2-opt pencereyi bozacağı için uygulanmaz)
    const remaining = [...customers];
    const route = [];
    let current = source;
    while (remaining.length) {
      const earliestEnd = Math.min(...remaining.map(c => c.order.customer.windowEnd ?? 1440));
      const candidates = remaining.filter(c => (c.order.customer.windowEnd ?? 1440) === earliestEnd);
      const next = candidates.sort((a, b) => calculateHaversineDistance(current.latitude, current.longitude, a.latitude, a.longitude) - calculateHaversineDistance(current.latitude, current.longitude, b.latitude, b.longitude))[0];
      remaining.splice(remaining.indexOf(next), 1);
      route.push(next);
      current = next;
    }
    return route.map(stop => stop.order);
  }

  // Son müşteri durağından en yakın açık depoya boş dönüş etabı açar. Dönüş yakıta, mesafeye ve sürücü süresine sayılır.
  async function startTruckReturn(vehicle, from) {
    try {
      const warehouses = await prisma.warehouse.findMany({ where: { isOpen: true } });
      const target = warehouses
        .map(w => ({ w, km: calculateHaversineDistance(from.latitude, from.longitude, w.latitude, w.longitude) }))
        .sort((a, b) => a.km - b.km)[0]?.w;
      if (!target) throw new Error('Açık depo yok.');
      const leg = await computeLegRoute(vehicle, from, target, 0);
      await prisma.delivery.create({ data: {
        vehicleId: vehicle.id, warehouseId: target.id, sourceId: null, productId: null, quantity: 0, isReturn: true,
        distanceKm: leg.distanceKm, fuelCost: Math.round(leg.fuelLiters * 42.50), routeJson: JSON.stringify(leg.coordinates),
        currentStep: 0, totalSteps: leg.coordinates.length - 1, pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 300)),
        status: 'Yolda', departedAt: new Date()
      } });
      await prisma.auditLog.create({ data: { action: 'KAMYON_DONUS', details: `${vehicle.plate} son teslimatı bitirdi; ${target.name} deposuna dönüyor (${leg.distanceKm.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km).` } });
      return { warehouse: target, coordinates: leg.coordinates };
    } catch (error) {
      console.error('Kamyon dönüş etabı açılamadı:', error.message);
      await prisma.vehicle.updateMany({ where: { id: vehicle.id, status: 'Transferde' }, data: { status: vehicle.maintenanceAfterTrip ? 'Bakımda' : 'Boşta', maintenanceRemainingH: vehicle.maintenanceAfterTrip ? BREAKDOWN_REPAIR_H : 0, maintenanceAfterTrip: false } });
      return null;
    }
  }

  async function receiveVehicleReturns(vehicleId, warehouse) {
    const returns = await prisma.returnRequest.findMany({ where: { vehicleId, status: 'ARACTA' } });
    for (const request of returns) {
      let items = []; try { items = JSON.parse(request.itemsJson || '[]'); } catch {}
      await prisma.$transaction(async tx => {
        for (const item of items) {
          const qty = Number(item.quantity ?? item.qty ?? 0); if (!qty) continue;
          const source = item.productId ? await tx.product.findUnique({ where: { id: Number(item.productId) } }) : await tx.product.findFirst({ where: { sku: item.sku, warehouseId: request.warehouseId } });
          if (!source) continue;
          let target = await tx.product.findFirst({ where: { warehouseId: warehouse.id, sku: source.sku } });
          if (target) target = await tx.product.update({ where: { id: target.id }, data: { quantity: { increment: qty } } });
          else target = await tx.product.create({ data: { name: source.name, sku: source.sku, category: source.category, requiresCold: source.requiresCold, quantity: qty, minQuantity: source.minQuantity, unitPrice: source.unitPrice, lotNumber: source.lotNumber, expiryDate: source.expiryDate, weight: source.weight, volume: source.volume, warehouseId: warehouse.id } });
          await tx.stockMovement.create({ data: { productId: target.id, warehouseId: warehouse.id, type: 'IADE', quantity: qty, unitPrice: source.unitPrice || 0, totalAmount: qty * Number(source.unitPrice || 0), lotNumber: source.lotNumber, expiryDate: source.expiryDate, reference: request.returnNumber, notes: 'Müşteri iadesi depoya alındı.', performedBy: vehicleId.toString() } });
        }
        await tx.returnRequest.update({ where: { id: request.id }, data: { status: 'DEPODA', receivedWarehouseId: warehouse.id, receivedAt: simNow() } });
        await tx.auditLog.create({ data: { action: 'IADE_DEPODA', details: `${request.returnNumber} ${warehouse.name} deposuna alındı.` } });
      });
      const order = await prisma.customerOrder.findUnique({ where: { id: request.orderId }, include: { customer: true } });
      await customerNotification(order, 'IADE_ALINDI', `${request.returnNumber} iadeniz ${warehouse.name} deposuna alındı.`);
    }
  }

  // "3 sipariş ve 1 iade alımıyla" gibi sefer içeriği metni
  function tripStopText(stops) {
    const pickups = stops.filter(stop => stop.isPickup).length;
    const drops = stops.length - pickups;
    const parts = [drops ? `${drops} sipariş` : null, pickups ? `${pickups} iade alımı` : null].filter(Boolean);
    return parts.join(' ve ') + (pickups ? 'yla' : 'le');
  }

  // Bekleyen müşteri seferi sayısı kadar kamyon dağıtıma ayrılır; transfer ve aktarma yalnızca fazlasını kullanır.
  async function hasSpareTruck() {
    const [orders, warehouses, idle] = await Promise.all([
      prisma.customerOrder.findMany({ where: { status: 'BEKLIYOR' }, include: { customer: true } }),
      prisma.warehouse.findMany(),
      prisma.vehicle.count({ where: { type: 'TRUCK', status: 'Boşta', restType: null } })
    ]);
    const trips = warehouses.reduce((sum, source) => sum + clusterByRegion(
      orders.filter(order => orderSourceId(order) === source.id && !isDroneSuitableFrom(order, source)), source, calculateHaversineDistance).length, 0);
    return idle > trips;
  }

  async function dispatchTruckDeliveries() {
    if (!isDeliveryHour() || !ctx.automationState.autoTruckDispatch || ctx.simulationSpeed === 0 || dispatchTruckDeliveries.running) return;
    dispatchTruckDeliveries.running = true;
    try {
      const orders = await prisma.customerOrder.findMany({
        where: { OR: [
          { status: 'BEKLIYOR' },
          { status: 'DAGITIMDA', assignedVehicleId: null }
        ] }, include: { customer: true }, orderBy: { createdAt: 'asc' }
      });
      // İade alımları, siparişin çıkış deposundan çıkan seferlere alım durağı olarak eklenir
      const pendingReturns = await prisma.returnRequest.findMany({ where: { status: 'TALEP' }, orderBy: { createdAt: 'asc' } });
      const returnCustomers = pendingReturns.length ? await prisma.customer.findMany({ where: { id: { in: [...new Set(pendingReturns.map(r => r.customerId))] } } }) : [];
      const returnCustomerById = new Map(returnCustomers.map(c => [c.id, c]));
      const pickupStops = pendingReturns.filter(r => returnCustomerById.has(r.customerId)).map(r => ({
        id: 1000000 + r.id, isPickup: true, request: r, customer: returnCustomerById.get(r.customerId), customerId: r.customerId,
        totalWeight: r.totalWeight, simAt: r.simAt, createdAt: r.createdAt, itemsJson: null, orderNumber: r.returnNumber, promisedAt: null
      }));
      const sourceIds = [...new Set([...orders.map(orderSourceId), ...pendingReturns.map(r => r.warehouseId)].filter(Boolean))];
      const warehouses = await prisma.warehouse.findMany({ where: { id: { in: sourceIds } } });
      const warehouseById = new Map(warehouses.map(warehouse => [warehouse.id, warehouse]));
      const activeOrderIds = new Set((await prisma.delivery.findMany({ where: { orderId: { in: orders.map(order => order.id) }, status: { in: ['Yolda', 'Sırada'] } }, select: { orderId: true } })).map(delivery => delivery.orderId));
      const groups = new Map();
      // Optimizasyon, kayıt ve bildirimler aynı etkin saatleri kullanır.
      const addStop = (sourceId, order) => {
        const window = deliveryWindow(order.customer);
        if (!window) return;
        if (!groups.has(sourceId)) groups.set(sourceId, []);
        groups.get(sourceId).push({ ...order, customer: { ...order.customer, ...window } });
      };
      for (const order of orders) {
        const source = warehouseById.get(orderSourceId(order));
        if (!source || isDroneSuitableFrom(order, source)) continue;
        // Hafif siparişlerde önce alternatif depo ve aktarma denenir. Kamyon ancak BEKLIYOR'a düşünce alır.
        if (order.status === 'DAGITIMDA' && ((!orderRequiresCold(order) && order.totalWeight <= DRONE_MAX_PAYLOAD_KG) || order.assignedVehicleId || activeOrderIds.has(order.id))) continue;
        addStop(source.id, { ...order, promisedSimAt: order.simAt ? promiseFor(order, 'TRUCK', order.simAt) : order.promisedSimAt });
      }
      for (const stop of pickupStops) {
        if (!warehouseById.has(stop.request.warehouseId)) continue;
        addStop(stop.request.warehouseId, stop);
      }
      for (const group of groups.values()) group.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      const trips = [...groups].flatMap(([sourceId, group]) =>
        clusterByRegion(group, warehouseById.get(sourceId), calculateHaversineDistance).map(cluster => [sourceId, cluster]));
      for (let [sourceId, group] of trips) {
        const oldestAge = simNow().getTime() - new Date(group[0].simAt || group[0].createdAt).getTime();
        if (group.length < 3 && oldestAge < TRUCK_GROUP_WAIT_SIM_H * 3600000) continue;
        const idle = await prisma.vehicle.findMany({ where: { type: 'TRUCK', status: 'Boşta', restType: null } });
        let vehicles = idle;
        if (group.some(orderRequiresCold)) {
          vehicles = idle.filter(vehicle => vehicle.refrigerated);
          // Boşta frigorifik kamyon yoksa soğuk ürünler bekler, diğerleri yola çıkar
          if (!vehicles.length) { vehicles = idle; group = group.filter(order => !orderRequiresCold(order)); }
        }
        const source = warehouseById.get(sourceId);
        const eligible = vehicles.filter(vehicle => group.some(order => Number(order.totalWeight || 0) <= Number(vehicle.capacity || 5000)));
        if (!eligible.length) continue;
        const vehicle = eligible.sort((a, b) => {
          const aRemaining = DRIVER_MAX_DAILY_H - Number(a.drivingHours || 0);
          const bRemaining = DRIVER_MAX_DAILY_H - Number(b.drivingHours || 0);
          const tripHours = group.reduce((sum, order) => sum + calculateHaversineDistance(source.latitude, source.longitude, order.customer.latitude, order.customer.longitude), 0) / TRUCK_AVG_SPEED_KMH;
          const aToSource = calculateHaversineDistance(a.latitude, a.longitude, source.latitude, source.longitude);
          const bToSource = calculateHaversineDistance(b.latitude, b.longitude, source.latitude, source.longitude);
          return (tripHours <= aRemaining ? 0 : 1) - (tripHours <= bRemaining ? 0 : 1) || aToSource - bToSource;
        })[0];
        const selected = selectTruckOrders(group, Number(vehicle.capacity || 5000));
        if (!selected.length) continue;
        const load = selected.reduce((sum, order) => sum + Number(order.totalWeight || 0), 0);
        const byCustomer = new Map(selected.map(order => [order.customerId, []]));
        for (const order of selected) byCustomer.get(order.customerId).push(order);
        const stops = [...byCustomer.values()].map(list => ({ ...list[0], totalWeight: list.reduce((sum, order) => sum + Number(order.totalWeight || 0), 0) }));
        const ordered = (await optimizeTruckStopOrder(source, stops, vehicle)).flatMap(stop => byCustomer.get(stop.customerId));
        const legs = [];
        let from = source;
        let remainingWeight = load;
        for (const order of ordered) {
          const leg = await computeLegRoute(vehicle, from, order.customer, remainingWeight);
          legs.push({ order, leg, from });
          remainingWeight -= Number(order.totalWeight || 0);
          from = order.customer;
        }
        const totalDistance = legs.reduce((sum, item) => sum + item.leg.distanceKm, 0);
        const tripCreatedAt = new Date();
        const departure = simNow();
        let plannedAt = departure;
        const tankL = Number(vehicle.tankCapacityL || 600);
        let fuelEstimate = tankL; // kamyon depodan dolu çıkar
        const plannedLegs = legs.map((item, index) => {
          fuelEstimate -= Number(item.leg.distanceKm || 0) * TRUCK_FUEL_L_PER_KM;
          if (fuelEstimate < tankL * TRUCK_REFUEL_THRESHOLD) { plannedAt = new Date(plannedAt.getTime() + TRUCK_REFUEL_H * 3600000); fuelEstimate = tankL; }
          const arrival = plannedWindowArrival(item.order.customer, item.leg.distanceKm, plannedAt);
          const sameStop = legs[index + 1]?.order.customerId === item.order.customerId;
          plannedAt = sameStop ? arrival : new Date(arrival.getTime() + 15 * 60000);
          return { ...item, plannedArrivalAt: arrival };
        });
        const started = await prisma.$transaction(async tx => {
          if (!isDeliveryHour()) return false;
          const claim = await tx.vehicle.updateMany({ where: { id: vehicle.id, status: 'Boşta', restType: null }, data: { status: 'Transferde', latitude: source.latitude, longitude: source.longitude } });
          if (!claim.count) throw new Error('Kamyon az önce başka bir göreve atandı.');
          for (let i = 0; i < plannedLegs.length; i++) {
            const { order, leg, plannedArrivalAt } = plannedLegs[i];
            const items = truckOrderItems(order.isPickup ? order.request : order);
            const quantity = items.reduce((sum, item) => sum + Number(item.quantity ?? item.qty ?? 0), 0); // eski siparişlerde alan adı qty
            if (order.isPickup) {
              await tx.delivery.create({ data: { vehicleId: vehicle.id, warehouseId: source.id, sourceId: source.id, orderId: null, customerId: order.customerId, returnRequestId: order.request.id, productId: null, quantity, distanceKm: leg.distanceKm, fuelCost: Number((leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)), createdAt: tripCreatedAt, ...(i === 0 ? { departedAt: tripCreatedAt } : {}), status: i === 0 ? 'Yolda' : 'Sırada', routeJson: JSON.stringify(leg.coordinates), currentStep: 0, totalSteps: Math.max(0, leg.coordinates.length - 1), pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 300)), isFlight: false, windowStart: order.customer.windowStart, windowEnd: order.customer.windowEnd, plannedArrivalAt, promisedAt: plannedArrivalAt } });
              await tx.returnRequest.update({ where: { id: order.request.id }, data: { status: 'PLANLANDI', vehicleId: vehicle.id } });
              continue;
            }
            await tx.delivery.create({ data: { vehicleId: vehicle.id, warehouseId: source.id, sourceId: source.id, orderId: order.id, customerId: order.customerId, productId: null, quantity, distanceKm: leg.distanceKm, fuelCost: Number((leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)), windowStart: order.customer.windowStart, windowEnd: order.customer.windowEnd, plannedArrivalAt, promisedAt: plannedArrivalAt, promisedSimAt: order.promisedSimAt, createdAt: tripCreatedAt, ...(i === 0 ? { departedAt: tripCreatedAt } : {}), status: i === 0 ? 'Yolda' : 'Sırada', routeJson: JSON.stringify(leg.coordinates), currentStep: 0, totalSteps: Math.max(0, leg.coordinates.length - 1), pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 300)), isFlight: false } });
            await tx.customerOrder.update({ where: { id: order.id }, data: { status: 'DAGITIMDA', workflowStage: 'VRP_DAGITIM', assignedVehicleId: vehicle.id, promisedSimAt: order.promisedSimAt } });
          }
          await tx.auditLog.create({ data: { action: 'KAMYON_DAGITIM', details: `${vehicle.plate}, ${source.name} deposundan ${tripStopText(selected)} müşteri dağıtımına çıktı (${totalDistance.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km).` } });
          return true;
        }, { maxWait: 10000, timeout: 20000 }); // bağlantı havuzu meşgulken 2 sn'de vazgeçip seferi kaçırmasın
        if (!started) return;
        io.emit('route_started', { vehicleId: vehicle.id, route: legs[0].leg.coordinates.map(c => [c[1], c[0]]), isFlight: false });
        io.emit('truck_dispatch', { plate: vehicle.plate, warehouseName: source.name, orderCount: selected.length, distanceKm: Number(totalDistance.toFixed(2)) });
        for (const item of plannedLegs) {
          if (item.order.isPickup) {
            await customerNotification({ id: item.order.request.orderId, orderNumber: item.order.request.returnNumber, customer: item.order.customer }, 'IADE_ALIM', `${item.order.request.returnNumber} iade alımınız yaklaşık ${simStampLabel(item.plannedArrivalAt)} için planlandı.`);
            io.emit('return_changed');
            continue;
          }
          const { windowStart, windowEnd } = item.order.customer;
          const eta = simStampLabel(item.plannedArrivalAt);
          await customerNotification(item.order, 'YOLA_CIKTI', `${item.order.orderNumber} siparişiniz yola çıktı. Tahmini teslim ${eta} (teslimat aralığınız ${windowText(windowStart, windowEnd)}).`);
          const todayEnd = Math.floor(departure.getTime() / 60000) + windowEnd - simMinuteOfDay(departure);
          if (item.plannedArrivalAt.getTime() >= todayEnd * 60000) await customerNotification(item.order, 'GECIKME', `${item.order.orderNumber} bugünkü teslimat aralığına yetişemiyor. Yeni tahmini teslim ${eta}.`);
        }
        io.emit('data_changed');
      }
    } catch (error) { console.error('Kamyon dağıtım hatası:', error.message); } finally { dispatchTruckDeliveries.running = false; }
  }

  // ŞEHİR İÇİ DRONE TESLİMATI: Sipariş drone sınırlarına uyuyorsa depodaki boşta bir drone'u
  // depo → müşteri → depo görevine çıkarır. Uymuyorsa null döner (sipariş kamyona kalır).
  async function tryLaunchDroneDelivery(order, warehouse, promisedSimAt = order.promisedSimAt) {
    if (!isDeliveryHour() || orderRequiresCold(order)) return null;
    const customer = order.customer;
    if (!warehouse || !customer) return null;
    if ((order.totalWeight || 0) > DRONE_MAX_PAYLOAD_KG) return null;
    const weather = await getDroneWeather(warehouse.latitude, warehouse.longitude, warehouse.id);
    if (!weather.flyable) {
      droneLaunchReasons.set(order.id || `demo-${warehouse.id}`, `Hava uygun değil: ${weather.reason}`);
      return null;
    }
    const route = computeDroneRoute(warehouse, customer);
    if (!route.coordinates) {
      droneLaunchReasons.set(order.id || `demo-${warehouse.id}`, `Uçuşa yasak bölge: ${route.zone.name}`);
      return null;
    }
    const distanceKm = route.distanceKm;
    if (distanceKm > DRONE_MAX_RANGE_KM) return null;

    const idleDrones = await prisma.vehicle.findMany({ where: { type: 'DRONE', status: 'Boşta' } });
    const drone = idleDrones.find(d =>
      calculateHaversineDistance(d.latitude, d.longitude, warehouse.latitude, warehouse.longitude) <= DRONE_HOME_RADIUS_KM &&
      getDroneBattery(d.id).batteryPct - (droneBatteryReservations.get(d.id)?.requiredBattery || 0) >= droneMissionConsumption(distanceKm) + DRONE_BATTERY_RESERVE_PCT
    );
    if (!drone) return null;
    const requiredBattery = droneMissionConsumption(distanceKm);

    const outbound = route.coordinates;
    const returnRoute = computeDroneRoute(customer, warehouse);
    if (!returnRoute.coordinates) {
      droneLaunchReasons.set(order.id || `demo-${warehouse.id}`, `Uçuşa yasak bölge: ${returnRoute.zone.name}`);
      return null;
    }
    const inbound = returnRoute.coordinates.slice(1);
    const coordinates = [...outbound, ...inbound];

    const claimed = await prisma.$transaction(async (tx) => {
      if (!isDeliveryHour()) return false;
      const claim = await tx.vehicle.updateMany({
        where: { id: drone.id, status: 'Boşta' },
        data: { status: 'Transferde' }
      });
      if (claim.count === 0) return false;
      if (order.id && +promisedSimAt !== +order.promisedSimAt) {
        await tx.customerOrder.update({ where: { id: order.id }, data: { promisedSimAt } });
      }
      const delivery = await tx.delivery.create({
        data: {
          vehicleId: drone.id,
          warehouseId: warehouse.id, // görev sonunda drone bu depoya döner
          sourceId: warehouse.id,
          orderId: order.id || null,
          distanceKm: Number((distanceKm * 2).toFixed(2)),
          fuelCost: 0,
          promisedAt: new Date(Date.now() + 3600 * 1000),
          promisedSimAt,
          status: 'Yolda',
          routeJson: JSON.stringify(coordinates),
          currentStep: 0,
          totalSteps: coordinates.length - 1,
          pointsPerStep: 1,
          isFlight: false
        }
      });
      return delivery.id;
    });
    if (!claimed) return null;
    const battery = getDroneBattery(drone.id);
    droneBatteryReservations.set(drone.id, { deliveryId: claimed, requiredBattery, startBattery: battery.batteryPct });
    battery.charging = false;
    await persistDroneBatteries([drone.id]);
    emitDroneBattery(true);

    io.emit('route_started', { vehicleId: drone.id, route: coordinates.map(c => [c[1], c[0]]), isFlight: false, isDrone: true });
    await customerNotification({ ...order, promisedSimAt }, 'YOLA_CIKTI', `${order.orderNumber} siparişiniz yola çıktı. Tahmini teslim ${formatSimTime(new Date(simNow().getTime() + (distanceKm / 70) * 3600000))}.`);
    return { drone, deliveryId: claimed, distanceKm: Number(distanceKm.toFixed(2)), requiredBattery };
  }

  // AKTARMA MERKEZİ: Hafif sipariş müşterinin şehrinden uzaktaki depodan çıkıyorsa, yük kamyon/uçakla
  // müşteriye en yakın depoya (aktarma merkezi) taşınır; varışta drone'a aktarılır. Uygun değilse null döner.
  async function tryLaunchHubDelivery(order, source) {
    if (!isDeliveryHour() || orderRequiresCold(order)) return null;
    const customer = order.customer;
    if (!source || !customer) return null;
    if ((order.totalWeight || 0) > DRONE_MAX_PAYLOAD_KG) return null;
    if (calculateHaversineDistance(source.latitude, source.longitude, customer.latitude, customer.longitude) <= DRONE_MAX_RANGE_KM) return null;

    const [warehouses, drones] = await Promise.all([
      prisma.warehouse.findMany({ where: { isOpen: true } }),
      prisma.vehicle.findMany({ where: { type: 'DRONE' } })
    ]);
    const hub = warehouses
      .filter(w => w.id !== source.id)
      .map(w => ({ w, km: calculateHaversineDistance(w.latitude, w.longitude, customer.latitude, customer.longitude) }))
      .filter(x => x.km <= DRONE_MAX_RANGE_KM)
      .filter(x => drones.some(d => calculateHaversineDistance(d.latitude, d.longitude, x.w.latitude, x.w.longitude) <= DRONE_HOME_RADIUS_KM))
      .sort((a, b) => a.km - b.km)[0]?.w;
    if (!hub) return null;

    const lineHaulKm = calculateHaversineDistance(source.latitude, source.longitude, hub.latitude, hub.longitude);
    const idle = await prisma.vehicle.findMany({ where: { status: 'Boşta', type: { not: 'DRONE' } }, orderBy: { id: 'asc' } });
    const plane = lineHaulKm > PLANE_MIN_DISTANCE_KM ? idle.find(v => v.type === 'PLANE') : null;
    const vehicle = plane || (await hasSpareTruck() ? idle.find(v => v.type !== 'PLANE') : null);
    if (!vehicle) return null;

    const leg = await computeLegRoute(vehicle, source, hub, order.totalWeight || 0);
    const isFlight = vehicle.type === 'PLANE';
    const claimed = await prisma.$transaction(async (tx) => {
      if (!isDeliveryHour()) return false;
      const claim = await tx.vehicle.updateMany({
        where: { id: vehicle.id, status: 'Boşta' },
        data: { latitude: source.latitude, longitude: source.longitude, status: 'Transferde' }
      });
      if (claim.count === 0) return false;
      await tx.delivery.create({
        data: {
          vehicleId: vehicle.id,
          warehouseId: hub.id,
          sourceId: source.id,
          orderId: order.id,
          fuelCost: Math.round(leg.fuelLiters * 42.50),
          distanceKm: leg.distanceKm,
          promisedAt: new Date(Date.now() + (isFlight ? 2 : 5) * 3600 * 1000),
          promisedSimAt: order.promisedSimAt,
          status: 'Yolda',
          routeJson: JSON.stringify(leg.coordinates),
          currentStep: 0,
          totalSteps: leg.coordinates.length - 1,
          pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / (isFlight ? 90 : 300))),
          isFlight
        }
      });
      return true;
    });
    if (!claimed) return null;

    io.emit('route_started', { vehicleId: vehicle.id, route: leg.coordinates.map(c => [c[1], c[0]]), isFlight });
    return { vehicle, hub, mode: isFlight ? 'uçak' : 'kamyon', distanceKm: leg.distanceKm };
  }

  // Aktarma merkezine ulaşmış ama henüz drone'a verilememiş siparişleri drone'a aktarır.
  // Bu siparişler 'DAGITIMDA' durumunda ve araç ataması boş (null) bekler.
  async function dispatchWaitingHubOrders() {
    if (!isDeliveryHour()) return;
    const waiting = await prisma.customerOrder.findMany({
      where: { status: 'DAGITIMDA', assignedVehicleId: null },
      include: { customer: true }
    });
    for (const order of waiting) {
      const arrival = await prisma.delivery.findFirst({
        where: { orderId: order.id, status: 'Tamamlandı', customerId: null, vehicle: { type: { not: 'DRONE' } } },
        include: { warehouse: true },
        orderBy: { id: 'desc' }
      });
      if (!arrival) continue;
      const mission = await tryLaunchDroneDelivery(order, arrival.warehouse);
      if (!mission) continue; // drone hâlâ meşgul, sonraki turda tekrar denenir
      await prisma.customerOrder.update({ where: { id: order.id }, data: { assignedVehicleId: mission.drone.id } });
      await prisma.auditLog.create({
        data: { action: 'AKTARMA_DRONE', details: `🔁 ${order.orderNumber || '#' + order.id} siparişi ${arrival.warehouse.name} aktarma merkezinde ${mission.drone.plate} drone'una aktarıldı (${mission.distanceKm} km).` }
      });
      io.emit('hub_handoff', { orderNumber: order.orderNumber, hubName: arrival.warehouse.name, dronePlate: mission.drone.plate });
      io.emit('data_changed');
    }
  }
}

module.exports = { register };
