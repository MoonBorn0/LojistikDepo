// Gece yedekleme ve geçmiş arşivleme modülü.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BACKUP_DIR = process.env.BACKUP_DIR || path.join(__dirname, 'backups');
const INDEX_FILE = path.join(BACKUP_DIR, 'index.json');
const RESTORED_FILE = path.join(BACKUP_DIR, 'restored.json');
const CACHE_LIMIT = 3;
const cache = new Map();
const AVAILABLE_MODELS = [
  'delivery', 'customerOrder', 'notificationLog', 'returnRequest',
  'auditLog', 'refuelLog', 'stockMovement', 'purchaseOrder'
];
const DELETION_ORDER = [
  'notificationLog', 'returnRequest', 'delivery', 'customerOrder',
  'purchaseOrder', 'stockMovement', 'refuelLog', 'auditLog'
];
const RESTORE_ORDER = [...DELETION_ORDER].reverse();
const MODEL_TO_SQL_TABLE = Object.freeze({
  auditLog: 'AuditLog',
  refuelLog: 'RefuelLog',
  stockMovement: 'StockMovement',
  purchaseOrder: 'PurchaseOrder',
  customerOrder: 'CustomerOrder',
  delivery: 'Delivery',
  returnRequest: 'ReturnRequest',
  notificationLog: 'NotificationLog'
});
const SAFE_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SQL_DATE_TYPES = new Set(['date', 'datetime', 'datetime2', 'smalldatetime', 'datetimeoffset']);
const SQL_INT_TYPES = new Set(['int', 'bigint', 'smallint', 'tinyint']);
const SQL_FLOAT_TYPES = new Set(['float', 'real', 'decimal', 'numeric', 'money', 'smallmoney']);
const SQL_BOOL_TYPES = new Set(['bit']);
const MAX_SQL_PARAMS = 2000;
const MAX_SQL_VALUES_ROWS = 1000;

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

