const test = require('node:test');
const assert = require('node:assert/strict');
const { computeRackHeat, suggestMoves } = require('../rackHeat');

const rack = (id, code, posX, posY, zoneType = 'DRY_STORAGE') => ({
  id,
  code,
  posX,
  posY,
  zoneType
});

const product = (id, name, sku, rackId, requiresCold = false) => ({
  id,
  name,
  sku,
  rackId,
  requiresCold
});

const order = (id, items, status = 'TESLIM_EDILDI') => ({
  id,
  status,
  itemsJson: JSON.stringify(items)
});

test('Aynı siparişte aynı raftan birden çok kalem alınsa da raf 1 kez sayılır, boş raflar 0 ile döner', () => {
  const racks = [
    rack(1, 'IST-K1-B1', 2, 1),
    rack(2, 'IST-K1-B2', 4, 1),
    rack(3, 'IST-K2-B1', 6, 2)
  ];
  const products = [
    product(10, 'Laptop', 'LAP-1', 1),
    product(11, 'Klavye', 'KLV-1', 1),
    product(12, 'Fare', 'FAR-1', 2)
  ];
  const orders = [
    order(1, [
      { productId: 10, quantity: 2 },
      { productId: 11, quantity: 3 },
      { productId: 10, quantity: 1 }
    ]),
    order(2, [{ productId: 12, quantity: 4 }]),
    order(3, [{ productId: 10, quantity: 5 }], 'IPTAL'),
    order(4, [{ productId: 999, quantity: 2 }])
  ];

  const heat = computeRackHeat({ orders, products, racks });
  assert.equal(heat.orderCount, 2);
  assert.deepEqual(heat.racks, [
    { rackId: 1, code: 'IST-K1-B1', picks: 1, units: 6 },
    { rackId: 2, code: 'IST-K1-B2', picks: 1, units: 4 },
    { rackId: 3, code: 'IST-K2-B1', picks: 0, units: 0 }
  ]);
  assert.equal(heat.picksByProduct.get(10), 1);
  assert.equal(heat.picksByProduct.get(11), 1);
  assert.equal(heat.picksByProduct.get(12), 1);
});

test('Adet çözümlemesi quantity, qty, metin sayı ("3") ve null değerlerini doğru işler', () => {
  const racks = [rack(1, 'R-1', 1, 1)];
  const products = [product(1, 'Kablo', 'KAB-1', 1)];
  const orders = [
    order(1, [{ productId: 1, quantity: 5 }]),
    order(2, [{ productId: 1, qty: 2 }]),
    order(3, [{ productId: 1, quantity: '3' }]),
    order(4, [{ productId: 1, quantity: null }]),
    order(5, [{ productId: 1, quantity: null, qty: 4 }])
  ];

  const heat = computeRackHeat({ orders, products, racks });
  assert.equal(heat.orderCount, 5);
  assert.deepEqual(heat.racks, [{ rackId: 1, code: 'R-1', picks: 5, units: 15 }]);
});

test('Soğuk zincir kuralı iki yönde de korunur: soğuk ürün kuru rafa, kuru ürün soğuk rafa geçmez', () => {
  const racks = [
    rack(1, 'DRY-NEAR', 1, 1, 'DRY_STORAGE'),
    rack(2, 'COLD-NEAR', 2, 1, 'COLD_STORAGE'),
    rack(3, 'DRY-FAR', 8, 2, 'DRY_STORAGE'),
    rack(4, 'COLD-FAR', 9, 2, 'COLD_STORAGE')
  ];
  const products = [
    product(1, 'Aşı Kutusu', 'ASI-1', 4, true),
    product(2, 'Koli Bandı', 'BND-1', 3, false)
  ];
  const picksByProduct = new Map([
    [1, 20],
    [2, 15]
  ]);

  const moves = suggestMoves({ products, racks, picksByProduct });
  const coldMove = moves.find(m => m.productId === 1);
  const dryMove = moves.find(m => m.productId === 2);

  assert.equal(coldMove.toCode, 'COLD-NEAR');
  assert.equal(dryMove.toCode, 'DRY-NEAR');

  // Kuru ürün yalnızca soğuk raf daha yakınsa hiç önerilmez
  const dryOnlyNearCold = suggestMoves({
    products: [product(2, 'Koli Bandı', 'BND-1', 3, false)],
    racks: [rack(2, 'COLD-NEAR', 1, 1, 'COLD_STORAGE'), rack(3, 'DRY-FAR', 8, 2, 'DRY_STORAGE')],
    picksByProduct: new Map([[2, 15]])
  });
  assert.deepEqual(dryOnlyNearCold, []);

  // Takas edilecek ürün eski raftaki soğuk kuralını bozuyorsa sonraki uygun rafa geçer
  const swapColdCheck = suggestMoves({
    products: [
      product(1, 'Aşı', 'ASI-1', 3, true),
      product(2, 'Süt', 'SUT-1', 2, true)
    ],
    racks: [
      rack(2, 'COLD-1', 2, 1, 'COLD_STORAGE'),
      rack(5, 'COLD-2', 3, 1, 'COLD_STORAGE'),
      rack(3, 'DRY-FAR', 10, 2, 'DRY_STORAGE')
    ],
    picksByProduct: new Map([
      [1, 25],
      [2, 5]
    ])
  });
  assert.equal(swapColdCheck.length, 1);
  assert.equal(swapColdCheck[0].toCode, 'COLD-2');
  assert.deepEqual(swapColdCheck[0].swapWith, []);
});

