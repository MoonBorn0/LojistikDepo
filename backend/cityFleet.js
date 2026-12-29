// Şehir içi dağıtım merkezleri (hub), transit araçlar, ek drone'lar ve müşteri verileri

const CITY_FLEET = [
  {
    city: 'İstanbul',
    plateCode: '34',
    hub: { name: 'İstanbul Dağıtım Merkezi', latitude: 41.0600, longitude: 28.9870 },
    depotDrones: 2,
    hubDrones: 2,
    vans: [
      { plate: '34 TRN 101', driverName: 'Kadir Aksoy', refrigerated: true },
      { plate: '34 TRN 102', driverName: 'Sinan Güler', refrigerated: false },
      { plate: '34 TRN 103', driverName: 'Yusuf Karahan', refrigerated: false }
    ],
    customers: []
  },
  {
    city: 'Kocaeli',
    plateCode: '41',
    hub: { name: 'Kocaeli Dağıtım Merkezi', latitude: 40.7730, longitude: 29.4000 },
    depotDrones: 1,
    hubDrones: 1,
    vans: [
      { plate: '41 TRN 101', driverName: 'Murat Polat', refrigerated: true },
      { plate: '41 TRN 102', driverName: 'Fatih Özkan', refrigerated: false }
    ],
    customers: [
      { name: 'Darıca Sahil Mağazası', address: 'Sahil Cad. No:14, Darıca / Kocaeli', latitude: 40.7600, longitude: 29.3850, demand: 240, windowStart: 540, windowEnd: 720 },
      { name: 'Çayırova Yapı Market', address: 'Fatih Cad. No:28, Çayırova / Kocaeli', latitude: 40.8160, longitude: 29.3720, demand: 320, windowStart: 720, windowEnd: 900 },
      { name: 'Dilovası Sanayi Müşterisi', address: 'OSB 2. Cadde No:9, Dilovası / Kocaeli', latitude: 40.7870, longitude: 29.5440, demand: 380, windowStart: 540, windowEnd: 1080 }
    ]
  },
  {
    city: 'Bursa',
    plateCode: '16',
    hub: { name: 'Bursa Dağıtım Merkezi', latitude: 40.1950, longitude: 29.0600 },
    depotDrones: 1,
    hubDrones: 1,
    vans: [
      { plate: '16 TRN 101', driverName: 'İbrahim Yılmazer', refrigerated: true },
      { plate: '16 TRN 102', driverName: 'Hakan Taş', refrigerated: false }
    ],
    customers: [
      { name: 'Osmangazi Elektronik', address: 'Altıparmak Cad. No:52, Osmangazi / Bursa', latitude: 40.1885, longitude: 29.0610, demand: 260, windowStart: 600, windowEnd: 1020 },
      { name: 'Yıldırım Toptan', address: 'Ankara Yolu Cad. No:110, Yıldırım / Bursa', latitude: 40.19116, longitude: 29.11772, demand: 350, windowStart: 540, windowEnd: 720 },
      { name: 'Görükle Kampüs Mağazası', address: 'Atatürk Cad. No:19, Görükle / Bursa', latitude: 40.22852, longitude: 28.84354, demand: 190, windowStart: 720, windowEnd: 900 }
    ]
  },
  {
    city: 'Ankara',
    plateCode: '06',
    hub: { name: 'Ankara Dağıtım Merkezi', latitude: 39.9650, longitude: 32.8050 },
    depotDrones: 1,
    hubDrones: 1,
    vans: [
      { plate: '06 TRN 101', driverName: 'Ramazan Çetin', refrigerated: true },
      { plate: '06 TRN 102', driverName: 'Uğur Yalçın', refrigerated: false }
    ],
    customers: [
      { name: 'Çankaya Teknoloji Mağazası', address: 'Tunalı Hilmi Cad. No:74, Çankaya / Ankara', latitude: 39.9000, longitude: 32.8600, demand: 310, windowStart: 540, windowEnd: 1080 },
      { name: 'Keçiören Dağıtım Noktası', address: 'Fatih Cad. No:41, Keçiören / Ankara', latitude: 39.9900, longitude: 32.8650, demand: 270, windowStart: 540, windowEnd: 720 },
      { name: 'Batıkent Mağazası', address: 'Başkent Bulvarı No:63, Yenimahalle / Ankara', latitude: 39.9680, longitude: 32.7300, demand: 220, windowStart: 600, windowEnd: 1020 }
    ]
  },
  {
    city: 'İzmir',
    plateCode: '35',
    hub: { name: 'İzmir Dağıtım Merkezi', latitude: 38.4620, longitude: 27.2150 },
    depotDrones: 1,
    hubDrones: 1,
    vans: [
      { plate: '35 TRN 101', driverName: 'Erdem Acar', refrigerated: true },
      { plate: '35 TRN 102', driverName: 'Barış Korkmaz', refrigerated: false }
    ],
    customers: [
      { name: 'Karşıyaka Çarşı Mağazası', address: 'Cemal Gürsel Cad. No:82, Karşıyaka / İzmir', latitude: 38.4560, longitude: 27.1150, demand: 280, windowStart: 720, windowEnd: 900 },
      { name: 'Bornova Kampüs Mağazası', address: 'Kazım Dirik Mah. No:15, Bornova / İzmir', latitude: 38.4580, longitude: 27.2250, demand: 210, windowStart: 540, windowEnd: 720 },
      { name: 'Buca Dağıtım Noktası', address: 'Menderes Cad. No:91, Buca / İzmir', latitude: 38.3880, longitude: 27.1750, demand: 330, windowStart: 540, windowEnd: 1080 }
    ]
  },
  {
    city: 'Eskişehir',
    plateCode: '26',
    hub: { name: 'Eskişehir Dağıtım Merkezi', latitude: 39.7500, longitude: 30.4900 },
    depotDrones: 1,
    hubDrones: 1,
    vans: [
      { plate: '26 TRN 101', driverName: 'Gökhan Şimşek', refrigerated: true },
      { plate: '26 TRN 102', driverName: 'Selçuk Eren', refrigerated: false }
    ],
    customers: [
      { name: 'Odunpazarı Mağazası', address: 'Atatürk Bulvarı No:36, Odunpazarı / Eskişehir', latitude: 39.7640, longitude: 30.5250, demand: 180, windowStart: 600, windowEnd: 1020 },
      { name: 'Büyükdere Mağazası', address: 'Gençlik Bulvarı No:12, Odunpazarı / Eskişehir', latitude: 39.7600, longitude: 30.5000, demand: 150, windowStart: 540, windowEnd: 720 },
      { name: 'Organize Sanayi Müşterisi', address: 'OSB 5. Cadde No:24, Odunpazarı / Eskişehir', latitude: 39.74366, longitude: 30.63129, demand: 390, windowStart: 720, windowEnd: 900 }
    ]
  },
  {
    city: 'Antalya',
    plateCode: '07',
    hub: { name: 'Antalya Dağıtım Merkezi', latitude: 36.9150, longitude: 30.6800 },
    depotDrones: 1,
    hubDrones: 1,
    vans: [
      { plate: '07 TRN 101', driverName: 'Tuncay Avcı', refrigerated: true },
      { plate: '07 TRN 102', driverName: 'Deniz Bulut', refrigerated: false }
    ],
    customers: [
      { name: 'Lara Mağazası', address: 'Lara Cad. No:105, Muratpaşa / Antalya', latitude: 36.8550, longitude: 30.7700, demand: 250, windowStart: 540, windowEnd: 1080 },
      { name: 'Konyaaltı Mağazası', address: 'Atatürk Bulvarı No:48, Konyaaltı / Antalya', latitude: 36.87217, longitude: 30.6411, demand: 200, windowStart: 720, windowEnd: 900 },
      { name: 'Kepez Dağıtım Noktası', address: 'Gazi Bulvarı No:77, Kepez / Antalya', latitude: 36.9300, longitude: 30.6900, demand: 360, windowStart: 600, windowEnd: 1020 }
    ]
  },
  {
    city: 'Sumqayıt',
    plateCode: '50',
    hub: { name: 'Sumqayıt Dağıtım Merkezi', latitude: 40.56358, longitude: 49.71247 },
    depotDrones: 1,
    hubDrones: 1,
    depot: {
      name: 'Bakü Hazar Depo',
      latitude: 40.4093,
      longitude: 49.8671,
      fixedCost: 20000,
      capacity: 14000,
      rackPrefix: 'BAK',
      trucks: [
        { plate: '10-LJ-214', driverName: 'Elvin Məmmədov', refrigerated: true },
        { plate: '10-LJ-326', driverName: 'Rəşad Əliyev', refrigerated: false }
      ],
      products: [
        { name: 'Gamer Laptop', sku: 'LPT-001', quantity: 900, minQuantity: 500, unitPrice: 45000, category: 'Elektronik', weight: 2.5, volume: 0.02, abcClass: 'A', requiresCold: false, rackIndex: 0 },
        { name: 'RTX 4090 Ekran Kartı', sku: 'GPU-009', quantity: 800, minQuantity: 400, unitPrice: 95000, category: 'Elektronik', weight: 1.8, volume: 0.015, abcClass: 'A', requiresCold: false, rackIndex: 1 },
        { name: 'Kavisli Monitör 34"', sku: 'MNT-001', quantity: 700, minQuantity: 350, unitPrice: 18000, category: 'Elektronik', weight: 6.5, volume: 0.08, abcClass: 'B', requiresCold: false, rackIndex: 4 },
        { name: 'Mekanik Klavye RGB', sku: 'KBD-002', quantity: 1200, minQuantity: 600, unitPrice: 2500, category: 'Elektronik', weight: 1.1, volume: 0.008, abcClass: 'A', requiresCold: false, rackIndex: 2 },
        { name: 'Termal Macun & Soğutma Kiti', sku: 'CLD-004', quantity: 700, minQuantity: 350, unitPrice: 450, category: 'Soğutma', weight: 0.3, volume: 0.002, abcClass: 'C', requiresCold: true, rackIndex: 12 },
        { name: 'Otomotiv Sensör Modülü', sku: 'AUT-005', quantity: 800, minQuantity: 400, unitPrice: 1200, category: 'Otomotiv', weight: 0.8, volume: 0.005, abcClass: 'A', requiresCold: false, rackIndex: 3 },
        { name: 'Endüstriyel Güç Kaynağı', sku: 'PWR-008', quantity: 600, minQuantity: 300, unitPrice: 8500, category: 'Endüstriyel', weight: 3.2, volume: 0.03, abcClass: 'B', requiresCold: false, rackIndex: 5 }
      ]
    },
    vans: [
      { plate: '50-TR-101', driverName: 'Kamran Həsənov', refrigerated: true },
      { plate: '50-TR-102', driverName: 'Tural Quliyev', refrigerated: false }
    ],
    customers: [
      { name: 'Sumqayıt Bulvar Mağazası', address: 'Sahil Bulvarı No:12, Sumqayıt / Azerbaycan', latitude: 40.58868, longitude: 49.68731, demand: 240, windowStart: 540, windowEnd: 1080 },
      { name: 'Corat Market', address: 'Corat Kasabası No:7, Sumqayıt / Azerbaycan', latitude: 40.5730, longitude: 49.7093, demand: 180, windowStart: 600, windowEnd: 1020 },
      { name: 'Sumqayıt Sanayi Müşterisi', address: 'Kimya Sanayi Parkı No:3, Sumqayıt / Azerbaycan', latitude: 40.59142, longitude: 49.62476, demand: 360, windowStart: 540, windowEnd: 1080 },
      { name: 'Gençlik Mağazası', address: 'Fətəli Xan Xoyski Cad. No:14, Nərimanov / Bakü', latitude: 40.4003, longitude: 49.8520, demand: 270, windowStart: 720, windowEnd: 900 },
      { name: 'Nizami Caddesi Mağazası', address: 'Nizami Cad. No:85, Səbail / Bakü', latitude: 40.3725, longitude: 49.8430, demand: 210, windowStart: 540, windowEnd: 1080 },
      { name: 'Hatai Dağıtım Noktası', address: 'Xocalı Cad. No:37, Xətai / Bakü', latitude: 40.3830, longitude: 49.8730, demand: 320, windowStart: 600, windowEnd: 1020 }
    ]
  }
];

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function nextDronePlate(warehouseId, usedPlates) {
  let seq = 1;
  while (true) {
    const candidate = `IHA-${warehouseId}-${String(seq).padStart(2, '0')}`;
    if (!usedPlates.has(candidate)) {
      usedPlates.add(candidate);
      return candidate;
    }
    seq += 1;
  }
}

