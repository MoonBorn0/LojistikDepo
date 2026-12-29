const test = require('node:test');
const assert = require('node:assert/strict');
const { makeTrackToken, readTrackToken } = require('../trackToken');
const { toPublicTracking } = require('../server/publicTrack');

test('track token signs and round trips order numbers', () => {
  const token = makeTrackToken('ORD-İST-42', 'test-secret');
  assert.equal(readTrackToken(token, 'test-secret'), 'ORD-İST-42');
  assert.equal(readTrackToken(token, 'wrong-secret'), null);
  assert.equal(readTrackToken(`${token}x`, 'test-secret'), null);
});

test('malformed and oversized tokens return null without throwing', () => {
  for (const token of [null, undefined, '', '.', 'x.y', 'a'.repeat(201)]) {
    assert.doesNotThrow(() => assert.equal(readTrackToken(token, 'secret'), null));
  }
});

test('public tracking is a strict whitelist and thins only an on-road route', () => {
  const route = Array.from({ length: 450 }, (_, index) => [index, index + 0.5]);
  const result = toPublicTracking({
    orderNumber: 'ORD-4', status: 'DAGITIMDA', promisedLabel: 'Bugün', etaSim: '14:20',
    deliveredSim: null, window: { start: '09:00', end: '12:00', private: true },
    progressPct: 45, timeline: [{ key: 'received', label: 'Sipariş alındı', time: '09:00', done: true, id: 91 }],
    origin: { warehouseName: 'Merkez', latitude: '40.1', longitude: '29.2', id: 11 },
    customer: { name: 'Müşteri', latitude: 40.2, longitude: 29.3, phone: 'secret' },
    vehicle: { type: 'TRUCK', plate: '34 XX 2', latitude: 40, longitude: 29 },
    truckRoute: { stopIndex: '2', totalStops: 5, stopsAhead: 1, plate: 'private' }, route,
    signatureData: 'secret', proof: { signatureData: 'secret' }, price: 123
  });
  assert.equal(result.route.length, 200);
  assert.deepEqual(result.route[0], [0, 0.5]);
  assert.deepEqual(result.route.at(-1), [449, 449.5]);
  assert.deepEqual(result.originPos, { lat: 40.1, lng: 29.2 });
  assert.equal(result.vehicle.plate, undefined);
  assert.equal(result.destination.phone, undefined);
  assert.equal(result.window.private, undefined);
  assert.equal(result.timeline[0].id, undefined);
  assert.equal(result.signatureData, undefined);
  assert.equal(result.price, undefined);
  assert.deepEqual(result.truckRoute, { stopIndex: 2, totalStops: 5, stopsAhead: 1 });

  const finished = toPublicTracking({ status: 'TESLIM_EDILDI', route, vehicle: { plate: 'private' } });
  assert.deepEqual(finished.route, []);
  assert.equal(finished.vehicle, null);
});