test('Takas net tasarrufu elle hesaplanan metre değeriyle örtüşür', () => {
  // IST-K1-B1 uzaklık = 2 + 1 = 3 m, IST-K3-B2 uzaklık = 8 + 4 = 12 m -> fark = 9 m
  // Gamer Laptop: 34 kez -> 2 * 9 * 34 = 612 m kazanç
  // Kavisli Monitör: 10 kez -> 2 * 9 * 10 = 180 m ek yürüyüş
  // Net tasarruf = 612 - 180 = 432 m
  const racks = [
    rack(1, 'IST-K1-B1', 2, 1, 'FAST_MOVING'),
    rack(2, 'IST-K3-B2', 8, 4, 'DRY_STORAGE')
  ];
  const products = [
    product(1, 'Gamer Laptop', 'LAP-99', 2, false),
    product(2, 'Kavisli Monitör 34"', 'MON-34', 1, false)
  ];
  const moves = suggestMoves({
    products,
    racks,
    picksByProduct: new Map([
      [1, 34],
      [2, 10]
    ])
  });

  assert.equal(moves.length, 1);
  assert.deepEqual(moves[0], {
    productId: 1,
    name: 'Gamer Laptop',
    sku: 'LAP-99',
    picks: 34,
    fromRackId: 2,
    fromCode: 'IST-K3-B2',
    toRackId: 1,
    toCode: 'IST-K1-B1',
    swapWith: [{ productId: 2, name: 'Kavisli Monitör 34"' }],
    savedMeters: 432
  });
});

test('Hedef raftaki ürün daha çok veya eşit kez toplandıysa takas önerilmez', () => {
  const racks = [
    rack(1, 'R-NEAR', 1, 1),
    rack(2, 'R-MID', 3, 1),
    rack(3, 'R-FAR', 8, 2)
  ];
  const products = [
    product(1, 'Çok Satan', 'A-1', 1),
    product(2, 'Eşit Satan', 'B-1', 2),
    product(3, 'Aday Ürün', 'C-1', 3)
  ];
  const moves = suggestMoves({
    products,
    racks,
    picksByProduct: new Map([
      [1, 30],
      [2, 20],
      [3, 20]
    ])
  });

  assert.deepEqual(moves, []);
});

test('Her raf ve her ürün en çok bir öneride kullanılır, sonuçlar tasarrufa göre azalan sıralanır', () => {
  const racks = [
    rack(1, 'R-1', 1, 0),
    rack(2, 'R-2', 2, 0),
    rack(3, 'R-3', 5, 0),
    rack(4, 'R-4', 15, 0)
  ];
  const products = [
    product(1, 'Yüksek Toplama', 'P-1', 3),
    product(2, 'Uzak Ürün', 'P-2', 4)
  ];
  // P-1 (30 kez): R-3 (5m) -> R-1 (1m) = 2 * 4 * 30 = 240 m
  // P-2 (20 kez): R-1 kullanıldığı için R-2'ye (2m) geçer: 2 * (15 - 2) * 20 = 520 m
  const moves = suggestMoves({
    products,
    racks,
    picksByProduct: new Map([
      [1, 30],
      [2, 20]
    ])
  });

  assert.equal(moves.length, 2);
  assert.equal(moves[0].productId, 2);
  assert.equal(moves[0].toRackId, 2);
  assert.equal(moves[0].savedMeters, 520);
  assert.equal(moves[1].productId, 1);
  assert.equal(moves[1].toRackId, 1);
  assert.equal(moves[1].savedMeters, 240);

  const usedRackIds = moves.flatMap(m => [m.fromRackId, m.toRackId]);
  assert.equal(new Set(usedRackIds).size, usedRackIds.length);
});

test('Ürün zaten en yakın uygun raftaysa öneri üretilmez', () => {
  const racks = [
    rack(1, 'R-1', 1, 1),
    rack(2, 'R-2', 6, 4)
  ];
  const products = [product(1, 'Hızlı Ürün', 'FAST-1', 1)];
  const moves = suggestMoves({
    products,
    racks,
    picksByProduct: new Map([[1, 50]])
  });

  assert.deepEqual(moves, []);
});

test('Rafı olmayan ürünler hem ısı hesabında hem önerilerde yok sayılır', () => {
  const racks = [
    rack(1, 'R-1', 1, 1),
    rack(2, 'R-2', 8, 2)
  ];
  const products = [
    product(1, 'Rafsız Ürün', 'NO-RACK', null),
    product(2, 'Raflı Ürün', 'WITH-RACK', 2)
  ];
  const orders = [
    order(1, [{ productId: 1, quantity: 10 }]),
    order(2, [{ productId: 2, quantity: 3 }])
  ];

  const heat = computeRackHeat({ orders, products, racks });
  assert.equal(heat.orderCount, 2);
  assert.deepEqual(heat.racks, [
    { rackId: 1, code: 'R-1', picks: 0, units: 0 },
    { rackId: 2, code: 'R-2', picks: 1, units: 3 }
  ]);

  const moves = suggestMoves({ products, racks, picksByProduct: heat.picksByProduct });
  assert.equal(moves.length, 1);
  assert.equal(moves[0].productId, 2);
});
