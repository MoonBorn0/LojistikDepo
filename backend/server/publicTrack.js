const { makeTrackToken, readTrackToken } = require('../trackToken');

const INVALID_LINK = 'Takip bağlantısı geçersiz ya da süresi dolmuş.';

function toPublicTracking(tracking) {
  if (!tracking || typeof tracking !== 'object') return null;
  const onWay = tracking.status === 'DAGITIMDA';
  const route = onWay && Array.isArray(tracking.route)
    ? thinRoute(tracking.route)
    : [];
  return {
    orderNumber: tracking.orderNumber ?? null,
    status: tracking.status ?? null,
    promisedLabel: tracking.promisedLabel ?? null,
    etaSim: tracking.etaSim ?? null,
    deliveredSim: tracking.deliveredSim ?? null,
    window: tracking.window && { start: tracking.window.start ?? null, end: tracking.window.end ?? null },
    progressPct: validNumber(tracking.progressPct),
    timeline: Array.isArray(tracking.timeline) ? tracking.timeline.map(step => ({
      key: step.key ?? '', label: step.label ?? '', time: step.time ?? null, done: Boolean(step.done)
    })) : [],
    originName: tracking.origin?.warehouseName ?? null,
    originPos: position(tracking.origin?.latitude, tracking.origin?.longitude),
    destination: {
      name: tracking.customer?.name ?? null,
      lat: nullableNumber(tracking.customer?.latitude),
      lng: nullableNumber(tracking.customer?.longitude)
    },
    vehicle: onWay && tracking.vehicle ? {
      type: tracking.vehicle.type ?? null,
      latitude: nullableNumber(tracking.vehicle.latitude),
      longitude: nullableNumber(tracking.vehicle.longitude)
    } : null,
    truckRoute: onWay && tracking.truckRoute ? {
      stopIndex: validNumber(tracking.truckRoute.stopIndex),
      totalStops: validNumber(tracking.truckRoute.totalStops),
      stopsAhead: validNumber(tracking.truckRoute.stopsAhead)
    } : null,
    route
  };
}

function validNumber(value) {
  return value === null || value === undefined || value === '' || !Number.isFinite(Number(value))
    ? null
    : Number(value);
}

function nullableNumber(value) {
  return value === null || value === undefined || value === '' || !Number.isFinite(Number(value))
    ? null
    : Number(value);
}

function position(lat, lng) {
  return { lat: nullableNumber(lat), lng: nullableNumber(lng) };
}

function thinRoute(route) {
  const clean = route.filter(point => Array.isArray(point) && point.length >= 2 &&
    nullableNumber(point[0]) !== null && nullableNumber(point[1]) !== null);
  if (clean.length <= 200) return clean.map(point => [Number(point[0]), Number(point[1])]);
  const result = [];
  for (let index = 0; index < 200; index++) {
    result.push(clean[Math.round(index * (clean.length - 1) / 199)].map(Number));
  }
  return result;
}

function registerPublic(ctx) {
  const attempts = new Map();
  ctx.app.get('/api/public/track/:token', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const now = Date.now();
    for (const [ip, record] of attempts) {
      if (record.resetAt <= now) attempts.delete(ip);
    }
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const record = attempts.get(ip);
    if (record && record.resetAt > now && record.count >= 60) {
      return res.status(429).json({ error: 'Çok fazla istek. Lütfen daha sonra tekrar deneyin.' });
    }
    if (!record || record.resetAt <= now) {
      if (attempts.size >= 5000) attempts.delete(attempts.keys().next().value);
      attempts.set(ip, { count: 1, resetAt: now + 60000 });
    }
    else record.count++;

    const orderNumber = readTrackToken(req.params.token, process.env.JWT_SECRET);
    if (!orderNumber) return res.status(404).json({ error: INVALID_LINK });
    try {
      const tracking = await ctx.buildTracking(orderNumber);
      if (!tracking) return res.status(404).json({ error: INVALID_LINK });
      if (tracking.status === 'TESLIM_EDILDI' && tracking.deliveredSimAt) {
        const deliveredAt = new Date(tracking.deliveredSimAt).getTime();
        if (Number.isFinite(deliveredAt) && ctx.simNow().getTime() - deliveredAt > 7 * 86400000) {
          return res.status(404).json({ error: INVALID_LINK });
        }
      }
      return res.json(toPublicTracking(tracking));
    } catch {
      return res.status(500).json({ error: 'Takip bilgisi alınamadı.' });
    }
  });
}

function register(ctx) {
  ctx.app.get('/api/orders/:orderNumber/track-link', async (req, res) => {
    const order = await ctx.prisma.customerOrder.findFirst({ where: { orderNumber: req.params.orderNumber }, select: { orderNumber: true } });
    if (!order) return res.status(404).json({ error: 'Sipariş bulunamadı.' });
    return res.json({ token: makeTrackToken(order.orderNumber, process.env.JWT_SECRET) });
  });
}

module.exports = { register, registerPublic, toPublicTracking };
