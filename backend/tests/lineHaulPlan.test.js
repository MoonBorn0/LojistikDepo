const test = require('node:test');
const assert = require('node:assert/strict');
const {
  mainDepotForHub,
  computeCityDemand,
  initialDepotMinQuantity,
  planStockFill,
  formatStockFillAudit,
  latestDepartureOfOrder,
  shouldDepartLineHaul,
  sortLineHaulGroups,
  pickLineHaulTruck,
  trucksInReach,
  farReturnTarget,
  routeDetourRatio,
  mergeOnTheWay
} = require('../lineHaulPlan');

const tr = (date, time) => new Date(`${date}T${time}:00+03:00`);

// Gerçek koordinatlar
const ISTANBUL_SOURCE = { id: 1, name: 'İstanbul Ana Depo', latitude: 41.0082, longitude: 28.9784 };
const ESKISEHIR_HUB = { id: 201, name: 'Eskişehir Dağıtım Merkezi', latitude: 39.7500, longitude: 30.4900, isHub: true };
const ANKARA_HUB = { id: 202, name: 'Ankara Dağıtım Merkezi', latitude: 39.9650, longitude: 32.8050, isHub: true };
const IZMIR_HUB = { id: 203, name: 'İzmir Dağıtım Merkezi', latitude: 38.4620, longitude: 27.2150, isHub: true };
const ISTANBUL_HUB = { id: 200, name: 'İstanbul Dağıtım Merkezi', latitude: 41.0600, longitude: 28.9870, isHub: true };
const BAKU_DEPOT = { id: 8, name: 'Bakü Hazar Depo', latitude: 40.4093, longitude: 49.8671, isHub: false, isOpen: true };
const ANKARA_DEPOT = { id: 4, name: 'Ankara Lojistik Üssü', latitude: 39.9334, longitude: 32.8597, isHub: false, isOpen: true };
const IZMIR_DEPOT = { id: 5, name: 'İzmir Ege Depo', latitude: 38.4237, longitude: 27.1428, isHub: false, isOpen: true };
const ANTALYA_DEPOT = { id: 7, name: 'Antalya Akdeniz Depo', latitude: 36.8969, longitude: 30.7133, isHub: false, isOpen: true };

test('Kamyon erişimi ve uzaktaki kamyon için güvenli dönüş deposu', () => {
  const source = { latitude: 39.9334, longitude: 32.8597 };
  const reachable = { id: 1, latitude: 40.5, longitude: 33.0 };
  const unreachable = { id: 2, latitude: 40.4093, longitude: 49.8671 };
  const unknown = { id: 3, latitude: null, longitude: 30 };
  assert.deepEqual(trucksInReach([reachable, unreachable, unknown], source).map(vehicle => vehicle.id), [1, 3]);
  assert.deepEqual(trucksInReach([unreachable], { latitude: null, longitude: 0 }).map(vehicle => vehicle.id), [2]);

  const depots = [ISTANBUL_SOURCE, ANKARA_DEPOT, IZMIR_DEPOT, ANTALYA_DEPOT, BAKU_DEPOT];
  const turkishTruckInBaku = { latitude: BAKU_DEPOT.latitude, longitude: BAKU_DEPOT.longitude, homeWarehouseId: null };
  const bakuTruckInBaku = { latitude: BAKU_DEPOT.latitude, longitude: BAKU_DEPOT.longitude, homeWarehouseId: BAKU_DEPOT.id };
  const bakuTruckInIzmir = { latitude: IZMIR_DEPOT.latitude, longitude: IZMIR_DEPOT.longitude, homeWarehouseId: BAKU_DEPOT.id };
  const turkishTruckInAntalya = { latitude: ANTALYA_DEPOT.latitude, longitude: ANTALYA_DEPOT.longitude, homeWarehouseId: null };
  assert.equal(farReturnTarget(turkishTruckInBaku, depots, 1000).id, ANKARA_DEPOT.id);
  assert.equal(farReturnTarget(bakuTruckInBaku, depots, 1000), null);
  assert.equal(farReturnTarget(bakuTruckInIzmir, depots, 1000).id, BAKU_DEPOT.id);
  assert.equal(farReturnTarget(turkishTruckInAntalya, depots, 1000), null);
});

