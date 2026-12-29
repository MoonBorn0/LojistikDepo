const test = require('node:test');
const assert = require('node:assert/strict');
const {
  nextDeliveryStart,
  nearestHub,
  deliveryHoursBetween,
  isDroneToVanReady,
  isOrderVanEligible,
  sortVanCandidates,
  shouldDispatchVan,
  selectVanAndCandidates,
  findDropIndex,
  droneApproach,
  droneStage,
  canServeNow,
  isNextDay,
  droneOverflow,
  computePromise,
  scaledAutoSaleIntervalMin
} = require('../vanPlan');

const tr = (date, time) => new Date(`${date}T${time}:00+03:00`);

const HUBS = [
  { id: 101, name: 'İstanbul Dağıtım Merkezi', latitude: 41.0600, longitude: 28.9870 },
  { id: 102, name: 'Ankara Dağıtım Merkezi', latitude: 39.9650, longitude: 32.8050 },
  { id: 103, name: 'İzmir Dağıtım Merkezi', latitude: 38.4620, longitude: 27.2150 }
];

test('Şehir eşleştirmesi noktayı en yakın dağıtım merkezine atar, eksik koordinatta null döner', () => {
  assert.equal(nearestHub({ latitude: 40.9632, longitude: 29.0631 }, HUBS).id, 101);
  assert.equal(nearestHub({ latitude: 39.9000, longitude: 32.8600 }, HUBS).id, 102);
  assert.equal(nearestHub({ latitude: 38.4192, longitude: 27.1287 }, HUBS).id, 103);
  assert.equal(nearestHub({ latitude: null, longitude: 29.0 }, HUBS), null);
  assert.equal(nearestHub({ latitude: 41.0, longitude: 29.0 }, []), null);
});

test('Gecikmiş siparişler önce gelir, ardından söz verilen zamana göre artan sıralanır ve null sona kalır', () => {
  const now = tr('2026-05-10', '12:00');
  const sorted = sortVanCandidates([
    { id: 1, promisedSimAt: null, availableAt: tr('2026-05-10', '08:00') },
    { id: 2, promisedSimAt: tr('2026-05-10', '16:00'), availableAt: tr('2026-05-10', '09:00') },
    { id: 3, promisedSimAt: tr('2026-05-10', '11:00'), availableAt: tr('2026-05-10', '10:00') },
    { id: 4, promisedSimAt: tr('2026-05-10', '10:30'), availableAt: tr('2026-05-10', '09:30') },
    { id: 5, promisedSimAt: tr('2026-05-10', '13:00'), availableAt: tr('2026-05-10', '11:00') }
  ], now);

  assert.deepEqual(sorted.map(item => item.id), [4, 3, 5, 2, 1]);
});

test('Transit çıkış kuralları: 3 sipariş, bekleme süresi (0.75 sa) veya 2 saat içinde / gecikmiş söz', () => {
  const now = tr('2026-05-10', '12:00');
  const fresh = (id, minAgo, dueTime) => ({
    id,
    availableAt: new Date(now.getTime() - minAgo * 60000),
    promisedSimAt: dueTime ? tr('2026-05-10', dueTime) : null
  });

  assert.equal(shouldDispatchVan([], now), false);
  assert.equal(shouldDispatchVan([fresh(1, 20, '18:00'), fresh(2, 10, '18:00')], now), false);
  assert.equal(shouldDispatchVan([fresh(1, 10, '18:00'), fresh(2, 10, '18:00'), fresh(3, 5, '18:00')], now), true);
  assert.equal(shouldDispatchVan([fresh(1, 45, '18:00')], now), true);
  assert.equal(shouldDispatchVan([fresh(1, 5, '13:30')], now), true);
  assert.equal(shouldDispatchVan([fresh(1, 5, '11:30')], now), true);
});

test('Soğuk zincir kuralları: frigorifik transit seçilir, yoksa soğuk sipariş bekler diğerleri çıkar', () => {
  const now = tr('2026-05-10', '12:00');
  const coldOrder = { id: 1, customerId: 10, totalWeight: 100, requiresCold: true, promisedSimAt: tr('2026-05-10', '13:00') };
  const dryOrder = { id: 2, customerId: 11, totalWeight: 100, requiresCold: false, promisedSimAt: tr('2026-05-10', '15:00') };
  const coldVan = { id: 1, capacity: 1200, refrigerated: true };
  const dryVan = { id: 2, capacity: 1200, refrigerated: false };

  const withColdVan = selectVanAndCandidates({ candidates: [coldOrder, dryOrder], idleVans: [dryVan, coldVan], now });
  assert.equal(withColdVan.vehicle.id, 1);
  assert.deepEqual(withColdVan.selected.map(o => o.id), [1, 2]);

  const withoutColdVan = selectVanAndCandidates({ candidates: [coldOrder, dryOrder], idleVans: [dryVan], now });
  assert.equal(withoutColdVan.vehicle.id, 2);
  assert.deepEqual(withoutColdVan.selected.map(o => o.id), [2]);

  const onlyColdNoVan = selectVanAndCandidates({ candidates: [coldOrder], idleVans: [dryVan], now });
  assert.equal(onlyColdNoVan, null);

  const onlyDryPrefersDryVan = selectVanAndCandidates({ candidates: [dryOrder], idleVans: [coldVan, dryVan], now });
  assert.equal(onlyDryPrefersDryVan.vehicle.id, 2);
});

