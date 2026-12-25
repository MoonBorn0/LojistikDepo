const test = require('node:test');
const assert = require('node:assert/strict');
const { CITY_FLEET, ensureCityFleet } = require('../cityFleet');

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const MAIN_DEPOTS = {
  'İstanbul': { latitude: 41.0082, longitude: 28.9784 },
  'Kocaeli': { latitude: 40.8028, longitude: 29.4307 },
  'Bursa': { latitude: 40.2185, longitude: 28.9856 },
  'Ankara': { latitude: 39.9334, longitude: 32.8597 },
  'İzmir': { latitude: 38.4237, longitude: 27.1428 },
  'Eskişehir': { latitude: 39.7667, longitude: 30.5256 },
  'Antalya': { latitude: 36.8969, longitude: 30.7133 }
};

const SEED_CUSTOMERS = [
  { city: 'İstanbul', name: 'Kadıköy Teknoloji Mağazası', latitude: 40.9632, longitude: 29.0631 },
  { city: 'İstanbul', name: 'Beşiktaş AVM Şubesi', latitude: 41.0428, longitude: 29.0077 },
  { city: 'İstanbul', name: 'Bakırköy Dağıtım Noktası', latitude: 40.9781, longitude: 28.8724 },
  { city: 'Kocaeli', name: 'Gebze Sanayi Müşterisi', latitude: 40.8175, longitude: 29.4312 },
  { city: 'Bursa', name: 'Bursa Nilüfer Dağıtım', latitude: 40.2185, longitude: 28.9856 },
  { city: 'Ankara', name: 'Ankara Kızılay Mağazası', latitude: 39.9208, longitude: 32.8541 },
  { city: 'İzmir', name: 'İzmir Konak Dağıtım', latitude: 38.4192, longitude: 27.1287 },
  { city: 'Eskişehir', name: 'Eskişehir Tepebaşı Şubesi', latitude: 39.7767, longitude: 30.5156 },
  { city: 'Antalya', name: 'Antalya Muratpaşa Şubesi', latitude: 36.8841, longitude: 30.7056 }
];

test('CITY_FLEET 7 şehri, doğru transit/drone sayılarını, benzersiz plakaları ve 15 km içi müşterileri içerir', () => {
  assert.equal(CITY_FLEET.length, 7);

  const plates = new Set();
  const customerNames = new Set();
  let totalNewCustomers = 0;

  for (const entry of CITY_FLEET) {
    const depot = MAIN_DEPOTS[entry.city];
    assert.ok(depot, `Ana depo koordinatı eksik: ${entry.city}`);
    assert.ok(entry.hub.name.startsWith(entry.city));

    if (entry.city === 'İstanbul') {
      assert.equal(entry.vans.length, 3);
      assert.equal(entry.vans.filter(v => v.refrigerated).length, 1);
      assert.equal(entry.depotDrones, 2);
      assert.equal(entry.hubDrones, 2);
      assert.equal(entry.customers.length, 0);
    } else {
      assert.equal(entry.vans.length, 2);
      assert.equal(entry.vans[0].refrigerated, true);
      assert.equal(entry.vans.filter(v => v.refrigerated).length, 1);
      assert.equal(entry.depotDrones, 1);
      assert.equal(entry.hubDrones, 1);
      assert.equal(entry.customers.length, 3);
    }

    for (const van of entry.vans) {
      assert.ok(van.plate.startsWith(`${entry.plateCode} `), `Plaka il kodu hatalı: ${van.plate}`);
      assert.equal(plates.has(van.plate), false, `Tekrarlayan plaka: ${van.plate}`);
      plates.add(van.plate);
      assert.ok(van.driverName && van.driverName.trim().length > 0);
    }

    for (const customer of entry.customers) {
      totalNewCustomers += 1;
      assert.equal(customerNames.has(customer.name), false, `Tekrarlayan müşteri: ${customer.name}`);
      customerNames.add(customer.name);
      assert.ok(customer.demand >= 100 && customer.demand <= 400);
      assert.ok(customer.windowStart >= 540 && customer.windowEnd <= 1080 && customer.windowStart < customer.windowEnd);
      const kmDepot = haversineKm(depot.latitude, depot.longitude, customer.latitude, customer.longitude);
      const kmHub = haversineKm(entry.hub.latitude, entry.hub.longitude, customer.latitude, customer.longitude);
      assert.ok(Math.min(kmDepot, kmHub) <= 15, `${customer.name} depo ve merkeze 15 km'den uzak (${kmDepot.toFixed(1)} / ${kmHub.toFixed(1)} km)`);
    }
  }

  assert.equal(totalNewCustomers, 18);

  for (const c of SEED_CUSTOMERS) {
    const entry = CITY_FLEET.find(e => e.city === c.city);
    const depot = MAIN_DEPOTS[c.city];
    const kmDepot = haversineKm(depot.latitude, depot.longitude, c.latitude, c.longitude);
    const kmHub = haversineKm(entry.hub.latitude, entry.hub.longitude, c.latitude, c.longitude);
    assert.ok(Math.min(kmDepot, kmHub) <= 15, `${c.name} depo ve merkeze 15 km'den uzak`);
  }
});

test('ensureCityFleet merkez yokken filoyu kurar, merkez varken tekrar çalışmaz', async () => {
  let nextWhId = 10;
  let nextVehId = 100;
  const warehouses = Object.entries(MAIN_DEPOTS).map(([city, coords], idx) => ({
    id: idx + 1,
    name: `${city} Depo`,
    latitude: coords.latitude,
    longitude: coords.longitude,
    isOpen: true,
    isHub: false
  }));
  const vehicles = warehouses.map(w => ({
    id: nextVehId++,
    plate: `IHA-${w.id}-01`,
    type: 'DRONE',
    latitude: w.latitude,
    longitude: w.longitude,
    homeWarehouseId: null
  }));
  const customers = [];

  const mockPrisma = {
    warehouse: {
      count: async ({ where }) => warehouses.filter(w => Boolean(w.isHub) === Boolean(where?.isHub)).length,
      findMany: async ({ where }) => warehouses.filter(w => (where?.isOpen == null || w.isOpen === where.isOpen) && (where?.isHub == null || w.isHub === where.isHub)),
      create: async ({ data }) => { const row = { id: nextWhId++, ...data }; warehouses.push(row); return row; }
    },
    vehicle: {
      findMany: async () => vehicles,
      create: async ({ data }) => { const row = { id: nextVehId++, ...data }; vehicles.push(row); return row; },
      update: async ({ where, data }) => { const v = vehicles.find(x => x.id === where.id); Object.assign(v, data); return v; }
    },
    customer: {
      findMany: async () => customers,
      create: async ({ data }) => { const row = { id: customers.length + 1, ...data }; customers.push(row); return row; }
    },
    $transaction: async (fn) => fn(mockPrisma)
  };

  const first = await ensureCityFleet(mockPrisma);
  assert.equal(first.skipped, false);
  assert.equal(first.createdCities, 7);
  assert.equal(warehouses.filter(w => w.isHub).length, 7);
  assert.equal(vehicles.filter(v => v.type === 'VAN').length, 15);
  assert.equal(vehicles.filter(v => v.type === 'DRONE').length, 16);
  assert.equal(new Set(vehicles.map(v => v.plate)).size, vehicles.length);
  assert.equal(customers.length, 18);
  assert.ok(vehicles.filter(v => v.type === 'DRONE').every(d => d.homeWarehouseId != null));

  const second = await ensureCityFleet(mockPrisma);
  assert.equal(second.skipped, true);
  assert.equal(warehouses.filter(w => w.isHub).length, 7);
});