test('Ana depo eşleştirmesi ve şehir bazlı 7 günlük talep hesabı', () => {
  const hubs = [ISTANBUL_HUB, ESKISEHIR_HUB, ANKARA_HUB, IZMIR_HUB];
  const depots = [
    { id: 1, name: 'İstanbul Ana Depo', latitude: 41.0082, longitude: 28.9784, isHub: false, isOpen: true },
    { id: 2, name: 'İzmir Kapalı Depo', latitude: 38.4600, longitude: 27.2100, isHub: false, isOpen: false },
    { id: 3, name: 'İzmir Ege Depo', latitude: 38.4192, longitude: 27.1287, isHub: false, isOpen: true },
    { id: 4, name: 'Ankara Merkez Depo', latitude: 39.9300, longitude: 32.8500, isHub: false, isOpen: true }
  ];

  assert.equal(mainDepotForHub(IZMIR_HUB, depots, hubs).id, 3);
  assert.equal(mainDepotForHub(ANKARA_HUB, depots, hubs).id, 4);
  assert.equal(mainDepotForHub(ESKISEHIR_HUB, depots, hubs), null);

  const now = tr('2026-05-10', '12:00');
  const orders = [
    // 4 gün önce İzmir müşterisi: 20 adet (quantity)
    {
      id: 1,
      status: 'TESLIM_EDILDI',
      simAt: tr('2026-05-06', '12:00'),
      customer: { latitude: 38.42, longitude: 27.14 },
      itemsJson: JSON.stringify([{ sku: 'LAP-1', quantity: 20, warehouseId: 1 }])
    },
    // 1 gün önce İzmir müşterisi: 12 adet (qty yedek alanı)
    {
      id: 2,
      status: 'BEKLIYOR',
      simAt: tr('2026-05-09', '12:00'),
      customer: { latitude: 38.44, longitude: 27.20 },
      itemsJson: JSON.stringify([{ sku: 'LAP-1', qty: 12, warehouseId: 4 }])
    },
    // IPTAL sipariş sayılmaz
    {
      id: 3,
      status: 'IPTAL',
      simAt: tr('2026-05-09', '10:00'),
      customer: { latitude: 38.42, longitude: 27.14 },
      itemsJson: JSON.stringify([{ sku: 'LAP-1', quantity: 50 }])
    },
    // 8 gün önce: pencere dışı
    {
      id: 4,
      status: 'TESLIM_EDILDI',
      simAt: tr('2026-05-02', '11:00'),
      customer: { latitude: 38.42, longitude: 27.14 },
      itemsJson: JSON.stringify([{ sku: 'LAP-1', quantity: 100 }])
    }
  ];

  // En eski geçerli sipariş 4 gün önce -> observedDays = 4, toplam = 32 -> dailyDemand = 8
  const { demand, observedDays } = computeCityDemand({ orders, hubs, now });
  assert.equal(observedDays, 4);
  assert.equal(demand[IZMIR_HUB.id]['LAP-1'], 8);
});

test('planStockFill: elle hesaplanan doldurma miktarı, eksik SKU ve yoldaki stok', () => {
  const hubStops = [{ hubId: 203, depotId: 3, depotName: 'İzmir Ege Depo' }];
  const sourceStock = [
    { id: 11, sku: 'SKU-A', name: 'Gamer Laptop', quantity: 200, minQuantity: 20, weight: 2, requiresCold: false },
    { id: 12, sku: 'SKU-B', name: 'Mekanik Klavye', quantity: 200, minQuantity: 20, weight: 2, requiresCold: false },
    { id: 13, sku: 'SKU-C', name: 'Monitör', quantity: 200, minQuantity: 20, weight: 2, requiresCold: false },
    { id: 14, sku: 'SKU-D', name: 'Fare', quantity: 200, minQuantity: 20, weight: 2, requiresCold: false },
    { id: 15, sku: 'SKU-E', name: 'Kulaklık', quantity: 200, minQuantity: 20, weight: 2, requiresCold: false }
  ];
  const demand = {
    203: {
      // SKU-A: daily=4, target=max(15,28)=28, eşik=ceil(12)=12. stok=5, yolda=0 -> 5<12 -> ihtiyaç=23
      'SKU-A': 4,
      // SKU-B: daily=5, target=35, eşik=15. stok=5, yolda=8 -> 13<15 -> ihtiyaç=35-5-8=22
      'SKU-B': 5,
      // SKU-C: daily=5, target=35, eşik=15. stok=5, yolda=10 -> 15>=15 (satır var) -> atlanır
      'SKU-C': 5,
      // SKU-D: daily=4, target=28, eşik=12. depoda satır YOK (missing), yolda=15 -> missing olduğu için açılır, ihtiyaç=28-0-15=13
      'SKU-D': 4,
      // SKU-E: daily=0 -> talep yok, satır olmasa da atlanır
      'SKU-E': 0
    }
  };
  const stock = {
    3: {
      'SKU-A': 5,
      'SKU-B': 5,
      'SKU-C': 5
      // SKU-D ve SKU-E depoda hiç yok
    }
  };
  const inTransit = {
    3: {
      'SKU-B': 8,
      'SKU-C': 10,
      'SKU-D': 15
    }
  };

  const plan = planStockFill({ hubStops, demand, stock, inTransit, sourceStock, freeKg: 1000, refrigerated: false });
  const bySku = Object.fromEntries(plan.map(item => [item.sku, item.quantity]));

  assert.deepEqual(bySku, {
    'SKU-B': 22,
    'SKU-A': 23,
    'SKU-D': 13
  });
  // En yüksek günlük talep önce sıralanır (SKU-B: 5, sonra SKU-A ve SKU-D: 4)
  assert.equal(plan[0].sku, 'SKU-B');
});

