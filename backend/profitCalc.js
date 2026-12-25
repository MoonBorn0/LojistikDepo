function numeric(value) {
  if (value === null || value === undefined || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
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
    if (leg.isReturn || !rowsById.has(leg.orderId)) continue;
    if (!legsByOrder.has(leg.orderId)) legsByOrder.set(leg.orderId, []);
    legsByOrder.get(leg.orderId).push(leg);
  }

  const returnAllocations = new Map();
  const truckTrips = new Map();
  for (const leg of legs || []) {
    if (!leg.customerId || leg.isReturn || !leg.orderId) continue;
    const key = String(leg.vehicleId);
    if (!truckTrips.has(key)) truckTrips.set(key, []);
    truckTrips.get(key).push(leg);
  }
  for (const [vehicleId, customerLegs] of truckTrips) {
    customerLegs.sort((a, b) => new Date(a.createdAt ?? a.createdSimAt ?? 0) - new Date(b.createdAt ?? b.createdSimAt ?? 0));
    const trips = [];
    for (const leg of customerLegs) {
      const time = new Date(leg.createdAt ?? leg.createdSimAt ?? 0).getTime();
      let trip = trips[trips.length - 1];
      if (!trip || time - trip.firstTime > 10000) { trip = { legs: [], firstTime: time, lastTime: time }; trips.push(trip); }
      trip.legs.push(leg);
      trip.lastTime = time;
    }
    const returns = (legs || []).filter(leg => leg.vehicleId === Number(vehicleId) && leg.isReturn)
      .sort((a, b) => new Date(a.createdAt ?? a.createdSimAt ?? 0) - new Date(b.createdAt ?? b.createdSimAt ?? 0));
    let returnIndex = 0;
    for (let tripIndex = 0; tripIndex < trips.length; tripIndex++) {
      const trip = trips[tripIndex];
      const last = new Date(trip.lastTime).getTime();
      const nextTripStart = trips[tripIndex + 1]?.firstTime ?? Infinity;
      while (returnIndex < returns.length && new Date(returns[returnIndex].createdAt ?? returns[returnIndex].createdSimAt ?? 0).getTime() < last) returnIndex++;
      const candidate = returns[returnIndex];
      const candidateTime = candidate ? new Date(candidate.createdAt ?? candidate.createdSimAt ?? 0).getTime() : Infinity;
      const returnLeg = candidateTime <= nextTripStart ? candidate : null;
      if (returnLeg) returnIndex++;
      if (!returnLeg) continue;
      const weights = trip.legs.map(leg => Math.max(0, numeric(rowsById.get(leg.orderId)?.order.totalWeight) || 0));
      const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
      trip.legs.forEach((leg, index) => {
        const share = totalWeight > 0 ? weights[index] / totalWeight : 1 / trip.legs.length;
        if (!returnAllocations.has(leg.orderId)) returnAllocations.set(leg.orderId, []);
        returnAllocations.get(leg.orderId).push({ leg: returnLeg, share });
      });
    }
  }

  const costOf = (leg, share = 1) => {
    const km = numeric(leg.distanceKm) || 0;
    const fuel = leg.vehicle?.type === 'DRONE' ? 0 : (numeric(leg.fuelCost) || 0) * share;
    const departed = leg.departedSimAt;
    const arrived = leg.arrivedSimAt;
    const elapsed = departed != null && arrived != null ? (new Date(arrived) - new Date(departed)) / 3600000 : null;
    const speed = assumptions.vehicleSpeeds?.[leg.vehicle?.type] || (leg.vehicle?.type === 'DRONE' ? 60 : leg.vehicle?.type === 'PLANE' ? 750 : 70);
    const hours = elapsed != null && elapsed >= 0 && elapsed <= 24 ? elapsed : km / speed;
    const driver = leg.vehicle?.type === 'DRONE' ? 0 : hours * assumptions.driverHourly * share;
    const wear = leg.vehicle?.type === 'TRUCK' ? km * assumptions.kmWear * share : 0;
    const drone = leg.vehicle?.type === 'DRONE' ? assumptions.droneFlight : 0;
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
      const cost = costOf(leg);
      Object.keys(costs).forEach(key => { costs[key] += cost[key]; });
    }
    for (const allocation of returnAllocations.get(order.id) || []) {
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
