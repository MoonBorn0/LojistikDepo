// Gece yedekleme ve geçmiş arşivleme modülü.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BACKUP_DIR = path.join(__dirname, 'backups');
const INDEX_FILE = path.join(BACKUP_DIR, 'index.json');
const CACHE_LIMIT = 3;
const cache = new Map();
const AVAILABLE_MODELS = [
  'delivery', 'customerOrder', 'notificationLog', 'returnRequest',
  'auditLog', 'refuelLog', 'stockMovement', 'purchaseOrder'
];

const trDate = (date) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(date);

const trParts = (date) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(date).reduce((a, p) => (a[p.type] = p.value, a), {});
  return parts;
};

const midnightTR = (date) => {
  const p = trParts(date);
  // Türkiye 2016'dan beri UTC+03:00 kullanıyor.
  return new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) - 3 * 60 * 60 * 1000);
};

const nowFrom = (simNow) => {
  try {
    const value = typeof simNow === 'function' ? simNow() : simNow;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? new Date() : date;
  } catch (_) { return new Date(); }
};

const readIndex = () => {
  try {
    const value = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    return Array.isArray(value) ? value : [];
  } catch (_) { return []; }
};

const writeIndex = (items) => {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const temporary = `${INDEX_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, JSON.stringify(items, null, 2), 'utf8');
  fs.renameSync(temporary, INDEX_FILE);
};

const modelExists = (prisma, name) => prisma && prisma[name] && typeof prisma[name].findMany === 'function';
const asDate = (value) => value ? new Date(value).getTime() : NaN;
const chunk = (list, size = 1000) => {
  const result = [];
  for (let i = 0; i < list.length; i += size) result.push(list.slice(i, i + size));
  return result;
};

async function loadBackup(id) {
  if (!/^[0-9-]+$/.test(id)) throw Object.assign(new Error('Geçersiz yedek kimliği.'), { status: 400 });
  if (cache.has(id)) {
    const value = cache.get(id);
    cache.delete(id); cache.set(id, value);
    return value;
  }
  const filename = path.join(BACKUP_DIR, `${id}.json.gz`);
  const raw = zlib.gunzipSync(fs.readFileSync(filename));
  const data = JSON.parse(raw.toString('utf8'));
  cache.set(id, data);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return data;
}

function errorResponse(sendProblem, res, status, title, detail, req) {
  if (typeof sendProblem === 'function') return sendProblem(res, status, title, detail, req);
  return res.status(status).json({ title, detail });
}

module.exports = { register };

function register(ctx) {
  const { app, prisma, io, simNow, authenticateToken, authorizeAdmin, sendProblem, buildDailyReport } = ctx;
  if (!app || !prisma) throw new Error('backupArchive.register için app ve prisma gereklidir.');
  let running = false;
  let lastCheckedTRDate = null;

  const admin = [authenticateToken, authorizeAdmin].filter(Boolean);
  const route = (method, url, handler) => app[method](url, ...admin, handler);

  const perform = async (kind, cutoff, fileDate) => {
    if (running) throw Object.assign(new Error('Başka bir yedekleme çalışıyor.'), { status: 409 });
    running = true;
    try {
      const tables = {};
      const ids = {};
      const all = async (model, where) => modelExists(prisma, model) ? prisma[model].findMany({ where }) : [];
      const old = { lt: cutoff };

      const deliveries = await all('delivery', { status: 'Tamamlandı', arrivedAt: old });
      const active = await all('delivery', { status: { in: ['Yolda', 'Sırada'] } });
      const protectedDeliveries = new Set(deliveries.filter(d => active.some(a =>
        a.vehicleId === d.vehicleId && Number.isFinite(asDate(a.createdAt)) && Number.isFinite(asDate(d.createdAt)) &&
        Math.abs(asDate(a.createdAt) - asDate(d.createdAt)) < 10000
      )).map(d => d.id));
      const removableDeliveries = deliveries.filter(d => !protectedDeliveries.has(d.id));
      tables.delivery = removableDeliveries; ids.delivery = removableDeliveries.map(x => x.id);

      const orders = await all('customerOrder', { status: { in: ['TESLIM_EDILDI', 'IPTAL'] }, createdAt: old });
      const openReturns = await all('returnRequest', { status: { in: ['TALEP', 'PLANLANDI', 'ARACTA'] } });
      const allOrderDeliveries = await all('delivery', { orderId: { not: null } });
      const deleteDeliveryIds = new Set(ids.delivery);
      const removableOrders = orders.filter(o => !openReturns.some(r => r.orderId === o.id) &&
        !allOrderDeliveries.some(d => d.orderId === o.id && !deleteDeliveryIds.has(d.id)));
      const orderIds = new Set(removableOrders.map(x => x.id));
      tables.customerOrder = removableOrders; ids.customerOrder = removableOrders.map(x => x.id);

      const notifications = await all('notificationLog', { createdAt: old });
      const removableNotifications = notifications.filter(n => n.orderId == null || orderIds.has(n.orderId));
      tables.notificationLog = removableNotifications; ids.notificationLog = removableNotifications.map(x => x.id);

      const returns = await all('returnRequest', { status: { in: ['DEPODA', 'IPTAL'] }, createdAt: old });
      tables.returnRequest = returns; ids.returnRequest = returns.map(x => x.id);
      for (const model of ['auditLog', 'refuelLog', 'stockMovement']) {
        const rows = await all(model, { createdAt: old });
        tables[model] = rows; ids[model] = rows.map(x => x.id);
      }
      const purchases = await all('purchaseOrder', {
        status: { in: ['TESLIM_ALINDI', 'IPTAL'] }, createdAt: old
      });
      tables.purchaseOrder = purchases; ids.purchaseOrder = purchases.map(x => x.id);

      const daysSet = new Set();
      for (const rows of Object.values(tables)) for (const row of rows) {
        // Yalnızca gerçek zaman sütunları (bazı receivedAt alanları simülasyon saatiyle yazılıyor) ve kesme anından önceki günler
        for (const key of ['createdAt', 'arrivedAt']) {
          if (row[key] && new Date(row[key]) < cutoff) daysSet.add(trDate(new Date(row[key])));
        }
      }
      const days = [...daysSet].sort().slice(-31);
      const reports = {};
      for (const day of days) reports[day] = await buildDailyReport(day);

      const now = new Date();
      const id = fileDate + (kind === 'MANUAL' ? `-${trParts(now).hour}${trParts(now).minute}` : '');
      const meta = {
        id, kind, createdAt: now.toISOString(), cutoff: cutoff.toISOString(),
        simTimeAtBackup: nowFrom(simNow).toISOString(),
        counts: Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.length])), days
      };
      const data = { meta, reports, tables };
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
      const filename = path.join(BACKUP_DIR, `${id}.json.gz`);
      fs.writeFileSync(filename, zlib.gzipSync(Buffer.from(JSON.stringify(data), 'utf8')));
      const verified = JSON.parse(zlib.gunzipSync(fs.readFileSync(filename)).toString('utf8'));
      for (const [name, count] of Object.entries(meta.counts)) {
        if (!verified.tables[name] || verified.tables[name].length !== count) throw new Error(`Yedek doğrulanamadı: ${name}`);
      }

      const deletionOrder = ['notificationLog', 'returnRequest', 'delivery', 'customerOrder', 'purchaseOrder', 'stockMovement', 'refuelLog', 'auditLog'];
      const operations = deletionOrder.filter(model => modelExists(prisma, model)).flatMap(model =>
        chunk(ids[model] || []).map(part => ({ model, part })));
      for (const group of chunk(operations, 8)) {
        await prisma.$transaction(async tx => {
          for (const op of group) await tx[op.model].deleteMany({ where: { id: { in: op.part } } });
        }, { maxWait: 10000, timeout: 60000 });
      }
      if (modelExists(prisma, 'auditLog')) {
        const total = Object.values(meta.counts).reduce((a, b) => a + b, 0);
        await prisma.auditLog.create({ data: {
          action: 'YEDEK_ALINDI',
          details: `Yedek ${fileDate}: ${meta.counts.delivery || 0} teslimat, ${meta.counts.customerOrder || 0} sipariş, toplam ${total} kayıt taşındı.`
        }});
      }
      const index = readIndex().filter(x => x.id !== id);
      index.push(meta); index.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      writeIndex(index);
      cache.set(id, data); while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
      if (io && typeof io.emit === 'function') { io.emit('backup_completed', meta); io.emit('data_changed'); }
      return meta;
    } finally { running = false; }
  };

  route('get', '/api/backups', (req, res) => res.json(readIndex().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))));
  route('get', '/api/backups/:id', async (req, res) => {
    try { const data = await loadBackup(req.params.id); return res.json({ meta: data.meta, reports: data.reports }); }
    catch (e) { return errorResponse(sendProblem, res, e.code === 'ENOENT' ? 404 : (e.status || 500), 'Yedek okunamadı', e.message, req); }
  });
  route('get', '/api/backups/:id/tables/:table', async (req, res) => {
    try {
      const data = await loadBackup(req.params.id), table = req.params.table;
      if (!Object.prototype.hasOwnProperty.call(data.tables, table)) throw Object.assign(new Error('Tablo bulunamadı.'), { status: 404 });
      const q = String(req.query.q || '').toLocaleLowerCase('tr-TR');
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const pageSize = Math.min(1000, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 50));
      const filtered = data.tables[table].filter(row => !q || Object.values(row).some(v => String(v ?? '').toLocaleLowerCase('tr-TR').includes(q)));
      const rows = filtered.slice((page - 1) * pageSize, page * pageSize);
      return res.json({ table, total: filtered.length, page, pageSize, columns: rows[0] ? Object.keys(rows[0]) : (data.tables[table][0] ? Object.keys(data.tables[table][0]) : []), rows });
    } catch (e) { return errorResponse(sendProblem, res, e.code === 'ENOENT' ? 404 : (e.status || 500), 'Yedek tablosu okunamadı', e.message, req); }
  });
  route('get', '/api/backups/:id/download', async (req, res) => {
    try { await loadBackup(req.params.id); return res.download(path.join(BACKUP_DIR, `${req.params.id}.json.gz`), `${req.params.id}.json.gz`); }
    catch (e) { return errorResponse(sendProblem, res, e.code === 'ENOENT' ? 404 : (e.status || 500), 'Yedek indirilemedi', e.message, req); }
  });
  route('post', '/api/backups/run', async (req, res) => {
    try { const now = new Date(); return res.json(await perform('MANUAL', now, `${trDate(now)}`)); }
    catch (e) { return errorResponse(sendProblem, res, e.status || 500, e.status === 409 ? 'Yedekleme çalışıyor' : 'Yedekleme başarısız', e.message, req); }
  });

  const check = async () => {
    const now = new Date(), today = trDate(now);
    const closingDay = trDate(new Date(midnightTR(now).getTime() - 1));
    if (today === lastCheckedTRDate || running) return;
    const index = readIndex();
    if (index.some(x => x.kind === 'AUTO' && x.id === closingDay)) { lastCheckedTRDate = today; return; }
    // Hiç yedek yokken (ilk kurulum) açılışta geçmiş silinmez; ilk otomatik yedek bir sonraki gece 00:00'da alınır
    if (!index.length && lastCheckedTRDate === null) { lastCheckedTRDate = today; return; }
    try { await perform('AUTO', midnightTR(now), closingDay); lastCheckedTRDate = today; }
    catch (e) { console.error('[backupArchive] Otomatik yedek başarısız:', e); }
  };
  check();
  const timer = setInterval(check, 30000);
  if (timer.unref) timer.unref();
  return { run: () => perform('MANUAL', new Date(), trDate(new Date())) };
}
