// Comprehensive End-to-End Verification Test Script
// Tests all newly implemented AI algorithms and API endpoints

async function runTests() {
  console.log('========================================================');
  console.log('🚀 MOONBORN LOJİSTİK - UÇTAN UCA YENİ ÖZELLİK TESTLERİ');
  console.log('========================================================\n');

  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`✅ [BAŞARILI] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ [BAŞARISIZ] ${name}`);
      console.error(`   Hata Detayı: ${err.message}\n`);
    }
  }

  // TEST 1: OTIF SLA Performans API
  await test('OTIF SLA Performans Metrikleri (/api/stats/otif)', async () => {
    const res = await fetch('http://localhost:5000/api/stats/otif');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.otifScore || !data.onTimeRate || !data.inFullRate) {
      throw new Error('Eksik OTIF alanları');
    }
    console.log(`   📊 Skor: ${data.otifScore} | Zamanında: ${data.onTimeRate} | Eksiksiz: ${data.inFullRate} | Durum: ${data.slaStatus}`);
  });

  // TEST 2: Sürücü Mobil Aktif Görev Listesi
  await test('Sürücü Mobil Aktif Görev Listesi (/api/driver/active-shipment)', async () => {
    const res = await fetch('http://localhost:5000/api/driver/active-shipment');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.orders || !Array.isArray(data.orders)) {
      throw new Error('Sipariş listesi bulunamadı');
    }
    console.log(`   📦 Aktif Dağıtım Sipariş Sayısı: ${data.orders.length}`);
  });

  // TEST 3: Sürücü Teslimat ve Dijital İmza (Proof-of-Delivery - PoD)
  await test('Sürücü Dijital İmza ve PoD Onayı (/api/driver/complete-delivery)', async () => {
    let targetOrderId = 3;
    try {
      const oRes = await fetch('http://localhost:5000/api/customer-orders');
      const orders = await oRes.json();
      if (orders && orders.length > 0) targetOrderId = orders[0].id;
    } catch {}

    const payload = {
      orderId: targetOrderId,
      recipientName: 'Ahmet Yılmaz (Test Mağaza Müdürü)',
      signatureData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      barcodeScanned: 'BARCODE-TEST-9988'
    };
    const res = await fetch('http://localhost:5000/api/driver/complete-delivery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.success) throw new Error('Teslimat onaylanamadı');
    console.log(`   ✍️ PoD Sonucu: ${data.message}`);
  });

  // TEST 4: 3D Kamyon / Konteyner Yükleme (Bin Packing)
  await test('3D Kamyon Yükleme ve Aks Yükü Optimizasyonu (/api/optimization/bin-packing-3d)', async () => {
    const payload = {
      containerDimensions: { length: 13.6, width: 2.45, height: 2.7, maxWeightKg: 24000 },
      items: [
        { id: 'BOX-A1', name: 'Elektronik Paleti', length: 1.2, width: 0.8, height: 1.5, weightKg: 450, destinationStop: 1 },
        { id: 'BOX-A2', name: 'Gıda Kolileri', length: 1.0, width: 1.0, height: 1.2, weightKg: 320, destinationStop: 1 },
        { id: 'BOX-B1', name: 'Tekstil Balyesi', length: 1.2, width: 1.0, height: 1.6, weightKg: 280, destinationStop: 2 },
        { id: 'BOX-C1', name: 'Otomotiv Yedek Parça', length: 1.5, width: 1.0, height: 1.0, weightKg: 750, destinationStop: 3 }
      ]
    };
    const res = await fetch('http://localhost:5000/api/optimization/bin-packing-3d', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.summary || !data.placedItems) {
      throw new Error('3D yerleşim verisi üretilemedi');
    }
    console.log(`   🚛 Yerleştirilen Kutu: ${data.summary.totalPlacedBoxes}/${data.summary.totalBoxes}`);
    console.log(`   ⚖️ Aks Yükü: Ön Aks %${data.summary.axleLoadDistribution.frontAxlePercent} | Arka Aks %${data.summary.axleLoadDistribution.rearAxlePercent} (${data.summary.axleLoadDistribution.status})`);
    console.log(`   📦 Hacim Doluluğu: %${data.summary.volumeUtilizationPercent}`);
  });

  // TEST 5: VRPTW & Green Logistics CO2 Emisyonu
  await test('VRPTW Zaman Pencereli Rotalama ve Green Logistics CO2 (/api/optimization/vrp)', async () => {
    const res = await fetch('http://localhost:5000/api/optimization/vrp');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.routes || data.routes.length === 0) {
      throw new Error('Rota üretilemedi');
    }
    const r1 = data.routes[0];
    const trees = data.treesOffsetNeeded || data.annualTreesRequired || (data.totalCo2Kg ? Math.round(data.totalCo2Kg / 21) : 0);
    console.log(`   🗺️ Toplam Araç Rotası: ${data.routes.length}`);
    console.log(`   🌱 Toplam Mesafe: ${data.totalDistanceKm} km | CO2 Emisyonu: ${data.totalCo2Kg} kg CO2`);
    console.log(`   🌲 Nötrlemek İçin Gerekli Ağaç: ${trees} adet`);
    if (r1.stops && r1.stops.length > 0) {
      const stop1 = r1.stops[1] || r1.stops[0];
      const statusText = stop1.onTime !== undefined ? (stop1.onTime ? 'ZAMANINDA (SLA Sağlandı)' : 'GECİKME') : (stop1.onTimeStatus || 'ZAMANINDA');
      console.log(`   ⏰ Durak 1 ETA: ${stop1.estimatedArrival} | Zaman Penceresi: ${stop1.timeWindow} | Durum: ${statusText}`);
    }
  });

  // TEST 6: Depo ve Müşteri Servisi
  await test('Depo ve Müşteri Veritabanı Servisleri (/api/warehouses & /api/customers)', async () => {
    const [wRes, cRes] = await fetchAll(['http://localhost:5000/api/warehouses', 'http://localhost:5000/api/customers']);
    const warehouses = await wRes.json();
    const customers = await cRes.json();
    console.log(`   🏢 Aktif Depolar: ${warehouses.length} | 🏬 Müşteriler: ${customers.length}`);
  });

  // TEST 7: Depo İçi 2-Opt TSP Rota Toplama Servisi
  await test('Depo İçi 2-Opt TSP Rota Optimizasyonu (/api/optimization/picking-tsp/:id)', async () => {
    const oRes = await fetch('http://localhost:5000/api/customer-orders');
    const orders = await oRes.json();
    if (!orders || orders.length === 0) throw new Error('Sipariş bulunamadı');
    const pRes = await fetch(`http://localhost:5000/api/optimization/picking-tsp/${orders[0].id}`);
    if (!pRes.ok) throw new Error(`HTTP ${pRes.status}`);
    const pData = await pRes.json();
    if (!pData.result || !pData.result.steps) throw new Error('TSP rotası üretilemedi');
    console.log(`   🛒 Sipariş #${orders[0].id}: ${pData.result.steps.length} Adım | Mesafe: ${pData.result.optimizedDistanceMeters}m`);
  });

  console.log('\n========================================================');
  console.log(`🏁 TEST SONUCU: ${passed} / ${total} BAŞARILI (%${Math.round((passed / total) * 100)})`);
  console.log('========================================================');

  if (passed !== total) {
    process.exit(1);
  }
}

async function fetchAll(urls) {
  return Promise.all(urls.map(url => fetch(url)));
}

runTests();