test('planStockFill: soğuk zincir yalnızca frigorifik kamyona yüklenir', () => {
  const hubStops = [{ hubId: 203, depotId: 3, depotName: 'İzmir Ege Depo' }];
  const demand = { 203: { COLD: 5, DRY: 4 } };
  const sourceStock = [
    { id: 1, sku: 'COLD', name: 'Soğuk Aşı', quantity: 200, minQuantity: 10, weight: 2, requiresCold: true },
    { id: 2, sku: 'DRY', name: 'Kuru Ürün', quantity: 200, minQuantity: 10, weight: 2, requiresCold: false }
  ];

  const dryTruck = planStockFill({ hubStops, demand, stock: {}, inTransit: {}, sourceStock, freeKg: 500, refrigerated: false });
  assert.deepEqual(dryTruck.map(i => i.sku), ['DRY']);

  const coldTruck = planStockFill({ hubStops, demand, stock: {}, inTransit: {}, sourceStock, freeKg: 500, refrigerated: true });
  assert.deepEqual(coldTruck.map(i => i.sku), ['COLD', 'DRY']);
});

test('planStockFill: kaynak rezervi (minQuantity ve kaynak şehrin 7 günlük ihtiyacı)', () => {
  const hubStops = [{ hubId: 203, depotId: 3, depotName: 'İzmir Ege Depo' }];
  const demand = {
    // Kaynak şehir (hub 200): SKU-1 günlük 10 -> 7 günlük ihtiyaç 70; SKU-2 günlük 1 -> 7 günlük ihtiyaç 7
    200: { 'SKU-1': 10, 'SKU-2': 1, 'SKU-3': 10 },
    // Hedef şehir (hub 203): her ikisi için hedef 70
    203: { 'SKU-1': 10, 'SKU-2': 10, 'SKU-3': 10 }
  };
  const sourceStock = [
    // 100 - max(20, 70) = 30 adet kullanılabilir
    { id: 1, sku: 'SKU-1', name: 'Ürün 1', quantity: 100, minQuantity: 20, weight: 2, requiresCold: false },
    // 100 - max(80, 7) = 20 adet kullanılabilir
    { id: 2, sku: 'SKU-2', name: 'Ürün 2', quantity: 100, minQuantity: 80, weight: 2, requiresCold: false },
    // 50 - max(20, 70) = 0 (asla negatif olmaz)
    { id: 3, sku: 'SKU-3', name: 'Ürün 3', quantity: 50, minQuantity: 20, weight: 2, requiresCold: false }
  ];

  const plan = planStockFill({
    hubStops,
    demand,
    stock: {},
    inTransit: {},
    sourceStock,
    freeKg: 2000,
    refrigerated: false,
    sourceHubId: 200
  });
  const bySku = Object.fromEntries(plan.map(i => [i.sku, i.quantity]));
  assert.deepEqual(bySku, { 'SKU-1': 30, 'SKU-2': 20 });
});