test('Kapasite (1200 kg) ve müşteri sayısı (8) sınırları korunur; aynı müşterinin çoklu siparişi tek duraktır', () => {
  const now = tr('2026-05-10', '12:00');
  const van = { id: 1, capacity: 1200, refrigerated: false };

  const manyCustomers = Array.from({ length: 10 }, (_, idx) => ({
    id: idx + 1,
    customerId: idx + 1,
    totalWeight: 50,
    promisedSimAt: new Date(now.getTime() + (idx + 1) * 600000)
  }));
  const custPlan = selectVanAndCandidates({ candidates: manyCustomers, idleVans: [van], now, maxCustomers: 8 });
  assert.equal(custPlan.selected.length, 8);

  const sameCustomer = Array.from({ length: 10 }, (_, idx) => ({
    id: idx + 1,
    customerId: 99,
    totalWeight: 100,
    promisedSimAt: now
  }));
  const samePlan = selectVanAndCandidates({ candidates: sameCustomer, idleVans: [van], now, maxCustomers: 8 });
  assert.equal(samePlan.selected.length, 10);

  const heavy = [
    { id: 1, customerId: 1, totalWeight: 700, promisedSimAt: tr('2026-05-10', '11:00') },
    { id: 2, customerId: 2, totalWeight: 600, promisedSimAt: tr('2026-05-10', '11:30') },
    { id: 3, customerId: 3, totalWeight: 400, promisedSimAt: tr('2026-05-10', '12:00') }
  ];
  const capPlan = selectVanAndCandidates({ candidates: heavy, idleVans: [van], now });
  assert.deepEqual(capPlan.selected.map(o => o.id), [1, 3]);
  assert.equal(capPlan.load, 1100);
});

test('Drone-transit devir süresi gece saatlerini saymaz', () => {
  const arrivedEvening = tr('2026-05-10', '17:45');
  const nextMorningEarly = tr('2026-05-11', '09:10');
  const nextMorningReady = tr('2026-05-11', '09:20');

  assert.ok(Math.abs(deliveryHoursBetween(arrivedEvening, nextMorningEarly) - 25 / 60) < 1e-9);
  assert.equal(isDroneToVanReady({ availableAt: arrivedEvening, now: nextMorningEarly, waitSimH: 0.5 }), false);
  assert.ok(Math.abs(deliveryHoursBetween(arrivedEvening, nextMorningReady) - 35 / 60) < 1e-9);
  assert.equal(isDroneToVanReady({ availableAt: arrivedEvening, now: nextMorningReady, waitSimH: 0.5 }), true);

  assert.equal(deliveryHoursBetween(tr('2026-05-10', '20:00'), tr('2026-05-11', '08:00')), 0);
  assert.equal(isDroneToVanReady({ availableAt: null, now: nextMorningReady, waitSimH: 0.5 }), false);

  const lightOrder = { totalWeight: 2, customer: { latitude: 41.04, longitude: 29.00 } };
  const pickup = { latitude: 41.06, longitude: 28.987 };
  assert.equal(isOrderVanEligible({ order: lightOrder, pickupPoint: pickup, availableAt: arrivedEvening, now: nextMorningEarly }), false);
  assert.equal(isOrderVanEligible({ order: lightOrder, pickupPoint: pickup, availableAt: arrivedEvening, now: nextMorningReady }), true);
});

test('Üç bacaklı drone uçuşunda (merkez -> depo -> müşteri -> merkez) bırakma dizini müşteri noktasıdır', () => {
  const interp = (a, b, steps) => Array.from({ length: steps + 1 }, (_, i) => [
    a.longitude + (b.longitude - a.longitude) * (i / steps),
    a.latitude + (b.latitude - a.latitude) * (i / steps)
  ]);
  const hub = { latitude: 41.0600, longitude: 28.9870 };
  const depot = { latitude: 41.0082, longitude: 28.9784 };
  const customer = { latitude: 40.9632, longitude: 29.0631 };

  const leg1 = interp(hub, depot, 10);
  const leg2 = interp(depot, customer, 10).slice(1);
  const leg3 = interp(customer, hub, 5).slice(1);
  const coords = [...leg1, ...leg2, ...leg3]; // toplam 26 nokta (0..25), müşteri 20. dizinde

  const idx = findDropIndex(coords, customer);
  assert.equal(idx, 20);
  assert.notEqual(idx, Math.floor((coords.length - 1) / 2));
});

