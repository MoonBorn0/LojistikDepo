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
      { name: 'Yıldırım Toptan', address: 'Ankara Yolu Cad. No:110, Yıldırım / Bursa', latitude: 40.1900, longitude: 29.1200, demand: 350, windowStart: 540, windowEnd: 720 },
      { name: 'Görükle Kampüs Mağazası', address: 'Atatürk Cad. No:19, Görükle / Bursa', latitude: 40.2280, longitude: 28.8700, demand: 190, windowStart: 720, windowEnd: 900 }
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
      { name: 'Organize Sanayi Müşterisi', address: 'OSB 5. Cadde No:24, Odunpazarı / Eskişehir', latitude: 39.7600, longitude: 30.6300, demand: 390, windowStart: 720, windowEnd: 900 }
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
      { name: 'Konyaaltı Mağazası', address: 'Atatürk Bulvarı No:48, Konyaaltı / Antalya', latitude: 36.8700, longitude: 30.6400, demand: 200, windowStart: 720, windowEnd: 900 },
      { name: 'Kepez Dağıtım Noktası', address: 'Gazi Bulvarı No:77, Kepez / Antalya', latitude: 36.9300, longitude: 30.6900, demand: 360, windowStart: 600, windowEnd: 1020 }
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
  const existingHubCount = await prisma.warehouse.count({ where: { isHub: true } });
  if (existingHubCount > 0) return { skipped: true, createdCities: 0 };

  const [mainDepots, existingVehicles, existingCustomers] = await Promise.all([
    prisma.warehouse.findMany({ where: { isOpen: true, isHub: false }, orderBy: { id: 'asc' } }),
    prisma.vehicle.findMany({ select: { id: true, plate: true, type: true, latitude: true, longitude: true, homeWarehouseId: true } }),
    prisma.customer.findMany({ select: { name: true } })
  ]);

  const usedPlates = new Set(existingVehicles.map(v => v.plate));
  const existingCustomerNames = new Set(existingCustomers.map(c => c.name));
  const existingDrones = existingVehicles.filter(v => v.type === 'DRONE');
  let createdCities = 0;

  for (const entry of CITY_FLEET) {
    const mainDepot = mainDepots.find(w => w.name.startsWith(entry.city));
    if (!mainDepot) continue;

    const depotDronesExisting = existingDrones.filter(d =>
      d.homeWarehouseId === mainDepot.id ||
      (d.homeWarehouseId == null && haversineKm(d.latitude, d.longitude, mainDepot.latitude, mainDepot.longitude) <= 1)
    );

    await prisma.$transaction(async tx => {
      const hub = await tx.warehouse.create({
        data: {
          name: entry.hub.name,
          latitude: entry.hub.latitude,
          longitude: entry.hub.longitude,
          fixedCost: 0,
          capacity: 0,
          isOpen: true,
          isHub: true
        }
      });

      for (const van of entry.vans) {
        if (usedPlates.has(van.plate)) continue;
        usedPlates.add(van.plate);
        await tx.vehicle.create({
          data: {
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
          }
        });
      }

      for (const drone of depotDronesExisting) {
        if (drone.homeWarehouseId == null) {
          await tx.vehicle.update({ where: { id: drone.id }, data: { homeWarehouseId: mainDepot.id } });
          drone.homeWarehouseId = mainDepot.id;
        }
      }

      const missingDepotDrones = Math.max(0, entry.depotDrones - depotDronesExisting.length);
      for (let i = 0; i < missingDepotDrones; i++) {
        await tx.vehicle.create({
          data: {
            plate: nextDronePlate(mainDepot.id, usedPlates),
            driverName: 'Otonom Drone',
            type: 'DRONE',
            capacity: 5.0,
            emptyWeight: 15.0,
            serviceIntervalKm: 300,
            status: 'Boşta',
            latitude: mainDepot.latitude,
            longitude: mainDepot.longitude,
            homeWarehouseId: mainDepot.id
          }
        });
      }

      for (let i = 0; i < entry.hubDrones; i++) {
        await tx.vehicle.create({
          data: {
            plate: nextDronePlate(hub.id, usedPlates),
            driverName: 'Otonom Drone',
            type: 'DRONE',
            capacity: 5.0,
            emptyWeight: 15.0,
            serviceIntervalKm: 300,
            status: 'Boşta',
            latitude: hub.latitude,
            longitude: hub.longitude,
            homeWarehouseId: hub.id
          }
        });
      }

      for (const customer of entry.customers) {
        if (existingCustomerNames.has(customer.name)) continue;
        existingCustomerNames.add(customer.name);
        await tx.customer.create({
          data: {
            name: customer.name,
            address: customer.address,
            latitude: customer.latitude,
            longitude: customer.longitude,
            demand: customer.demand,
            windowStart: customer.windowStart,
            windowEnd: customer.windowEnd
          }
        });
      }
    });

    createdCities += 1;
  }

  return { skipped: false, createdCities };
}

module.exports = { CITY_FLEET, ensureCityFleet };