test('planStockFill: %60 şehir paylaşım kuralı ve 5 adet alt sınırı', () => {
  const twoHubs = [
    { hubId: 201, depotId: 11, depotName: 'Eskişehir Depo' },
    { hubId: 202, depotId: 12, depotName: 'Ankara Depo' }
  ];
  const sourceStock = [
    { id: 1, sku: 'HEAVY', name: 'Ağır Koli', quantity: 500, minQuantity: 10, weight: 10, requiresCold: false },
    { id: 2, sku: 'SMALL', name: 'Küçük Ürün', quantity: 500, minQuantity: 10, weight: 2, requiresCold: false }
  ];

  // Her iki şehir de 1000 kg (100 adet) istiyor, freeKg = 1000 kg -> Eskişehir en çok %60 (600 kg = 60), Ankara kalan %40 (400 kg = 40)
  const fair = planStockFill({
    hubStops: twoHubs,
    demand: { 201: { HEAVY: 15 }, 202: { HEAVY: 15 } },
    stock: {},
    inTransit: {},
    sourceStock,
    freeKg: 1000,
    refrigerated: false
  });
  assert.deepEqual(
    fair.map(i => [i.depotId, i.quantity, i.weightKg]),
    [[11, 60, 600], [12, 40, 400]]
  );

  // Ankara yalnızca 200 kg (20 adet) istiyorsa Eskişehir kalan 200 kg'ı da alır -> 800 kg (80) + 200 kg (20)
  const leftover = planStockFill({
    hubStops: twoHubs,
    demand: { 201: { HEAVY: 15 }, 202: { HEAVY: 2.8 } }, // ceil(2.8*7)=20 adet = 200 kg
    stock: {},
    inTransit: {},
    sourceStock,
    freeKg: 1000,
    refrigerated: false
  });
  assert.deepEqual(
    leftover.map(i => [i.depotId, i.quantity, i.weightKg]),
    [[11, 80, 800], [12, 20, 200]]
  );

  // 5 adedin altındaki miktarlar atlanır: target=15, stock=11 -> need=4 (atlanır); stock=10 -> need=5 (alınır)
  const minCheck = planStockFill({
    hubStops: [{ hubId: 201, depotId: 11, depotName: 'Eskişehir Depo' }],
    demand: { 201: { HEAVY: 1, SMALL: 1 } }, // target=15, eşik=3
    stock: { 11: { HEAVY: 0, SMALL: 0 } },
    inTransit: { 11: { HEAVY: 11, SMALL: 10 } }, // HEAVY need=4 (<5), SMALL need=5 (==5); ama stok+yolda >= 3 olduğundan satırı eksik bırakalım
    sourceStock,
    freeKg: 1000,
    refrigerated: false
  });
  assert.equal(minCheck.length, 0);

  const missingMinCheck = planStockFill({
    hubStops: [{ hubId: 201, depotId: 11, depotName: 'Eskişehir Depo' }],
    demand: { 201: { HEAVY: 1, SMALL: 1 } },
    stock: {}, // iki SKU da eksik
    inTransit: { 11: { HEAVY: 11, SMALL: 10 } }, // HEAVY need=4 (<5 atlanır), SMALL need=5 (alınır)
    sourceStock,
    freeKg: 1000,
    refrigerated: false
  });
  assert.deepEqual(missingMinCheck.map(i => [i.sku, i.quantity]), [['SMALL', 5]]);

  // Ağırlık sınırı yalnızca 4 adede yetiyorsa (40 kg / 10 kg = 4 < 5) atlanır
  const weightBelowFive = planStockFill({
    hubStops: [{ hubId: 201, depotId: 11, depotName: 'Eskişehir Depo' }],
    demand: { 201: { HEAVY: 10 } },
    stock: {},
    inTransit: {},
    sourceStock,
    freeKg: 49,
    refrigerated: false
  });
  assert.equal(weightBelowFive.length, 0);
});

