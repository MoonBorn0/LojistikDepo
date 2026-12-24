// Teslim saatleri, söz verilen zaman ve müşteri bildirimi

function register(ctx) {
  const { prisma, io, TRUCK_AVG_SPEED_KMH, simNow, formatSimTime, simStampLabel } = ctx;

  Object.assign(ctx, {
    simMinuteOfDay, isDeliveryHour, deliveryWindow, nextWindowTime, promiseFor, promiseLabel, windowText,
    customerNotification, plannedWindowArrival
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
    const window = deliveryWindow(order.customer ?? order);
    if (!window) return null;
    const minute = simMinuteOfDay(at);
    const midnight = Math.floor(at.getTime() / 60000) * 60000 - minute * 60000;
    const drone = channel ? channel === 'DRONE' : ctx.isDroneSuitableFrom(order, order.source);
    let day = midnight;
    let target = DELIVERY_END_MIN * 60000;
    if (drone) {
      target = isDeliveryHour(at) ? at.getTime() - midnight + 7200000 : (DELIVERY_START_MIN + 120) * 60000;
      if (minute >= window.windowEnd || target > DELIVERY_END_MIN * 60000) {
        day += 86400000;
        target = (DELIVERY_START_MIN + 120) * 60000;
      }
    } else if (minute >= 720 || minute >= window.windowEnd) day += 86400000;
    return new Date(day + Math.max(window.windowStart * 60000, Math.min(window.windowEnd * 60000, target)));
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
  function plannedWindowArrival(customer, distanceKm, startAt) {
    const travelMs = Number(distanceKm || 0) / TRUCK_AVG_SPEED_KMH * 3600000;
    const at = new Date(startAt.getTime() + travelMs);
    return nextWindowTime(at, deliveryWindow(customer));
  }
}

module.exports = { register };