test('Şehirler arası söz verilen zaman hazır olma, 11 saat dinlenme ve en az 1 saat kalan pencereye göre hesaplanır', () => {
  // 110 km (dinlenme yok): 08:00 + 2 + 2 + 1 = 13:00 hazır
  const atMorning = tr('2026-05-10', '08:00');
  assert.equal(
    computePromise({ customer: { windowStart: 720, windowEnd: 900 }, channel: 'TRUCK', at: atMorning, isIntercity: true, distanceKm: 110 }).toISOString(),
    tr('2026-05-10', '15:00').toISOString()
  );
  // Pencere bitimine 30 dk kalırsa (< 1 sa) ertesi gün pencere sonuna sarkar
  assert.equal(
    computePromise({ customer: { windowStart: 540, windowEnd: 810 }, channel: 'TRUCK', at: atMorning, isIntercity: true, distanceKm: 110 }).toISOString(),
    tr('2026-05-11', '13:30').toISOString()
  );
  // 700 km (700/70 = 10 > 9 => +11 saat dinlenme): 10:00 + 2 + 12.727 + 11 + 1 = ertesi gün 12:43 hazır
  const atTen = tr('2026-05-10', '10:00');
  assert.equal(
    computePromise({ customer: { windowStart: 540, windowEnd: 1080 }, channel: 'TRUCK', at: atTen, isIntercity: true, distanceKm: 700 }).toISOString(),
    tr('2026-05-11', '18:00').toISOString()
  );
  assert.equal(
    computePromise({ customer: { windowStart: 540, windowEnd: 720 }, channel: 'TRUCK', at: atTen, isIntercity: true, distanceKm: 700 }).toISOString(),
    tr('2026-05-12', '12:00').toISOString()
  );
  // Şehir içi kurallar korunur
  assert.equal(
    computePromise({ customer: { windowStart: 540, windowEnd: 1080 }, channel: 'DRONE', at: tr('2026-05-10', '10:00'), isIntercity: false }).toISOString(),
    tr('2026-05-10', '12:00').toISOString()
  );
  assert.equal(
    computePromise({ customer: { windowStart: 540, windowEnd: 1080 }, channel: 'TRUCK', at: tr('2026-05-10', '13:00'), isIntercity: false }).toISOString(),
    tr('2026-05-11', '18:00').toISOString()
  );
});

test('Uzun şehirler arası sözler her tam dokuz sürüş saati için 11 saat dinlenme ekler', () => {
  const customer = { windowStart: 540, windowEnd: 1080 };
  const at = tr('2026-05-10', '10:00');
  assert.equal(
    computePromise({ customer, channel: 'TRUCK', at, isIntercity: true, distanceKm: 700 }).toISOString(),
    tr('2026-05-11', '18:00').toISOString()
  );
  assert.equal(
    computePromise({ customer, channel: 'TRUCK', at, isIntercity: true, distanceKm: 1800 }).toISOString(),
    tr('2026-05-13', '18:00').toISOString()
  );
});

test('Otomatik sipariş aralığı müşteri sayısıyla ölçeklenir ve 3 dakikanın altına inmez', () => {
  assert.equal(scaledAutoSaleIntervalMin(9, 15), 15);
  assert.equal(scaledAutoSaleIntervalMin(27, 15), 5);
  assert.equal(scaledAutoSaleIntervalMin(100, 15), 3);
  assert.equal(scaledAutoSaleIntervalMin(null, 15), 15);
});

test('Müşteri depoyla aynı noktadaysa paket kalkış noktasında bırakılmış sayılmaz', () => {
  const depo = [29, 40];
  const rota = [depo, [29.05, 40.02], [29.1, 40.05], [29.05, 40.02], depo];
  assert.equal(findDropIndex(rota, { latitude: 40, longitude: 29 }), rota.length - 1);
});

test('Transit yalnızca bugün yakalanabilecek kabul saatine çıkar', () => {
  const sabah = { windowStart: 540, windowEnd: 720 };
  assert.equal(canServeNow(sabah, tr('2026-05-10', '10:00')), true);
  assert.equal(canServeNow(sabah, tr('2026-05-10', '11:40')), false); // 20 dk kaldı
  assert.equal(canServeNow(sabah, tr('2026-05-10', '14:00')), false);
  const ogleden = { windowStart: 900, windowEnd: 1080 };
  assert.equal(canServeNow(ogleden, tr('2026-05-10', '10:00')), false); // 5 saat kapıda beklemesin
  assert.equal(canServeNow(ogleden, tr('2026-05-10', '14:05')), true);
  assert.equal(isNextDay(tr('2026-05-11', '09:00'), tr('2026-05-10', '16:00')), true);
  assert.equal(isNextDay(tr('2026-05-10', '17:30'), tr('2026-05-10', '16:00')), false);
});

