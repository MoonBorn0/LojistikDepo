const { test } = require('node:test');
const assert = require('node:assert/strict');
const { roleAllows, canSign, proofProblem } = require('../accessRules');

const order = { id: 7, orderNumber: 'ORD-2026-7', status: 'DAGITIMDA', assignedVehicleId: 35, signatureData: null };
const valid = {
  user: { role: 'DRIVER', vehicleId: 35 }, order, delivery: { status: 'Yolda' }, distanceKm: 0.2,
  recipientName: 'Ayşe Demir', signatureData: 'data:image/png;base64,iVBORw0KGgo=', barcodeScanned: ' ord-2026-7 '
};
const status = (change) => proofProblem({ ...valid, ...change })?.status ?? null;

test('sürücü okuyabilir, yalnızca teslim ekranından yazabilir', () => {
  assert.equal(roleAllows('DRIVER', 'GET', '/customer-orders'), true);
  assert.equal(roleAllows('DRIVER', 'POST', '/driver/complete-delivery'), true);
  assert.equal(roleAllows('DRIVER', 'POST', '/customer-orders'), false);
  assert.equal(roleAllows('DRIVER', 'POST', '/drivers/1/reset-hours'), false);
  assert.equal(roleAllows('DRIVER', 'DELETE', '/products/1'), false);
  assert.equal(roleAllows('STAFF', 'POST', '/customer-orders'), true);
});

test('geçerli imza kabul edilir, yönetici de onaylayabilir', () => {
  assert.equal(status({}), null);
  assert.equal(status({ user: { role: 'ADMIN' } }), null);
});

test('başka aracın sürücüsü, araçsız sürücü ve depo personeli onaylayamaz', () => {
  assert.equal(status({ user: { role: 'DRIVER', vehicleId: 36 } }), 403);
  assert.equal(status({ user: { role: 'DRIVER', vehicleId: null }, order: { ...order, assignedVehicleId: null } }), 403);
  assert.equal(status({ user: { role: 'STAFF' } }), 403);
});

test('kamyon varmadan imza alınmaz; varıştan sonra imzasız teslimat imzalanabilir', () => {
  assert.equal(status({ distanceKm: 12 }), 409);
  assert.equal(status({ delivery: { status: 'Sırada' } }), 409);
  assert.equal(status({ delivery: null }), 409);
  assert.equal(canSign({ order: { ...order, status: 'TESLIM_EDILDI' }, delivery: { status: 'Tamamlandı' }, distanceKm: 300 }), true);
});

test('ikinci imza, yanlış barkod, boş ad ve bozuk imza reddedilir', () => {
  assert.equal(status({ order: { ...order, signatureData: 'x' } }), 409);
  assert.equal(status({ barcodeScanned: 'ORD-2026-8' }), 400);
  assert.equal(status({ barcodeScanned: undefined }), 400);
  assert.equal(status({ recipientName: '  ' }), 400);
  assert.equal(status({ signatureData: 'data:image/svg+xml;base64,AAAA' }), 400);
  assert.equal(status({ signatureData: 'data:image/png;base64,' + 'A'.repeat(100000) }), 400);
});