async function ensureCityFleet(prisma) {
  const [allWarehouses, existingVehicles, existingCustomers] = await Promise.all([
    prisma.warehouse.findMany(),
    prisma.vehicle.findMany({ select: { id: true, plate: true, type: true, latitude: true, longitude: true, homeWarehouseId: true } }),
    prisma.customer.findMany({ select: { name: true } })
  ]);
  const hasExistingHubs = allWarehouses.some(warehouse => warehouse.isHub);
  const eligibleEntries = CITY_FLEET.filter(entry => !hasExistingHubs || entry.depot);
  const usedPlates = new Set(existingVehicles.map(vehicle => vehicle.plate));
  const customerNames = new Set(existingCustomers.map(customer => customer.name));
  let createdCities = 0;

  for (const entry of CITY_FLEET) {
    let hub = allWarehouses.find(warehouse => warehouse.name === entry.hub.name && warehouse.isHub);
    let mainDepot = entry.depot
      ? allWarehouses.find(warehouse => warehouse.name === entry.depot.name)
      : allWarehouses.find(warehouse => !warehouse.isHub && warehouse.isOpen !== false && warehouse.name.startsWith(entry.city));
    if (hub) continue;
    if (hasExistingHubs && !entry.depot) continue;
    if (!entry.depot && !mainDepot) continue;

    await prisma.$transaction(async tx => {
      if (entry.depot && !mainDepot) {
        mainDepot = await createMainDepot(tx, entry.depot);
        allWarehouses.push(mainDepot);
      }
      if (!hub) {
        hub = await createHub(tx, entry.hub);
        allWarehouses.push(hub);
      }
      await createCityVehicles(tx, entry, hub, mainDepot, existingVehicles, usedPlates);
      await createCityCustomers(tx, entry.customers, customerNames);
    }, { maxWait: 10000, timeout: 30000 });
    createdCities += 1;
  }

  const everythingExists = eligibleEntries.every(entry => allWarehouses.some(warehouse =>
    warehouse.isHub && warehouse.name === entry.hub.name
  ));
  return { skipped: createdCities === 0 && everythingExists, createdCities };
}

