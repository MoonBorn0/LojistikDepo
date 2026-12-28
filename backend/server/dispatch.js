// Kamyon, drone ve aktarma merkezi sevkiyatı

const { clusterByRegion, selectTruckOrders } = require('../orderRules');
const { nearestHub, deliveryHoursBetween } = require('../vanPlan');
const {
  buildHubMainDepots,
  computeCityDemand,
  planStockFill,
  formatStockFillAudit,
  shouldDepartLineHaul,
  sortLineHaulGroups,
  pickLineHaulTruck,
  trucksInReach,
  farReturnTarget,
  mergeOnTheWay
} = require('../lineHaulPlan');

const FALLBACK_VAN_CAPACITY_KG = 1200;
const SAME_CITY_TRUCK_FALLBACK_H = 6;

function register(ctx) {
  const {
    prisma, io, AI_SERVICE_URL, DRONE_MAX_PAYLOAD_KG, DRONE_MAX_RANGE_KM, DRONE_HOME_RADIUS_KM,
    PLANE_MIN_DISTANCE_KM, DRONE_BATTERY_RESERVE_PCT, DRIVER_MAX_DAILY_H, TRUCK_AVG_SPEED_KMH,
    TRUCK_FUEL_L_PER_KM, TRUCK_REFUEL_THRESHOLD, TRUCK_REFUEL_H, BREAKDOWN_REPAIR_H,
    DAILY_REPORT_FUEL_PRICE_PER_LITER, TRUCK_GROUP_WAIT_SIM_H, VEHICLE_SPEED_KMH,
    LINE_HAUL_FILL_CAPACITY_RATIO, LINE_HAUL_FILL_CITY_MAX_SHARE, LINE_HAUL_FILL_MIN_UNITS,
    LINE_HAUL_FILL_DEMAND_WINDOW_DAYS, LINE_HAUL_MERGE_MAX_DETOUR_RATIO, LINE_HAUL_MERGE_MAX_HUBS,
    TRUCK_REACH_KM,
    calculateHaversineDistance, simNow, formatSimTime, simStampLabel, simMinuteOfDay, isDeliveryHour,
    deliveryWindow, promiseFor, windowText, customerNotification, plannedWindowArrival,
    getDroneWeather, computeDroneRoute, droneBatteryReservations, getDroneBattery,
    persistDroneBatteries, droneTotalKmConsumption, emitDroneBattery, orderRequiresCold,
    computeLegRoute
  } = ctx;

  Object.assign(ctx, {
    truckOrderItems, orderSourceId, isDroneSuitableFrom, optimizeTruckStopOrder, tripStopText,
    startTruckReturn, receiveVehicleReturns, hasSpareTruck, dispatchTruckDeliveries,
    tryLaunchDroneDelivery, tryLaunchHubDelivery, dispatchWaitingHubOrders
  });

  const droneLaunchReasons = new Map();
  const farTruckFirstSeen = new Map();

  function truckOrderItems(order) {
    try { return JSON.parse(order.itemsJson || '[]'); } catch { return []; }
  }

  function orderSourceId(order) {
    return Number(truckOrderItems(order)[0]?.warehouseId || 0);
  }

  function isDroneSuitableFrom(order, source) {
    return ctx.droneOrders.isDroneSuitableFrom({ order, source, blocked: ctx.droneOrders.isBlocked(order.id), cold: orderRequiresCold(order), maxPayloadKg: DRONE_MAX_PAYLOAD_KG, maxRangeKm: DRONE_MAX_RANGE_KM, distanceFn: calculateHaversineDistance });
  }

  async function optimizeTruckStopOrder(source, orders, vehicle) {
    // Durak kimliği sipariş kimliğidir: aynı müşteriye birden çok sipariş gidebilir.
    const customers = orders.map(order => ({
      id: order.id,
      name: order.customer.name,
      latitude: order.customer.latitude,
      longitude: order.customer.longitude,
      demand: Number(order.totalWeight || 0) || 1,
      order
    }));
    const defaultCap = vehicle?.type === 'VAN' ? FALLBACK_VAN_CAPACITY_KG : 5000;
    try {
      const response = await fetch(AI_SERVICE_URL + '/api/optimize/vrp', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          depot: { id: source.id || 0, name: source.name || 'Başlangıç', latitude: source.latitude, longitude: source.longitude },
          vehicles: [{ id: vehicle.id, plate: vehicle.plate, capacity: vehicle.capacity || defaultCap }],
          customers: customers.map(customer => ({
            id: customer.id,
            name: customer.name,
            latitude: customer.latitude,
            longitude: customer.longitude,
            demand: customer.demand || 50,
            timeWindowStart: customer.order.customer.windowStart ?? null,
            timeWindowEnd: customer.order.customer.windowEnd ?? null,
            serviceTimeMinutes: 15
          })),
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
      const next = candidates.sort((a, b) =>
        calculateHaversineDistance(current.latitude, current.longitude, a.latitude, a.longitude) -
        calculateHaversineDistance(current.latitude, current.longitude, b.latitude, b.longitude)
      )[0];
      remaining.splice(remaining.indexOf(next), 1);
      route.push(next);
      current = next;
    }
    return route.map(stop => stop.order);
  }

  // Son duraktan en yakın açık ana depoya boş dönüş etabı açar. Dönüş yakıta, mesafeye ve sürücü süresine sayılır.
  async function startTruckReturn(vehicle, from, requestedTarget = null) {
    try {
      const warehouses = await prisma.warehouse.findMany({ where: { isOpen: true, isHub: false } });
      const target = requestedTarget || warehouses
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

  async function returnFarTrucks(depots) {
    const nowMs = simNow().getTime();
    const idle = await prisma.vehicle.findMany({
      where: { type: 'TRUCK', status: 'Boşta', restType: null, maintenanceRemainingH: 0 }
    });
    const idleIds = new Set(idle.map(vehicle => vehicle.id));
    for (const vehicleId of farTruckFirstSeen.keys()) {
      if (!idleIds.has(vehicleId)) farTruckFirstSeen.delete(vehicleId);
    }

    for (const vehicle of idle) {
      const target = farReturnTarget(vehicle, depots, TRUCK_REACH_KM, calculateHaversineDistance);
      if (!target) {
        farTruckFirstSeen.delete(vehicle.id);
        continue;
      }
      const firstSeenAt = farTruckFirstSeen.get(vehicle.id);
      if (firstSeenAt === undefined) {
        farTruckFirstSeen.set(vehicle.id, nowMs);
        continue;
      }
      if (nowMs - firstSeenAt < 3 * 3600000) continue;

      farTruckFirstSeen.delete(vehicle.id);
      const claim = await prisma.vehicle.updateMany({
        where: { id: vehicle.id, status: 'Boşta', restType: null, maintenanceRemainingH: 0 },
        data: { status: 'Transferde' }
      });
      if (!claim.count) continue;
      return Boolean(await startTruckReturn(vehicle, vehicle, target));
    }
    return false;
  }

  async function receiveVehicleReturns(vehicleId, warehouse) {
    if (!warehouse || warehouse.isHub) return;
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

  function isIntercityOrder(source, customer, hubs) {
    if (!source || !customer || !hubs.length) return false;
    const sourceHub = nearestHub(source, hubs, calculateHaversineDistance);
    const customerHub = nearestHub(customer, hubs, calculateHaversineDistance);
    return Boolean(sourceHub && customerHub && sourceHub.id !== customerHub.id);
  }

  // Bekleyen kamyon seferi sayısı kadar kamyon hat taşımasına ayrılır; transfer yalnızca fazlasını kullanır.
  async function hasSpareTruck() {
    const [orders, allWarehouses, idle] = await Promise.all([
      prisma.customerOrder.findMany({ where: { status: 'BEKLIYOR' }, include: { customer: true } }),
      prisma.warehouse.findMany({ where: { isOpen: true } }),
      prisma.vehicle.count({ where: { type: 'TRUCK', status: 'Boşta', restType: null } })
    ]);
    const hubs = allWarehouses.filter(w => w.isHub);
    const depots = allWarehouses.filter(w => !w.isHub);
    const nowMs = simNow().getTime();
    const trips = depots.reduce((sum, source) => {
      const eligible = orders.filter(order => {
        if (orderSourceId(order) !== source.id) return false;
        if (isIntercityOrder(source, order.customer, hubs)) return true;
        if (isDroneSuitableFrom(order, source)) return false;
        const waitedMs = deliveryHoursBetween(order.simAt || order.createdAt, nowMs) * 3600000; // gece sayılmaz
        return Number(order.totalWeight || 0) > FALLBACK_VAN_CAPACITY_KG || waitedMs > SAME_CITY_TRUCK_FALLBACK_H * 3600000;
      });
      return sum + clusterByRegion(eligible, source, calculateHaversineDistance).length;
    }, 0);
    return idle > trips;
  }

  function pickBestTruck(vehicles, source, group) {
    const eligible = trucksInReach(vehicles, source, TRUCK_REACH_KM, calculateHaversineDistance)
      .filter(vehicle => group.some(order => Number(order.totalWeight || 0) <= Number(vehicle.capacity || 5000)));
    if (!eligible.length) return null;
    return eligible.sort((a, b) => {
      const aRemaining = DRIVER_MAX_DAILY_H - Number(a.drivingHours || 0);
      const bRemaining = DRIVER_MAX_DAILY_H - Number(b.drivingHours || 0);
      const tripHours = group.reduce((sum, order) => {
        const pt = order.targetHub || order.customer;
        return sum + calculateHaversineDistance(source.latitude, source.longitude, pt.latitude, pt.longitude);
      }, 0) / TRUCK_AVG_SPEED_KMH;
      const aToSource = calculateHaversineDistance(a.latitude, a.longitude, source.latitude, source.longitude);
      const bToSource = calculateHaversineDistance(b.latitude, b.longitude, source.latitude, source.longitude);
      return (tripHours <= aRemaining ? 0 : 1) - (tripHours <= bRemaining ? 0 : 1) || aToSource - bToSource;
    })[0];
  }

  async function loadStockFillContext(hubs, depots) {
    try {
      const now = simNow();
      const sevenDaysAgo = new Date(now.getTime() - LINE_HAUL_FILL_DEMAND_WINDOW_DAYS * 86400000);
      const [recentOrders, allProducts, openStockDeliveries] = await Promise.all([
        prisma.customerOrder.findMany({
          where: {
            status: { not: 'IPTAL' },
            OR: [{ simAt: { gte: sevenDaysAgo } }, { simAt: null, createdAt: { gte: sevenDaysAgo } }]
          },
          select: {
            id: true,
            status: true,
            itemsJson: true,
            simAt: true,
            createdAt: true,
            customer: { select: { latitude: true, longitude: true } }
          }
        }),
        prisma.product.findMany({ where: { warehouse: { isHub: false, isOpen: true } } }),
        prisma.delivery.findMany({
          where: {
            status: { in: ['Hazırlanıyor', 'Yolda', 'Sırada'] },
            productId: { not: null },
            isLoading: false,
            isReturn: false
          },
          select: { warehouseId: true, quantity: true, product: { select: { sku: true } } }
        })
      ]);

      const hubMainDepots = buildHubMainDepots(hubs, depots, calculateHaversineDistance);
      const skuByProductId = new Map(allProducts.map(product => [product.id, product.sku]));
      const { demand } = computeCityDemand({
        orders: recentOrders,
        hubs,
        now,
        windowDays: LINE_HAUL_FILL_DEMAND_WINDOW_DAYS,
        distanceFn: calculateHaversineDistance,
        skuByProductId
      });

      const stockByDepot = new Map();
      const productsByWarehouse = new Map();
      for (const product of allProducts) {
        if (!productsByWarehouse.has(product.warehouseId)) productsByWarehouse.set(product.warehouseId, []);
        productsByWarehouse.get(product.warehouseId).push(product);
        if (!stockByDepot.has(product.warehouseId)) stockByDepot.set(product.warehouseId, new Map());
        const depotStock = stockByDepot.get(product.warehouseId);
        depotStock.set(product.sku, (depotStock.get(product.sku) || 0) + Number(product.quantity || 0));
      }

      const inTransitByDepot = new Map();
      for (const delivery of openStockDeliveries) {
        const sku = delivery.product?.sku;
        if (!sku || delivery.quantity == null) continue;
        const qty = Number(delivery.quantity);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        if (!inTransitByDepot.has(delivery.warehouseId)) inTransitByDepot.set(delivery.warehouseId, new Map());
        const depotTransit = inTransitByDepot.get(delivery.warehouseId);
        depotTransit.set(sku, (depotTransit.get(sku) || 0) + qty);
      }

      return { hubs, hubMainDepots, demand, stockByDepot, productsByWarehouse, inTransitByDepot };
    } catch (error) {
      console.warn('Boş kasa stok verileri okunamadı:', error.message);
      return null;
    }
  }

  async function dispatchLineHaulGroup(source, group, roundContext = null) {
    const idle = roundContext?.idleTruckPool
      ? roundContext.idleTruckPool
      : await prisma.vehicle.findMany({ where: { type: 'TRUCK', status: 'Boşta', restType: null } });
    const reachableIdle = trucksInReach(idle, source, TRUCK_REACH_KM, calculateHaversineDistance);
    let vehicles = reachableIdle;
    let activeGroup = group;
    if (activeGroup.some(orderRequiresCold)) {
      vehicles = reachableIdle.filter(vehicle => vehicle.refrigerated);
      if (!vehicles.length) {
        vehicles = reachableIdle;
        activeGroup = activeGroup.filter(order => !orderRequiresCold(order));
      }
    }
    if (!activeGroup.length || !vehicles.length) return null;

    const vehicle = pickLineHaulTruck({
      vehicles,
      source,
      group: activeGroup,
      maxDailyH: DRIVER_MAX_DAILY_H,
      avgSpeedKmh: TRUCK_AVG_SPEED_KMH,
      distanceFn: calculateHaversineDistance
    });
    if (!vehicle) return null;

    const capacityKg = Number(vehicle.capacity || 5000);
    const shouldDepart = shouldDepartLineHaul({
      orders: activeGroup,
      now: simNow(),
      idleTrucks: roundContext ? Math.min(roundContext.idleTrucks, reachableIdle.length) : reachableIdle.length,
      waitingGroups: roundContext ? roundContext.waitingGroups : 1,
      capacityKg,
      distanceFn: calculateHaversineDistance
    });
    if (!shouldDepart) return null;

    // Hat taşımasında duraklar hedef dağıtım merkezleridir; aynı merkeze giden siparişler tek durak sayılır
    const selectedByHub = selectTruckOrders(
      activeGroup.map(order => ({ ...order, customerId: order.targetHub.id })),
      capacityKg
    );
    if (!selectedByHub.length) return null;
    const selectedIds = new Set(selectedByHub.map(o => o.id));
    let selected = activeGroup.filter(o => selectedIds.has(o.id));

    if (roundContext?.sameSourceWaiting?.length) {
      const merged = mergeOnTheWay({
        source,
        departingOrders: selected,
        waitingOrders: roundContext.sameSourceWaiting,
        capacityKg,
        maxHubs: LINE_HAUL_MERGE_MAX_HUBS,
        maxDetourRatio: LINE_HAUL_MERGE_MAX_DETOUR_RATIO,
        refrigerated: Boolean(vehicle.refrigerated),
        orderRequiresColdFn: orderRequiresCold,
        distanceFn: calculateHaversineDistance
      });
      selected = merged.orders;
    }

    const orderLoad = selected.reduce((sum, order) => sum + Number(order.totalWeight || 0), 0);

    const byHub = new Map();
    for (const order of selected) {
      if (!byHub.has(order.targetHub.id)) byHub.set(order.targetHub.id, []);
      byHub.get(order.targetHub.id).push(order);
    }
    const hubStops = [...byHub.values()].map(list => ({
      id: list[0].targetHub.id,
      targetHub: list[0].targetHub,
      totalWeight: list.reduce((sum, order) => sum + Number(order.totalWeight || 0), 0),
      customer: {
        name: list[0].targetHub.name,
        latitude: list[0].targetHub.latitude,
        longitude: list[0].targetHub.longitude,
        windowStart: 540,
        windowEnd: 1080
      }
    }));
    const orderedHubStops = await optimizeTruckStopOrder(source, hubStops, vehicle);

    let fillPlan = [];
    const depotById = new Map();
    const sourceProductById = new Map();
    const freeKg = Math.max(0, capacityKg * LINE_HAUL_FILL_CAPACITY_RATIO - orderLoad);
    try {
      const fillCtx = roundContext?.stockFillContext;
      if (fillCtx && freeKg > 0) {
        const sourceHub = nearestHub(source, fillCtx.hubs, calculateHaversineDistance);
        const fillHubStops = orderedHubStops
          .map(stop => {
            const depot = fillCtx.hubMainDepots.get(stop.targetHub.id);
            if (!depot || depot.id === source.id) return null;
            depotById.set(depot.id, depot);
            return { hubId: stop.targetHub.id, depotId: depot.id, depotName: depot.name };
          })
          .filter(Boolean);
        const sourceProducts = fillCtx.productsByWarehouse.get(source.id) || [];
        for (const prod of sourceProducts) sourceProductById.set(prod.id, prod);
        if (fillHubStops.length && sourceProducts.length) {
          fillPlan = planStockFill({
            hubStops: fillHubStops,
            demand: fillCtx.demand,
            stock: fillCtx.stockByDepot,
            inTransit: fillCtx.inTransitByDepot,
            sourceStock: sourceProducts,
            freeKg,
            refrigerated: Boolean(vehicle.refrigerated),
            sourceHubId: sourceHub?.id ?? null,
            maxCityShare: LINE_HAUL_FILL_CITY_MAX_SHARE,
            minUnits: LINE_HAUL_FILL_MIN_UNITS,
            minTarget: ctx.LINE_HAUL_FILL_TARGET_UNITS,
            minStock: ctx.LINE_HAUL_FILL_REORDER_UNITS
          });
        }
      }
    } catch (fillError) {
      console.warn('Boş kasa stok yerleştirme planlanamadı:', fillError.message);
      fillPlan = [];
    }

    const fillByHubId = new Map();
    for (const item of fillPlan) {
      if (!fillByHubId.has(item.hubId)) fillByHubId.set(item.hubId, []);
      fillByHubId.get(item.hubId).push(item);
    }

    const fillLoad = fillPlan.reduce((sum, item) => sum + Number(item.weightKg || 0), 0);
    const legs = [];
    let from = source;
    let remainingWeight = orderLoad + fillLoad;

    for (const stop of orderedHubStops) {
      const hub = stop.targetHub;
      const hubOrders = byHub.get(hub.id) || [];
      for (const order of hubOrders) {
        const leg = await computeLegRoute(vehicle, from, hub, remainingWeight);
        legs.push({ kind: 'order', order, leg, from, hub, placeKey: `h:${hub.id}` });
        remainingWeight = Math.max(0, remainingWeight - Number(order.totalWeight || 0));
        from = hub;
      }

      const hubFills = fillByHubId.get(hub.id) || [];
      if (hubFills.length) {
        const depot = depotById.get(hubFills[0].depotId);
        if (depot) {
          try {
            const depotRouteLeg = await computeLegRoute(vehicle, from, depot, remainingWeight);
            const zeroLeg = {
              coordinates: [[depot.longitude, depot.latitude], [depot.longitude, depot.latitude]],
              distanceKm: 0,
              fuelLiters: 0
            };
            for (let idx = 0; idx < hubFills.length; idx++) {
              const fillItem = hubFills[idx];
              legs.push({
                kind: 'stock',
                fillItem,
                depot,
                leg: idx === 0 ? depotRouteLeg : zeroLeg,
                depotRouteLeg,
                zeroLeg,
                from: idx === 0 ? from : depot,
                placeKey: `d:${depot.id}`
              });
              remainingWeight = Math.max(0, remainingWeight - Number(fillItem.weightKg || 0));
            }
            from = depot;
          } catch (routeErr) {
            console.warn('Boş kasa stok rotası hesaplanamadı:', routeErr.message);
          }
        }
      }
    }

    const tripCreatedAt = new Date();
    const departure = simNow();
    let plannedAt = departure;
    const tankL = Number(vehicle.tankCapacityL || 600);
    let fuelEstimate = tankL;
    const plannedLegs = legs.map((item, index) => {
      const dist = Number(item.leg.distanceKm || 0);
      fuelEstimate -= dist * TRUCK_FUEL_L_PER_KM;
      if (fuelEstimate < tankL * TRUCK_REFUEL_THRESHOLD) {
        plannedAt = new Date(plannedAt.getTime() + TRUCK_REFUEL_H * 3600000);
        fuelEstimate = tankL;
      }
      const arrival = new Date(plannedAt.getTime() + (dist / TRUCK_AVG_SPEED_KMH) * 3600000);
      const samePlace = legs[index + 1]?.placeKey === item.placeKey;
      plannedAt = samePlace ? arrival : new Date(arrival.getTime() + 15 * 60000);
      return { ...item, plannedArrivalAt: arrival };
    });

    const hubNames = orderedHubStops.map(stop => stop.targetHub.name);
    const fillRef = `FILL-${source.id}-${Date.now().toString().slice(-4)}`;
    const started = await prisma.$transaction(async tx => {
      const claim = await tx.vehicle.updateMany({
        where: { id: vehicle.id, status: 'Boşta', restType: null },
        data: { status: 'Transferde', latitude: source.latitude, longitude: source.longitude }
      });
      if (!claim.count) throw new Error('Kamyon az önce başka bir göreve atandı.');

      const depotUsedRealRoute = new Set();
      const loadedFillItems = [];
      let firstLegCreated = false;
      let txTotalDistance = 0;

      for (const entry of plannedLegs) {
        if (entry.kind === 'order') {
          const { order, leg, plannedArrivalAt, hub } = entry;
          const orderClaim = await tx.customerOrder.updateMany({
            where: { id: order.id, status: order.status, assignedVehicleId: null },
            data: { status: 'DAGITIMDA', workflowStage: 'VRP_DAGITIM', assignedVehicleId: vehicle.id, promisedSimAt: order.promisedSimAt }
          });
          if (!orderClaim.count) throw new Error('Sipariş başka bir araca atandı.');
          const items = truckOrderItems(order);
          const quantity = items.reduce((sum, item) => sum + Number(item.quantity ?? item.qty ?? 0), 0);
          const isFirst = !firstLegCreated;
          firstLegCreated = true;
          txTotalDistance += Number(leg.distanceKm || 0);
          await tx.delivery.create({
            data: {
              vehicleId: vehicle.id,
              warehouseId: hub.id,
              sourceId: source.id,
              orderId: order.id,
              customerId: null,
              productId: null,
              quantity,
              distanceKm: leg.distanceKm,
              fuelCost: Number((leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)),
              plannedArrivalAt,
              promisedAt: plannedArrivalAt,
              promisedSimAt: order.promisedSimAt,
              createdAt: tripCreatedAt,
              ...(isFirst ? { departedAt: tripCreatedAt } : {}),
              status: isFirst ? 'Yolda' : 'Sırada',
              routeJson: JSON.stringify(leg.coordinates),
              currentStep: 0,
              totalSteps: Math.max(0, leg.coordinates.length - 1),
              pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 300)),
              isFlight: false
            }
          });
        } else {
          const { fillItem, depot, depotRouteLeg, zeroLeg, plannedArrivalAt } = entry;
          const stockUpdate = await tx.product.updateMany({
            where: { id: fillItem.productId, quantity: { gte: fillItem.quantity } },
            data: { quantity: { decrement: fillItem.quantity } }
          });
          if (!stockUpdate.count) continue;

          const srcProd = sourceProductById.get(fillItem.productId);
          const unitPrice = Number(srcProd?.unitPrice || 150);
          await tx.stockMovement.create({
            data: {
              productId: fillItem.productId,
              warehouseId: source.id,
              type: 'TRANSFER_OUT',
              quantity: fillItem.quantity,
              unitPrice,
              totalAmount: fillItem.quantity * unitPrice,
              lotNumber: srcProd?.lotNumber ?? null,
              expiryDate: srcProd?.expiryDate ?? null,
              reference: fillRef,
              notes: `${source.name} -> ${depot.name} boş kasa stok yerleştirme (${vehicle.plate})`,
              performedBy: vehicle.driverName
            }
          });

          const activeLeg = depotUsedRealRoute.has(depot.id) ? zeroLeg : depotRouteLeg;
          depotUsedRealRoute.add(depot.id);
          txTotalDistance += Number(activeLeg.distanceKm || 0);
          await tx.delivery.create({
            data: {
              vehicleId: vehicle.id,
              warehouseId: depot.id,
              sourceId: source.id,
              orderId: null,
              customerId: null,
              productId: fillItem.productId,
              quantity: fillItem.quantity,
              distanceKm: activeLeg.distanceKm,
              fuelCost: Number((activeLeg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)),
              plannedArrivalAt,
              promisedAt: plannedArrivalAt,
              promisedSimAt: null,
              createdAt: tripCreatedAt,
              status: 'Sırada',
              routeJson: JSON.stringify(activeLeg.coordinates),
              currentStep: 0,
              totalSteps: Math.max(0, activeLeg.coordinates.length - 1),
              pointsPerStep: Math.max(1, Math.floor(activeLeg.coordinates.length / 300)),
              isFlight: false
            }
          });
          loadedFillItems.push({ ...fillItem, depotName: depot.name });
        }
      }

      await tx.auditLog.create({
        data: {
          action: 'KAMYON_DAGITIM',
          details: `${vehicle.plate}, ${source.name} deposundan ${selected.length} siparişle şehirler arası hat taşımasına çıktı (${hubNames.join(' → ')}, ${txTotalDistance.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km).`
        }
      });

      if (loadedFillItems.length) {
        const auditDetails = formatStockFillAudit(vehicle.plate, loadedFillItems);
        if (auditDetails) {
          await tx.auditLog.create({
            data: {
              action: 'STOK_YERLESTIRME',
              details: auditDetails
            }
          });
        }
      }

      return { totalDistance: txTotalDistance, loadedFillItems };
    }, { maxWait: 10000, timeout: 20000 });
    if (!started) return null;

    io.emit('route_started', { vehicleId: vehicle.id, route: legs[0].leg.coordinates.map(c => [c[1], c[0]]), isFlight: false, isVan: false });
    io.emit('truck_dispatch', { plate: vehicle.plate, warehouseName: source.name, orderCount: selected.length, distanceKm: Number(started.totalDistance.toFixed(2)) });
    for (const item of plannedLegs) {
      if (item.kind !== 'order') continue;
      await customerNotification(item.order, 'YOLA_CIKTI', `${item.order.orderNumber} siparişiniz ${item.hub.name} noktasına doğru yola çıktı.`);
    }
    io.emit('data_changed');

    return {
      started: true,
      vehicleId: vehicle.id,
      dispatchedOrderIds: selected.map(o => o.id),
      loadedFillItems: started.loadedFillItems
    };
  }

  async function dispatchDirectTruckGroup(source, group) {
    const oldestAge = simNow().getTime() - new Date(group[0].simAt || group[0].createdAt).getTime();
    if (group.length < 3 && oldestAge < TRUCK_GROUP_WAIT_SIM_H * 3600000) return;
    const idle = await prisma.vehicle.findMany({ where: { type: 'TRUCK', status: 'Boşta', restType: null } });
    const reachableIdle = trucksInReach(idle, source, TRUCK_REACH_KM, calculateHaversineDistance);
    let vehicles = reachableIdle;
    let activeGroup = group;
    if (activeGroup.some(orderRequiresCold)) {
      vehicles = reachableIdle.filter(vehicle => vehicle.refrigerated);
      if (!vehicles.length) { vehicles = reachableIdle; activeGroup = activeGroup.filter(order => !orderRequiresCold(order)); }
    }
    if (!activeGroup.length) return;
    const vehicle = pickBestTruck(vehicles, source, activeGroup);
    if (!vehicle) return;
    const selected = selectTruckOrders(activeGroup, Number(vehicle.capacity || 5000));
    if (!selected.length) return;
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
    let fuelEstimate = tankL;
    const plannedLegs = legs.map((item, index) => {
      fuelEstimate -= Number(item.leg.distanceKm || 0) * TRUCK_FUEL_L_PER_KM;
      if (fuelEstimate < tankL * TRUCK_REFUEL_THRESHOLD) { plannedAt = new Date(plannedAt.getTime() + TRUCK_REFUEL_H * 3600000); fuelEstimate = tankL; }
      const arrival = plannedWindowArrival(item.order.customer, item.leg.distanceKm, plannedAt, TRUCK_AVG_SPEED_KMH);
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
        const quantity = items.reduce((sum, item) => sum + Number(item.quantity ?? item.qty ?? 0), 0);
        if (order.isPickup) {
          const retClaim = await tx.returnRequest.updateMany({ where: { id: order.request.id, status: 'TALEP' }, data: { status: 'PLANLANDI', vehicleId: vehicle.id } });
          if (!retClaim.count) throw new Error('İade talebi başka bir araca atandı.');
          await tx.delivery.create({ data: { vehicleId: vehicle.id, warehouseId: source.id, sourceId: source.id, orderId: null, customerId: order.customerId, returnRequestId: order.request.id, productId: null, quantity, distanceKm: leg.distanceKm, fuelCost: Number((leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)), createdAt: tripCreatedAt, ...(i === 0 ? { departedAt: tripCreatedAt } : {}), status: i === 0 ? 'Yolda' : 'Sırada', routeJson: JSON.stringify(leg.coordinates), currentStep: 0, totalSteps: Math.max(0, leg.coordinates.length - 1), pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 300)), isFlight: false, windowStart: order.customer.windowStart, windowEnd: order.customer.windowEnd, plannedArrivalAt, promisedAt: plannedArrivalAt } });
          continue;
        }
        const orderClaim = await tx.customerOrder.updateMany({ where: { id: order.id, status: order.status, assignedVehicleId: null }, data: { status: 'DAGITIMDA', workflowStage: 'VRP_DAGITIM', assignedVehicleId: vehicle.id, promisedSimAt: order.promisedSimAt } });
        if (!orderClaim.count) throw new Error('Sipariş başka bir araca atandı.');
        await tx.delivery.create({ data: { vehicleId: vehicle.id, warehouseId: source.id, sourceId: source.id, orderId: order.id, customerId: order.customerId, productId: null, quantity, distanceKm: leg.distanceKm, fuelCost: Number((leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)), windowStart: order.customer.windowStart, windowEnd: order.customer.windowEnd, plannedArrivalAt, promisedAt: plannedArrivalAt, promisedSimAt: order.promisedSimAt, createdAt: tripCreatedAt, ...(i === 0 ? { departedAt: tripCreatedAt } : {}), status: i === 0 ? 'Yolda' : 'Sırada', routeJson: JSON.stringify(leg.coordinates), currentStep: 0, totalSteps: Math.max(0, leg.coordinates.length - 1), pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 300)), isFlight: false } });
      }
      await tx.auditLog.create({ data: { action: 'KAMYON_DAGITIM', details: `${vehicle.plate}, ${source.name} deposundan ${tripStopText(selected)} müşteri dağıtımına çıktı (${totalDistance.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km).` } });
      return true;
    }, { maxWait: 10000, timeout: 20000 });
    if (!started) return;
    io.emit('route_started', { vehicleId: vehicle.id, route: legs[0].leg.coordinates.map(c => [c[1], c[0]]), isFlight: false, isVan: false });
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

  async function dispatchTruckDeliveries() {
    // Şehirler arası taşıma dağıtım merkezine gider, gece de yapılır; müşteri kapısına yalnızca teslimat saatinde çıkılır
    if (!ctx.automationState.autoTruckDispatch || ctx.simulationSpeed === 0 || dispatchTruckDeliveries.running) return;
    dispatchTruckDeliveries.running = true;
    try {
      const [orders, pendingReturns, allWarehouses] = await Promise.all([
        prisma.customerOrder.findMany({
          where: { OR: [{ status: 'BEKLIYOR' }, { status: 'DAGITIMDA', assignedVehicleId: null }] },
          include: { customer: true },
          orderBy: { createdAt: 'asc' }
        }),
        prisma.returnRequest.findMany({ where: { status: 'TALEP' }, orderBy: { createdAt: 'asc' } }),
        prisma.warehouse.findMany({ where: { isOpen: true } })
      ]);

      const hubs = allWarehouses.filter(w => w.isHub);
      const depots = allWarehouses.filter(w => !w.isHub);
      await returnFarTrucks(depots);
      const warehouseById = new Map(depots.map(w => [w.id, w]));

      const returnCustomers = pendingReturns.length
        ? await prisma.customer.findMany({ where: { id: { in: [...new Set(pendingReturns.map(r => r.customerId))] } } })
        : [];
      const returnCustomerById = new Map(returnCustomers.map(c => [c.id, c]));
      const pickupStops = pendingReturns.filter(r => returnCustomerById.has(r.customerId)).map(r => ({
        id: 1000000 + r.id, isPickup: true, request: r, customer: returnCustomerById.get(r.customerId), customerId: r.customerId,
        totalWeight: r.totalWeight, simAt: r.simAt, createdAt: r.createdAt, itemsJson: null, orderNumber: r.returnNumber, promisedAt: null
      }));

      const orderIds = orders.map(o => o.id);
      const [activeDeliveries, completedHubDeliveries] = orderIds.length
        ? await Promise.all([
            prisma.delivery.findMany({ where: { orderId: { in: orderIds }, status: { in: ['Yolda', 'Sırada'] } }, select: { orderId: true } }),
            prisma.delivery.findMany({ where: { orderId: { in: orderIds }, status: 'Tamamlandı', customerId: null, vehicle: { type: { not: 'DRONE' } } }, select: { orderId: true } })
          ])
        : [[], []];
      const activeOrderIds = new Set(activeDeliveries.map(d => d.orderId));
      const arrivedAtHubIds = new Set(completedHubDeliveries.map(d => d.orderId));

      const hubGroups = new Map();
      const directGroups = new Map();
      const nowMs = simNow().getTime();

      const addToMap = (map, sourceId, item) => {
        if (!map.has(sourceId)) map.set(sourceId, []);
        map.get(sourceId).push(item);
      };

      for (const order of orders) {
        const source = warehouseById.get(orderSourceId(order));
        if (!source) continue;
        if (order.assignedVehicleId || activeOrderIds.has(order.id) || arrivedAtHubIds.has(order.id)) continue;

        const sourceHub = nearestHub(source, hubs, calculateHaversineDistance);
        const customerHub = nearestHub(order.customer, hubs, calculateHaversineDistance);
        const intercity = Boolean(sourceHub && customerHub && sourceHub.id !== customerHub.id);

        if (intercity) {
          // Şehirler arası siparişler hedef şehrin dağıtım merkezine (hub) hat taşıması ile gider
          const promisedSimAt = order.promisedSimAt ?? (order.simAt ? promiseFor({ ...order, source }, 'TRUCK', order.simAt) : null);
          addToMap(hubGroups, source.id, { ...order, source, targetHub: customerHub, promisedSimAt });
        } else {
          // Aynı şehirdeki siparişleri normalde transit/drone taşır; kamyon yalnızca kapasite aşımı veya 6+ saat bekleme durumunda devreye girer
          if (hubs.length > 0) {
            const overweight = Number(order.totalWeight || 0) > FALLBACK_VAN_CAPACITY_KG;
            const waitedMs = deliveryHoursBetween(order.simAt || order.createdAt, nowMs) * 3600000; // gece sayılmaz
            const waitedTooLong = waitedMs > SAME_CITY_TRUCK_FALLBACK_H * 3600000;
            if (!overweight && !waitedTooLong) continue;
          } else if (isDroneSuitableFrom(order, source)) {
            continue;
          }
          if (order.status === 'DAGITIMDA' && !orderRequiresCold(order) && Number(order.totalWeight || 0) <= DRONE_MAX_PAYLOAD_KG) {
            const waitedMs = deliveryHoursBetween(order.simAt || order.createdAt, nowMs) * 3600000; // gece sayılmaz
            if (waitedMs <= SAME_CITY_TRUCK_FALLBACK_H * 3600000) continue;
          }
          const window = deliveryWindow(order.customer);
          if (!window) continue;
          const promisedSimAt = order.promisedSimAt ?? (order.simAt ? promiseFor({ ...order, source }, 'TRUCK', order.simAt) : null);
          addToMap(directGroups, source.id, { ...order, source, customer: { ...order.customer, ...window }, promisedSimAt });
        }
      }

      for (const stop of pickupStops) {
        const source = warehouseById.get(stop.request.warehouseId);
        if (!source) continue;
        const sourceHub = nearestHub(source, hubs, calculateHaversineDistance);
        const customerHub = nearestHub(stop.customer, hubs, calculateHaversineDistance);
        const sameCity = Boolean(sourceHub && customerHub && sourceHub.id === customerHub.id);
        const overweight = Number(stop.totalWeight || 0) > FALLBACK_VAN_CAPACITY_KG;
        const waitedMs = deliveryHoursBetween(stop.simAt || stop.createdAt, nowMs) * 3600000; // gece sayılmaz
        if (sameCity && !overweight && waitedMs <= SAME_CITY_TRUCK_FALLBACK_H * 3600000) continue;
        const window = deliveryWindow(stop.customer);
        if (!window) continue;
        addToMap(directGroups, source.id, { ...stop, customer: { ...stop.customer, ...window } });
      }

      for (const group of hubGroups.values()) group.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      for (const group of directGroups.values()) group.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

      const lineHaulTrips = sortLineHaulGroups(
        [...hubGroups].flatMap(([sourceId, group]) =>
          clusterByRegion(group, warehouseById.get(sourceId), calculateHaversineDistance).map(cluster => [sourceId, cluster])
        ),
        calculateHaversineDistance
      );

      if (lineHaulTrips.length) {
        const idleTruckPool = await prisma.vehicle.findMany({ where: { type: 'TRUCK', status: 'Boşta', restType: null } });
        let idleTrucks = idleTruckPool.length;
        const stockFillContext = idleTrucks > 0 ? await loadStockFillContext(hubs, depots) : null;
        const dispatchedOrderIds = new Set();

        for (let tripIndex = 0; tripIndex < lineHaulTrips.length; tripIndex++) {
          const [sourceId, cluster] = lineHaulTrips[tripIndex];
          if (idleTrucks <= 0) break;
          const remainingCluster = cluster.filter(order => !dispatchedOrderIds.has(order.id));
          if (!remainingCluster.length) continue;
          const clusterIds = new Set(remainingCluster.map(order => order.id));
          const sameSourceWaiting = (hubGroups.get(sourceId) || []).filter(
            order => !dispatchedOrderIds.has(order.id) && !clusterIds.has(order.id)
          );
          const waitingReachableGroups = lineHaulTrips.slice(tripIndex).filter(([candidateSourceId]) =>
            trucksInReach(idleTruckPool, warehouseById.get(candidateSourceId), TRUCK_REACH_KM, calculateHaversineDistance).length > 0
          ).length;
          const result = await dispatchLineHaulGroup(warehouseById.get(sourceId), remainingCluster, {
            idleTrucks,
            waitingGroups: waitingReachableGroups,
            idleTruckPool,
            sameSourceWaiting,
            stockFillContext
          }).catch(error => {
            console.error('Kamyon dağıtım hatası:', error.message);
            return null;
          });

          if (result?.started) {
            idleTrucks = Math.max(0, idleTrucks - 1);
            const usedIdx = idleTruckPool.findIndex(v => v.id === result.vehicleId);
            if (usedIdx >= 0) idleTruckPool.splice(usedIdx, 1);
            for (const id of result.dispatchedOrderIds) dispatchedOrderIds.add(id);

            if (stockFillContext && result.loadedFillItems?.length) {
              const sourceProducts = stockFillContext.productsByWarehouse.get(sourceId) || [];
              const sourceById = new Map(sourceProducts.map(prod => [prod.id, prod]));
              const sourceStockMap = stockFillContext.stockByDepot.get(sourceId);
              for (const item of result.loadedFillItems) {
                const prod = sourceById.get(item.productId);
                if (prod) {
                  prod.quantity = Math.max(0, Number(prod.quantity || 0) - item.quantity);
                  if (sourceStockMap) {
                    sourceStockMap.set(item.sku, Math.max(0, (sourceStockMap.get(item.sku) || 0) - item.quantity));
                  }
                }
                if (!stockFillContext.inTransitByDepot.has(item.depotId)) {
                  stockFillContext.inTransitByDepot.set(item.depotId, new Map());
                }
                const depotTransit = stockFillContext.inTransitByDepot.get(item.depotId);
                depotTransit.set(item.sku, (depotTransit.get(item.sku) || 0) + item.quantity);
              }
            }
          }
        }
      }

      if (!isDeliveryHour()) return;
      const directTrips = [...directGroups].flatMap(([sourceId, group]) =>
        clusterByRegion(group, warehouseById.get(sourceId), calculateHaversineDistance).map(cluster => [sourceId, cluster])
      );
      for (const [sourceId, cluster] of directTrips) {
        await dispatchDirectTruckGroup(warehouseById.get(sourceId), cluster).catch(error => console.error('Kamyon dağıtım hatası:', error.message));
      }
    } catch (error) { console.error('Kamyon dağıtım hatası:', error.message); } finally { dispatchTruckDeliveries.running = false; }
  }

  // ŞEHİR İÇİ DRONE TESLİMATI: Sipariş drone sınırlarına uyuyorsa paketin bulunduğu yerden (ana depo veya dağıtım merkezi)
  // veya aynı şehrin diğer noktasındaki (<= 15 km) en kısa görevi yapacak boşta drone'u uçurur.
  async function tryLaunchDroneDelivery(order, pickupWarehouse, promisedSimAt = order.promisedSimAt) {
    if (!isDeliveryHour() || orderRequiresCold(order)) return null;
    if (order.id && await ctx.droneOrders.isBlocked(order.id)) return null;
    const customer = order.customer;
    if (!pickupWarehouse || !customer) return null;
    if ((order.totalWeight || 0) > DRONE_MAX_PAYLOAD_KG) return null;
    const weather = await getDroneWeather(pickupWarehouse.latitude, pickupWarehouse.longitude, pickupWarehouse.id);
    if (!weather.flyable) {
      droneLaunchReasons.set(order.id || `demo-${pickupWarehouse.id}`, `Hava uygun değil: ${weather.reason}`);
      return null;
    }
    if (order.id && !await require('./droneFlight').ucusRuzgariUygun(order.totalWeight, weather.windKmh)) {
      droneLaunchReasons.set(order.id, `Rüzgâr ${Number(weather.windKmh).toLocaleString('tr-TR')} km/sa, ${Number(order.totalWeight).toLocaleString('tr-TR')} kg paket için fazla`);
      return null;
    }
    const toCustomer = computeDroneRoute(pickupWarehouse, customer);
    if (!toCustomer.coordinates) {
      droneLaunchReasons.set(order.id || `demo-${pickupWarehouse.id}`, `Uçuşa yasak bölge: ${toCustomer.zone.name}`);
      return null;
    }
    if (toCustomer.distanceKm > DRONE_MAX_RANGE_KM) return null;

    const [idleDrones, allWarehouses] = await Promise.all([
      prisma.vehicle.findMany({ where: { type: 'DRONE', status: 'Boşta' } }),
      prisma.warehouse.findMany({ where: { isOpen: true }, select: { id: true, name: true, latitude: true, longitude: true, isHub: true } })
    ]);
    const whById = new Map(allWarehouses.map(w => [w.id, w]));
    const hubs = allWarehouses.filter(w => w.isHub);
    const pickupHub = nearestHub(pickupWarehouse, hubs, calculateHaversineDistance);

    let bestMission = null;
    for (const drone of idleDrones) {
      const distToPickup = calculateHaversineDistance(drone.latitude, drone.longitude, pickupWarehouse.latitude, pickupWarehouse.longitude);
      if (distToPickup > DRONE_MAX_RANGE_KM) continue;
      if (distToPickup > DRONE_HOME_RADIUS_KM && hubs.length) {
        const droneHub = nearestHub(drone, hubs, calculateHaversineDistance);
        if (pickupHub && droneHub && droneHub.id !== pickupHub.id) continue;
      }

      const home = (drone.homeWarehouseId && whById.get(drone.homeWarehouseId)) ||
        allWarehouses
          .map(w => ({ w, km: calculateHaversineDistance(drone.latitude, drone.longitude, w.latitude, w.longitude) }))
          .sort((a, b) => a.km - b.km)[0]?.w ||
        pickupWarehouse;

      let toPickup = null;
      if (distToPickup > DRONE_HOME_RADIUS_KM) {
        toPickup = computeDroneRoute(drone, pickupWarehouse);
        if (!toPickup.coordinates) continue;
      }
      const returnHome = computeDroneRoute(customer, home);
      if (!returnHome.coordinates) {
        droneLaunchReasons.set(order.id || `demo-${pickupWarehouse.id}`, `Uçuşa yasak bölge: ${returnHome.zone.name}`);
        continue;
      }

      const totalKm = (toPickup ? toPickup.distanceKm : 0) + toCustomer.distanceKm + returnHome.distanceKm;
      const requiredBattery = droneTotalKmConsumption(totalKm);
      const availableBattery = getDroneBattery(drone.id).batteryPct - (droneBatteryReservations.get(drone.id)?.requiredBattery || 0);
      if (availableBattery < requiredBattery + DRONE_BATTERY_RESERVE_PCT) continue;

      if (!bestMission || totalKm < bestMission.totalKm) {
        const coordinates = toPickup
          ? [...toPickup.coordinates, ...toCustomer.coordinates.slice(1), ...returnHome.coordinates.slice(1)]
          : [...toCustomer.coordinates, ...returnHome.coordinates.slice(1)];
        bestMission = {
          drone,
          home,
          coordinates,
          totalKm,
          outboundKm: (toPickup ? toPickup.distanceKm : 0) + toCustomer.distanceKm,
          requiredBattery
        };
      }
    }

    if (!bestMission) return null;
    const { drone, home, coordinates, totalKm, outboundKm, requiredBattery } = bestMission;

    let claimed = null;
    try {
      claimed = await prisma.$transaction(async (tx) => {
        if (!isDeliveryHour()) return null;
        const claim = await tx.vehicle.updateMany({
          where: { id: drone.id, status: 'Boşta' },
          data: { status: 'Transferde' }
        });
        if (claim.count === 0) return null;
        if (order.id) {
          const orderClaim = await tx.customerOrder.updateMany({
            where: { id: order.id, assignedVehicleId: null, status: { in: ['BEKLIYOR', 'DAGITIMDA'] } },
            data: {
              status: 'DAGITIMDA',
              workflowStage: 'VRP_DAGITIM',
              assignedVehicleId: drone.id,
              ...(promisedSimAt ? { promisedSimAt } : {})
            }
          });
          if (orderClaim.count === 0) throw new Error('ORDER_ALREADY_CLAIMED');
        }
        const delivery = await tx.delivery.create({
          data: {
            vehicleId: drone.id,
            warehouseId: home.id, // görev sonunda drone kendi üssüne döner
            sourceId: pickupWarehouse.id,
            orderId: order.id || null,
            distanceKm: Number(totalKm.toFixed(2)),
            fuelCost: 0,
            promisedAt: new Date(Date.now() + 3600 * 1000),
            promisedSimAt: promisedSimAt || null,
            status: 'Yolda',
            routeJson: JSON.stringify(coordinates),
            currentStep: 0,
            totalSteps: coordinates.length - 1,
            pointsPerStep: 1,
            isFlight: false
          }
        });
        if (order.id) {
          const gorev = {
            id: delivery.id, customerId: order.customerId, kg: order.totalWeight,
            depo: { latitude: pickupWarehouse.latitude, longitude: pickupWarehouse.longitude },
            musteri: { latitude: customer.latitude, longitude: customer.longitude },
            ruzgarKmh: weather.windKmh, hamleKmh: weather.gustKmh
          };
          await ctx.droneOrders.writeInTransaction(tx, delivery.id, { gorev: ctx.droneOrders.cleanTask ? ctx.droneOrders.cleanTask(gorev) : gorev, varisMs: null, sonuc: null });
        }
        return delivery.id;
      });
    } catch (error) {
      if (error.message === 'ORDER_ALREADY_CLAIMED') return null;
      throw error;
    }
    if (!claimed) return null;
    if (order.id) {
      const record = await ctx.droneOrders.read(claimed);
      if (record) ctx.droneOrders.startCompute(claimed, record.gorev);
    }

    const battery = getDroneBattery(drone.id);
    droneBatteryReservations.set(drone.id, { deliveryId: claimed, requiredBattery, startBattery: battery.batteryPct });
    battery.charging = false;
    await persistDroneBatteries([drone.id]);
    emitDroneBattery(true);

    io.emit('route_started', { vehicleId: drone.id, route: coordinates.map(c => [c[1], c[0]]), isFlight: false, isDrone: true, isVan: false });
    const droneSpeed = VEHICLE_SPEED_KMH.DRONE || 60;
    await customerNotification({ ...order, promisedSimAt }, 'YOLA_CIKTI', `${order.orderNumber} siparişiniz yola çıktı. Tahmini teslim ${formatSimTime(new Date(simNow().getTime() + (outboundKm / droneSpeed) * 3600000))}.`);
    return { drone, deliveryId: claimed, distanceKm: Number(toCustomer.distanceKm.toFixed(2)), requiredBattery };
  }

  // AKTARMA MERKEZİ UÇUŞU: Yalnızca uçakla ve PLANE_MIN_DISTANCE_KM üstünde müşterinin şehrinin dağıtım merkezine taşır.
  // Tekil koli için kamyon kaldırılmaz; uçak yoksa sipariş BEKLIYOR olarak gruplu hat taşımasına katılır.
  async function tryLaunchHubDelivery(order, source) {
    if (!isDeliveryHour() || orderRequiresCold(order)) return null;
    const customer = order.customer;
    if (!source || !customer) return null;
    if ((order.totalWeight || 0) > DRONE_MAX_PAYLOAD_KG) return null;

    const hubs = await prisma.warehouse.findMany({ where: { isOpen: true, isHub: true } });
    const sourceHub = nearestHub(source, hubs, calculateHaversineDistance);
    const hub = nearestHub(customer, hubs, calculateHaversineDistance);
    if (!hub || (sourceHub && hub.id === sourceHub.id)) return null;

    const lineHaulKm = calculateHaversineDistance(source.latitude, source.longitude, hub.latitude, hub.longitude);
    if (lineHaulKm <= PLANE_MIN_DISTANCE_KM) return null;

    const vehicle = await prisma.vehicle.findFirst({ where: { status: 'Boşta', type: 'PLANE' }, orderBy: { id: 'asc' } });
    if (!vehicle) return null;

    const leg = await computeLegRoute(vehicle, source, hub, order.totalWeight || 0);
    const claimed = await prisma.$transaction(async (tx) => {
      if (!isDeliveryHour()) return false;
      const claim = await tx.vehicle.updateMany({
        where: { id: vehicle.id, status: 'Boşta' },
        data: { latitude: source.latitude, longitude: source.longitude, status: 'Transferde' }
      });
      if (claim.count === 0) return false;
      if (order.id) {
        const orderClaim = await tx.customerOrder.updateMany({
          where: { id: order.id, assignedVehicleId: null, status: { in: ['BEKLIYOR', 'DAGITIMDA'] } },
          data: { status: 'DAGITIMDA', workflowStage: 'VRP_DAGITIM', assignedVehicleId: vehicle.id }
        });
        if (orderClaim.count === 0) throw new Error('ORDER_ALREADY_CLAIMED');
      }
      await tx.delivery.create({
        data: {
          vehicleId: vehicle.id,
          warehouseId: hub.id,
          sourceId: source.id,
          orderId: order.id,
          fuelCost: Math.round(leg.fuelLiters * 42.50),
          distanceKm: leg.distanceKm,
          promisedAt: new Date(Date.now() + 2 * 3600 * 1000),
          promisedSimAt: order.promisedSimAt,
          status: 'Yolda',
          routeJson: JSON.stringify(leg.coordinates),
          currentStep: 0,
          totalSteps: leg.coordinates.length - 1,
          pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 90)),
          isFlight: true
        }
      });
      return true;
    }).catch(err => (err.message === 'ORDER_ALREADY_CLAIMED' ? false : Promise.reject(err)));
    if (!claimed) return null;

    io.emit('route_started', { vehicleId: vehicle.id, route: leg.coordinates.map(c => [c[1], c[0]]), isFlight: true, isVan: false });
    return { vehicle, hub, mode: 'uçak', distanceKm: leg.distanceKm };
  }

  // Dağıtım merkezine ulaşmış hafif siparişleri en eski söz sırasıyla drone'a aktarır.
  async function dispatchWaitingHubOrders() {
    if (!isDeliveryHour()) return;
    const waiting = await prisma.customerOrder.findMany({
      where: { status: 'DAGITIMDA', assignedVehicleId: null },
      include: { customer: true }
    });
    waiting.sort((a, b) => {
      const aDue = a.promisedSimAt != null ? new Date(a.promisedSimAt).getTime() : Infinity;
      const bDue = b.promisedSimAt != null ? new Date(b.promisedSimAt).getTime() : Infinity;
      if (aDue !== bDue) return aDue - bDue;
      return new Date(a.createdAt) - new Date(b.createdAt);
    });
    for (const order of waiting) {
      if (!isDeliveryHour()) break;
      if (await ctx.droneOrders.isBlocked(order.id)) continue;
      if (orderRequiresCold(order) || Number(order.totalWeight || 0) > DRONE_MAX_PAYLOAD_KG) continue;
      const arrival = await prisma.delivery.findFirst({
        where: { orderId: order.id, status: 'Tamamlandı', customerId: null, vehicle: { type: { not: 'DRONE' } } },
        include: { warehouse: true },
        orderBy: { id: 'desc' }
      });
      if (!arrival) continue;
      const mission = await tryLaunchDroneDelivery(order, arrival.warehouse);
      if (!mission) continue;
      await prisma.auditLog.create({
        data: { action: 'AKTARMA_DRONE', details: `${order.orderNumber || '#' + order.id} siparişi ${arrival.warehouse.name} dağıtım merkezinde ${mission.drone.plate} drone'una aktarıldı (${mission.distanceKm} km).` }
      });
      io.emit('hub_handoff', { orderNumber: order.orderNumber, hubName: arrival.warehouse.name, dronePlate: mission.drone.plate });
      io.emit('data_changed');
    }
  }
}

module.exports = { register };