const readRestored = () => {
  try {
    const raw = JSON.parse(fs.readFileSync(RESTORED_FILE, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const normalized = {};
    for (const model of AVAILABLE_MODELS) {
      const list = raw[model];
      if (Array.isArray(list) && list.length > 0) {
        const clean = [...new Set(list.map(Number).filter(Number.isInteger))];
        if (clean.length > 0) normalized[model] = clean;
      }
    }
    return normalized;
  } catch (_) { return {}; }
};

const writeRestored = (data) => {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const temporary = `${RESTORED_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(temporary, RESTORED_FILE);
};

const mergeRestoredIds = (addedByModel) => {
  const current = readRestored();
  let changed = false;
  for (const [model, addedIds] of Object.entries(addedByModel)) {
    if (!MODEL_TO_SQL_TABLE[model] || !Array.isArray(addedIds) || addedIds.length === 0) continue;
    const set = new Set(current[model] || []);
    for (const id of addedIds) {
      const num = Number(id);
      if (Number.isInteger(num)) {
        if (!set.has(num)) changed = true;
        set.add(num);
      }
    }
    if (set.size > 0) current[model] = [...set].sort((a, b) => a - b);
  }
  if (changed) writeRestored(current);
};

const modelExists = (prisma, name) => prisma && prisma[name] && typeof prisma[name].findMany === 'function';
const asDate = (value) => value ? new Date(value).getTime() : NaN;
const chunk = (list, size = 1000) => {
  const result = [];
  for (let i = 0; i < list.length; i += size) result.push(list.slice(i, i + size));
  return result;
};

async function findExistingIds(client, model, ids) {
  const existing = new Set();
  if (!modelExists(client, model) || !ids.length) return existing;
  const uniqueIds = [...new Set(ids.map(Number).filter(Number.isInteger))];
  for (const part of chunk(uniqueIds, 1000)) {
    const found = await client[model].findMany({
      where: { id: { in: part } },
      select: { id: true }
    });
    for (const row of found) existing.add(row.id);
  }
  return existing;
}

function coerceSqlValue(raw, dataType) {
  if (raw === null || raw === undefined) return null;
  if (SQL_DATE_TYPES.has(dataType)) {
    const d = raw instanceof Date ? raw : new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (SQL_BOOL_TYPES.has(dataType)) {
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'number') return raw !== 0;
    if (typeof raw === 'string') return raw === 'true' || raw === '1';
    return Boolean(raw);
  }
  if (SQL_INT_TYPES.has(dataType)) {
    const n = Number(raw);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
  if (SQL_FLOAT_TYPES.has(dataType)) {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object') return JSON.stringify(raw);
  return String(raw);
}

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
    if (running) throw Object.assign(new Error('Başka bir yedekleme veya geri yükleme çalışıyor.'), { status: 409 });
    running = true;
    try {
      const tables = {};
      const ids = {};
      const all = async (model, where) => modelExists(prisma, model) ? prisma[model].findMany({ where }) : [];
      const old = { lt: cutoff };
      const restored = readRestored();
      const restoredSets = Object.fromEntries(
        AVAILABLE_MODELS.map(m => [m, new Set(restored[m] || [])])
      );
      const isRestored = (model, rowId) => restoredSets[model].has(rowId);

      const deliveries = await all('delivery', { status: 'Tamamlandı', arrivedAt: old });
      const active = await all('delivery', { status: { in: ['Yolda', 'Sırada'] } });
      const protectedDeliveries = new Set(deliveries.filter(d => active.some(a =>
        a.vehicleId === d.vehicleId && Number.isFinite(asDate(a.createdAt)) && Number.isFinite(asDate(d.createdAt)) &&
        Math.abs(asDate(a.createdAt) - asDate(d.createdAt)) < 10000
      )).map(d => d.id));
      const removableDeliveries = deliveries.filter(d => !protectedDeliveries.has(d.id) && !isRestored('delivery', d.id));
      tables.delivery = removableDeliveries; ids.delivery = removableDeliveries.map(x => x.id);

      const orders = await all('customerOrder', { status: { in: ['TESLIM_EDILDI', 'IPTAL'] }, createdAt: old });
      const openReturns = await all('returnRequest', { status: { in: ['TALEP', 'PLANLANDI', 'ARACTA'] } });
      const allOrderDeliveries = await all('delivery', { orderId: { not: null } });
      const deleteDeliveryIds = new Set(ids.delivery);
      const removableOrders = orders.filter(o => !isRestored('customerOrder', o.id) &&
        !openReturns.some(r => r.orderId === o.id) &&
        !allOrderDeliveries.some(d => d.orderId === o.id && !deleteDeliveryIds.has(d.id)));
      const orderIds = new Set(removableOrders.map(x => x.id));
      tables.customerOrder = removableOrders; ids.customerOrder = removableOrders.map(x => x.id);

      const notifications = await all('notificationLog', { createdAt: old });
      const removableNotifications = notifications.filter(n => !isRestored('notificationLog', n.id) && (n.orderId == null || orderIds.has(n.orderId)));
      tables.notificationLog = removableNotifications; ids.notificationLog = removableNotifications.map(x => x.id);

      const returns = (await all('returnRequest', { status: { in: ['DEPODA', 'IPTAL'] }, createdAt: old }))
        .filter(r => !isRestored('returnRequest', r.id));
      tables.returnRequest = returns; ids.returnRequest = returns.map(x => x.id);
      for (const model of ['auditLog', 'refuelLog', 'stockMovement']) {
        const rows = (await all(model, { createdAt: old })).filter(r => !isRestored(model, r.id));
        tables[model] = rows; ids[model] = rows.map(x => x.id);
      }
      const purchases = (await all('purchaseOrder', {
        status: { in: ['TESLIM_ALINDI', 'IPTAL'] }, createdAt: old
      })).filter(p => !isRestored('purchaseOrder', p.id));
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

      const operations = DELETION_ORDER.filter(model => modelExists(prisma, model)).flatMap(model =>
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

  const previewRestore = async (id) => {
    const data = await loadBackup(id);
    const tables = {};
    const totals = { total: 0, existing: 0, toRestore: 0 };
    for (const model of AVAILABLE_MODELS) {
      if (!MODEL_TO_SQL_TABLE[model]) continue;
      const rawRows = Array.isArray(data.tables?.[model]) ? data.tables[model] : [];
      const rowIds = rawRows.map(r => Number(r?.id)).filter(Number.isInteger);
      const existingSet = await findExistingIds(prisma, model, rowIds);
      const seen = new Set();
      let existing = 0;
      let toRestore = 0;
      for (const row of rawRows) {
        const rowId = Number(row?.id);
        if (!Number.isInteger(rowId) || seen.has(rowId)) continue;
        seen.add(rowId);
        if (existingSet.has(rowId)) existing += 1;
        else toRestore += 1;
      }
      const total = existing + toRestore;
      tables[model] = { total, existing, toRestore };
      totals.total += total;
      totals.existing += existing;
      totals.toRestore += toRestore;
    }
    return { id: data.meta?.id || id, tables, totals };
  };

  const restoreBackup = async (id) => {
    if (running) throw Object.assign(new Error('Başka bir yedekleme veya geri yükleme çalışıyor.'), { status: 409 });
    running = true;
    try {
      const data = await loadBackup(id);
      const restoredCounts = {};
      const restoredIdsByModel = {};
      let skippedExisting = 0;

      await prisma.$transaction(async (tx) => {
        for (const model of RESTORE_ORDER) {
          const sqlTable = MODEL_TO_SQL_TABLE[model];
          if (!sqlTable || !modelExists(tx, model)) {
            restoredCounts[model] = 0;
            continue;
          }
          const rawRows = Array.isArray(data.tables?.[model]) ? data.tables[model] : [];
          if (rawRows.length === 0) {
            restoredCounts[model] = 0;
            continue;
          }

          const candidateIds = rawRows.map(r => Number(r?.id)).filter(Number.isInteger);
          const existingSet = await findExistingIds(tx, model, candidateIds);
          const seen = new Set();
          const toInsert = [];
          for (const row of rawRows) {
            if (!row || typeof row !== 'object') continue;
            const rowId = Number(row.id);
            if (!Number.isInteger(rowId) || seen.has(rowId)) continue;
            seen.add(rowId);
            if (existingSet.has(rowId)) {
              skippedExisting += 1;
              continue;
            }
            toInsert.push(row);
          }

          if (toInsert.length === 0) {
            restoredCounts[model] = 0;
            continue;
          }

          const schemaCols = await tx.$queryRawUnsafe(
            'SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @P1',
            sqlTable
          );
          const colTypeMap = new Map();
          for (const colInfo of schemaCols) {
            const colName = colInfo.COLUMN_NAME ?? colInfo.column_name;
            const dataType = String(colInfo.DATA_TYPE ?? colInfo.data_type ?? '').toLowerCase();
            if (typeof colName === 'string' && SAFE_IDENT_RE.test(colName) && !colTypeMap.has(colName)) {
              colTypeMap.set(colName, dataType);
            }
          }

          const validCols = Object.keys(toInsert[0]).filter(key => colTypeMap.has(key));
          if (!validCols.includes('id')) {
            throw new Error(`Tablo sütunları doğrulanamadı: ${sqlTable}`);
          }

          const batchSize = Math.max(1, Math.min(MAX_SQL_VALUES_ROWS, Math.floor(MAX_SQL_PARAMS / validCols.length)));
          const colListSql = validCols.map(c => `[${c}]`).join(', ');

          // Parametreli sorgu sp_executesql ile ayrı bir kapsamda çalışır; IDENTITY_INSERT ayrı sorguda
          // açılırsa INSERT'e ulaşmaz. Bu yüzden açma, ekleme ve kapama aynı toplu sorguda gönderilir.
          for (const batch of chunk(toInsert, batchSize)) {
            const params = [];
            const tuples = [];
            for (const row of batch) {
              const placeholders = [];
              for (const col of validCols) {
                const val = coerceSqlValue(row[col], colTypeMap.get(col));
                if (val === null) {
                  placeholders.push('NULL');
                } else {
                  params.push(val);
                  placeholders.push(`@P${params.length}`);
                }
              }
              tuples.push(`(${placeholders.join(', ')})`);
            }
            const sql = `SET IDENTITY_INSERT [${sqlTable}] ON; INSERT INTO [${sqlTable}] (${colListSql}) VALUES ${tuples.join(', ')}; SET IDENTITY_INSERT [${sqlTable}] OFF;`;
            await tx.$executeRawUnsafe(sql, ...params);
          }

          restoredCounts[model] = toInsert.length;
          restoredIdsByModel[model] = toInsert.map(r => Number(r.id));
        }
      }, { maxWait: 10000, timeout: 120000 });

      const totalRestored = Object.values(restoredCounts).reduce((a, b) => a + b, 0);
      const nowIso = new Date().toISOString();
      const index = readIndex();
      const entryIdx = index.findIndex(x => x.id === id);

      if (totalRestored > 0) {
        mergeRestoredIds(restoredIdsByModel);

        if (entryIdx !== -1) {
          const prevCounts = index[entryIdx].restoredCounts && typeof index[entryIdx].restoredCounts === 'object'
            ? index[entryIdx].restoredCounts
            : {};
          const mergedCounts = {};
          for (const model of AVAILABLE_MODELS) {
            mergedCounts[model] = (Number(prevCounts[model]) || 0) + (Number(restoredCounts[model]) || 0);
          }
          index[entryIdx] = {
            ...index[entryIdx],
            restoredAt: nowIso,
            restoredCounts: mergedCounts
          };
          writeIndex(index);
        }

        if (modelExists(prisma, 'auditLog')) {
          await prisma.auditLog.create({
            data: {
              action: 'YEDEK_GERI_YUKLENDI',
              details: `Yedek ${id} geri yüklendi: ${restoredCounts.delivery || 0} teslimat, ${restoredCounts.customerOrder || 0} sipariş, toplam ${totalRestored} kayıt eklendi.`
            }
          });
        }

        if (io && typeof io.emit === 'function') {
          io.emit('data_changed');
          io.emit('backup_restored', { id });
        }
      }

      const existingEntry = entryIdx !== -1 ? index[entryIdx] : null;
      return {
        id,
        restoredAt: totalRestored > 0 ? nowIso : (existingEntry?.restoredAt || null),
        restoredCounts,
        totalRestored,
        skippedExisting
      };
    } finally { running = false; }
  };

  route('get', '/api/backups', (req, res) => res.json(readIndex().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))));
  route('get', '/api/backups/:id', async (req, res) => {
    try {
      const data = await loadBackup(req.params.id);
      const entry = readIndex().find(x => x.id === req.params.id);
      const meta = entry && (entry.restoredAt || entry.restoredCounts)
        ? {
            ...data.meta,
            ...(entry.restoredAt ? { restoredAt: entry.restoredAt } : {}),
            ...(entry.restoredCounts ? { restoredCounts: entry.restoredCounts } : {})
          }
        : data.meta;
      return res.json({ meta, reports: data.reports });
    } catch (e) {
      return errorResponse(sendProblem, res, e.code === 'ENOENT' ? 404 : (e.status || 500), 'Yedek okunamadı', e.message, req);
    }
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
  route('get', '/api/backups/:id/restore-preview', async (req, res) => {
    try { return res.json(await previewRestore(req.params.id)); }
    catch (e) { return errorResponse(sendProblem, res, e.code === 'ENOENT' ? 404 : (e.status || 500), 'Geri yükleme önizlemesi alınamadı', e.message, req); }
  });
  route('post', '/api/backups/run', async (req, res) => {
    try { const now = new Date(); return res.json(await perform('MANUAL', now, `${trDate(now)}`)); }
    catch (e) { return errorResponse(sendProblem, res, e.status || 500, e.status === 409 ? 'Yedekleme çalışıyor' : 'Yedekleme başarısız', e.message, req); }
  });
  route('post', '/api/backups/:id/restore', async (req, res) => {
    try { return res.json(await restoreBackup(req.params.id)); }
    catch (e) {
      return errorResponse(
        sendProblem,
        res,
        e.code === 'ENOENT' ? 404 : (e.status || 500),
        e.status === 409 ? 'İşlem çalışıyor' : 'Geri yükleme başarısız',
        e.meta?.message || e.message,
        req
      );
    }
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
  return {
    run: () => perform('MANUAL', new Date(), trDate(new Date())),
    previewRestore,
    restore: restoreBackup
  };
}
