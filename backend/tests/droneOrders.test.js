const test = require('node:test');
const assert = require('node:assert/strict');
const { register, cleanTask, ucusDurumu, flightOutcome, isDroneSuitableFrom, failedResult } = require('../server/droneOrders');

function fakePrisma() {
  const settings = new Map();
  const orders = new Set([7]);
  const appSetting = {
    async findUnique({ where }) { const value = settings.get(where.key); return value == null ? null : { key: where.key, value }; },
    async findMany({ where }) { return [...settings].filter(([key]) => key.startsWith(where.key.startsWith)).map(([key, value]) => ({ key, value })); },
    async upsert({ where, update, create }) { settings.set(where.key, update.value ?? create.value); return { key: where.key }; },
    async deleteMany({ where }) { settings.delete(where.key); return { count: 1 }; },
    async update({ where, data }) { settings.set(where.key, data.value); return { key: where.key }; }
  };
  return { settings, prisma: { appSetting, customerOrder: { async findMany({ where }) { return where.id.in.filter(id => orders.has(id)).map(id => ({ id })); } } } };
}

test('task keeps finite numbers and turns unknown weather into null', () => {
  const task = cleanTask({ id: 2, customerId: 7, kg: 1.5, depo: { latitude: '1.2', longitude: '' }, musteri: {}, ruzgarKmh: null, hamleKmh: 'NaN' });
  assert.deepEqual(task.depo, { latitude: 1.2, longitude: null });
  assert.equal(task.ruzgarKmh, null);
  assert.equal(task.hamleKmh, null);
});

test('gate holds until deterministic drop and finishes in one large clock jump', () => {
  const record = { varisMs: 1000, sonuc: { sonuc: 'teslim', birakmaSn: 5, bitisSn: 8 } };
  assert.deepEqual(ucusDurumu(record, 2000), { bekle: true, birakildi: false, bitti: false });
  assert.equal(ucusDurumu(record, 7000).birakildi, true);
  assert.deepEqual(ucusDurumu(record, 9000), { bekle: false, birakildi: true, bitti: true });
  assert.deepEqual(ucusDurumu({ varisMs: null }, 9000), { bekle: true, birakildi: false, bitti: false });
});

test('end results route delivery, requeue, and maintenance outcomes', () => {
  const at = 1000 + 9 * 1000;
  const record = sonuc => ({ varisMs: 1000, sonuc: { sonuc, birakmaSn: sonuc === 'dondu' || sonuc === 'dustu' ? null : 5, bitisSn: 8, neden: 'test' } });
  assert.equal(flightOutcome(record('teslim'), at).action, 'teslim');
  assert.equal(flightOutcome(record('dondu'), at).action, 'dondu');
  assert.equal(flightOutcome(record('dustu'), at).action, 'dustu');
  assert.equal(flightOutcome(record('teslim_dustu'), at).action, 'teslim_dustu');
});

test('flight record and gate time survive module restart and clock shift', async () => {
  const { prisma } = fakePrisma();
  const first = { prisma }; register(first);
  await first.droneOrders.save(11, { gorev: { id: 11 }, varisMs: 1000, sonuc: null });
  const second = { prisma, droneFlightCompute: async () => ({ sonuc: 'teslim', birakmaSn: 1, bitisSn: 2 }) }; register(second);
  await second.droneOrders.load();
  const restored = await second.droneOrders.read(11);
  assert.equal(restored.varisMs, 1000);
  assert.deepEqual(ucusDurumu(restored, 7000), { bekle: true, birakildi: false, bitti: false });
  await second.droneOrders.shiftOpen(5000);
  assert.equal((await second.droneOrders.read(11)).varisMs, 6000);
});

test('missing record keeps legacy signal and blocked order is excluded', async () => {
  const { prisma } = fakePrisma();
  const ctx = { prisma }; register(ctx);
  assert.equal(await ctx.droneOrders.read(99), null);
  assert.equal(ctx.droneOrders.isBlocked(7), false);
  await ctx.droneOrders.block(7);
  assert.equal(ctx.droneOrders.isBlocked(7), true);
  assert.equal(isDroneSuitableFrom({ order: { totalWeight: 1, customer: { latitude: 0, longitude: 0 } }, source: { latitude: 0, longitude: 0 }, blocked: ctx.droneOrders.isBlocked(7), distanceFn: () => 1 }), false);
});

test('compute rejection stores a bounded dondu result', async () => {
  const { prisma } = fakePrisma();
  const ctx = { prisma, droneFlightCompute: async () => { throw new Error('fixture failure'); } }; register(ctx);
  const oldError = console.error;
  console.error = () => {};
  try {
    await ctx.droneOrders.save(12, { gorev: { id: 12 }, varisMs: null, sonuc: null });
    await ctx.droneOrders.startCompute(12, { id: 12 });
    assert.deepEqual((await ctx.droneOrders.read(12)).sonuc, failedResult());
  } finally { console.error = oldError; }
});

test('gate arrival and flight result written at the same moment both survive', async () => {
  const { prisma, settings } = fakePrisma();
  const upsert = prisma.appSetting.upsert;
  prisma.appSetting.upsert = async args => { await new Promise(done => setTimeout(done, 5)); return upsert(args); };
  const ctx = { prisma, droneFlightCompute: async () => ({ sonuc: 'teslim', neden: null, birakmaSn: 5, bitisSn: 8 }) }; register(ctx);
  await ctx.droneOrders.save(13, { gorev: { id: 13 }, varisMs: null, sonuc: null });
  await Promise.all([ctx.droneOrders.startCompute(13, { id: 13 }), ctx.droneOrders.setArrival(13, 1000)]);
  for (const record of [await ctx.droneOrders.read(13), JSON.parse(settings.get('droneUcus:13'))]) {
    assert.equal(record.varisMs, 1000);
    assert.equal(record.sonuc?.sonuc, 'teslim');
  }
});