async function createMainDepot(tx, depot) {
  const warehouse = await tx.warehouse.create({ data: {
    name: depot.name,
    latitude: depot.latitude,
    longitude: depot.longitude,
    fixedCost: depot.fixedCost,
    capacity: depot.capacity,
    isOpen: true,
    isHub: false
  } });
  const zones = [];
  for (const zone of [
    { name: 'A Blok - Hızlı Dönen Ürünler (Kapıya Yakın)', type: 'FAST_MOVING' },
    { name: 'B Blok - Standart Kuru Depolama', type: 'DRY_STORAGE' },
    { name: 'C Blok - Soğuk Depolama & İklimlendirme', type: 'COLD_STORAGE', tempTarget: -18.0 }
  ]) {
    zones.push(await tx.zone.create({ data: { warehouseId: warehouse.id, ...zone } }));
  }
  const racks = [];
  for (let corridor = 1; corridor <= 4; corridor++) {
    for (let rackNum = 1; rackNum <= 4; rackNum++) {
      const zone = corridor === 1 ? zones[0] : corridor === 4 ? zones[2] : zones[1];
      racks.push(await tx.rack.create({ data: {
        zoneId: zone.id,
        code: `${depot.rackPrefix}-K${corridor}-B${rackNum}`,
        posX: corridor * 4,
        posY: rackNum * 3,
        posZ: 1
      } }));
    }
  }
  for (const product of depot.products) {
    await tx.product.create({ data: {
      name: product.name,
      sku: product.sku,
      quantity: product.quantity,
      minQuantity: product.minQuantity,
      unitPrice: product.unitPrice,
      category: product.category,
      weight: product.weight,
      volume: product.volume,
      abcClass: product.abcClass,
      requiresCold: product.requiresCold,
      warehouseId: warehouse.id,
      rackId: racks[product.rackIndex].id
    } });
  }
  return warehouse;
}

