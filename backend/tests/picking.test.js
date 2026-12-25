const test = require('node:test');
const assert = require('node:assert/strict');
const { chooseRack, buildPickItems } = require('../server/picking');

test('chooseRack: soğuk ürün soğuk bölge rafını, diğerleri kuru/hızlı bölgeyi seçer', () => {
  const racks = [
    { id: 1, code: 'K1-B1', zoneType: 'FAST_MOVING', productCount: 0 },
    { id: 2, code: 'K2-B1', zoneType: 'DRY_STORAGE', productCount: 1 },
    { id: 3, code: 'K4-B1', zoneType: 'COLD_STORAGE', productCount: 5 },
    { id: 4, code: 'K4-B2', zoneType: 'COLD_STORAGE', productCount: 2 }
  ];
  assert.equal(chooseRack({ requiresCold: true }, racks).id, 4);
  assert.equal(chooseRack({ requiresCold: false }, racks).id, 1);
});

test('chooseRack: en az ürünlü rafı seçer, eşitlikte kod sırasına göre karar verir', () => {
  const racks = [
    { id: 10, code: 'IST-K2-B2', zoneType: 'DRY_STORAGE', productCount: 2 },
    { id: 11, code: 'IST-K1-B3', zoneType: 'FAST_MOVING', productCount: 1 },
    { id: 12, code: 'IST-K1-B1', zoneType: 'DRY_STORAGE', productCount: 1 }
  ];
  assert.equal(chooseRack({ requiresCold: false }, racks).id, 12);
});

test('chooseRack: uygun bölge yoksa herhangi bir rafa düşer, boş listede null döner', () => {
  const dryOnly = [
    { id: 20, code: 'R-02', zoneType: 'DRY_STORAGE', productCount: 1 },
    { id: 21, code: 'R-01', zoneType: 'DRY_STORAGE', productCount: 1 }
  ];
  assert.equal(chooseRack({ requiresCold: true }, dryOnly).id, 21);

  const coldOnly = [
    { id: 30, code: 'C-02', zoneType: 'COLD_STORAGE', productCount: 3 },
    { id: 31, code: 'C-01', zoneType: 'COLD_STORAGE', productCount: 1 }
  ];
  assert.equal(chooseRack({ requiresCold: false }, coldOnly).id, 31);

  assert.equal(chooseRack({ requiresCold: false }, []), null);
});

test('buildPickItems: aynı ürünü siparişler boyunca birleştirir ve ilk görülen sırayı korur', () => {
  const productsById = new Map([
    [1, { id: 1, sku: 'AUT-005', name: 'Otomotiv Sensör Modülü', rack: { code: 'IST-K1-B1', posX: 4, posY: 3 } }],
    [2, { id: 2, sku: 'LPT-001', name: 'Gamer Laptop', rack: { code: 'IST-K2-B1', posX: 8, posY: 3 } }]
  ]);
  const orders = [
    {
      id: 10,
      orderNumber: 'ORD-10',
      itemsJson: JSON.stringify([
        { productId: 2, sku: 'LPT-001', name: 'Gamer Laptop', quantity: 2 },
        { productId: 1, sku: 'AUT-005', name: 'Otomotiv Sensör Modülü', quantity: 3 }
      ])
    },
    {
      id: 11,
      orderNumber: 'ORD-11',
      itemsJson: JSON.stringify([
        { productId: 1, sku: 'AUT-005', name: 'Otomotiv Sensör Modülü', quantity: 4 }
      ])
    }
  ];

  const { items, missing } = buildPickItems(orders, productsById);
  assert.deepEqual(missing, []);
  assert.deepEqual(items, [
    {
      productId: 2,
      sku: 'LPT-001',
      name: 'Gamer Laptop',
      rackCode: 'IST-K2-B1',
      posX: 8,
      posY: 3,
      qty: 2,
      orderNumbers: ['ORD-10']
    },
    {
      productId: 1,
      sku: 'AUT-005',
      name: 'Otomotiv Sensör Modülü',
      rackCode: 'IST-K1-B1',
      posX: 4,
      posY: 3,
      qty: 7,
      orderNumbers: ['ORD-10', 'ORD-11']
    }
  ]);
});

test('buildPickItems: quantity, qty, metin sayı ve null değerlerini doğru işler', () => {
  const productsById = new Map([
    [1, { id: 1, sku: 'S-1', name: 'Ürün 1', rack: { code: 'R-01', posX: 4, posY: 3 } }],
    [2, { id: 2, sku: 'S-2', name: 'Ürün 2', rack: { code: 'R-02', posX: 8, posY: 3 } }],
    [3, { id: 3, sku: 'S-3', name: 'Ürün 3', rack: { code: 'R-03', posX: 12, posY: 3 } }],
    [4, { id: 4, sku: 'S-4', name: 'Ürün 4', rack: { code: 'R-04', posX: 16, posY: 3 } }]
  ]);
  const orders = [
    {
      id: 1,
      orderNumber: 'ORD-1',
      itemsJson: JSON.stringify([
        { productId: 1, qty: 2 },
        { productId: 2, quantity: '3' },
        { productId: 3, quantity: null, qty: 5 },
        { productId: 4, quantity: null }
      ])
    }
  ];

  const { items } = buildPickItems(orders, productsById);
  assert.deepEqual(
    items.map(it => ({ productId: it.productId, qty: it.qty })),
    [
      { productId: 1, qty: 2 },
      { productId: 2, qty: 3 },
      { productId: 3, qty: 5 },
      { productId: 4, qty: 1 }
    ]
  );
});

test('buildPickItems: eksik ürün, rafsız ürün, 0 koordinatı ve bozuk JSON durumlarını yönetir', () => {
  const productsById = new Map([
    [1, { id: 1, sku: 'ZERO-1', name: 'Köşe Ürün', rack: { code: 'R-00', posX: 0, posY: 0 } }],
    [2, { id: 2, sku: 'NORACK-2', name: 'Rafsız Ürün', rack: null }],
    [3, { id: 3, sku: 'NULLCOORD-3', name: 'Koordinatsız Ürün', rack: { code: 'R-99', posX: null, posY: 3 } }]
  ]);
  const orders = [
    { id: 1, orderNumber: 'ORD-BROKEN', itemsJson: '{bozuk json' },
    {
      id: 2,
      orderNumber: 'ORD-OK',
      itemsJson: JSON.stringify([
        { productId: 1, sku: 'ZERO-1', name: 'Köşe Ürün', quantity: 2 },
        { productId: 2, sku: 'NORACK-2', name: 'Rafsız Ürün', quantity: 3 },
        { productId: 3, sku: 'NULLCOORD-3', name: 'Koordinatsız Ürün', quantity: 1 },
        { productId: 999, sku: 'MISS-9', name: 'Bilinmeyen Ürün', quantity: 4 }
      ])
    }
  ];

  const { items, missing } = buildPickItems(orders, productsById);
  assert.deepEqual(items, [
    {
      productId: 1,
      sku: 'ZERO-1',
      name: 'Köşe Ürün',
      rackCode: 'R-00',
      posX: 0,
      posY: 0,
      qty: 2,
      orderNumbers: ['ORD-OK']
    }
  ]);
  assert.deepEqual(missing, [
    { name: 'Rafsız Ürün', sku: 'NORACK-2', qty: 3, reason: 'Rafı tanımlı değil' },
    { name: 'Koordinatsız Ürün', sku: 'NULLCOORD-3', qty: 1, reason: 'Rafı tanımlı değil' },
    { name: 'Bilinmeyen Ürün', sku: 'MISS-9', qty: 4, reason: 'Rafı tanımlı değil' }
  ]);
});
