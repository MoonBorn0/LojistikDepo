// Teslim saatleri, söz verilen zaman ve müşteri bildirimi

const { nearestHub, computePromise } = require('../vanPlan');
const { CITY_FLEET } = require('../cityFleet');

function register(ctx) {
  const { prisma, io, TRUCK_AVG_SPEED_KMH, calculateHaversineDistance, simNow, formatSimTime, simStampLabel } = ctx;

  let hubsCache = [];
  let depotsById = new Map();

  async function refreshCityTopology() {
    const warehouses = await prisma.warehouse.findMany({
      where: { isOpen: true },
      select: { id: true, name: true, latitude: true, longitude: true, isHub: true }
    });
    hubsCache = warehouses.filter(w => w.isHub);
    depotsById = new Map(warehouses.filter(w => !w.isHub).map(w => [w.id, w]));
  }

  Object.assign(ctx, {
    simMinuteOfDay, isDeliveryHour, deliveryWindow, nextWindowTime, promiseFor, promiseLabel, windowText,
    customerNotification, plannedWindowArrival, refreshCityTopology
  });

  // Türkiye saatine göre gün içi dakika (0-1439)
  function simMinuteOfDay(date = simNow()) { const d = new Date(date.getTime() + 3 * 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes(); }
  const DELIVERY_START_MIN = 540;
  const DELIVERY_END_MIN = 1080;
  function isDeliveryHour(date = simNow()) {
    const minute = simMinuteOfDay(date);
    return minute >= DELIVERY_START_MIN && minute < DELIVERY_END_MIN;
  }

  function deliveryWindow(customer) {
    const windowStart = Math.max(DELIVERY_START_MIN, customer?.windowStart ?? DELIVERY_START_MIN);
    const windowEnd = Math.min(DELIVERY_END_MIN, customer?.windowEnd ?? DELIVERY_END_MIN);
    return windowStart < windowEnd ? { windowStart, windowEnd } : null;
  }

  function nextWindowTime(at, window) {
    if (!window) return null;
    const minute = simMinuteOfDay(at);
    if (minute >= window.windowStart && minute < window.windowEnd) return at;
    const wait = window.windowStart - minute + (minute >= window.windowEnd ? 1440 : 0);
    return new Date(Math.floor(at.getTime() / 60000) * 60000 + wait * 60000);
  }
  function promiseFor(order, channel, at = simNow()) {
    const customer = order.customer ?? order;
    const source = order.source || (ctx.orderSourceId ? depotsById.get(ctx.orderSourceId(order)) : null) || null;
    const hubs = hubsCache.length
      ? hubsCache
      : CITY_FLEET.map((entry, idx) => ({ id: -(idx + 1), ...entry.hub }));
    let isIntercity = false;
    let distanceKm = 0;
    if (source && customer && customer.latitude != null && customer.longitude != null) {
      distanceKm = calculateHaversineDistance(source.latitude, source.longitude, customer.latitude, customer.longitude);
      if (hubs.length) {
        const sourceHub = nearestHub(source, hubs, calculateHaversineDistance);
        const customerHub = nearestHub(customer, hubs, calculateHaversineDistance);
        isIntercity = Boolean(sourceHub && customerHub && sourceHub.id !== customerHub.id);
      }
    }
    const isDroneSuitable = !channel && source && ctx.isDroneSuitableFrom ? ctx.isDroneSuitableFrom(order, source) : false;
    return computePromise({ customer, channel, at, isIntercity, distanceKm, isDroneSuitable });
  }

  function promiseLabel(date) {
    if (!date) return null;
    const day = value => Math.floor((value.getTime() + 10800000) / 86400000);
    const delta = day(date) - day(simNow());
    const label = delta === 0 ? 'bugün ' : delta === 1 ? 'yarın ' : '';
    const clock = formatSimTime(date);
    const [hours, minutes] = clock.split(':').map(Number);
    const value = minutes || hours;
    const suffix = ({ 2: 'ye', 6: 'ya', 7: 'ye', 9: 'a', 10: 'a', 20: 'ye', 30: 'a', 40: 'a', 50: 'ye' })[value % 10 || value] ?? 'e';
    return label + (label ? clock : simStampLabel(date)) + "'" + suffix + ' kadar';
  }
  function windowText(start, end) { return `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}–${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`; }
  async function customerNotification(order, type, message) {
    if (!order?.customer || !order?.id) return;
    if (order.promisedSimAt && ['SIPARIS_ALINDI', 'YOLA_CIKTI', 'GECIKME', 'SIRADAKI_DURAK'].includes(type)) {
      message += ` Söz verilen teslim: ${promiseLabel(order.promisedSimAt)}.`;
    }
    try {
      await prisma.notificationLog.create({ data: { channel: 'SMS', recipient: order.customer.name, subject: type, message, status: 'SIMULATED', orderId: order.id, simAt: simNow() } });
      io.emit('customer_notification', { orderNumber: order.orderNumber, customerName: order.customer.name, type, message });
    } catch (error) { console.warn('[SMS] Bildirim kaydedilemedi:', error.message); }
  }
  function plannedWindowArrival(customer, distanceKm, startAt, speedKmh = TRUCK_AVG_SPEED_KMH) {
    const speed = Number(speedKmh) > 0 ? Number(speedKmh) : TRUCK_AVG_SPEED_KMH;
    const travelMs = Number(distanceKm || 0) / speed * 3600000;
    const at = new Date(startAt.getTime() + travelMs);
    return nextWindowTime(at, deliveryWindow(customer));
  }
}

module.exports = { register };