test('shouldDepartLineHaul: her kalkış kuralı tek başına doğrulanır', () => {
  const now = tr('2026-05-10', '12:00');
  // 275 km -> 275/55 = 5 sa, 275/70 = 3.93 <= 9 (dinlenme 0), son mil 2.5 sa -> toplam 7.5 sa
  const mkOrder = (id, { weight = 200, promised = tr('2026-05-10', '23:00'), simAt = tr('2026-05-10', '11:30'), km = 275 } = {}) => ({
    id,
    totalWeight: weight,
    promisedSimAt: promised,
    simAt,
    distanceKm: km
  });

  // Hiçbir kural sağlanmıyor (latestDep = 23:00 - 7.5 sa = 15:30, 3.5 sa var; 2 sipariş; 400/5000 kg; idle === waiting)
  assert.equal(latestDepartureOfOrder(mkOrder(1)).toISOString(), tr('2026-05-10', '15:30').toISOString());
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1), mkOrder(2)],
    now,
    idleTrucks: 2,
    waitingGroups: 2,
    capacityKg: 5000
  }), false);

  // Kural 1a: En erken son çıkış 1 saatten az kaldı (promised 20:00 -> latestDep 12:30 -> 30 dk < 1 sa)
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { promised: tr('2026-05-10', '20:00') })],
    now,
    idleTrucks: 1,
    waitingGroups: 3,
    capacityKg: 5000
  }), true);

  // Kural 1b: Uzun mesafede (>630 km, 770/70 = 11 > 9 -> +11 sa dinlenme): 770/55 + 11 + 2.5 = 14 + 11 + 2.5 = 27.5 sa
  // promised = 11 Mayıs 16:00 -> latestDep = 10 Mayıs 12:30 -> 30 dk < 1 sa -> çıkar
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { km: 770, promised: tr('2026-05-11', '16:00') })],
    now,
    idleTrucks: 1,
    waitingGroups: 3,
    capacityKg: 5000
  }), true);
  // 11 Mayıs 17:30 -> latestDep = 10 Mayıs 14:00 (2 sa var) -> bekle
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { km: 770, promised: tr('2026-05-11', '17:30') })],
    now,
    idleTrucks: 1,
    waitingGroups: 3,
    capacityKg: 5000
  }), false);

  // Kural 1c: Sözsüz sipariş en fazla 2 saat bekler
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { promised: null, simAt: tr('2026-05-10', '10:30') })],
    now,
    idleTrucks: 1,
    waitingGroups: 3,
    capacityKg: 5000
  }), false);
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { promised: null, simAt: tr('2026-05-10', '10:00') })],
    now,
    idleTrucks: 1,
    waitingGroups: 3,
    capacityKg: 5000
  }), true);

  // Kural 2: 8 veya daha fazla sipariş (7 yetmez, 8 çıkar)
  assert.equal(shouldDepartLineHaul({
    orders: Array.from({ length: 7 }, (_, i) => mkOrder(i + 1, { weight: 100 })),
    now,
    idleTrucks: 1,
    waitingGroups: 3,
    capacityKg: 5000
  }), false);
  assert.equal(shouldDepartLineHaul({
    orders: Array.from({ length: 8 }, (_, i) => mkOrder(i + 1, { weight: 100 })),
    now,
    idleTrucks: 1,
    waitingGroups: 3,
    capacityKg: 5000
  }), true);

  // Kural 3: Doluluk >= %60 (2999 kg yetmez, 3000 kg çıkar)
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { weight: 1500 }), mkOrder(2, { weight: 1499 })],
    now,
    idleTrucks: 1,
    waitingGroups: 3,
    capacityKg: 5000
  }), false);
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { weight: 1500 }), mkOrder(2, { weight: 1500 })],
    now,
    idleTrucks: 1,
    waitingGroups: 3,
    capacityKg: 5000
  }), true);

  // Kural 4: idleTrucks > waitingGroups iken 3+ sipariş VEYA en eski >= 2 sa beklemiş
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1), mkOrder(2), mkOrder(3)],
    now,
    idleTrucks: 3,
    waitingGroups: 2,
    capacityKg: 5000
  }), true);
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { simAt: tr('2026-05-10', '10:00') })],
    now,
    idleTrucks: 3,
    waitingGroups: 2,
    capacityKg: 5000
  }), true);
  // Boşta kamyon fazla olsa da 2 sipariş ve < 2 sa bekleme -> çıkmaz
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { simAt: tr('2026-05-10', '10:30') }), mkOrder(2, { simAt: tr('2026-05-10', '11:00') })],
    now,
    idleTrucks: 3,
    waitingGroups: 2,
    capacityKg: 5000
  }), false);
  // idleTrucks === waitingGroups ise 3 sipariş ve 3 saat bekleme (uzak sözle) çıkarmaz
  assert.equal(shouldDepartLineHaul({
    orders: [mkOrder(1, { simAt: tr('2026-05-10', '09:00') }), mkOrder(2), mkOrder(3)],
    now,
    idleTrucks: 2,
    waitingGroups: 2,
    capacityKg: 5000
  }), false);
});

