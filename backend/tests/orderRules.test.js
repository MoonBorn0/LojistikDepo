const test = require('node:test');
const assert = require('node:assert/strict');
const { stockTargets } = require('../replenishment');
const { pickNearestSource, evaluateOtif, recentForOtif, demandForProduct, demandWindow, nextWorkflowStage, clusterByRegion, selectTruckOrders, isZeroLeg } = require('../orderRules');

test('En yakın yeterli stoklu satırı seçer', () => {
  const rows = [1, 9, 5].map(latitude => ({ warehouse: { latitude, longitude: 0 }, quantity: latitude }));
  const pick = qty => pickNearestSource(rows, { latitude: 0, longitude: 0 }, qty, (a, b, c) => Math.abs(a - c));
  assert.equal(pick(5), rows[2]);
  assert.equal(pick(10), null);
});

test('OTIF aynı siparişte iki koşulu arar, yalnızca süresi geçen açıkları sayar', () => {
  const due = new Date(100);
  const orders = [
    { promisedSimAt: due, deliveredSimAt: due, isInFull: false },
    { promisedSimAt: due, deliveredSimAt: new Date(101) },
    { simAt: new Date(0), deliveredSimAt: due },
    { promisedSimAt: due }, { promisedSimAt: new Date(200) }, {},
    { deliveredAt: due, promisedAt: due }, { status: 'TESLIM_EDILDI', promisedSimAt: due }
  ];
  assert.deepEqual(evaluateOtif(orders, new Date(200), o => o.simAt ? due : null),
    { evaluated: 5, delivered: 4, overdueOpen: 1, onTime: 3, inFull: 3, otif: 2 });
});

test('OTIF son 7 günde teslim edilenleri ve yaşına bakmadan tüm açık siparişleri sayar', () => {
  const day = 86400000;
  const now = new Date(100 * day);
  const at = daysAgo => new Date(now.getTime() - daysAgo * day);
  const orders = [
    { id: 1, status: 'TESLIM_EDILDI', deliveredSimAt: at(7) },
    { id: 2, status: 'TESLIM_EDILDI', deliveredSimAt: at(7.1) },
    { id: 3, status: 'BEKLIYOR', promisedSimAt: at(30) },
    { id: 4, status: 'TESLIM_EDILDI', deliveredAt: at(0), promisedSimAt: at(20) },
    { id: 5, status: 'TESLIM_EDILDI' }
  ];
  assert.deepEqual(recentForOtif(orders, now, () => null).map(o => o.id), [1, 3]);
});

test('Talep penceresi TR gece yarısında değişir, gözlem tüm ürünler için ortaktır', () => {
  const now = new Date('2026-03-01T21:00:00Z');
  assert.deepEqual(demandWindow(now), { gte: '2026-02-28', lte: '2026-03-02' });
  const product = { id: 1, warehouseId: 2 };
  const row = { day: '2026-03-02', productId: 1, warehouseId: 2, quantity: 8 };
  const demand = rows => demandForProduct(product, rows, now);
  assert.deepEqual(demand([]), { dailyDemand: 0, observedDays: 0 });
  assert.equal(demand([row]).dailyDemand, 32);
  assert.equal(demand([row, { ...row, productId: 3, day: '2026-02-28' }]).dailyDemand, 4);
});

test('Akış yalnızca ileri gider ve teslimde biter', () => {
  assert.equal(nextWorkflowStage('SIPARIS_ALINDI'), 'TSP_TOPLAMA');
  assert.equal(nextWorkflowStage('TSP_TOPLAMA', 'VRP_DAGITIM'), 'VRP_DAGITIM');
  for (const target of ['TSP_TOPLAMA', 'SIPARIS_ALINDI', 'HATALI']) {
    assert.throws(() => nextWorkflowStage('TSP_TOPLAMA', target));
  }
  assert.throws(() => nextWorkflowStage('POD_TESLIM_EDILDI'));
});

const line = (a, _b, c) => Math.abs(a - c);
const at = (id, latitude, totalWeight = 1, customerId = latitude) => ({ id, customerId, totalWeight, customer: { latitude, longitude: 0 } });

test('Siparişleri bölgelere ayırır: depo çevresi bir küme, uzak şehirler ayrı', () => {
  const orders = [at(1, 500), at(2, 10), at(3, 90), at(4, 540), at(5, 900)];
  const ids = clusterByRegion(orders, { latitude: 0, longitude: 0 }, line).map(group => group.map(order => order.id));
  assert.deepEqual(ids, [[1, 4], [2, 3], [5]]);
});

test('Seferi sipariş değil müşteri sayısı ve kapasite sınırlar', () => {
  const same = Array.from({ length: 20 }, (_, id) => at(id, 5));
  assert.equal(selectTruckOrders(same, 5000).length, 20);
  const many = Array.from({ length: 10 }, (_, id) => at(id, id));
  assert.equal(selectTruckOrders([...many, at(99, 0)], 5000).length, 9);
  assert.deepEqual(selectTruckOrders([at(1, 1, 60), at(2, 2, 50), at(3, 3, 40)], 100).map(order => order.id), [1, 3]);
});

test('Stok hedefi gerçek satıştan gelir, asgari stok yalnızca satış yokken kullanılır', () => {
  const now = new Date('2026-12-18T00:00:00+03:00');
  const product = { id: 1, warehouseId: 1, quantity: 5, minQuantity: 600, category: 'Gıda' };
  const suppliers = [{ categories: 'Gıda', leadTimeDays: 2, reliability: 90 }];
  const rows = ['2026-12-15', '2026-12-16', '2026-12-17'].map(day => ({ day, warehouseId: 1, productId: 1, quantity: 10 }));
  // günde 10: 2 gün tedarik + 1 gün emniyet = 30; üstüne 7 günlük satış = 100
  assert.deepEqual(stockTargets(product, rows, suppliers, now), { reorderPoint: 30, orderUpTo: 100 });
  assert.deepEqual(stockTargets(product, [], suppliers, now), { reorderPoint: 600, orderUpTo: 1200 });
  assert.deepEqual(stockTargets(product, rows, [], now), { reorderPoint: 10, orderUpTo: 80 });
});

test('Aynı kapıya giden etap 0 km sayılır, eksik kayıtla karıştırılmaz', () => {
  const door = [29.4312, 40.8175];
  assert.equal(isZeroLeg({ routeJson: JSON.stringify([door, door]), totalSteps: 1, distanceKm: 0 }), true);
  assert.equal(isZeroLeg({ routeJson: JSON.stringify([door, [30, 41]]), totalSteps: 1 }), false);
  assert.equal(isZeroLeg({ routeJson: JSON.stringify([door, [30, 41], door]), totalSteps: 2 }), false);
  for (const routeJson of [null, '', 'bozuk', '[]']) assert.equal(isZeroLeg({ routeJson, totalSteps: 0 }), false);
});