test('Drone sözü kapının açıldığı ana verilmez, en az 2 saat tanır', () => {
  const soz = (windowStart, windowEnd, at) => computePromise({ customer: { windowStart, windowEnd }, channel: 'DRONE', at, isIntercity: false }).toISOString();
  assert.equal(soz(720, 900, tr('2026-05-10', '02:00')), tr('2026-05-10', '14:00').toISOString());
  assert.equal(soz(900, 960, tr('2026-05-10', '10:00')), tr('2026-05-10', '16:00').toISOString()); // pencere sonunu aşmaz
  assert.equal(soz(540, 1080, tr('2026-05-10', '02:00')), tr('2026-05-10', '11:00').toISOString());
});

test('Fırtınada bütün hafif paketler, açık havada yalnızca drone sayısını aşanlar transite geçer', () => {
  const now = tr('2026-05-10', '09:00');
  const paket = (id, saat) => ({ id, promisedSimAt: tr('2026-05-10', saat) });
  const bekleyen = [paket(1, '15:00'), paket(2, '11:00'), paket(3, '12:00')];
  assert.deepEqual(droneOverflow(bekleyen, 2, true, now).map(x => x.id), [1]);
  assert.deepEqual(droneOverflow(bekleyen, 5, true, now), []);
  assert.equal(droneOverflow(bekleyen, 5, false, now).length, 3);
});

test('sabaha geç: akşamdan ertesi güne, gece yarısından sonra aynı güne gider', () => {
  assert.deepEqual(nextDeliveryStart(tr('2026-12-18', '21:37')), tr('2026-12-19', '09:00'));
  assert.deepEqual(nextDeliveryStart(tr('2026-12-19', '02:10')), tr('2026-12-19', '09:00'));
  assert.deepEqual(nextDeliveryStart(tr('2026-12-31', '18:00')), tr('2027-01-01', '09:00'));
});

test('drone yaklaşması: müşteriye kadarki rota ve kalan süre', () => {
  // 4 adım, 4 km, 60 km/sa: adım başına 60 sn; müşteri 2. noktada, drone 1. adımda
  const routeJson = JSON.stringify([[29, 41], [29.01, 41], [29.02, 41], [29.01, 41], [29, 41]]);
  const y = droneApproach({ routeJson, distanceKm: 4, totalSteps: 4, currentStep: 1 }, { latitude: 41, longitude: 29.02 }, 60);
  assert.deepEqual(y.yol, [[41, 29], [41, 29.01], [41, 29.02]]);
  assert.equal(Math.round(y.adimSn), 60);
  assert.equal(Math.round(y.kalanSn), 60);
  assert.equal(droneApproach({ routeJson: null, distanceKm: 4, totalSteps: 4 }, { latitude: 41, longitude: 29 }, 60), null);
});

test('drone aşaması: yaklaşma, bırakma, dönüş ve kalan süreler', () => {
  const routeJson = JSON.stringify([[29, 41], [29.01, 41], [29.02, 41], [29.01, 41], [29, 41]]);
  const musteri = { latitude: 41, longitude: 29.02 };
  const kayit = (varisMs) => ({ varisMs, sonuc: { sonuc: 'teslim', birakmaSn: 40, bitisSn: 70 } });
  const asama = (currentStep, record, simMs, arrivedSimAt = null) => {
    const a = droneStage({ routeJson, distanceKm: 4, totalSteps: 4, currentStep, arrivedSimAt }, musteri, record, simMs, 60);
    return [a.asama, a.kalanSn === null ? null : Math.round(a.kalanSn), a.izlenebilir];
  };
  assert.deepEqual(asama(1, kayit(null), 0), ['yaklasiyor', 60, false]);
  assert.deepEqual(asama(2, kayit(1000), 11000), ['teslimatta', 30, true]);
  assert.deepEqual(asama(2, kayit(1000), 51000), ['donuyor', 140, true]);
  assert.deepEqual(asama(3, kayit(1000), 101000, new Date()), ['donuyor', 60, false]);
  assert.deepEqual(asama(2, { varisMs: 1000, sonuc: { sonuc: 'dondu', birakmaSn: null, bitisSn: 90 } }, 11000), ['teslimatta', null, true]);
  assert.deepEqual(asama(1, null, 0), ['yaklasiyor', null, false]);
});
