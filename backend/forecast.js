const fs = require('node:fs/promises');
const path = require('node:path');
const gunzip = require('node:util').promisify(require('node:zlib').gunzip);
const { setTimeout: wait } = require('node:timers/promises');

const horizonDays = 7;
const trDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' });
const seriesKey = (warehouseId, productId) => `${warehouseId}:${productId}`;
const orderKey = order => order.orderNumber || `id:${order.id}`;
const sum = values => values.reduce((total, value) => total + value, 0);

function accumulate(rows, order, timestamp) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime()) || !order.itemsJson) return;
  const day = trDay.format(date);
  let items;
  try { items = JSON.parse(order.itemsJson); } catch { return; }
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (!item?.sku || typeof item.sku !== 'string') continue;
    const { warehouseId, productId, sku, quantity } = item;
    if (![warehouseId, productId, quantity].every(value => Number.isInteger(value) && value > 0)) continue;
    const key = `${day}:${seriesKey(warehouseId, productId)}`;
    const row = rows.get(key) || { day, warehouseId, productId, sku, quantity: 0, orders: 0 };
    row.quantity += quantity;
    row.orders += 1;
    rows.set(key, row);
  }
}

async function backfill(prisma, seen) {
  const key = 'forecast.demandDaily.v1';
  if (await prisma.appSetting.findUnique({ where: { key } })) return;
  const rows = new Map();
  function collect(orders) {
    for (const order of orders) {
      const identity = orderKey(order);
      if (seen.has(identity)) continue;
      seen.add(identity);
      accumulate(rows, order, order.simAt ?? order.createdAt);
    }
  }
  collect(await prisma.customerOrder.findMany({
    select: { id: true, orderNumber: true, simAt: true, createdAt: true, itemsJson: true }
  }));
  const directory = path.join(__dirname, 'backups');
  const files = await fs.readdir(directory).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  let complete = true;
  for (const file of files.filter(name => name.endsWith('.json.gz'))) {
    try {
      const raw = await gunzip(await fs.readFile(path.join(directory, file)));
      collect(JSON.parse(raw.toString('utf8')).tables.customerOrder || []);
    } catch (error) {
      complete = false;
      console.warn('[forecast] Yedek okunamadı:', file, error.message);
    }
  }
  const existing = await prisma.demandDaily.findMany({ select: { day: true, warehouseId: true, productId: true, quantity: true, orders: true } });
  const updates = [];
  for (const { day, warehouseId, productId, quantity, orders } of existing) {
    const identity = `${day}:${seriesKey(warehouseId, productId)}`;
    const row = rows.get(identity);
    if (!row) continue;
    rows.delete(identity);
    if (row.quantity > quantity || row.orders > orders) {
      updates.push({ where: { day_warehouseId_productId: { day, warehouseId, productId } },
        data: { quantity: Math.max(quantity, row.quantity), orders: Math.max(orders, row.orders) } });
    }
  }
  const data = Array.from(rows.values());
  await prisma.$transaction(async tx => {
    for (const update of updates) await tx.demandDaily.update(update);
    for (let start = 0; start < data.length; start += 200) {
      await tx.demandDaily.createMany({ data: data.slice(start, start + 200) });
    }
    if (complete) await tx.appSetting.create({ data: { key, value: '1' } });
  }, { timeout: 60000 });
}

function trackDemand({ prisma, simNow }) {
  let initializing = new Set();
  let pending = backfill(prisma, initializing).catch(error => {
    initializing.clear();
    console.error('[forecast] Geçmiş talep yüklenemedi:', error.message);
  }).finally(() => { initializing = null; });

  prisma.$use(async (params, next) => {
    const result = await next(params);
    if (params.action !== 'create' || !['CustomerOrder', 'StockMovement'].includes(params.model)) return result;
    try {
      const order = { ...params.args.data, ...result };
      const sale = params.model === 'StockMovement';
      if (sale && order.type !== 'SALE') return result;
      const timestamp = sale ? simNow() : order.simAt ?? simNow();
      const seen = initializing;
      pending = pending.then(async () => {
        if (!sale && seen?.has(orderKey(order))) return;
        if (params.runInTransaction && order.id) {
          const lookup = () => (sale ? prisma.stockMovement : prisma.customerOrder).findUnique({ where: { id: order.id }, select: { id: true } });
          let committed = await lookup();
          for (const delay of [50, 200, 1000, 4000]) {
            if (committed) break;
            await wait(delay);
            committed = await lookup();
          }
          if (!committed) return;
        }
        const rows = new Map();
        if (sale) {
          const { warehouseId, productId, quantity } = order;
          const product = await prisma.product.findUnique({ where: { id: productId }, select: { sku: true } });
          if (!product) return;
          rows.set(seriesKey(warehouseId, productId), { day: trDay.format(timestamp), warehouseId, productId, sku: product.sku, quantity, orders: 0 });
        } else accumulate(rows, order, timestamp);
        for (const row of rows.values()) {
          const { day, warehouseId, productId, quantity, orders } = row;
          await prisma.demandDaily.upsert({
            where: { day_warehouseId_productId: { day, warehouseId, productId } }, create: row,
            update: { quantity: { increment: quantity }, orders: { increment: orders } }
          });
        }
      }).catch(error => console.warn('[forecast] Talep yazılamadı:', error.message));
    } catch (error) { console.warn('[forecast] Sipariş okunamadı:', error.message); }
    return result;
  });
  return () => pending;
}

