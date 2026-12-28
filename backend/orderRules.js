const DAY_MS = 86400000;
const stages = ['SIPARIS_ALINDI', 'TSP_TOPLAMA', 'BIN_PACKING_3D', 'VRP_DAGITIM', 'POD_TESLIM_EDILDI'];

function pickNearestSource(products, customer, quantity, distance) {
  let nearest = null;
  let best = Infinity;
  for (const product of products) {
    const wh = product.warehouse;
    if (!wh || product.quantity < quantity) continue;
    const km = distance(wh.latitude, wh.longitude, customer.latitude, customer.longitude);
    if (km < best) {
      nearest = product;
      best = km;
    }
  }
  return nearest;
}

const REGION_KM = 100;
const TRUCK_MAX_CUSTOMERS = 8;

// En eski sipariş bölgeyi belirler: depo çevresindekiler bir sefer, uzak şehirler ayrı sefer olur.
function clusterByRegion(orders, source, distance) {
  const km = (a, b) => distance(a.latitude, a.longitude, b.latitude, b.longitude);
  const clusters = [];
  let rest = orders;
  while (rest.length) {
    const anchor = rest[0].customer;
    const local = km(source, anchor) <= REGION_KM;
    const inRegion = order => (km(source, order.customer) <= REGION_KM) === local && (local || km(anchor, order.customer) <= REGION_KM);
    clusters.push(rest.filter(inRegion));
    rest = rest.filter(order => !inRegion(order));
  }
  return clusters;
}

// Aynı müşterinin siparişleri tek duraktır; sınır sipariş değil müşteri sayısıdır.
function selectTruckOrders(orders, capacity) {
  const customers = new Set();
  const selected = [];
  let load = 0;
  for (const order of orders) {
    const weight = Number(order.totalWeight || 0);
    if (weight > capacity - load || (!customers.has(order.customerId) && customers.size >= TRUCK_MAX_CUSTOMERS)) continue;
    customers.add(order.customerId);
    selected.push(order);
    load += weight;
  }
  return selected;
}

function nextWorkflowStage(current, target) {
  const index = stages.indexOf(current || stages[0]);
  if (index === stages.length - 1) throw new Error('Teslim edilmiş sipariş ilerletilemez.');
  const next = target || stages[index + 1];
  if (index < 0 || stages.indexOf(next) <= index) throw new Error('Yalnızca ileri bir aşama seçilebilir.');
  return next;
}

function evaluateOtif(orders, now, promiseOf) {
  const counts = { evaluated: 0, delivered: 0, overdueOpen: 0, onTime: 0, inFull: 0, otif: 0 };
  for (const order of orders) {
    const due = order.promisedSimAt ?? promiseOf(order);
    if (order.status !== 'TESLIM_EDILDI' && !order.deliveredSimAt && !order.deliveredAt) {
      if (due != null && due < now) counts.overdueOpen++;
      continue;
    }
    let onTime;
    if (order.deliveredSimAt && due) onTime = order.deliveredSimAt <= due;
    else if (order.deliveredAt && order.promisedAt) onTime = order.deliveredAt <= order.promisedAt;
    else continue;
    counts.delivered++;
    if (onTime) counts.onTime++;
    if (order.isInFull !== false) {
      counts.inFull++;
      if (onTime) counts.otif++;
    }
  }
  counts.evaluated = counts.delivered + counts.overdueOpen;
  return counts;
}

// Başlangıcı ve bitişi aynı nokta olan etap (ör. aynı müşterinin ikinci siparişi)
function isZeroLeg(delivery) {
  if (!delivery.routeJson || delivery.totalSteps > 1) return false;
  let points;
  try { points = JSON.parse(delivery.routeJson); } catch { return false; }
  if (!Array.isArray(points) || points.length === 0) return false;
  const [first, last] = [points[0], points[points.length - 1]];
  return first[0] === last[0] && first[1] === last[1];
}

// Son günlerde teslim edilenler ve henüz teslim edilmeyen tüm siparişler (eski gecikme açıkta kaldıkça gizlenmez)
function recentForOtif(orders, now, promiseOf, days = 7) {
  const since = now.getTime() - days * DAY_MS;
  return orders.filter(order => {
    const open = order.status !== 'TESLIM_EDILDI' && !order.deliveredSimAt && !order.deliveredAt;
    if (open) return true;
    // Simülasyon teslim saati olmayan eski kayıtta söz verilen zamana bakılır
    const at = order.deliveredSimAt ?? order.promisedSimAt ?? promiseOf(order) ?? order.deliveredAt;
    return at != null && new Date(at).getTime() >= since;
  });
}

function demandWindow(now) {
  const today = now.getTime() + 3 * 3600000;
  const day = ms => new Date(ms).toISOString().slice(0, 10);
  return { gte: day(today - 2 * DAY_MS), lte: day(today) };
}

// Satırlar tüm depoların son üç TR gününü içerir.
function demandForProduct(product, rows, now) {
  if (!rows.length) return { dailyDemand: 0, observedDays: 0 };
  let oldest = rows[0].day;
  let total = 0;
  for (const row of rows) {
    if (row.day < oldest) oldest = row.day;
    if (row.warehouseId === product.warehouseId && row.productId === product.id) total += row.quantity;
  }
  const midnight = Date.parse(oldest + 'T00:00:00+03:00');
  const observedDays = Math.max(0.25, Math.min(3, (now - midnight) / DAY_MS));
  return { dailyDemand: total / observedDays, observedDays };
}

module.exports = { pickNearestSource, clusterByRegion, selectTruckOrders, nextWorkflowStage, evaluateOtif, recentForOtif, demandWindow, isZeroLeg, demandForProduct };
