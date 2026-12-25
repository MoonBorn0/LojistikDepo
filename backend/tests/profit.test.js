const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateProfit } = require('../profitCalc');

const order = (id, items, totalWeight = 1) => ({ id, orderNumber: `ORD-${id}`, itemsJson: JSON.stringify(items), totalWeight });
const truckLeg = (id, orderId, createdAt, extra = {}) => ({ id, orderId, customerId: id, vehicleId: 8, createdAt: new Date(createdAt), distanceKm: 10, fuelCost: 20, departedSimAt: new Date('2026-01-01T00:00:00Z'), arrivedSimAt: new Date('2026-01-01T01:00:00Z'), vehicle: { type: 'TRUCK' }, ...extra });
const defaults = { goodsPct: 60, driverHourly: 250, kmWear: 4, droneFlight: 15 };

test('Üç siparişli kamyon seferi boş dönüşü ağırlıkla paylaştırır ve maliyet toplamı korunur', () => {
  const orders = [order(1, [{ productId: 1, quantity: 1 }], 1), order(2, [{ productId: 1, quantity: 2 }], 2), order(3, [{ productId: 1, quantity: 3 }], 0)];
  const legs = [truckLeg(1, 1, 1000), truckLeg(2, 2, 2000), truckLeg(3, 3, 3000), { ...truckLeg(4, null, 12000), isReturn: true, customerId: null, fuelCost: 30, distanceKm: 15 }];
  const { rows, skipped } = calculateProfit({ orders, legs, products: [{ id: 1, unitPrice: 100 }], assumptions: defaults });
  assert.equal(skipped, 0);
  assert.deepEqual(rows.map(row => Number(row.transport.toFixed(2))), [423.33, 536.67, 310]);
  assert.equal(rows.reduce((sum, row) => sum + row.fuel, 0), 90);
  assert.equal(rows.reduce((sum, row) => sum + row.driver, 0), 1000);
  assert.equal(rows.reduce((sum, row) => sum + row.wear, 0), 180);
  assert.equal(rows.reduce((sum, row) => sum + row.transport, 0), 1270);
});

test('Drone, aktarma ve drone bacağı ayrı gider kurallarıyla hesaplanır', () => {
  const orders = [order(1, [{ productId: 1, quantity: '3' }]), order(2, [{ productId: 1, quantity: 1 }])];
  const legs = [
    { orderId: 1, customerId: 9, vehicleId: 1, distanceKm: 8, fuelCost: 0, vehicle: { type: 'DRONE' } },
    { orderId: 2, customerId: null, vehicleId: 2, distanceKm: 20, fuelCost: 40, departedSimAt: new Date(0), arrivedSimAt: new Date(3600000), vehicle: { type: 'TRUCK' } },
    { orderId: 2, customerId: null, vehicleId: 1, distanceKm: 8, fuelCost: 0, vehicle: { type: 'DRONE' } }
  ];
  const { rows } = calculateProfit({ orders, legs, products: [{ id: 1, unitPrice: 10 }], assumptions: defaults });
  assert.equal(rows[0].revenue, 30);
  assert.equal(rows[0].transport, 15);
  assert.equal(rows[1].transport, 385);
  assert.equal(rows[1].driver, 250);
  assert.equal(rows[1].wear, 80);
  assert.equal(rows[1].fuel, 40);
});

test('Eksik fiyat sayılmaz; sıfır ciro marjı null olur; ürün ve sipariş dışı bacaklar güvenle ele alınır', () => {
  const orders = [order(1, [{ productId: 7, quantity: 1 }]), order(2, [{ productId: 1, quantity: 0, unitPrice: 9 }]), order(3, [{ productId: 1, quantity: 1 }])];
  const legs = [truckLeg(1, 1, 0), truckLeg(2, 2, 0), truckLeg(3, 3, 0)];
  const { rows, skipped } = calculateProfit({ orders, legs, products: [{ id: 1, unitPrice: 0 }], assumptions: defaults });
  assert.equal(skipped, 1);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].revenue, null);
  assert.equal(rows[1].revenue, 0);
  assert.equal(rows[1].profit, -310);
  assert.equal(rows[2].revenue, 0);
});

test('Ürün fiyatı null ise metindeki geçerli fiyat yedeği kullanılır; boş ve bozuk fiyat eksik sayılır', () => {
  const { rows, skipped } = calculateProfit({ orders: [order(1, [{ productId: 1, quantity: '3', unitPrice: '12' }]), order(2, [{ productId: 2, quantity: 1, unitPrice: '' }])], legs: [truckLeg(1, 1, 0), truckLeg(2, 2, 0)], products: [{ id: 1, unitPrice: null }], assumptions: defaults });
  assert.equal(rows[0].revenue, 36);
  assert.equal(skipped, 1);
});