function localForecast(values, horizon) {
  const count = values.length;
  if (count < 7) return Array(horizon).fill(Math.max(0, sum(values) / Math.max(1, count)));
  const seasonal = Array(7).fill(0);
  if (count >= 14) {
    const history = values.slice(count % 7);
    const mean = sum(history) / history.length;
    for (let offset = 0; offset < 7; offset++) {
      const weekday = history.filter((_, index) => index % 7 === offset);
      seasonal[(count + offset) % 7] = sum(weekday) / weekday.length - mean;
    }
  }
  let level = values[0] - seasonal[0], trend = 0;
  for (let index = 1; index < count; index++) {
    const previous = level;
    level = 0.4 * (values[index] - seasonal[index % 7]) + 0.6 * (level + trend);
    trend = 0.1 * (level - previous) + 0.9 * trend;
  }
  return Array.from({ length: horizon }, (_, step) =>
    Math.max(0, level + (step + 1) * trend + seasonal[(count + step) % 7]));
}

async function predict(series) {
  try {
    const response = await fetch('http://127.0.0.1:8000/api/forecast/demand', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ series, horizon: horizonDays }), signal: AbortSignal.timeout(3000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { method, forecasts } = await response.json();
    const totals = new Map(forecasts.map(entry => [entry.key, entry.total]));
    if (series.every(({ key }) => Number.isFinite(totals.get(key)) && totals.get(key) >= 0)) {
      return { method, totals };
    }
  } catch (error) { console.warn('[forecast] Yerel tahmin kullanılıyor:', error.message); }
  return { method: 'holt-weekly-js', totals: new Map(series.map(({ key, daily }) =>
    [key, sum(localForecast(daily, horizonDays))])) };
}

async function planTransfers({ prisma, simNow }, distance) {
  const generatedAt = simNow();
  const today = Date.parse(trDay.format(generatedAt));
  const days = Array.from({ length: 28 }, (_, index) => new Date(today - (27 - index) * 86400000).toISOString().slice(0, 10));
  const [products, history] = await Promise.all([
    prisma.product.findMany({ where: { warehouse: { isHub: false } }, include: { warehouse: true }, orderBy: { id: 'asc' } }),
    prisma.demandDaily.findMany({ where: { day: { gte: days[0], lte: days[27] } } })
  ]);
  const series = new Map(products.map(product => {
    const key = seriesKey(product.warehouseId, product.id);
    return [key, { key, daily: Array(days.length).fill(0) }];
  }));
  for (const row of history) {
    const entry = series.get(seriesKey(row.warehouseId, row.productId));
    if (entry) entry.daily[days.indexOf(row.day)] = row.quantity;
  }
  const { method, totals } = await predict([...series.values()]);
  const sources = new Map();
  const inventory = products.map(product => {
    const { id, warehouseId, warehouse, sku, name, quantity, minQuantity } = product;
    const forecast7d = Number(totals.get(seriesKey(warehouseId, id)).toFixed(6));
    const daysOfCover = forecast7d ? quantity * horizonDays / forecast7d : null;
    const balance = Math.floor(quantity - forecast7d - minQuantity);
    if (balance > 0) {
      if (!sources.has(sku)) sources.set(sku, []);
      sources.get(sku).push({ id, warehouse, surplus: balance });
    }
    const coverage = { warehouseName: warehouse.name, sku, productName: name, quantity, minQuantity, forecast7d, daysOfCover };
    return { id, warehouse, balance, coverage };
  });
  inventory.sort((left, right) => Number(right.balance < 0) - Number(left.balance < 0) ||
    (left.coverage.daysOfCover ?? Infinity) - (right.coverage.daysOfCover ?? Infinity) || left.balance - right.balance);
  const suggestions = [];
  for (const target of inventory) {
    let deficit = -target.balance;
    if (deficit <= 0) continue;
    const { sku, productName, daysOfCover, forecast7d } = target.coverage;
    const candidates = (sources.get(sku) || []).filter(source => source.surplus && source.warehouse.id !== target.warehouse.id)
      .map(source => ({ source, km: distance(source.warehouse, target.warehouse) }))
      .sort((left, right) => left.km - right.km);
    for (const { source, km } of candidates) {
      const quantity = Math.min(deficit, source.surplus);
      suggestions.push({
        productId: source.id, targetProductId: target.id, sku, productName,
        fromWarehouseId: source.warehouse.id, fromWarehouseName: source.warehouse.name,
        toWarehouseId: target.warehouse.id, toWarehouseName: target.warehouse.name,
        quantity, distanceKm: Number(km.toFixed(2)), targetDaysOfCover: daysOfCover,
        targetForecast7d: forecast7d, sourceSurplus: source.surplus,
        reason: `7 gün sonunda hedefte asgari stoğa göre ${-target.balance} adet açık bekleniyor.`
      });
      source.surplus -= quantity;
      deficit -= quantity;
      if (!deficit) break;
    }
  }
  return { generatedAt, horizonDays, method, suggestions, coverage: inventory.slice(0, 30).map(row => row.coverage) };
}

