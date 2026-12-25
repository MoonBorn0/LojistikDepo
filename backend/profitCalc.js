function numeric(value) {
  if (value === null || value === undefined || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function legTimeMs(leg) {
  const raw = leg?.createdAt ?? leg?.createdSimAt ?? 0;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function splitTrips(vehicleLegs) {
  const sorted = [...vehicleLegs].sort((a, b) => legTimeMs(a) - legTimeMs(b));
  const trips = [];
  for (const leg of sorted) {
    const time = legTimeMs(leg);
    let trip = trips[trips.length - 1];
    if (!trip || time - trip.firstTime > 10000) {
      trip = { legs: [], firstTime: time, lastTime: time };
      trips.push(trip);
    }
    trip.legs.push(leg);
    trip.lastTime = time;
  }
  return trips;
}

function calculateProfit({ orders, legs, products, assumptions }) {
  const priceById = new Map((products || []).map(product => [Number(product.id), numeric(product.unitPrice)]));
  const orderRows = (orders || []).map(order => {
    let items;
    try { items = JSON.parse(order.itemsJson || '[]'); } catch { items = []; }
    if (!Array.isArray(items)) items = [];
    let revenue = 0;
    let valid = true;
    for (const item of items) {
      const quantity = numeric(item?.quantity ?? item?.qty);
      const price = priceById.get(Number(item?.productId)) ?? numeric(item?.unitPrice);
      if (quantity === null || price === null) { valid = false; break; }
      revenue += quantity * price;
    }
    return { order, revenue, valid };
  });
  const rowsById = new Map(orderRows.map(row => [row.order.id, row]));

  const legsByOrder = new Map();
  for (const leg of legs || []) {
    if (leg.isReturn || leg.isLoading || !rowsById.has(leg.orderId)) continue;
    if (!legsByOrder.has(leg.orderId)) legsByOrder.set(leg.orderId, []);
    legsByOrder.get(leg.orderId).push(leg);
  }

  const sharedAllocations = new Map();
  const addAllocation = (orderId, leg, share) => {
    if (!sharedAllocations.has(orderId)) sharedAllocations.set(orderId, []);
    sharedAllocations.get(orderId).push({ leg, share });
  };

  // 1. Şehirler arası hat taşımasında aynı sefer ve aynı dağıtım merkezine (hub) giden siparişler
  // o durağın etap maliyetini ağırlık oranında paylaşır; sıfır mesafeli ikiz etaplar 0 maliyetlidir.
  const sharedLineHaulLegs = new Set();
  const lineHaulByVehicle = new Map();
  for (const leg of legs || []) {
    if (leg.isReturn || leg.isLoading || leg.customerId || !leg.orderId) continue;
    if (leg.vehicle?.type === 'DRONE' || !rowsById.has(leg.orderId)) continue;
    if (leg.warehouseId == null) continue;
    const key = String(leg.vehicleId);
    if (!lineHaulByVehicle.has(key)) lineHaulByVehicle.set(key, []);
    lineHaulByVehicle.get(key).push(leg);
  }
  for (const vehicleLegs of lineHaulByVehicle.values()) {
    const trips = splitTrips(vehicleLegs);
    for (const trip of trips) {
      const byHub = new Map();
      for (const leg of trip.legs) {
        const hubKey = String(leg.warehouseId);
        if (!byHub.has(hubKey)) byHub.set(hubKey, []);
        byHub.get(hubKey).push(leg);
      }
      for (const hubLegs of byHub.values()) {
        if (hubLegs.length < 2) continue;
        const weights = hubLegs.map(leg => Math.max(0, numeric(rowsById.get(leg.orderId)?.order.totalWeight) || 0));
        const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
        for (const sourceLeg of hubLegs) {
          sharedLineHaulLegs.add(sourceLeg);
          hubLegs.forEach((targetLeg, idx) => {
            const share = totalWeight > 0 ? weights[idx] / totalWeight : 1 / hubLegs.length;
            addAllocation(targetLeg.orderId, sourceLeg, share);
          });
        }
      }
    }
  }

  // 2. Kamyon ve transit seferlerinin yükleme (isLoading) ve boş dönüş (isReturn) etapları
  // seferdeki siparişlere ağırlık oranında paylaştırılır.
  const roadTripsByVehicle = new Map();
  for (const leg of legs || []) {
    if (leg.isReturn || leg.isLoading || !leg.orderId) continue;
    if (leg.vehicle?.type === 'DRONE') continue;
    const key = String(leg.vehicleId);
    if (!roadTripsByVehicle.has(key)) roadTripsByVehicle.set(key, []);
    roadTripsByVehicle.get(key).push(leg);
  }

  for (const [vehicleId, vehicleOrderLegs] of roadTripsByVehicle) {
    const trips = splitTrips(vehicleOrderLegs);
    const numVehicleId = Number(vehicleId);
    const returns = (legs || [])
      .filter(leg => Number(leg.vehicleId) === numVehicleId && leg.isReturn)
      .sort((a, b) => legTimeMs(a) - legTimeMs(b));
    const loadings = (legs || [])
      .filter(leg => Number(leg.vehicleId) === numVehicleId && leg.isLoading)
      .sort((a, b) => legTimeMs(a) - legTimeMs(b));

    let returnIndex = 0;
    let loadingIndex = 0;

    for (let tripIndex = 0; tripIndex < trips.length; tripIndex++) {
      const trip = trips[tripIndex];
      const nextTripStart = trips[tripIndex + 1]?.firstTime ?? Infinity;

      const matchedLoadings = [];
      while (loadingIndex < loadings.length && legTimeMs(loadings[loadingIndex]) < trip.firstTime - 10000) {
        loadingIndex++;
      }
      while (loadingIndex < loadings.length && legTimeMs(loadings[loadingIndex]) <= trip.lastTime + 10000 && legTimeMs(loadings[loadingIndex]) < nextTripStart) {
        matchedLoadings.push(loadings[loadingIndex]);
        loadingIndex++;
      }

      const matchedReturns = [];
      while (returnIndex < returns.length && legTimeMs(returns[returnIndex]) < trip.firstTime) {
        returnIndex++;
      }
      while (returnIndex < returns.length && legTimeMs(returns[returnIndex]) < nextTripStart) {
        matchedReturns.push(returns[returnIndex]);
        returnIndex++;
      }

      const extraLegs = [...matchedLoadings, ...matchedReturns];
      if (!extraLegs.length) continue;

      const weights = trip.legs.map(leg => Math.max(0, numeric(rowsById.get(leg.orderId)?.order.totalWeight) || 0));
      const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

      for (const extraLeg of extraLegs) {
        trip.legs.forEach((leg, index) => {
          const share = totalWeight > 0 ? weights[index] / totalWeight : 1 / trip.legs.length;
          addAllocation(leg.orderId, extraLeg, share);
        });
      }
    }
  }

  const costOf = (leg, share = 1) => {
    const km = numeric(leg.distanceKm) || 0;
    const type = leg.vehicle?.type;
    if (type !== 'DRONE' && km === 0 && (numeric(leg.fuelCost) || 0) === 0) {
      return { fuel: 0, driver: 0, wear: 0, drone: 0, km: 0 };
    }
    const fuel = type === 'DRONE' ? 0 : (numeric(leg.fuelCost) || 0) * share;
    const departed = leg.departedSimAt;
    const arrived = leg.arrivedSimAt;
    const elapsed = departed != null && arrived != null ? (new Date(arrived) - new Date(departed)) / 3600000 : null;
    const speed = assumptions.vehicleSpeeds?.[type] || (type === 'DRONE' ? 60 : type === 'PLANE' ? 750 : type === 'VAN' ? 40 : 70);
    const hours = elapsed != null && elapsed >= 0 && elapsed <= 24 ? elapsed : km / speed;
    const driver = type === 'DRONE' ? 0 : hours * assumptions.driverHourly * share;
    const wear = type === 'TRUCK'
      ? km * assumptions.kmWear * share
      : type === 'VAN'
        ? km * (assumptions.kmWear / 2) * share
        : 0;
    const drone = type === 'DRONE' ? assumptions.droneFlight * share : 0;
    return { fuel, driver, wear, drone, km: km * share };
  };

  const result = [];
  let skipped = 0;
  for (const entry of orderRows) {
    const { order } = entry;
    const ownLegs = legsByOrder.get(order.id) || [];
    if (!entry.valid) {
      skipped++;
      result.push({ order, revenue: null, goods: null, fuel: null, driver: null, wear: null, drone: null, km: null, transport: null, profit: null, counted: false });
      continue;
    }
    if (ownLegs.length === 0) {
      skipped++;
      result.push({ order, revenue: entry.revenue, goods: entry.revenue * assumptions.goodsPct / 100, fuel: 0, driver: 0, wear: 0, drone: 0, km: 0, transport: null, profit: null, counted: false });
      continue;
    }
    const costs = { fuel: 0, driver: 0, wear: 0, drone: 0, km: 0 };
    for (const leg of ownLegs) {
      if (sharedLineHaulLegs.has(leg)) continue;
      const cost = costOf(leg);
      Object.keys(costs).forEach(key => { costs[key] += cost[key]; });
    }
    for (const allocation of sharedAllocations.get(order.id) || []) {
      const cost = costOf(allocation.leg, allocation.share);
      Object.keys(costs).forEach(key => { costs[key] += cost[key]; });
    }
    const transport = costs.fuel + costs.driver + costs.wear + costs.drone;
    const goods = entry.revenue * assumptions.goodsPct / 100;
    result.push({ order, revenue: entry.revenue, goods, ...costs, transport, profit: entry.revenue - goods - transport, counted: true });
  }
  return { rows: result, skipped };
}

module.exports = { calculateProfit };