test('sortLineHaulGroups: gecikmiş ve en erken son çıkışlı grup öne gelir', () => {
  // 275 km -> transit 7.5 sa
  const gFuture = ['future', [{ id: 1, distanceKm: 275, promisedSimAt: tr('2026-05-10', '23:00'), simAt: tr('2026-05-10', '08:00') }]]; // latest 15:30
  const gUrgent = ['urgent', [{ id: 2, distanceKm: 275, promisedSimAt: tr('2026-05-10', '20:00'), simAt: tr('2026-05-10', '11:00') }]]; // latest 12:30
  const gOverdue = ['overdue', [{ id: 3, distanceKm: 275, promisedSimAt: tr('2026-05-10', '18:00'), simAt: tr('2026-05-10', '10:00') }]]; // latest 10:30
  const gNoPromiseOld = ['noPromise', [{ id: 4, distanceKm: 275, promisedSimAt: null, simAt: tr('2026-05-10', '09:00') }]]; // 09:00+2 = 11:00

  const sorted = sortLineHaulGroups([gFuture, gUrgent, gOverdue, gNoPromiseOld]);
  assert.deepEqual(sorted.map(([key]) => key), ['overdue', 'noPromise', 'urgent', 'future']);
});

test('pickLineHaulTruck: sefere yeten en az kalan saatli sürücüyü seçer, yeten yoksa en çok kalan saatliyi', () => {
  const source = ISTANBUL_SOURCE;
  const near = { latitude: 41.0100, longitude: 28.9800 };
  const far = { latitude: 40.5000, longitude: 29.5000 };
  const group = [{ id: 1, totalWeight: 500, targetHub: ANKARA_HUB }];

  // 4 saatlik sefer: 5 sa kalan (drivingHours=4) 8 sa kalana (drivingHours=1) tercih edilir; 3 sa kalan (drivingHours=6) yetmez
  const chosenCover = pickLineHaulTruck({
    vehicles: [
      { id: 1, capacity: 5000, drivingHours: 1, ...near }, // 8 sa kalan
      { id: 2, capacity: 5000, drivingHours: 4, ...far },  // 5 sa kalan (en az yeterli)
      { id: 3, capacity: 5000, drivingHours: 6, ...near }  // 3 sa kalan (yetmez)
    ],
    source,
    group,
    tripHours: 4
  });
  assert.equal(chosenCover.id, 2);

  // Kalan saat eşitse kaynağa en yakın seçilir
  const chosenTie = pickLineHaulTruck({
    vehicles: [
      { id: 10, capacity: 5000, drivingHours: 4, ...far },
      { id: 11, capacity: 5000, drivingHours: 4, ...near }
    ],
    source,
    group,
    tripHours: 4
  });
  assert.equal(chosenTie.id, 11);

  // Hiçbiri 7 saati karşılamıyorsa en çok kalan saatli (5 sa > 3 sa) seçilir
  const chosenNoneCover = pickLineHaulTruck({
    vehicles: [
      { id: 20, capacity: 5000, drivingHours: 6, ...near }, // 3 sa kalan
      { id: 21, capacity: 5000, drivingHours: 4, ...far }   // 5 sa kalan
    ],
    source,
    group,
    tripHours: 7
  });
  assert.equal(chosenNoneCover.id, 21);
});