function register(ctx) {
  const { app, prisma, authenticateToken, authorizeAdmin, sendProblem, toPositiveInt, executeTransfer } = ctx;
  const distance = (from, to) => ctx.calculateHaversineDistance(from.latitude, from.longitude, to.latitude, to.longitude);
  const ready = trackDemand(ctx);
  app.get('/api/forecast/transfers', authenticateToken, async (req, res) => {
    try {
      await ready();
      return res.json(await planTransfers(ctx, distance));
    } catch (error) {
      console.error('[forecast]', error.message);
      return sendProblem(res, 500, 'Tahmin alınamadı', 'Talep ve stok verileri okunamadı.', req);
    }
  });

  app.post('/api/forecast/transfers/apply', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const fromWarehouseId = toPositiveInt(req.body?.fromWarehouseId, 'kaynak depo');
      const toWarehouseId = toPositiveInt(req.body?.toWarehouseId, 'hedef depo');
      const productId = toPositiveInt(req.body?.productId, 'ürün');
      const quantity = toPositiveInt(req.body?.quantity, 'miktar');
      const product = await prisma.product.findUnique({ where: { id: productId }, include: { warehouse: true } });
      if (product?.warehouseId !== fromWarehouseId) throw new Error('Ürün kaynak depoda bulunamadı.');
      const [trucks, otherWarehouses] = await Promise.all([
        prisma.vehicle.findMany({ where: {
          type: 'TRUCK', status: 'Boşta', restType: null, ...(product.requiresCold ? { refrigerated: true } : {})
        } }),
        prisma.warehouse.findMany({ where: { id: { not: fromWarehouseId }, isHub: false }, select: { latitude: true, longitude: true } })
      ]);
      const candidate = trucks.filter(vehicle => (vehicle.capacity || 5000) >= quantity * (product.weight || 2))
        .map(vehicle => ({ vehicle, km: distance(vehicle, product.warehouse) }))
        .sort((left, right) => left.km - right.km)
        .find(({ vehicle, km }) => otherWarehouses.every(warehouse => distance(vehicle, warehouse) >= km));
      if (!candidate) return sendProblem(res, 409, 'Kamyon bulunamadı', 'Kaynak depoda bu yük için uygun boşta kamyon yok.', req);
      const truck = candidate.vehicle;
      const result = await executeTransfer({ fromWarehouseId, toWarehouseId, productId, quantity, vehicleId: truck.id });
      try {
        await prisma.auditLog.create({ data: { action: 'TAHMIN_TRANSFERI',
          details: `${product.sku}: ${quantity} adet, depo ${fromWarehouseId} → ${toWarehouseId}, araç ${truck.plate}.` } });
      } catch (error) { console.error('[forecast] Transfer denetim kaydı yazılamadı:', error.message); }
      return res.json(result);
    } catch (error) {
      return sendProblem(res, 400, error.title || 'Transfer başlatılamadı', error.message, req);
    }
  });
}

module.exports = { register };