async function createHub(tx, hubData) {
  return tx.warehouse.create({ data: {
    name: hubData.name,
    latitude: hubData.latitude,
    longitude: hubData.longitude,
    fixedCost: 0,
    capacity: 0,
    isOpen: true,
    isHub: true
  } });
}

async function createCityVehicles(tx, entry, hub, mainDepot, existingVehicles, usedPlates) {
  for (const van of entry.vans) {
    if (usedPlates.has(van.plate)) continue;
    usedPlates.add(van.plate);
    await tx.vehicle.create({ data: {
      plate: van.plate,
      driverName: van.driverName,
      type: 'VAN',
      capacity: 1200,
      emptyWeight: 2200,
      tankCapacityL: 70,
      fuelLiters: 70,
      serviceIntervalKm: 15000,
      refrigerated: Boolean(van.refrigerated),
      status: 'Boşta',
      latitude: hub.latitude,
      longitude: hub.longitude,
      homeWarehouseId: hub.id
    } });
  }
  if (entry.depot) {
    for (const truck of entry.depot.trucks) {
      if (usedPlates.has(truck.plate)) continue;
      usedPlates.add(truck.plate);
      await tx.vehicle.create({ data: {
        plate: truck.plate,
        driverName: truck.driverName,
        type: 'TRUCK',
        capacity: 5000,
        emptyWeight: 8000,
        tankCapacityL: 600,
        fuelLiters: 600,
        serviceIntervalKm: 3000,
        refrigerated: truck.refrigerated,
        status: 'Boşta',
        latitude: mainDepot.latitude,
        longitude: mainDepot.longitude,
        homeWarehouseId: mainDepot.id
      } });
    }
  }
  if (!mainDepot) return;
  const existingDepotDrones = existingVehicles.filter(vehicle => vehicle.type === 'DRONE' && (
    vehicle.homeWarehouseId === mainDepot.id ||
    (vehicle.homeWarehouseId == null && haversineKm(vehicle.latitude, vehicle.longitude, mainDepot.latitude, mainDepot.longitude) <= 1)
  ));
  for (const drone of existingDepotDrones) {
    if (drone.homeWarehouseId == null) {
      await tx.vehicle.update({ where: { id: drone.id }, data: { homeWarehouseId: mainDepot.id } });
      drone.homeWarehouseId = mainDepot.id;
    }
  }
  for (let i = existingDepotDrones.length; i < entry.depotDrones; i++) {
    await createDrone(tx, mainDepot, usedPlates);
  }
  for (let i = 0; i < entry.hubDrones; i++) {
    await createDrone(tx, hub, usedPlates);
  }
}

async function createDrone(tx, warehouse, usedPlates) {
  await tx.vehicle.create({ data: {
    plate: nextDronePlate(warehouse.id, usedPlates),
    driverName: 'Otonom Drone',
    type: 'DRONE',
    capacity: 5.0,
    emptyWeight: 15.0,
    serviceIntervalKm: 300,
    status: 'Boşta',
    latitude: warehouse.latitude,
    longitude: warehouse.longitude,
    homeWarehouseId: warehouse.id
  } });
}

async function createCityCustomers(tx, customers, customerNames) {
  for (const customer of customers) {
    if (customerNames.has(customer.name)) continue;
    customerNames.add(customer.name);
    await tx.customer.create({ data: customer });
  }
}

module.exports = { CITY_FLEET, ensureCityFleet };
