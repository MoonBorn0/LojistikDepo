const { PrismaClient } = require('@prisma/client');
const fs = require('fs');
const path = require('path');
const { ensureCityFleet } = require('../cityFleet');
const prisma = new PrismaClient();
// Satış fiyatları (₺); kârlılık ve ciro hesapları bunları kullanır
const PRICES = { 'LPT-001': 45000, 'GPU-009': 95000, 'MNT-001': 18000, 'KBD-002': 2500, 'CLD-004': 450, 'AUT-005': 1200, 'PWR-008': 8500 };

// depot: 0 İstanbul, 1 Kocaeli, 2 Bursa, 3 Ankara, 4 İzmir, 5 Eskişehir, 6 Antalya
const EXTRA_TRUCKS = [
  { plate: '34 LJS 214', driverName: 'Hasan Öztürk', depot: 0, capacity: 5000.0, refrigerated: false },
  { plate: '41 GBZ 318', driverName: 'Emre Kaya', depot: 1, capacity: 5000.0, refrigerated: true },
  { plate: '41 GBZ 427', driverName: 'Burak Şahin', depot: 1, capacity: 4500.0, refrigerated: false },
  { plate: '16 NLF 532', driverName: 'Serkan Aydın', depot: 2, capacity: 4500.0, refrigerated: true },
  { plate: '06 ANK 641', driverName: 'Mustafa Çelik', depot: 3, capacity: 5000.0, refrigerated: true },
  { plate: '35 KSK 756', driverName: 'Okan Arslan', depot: 4, capacity: 4500.0, refrigerated: false },
  { plate: '26 ESK 863', driverName: 'Tolga Doğan', depot: 5, capacity: 5000.0, refrigerated: true },
  { plate: '26 ESK 972', driverName: 'Volkan Kılıç', depot: 5, capacity: 4000.0, refrigerated: false },
  { plate: '07 ANT 185', driverName: 'Cem Yıldız', depot: 6, capacity: 4500.0, refrigerated: true },
  { plate: '07 ANT 296', driverName: 'Onur Koç', depot: 6, capacity: 4000.0, refrigerated: false }
];