test('Seferi olmayan teslim edilmiş sipariş null taşıma ile atlanır', () => {
  const { rows, skipped } = calculateProfit({ orders: [order(1, [{ productId: 1, quantity: 1 }])], legs: [], products: [{ id: 1, unitPrice: 100 }], assumptions: defaults });
  assert.equal(skipped, 1);
  assert.equal(rows[0].transport, null);
  assert.equal(rows[0].profit, null);
  assert.equal(rows[0].counted, false);
});

test('Transit seferinde yıpranma yarı yarıya hesaplanır; yükleme ve dönüş ağırlıkla paylaştırılır, toplam korunur', () => {
  const orders = [
    order(1, [{ productId: 1, quantity: 2 }], 10),
    order(2, [{ productId: 1, quantity: 3 }], 30)
  ];
  const vanLeg = (id, orderId, customerId, km, fuelCost, startIso, endIso, extra = {}) => ({
    id, orderId, customerId, vehicleId: 20, createdAt: new Date(1000),
    distanceKm: km, fuelCost,
    departedSimAt: new Date(startIso), arrivedSimAt: new Date(endIso),
    vehicle: { type: 'VAN' },
    ...extra
  });
  const legs = [
    vanLeg(1, null, null, 8, 40, '2026-01-01T00:00:00Z', '2026-01-01T00:12:00Z', { isLoading: true }),
    vanLeg(2, 1, 1, 10, 50, '2026-01-01T00:12:00Z', '2026-01-01T00:27:00Z'),
    vanLeg(3, 2, 2, 20, 100, '2026-01-01T00:27:00Z', '2026-01-01T00:57:00Z'),
    vanLeg(4, null, null, 12, 60, '2026-01-01T00:57:00Z', '2026-01-01T01:15:00Z', { isReturn: true, createdAt: new Date(1001) })
  ];
  const { rows, skipped } = calculateProfit({ orders, legs, products: [{ id: 1, unitPrice: 500 }], assumptions: defaults });
  assert.equal(skipped, 0);
  assert.deepEqual(rows.map(row => Number(row.transport.toFixed(2))), [198.75, 463.75]);
  assert.equal(Number(rows.reduce((sum, row) => sum + row.fuel, 0).toFixed(2)), 250);
  assert.equal(Number(rows.reduce((sum, row) => sum + row.driver, 0).toFixed(2)), 312.5);
  assert.equal(Number(rows.reduce((sum, row) => sum + row.wear, 0).toFixed(2)), 100);
  assert.equal(Number(rows.reduce((sum, row) => sum + row.transport, 0).toFixed(2)), 662.5);
});

test('Hat taşıması dağıtım merkezi durağında ağırlıkla paylaştırılır; sıfır mesafeli ikiz maliyet üretmez', () => {
  const orders = [
    order(1, [{ productId: 1, quantity: 10 }], 100),
    order(2, [{ productId: 1, quantity: 10 }], 300)
  ];
  const legs = [
    {
      id: 1, orderId: 1, customerId: null, warehouseId: 99, vehicleId: 5,
      createdAt: new Date(5000), distanceKm: 100, fuelCost: 400,
      departedSimAt: new Date('2026-01-01T00:00:00Z'), arrivedSimAt: new Date('2026-01-01T02:00:00Z'),
      vehicle: { type: 'TRUCK' }
    },
    {
      id: 2, orderId: 2, customerId: null, warehouseId: 99, vehicleId: 5,
      createdAt: new Date(5000), distanceKm: 0, fuelCost: 0,
      departedSimAt: new Date('2026-01-01T02:00:00Z'), arrivedSimAt: new Date('2026-01-01T02:01:00Z'),
      vehicle: { type: 'TRUCK' }
    },
    {
      id: 3, orderId: 1, customerId: 1, warehouseId: 1, vehicleId: 21,
      createdAt: new Date(90000), distanceKm: 10, fuelCost: 50,
      departedSimAt: new Date('2026-01-01T03:00:00Z'), arrivedSimAt: new Date('2026-01-01T03:15:00Z'),
      vehicle: { type: 'VAN' }
    },
    {
      id: 4, orderId: 2, customerId: 2, warehouseId: 1, vehicleId: 21,
      createdAt: new Date(90000), distanceKm: 10, fuelCost: 50,
      departedSimAt: new Date('2026-01-01T03:15:00Z'), arrivedSimAt: new Date('2026-01-01T03:30:00Z'),
      vehicle: { type: 'VAN' }
    }
  ];
  const { rows, skipped } = calculateProfit({ orders, legs, products: [{ id: 1, unitPrice: 100 }], assumptions: defaults });
  assert.equal(skipped, 0);
  assert.deepEqual(rows.map(row => Number(row.transport.toFixed(2))), [457.5, 1107.5]);
  assert.equal(Number(rows.reduce((sum, row) => sum + row.fuel, 0).toFixed(2)), 500);
  assert.equal(Number(rows.reduce((sum, row) => sum + row.driver, 0).toFixed(2)), 625);
  assert.equal(Number(rows.reduce((sum, row) => sum + row.wear, 0).toFixed(2)), 440);
  assert.equal(Number(rows.reduce((sum, row) => sum + row.transport, 0).toFixed(2)), 1565);
});
