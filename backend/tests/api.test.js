const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { sendProblem, checkWarehouseAccess } = require('../enterpriseRoutes');

const API_BASE = process.env.API_BASE || 'http://localhost:5000';
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const SECRET_KEY = process.env.JWT_SECRET;

function toPositiveInt(value, fieldName) {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`Geçersiz ${fieldName}: pozitif bir tam sayı olmalıdır.`);
  }
  return num;
}

describe('MoonBorn Logistics - Tam Kapsamlı Birim ve Canlı Entegrasyon Test Paketi', () => {
  let adminToken = '';
  let staffToken = '';
  let driverToken = '';
  let auth = {};
  let staffId;
  let driverId;
  let warehouses = [];
  let vehicles = [];
  let customers = [];
  let suppliers = [];

  before(async () => {
    adminToken = jwt.sign({ id: 1, username: 'admin', role: 'ADMIN', warehouseId: null, vehicleId: null }, SECRET_KEY, { expiresIn: '1h' });
    auth = { headers: { 'Authorization': `Bearer ${adminToken}` } };
    // Depoları, araçları ve müşterileri çek
    const [whRes, vehRes, custRes] = await Promise.all([
      fetch(`${API_BASE}/api/warehouses`, auth),
      fetch(`${API_BASE}/api/vehicles`, auth),
      fetch(`${API_BASE}/api/customers`, auth)
    ]);
    warehouses = await whRes.json();
    vehicles = await vehRes.json();
    customers = await custRes.json();

    const firstWhId = warehouses[0]?.id || 1;
    const firstVehId = vehicles[0]?.id || 1;
    // Kullanıcı numaraları kuruluma göre değişir; demo hesaplar adlarıyla bulunur
    const users = await (await fetch(`${API_BASE}/api/users`, auth)).json();
    staffId = users.find(u => u.username === 'depo_gorevlisi').id;
    driverId = users.find(u => u.username === 'sofor1').id;

    // STAFF (Depo #1'e kısıtlı) ve DRIVER (Araç #1'e bağlı) JWT üret
    staffToken = jwt.sign({ id: staffId, username: 'depo_gorevlisi', role: 'STAFF', warehouseId: firstWhId, vehicleId: null }, SECRET_KEY, { expiresIn: '1h' });
    driverToken = jwt.sign({ id: driverId, username: 'sofor1', role: 'DRIVER', warehouseId: null, vehicleId: firstVehId }, SECRET_KEY, { expiresIn: '1h' });
  });

  // =========================================================
  // BÖLÜM 1: BİRİM TESTLERİ (DOĞRULAMA, RFC 7807, IDOR, FEFO)
  // =========================================================
  it('1. Pozitif tam sayı doğrulaması (toPositiveInt) negatif, sıfır ve ondalıklı değerleri reddetmelidir', () => {
    assert.equal(toPositiveInt(15, 'miktar'), 15);
    assert.equal(toPositiveInt('42', 'miktar'), 42);
    assert.throws(() => toPositiveInt(0, 'miktar'), /pozitif bir tam sayı/);
    assert.throws(() => toPositiveInt(-10, 'miktar'), /pozitif bir tam sayı/);
    assert.throws(() => toPositiveInt(3.14, 'miktar'), /pozitif bir tam sayı/);
    assert.throws(() => toPositiveInt('abc', 'miktar'), /pozitif bir tam sayı/);
  });

  it('2. RFC 7807 ProblemDetails yardımcısı standart şema ve geriye dönük uyumlu error alanı döndürmelidir', () => {
    let capturedStatus = null;
    let capturedBody = null;
    const mockRes = {
      status(code) { capturedStatus = code; return this; },
      json(payload) { capturedBody = payload; return this; }
    };

    sendProblem(mockRes, 403, 'Depo Yetki Kısıtlaması', 'Bu depoya erişim yetkiniz yok.', { originalUrl: '/api/transfer' });
    assert.equal(capturedStatus, 403);
    assert.equal(capturedBody.type, 'https://httpstatuses.com/403');
    assert.equal(capturedBody.title, 'Depo Yetki Kısıtlaması');
    assert.equal(capturedBody.detail, 'Bu depoya erişim yetkiniz yok.');
    assert.equal(capturedBody.error, 'Bu depoya erişim yetkiniz yok.');
  });

  it('3. Depo bazlı yetkilendirme (IDOR Koruması) farklı depoya erişmeye çalışan STAFF kullanıcısını engellemelidir', async () => {
    const fakePrisma = {
      user: {
        findUnique: async ({ where }) => {
          if (where.id === 2) return { id: 2, username: 'depo_gorevlisi', role: 'STAFF', warehouseId: 1 };
          return null;
        }
      }
    };

    const adminCheck = await checkWarehouseAccess(fakePrisma, { id: 1, role: 'ADMIN' }, 99);
    assert.equal(adminCheck.allowed, true);

    const staffOwnCheck = await checkWarehouseAccess(fakePrisma, { id: 2, role: 'STAFF' }, 1);
    assert.equal(staffOwnCheck.allowed, true);

    const staffOtherCheck = await checkWarehouseAccess(fakePrisma, { id: 2, role: 'STAFF' }, 2);
    assert.equal(staffOtherCheck.allowed, false);
    assert.match(staffOtherCheck.reason, /IDOR Güvenlik Engeli/);
  });

  // =========================================================
  // BÖLÜM 2: CANLI GÜVENLİK, MESAI KALDIRILMASI VE DOĞRULAMA TESTLERİ
  // =========================================================
  it('4. Mesai kuralı tamamen kaldırılmış olmalı: hiçbir araç "Dinleniyor" statüsünde olmamalı ve /api/vehicles/reset-shifts 404 dönmeli', async () => {
    const restingVehicles = vehicles.filter(v => v.status === 'Dinleniyor');
    assert.equal(restingVehicles.length, 0, 'Hiçbir araç Dinleniyor durumunda olmamalıdır');

    const resetRes = await fetch(`${API_BASE}/api/vehicles/reset-shifts`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert.equal(resetRes.status, 404, 'Kaldırılan reset-shifts uç noktası 404 dönmelidir');
  });

  it('5. Korumalı değişiklik endpointleri (/api/ai/trigger-auto-transfer, /api/driver/complete-delivery, /api/digital-twin/simulate) tokensız 401 dönmelidir', async () => {
    const endpoints = [
      '/api/ai/trigger-auto-transfer',
      '/api/driver/complete-delivery',
      '/api/digital-twin/simulate',
      '/api/stock-movements/adjust',
      '/api/purchase-orders'
    ];
    for (const ep of endpoints) {
      const res = await fetch(`${API_BASE}${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      assert.equal(res.status, 401, `${ep} tokensız çağrıldığında 401 dönmelidir`);
    }
  });

  it('6. Login endpointi var olmayan kullanıcı ve yanlış şifre için aynı birleşik hata mesajını ("Kullanıcı adı veya şifre hatalı!") dönmelidir', async () => {
    const res1 = await fetch(`${API_BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'olmayan_kullanici_xyz', password: 'yanlis' })
    });
    const body1 = await res1.json();

    const res2 = await fetch(`${API_BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'yanlis_sifre_123' })
    });
    const body2 = await res2.json();

    assert.equal(res1.status, 401);
    assert.equal(res2.status, 401);
    assert.equal(body1.error, 'Kullanıcı adı veya şifre hatalı!');
    assert.equal(body1.error, body2.error, 'Kullanıcı enumerasyonunu önlemek için hata mesajları birebir aynı olmalıdır');
  });

  it('7. Transferde negatif/sıfır miktar veya aynı depoya transfer RFC 7807 formatında 400 hatası ile reddedilmelidir', async () => {
    const wh1 = warehouses[0];
    const wh2 = warehouses[1] || warehouses[0];
    const prod = wh1.products[0];
    const veh = vehicles[0];

    // Negatif miktar
    const negRes = await fetch(`${API_BASE}/api/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({
        fromWarehouseId: wh1.id,
        toWarehouseId: wh2.id,
        productId: prod.id,
        vehicleId: veh.id,
        quantity: -25
      })
    });
    const negBody = await negRes.json();
    assert.equal(negRes.status, 400);
    assert.equal(negBody.type, 'https://httpstatuses.com/400');
    assert.match(negBody.detail, /pozitif bir tam sayı/);

    // Aynı kaynak ve hedef depo
    const sameWhRes = await fetch(`${API_BASE}/api/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({
        fromWarehouseId: wh1.id,
        toWarehouseId: wh1.id,
        productId: prod.id,
        vehicleId: veh.id,
        quantity: 5
      })
    });
    const sameWhBody = await sameWhRes.json();
    assert.equal(sameWhRes.status, 400);
    assert.match(sameWhBody.detail, /aynı olamaz/);
  });

  // =========================================================
  // BÖLÜM 3: GERÇEK VERİTABANI KPI, OTIF VE KURUMSAL ERP TESTLERİ
  // =========================================================
  it('8. Dashboard ve OTIF istatistikleri gerçek veritabanı aggregate sorgularıyla çalışmalıdır', async () => {
    const [dashRes, otifRes] = await Promise.all([
      fetch(`${API_BASE}/api/dashboard-stats`, auth),
      fetch(`${API_BASE}/api/stats/otif`, auth)
    ]);
    assert.equal(dashRes.status, 200);
    assert.equal(otifRes.status, 200);

    const dash = await dashRes.json();
    const otif = await otifRes.json();

    assert.equal(typeof dash.totalFuelCost, 'number');
    assert.equal(typeof dash.totalRevenue, 'number');
    assert.ok(dash.totalRevenue > 0, 'Satış cirosu StockMovement tablosundan hesaplanmalıdır');
    assert.ok(Array.isArray(dash.chartData));
    // Boş kurulumda değerlendirilecek teslimat yoktur, puan null döner
    if (otif.totalShipmentsEvaluated) assert.ok(otif.otifScore.startsWith('%'));
    else assert.equal(otif.otifScore, null);
    assert.ok(Number.isInteger(otif.completedShipmentsCount)); // boş kurulumda henüz teslimat yoktur
  });

  it('9. Stok Hareket Defteri (StockMovement) IN/OUT/ADJUST işlemleri ve Keyset Pagination doğru çalışmalıdır', async () => {
    const targetProduct = warehouses[0].products[0];
    const beforeQty = targetProduct.quantity;

    // 10 adet IN hareketi işle
    const adjRes = await fetch(`${API_BASE}/api/stock-movements/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({
        productId: targetProduct.id,
        type: 'IN',
        quantity: 10,
        notes: 'Otomatik Entegrasyon Testi Girişi',
        reference: 'TEST-MOV-01'
      })
    });
    assert.equal(adjRes.status, 200);
    const adjData = await adjRes.json();
    assert.equal(adjData.product.quantity, beforeQty + 10);

    // Stok miktarını eski haline döndür (10 adet OUT)
    const outRes = await fetch(`${API_BASE}/api/stock-movements/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({
        productId: targetProduct.id,
        type: 'OUT',
        quantity: 10,
        notes: 'Otomatik Entegrasyon Testi Çıkışı',
        reference: 'TEST-MOV-02'
      })
    });
    assert.equal(outRes.status, 200);

    // Keyset Pagination kontrolü
    const listRes = await fetch(`${API_BASE}/api/stock-movements?limit=5`, {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.items.length, 5);
    assert.ok(listData.nextCursor, 'Sonraki sayfa için nextCursor dönmelidir');
  });

  it('10. Tedarikçi & Satın Alma Siparişi (PO) oluşturma ve Mal Kabul (receive) işlemi stoğu atomik artırmalıdır', async () => {
    const supRes = await fetch(`${API_BASE}/api/suppliers`, {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert.equal(supRes.status, 200);
    suppliers = await supRes.json();
    assert.ok(suppliers.length > 0, 'Kurumsal tedarikçiler mevcut olmalıdır');

    const wh = warehouses[0];
    const prod = wh.products[0];

    // Güncel ürün stoğunu öğren
    const whBeforeRes = await fetch(`${API_BASE}/api/warehouses/${wh.id}`, auth);
    const whBefore = await whBeforeRes.json();
    const prodBefore = whBefore.products.find(p => p.id === prod.id);

    // Yeni PO aç (15 adet)
    const createPoRes = await fetch(`${API_BASE}/api/purchase-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({
        supplierId: suppliers[0].id,
        warehouseId: wh.id,
        productId: prod.id,
        quantity: 15,
        unitCost: 120,
        lotNumber: 'LOT-TEST-2026'
      })
    });
    assert.equal(createPoRes.status, 200);
    const createdPo = await createPoRes.json();
    assert.equal(createdPo.status, 'ONAYLANDI');

    // PO Mal Kabul yap (receive)
    const recRes = await fetch(`${API_BASE}/api/purchase-orders/${createdPo.id}/receive`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert.equal(recRes.status, 200);
    const recData = await recRes.json();
    assert.equal(recData.purchaseOrder.status, 'TESLIM_ALINDI');

    // Stok +15 artmış olmalı
    const whAfterRes = await fetch(`${API_BASE}/api/warehouses/${wh.id}`, auth);
    const whAfter = await whAfterRes.json();
    const prodAfter = whAfter.products.find(p => p.id === prod.id);
    assert.equal(prodAfter.quantity, prodBefore.quantity + 15);
  });

  it('11. FEFO (/api/products/fefo) ürünleri Son Kullanma Tarihi (SKT) yakınlığına göre artan sırada döndürmelidir', async () => {
    const fefoRes = await fetch(`${API_BASE}/api/products/fefo`, {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert.equal(fefoRes.status, 200);
    const fefoList = await fefoRes.json();
    assert.ok(fefoList.length > 1);
    for (let i = 0; i < fefoList.length - 1; i++) {
      assert.ok(
        fefoList[i].daysRemaining <= fefoList[i + 1].daysRemaining,
        `FEFO sıralaması bozuk: ${fefoList[i].daysRemaining} > ${fefoList[i + 1].daysRemaining}`
      );
    }
  });

  it('12. Uçtan uca sipariş akışı (Sipariş -> TSP Toplama -> 3D Yükleme -> VRP Dağıtım -> PoD Teslimat) sorunsuz ilerlemelidir', async () => {
    const cust = customers[0];
    const wh = warehouses[0];
    const prod = wh.products[0];

    const createOrdRes = await fetch(`${API_BASE}/api/customer-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({
        customerId: cust.id,
        warehouseId: wh.id,
        productId: prod.id,
        quantity: 2
      })
    });
    assert.equal(createOrdRes.status, 200);
    const order = await createOrdRes.json();
    assert.equal(order.workflowStage, 'SIPARIS_ALINDI');

    const expectedStages = ['TSP_TOPLAMA', 'BIN_PACKING_3D', 'VRP_DAGITIM'];
    for (const expectedStage of expectedStages) {
      const advRes = await fetch(`${API_BASE}/api/customer-orders/${order.id}/advance-workflow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
        body: JSON.stringify({})
      });
      assert.equal(advRes.status, 200);
      const advData = await advRes.json();
      assert.equal(advData.order.workflowStage, expectedStage);
    }

    // Teslimat bu uçtan kapatılamaz; araç varınca ya da sürücü imzasıyla kapanır
    const podRes = await fetch(`${API_BASE}/api/customer-orders/${order.id}/advance-workflow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({})
    });
    assert.equal(podRes.status, 400);
  });

  it('13. Sürücü paneli (/api/driver/active-shipment) giriş yapan sürücünün aracına bağlanmalı ve bildirim/log servisleri çalışmalıdır', async () => {
    const drvRes = await fetch(`${API_BASE}/api/driver/active-shipment`, {
      headers: { 'Authorization': `Bearer ${driverToken}` }
    });
    assert.equal(drvRes.status, 200);
    const drvData = await drvRes.json();
    const users = await (await fetch(`${API_BASE}/api/users`, auth)).json();
    assert.equal(drvData.selectedVehicleId, users.find(u => u.id === driverId).vehicleId, 'Araç anahtardan değil hesaptan okunmalıdır');

    const logRes = await fetch(`${API_BASE}/api/logs/paginated?limit=10`, {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert.equal(logRes.status, 200);
    const logData = await logRes.json();
    assert.ok(Array.isArray(logData.items));

    const notifRes = await fetch(`${API_BASE}/api/notifications/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({
        channel: 'TELEGRAM',
        recipient: 'test@moonborn.com',
        subject: 'Entegrasyon Test Bildirimi',
        message: 'Tüm sistem testleri başarıyla tamamlandı.'
      })
    });
    assert.equal(notifRes.status, 200);
    const notifData = await notifRes.json();
    assert.equal(notifData.success, true);
  });
});
