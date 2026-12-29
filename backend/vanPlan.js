// Şehir içi transit planlama, gece hariç bekleme süresi, söz verilen zaman ve drone bırakma noktası (saf mantık)

const TR_OFFSET_MS = 3 * 3600000;
const DAY_MS = 86400000;
const HOUR_MS = 3600000;
const MINUTE_MS = 60000;
const DELIVERY_START_MIN = 540; // 09:00 TR
const DELIVERY_END_MIN = 1080;  // 18:00 TR

function toValidMs(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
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

// Bir noktanın şehri en yakın dağıtım merkezine (hub) göre belirlenir.
function nearestHub(point, hubs, distanceFn = haversineDistance) {
  if (!point || !Array.isArray(hubs) || hubs.length === 0) return null;
  const lat = toFiniteNumber(point.latitude);
  const lon = toFiniteNumber(point.longitude);
  if (lat === null || lon === null) return null;
  let best = null;
  let bestKm = Infinity;
  for (const hub of hubs) {
    if (!hub) continue;
    const hLat = toFiniteNumber(hub.latitude);
    const hLon = toFiniteNumber(hub.longitude);
    if (hLat === null || hLon === null) continue;
    const km = distanceFn(lat, lon, hLat, hLon);
    if (km < bestKm) {
      bestKm = km;
      best = hub;
    }
  }
  return best;
}

// İki simülasyon zamanı arasında yalnızca 09:00–18:00 (TR) teslimat saatleri içinde geçen süre (saat).
function deliveryHoursBetween(fromDate, toDate) {
  const fromMs = toValidMs(fromDate);
  const toMs = toValidMs(toDate);
  if (fromMs === null || toMs === null || toMs <= fromMs) return 0;

  const startDay = Math.floor((fromMs + TR_OFFSET_MS) / DAY_MS);
  const endDay = Math.floor((toMs + TR_OFFSET_MS) / DAY_MS);
  let totalMs = 0;

  for (let day = startDay; day <= endDay; day++) {
    const midnightUtc = day * DAY_MS - TR_OFFSET_MS;
    const winStart = midnightUtc + DELIVERY_START_MIN * MINUTE_MS;
    const winEnd = midnightUtc + DELIVERY_END_MIN * MINUTE_MS;
    const overlap = Math.min(toMs, winEnd) - Math.max(fromMs, winStart);
    if (overlap > 0) totalMs += overlap;
  }
  return totalMs / HOUR_MS;
}

function isDroneToVanReady({ availableAt, now, waitSimH = 0.5 }) {
  const availMs = toValidMs(availableAt);
  const nowMs = toValidMs(now);
  if (availMs === null || nowMs === null) return false;
  return deliveryHoursBetween(availMs, nowMs) >= waitSimH;
}

function isOrderVanEligible({
  order,
  pickupPoint,
  availableAt,
  now,
  distanceFn = haversineDistance,
  requiresCold = false,
  maxDronePayloadKg = 5,
  maxDroneRangeKm = 15,
  droneToVanWaitH = 0.5
}) {
  if (!order) return false;
  if (order.isPickup) return true;
  if (requiresCold) return true;
  const weight = toFiniteNumber(order.totalWeight) ?? 0;
  if (weight > maxDronePayloadKg) return true;
  if (!pickupPoint || !order.customer) return true;
  const km = distanceFn(pickupPoint.latitude, pickupPoint.longitude, order.customer.latitude, order.customer.longitude);
  if (km > maxDroneRangeKm) return true;
  return isDroneToVanReady({ availableAt, now, waitSimH: droneToVanWaitH });
}

// Gecikmiş siparişler önce, ardından söz verilen zamana (promisedSimAt) göre artan; sözü olmayanlar sona.
function sortVanCandidates(candidates, now) {
  const nowMs = toValidMs(now) ?? Date.now();
  return [...(candidates || [])].sort((a, b) => {
    const aDue = toValidMs(a.promisedSimAt);
    const bDue = toValidMs(b.promisedSimAt);
    const aOverdue = aDue !== null && aDue < nowMs ? 0 : 1;
    const bOverdue = bDue !== null && bDue < nowMs ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;
    const aKey = aDue !== null ? aDue : Infinity;
    const bKey = bDue !== null ? bDue : Infinity;
    if (aKey !== bKey) return aKey - bKey;
    const aAvail = toValidMs(a.availableAt ?? a.simAt ?? a.createdAt) ?? Infinity;
    const bAvail = toValidMs(b.availableAt ?? b.simAt ?? b.createdAt) ?? Infinity;
    return aAvail - bAvail;
  });
}

// 3+ sipariş, en eski adayın grup bekleme süresini aşması veya 2 saat içinde / gecikmiş söz varsa çıkar.
// Müşteri bugün kabul saatinde yakalanabilir mi? Kapanmış ya da uzun süre açılmayacak kapıda transit beklemez.
function canServeNow(customer, now, { leadMin = 30, earlyMin = 60 } = {}) {
  const window = effectiveWindow(customer);
  const nowMs = toValidMs(now);
  if (!window || nowMs === null) return false;
  const minute = trMinuteOfDay(nowMs);
  return minute + leadMin < window.windowEnd && minute + earlyMin >= window.windowStart;
}

// Planlanan varış aynı takvim gününe (TR) düşmüyorsa durak ertesi güne sarkmıştır
function isNextDay(arrival, now) {
  const a = toValidMs(arrival);
  const n = toValidMs(now);
  return a === null || n === null || Math.floor((a + TR_OFFSET_MS) / DAY_MS) > Math.floor((n + TR_OFFSET_MS) / DAY_MS);
}

// Drone'a uygun bekleyen paketlerden drone'ların hemen yetişemeyeceği kısım: hava uçuşa kapalıysa hepsi, değilse boştaki drone sayısını aşanlar
function droneOverflow(waiting, idleDrones, flyable, now) {
  const sorted = sortVanCandidates(waiting, now);
  return flyable ? sorted.slice(Math.max(0, idleDrones)) : sorted;
}

function shouldDispatchVan(candidates, now, { minOrders = 3, groupWaitSimH = 0.75, urgentDueH = 2 } = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return false;
  if (candidates.length >= minOrders) return true;
  const nowMs = toValidMs(now) ?? Date.now();

  let oldestMs = Infinity;
  for (const candidate of candidates) {
    const dueMs = toValidMs(candidate.promisedSimAt);
    if (dueMs !== null && dueMs <= nowMs + urgentDueH * HOUR_MS) return true;
    const availMs = toValidMs(candidate.availableAt ?? candidate.simAt ?? candidate.createdAt);
    if (availMs !== null && availMs < oldestMs) oldestMs = availMs;
  }
  return Number.isFinite(oldestMs) && (nowMs - oldestMs) >= groupWaitSimH * HOUR_MS;
}

function selectVanAndCandidates({
  candidates,
  idleVans,
  now,
  maxCustomers = 8,
  defaultCapacity = 1200,
  orderRequiresColdFn = (o) => Boolean(o?.requiresCold)
}) {
  if (!Array.isArray(candidates) || !candidates.length || !Array.isArray(idleVans) || !idleVans.length) {
    return null;
  }
  const sorted = sortVanCandidates(candidates, now);
  const isCold = (c) => !c.isPickup && Boolean(orderRequiresColdFn(c));
  const hasCold = sorted.some(isCold);

  let vanPool = idleVans;
  let candidatePool = sorted;

  if (hasCold) {
    const coldVans = idleVans.filter(v => Boolean(v.refrigerated));
    if (coldVans.length > 0) {
      vanPool = coldVans;
    } else {
      // Boşta frigorifik transit yoksa soğuk siparişler bekler, diğerleri çıkar.
      candidatePool = sorted.filter(c => !isCold(c));
      if (!candidatePool.length) return null;
    }
  } else {
    // Soğuk ürün yoksa önce soğutmasız transiti seçerek frigorifik araçları koru.
    vanPool = [...idleVans].sort((a, b) => Number(Boolean(a.refrigerated)) - Number(Boolean(b.refrigerated)));
  }

  const eligibleVans = vanPool.filter(v => {
    const cap = toFiniteNumber(v.capacity) ?? defaultCapacity;
    return candidatePool.some(c => (toFiniteNumber(c.totalWeight) ?? 0) <= cap);
  });
  if (!eligibleVans.length) return null;

  const vehicle = eligibleVans[0];
  const capacity = toFiniteNumber(vehicle.capacity) ?? defaultCapacity;

  const customers = new Set();
  const selected = [];
  let load = 0;
  for (const candidate of candidatePool) {
    const weight = Math.max(0, toFiniteNumber(candidate.totalWeight) ?? 0);
    if (weight > capacity - load) continue;
    const custId = candidate.customerId ?? candidate.customer?.id;
    if (!customers.has(custId) && customers.size >= maxCustomers) continue;
    customers.add(custId);
    selected.push(candidate);
    load += weight;
  }

  if (!selected.length) return null;
  return { vehicle, selected, load };
}

// Drone rotasında (2 veya 3 bacaklı) müşteriye en yakın koordinatın gerçek dizini.
// Drone'un müşteriye kadarki rotası ve kalan süresi; rota adımlarının hepsi eşit sürer
function droneApproach(delivery, customer, speedKmh) {
  let coordinates;
  try { coordinates = JSON.parse(delivery.routeJson); } catch { return null; }
  const drop = findDropIndex(coordinates, customer);
  const adimSn = Number(delivery.distanceKm) / Number(delivery.totalSteps) / speedKmh * 3600;
  if (!(drop > 0) || !(adimSn > 0) || !Number.isFinite(adimSn)) return null;
  return {
    yol: coordinates.slice(0, drop + 1).map(([lng, lat]) => [lat, lng]),
    kalanSn: Math.max(0, drop - Number(delivery.currentStep || 0)) * adimSn,
    adimSn
  };
}

// Uçuşun o anki aşaması ve aşamanın bitmesine kalan simülasyon süresi (bilinmiyorsa null)
function droneStage(delivery, customer, record, simMs, speedKmh) {
  const approach = droneApproach(delivery, customer, speedKmh);
  const gecenSn = record?.varisMs == null ? null : Math.max(0, (simMs - record.varisMs) / 1000);
  if (record && gecenSn === null) return { asama: 'yaklasiyor', kalanSn: approach?.kalanSn ?? null, izlenebilir: false };
  const { birakmaSn = null, bitisSn = null } = record?.sonuc || {};
  const birakti = Boolean(delivery.arrivedSimAt) || (birakmaSn !== null && gecenSn >= birakmaSn);
  const havada = gecenSn !== null && (bitisSn === null || gecenSn < bitisSn);
  if (!birakti && (havada || !record)) {
    return { asama: record ? 'teslimatta' : 'yaklasiyor', kalanSn: birakmaSn === null ? null : birakmaSn - gecenSn, izlenebilir: havada };
  }
  const yol = approach ? Math.max(0, Number(delivery.totalSteps) - Number(delivery.currentStep || 0)) * approach.adimSn : null;
  return { asama: 'donuyor', kalanSn: yol === null ? null : yol + (havada && bitisSn !== null ? bitisSn - gecenSn : 0), izlenebilir: havada };
}

function findDropIndex(coordinates, customer, distanceFn = haversineDistance) {
  if (!Array.isArray(coordinates) || coordinates.length === 0) return 0;
  const cLat = toFiniteNumber(customer?.latitude);
  const cLon = toFiniteNumber(customer?.longitude);
  if (cLat === null || cLon === null) return Math.floor((coordinates.length - 1) / 2);

  let bestIdx = 0;
  let bestKm = Infinity;
  for (let i = 0; i < coordinates.length; i++) {
    const pt = coordinates[i];
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const km = distanceFn(pt[1], pt[0], cLat, cLon);
    // Eşitlikte sonraki nokta: müşteri depoyla aynı yerdeyse paket kalkışta değil uçuşta bırakılır
    if (km <= bestKm + 1e-6) {
      bestKm = Math.min(km, bestKm);
      bestIdx = i;
    }
  }
  return bestIdx;
}

function trMinuteOfDay(dateMs) {
  const d = new Date(dateMs + TR_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function effectiveWindow(customer) {
  const start = Math.max(DELIVERY_START_MIN, toFiniteNumber(customer?.windowStart) ?? DELIVERY_START_MIN);
  const end = Math.min(DELIVERY_END_MIN, toFiniteNumber(customer?.windowEnd) ?? DELIVERY_END_MIN);
  return start < end ? { windowStart: start, windowEnd: end } : null;
}

// Söz verilen teslim zamanı: şehir içi kurallar korunur, şehirler arası için hazır olma + 1 sa kalan ilk pencere sonu.
function computePromise({ customer, channel, at, isIntercity = false, distanceKm = 0, isDroneSuitable = false }) {
  const window = effectiveWindow(customer);
  const atMs = toValidMs(at);
  if (!window || atMs === null) return null;

  if (isIntercity && channel !== 'DRONE') {
    const km = Math.max(0, toFiniteNumber(distanceKm) ?? 0);
    const restH = km <= 1260 ? ((km / 70) > 9 ? 11 : 0) : 11 * Math.floor(km / 70 / 9);
    const readyMs = atMs + (2 + km / 55 + restH + 1) * HOUR_MS;
    const readyDayIdx = Math.floor((readyMs + TR_OFFSET_MS) / DAY_MS);
    const readyMidnightUtc = readyDayIdx * DAY_MS - TR_OFFSET_MS;
    const winStartMs = readyMidnightUtc + window.windowStart * MINUTE_MS;
    const winEndMs = readyMidnightUtc + window.windowEnd * MINUTE_MS;
    const remainingMs = winEndMs - Math.max(readyMs, winStartMs);
    if (remainingMs >= HOUR_MS) return new Date(winEndMs);
    return new Date(winEndMs + DAY_MS);
  }

  const minute = trMinuteOfDay(atMs);
  const midnight = Math.floor(atMs / MINUTE_MS) * MINUTE_MS - minute * MINUTE_MS;
  const drone = channel ? channel === 'DRONE' : Boolean(isDroneSuitable);
  const inDeliveryHours = minute >= DELIVERY_START_MIN && minute < DELIVERY_END_MIN;
  let day = midnight;
  let target = DELIVERY_END_MIN * MINUTE_MS;

  if (drone) {
    target = inDeliveryHours ? atMs - midnight + 2 * HOUR_MS : (DELIVERY_START_MIN + 120) * MINUTE_MS;
    if (minute >= window.windowEnd || target > DELIVERY_END_MIN * MINUTE_MS) {
      day += DAY_MS;
      target = (DELIVERY_START_MIN + 120) * MINUTE_MS;
    }
  } else if (minute >= 720 || minute >= window.windowEnd) {
    day += DAY_MS;
  }

  // Söz kapının açıldığı an olamaz; drone'a da açılıştan sonra 2 saat tanınır
  const earliest = (window.windowStart + (drone ? 120 : 0)) * MINUTE_MS;
  return new Date(day + Math.min(window.windowEnd * MINUTE_MS, Math.max(earliest, target)));
}

// Otomatik müşteri siparişi aralığı: 9 müşteride 15 dk, 27 müşteride 5 dk, en az 3 dk.
function scaledAutoSaleIntervalMin(customerCount, baseMinutes = 15) {
  const base = toFiniteNumber(baseMinutes) ?? 15;
  const count = toFiniteNumber(customerCount);
  if (count === null || count <= 0) return Math.max(3, base);
  return Math.max(3, base * 9 / count);
}

// Türkiye saatiyle bir sonraki teslimat başlangıcı (09:00)
function nextDeliveryStart(now) {
  const TR = 3 * 3600000, DAY = 24 * 3600000;
  const local = now.getTime() + TR;
  const start = Math.floor(local / DAY) * DAY + 9 * 3600000;
  return new Date((start > local ? start : start + DAY) - TR);
}

module.exports = {
  nextDeliveryStart,
  nearestHub,
  deliveryHoursBetween,
  isDroneToVanReady,
  isOrderVanEligible,
  sortVanCandidates,
  canServeNow,
  isNextDay,
  droneOverflow,
  shouldDispatchVan,
  selectVanAndCandidates,
  findDropIndex,
  droneApproach,
  droneStage,
  computePromise,
  scaledAutoSaleIntervalMin
};
