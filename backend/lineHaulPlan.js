// Şehirler arası hat taşıması planlama, boş kasa stok yerleştirme ve rota birleştirme (saf mantık)

const { nearestHub } = require('./vanPlan');

const HOUR_MS = 3600000;
const DAY_MS = 86400000;

const DEFAULT_EFFECTIVE_SPEED_KMH = 55;
const DEFAULT_TRUCK_SPEED_KMH = 70;
const DEFAULT_MAX_DAILY_H = 9;
const DEFAULT_DAILY_REST_H = 11;
const DEFAULT_LAST_MILE_H = 2.5;
const DEFAULT_URGENT_MARGIN_H = 1;
const DEFAULT_NO_PROMISE_MAX_WAIT_H = 2;
const DEFAULT_DEPART_MIN_ORDERS = 8;
const DEFAULT_DEPART_LOAD_RATIO = 0.6;
const DEFAULT_SURPLUS_MIN_ORDERS = 3;
const DEFAULT_CITY_MAX_SHARE = 0.6;
const DEFAULT_FILL_MIN_UNITS = 5;
const DEFAULT_MERGE_MAX_DETOUR_RATIO = 0.15;
const DEFAULT_MERGE_MAX_HUBS = 3;

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toValidMs(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function coordinate(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function trucksInReach(vehicles, source, maxKm = 1000, distanceFn = haversineDistance) {
  if (!Array.isArray(vehicles)) return [];
  const sourceLat = coordinate(source?.latitude);
  const sourceLon = coordinate(source?.longitude);
  const limit = coordinate(maxKm);
  return vehicles.filter(vehicle => {
    const vehicleLat = coordinate(vehicle?.latitude);
    const vehicleLon = coordinate(vehicle?.longitude);
    if (sourceLat === null || sourceLon === null || vehicleLat === null || vehicleLon === null || limit === null) return true;
    return distanceFn(vehicleLat, vehicleLon, sourceLat, sourceLon) <= limit;
  });
}

function farReturnTarget(vehicle, depots, maxKm = 1000, distanceFn = haversineDistance) {
  if (!vehicle || !Array.isArray(depots)) return null;
  const openDepots = depots.filter(depot => depot && !depot.isHub && depot.isOpen !== false);
  if (!openDepots.length) return null;
  const home = openDepots.find(depot => depot.id === vehicle.homeWarehouseId);
  const positionLat = coordinate(vehicle.latitude);
  const positionLon = coordinate(vehicle.longitude);
  const limit = coordinate(maxKm);
  if (positionLat === null || positionLon === null || limit === null) return null;
  if (home) {
    const homeLat = coordinate(home.latitude);
    const homeLon = coordinate(home.longitude);
    if (homeLat === null || homeLon === null || distanceFn(positionLat, positionLon, homeLat, homeLon) <= limit) return null;
    return home;
  }

  const base = [...openDepots].sort((a, b) => Number(a.id) - Number(b.id))[0];
  const baseLat = coordinate(base.latitude);
  const baseLon = coordinate(base.longitude);
  if (baseLat === null || baseLon === null || distanceFn(positionLat, positionLon, baseLat, baseLon) <= limit) return null;
  let nearest = null;
  let nearestKm = Infinity;
  for (const depot of openDepots) {
    const lat = coordinate(depot.latitude);
    const lon = coordinate(depot.longitude);
    if (lat === null || lon === null) continue;
    if (distanceFn(baseLat, baseLon, lat, lon) > limit) continue;
    const km = distanceFn(positionLat, positionLon, lat, lon);
    if (km < nearestKm) {
      nearest = depot;
      nearestKm = km;
    }
  }
  return nearest;
}

function getNestedValue(container, key1, key2) {
  if (!container || key1 === null || key1 === undefined) return undefined;
  let inner;
  if (container instanceof Map) {
    inner = container.get(key1);
    if (inner === undefined) inner = container.get(String(key1));
  } else if (typeof container === 'object') {
    inner = Object.prototype.hasOwnProperty.call(container, key1)
      ? container[key1]
      : container[String(key1)];
  }
  if (!inner || key2 === null || key2 === undefined) return undefined;
  if (inner instanceof Map) return inner.get(key2);
  if (typeof inner === 'object' && Object.prototype.hasOwnProperty.call(inner, key2)) return inner[key2];
  return undefined;
}

function getNestedEntries(container, key) {
  if (!container || key === null || key === undefined) return [];
  let inner;
  if (container instanceof Map) {
    inner = container.get(key);
    if (inner === undefined) inner = container.get(String(key));
  } else if (typeof container === 'object') {
    inner = Object.prototype.hasOwnProperty.call(container, key)
      ? container[key]
      : container[String(key)];
  }
  if (!inner) return [];
  if (inner instanceof Map) return [...inner.entries()];
  if (typeof inner === 'object') return Object.entries(inner);
  return [];
}

// Bir dağıtım merkezinin şehrine ait ana depo: en yakın dağıtım merkezi bu hub olan en yakın açık ana depo.
function mainDepotForHub(hub, depots, hubs, distanceFn = haversineDistance) {
  if (!hub || !Array.isArray(depots) || !Array.isArray(hubs) || !hubs.length) return null;
  const hLat = toFiniteNumber(hub.latitude);
  const hLon = toFiniteNumber(hub.longitude);
  if (hLat === null || hLon === null) return null;

  let best = null;
  let bestKm = Infinity;
  for (const depot of depots) {
    if (!depot || depot.isHub || depot.isOpen === false) continue;
    const dLat = toFiniteNumber(depot.latitude);
    const dLon = toFiniteNumber(depot.longitude);
    if (dLat === null || dLon === null) continue;
    const ownerHub = nearestHub(depot, hubs, distanceFn);
    if (!ownerHub || ownerHub.id !== hub.id) continue;
    const km = distanceFn(hLat, hLon, dLat, dLon);
    if (km < bestKm) {
      bestKm = km;
      best = depot;
    }
  }
  return best;
}

function buildHubMainDepots(hubs, depots, distanceFn = haversineDistance) {
  const result = new Map();
  if (!Array.isArray(hubs) || !Array.isArray(depots)) return result;
  for (const hub of hubs) {
    if (!hub || hub.id == null) continue;
    const depot = mainDepotForHub(hub, depots, hubs, distanceFn);
    if (depot) result.set(hub.id, depot);
  }
  return result;
}

// Son 7 simülasyon günündeki IPTAL dışındaki müşteri siparişlerinden şehir (hub) ve SKU bazlı günlük talep.
function computeCityDemand({
  orders,
  hubs,
  now,
  windowDays = 7,
  distanceFn = haversineDistance,
  skuByProductId = null
}) {
  const demand = {};
  const nowMs = toValidMs(now);
  if (nowMs === null || !Array.isArray(orders) || !Array.isArray(hubs) || !hubs.length) {
    return { demand, observedDays: 1 };
  }

  const windowStartMs = nowMs - windowDays * DAY_MS;
  const totalsByHub = new Map();
  let oldestMs = null;

  for (const order of orders) {
    if (!order || order.status === 'IPTAL') continue;
    const ts = toValidMs(order.simAt) ?? toValidMs(order.createdAt);
    if (ts === null || ts < windowStartMs || ts > nowMs) continue;
    if (oldestMs === null || ts < oldestMs) oldestMs = ts;

    const cityHub = nearestHub(order.customer, hubs, distanceFn);
    if (!cityHub || cityHub.id == null) continue;

    let items = order.items;
    if (!Array.isArray(items)) {
      try {
        items = JSON.parse(order.itemsJson || '[]');
      } catch {
        items = [];
      }
    }
    if (!Array.isArray(items) || !items.length) continue;

    if (!totalsByHub.has(cityHub.id)) totalsByHub.set(cityHub.id, new Map());
    const skuMap = totalsByHub.get(cityHub.id);
    for (const item of items) {
      if (!item) continue;
      const qty = toFiniteNumber(item.quantity) ?? toFiniteNumber(item.qty);
      if (qty === null || qty <= 0) continue;
      let sku = typeof item.sku === 'string' && item.sku.trim() ? item.sku.trim() : null;
      if (!sku && skuByProductId && item.productId != null) {
        const pid = toFiniteNumber(item.productId);
        if (pid !== null) sku = skuByProductId.get(pid) || null;
      }
      if (!sku) continue;
      skuMap.set(sku, (skuMap.get(sku) || 0) + qty);
    }
  }

  const observedDays = oldestMs !== null
    ? Math.max(1, Math.min(windowDays, (nowMs - oldestMs) / DAY_MS))
    : 1;

  for (const [hubId, skuMap] of totalsByHub.entries()) {
    const cityDemand = {};
    for (const [sku, units] of skuMap.entries()) {
      cityDemand[sku] = units / observedDays;
    }
    demand[hubId] = cityDemand;
  }

  return { demand, observedDays };
}

// Yeni açılan depo ürün satırı için asgari stok: kaynaktaki dev değeri kopyalamak yerine teslim edilen miktara göre ölçekler.
function initialDepotMinQuantity(sourceMinQuantity, deliveredQuantity) {
  const qty = Math.max(0, toFiniteNumber(deliveredQuantity) ?? 0);
  const scaled = Math.max(5, Math.round(qty * 0.3));
  const srcMin = toFiniteNumber(sourceMinQuantity);
  if (srcMin === null) return scaled;
  return Math.max(0, Math.min(Math.round(srcMin), scaled));
}

// Hat taşıması kamyonunun boş kapasitesini hedef şehirlerin ana depoları için stokla doldurur.
function planStockFill({
  hubStops,
  demand,
  stock,
  inTransit,
  sourceStock,
  freeKg,
  refrigerated = false,
  sourceHubId = null,
  maxCityShare = DEFAULT_CITY_MAX_SHARE,
  minUnits = DEFAULT_FILL_MIN_UNITS,
  minTarget = 15,
  minStock = 0 // mağaza satışları da rafı erittiği için sipariş talebinden bağımsız alt sınır
}) {
  const totalFreeKg = toFiniteNumber(freeKg);
  if (
    totalFreeKg === null ||
    totalFreeKg <= 0 ||
    !Array.isArray(hubStops) ||
    !hubStops.length ||
    !Array.isArray(sourceStock) ||
    !sourceStock.length
  ) {
    return [];
  }

  const stops = [];
  const seenDepots = new Set();
  for (const stop of hubStops) {
    if (!stop) continue;
    const hubId = stop.hubId ?? stop.hub?.id ?? stop.targetHub?.id;
    const depotId = stop.depotId ?? stop.depot?.id;
    const depotName = stop.depotName ?? stop.depot?.name ?? null;
    if (hubId == null || depotId == null || seenDepots.has(depotId)) continue;
    seenDepots.add(depotId);
    stops.push({ hubId, depotId, depotName, stopIndex: stops.length });
  }
  if (!stops.length) return [];

  const sourceBySku = new Map();
  for (const prod of sourceStock) {
    if (!prod || typeof prod.sku !== 'string' || !prod.sku.trim()) continue;
    const sku = prod.sku.trim();
    const qty = Math.max(0, toFiniteNumber(prod.quantity) ?? 0);
    const minQty = Math.max(0, toFiniteNumber(prod.minQuantity) ?? 0);

    let ownNeed7d = 0;
    const explicitNeed7d = toFiniteNumber(prod.sourceNeed7d);
    if (explicitNeed7d !== null) {
      ownNeed7d = Math.max(0, Math.ceil(explicitNeed7d));
    } else {
      const ownHubId = sourceHubId ?? prod.hubId ?? prod.sourceHubId ?? null;
      let ownDaily = ownHubId != null ? toFiniteNumber(getNestedValue(demand, ownHubId, sku)) : null;
      if (ownDaily === null) ownDaily = toFiniteNumber(prod.sourceDailyDemand);
      if (ownDaily !== null && ownDaily > 0) ownNeed7d = Math.ceil(ownDaily * 7);
    }

    const reserve = Math.max(minQty, ownNeed7d);
    const available = Math.max(0, Math.floor(qty - reserve));
    const rawWeight = toFiniteNumber(prod.weight);
    const unitWeight = rawWeight !== null && rawWeight > 0 ? rawWeight : 2.0;
    const entry = {
      productId: prod.id ?? prod.productId ?? null,
      sku,
      productName: prod.name ?? prod.productName ?? sku,
      available,
      unitWeight,
      requiresCold: Boolean(prod.requiresCold)
    };
    const existing = sourceBySku.get(sku);
    if (!existing || entry.available > existing.available) {
      sourceBySku.set(sku, entry);
    }
  }

  const candidates = [];
  for (const stop of stops) {
    const cityDemandEntries = getNestedEntries(demand, stop.hubId);
    for (const [sku, rawDaily] of cityDemandEntries) {
      const dailyDemand = toFiniteNumber(rawDaily);
      if (dailyDemand === null || dailyDemand <= 0) continue;

      const src = sourceBySku.get(sku);
      if (!src) continue;
      if (src.requiresCold && !refrigerated) continue;
      if (src.available < minUnits) continue;

      const rawStock = getNestedValue(stock, stop.depotId, sku);
      const parsedStock = toFiniteNumber(rawStock);
      const isMissing = rawStock === undefined || rawStock === null || parsedStock === null;
      const currentStock = isMissing ? 0 : Math.max(0, parsedStock);

      const transit = Math.max(0, toFiniteNumber(getNestedValue(inTransit, stop.depotId, sku)) ?? 0);
      const triggerThreshold = Math.max(minStock, Math.ceil(dailyDemand * 3));
      if (!isMissing && currentStock + transit >= triggerThreshold) continue;

      const target = Math.max(minTarget, Math.ceil(dailyDemand * 7));
      const need = Math.floor(target - currentStock - transit);
      if (need < minUnits) continue;

      candidates.push({
        hubId: stop.hubId,
        depotId: stop.depotId,
        depotName: stop.depotName,
        stopIndex: stop.stopIndex,
        sku,
        productId: src.productId,
        productName: src.productName,
        unitWeight: src.unitWeight,
        requiresCold: src.requiresCold,
        dailyDemand,
        need,
        allocated: 0
      });
    }
  }

  if (!candidates.length) return [];

  candidates.sort((a, b) =>
    b.dailyDemand - a.dailyDemand ||
    b.need - a.need ||
    a.stopIndex - b.stopIndex ||
    a.sku.localeCompare(b.sku)
  );

  let remainingFreeKg = totalFreeKg;
  const cityUsedKg = new Map();
  const distinctCities = new Set(candidates.map(c => c.depotId));
  const cityCapKg = totalFreeKg * maxCityShare;

  function allocatePass(enforceCap) {
    for (const cand of candidates) {
      const remainingNeed = cand.need - cand.allocated;
      if (remainingNeed <= 0) continue;
      const src = sourceBySku.get(cand.sku);
      if (!src || src.available <= 0) continue;
      if (remainingFreeKg + 1e-9 < cand.unitWeight) continue;

      let allowedKg = remainingFreeKg;
      if (enforceCap) {
        const used = cityUsedKg.get(cand.depotId) || 0;
        const cityLeft = Math.max(0, cityCapKg - used);
        allowedKg = Math.min(allowedKg, cityLeft);
      }

      const maxByWeight = Math.floor((allowedKg + 1e-9) / cand.unitWeight);
      const addQty = Math.min(remainingNeed, src.available, maxByWeight);
      if (addQty <= 0) continue;
      if (cand.allocated === 0 && addQty < minUnits) continue;

      const addKg = addQty * cand.unitWeight;
      cand.allocated += addQty;
      src.available -= addQty;
      remainingFreeKg = Math.max(0, remainingFreeKg - addKg);
      cityUsedKg.set(cand.depotId, (cityUsedKg.get(cand.depotId) || 0) + addKg);
    }
  }

  if (distinctCities.size > 1) {
    allocatePass(true);
    if (remainingFreeKg > 0) allocatePass(false);
  } else {
    allocatePass(false);
  }

  return candidates
    .filter(c => c.allocated >= minUnits)
    .sort((a, b) =>
      a.stopIndex - b.stopIndex ||
      b.dailyDemand - a.dailyDemand ||
      a.sku.localeCompare(b.sku)
    )
    .map(c => ({
      hubId: c.hubId,
      depotId: c.depotId,
      depotName: c.depotName,
      productId: c.productId,
      sku: c.sku,
      productName: c.productName,
      quantity: c.allocated,
      weightKg: Number((c.allocated * c.unitWeight).toFixed(2)),
      requiresCold: c.requiresCold,
      dailyDemand: c.dailyDemand
    }));
}

function formatStockFillAudit(plate, loadedItems) {
  if (!plate || !Array.isArray(loadedItems) || !loadedItems.length) return null;
  const groups = [];
  const byDepot = new Map();
  for (const item of loadedItems) {
    if (!item || !item.quantity) continue;
    const key = item.depotId ?? item.depotName;
    let group = byDepot.get(key);
    if (!group) {
      group = { depotName: item.depotName || 'Hedef depo', items: [] };
      byDepot.set(key, group);
      groups.push(group);
    }
    group.items.push(`${item.quantity} ${item.productName}`);
  }
  if (!groups.length) return null;
  if (groups.length === 1) {
    return `${plate}, ${groups[0].depotName} için boş kasaya ${groups[0].items.join(', ')} yükledi.`;
  }
  const summary = groups.map(g => `${g.depotName} için ${g.items.join(', ')}`).join('; ');
  return `${plate}, boş kasaya ${summary} yükledi.`;
}

function orderHubDistanceKm(order, distanceFn = haversineDistance) {
  const explicit = toFiniteNumber(order?.distanceKm ?? order?.hubDistanceKm);
  if (explicit !== null && explicit >= 0) return explicit;
  const src = order?.source;
  const hub = order?.targetHub || order?.hub;
  if (!src || !hub) return 0;
  const sLat = toFiniteNumber(src.latitude);
  const sLon = toFiniteNumber(src.longitude);
  const hLat = toFiniteNumber(hub.latitude);
  const hLon = toFiniteNumber(hub.longitude);
  if (sLat === null || sLon === null || hLat === null || hLon === null) return 0;
  return distanceFn(sLat, sLon, hLat, hLon);
}

// Bir siparişin sözüne yetişmesi için en geç yola çıkış zamanı.
function latestDepartureOfOrder(order, distanceFn = haversineDistance) {
  const promisedMs = toValidMs(order?.promisedSimAt);
  if (promisedMs === null) return null;
  const km = orderHubDistanceKm(order, distanceFn);
  const restH = (km / DEFAULT_TRUCK_SPEED_KMH) > DEFAULT_MAX_DAILY_H ? DEFAULT_DAILY_REST_H : 0;
  const transitH = km / DEFAULT_EFFECTIVE_SPEED_KMH + restH + DEFAULT_LAST_MILE_H;
  return new Date(promisedMs - transitH * HOUR_MS);
}

function orderUrgencyKeyMs(order, distanceFn = haversineDistance) {
  const latestDep = latestDepartureOfOrder(order, distanceFn);
  if (latestDep !== null) return latestDep.getTime();
  const createdMs = toValidMs(order?.simAt) ?? toValidMs(order?.createdAt);
  return createdMs !== null ? createdMs + DEFAULT_NO_PROMISE_MAX_WAIT_H * HOUR_MS : Infinity;
}

function earliestLatestDepartureMs(orders, distanceFn = haversineDistance) {
  if (!Array.isArray(orders) || !orders.length) return Infinity;
  let earliest = Infinity;
  for (const order of orders) {
    const key = orderUrgencyKeyMs(order, distanceFn);
    if (key < earliest) earliest = key;
  }
  return earliest;
}

// Hat taşıması grubunun yola çıkıp çıkmayacağına karar verir.
function shouldDepartLineHaul({
  orders,
  now,
  idleTrucks = 0,
  waitingGroups = 0,
  capacityKg = 5000,
  distanceFn = haversineDistance
}) {
  if (!Array.isArray(orders) || !orders.length) return false;
  const nowMs = toValidMs(now);
  if (nowMs === null) return false;

  if (orders.length >= DEFAULT_DEPART_MIN_ORDERS) return true;

  const cap = toFiniteNumber(capacityKg) ?? 5000;
  const totalLoad = orders.reduce((sum, order) => sum + Math.max(0, toFiniteNumber(order?.totalWeight) ?? 0), 0);
  if (cap > 0 && totalLoad >= cap * DEFAULT_DEPART_LOAD_RATIO) return true;

  let oldestOrderMs = Infinity;
  for (const order of orders) {
    const orderMs = toValidMs(order?.simAt) ?? toValidMs(order?.createdAt);
    if (orderMs !== null && orderMs < oldestOrderMs) oldestOrderMs = orderMs;

    const latestDep = latestDepartureOfOrder(order, distanceFn);
    if (latestDep !== null) {
      if (latestDep.getTime() < nowMs + DEFAULT_URGENT_MARGIN_H * HOUR_MS) return true;
    } else if (orderMs !== null) {
      if (nowMs - orderMs >= DEFAULT_NO_PROMISE_MAX_WAIT_H * HOUR_MS) return true;
    }
  }

  const idle = toFiniteNumber(idleTrucks) ?? 0;
  const waiting = toFiniteNumber(waitingGroups) ?? 0;
  if (idle > waiting) {
    if (orders.length >= DEFAULT_SURPLUS_MIN_ORDERS) return true;
    if (Number.isFinite(oldestOrderMs) && nowMs - oldestOrderMs >= DEFAULT_NO_PROMISE_MAX_WAIT_H * HOUR_MS) {
      return true;
    }
  }

  return false;
}

function extractOrdersFromGroup(entry) {
  if (Array.isArray(entry)) {
    if (entry.length === 2 && Array.isArray(entry[1])) return entry[1];
    return entry;
  }
  if (entry && Array.isArray(entry.orders)) return entry.orders;
  return [];
}

// Kamyon kısıtlıyken en acil grup (gecikmişler ve en erken son çıkış) öne alınır.
function sortLineHaulGroups(groups, distanceFn = haversineDistance) {
  if (!Array.isArray(groups)) return [];
  return groups
    .map((entry, index) => {
      const orders = extractOrdersFromGroup(entry);
      const urgencyMs = earliestLatestDepartureMs(orders, distanceFn);
      let oldestMs = Infinity;
      for (const order of orders) {
        const ts = toValidMs(order?.simAt) ?? toValidMs(order?.createdAt);
        if (ts !== null && ts < oldestMs) oldestMs = ts;
      }
      return { entry, index, urgencyMs, oldestMs };
    })
    .sort((a, b) =>
      a.urgencyMs - b.urgencyMs ||
      a.oldestMs - b.oldestMs ||
      a.index - b.index
    )
    .map(item => item.entry);
}

function permutationsOf(list) {
  if (list.length <= 1) return [list];
  const result = [];
  for (let i = 0; i < list.length; i++) {
    const rest = [...list.slice(0, i), ...list.slice(i + 1)];
    for (const perm of permutationsOf(rest)) {
      result.push([list[i], ...perm]);
    }
  }
  return result;
}

function bestChainDistanceKm(source, hubs, distanceFn = haversineDistance) {
  if (!source || !Array.isArray(hubs) || !hubs.length) return 0;
  const sLat = toFiniteNumber(source.latitude);
  const sLon = toFiniteNumber(source.longitude);
  if (sLat === null || sLon === null) return 0;

  if (hubs.length <= 4) {
    let bestKm = Infinity;
    for (const perm of permutationsOf(hubs)) {
      let total = 0;
      let prevLat = sLat;
      let prevLon = sLon;
      for (const hub of perm) {
        total += distanceFn(prevLat, prevLon, hub.latitude, hub.longitude);
        prevLat = hub.latitude;
        prevLon = hub.longitude;
      }
      if (total < bestKm) bestKm = total;
    }
    return Number.isFinite(bestKm) ? bestKm : 0;
  }

  const remaining = [...hubs];
  let total = 0;
  let curLat = sLat;
  let curLon = sLon;
  while (remaining.length) {
    let bestIdx = 0;
    let bestStep = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const step = distanceFn(curLat, curLon, remaining[i].latitude, remaining[i].longitude);
      if (step < bestStep) {
        bestStep = step;
        bestIdx = i;
      }
    }
    const next = remaining.splice(bestIdx, 1)[0];
    total += bestStep;
    curLat = next.latitude;
    curLon = next.longitude;
  }
  return total;
}

// Hat taşıması için kamyon seçimi: sefere yetenler arasında en az kalan saatli (taze sürücüyü uzun sefere sakla), sonra en yakın;
// hiçbiri yetmiyorsa en çok kalan saatli.
function pickLineHaulTruck({
  vehicles,
  source,
  group = [],
  tripHours = null,
  maxDailyH = DEFAULT_MAX_DAILY_H,
  avgSpeedKmh = DEFAULT_TRUCK_SPEED_KMH,
  distanceFn = haversineDistance
}) {
  if (!Array.isArray(vehicles) || !vehicles.length) return null;

  const hasGroup = Array.isArray(group) && group.length > 0;
  const eligible = hasGroup
    ? vehicles.filter(vehicle => {
        const cap = toFiniteNumber(vehicle?.capacity) ?? 5000;
        return group.some(order => Math.max(0, toFiniteNumber(order?.totalWeight) ?? 0) <= cap);
      })
    : [...vehicles];
  if (!eligible.length) return null;

  let requiredH = toFiniteNumber(tripHours);
  if (requiredH === null) {
    const uniqueHubs = [];
    const seenHubKeys = new Set();
    for (const order of group) {
      const pt = order?.targetHub || order?.hub || order?.customer;
      if (!pt) continue;
      const lat = toFiniteNumber(pt.latitude);
      const lon = toFiniteNumber(pt.longitude);
      if (lat === null || lon === null) continue;
      const key = pt.id != null ? `id:${pt.id}` : `${lat}:${lon}`;
      if (seenHubKeys.has(key)) continue;
      seenHubKeys.add(key);
      uniqueHubs.push({ id: pt.id, latitude: lat, longitude: lon });
    }
    const km = bestChainDistanceKm(source, uniqueHubs, distanceFn);
    const speed = toFiniteNumber(avgSpeedKmh) > 0 ? toFiniteNumber(avgSpeedKmh) : DEFAULT_TRUCK_SPEED_KMH;
    requiredH = km / speed;
  } else {
    requiredH = Math.max(0, requiredH);
  }

  const sLat = toFiniteNumber(source?.latitude);
  const sLon = toFiniteNumber(source?.longitude);

  const scored = eligible.map((vehicle, index) => {
    const drivingH = Math.max(0, toFiniteNumber(vehicle?.drivingHours) ?? 0);
    const remainingH = Math.max(0, maxDailyH - drivingH);
    const covers = remainingH + 1e-9 >= requiredH;
    const vLat = toFiniteNumber(vehicle?.latitude);
    const vLon = toFiniteNumber(vehicle?.longitude);
    const toSourceKm = (sLat !== null && sLon !== null && vLat !== null && vLon !== null)
      ? distanceFn(vLat, vLon, sLat, sLon)
      : Infinity;
    return { vehicle, index, remainingH, covers, toSourceKm };
  });

  scored.sort((a, b) => {
    const coverDiff = (a.covers ? 0 : 1) - (b.covers ? 0 : 1);
    if (coverDiff !== 0) return coverDiff;
    if (a.covers && b.covers) {
      if (Math.abs(a.remainingH - b.remainingH) > 1e-9) return a.remainingH - b.remainingH;
      if (Math.abs(a.toSourceKm - b.toSourceKm) > 1e-9) return a.toSourceKm - b.toSourceKm;
    } else {
      if (Math.abs(b.remainingH - a.remainingH) > 1e-9) return b.remainingH - a.remainingH;
      if (Math.abs(a.toSourceKm - b.toSourceKm) > 1e-9) return a.toSourceKm - b.toSourceKm;
    }
    return a.index - b.index;
  });

  return scored[0].vehicle;
}

// Birden fazla hedef hub için en kısa zincirin, en uzak doğrudan mesafeye göre sapma oranı.
function routeDetourRatio(source, hubs, distanceFn = haversineDistance) {
  if (!source || !Array.isArray(hubs) || hubs.length <= 1) return 0;
  const sLat = toFiniteNumber(source.latitude);
  const sLon = toFiniteNumber(source.longitude);
  if (sLat === null || sLon === null) return Infinity;

  let maxDirectKm = 0;
  for (const hub of hubs) {
    if (!hub) return Infinity;
    const hLat = toFiniteNumber(hub.latitude);
    const hLon = toFiniteNumber(hub.longitude);
    if (hLat === null || hLon === null) return Infinity;
    const direct = distanceFn(sLat, sLon, hLat, hLon);
    if (direct > maxDirectKm) maxDirectKm = direct;
  }
  if (maxDirectKm <= 0) return 0;

  const bestKm = bestChainDistanceKm(source, hubs, distanceFn);
  return Math.max(0, (bestKm - maxDirectKm) / maxDirectKm);
}

// Yola çıkan bir hat taşıması seferine aynı kaynaktan yol üstü (küçük sapmalı) diğer hub siparişlerini ekler.
function mergeOnTheWay({
  source,
  departingOrders,
  waitingOrders,
  capacityKg = 5000,
  maxHubs = DEFAULT_MERGE_MAX_HUBS,
  maxDetourRatio = DEFAULT_MERGE_MAX_DETOUR_RATIO,
  refrigerated = true,
  orderRequiresColdFn = order => Boolean(order?.requiresCold),
  distanceFn = haversineDistance
}) {
  const baseOrders = Array.isArray(departingOrders) ? [...departingOrders] : [];
  if (!source || !baseOrders.length) {
    return { orders: baseOrders, mergedOrders: [], hubs: [], totalWeightKg: 0 };
  }

  const activeHubs = [];
  const activeHubIds = new Set();
  const departingIds = new Set();
  let usedWeightKg = 0;

  for (const order of baseOrders) {
    if (order?.id != null) departingIds.add(order.id);
    usedWeightKg += Math.max(0, toFiniteNumber(order?.totalWeight) ?? 0);
    const hub = order?.targetHub || order?.hub;
    if (hub && hub.id != null && !activeHubIds.has(hub.id)) {
      activeHubIds.add(hub.id);
      activeHubs.push(hub);
    }
  }

  if (!Array.isArray(waitingOrders) || !waitingOrders.length || activeHubs.length >= maxHubs) {
    return { orders: baseOrders, mergedOrders: [], hubs: activeHubs, totalWeightKg: usedWeightKg };
  }

  const cap = toFiniteNumber(capacityKg) ?? 5000;
  const candidateByHubId = new Map();
  for (const order of waitingOrders) {
    if (!order || (order.id != null && departingIds.has(order.id))) continue;
    const hub = order.targetHub || order.hub;
    if (!hub || hub.id == null || activeHubIds.has(hub.id)) continue;
    if (!refrigerated && orderRequiresColdFn(order)) continue;
    if (!candidateByHubId.has(hub.id)) candidateByHubId.set(hub.id, { hub, orders: [] });
    candidateByHubId.get(hub.id).orders.push(order);
  }

  const mergedOrders = [];
  while (activeHubs.length < maxHubs && candidateByHubId.size > 0) {
    const remainingCap = cap - usedWeightKg;
    if (remainingCap <= 0) break;

    let bestCandidate = null;
    for (const candidate of candidateByHubId.values()) {
      const fitsAny = candidate.orders.some(o => Math.max(0, toFiniteNumber(o.totalWeight) ?? 0) <= remainingCap);
      if (!fitsAny) continue;
      const detour = routeDetourRatio(source, [...activeHubs, candidate.hub], distanceFn);
      if (detour > maxDetourRatio + 1e-9) continue;
      const urgencyMs = earliestLatestDepartureMs(candidate.orders, distanceFn);
      if (
        !bestCandidate ||
        detour < bestCandidate.detour - 1e-9 ||
        (Math.abs(detour - bestCandidate.detour) <= 1e-9 && urgencyMs < bestCandidate.urgencyMs)
      ) {
        bestCandidate = { candidate, detour, urgencyMs };
      }
    }

    if (!bestCandidate) break;

    const { hub, orders } = bestCandidate.candidate;
    candidateByHubId.delete(hub.id);

    const sortedOrders = [...orders].sort((a, b) =>
      orderUrgencyKeyMs(a, distanceFn) - orderUrgencyKeyMs(b, distanceFn) ||
      (toValidMs(a.simAt ?? a.createdAt) ?? Infinity) - (toValidMs(b.simAt ?? b.createdAt) ?? Infinity)
    );

    let addedForHub = 0;
    for (const order of sortedOrders) {
      const weight = Math.max(0, toFiniteNumber(order.totalWeight) ?? 0);
      if (weight > cap - usedWeightKg) continue;
      mergedOrders.push(order);
      usedWeightKg += weight;
      addedForHub += 1;
    }

    if (addedForHub > 0) {
      activeHubIds.add(hub.id);
      activeHubs.push(hub);
    }
  }

  return {
    orders: [...baseOrders, ...mergedOrders],
    mergedOrders,
    hubs: activeHubs,
    totalWeightKg: usedWeightKg
  };
}

module.exports = {
  trucksInReach,
  farReturnTarget,
  mainDepotForHub,
  buildHubMainDepots,
  computeCityDemand,
  initialDepotMinQuantity,
  planStockFill,
  formatStockFillAudit,
  latestDepartureOfOrder,
  earliestLatestDepartureMs,
  shouldDepartLineHaul,
  sortLineHaulGroups,
  pickLineHaulTruck,
  routeDetourRatio,
  mergeOnTheWay
};