async function main() {
  console.log('Veritabanı eski kayıtları temizleniyor...');
  await prisma.customerOrder.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.delivery.deleteMany();
  await prisma.product.deleteMany();
  await prisma.rack.deleteMany();
  await prisma.zone.deleteMany();
  await prisma.vehicle.deleteMany();
  await prisma.warehouse.deleteMany();

  console.log('Aktif depolar ve lojistik ağı ekleniyor...');

  // 1. Depolar (WLP için sabit maliyet ve kapasite ile) - Hepsi Gerçek, Faal Depolar
  const warehouse1 = await prisma.warehouse.create({
    data: {
      name: 'İstanbul Merkez Depo',
      latitude: 41.0082,
      longitude: 28.9784,
      fixedCost: 24000.0,
      capacity: 20000.0,
      isOpen: true,
    }
  });

  const warehouse2 = await prisma.warehouse.create({
    data: {
      name: 'Kocaeli Gebze Depo',
      latitude: 40.8028,
      longitude: 29.4307,
      fixedCost: 19000.0,
      capacity: 16000.0,
      isOpen: true,
    }
  });

  const warehouse3 = await prisma.warehouse.create({
    data: {
      name: 'Bursa Nilüfer Lojistik',
      latitude: 40.2185,
      longitude: 28.9856,
      fixedCost: 18000.0,
      capacity: 14000.0,
      isOpen: true,
    }
  });

  const warehouse4 = await prisma.warehouse.create({
    data: {
      name: 'Ankara Lojistik Üssü',
      latitude: 39.9334,
      longitude: 32.8597,
      fixedCost: 21000.0,
      capacity: 18000.0,
      isOpen: true,
    }
  });

  const warehouse5 = await prisma.warehouse.create({
    data: {
      name: 'İzmir Ege Depo',
      latitude: 38.4237,
      longitude: 27.1428,
      fixedCost: 19000.0,
      capacity: 15000.0,
      isOpen: true,
    }
  });

  const warehouse6 = await prisma.warehouse.create({
    data: {
      name: 'Eskişehir Dağıtım Deposu',
      latitude: 39.7667,
      longitude: 30.5256,
      fixedCost: 17000.0,
      capacity: 12000.0,
      isOpen: true,
    }
  });

  const warehouse7 = await prisma.warehouse.create({
    data: {
      name: 'Antalya Akdeniz Depo',
      latitude: 36.8969,
      longitude: 30.7133,
      fixedCost: 18500.0,
      capacity: 12000.0,
      isOpen: true,
    }
  });

  // 2. Her Depo İçin 2D Zonlama (Internal Partitioning) ve Raf Grid Sistemi Oluşturucu
  async function createWarehouseLayout(wh, prefix) {
    const zoneFast = await prisma.zone.create({
      data: {
        warehouseId: wh.id,
        name: 'A Blok - Hızlı Dönen Ürünler (Kapıya Yakın)',
        type: 'FAST_MOVING'
      }
    });

    const zoneDry = await prisma.zone.create({
      data: {
        warehouseId: wh.id,
        name: 'B Blok - Standart Kuru Depolama',
        type: 'DRY_STORAGE'
      }
    });

    const zoneCold = await prisma.zone.create({
      data: {
        warehouseId: wh.id,
        name: 'C Blok - Soğuk Depolama & İklimlendirme',
        type: 'COLD_STORAGE',
        tempTarget: -18.0
      }
    });

    const rackList = [];
    // 4 Koridor x 4 Raf = 16 Raf Hücresi (2D koordinatlı)
    for (let corridor = 1; corridor <= 4; corridor++) {
      for (let rackNum = 1; rackNum <= 4; rackNum++) {
        const zId = corridor === 1 ? zoneFast.id : (corridor === 4 ? zoneCold.id : zoneDry.id);
        rackList.push({
          zoneId: zId,
          code: `${prefix}-K${corridor}-B${rackNum}`,
          posX: corridor * 4.0,  // Koridorlar arası 4 metre
          posY: rackNum * 3.0,   // Raflar arası 3 metre derinlik
          posZ: 1.0
        });
      }
    }

    for (const r of rackList) {
      await prisma.rack.create({ data: r });
    }

    return await prisma.rack.findMany({ where: { zone: { warehouseId: wh.id } } });
  }

  console.log('Depo içi 2D zonlar ve raf planları oluşturuluyor...');
  const racksWh1 = await createWarehouseLayout(warehouse1, 'IST');
  const racksWh2 = await createWarehouseLayout(warehouse2, 'GBZ');
  const racksWh3 = await createWarehouseLayout(warehouse3, 'BRS');
  const racksWh4 = await createWarehouseLayout(warehouse4, 'ANK');
  const racksWh5 = await createWarehouseLayout(warehouse5, 'IZM');
  const racksWh6 = await createWarehouseLayout(warehouse6, 'ESK');
  const racksWh7 = await createWarehouseLayout(warehouse7, 'ANT');

  // 3. Ürünler ve Raflarla Eşleştirme (Tüm depolarda gerçek stok ve atanmış raflar)
  console.log('Ürünler depolara ve raflara yerleştiriliyor...');
  await prisma.product.createMany({
    data: [
      // İstanbul Ürünleri
      {
        name: 'Gamer Laptop',
        sku: 'LPT-001',
        unitPrice: PRICES['LPT-001'],
        category: 'Elektronik',
        quantity: 4500,
        minQuantity: 2000,
        weight: 2.5,
        volume: 0.02,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse1.id,
        rackId: racksWh1[0].id
      },
      {
        name: 'RTX 4090 Ekran Kartı',
        sku: 'GPU-009',
        unitPrice: PRICES['GPU-009'],
        category: 'Elektronik',
        quantity: 3800,
        minQuantity: 1500,
        weight: 1.8,
        volume: 0.015,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse1.id,
        rackId: racksWh1[1].id
      },
      {
        name: 'Kavisli Monitör 34"',
        sku: 'MNT-001',
        unitPrice: PRICES['MNT-001'],
        category: 'Elektronik',
        quantity: 2200,
        minQuantity: 1200,
        weight: 6.5,
        volume: 0.08,
        abcClass: 'B',
        requiresCold: false,
        warehouseId: warehouse1.id,
        rackId: racksWh1[5].id
      },
      {
        name: 'Mekanik Klavye RGB',
        sku: 'KBD-002',
        unitPrice: PRICES['KBD-002'],
        category: 'Elektronik',
        quantity: 5100,
        minQuantity: 2000,
        weight: 1.1,
        volume: 0.008,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse1.id,
        rackId: racksWh1[2].id
      },
      {
        name: 'Termal Macun & Soğutma Kiti',
        sku: 'CLD-004',
        unitPrice: PRICES['CLD-004'],
        category: 'Soğutma',
        quantity: 1800,
        minQuantity: 800,
        weight: 0.3,
        volume: 0.002,
        abcClass: 'C',
        requiresCold: true,
        warehouseId: warehouse1.id,
        rackId: racksWh1[12].id
      },
      // Gebze Ürünleri
      {
        name: 'Gamer Laptop',
        sku: 'LPT-001',
        unitPrice: PRICES['LPT-001'],
        category: 'Elektronik',
        quantity: 3200,
        minQuantity: 1500,
        weight: 2.5,
        volume: 0.02,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse2.id,
        rackId: racksWh2[0].id
      },
      {
        name: 'Endüstriyel Güç Kaynağı',
        sku: 'PWR-008',
        unitPrice: PRICES['PWR-008'],
        category: 'Endüstriyel',
        quantity: 2100,
        minQuantity: 1000,
        weight: 3.2,
        volume: 0.03,
        abcClass: 'B',
        requiresCold: false,
        warehouseId: warehouse2.id,
        rackId: racksWh2[5].id
      },
      // Bursa Ürünleri
      {
        name: 'Otomotiv Sensör Modülü',
        sku: 'AUT-005',
        unitPrice: PRICES['AUT-005'],
        category: 'Otomotiv',
        quantity: 2900,
        minQuantity: 1200,
        weight: 0.8,
        volume: 0.005,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse3.id,
        rackId: racksWh3[0].id
      },
      {
        name: 'Kavisli Monitör 34"',
        sku: 'MNT-001',
        unitPrice: PRICES['MNT-001'],
        category: 'Elektronik',
        quantity: 1600,
        minQuantity: 800,
        weight: 6.5,
        volume: 0.08,
        abcClass: 'B',
        requiresCold: false,
        warehouseId: warehouse3.id,
        rackId: racksWh3[4].id
      },
      // Ankara Ürünleri
      {
        name: 'Gamer Laptop',
        sku: 'LPT-001',
        unitPrice: PRICES['LPT-001'],
        category: 'Elektronik',
        quantity: 2800,
        minQuantity: 2000,
        weight: 2.5,
        volume: 0.02,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse4.id,
        rackId: racksWh4[0].id
      },
      {
        name: 'Mekanik Klavye RGB',
        sku: 'KBD-002',
        unitPrice: PRICES['KBD-002'],
        category: 'Elektronik',
        quantity: 4200,
        minQuantity: 2000,
        weight: 1.1,
        volume: 0.008,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse4.id,
        rackId: racksWh4[2].id
      },
      // İzmir Ürünleri
      {
        name: 'RTX 4090 Ekran Kartı',
        sku: 'GPU-009',
        unitPrice: PRICES['GPU-009'],
        category: 'Elektronik',
        quantity: 2400,
        minQuantity: 1500,
        weight: 1.8,
        volume: 0.015,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse5.id,
        rackId: racksWh5[1].id
      },
      {
        name: 'Kavisli Monitör 34"',
        sku: 'MNT-001',
        unitPrice: PRICES['MNT-001'],
        category: 'Elektronik',
        quantity: 1900,
        minQuantity: 1000,
        weight: 6.5,
        volume: 0.08,
        abcClass: 'B',
        requiresCold: false,
        warehouseId: warehouse5.id,
        rackId: racksWh5[5].id
      },
      // Eskişehir Ürünleri
      {
        name: 'Mekanik Klavye RGB',
        sku: 'KBD-002',
        unitPrice: PRICES['KBD-002'],
        category: 'Elektronik',
        quantity: 2600,
        minQuantity: 1000,
        weight: 1.1,
        volume: 0.008,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse6.id,
        rackId: racksWh6[2].id
      },
      {
        name: 'Termal Macun & Soğutma Kiti',
        sku: 'CLD-004',
        unitPrice: PRICES['CLD-004'],
        category: 'Soğutma',
        quantity: 1400,
        minQuantity: 600,
        weight: 0.3,
        volume: 0.002,
        abcClass: 'C',
        requiresCold: true,
        warehouseId: warehouse6.id,
        rackId: racksWh6[12].id
      },
      // Antalya Ürünleri
      {
        name: 'Gamer Laptop',
        sku: 'LPT-001',
        unitPrice: PRICES['LPT-001'],
        category: 'Elektronik',
        quantity: 1900,
        minQuantity: 800,
        weight: 2.5,
        volume: 0.02,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse7.id,
        rackId: racksWh7[0].id
      },
      {
        name: 'RTX 4090 Ekran Kartı',
        sku: 'GPU-009',
        unitPrice: PRICES['GPU-009'],
        category: 'Elektronik',
        quantity: 1300,
        minQuantity: 700,
        weight: 1.8,
        volume: 0.015,
        abcClass: 'A',
        requiresCold: false,
        warehouseId: warehouse7.id,
        rackId: racksWh7[1].id
      }
    ]
  });

  // 4. Araçlar
  let boluCoords = [];
  let boluIdx = 0;
  try {
    const routeFilePath = path.join(__dirname, '..', 'bolu_route.json');
    if (fs.existsSync(routeFilePath)) {
      const routeData = JSON.parse(fs.readFileSync(routeFilePath, 'utf8'));
      boluCoords = routeData.coordinates || [];
      boluIdx = routeData.boluIndex || Math.floor(boluCoords.length * 0.5);
    }
  } catch (err) {
    console.warn('bolu_route.json yüklenemedi:', err.message);
  }

  const initialLat = boluCoords.length > 0 ? boluCoords[boluIdx][1] : 40.7609;
  const initialLng = boluCoords.length > 0 ? boluCoords[boluIdx][0] : 31.5992;

  await prisma.vehicle.create({
    data: {
      plate: '34 ABC 123',
      refrigerated: true,
      driverName: 'Ahmet Yılmaz',
      latitude: initialLat,
      longitude: initialLng,
      status: 'Transferde',
      capacity: 5000.0,
      deliveries: { 
        create: [{ 
          sourceId: warehouse4.id,
          warehouseId: warehouse2.id, 
          status: 'Yolda',
          routeJson: boluCoords.length > 0 ? JSON.stringify(boluCoords) : null,
          totalSteps: boluCoords.length > 0 ? boluCoords.length - 1 : 0,
          currentStep: boluIdx,
          pointsPerStep: 3,
          isFlight: false
        }] 
      }
    }
  });

  await prisma.vehicle.create({
    data: {
      plate: '06 LOJ 456',
      driverName: 'Mehmet Demir',
      latitude: 39.9334,
      longitude: 32.8597,
      status: 'Boşta',
      capacity: 5000.0
    }
  });

  await prisma.vehicle.create({
    data: {
      plate: '35 EGE 999',
      refrigerated: true,
      driverName: 'Ali Veli',
      latitude: 38.4237,
      longitude: 27.1428,
      status: 'Boşta',
      capacity: 4000.0
    }
  });

  await prisma.vehicle.create({
    data: {
      plate: '16 BRS 789',
      driverName: 'Kemal Can',
      latitude: 40.2185,
      longitude: 28.9856,
      status: 'Boşta',
      capacity: 4500.0
    }
  });

  // Ek kamyon filosu: her depoda 2 kamyon ve en az bir frigorifik araç olacak şekilde
  for (const truck of EXTRA_TRUCKS) {
    const home = [warehouse1, warehouse2, warehouse3, warehouse4, warehouse5, warehouse6, warehouse7][truck.depot];
    await prisma.vehicle.create({ data: { plate: truck.plate, driverName: truck.driverName, refrigerated: truck.refrigerated, capacity: truck.capacity, latitude: home.latitude, longitude: home.longitude, status: 'Boşta' } });
  }

  // 5. Müşteri Noktaları ve Mağazalar (Tüm Bölgeler)
  console.log('Müşteri mağazaları ve şubeler ekleniyor...');
  const customer1 = await prisma.customer.create({
    data: { name: 'Kadıköy Teknoloji Mağazası', address: 'Bağdat Cad. No:42, Kadıköy / İstanbul', latitude: 40.9632, longitude: 29.0631, demand: 420.0, windowStart: 540, windowEnd: 720 }
  });
  const customer2 = await prisma.customer.create({
    data: { name: 'Beşiktaş AVM Şubesi', address: 'Barbaros Bulvarı No:18, Beşiktaş / İstanbul', latitude: 41.0428, longitude: 29.0077, demand: 380.0, windowStart: 720, windowEnd: 900 }
  });
  const customer3 = await prisma.customer.create({
    data: { name: 'Bakırköy Dağıtım Noktası', address: 'İncirli Cad. No:95, Bakırköy / İstanbul', latitude: 40.9781, longitude: 28.8724, demand: 310.0, windowStart: 900, windowEnd: 1080 }
  });
  const customer4 = await prisma.customer.create({
    data: { name: 'Gebze Sanayi Müşterisi', address: 'Organize Sanayi Bölgesi 4. Cadde, Gebze / Kocaeli', latitude: 40.8175, longitude: 29.4312, demand: 620.0, windowStart: 480, windowEnd: 1080 }
  });
  const customer5 = await prisma.customer.create({
    data: { name: 'Bursa Nilüfer Dağıtım', address: 'FSM Bulvarı No:60, Nilüfer / Bursa', latitude: 40.2185, longitude: 28.9856, demand: 450.0, windowStart: 540, windowEnd: 1020 }
  });
  const customer6 = await prisma.customer.create({
    data: { name: 'Ankara Kızılay Mağazası', address: 'Atatürk Bulvarı No:102, Çankaya / Ankara', latitude: 39.9208, longitude: 32.8541, demand: 520.0, windowStart: 540, windowEnd: 1020 }
  });
  const customer7 = await prisma.customer.create({
    data: { name: 'İzmir Konak Dağıtım', address: 'Fevzipaşa Bulvarı No:45, Konak / İzmir', latitude: 38.4192, longitude: 27.1287, demand: 480.0, windowStart: 540, windowEnd: 720 }
  });
  const customer8 = await prisma.customer.create({
    data: { name: 'Eskişehir Tepebaşı Şubesi', address: 'İsmet İnönü Cad. No:33, Tepebaşı / Eskişehir', latitude: 39.7767, longitude: 30.5156, demand: 340.0, windowStart: 720, windowEnd: 900 }
  });
  const customer9 = await prisma.customer.create({
    data: { name: 'Antalya Muratpaşa Şubesi', address: 'Işıklar Cad. No:88, Muratpaşa / Antalya', latitude: 36.8841, longitude: 30.7056, demand: 390.0, windowStart: 900, windowEnd: 1080 }
  });

  // 6. Müşteri Siparişleri (Tüm Mağazalar ve Depolara Yayılmış Toplama Görevleri)
  console.log('Her mağaza için depo içi toplama (TSP) siparişleri oluşturuluyor...');
  
  // Sipariş 1: Kadıköy Teknoloji (İstanbul Depo)
  await prisma.customerOrder.create({
    data: {
      customerId: customer1.id,
      status: 'BEKLIYOR',
      totalWeight: 14.5,
      itemsJson: JSON.stringify([
        { sku: 'LPT-001', name: 'Gamer Laptop', rackCode: racksWh1[0].code, posX: racksWh1[0].posX, posY: racksWh1[0].posY, qty: 2, warehouseId: warehouse1.id, warehouseName: warehouse1.name },
        { sku: 'GPU-009', name: 'RTX 4090 Ekran Kartı', rackCode: racksWh1[1].code, posX: racksWh1[1].posX, posY: racksWh1[1].posY, qty: 1, warehouseId: warehouse1.id, warehouseName: warehouse1.name },
        { sku: 'KBD-002', name: 'Mekanik Klavye RGB', rackCode: racksWh1[2].code, posX: racksWh1[2].posX, posY: racksWh1[2].posY, qty: 4, warehouseId: warehouse1.id, warehouseName: warehouse1.name },
        { sku: 'CLD-004', name: 'Termal Macun & Soğutma Kiti', rackCode: racksWh1[12].code, posX: racksWh1[12].posX, posY: racksWh1[12].posY, qty: 2, warehouseId: warehouse1.id, warehouseName: warehouse1.name }
      ])
    }
  });

  // Sipariş 2: Beşiktaş AVM (İstanbul Depo)
  await prisma.customerOrder.create({
    data: {
      customerId: customer2.id,
      status: 'BEKLIYOR',
      totalWeight: 19.8,
      itemsJson: JSON.stringify([
        { sku: 'MNT-001', name: 'Kavisli Monitör 34"', rackCode: racksWh1[5].code, posX: racksWh1[5].posX, posY: racksWh1[5].posY, qty: 2, warehouseId: warehouse1.id, warehouseName: warehouse1.name },
        { sku: 'LPT-001', name: 'Gamer Laptop', rackCode: racksWh1[0].code, posX: racksWh1[0].posX, posY: racksWh1[0].posY, qty: 2, warehouseId: warehouse1.id, warehouseName: warehouse1.name },
        { sku: 'GPU-009', name: 'RTX 4090 Ekran Kartı', rackCode: racksWh1[1].code, posX: racksWh1[1].posX, posY: racksWh1[1].posY, qty: 1, warehouseId: warehouse1.id, warehouseName: warehouse1.name }
      ])
    }
  });

  // Sipariş 3: Bakırköy Dağıtım (İstanbul Depo)
  await prisma.customerOrder.create({
    data: {
      customerId: customer3.id,
      status: 'BEKLIYOR',
      totalWeight: 8.6,
      itemsJson: JSON.stringify([
        { sku: 'KBD-002', name: 'Mekanik Klavye RGB', rackCode: racksWh1[2].code, posX: racksWh1[2].posX, posY: racksWh1[2].posY, qty: 3, warehouseId: warehouse1.id, warehouseName: warehouse1.name },
        { sku: 'CLD-004', name: 'Termal Macun & Soğutma Kiti', rackCode: racksWh1[12].code, posX: racksWh1[12].posX, posY: racksWh1[12].posY, qty: 3, warehouseId: warehouse1.id, warehouseName: warehouse1.name },
        { sku: 'GPU-009', name: 'RTX 4090 Ekran Kartı', rackCode: racksWh1[1].code, posX: racksWh1[1].posX, posY: racksWh1[1].posY, qty: 1, warehouseId: warehouse1.id, warehouseName: warehouse1.name }
      ])
    }
  });

  // Sipariş 4: Gebze Sanayi Müşterisi (Gebze Depo)
  await prisma.customerOrder.create({
    data: {
      customerId: customer4.id,
      status: 'BEKLIYOR',
      totalWeight: 26.5,
      itemsJson: JSON.stringify([
        { sku: 'PWR-008', name: 'Endüstriyel Güç Kaynağı', rackCode: racksWh2[5].code, posX: racksWh2[5].posX, posY: racksWh2[5].posY, qty: 5, warehouseId: warehouse2.id, warehouseName: warehouse2.name },
        { sku: 'LPT-001', name: 'Gamer Laptop', rackCode: racksWh2[0].code, posX: racksWh2[0].posX, posY: racksWh2[0].posY, qty: 3, warehouseId: warehouse2.id, warehouseName: warehouse2.name },
        { sku: 'PWR-008', name: 'Endüstriyel Güç Kaynağı (Yedek)', rackCode: racksWh2[1].code, posX: racksWh2[1].posX, posY: racksWh2[1].posY, qty: 2, warehouseId: warehouse2.id, warehouseName: warehouse2.name }
      ])
    }
  });

  // Sipariş 5: Bursa Nilüfer Dağıtım (Bursa Depo)
  await prisma.customerOrder.create({
    data: {
      customerId: customer5.id,
      status: 'BEKLIYOR',
      totalWeight: 15.2,
      itemsJson: JSON.stringify([
        { sku: 'AUT-005', name: 'Otomotiv Sensör Modülü', rackCode: racksWh3[0].code, posX: racksWh3[0].posX, posY: racksWh3[0].posY, qty: 8, warehouseId: warehouse3.id, warehouseName: warehouse3.name },
        { sku: 'MNT-001', name: 'Kavisli Monitör 34"', rackCode: racksWh3[4].code, posX: racksWh3[4].posX, posY: racksWh3[4].posY, qty: 1, warehouseId: warehouse3.id, warehouseName: warehouse3.name },
        { sku: 'AUT-005', name: 'Otomotiv Sensör (Kalite Test)', rackCode: racksWh3[2].code, posX: racksWh3[2].posX, posY: racksWh3[2].posY, qty: 4, warehouseId: warehouse3.id, warehouseName: warehouse3.name }
      ])
    }
  });

  // Sipariş 6: Ankara Kızılay Mağazası (Ankara Depo)
  await prisma.customerOrder.create({
    data: {
      customerId: customer6.id,
      status: 'BEKLIYOR',
      totalWeight: 17.5,
      itemsJson: JSON.stringify([
        { sku: 'LPT-001', name: 'Gamer Laptop', rackCode: racksWh4[0].code, posX: racksWh4[0].posX, posY: racksWh4[0].posY, qty: 4, warehouseId: warehouse4.id, warehouseName: warehouse4.name },
        { sku: 'KBD-002', name: 'Mekanik Klavye RGB', rackCode: racksWh4[2].code, posX: racksWh4[2].posX, posY: racksWh4[2].posY, qty: 5, warehouseId: warehouse4.id, warehouseName: warehouse4.name },
        { sku: 'KBD-002', name: 'Mekanik Klavye RGB (Blue Switch)', rackCode: racksWh4[6].code, posX: racksWh4[6].posX, posY: racksWh4[6].posY, qty: 2, warehouseId: warehouse4.id, warehouseName: warehouse4.name }
      ])
    }
  });

  // Sipariş 7: İzmir Konak Dağıtım (İzmir Depo)
  await prisma.customerOrder.create({
    data: {
      customerId: customer7.id,
      status: 'BEKLIYOR',
      totalWeight: 21.0,
      itemsJson: JSON.stringify([
        { sku: 'GPU-009', name: 'RTX 4090 Ekran Kartı', rackCode: racksWh5[1].code, posX: racksWh5[1].posX, posY: racksWh5[1].posY, qty: 3, warehouseId: warehouse5.id, warehouseName: warehouse5.name },
        { sku: 'MNT-001', name: 'Kavisli Monitör 34"', rackCode: racksWh5[5].code, posX: racksWh5[5].posX, posY: racksWh5[5].posY, qty: 2, warehouseId: warehouse5.id, warehouseName: warehouse5.name },
        { sku: 'GPU-009', name: 'RTX 4090 OC Versiyon', rackCode: racksWh5[9].code, posX: racksWh5[9].posX, posY: racksWh5[9].posY, qty: 1, warehouseId: warehouse5.id, warehouseName: warehouse5.name }
      ])
    }
  });

  // Sipariş 8: Eskişehir Tepebaşı Şubesi (Eskişehir Depo)
  await prisma.customerOrder.create({
    data: {
      customerId: customer8.id,
      status: 'BEKLIYOR',
      totalWeight: 10.4,
      itemsJson: JSON.stringify([
        { sku: 'KBD-002', name: 'Mekanik Klavye RGB', rackCode: racksWh6[2].code, posX: racksWh6[2].posX, posY: racksWh6[2].posY, qty: 6, warehouseId: warehouse6.id, warehouseName: warehouse6.name },
        { sku: 'CLD-004', name: 'Termal Macun & Soğutma Kiti', rackCode: racksWh6[12].code, posX: racksWh6[12].posX, posY: racksWh6[12].posY, qty: 5, warehouseId: warehouse6.id, warehouseName: warehouse6.name }
      ])
    }
  });

  // Sipariş 9: Antalya Muratpaşa Şubesi (Antalya Depo)
  await prisma.customerOrder.create({
    data: {
      customerId: customer9.id,
      status: 'BEKLIYOR',
      totalWeight: 13.8,
      itemsJson: JSON.stringify([
        { sku: 'LPT-001', name: 'Gamer Laptop', rackCode: racksWh7[0].code, posX: racksWh7[0].posX, posY: racksWh7[0].posY, qty: 3, warehouseId: warehouse7.id, warehouseName: warehouse7.name },
        { sku: 'GPU-009', name: 'RTX 4090 Ekran Kartı', rackCode: racksWh7[1].code, posX: racksWh7[1].posX, posY: racksWh7[1].posY, qty: 2, warehouseId: warehouse7.id, warehouseName: warehouse7.name },
        { sku: 'LPT-001', name: 'Gamer Laptop (17")', rackCode: racksWh7[4].code, posX: racksWh7[4].posX, posY: racksWh7[4].posY, qty: 1, warehouseId: warehouse7.id, warehouseName: warehouse7.name }
      ])
    }
  });

  await ensureCityFleet(prisma);
  console.log('✅ Tüm örnek veriler başarıyla oluşturuldu! (7 Depo, 7 Dağıtım Merkezi, 2D Raf Planları, 27 Müşteri, Araçlar ve Stoklar)');
}

main()
  .catch((e) => {
    console.error('Seed hatası:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