test('mergeOnTheWay: İstanbul -> Eskişehir -> Ankara birleşir, İstanbul -> İzmir + Ankara birleşmez', () => {
  const now = tr('2026-05-10', '12:00');
  const eskOrder = { id: 101, totalWeight: 600, targetHub: ESKISEHIR_HUB, promisedSimAt: tr('2026-05-11', '12:00'), simAt: now };
  const ankOrder = { id: 102, totalWeight: 800, targetHub: ANKARA_HUB, promisedSimAt: tr('2026-05-11', '10:00'), simAt: now };
  const izmOrder = { id: 103, totalWeight: 700, targetHub: IZMIR_HUB, promisedSimAt: tr('2026-05-11', '11:00'), simAt: now };

  // Sapma oranı: İstanbul -> Eskişehir -> Ankara ~ %13.1 <= %15
  const eskAnkDetour = routeDetourRatio(ISTANBUL_SOURCE, [ESKISEHIR_HUB, ANKARA_HUB]);
  assert.ok(eskAnkDetour <= 0.15, `Beklenen <= 0.15, gelen: ${eskAnkDetour}`);

  const mergedYes = mergeOnTheWay({
    source: ISTANBUL_SOURCE,
    departingOrders: [ankOrder],
    waitingOrders: [eskOrder, izmOrder],
    capacityKg: 5000
  });
  assert.deepEqual(mergedYes.orders.map(o => o.id), [102, 101]);
  assert.deepEqual(mergedYes.mergedOrders.map(o => o.id), [101]);

  // İstanbul -> İzmir + Ankara sapması ~ %141.6 > %15 -> birleşmez
  const izmAnkDetour = routeDetourRatio(ISTANBUL_SOURCE, [IZMIR_HUB, ANKARA_HUB]);
  assert.ok(izmAnkDetour > 0.15, `Beklenen > 0.15, gelen: ${izmAnkDetour}`);

  const mergedNo = mergeOnTheWay({
    source: ISTANBUL_SOURCE,
    departingOrders: [izmOrder],
    waitingOrders: [ankOrder],
    capacityKg: 5000
  });
  assert.deepEqual(mergedNo.orders.map(o => o.id), [103]);
  assert.equal(mergedNo.mergedOrders.length, 0);

  // Kapasite yetmezse birleşmez
  const mergedOverweight = mergeOnTheWay({
    source: ISTANBUL_SOURCE,
    departingOrders: [{ ...ankOrder, totalWeight: 4600 }],
    waitingOrders: [eskOrder],
    capacityKg: 5000
  });
  assert.equal(mergedOverweight.mergedOrders.length, 0);

  // En fazla 3 hub kuralı (aynı doğru üzerinde 4. hub eklenmez)
  const midHub1 = { id: 301, name: 'Bilecik Hub', latitude: 40.38, longitude: 29.74 };
  const midHub2 = { id: 302, name: 'Polatlı Hub', latitude: 39.86, longitude: 31.65 };
  const fourHubsAttempt = mergeOnTheWay({
    source: ISTANBUL_SOURCE,
    departingOrders: [ankOrder],
    waitingOrders: [
      eskOrder,
      { id: 104, totalWeight: 300, targetHub: midHub1, simAt: now },
      { id: 105, totalWeight: 300, targetHub: midHub2, simAt: now }
    ],
    capacityKg: 5000,
    maxHubs: 3
  });
  assert.equal(fourHubsAttempt.hubs.length, 3);
  assert.equal(fourHubsAttempt.mergedOrders.length, 2);

  // Soğutmasız kamyona soğuk zincir siparişi eklenmez
  const coldBlocked = mergeOnTheWay({
    source: ISTANBUL_SOURCE,
    departingOrders: [ankOrder],
    waitingOrders: [{ ...eskOrder, requiresCold: true }],
    capacityKg: 5000,
    refrigerated: false
  });
  assert.equal(coldBlocked.mergedOrders.length, 0);
});

test('initialDepotMinQuantity ve stok yerleştirme denetim metni', () => {
  assert.equal(initialDepotMinQuantity(1500, 40), 12);
  assert.equal(initialDepotMinQuantity(1000, 10), 5);
  assert.equal(initialDepotMinQuantity(2000, 25), 8);
  assert.equal(initialDepotMinQuantity(3, 40), 3);
  assert.equal(initialDepotMinQuantity(null, 25), 8);

  const auditText = formatStockFillAudit('34 ABC 123', [
    { depotId: 3, depotName: 'İzmir Ege Depo', quantity: 40, productName: 'Gamer Laptop' },
    { depotId: 3, depotName: 'İzmir Ege Depo', quantity: 25, productName: 'Mekanik Klavye RGB' }
  ]);
  assert.equal(
    auditText,
    '34 ABC 123, İzmir Ege Depo için boş kasaya 40 Gamer Laptop, 25 Mekanik Klavye RGB yükledi.'
  );
});
