const { ucusHesapla } = require('./droneFlight');

const FLIGHT_PREFIX = 'droneUcus:';
const BLOCK_PREFIX = 'droneYok:';
const failedResult = () => ({ sonuc: 'dondu', neden: 'Uçuş hesaplanamadı', birakmaSn: null, bitisSn: 0 });
const cleanResult = result => ({
  sonuc: ['teslim', 'teslim_dustu', 'dondu', 'dustu'].includes(result?.sonuc) ? result.sonuc : 'dondu',
  neden: String(result?.neden || '').slice(0, 190),
  birakmaSn: finiteOrNull(result?.birakmaSn),
  bitisSn: finiteOrNull(result?.bitisSn) ?? 0
});

function finiteOrNull(value) {
  if (value == null || (typeof value === 'string' && value.trim() === '')) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function cleanTask(task) {
  return {
    id: finiteOrNull(task.id),
    customerId: finiteOrNull(task.customerId),
    kg: finiteOrNull(task.kg),
    depo: { latitude: finiteOrNull(task.depo?.latitude), longitude: finiteOrNull(task.depo?.longitude) },
    musteri: { latitude: finiteOrNull(task.musteri?.latitude), longitude: finiteOrNull(task.musteri?.longitude) },
    ruzgarKmh: finiteOrNull(task.ruzgarKmh),
    hamleKmh: finiteOrNull(task.hamleKmh)
  };
}

function parseRecord(value) {
  try {
    const record = JSON.parse(value);
    return record && record.gorev ? record : null;
  } catch { return null; }
}

function ucusDurumu(record, simMs) {
  if (!record?.sonuc || record.varisMs == null) return { bekle: true, birakildi: false, bitti: false };
  const t = Math.max(0, (simMs - record.varisMs) / 1000);
  const birakildi = record.sonuc.birakmaSn != null && t >= record.sonuc.birakmaSn;
  return { bekle: t < Number(record.sonuc.bitisSn || 0), birakildi, bitti: t >= Number(record.sonuc.bitisSn || 0) };
}

function flightOutcome(record, simMs) {
  const state = ucusDurumu(record, simMs);
  if (!state.bitti) return { ...state, action: state.birakildi ? 'teslim' : 'bekle' };
  if (record?.sonuc?.sonuc === 'dondu') return { ...state, action: 'dondu' };
  if (record?.sonuc?.sonuc === 'dustu') return { ...state, action: 'dustu' };
  if (record?.sonuc?.sonuc === 'teslim_dustu') return { ...state, action: 'teslim_dustu' };
  return { ...state, action: 'teslim' };
}

function isDroneSuitableFrom({ order, source, blocked = false, cold = false, maxPayloadKg = 2, maxRangeKm = 15, distanceFn }) {
  return Boolean(order && source && !blocked && !cold && Number(order.totalWeight ?? 0) <= maxPayloadKg &&
    distanceFn(source.latitude, source.longitude, order.customer.latitude, order.customer.longitude) <= maxRangeKm);
}

function register(ctx) {
  const { prisma } = ctx;
  const computeFlight = ctx.droneFlightCompute || ucusHesapla;
  const records = new Map();
  const blocked = new Set();
  const computing = new Map();
  const writes = new Map();

  async function read(deliveryId) {
    if (records.has(deliveryId)) return records.get(deliveryId);
    const row = await prisma.appSetting.findUnique({ where: { key: `${FLIGHT_PREFIX}${deliveryId}` } });
    const record = row ? parseRecord(row.value) : null;
    if (record) records.set(deliveryId, record);
    return record;
  }

  function writeInTransaction(tx, deliveryId, record) {
    const value = JSON.stringify(record);
    if (value.length > 1000) throw new Error('Drone uçuş kaydı 1000 karakteri aşıyor.');
    return tx.appSetting.upsert({ where: { key: `${FLIGHT_PREFIX}${deliveryId}` }, update: { value }, create: { key: `${FLIGHT_PREFIX}${deliveryId}`, value } });
  }

  // Bellekteki kayıt esastır; yazımlar teslimat başına sıraya girer ve hep son hâli yazar.
  // Böylece aynı anda gelen varış anı ile uçuş sonucu birbirini silmez.
  async function save(deliveryId, record) {
    records.set(deliveryId, record);
    const write = (writes.get(deliveryId) || Promise.resolve()).catch(() => {}).then(() => {
      const latest = records.get(deliveryId);
      return latest && writeInTransaction(prisma, deliveryId, latest);
    });
    writes.set(deliveryId, write);
    await write;
    return records.get(deliveryId) || null;
  }

  async function patch(deliveryId, fields) {
    const record = await read(deliveryId);
    return record ? save(deliveryId, { ...(records.get(deliveryId) || record), ...fields }) : null;
  }

  function startCompute(deliveryId, task) {
    if (computing.has(deliveryId)) return computing.get(deliveryId);
    const promise = Promise.resolve().then(() => computeFlight(cleanTask(task))).then(cleanResult, error => {
      console.error(`[DRONE FLIGHT] ${deliveryId} hesaplanamadı:`, error.message);
      return failedResult();
    }).then(sonuc => patch(deliveryId, { sonuc }))
      .catch(error => console.error(`[DRONE FLIGHT] ${deliveryId} kaydedilemedi:`, error.message))
      .finally(() => computing.delete(deliveryId));
    computing.set(deliveryId, promise);
    return promise;
  }

  async function setArrival(deliveryId, varisMs) {
    const record = await read(deliveryId);
    if (!record || record.varisMs != null) return record;
    return patch(deliveryId, { varisMs });
  }

  async function remove(deliveryId) {
    records.delete(deliveryId);
    await writes.get(deliveryId)?.catch(() => {});
    writes.delete(deliveryId);
    await prisma.appSetting.deleteMany({ where: { key: `${FLIGHT_PREFIX}${deliveryId}` } });
  }

  function isBlocked(orderId) { return blocked.has(orderId); }
  async function block(orderId) {
    blocked.add(orderId);
    await prisma.appSetting.upsert({ where: { key: `${BLOCK_PREFIX}${orderId}` }, update: { value: '1' }, create: { key: `${BLOCK_PREFIX}${orderId}`, value: '1' } });
  }
  async function blockInTransaction(tx, orderId) {
    await tx.appSetting.upsert({ where: { key: `${BLOCK_PREFIX}${orderId}` }, update: { value: '1' }, create: { key: `${BLOCK_PREFIX}${orderId}`, value: '1' } });
    blocked.add(orderId);
  }
  async function unblock(orderId) {
    blocked.delete(orderId);
    await prisma.appSetting.deleteMany({ where: { key: `${BLOCK_PREFIX}${orderId}` } });
  }

  async function load() {
    const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: FLIGHT_PREFIX } } });
    for (const row of rows) {
      const id = Number(row.key.slice(FLIGHT_PREFIX.length));
      const record = parseRecord(row.value);
      if (!record || !Number.isFinite(id)) continue;
      records.set(id, record);
      if (!record.sonuc) startCompute(id, record.gorev);
    }
    const blocks = await prisma.appSetting.findMany({ where: { key: { startsWith: BLOCK_PREFIX } }, select: { key: true } });
    const ids = blocks.map(row => Number(row.key.slice(BLOCK_PREFIX.length))).filter(Number.isFinite);
    const existing = ids.length ? await prisma.customerOrder.findMany({ where: { id: { in: ids }, status: { not: 'TESLIM_EDILDI' } }, select: { id: true } }) : [];
    const existingIds = new Set(existing.map(order => order.id));
    for (const id of ids) if (existingIds.has(id)) blocked.add(id); else await prisma.appSetting.deleteMany({ where: { key: `${BLOCK_PREFIX}${id}` } });
  }

  async function shiftOpen(deltaMs) {
    const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: FLIGHT_PREFIX } } });
    for (const row of rows) {
      const id = Number(row.key.slice(FLIGHT_PREFIX.length));
      const record = await read(id);
      if (record?.varisMs != null) await patch(id, { varisMs: record.varisMs + deltaMs });
    }
  }

  Object.assign(ctx, { droneOrders: { read, save, writeInTransaction, startCompute, setArrival, remove, isBlocked, block, blockInTransaction, unblock, load, shiftOpen, ucusDurumu, flightOutcome, isDroneSuitableFrom, cleanTask } });
}

module.exports = { register, cleanTask, parseRecord, ucusDurumu, flightOutcome, isDroneSuitableFrom, failedResult, cleanResult };
