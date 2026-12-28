const bcrypt = require('bcryptjs');
const { pickNearestSource, nextWorkflowStage, isZeroLeg } = require('./orderRules');

/**
 * RFC 7807 ProblemDetails standart hata yanıtı yardımcısı.
 * Hem RFC 7807 alanlarını (type, title, status, detail, instance) hem de
 * mevcut frontend bileşenleriyle geriye dönük uyumluluk için `error` alanını döndürür.
 */
function sendProblem(res, status, title, detail, req = null) {
  const safeDetail = detail || title || 'İşlem sırasında beklenmeyen bir hata oluştu.';
  return res.status(status).json({
    type: `https://httpstatuses.com/${status}`,
    title,
    status,
    detail: safeDetail,
    error: safeDetail,
    instance: req ? req.originalUrl : undefined,
    timestamp: new Date().toISOString()
  });
}

/**
 * Depo Bazlı Yetkilendirme (IDOR Önlemi):
 * ADMIN tüm depolara erişebilir. STAFF rolündeki kullanıcıya bir warehouseId atanmışsa
 * yalnızca kendi deposu üzerinde işlem yapabilir.
 */
async function checkWarehouseAccess(prisma, reqUser, targetWarehouseId) {
  if (!reqUser) return { allowed: false, reason: 'Oturum bilgisi bulunamadı.' };
  if (reqUser.role === 'ADMIN') return { allowed: true };

  const dbUser = await prisma.user.findUnique({ where: { id: reqUser.id } });
  if (!dbUser) return { allowed: false, reason: 'Kullanıcı kaydı doğrulanamadı.' };

  if (dbUser.warehouseId && Number(dbUser.warehouseId) !== Number(targetWarehouseId)) {
    return {
      allowed: false,
      reason: `IDOR Güvenlik Engeli: Yalnızca atandığınız depo (Depo #${dbUser.warehouseId}) üzerinde işlem yapma yetkiniz bulunmaktadır.`
    };
  }
  return { allowed: true };
}

/**
 * Kritik Stok ve SKT Uyarıları için Telegram / E-posta Bildirim Servisi
 */
async function sendCriticalNotification(prisma, io, { channel = 'TELEGRAM', recipient, subject, message }) {
  let finalStatus = 'SIMULATED';
  const targetRecipient = recipient || process.env.TELEGRAM_CHAT_ID || process.env.ALERT_EMAIL || 'operasyon@moonborn.com';

  try {
    if (channel === 'TELEGRAM' && process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
      const tgUrl = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`;
      const tgRes = await fetch(tgUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: process.env.TELEGRAM_CHAT_ID,
          text: `🚨 *${subject}*\n\n${message}`,
          parse_mode: 'Markdown'
        }),
        signal: AbortSignal.timeout(4000)
      });
      if (tgRes.ok) finalStatus = 'SENT';
    } else if (process.env.WEBHOOK_ALERT_URL) {
      const whRes = await fetch(process.env.WEBHOOK_ALERT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, recipient: targetRecipient, subject, message }),
        signal: AbortSignal.timeout(4000)
      });
      if (whRes.ok) finalStatus = 'SENT';
    }
  } catch (err) {
    console.warn('[NOTIFICATION] Dış bildirim servisi yanıt vermedi, yerel kayıt oluşturuldu:', err.message);
  }

  const logEntry = await prisma.notificationLog.create({
    data: {
      channel,
      recipient: String(targetRecipient),
      subject,
      message,
      status: finalStatus
    }
  });

  if (io) {
    io.emit('critical_notification', logEntry);
  }
  return logEntry;
}

/**
 * Yeni eklenen tabloların (Supplier, PurchaseOrder, StockMovement, FEFO Lot/SKT, OTIF metrikleri)
 * mevcut veritabanı ile tam uyumlu başlamasını sağlayan başlangıç senkronizasyonu.
 */
async function ensureEnterpriseSeed(prisma) {
  try {
    // Yeni kurulum: hiç yönetici yoksa ADMIN_PASSWORD ile ilk yönetici hesabı açılır
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (adminPassword && !(await prisma.user.count({ where: { role: 'ADMIN' } }))) {
      if (adminPassword.length < 8) console.warn('ADMIN_PASSWORD en az 8 karakter olmalı; yönetici hesabı oluşturulmadı.');
      else {
        await prisma.user.create({ data: { username: 'admin', password: await bcrypt.hash(adminPassword, 10), role: 'ADMIN' } });
        console.log('İlk yönetici hesabı oluşturuldu: admin');
      }
    }

    // 1. Ürünlere eksikse Lot numarası, SKT (FEFO) ve birim fiyat ata
    const products = await prisma.product.findMany();
    const now = Date.now();
    for (let i = 0; i < products.length; i++) {
      const p = products[i];
      if (!p.lotNumber || !p.expiryDate) {
        // Soğuk zincir veya bazı ürünlere yakın SKT (7 - 40 gün), diğerlerine 60 - 240 gün ata
        const daysOffset = p.requiresCold
          ? (i % 3 === 0 ? 9 : 24)
          : (i % 5 === 0 ? 12 : 45 + (i * 15) % 180);
        const expiryDate = new Date(now + daysOffset * 24 * 60 * 60 * 1000);
        const lotNumber = p.lotNumber || `LOT-2026-${String(p.warehouseId).padStart(2, '0')}-${String(p.id).padStart(3, '0')}`;
        await prisma.product.update({
          where: { id: p.id },
          data: {
            lotNumber,
            expiryDate,
            unitPrice: p.unitPrice || (120 + (p.id * 17) % 350)
          }
        });
      }
    }

    // 2. Tedarikçiler (Supplier) boşsa kurumsal tedarikçileri oluştur
    const supplierCount = await prisma.supplier.count();
    if (supplierCount === 0) {
      await prisma.supplier.createMany({
        data: [
          { name: 'Aselsan Endüstriyel Tedarik A.Ş.', contactName: 'Murat Demir', phone: '+90 312 592 10 00', email: 'tedarik@aselsan-partner.com.tr', leadTimeDays: 2, reliability: 99.2, categories: 'Elektronik,Endüstriyel' },
          { name: 'Borusan Global Lojistik & Parça', contactName: 'Selin Kaya', phone: '+90 212 357 20 00', email: 'siparis@borusan-tedarik.com', leadTimeDays: 3, reliability: 98.4, categories: 'Otomotiv,Endüstriyel' },
          { name: 'Eczacıbaşı Soğuk Zincir Medikal', contactName: 'Dr. Kerem Arslan', phone: '+90 216 441 80 00', email: 'coldchain@eczacibasi-med.com', leadTimeDays: 1, reliability: 99.6, categories: 'Soğutma,Medikal' },
          { name: 'Anadolu Endüstriyel Paketleme', contactName: 'Ahmet Yıldız', phone: '+90 224 280 40 00', email: 'satis@anadolupaket.com.tr', leadTimeDays: 4, reliability: 96.8, categories: 'Endüstriyel,Ambalaj' }
        ]
      });
    }

    // 3. Stok Hareket Defteri (StockMovement) boşsa başlangıç hareketlerini ve satış geçmişini oluştur
    const movementCount = await prisma.stockMovement.count();
    if (movementCount === 0 && products.length > 0) {
      const sampleMovements = [];
      for (let i = 0; i < Math.min(products.length, 15); i++) {
        const p = products[i];
        const unitPrice = p.unitPrice || 150;
        const inQty = Math.max(p.quantity, 250);
        const saleQty = Math.max(25, Math.floor(p.minQuantity * 0.6));
        sampleMovements.push({
          productId: p.id,
          warehouseId: p.warehouseId,
          type: 'IN',
          quantity: inQty,
          unitPrice: unitPrice * 0.7,
          totalAmount: Math.round(inQty * unitPrice * 0.7),
          lotNumber: p.lotNumber || `LOT-2026-INIT-${p.id}`,
          reference: `INIT-STOK-${p.id}`,
          notes: 'Başlangıç depo mal kabul kaydı',
          performedBy: 'sistem'
        });
        sampleMovements.push({
          productId: p.id,
          warehouseId: p.warehouseId,
          type: 'SALE',
          quantity: saleQty,
          unitPrice,
          totalAmount: Math.round(saleQty * unitPrice),
          lotNumber: p.lotNumber || `LOT-2026-INIT-${p.id}`,
          reference: `SATIS-2026-${1000 + i}`,
          notes: 'Kurumsal müşteri sevkiyat satışı',
          performedBy: 'sistem'
        });
      }
      await prisma.stockMovement.createMany({ data: sampleMovements });
    }

    // 4. Satın Alma Siparişleri (PurchaseOrder) boşsa örnek kayıtlar oluştur
    const poCount = await prisma.purchaseOrder.count();
    const suppliers = await prisma.supplier.findMany();
    if (poCount === 0 && suppliers.length > 0 && products.length > 0) {
      const p1 = products[0];
      const p2 = products[Math.min(1, products.length - 1)];
      await prisma.purchaseOrder.createMany({
        data: [
          {
            poNumber: 'PO-2026-1001',
            supplierId: suppliers[0].id,
            warehouseId: p1.warehouseId,
            productId: p1.id,
            quantity: 500,
            unitCost: 110,
            totalCost: 55000,
            status: 'ONAYLANDI',
            lotNumber: `LOT-2026-PO1001`,
            expiryDate: new Date(now + 120 * 24 * 60 * 60 * 1000),
            expectedDate: new Date(now + 2 * 24 * 60 * 60 * 1000)
          },
          {
            poNumber: 'PO-2026-1002',
            supplierId: suppliers[Math.min(1, suppliers.length - 1)].id,
            warehouseId: p2.warehouseId,
            productId: p2.id,
            quantity: 350,
            unitCost: 95,
            totalCost: 33250,
            status: 'TESLIM_ALINDI',
            lotNumber: `LOT-2026-PO1002`,
            expiryDate: new Date(now + 90 * 24 * 60 * 60 * 1000),
            expectedDate: new Date(now - 1 * 24 * 60 * 60 * 1000),
            receivedAt: new Date(now - 12 * 60 * 60 * 1000)
          }
        ]
      });
    }

    // 5. Mevcut Delivery kayıtlarında fuelCost veya promisedAt eksikse tamamla (Gerçek KPI & OTIF için)
    const deliveries = await prisma.delivery.findMany();
    for (const d of deliveries) {
      // Aynı kapıya giden ardışık etap 0 km'dir, eksik veri değildir. Eski sürüm bunlara 315 km ve 4850 TL yazıp
      // kamyonu kapıda saatlerce bekletiyordu; o kayıtlar burada geri alınır.
      if (isZeroLeg(d)) {
        if (d.distanceKm === 315) {
          await prisma.delivery.update({ where: { id: d.id }, data: { distanceKm: 0, fuelCost: d.fuelCost === 4850 ? 0 : d.fuelCost } });
        }
        continue;
      }
      if (!d.fuelCost || !d.promisedAt) {
        const departed = d.departedAt || d.createdAt || new Date(now - 4 * 3600 * 1000);
        const promised = new Date(departed.getTime() + 5 * 3600 * 1000);
        const arrived = d.status === 'Tamamlandı' ? new Date(departed.getTime() + 4.2 * 3600 * 1000) : null;
        await prisma.delivery.update({
          where: { id: d.id },
          data: {
            fuelCost: d.fuelCost > 0 ? d.fuelCost : 4850,
            distanceKm: d.distanceKm > 0 ? d.distanceKm : 315,
            promisedAt: d.promisedAt || promised,
            arrivedAt: d.arrivedAt || arrived,
            deliveredQty: d.deliveredQty ?? d.quantity ?? 100
          }
        });
      }
    }

    // 6. Mevcut CustomerOrder kayıtlarında orderNumber / workflowStage / promisedAt eksikse tamamla
    const orders = await prisma.customerOrder.findMany();
    for (const o of orders) {
      if (!o.orderNumber || !o.promisedAt) {
        const created = o.createdAt || new Date(now - 6 * 3600 * 1000);
        const promised = new Date(created.getTime() + 8 * 3600 * 1000);
        const stageMap = {
          'BEKLIYOR': 'SIPARIS_ALINDI',
          'TOPLANIYOR': 'TSP_TOPLAMA',
          'YUKLENDI': 'BIN_PACKING_3D',
          'DAGITIMDA': 'VRP_DAGITIM',
          'TESLIM_EDILDI': 'POD_TESLIM_EDILDI'
        };
        await prisma.customerOrder.update({
          where: { id: o.id },
          data: {
            orderNumber: o.orderNumber || `ORD-2026-${String(o.id).padStart(4, '0')}`,
            workflowStage: stageMap[o.status] || o.workflowStage || 'SIPARIS_ALINDI',
            promisedAt: o.promisedAt || promised,
            deliveredAt: o.status === 'TESLIM_EDILDI' ? (o.deliveredAt || new Date(created.getTime() + 5 * 3600 * 1000)) : null,
            barcodeCode: o.barcodeCode || `SKU-ORD-${o.id}`
          }
        });
      }
    }

    // 6b. Şehir içi teslimat için her ana depoya bir drone ekle (hiç drone yoksa; dağıtım merkezleri hariç)
    const warehouses = await prisma.warehouse.findMany({ where: { isHub: false } });
    const droneCount = await prisma.vehicle.count({ where: { type: 'DRONE' } });
    if (droneCount === 0) {
      for (const w of warehouses) {
        await prisma.vehicle.create({
          data: {
            plate: `IHA-${w.id}-01`,
            driverName: 'Otonom Drone',
            latitude: w.latitude,
            longitude: w.longitude,
            type: 'DRONE',
            capacity: 5.0,
            emptyWeight: 15.0,
            status: 'Boşta',
            homeWarehouseId: w.id
          }
        });
      }
    }

    // 6c. Uzun mesafe aktarma için iki kargo uçağı ekle (hiç uçak yoksa): İstanbul ve Ankara depolarında
    const planeCount = await prisma.vehicle.count({ where: { type: 'PLANE' } });
    if (planeCount === 0) {
      const planeBases = ['İstanbul', 'Ankara'].map(city => warehouses.find(w => w.name.startsWith(city))).filter(Boolean);
      for (let i = 0; i < planeBases.length; i++) {
        await prisma.vehicle.create({
          data: {
            plate: `UCAK-0${i + 1}`,
            driverName: i === 0 ? 'Pilot Ayşe Kaya' : 'Pilot Murat Şen',
            latitude: planeBases[i].latitude,
            longitude: planeBases[i].longitude,
            type: 'PLANE',
            capacity: 10000.0,
            emptyWeight: 40000.0,
            status: 'Boşta'
          }
        });
      }
    }

    // 7. Sürücü (DRIVER) ve Depo Personeli (STAFF) örnek kullanıcılarını kontrol et
    // Şifreleri herkese açık olduğu için canlı ortamda oluşturulmaz
    if (process.env.NODE_ENV === 'production') return;
    const vehicles = await prisma.vehicle.findMany();
    const driverExists = await prisma.user.findUnique({ where: { username: 'sofor1' } });
    if (!driverExists && vehicles.length > 0) {
      const hashedPassword = await bcrypt.hash('123456', 10);
      await prisma.user.create({
        data: {
          username: 'sofor1',
          password: hashedPassword,
          role: 'DRIVER',
          vehicleId: vehicles[0].id
        }
      });
    }
    const staffExists = await prisma.user.findUnique({ where: { username: 'depo_gorevlisi' } });
    if (!staffExists && warehouses.length > 0) {
      const hashedPassword = await bcrypt.hash('123456', 10);
      await prisma.user.create({
        data: {
          username: 'depo_gorevlisi',
          password: hashedPassword,
          role: 'STAFF',
          warehouseId: warehouses[0].id
        }
      });
    }
  } catch (err) {
    console.warn('[ENTERPRISE SEED] Başlangıç veri senkronizasyonu uyarısı:', err.message);
  }
}

async function receivePurchaseOrder(prisma, poId, performedBy = 'sistem') {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: poId }, include: { supplier: true, warehouse: true, product: true } });
  if (!po) throw new Error('Satın alma siparişi bulunamadı.');
  if (po.status === 'TESLIM_ALINDI') return po;
  return prisma.$transaction(async (tx) => {
    const updatedPo = await tx.purchaseOrder.update({ where: { id: poId }, data: { status: 'TESLIM_ALINDI', receivedAt: new Date() }, include: { supplier: true, warehouse: true, product: true } });
    await tx.product.update({ where: { id: po.productId }, data: { quantity: { increment: po.quantity }, lotNumber: po.lotNumber || po.product.lotNumber, expiryDate: po.expiryDate || po.product.expiryDate } });
    await tx.stockMovement.create({ data: { productId: po.productId, warehouseId: po.warehouseId, type: 'IN', quantity: po.quantity, unitPrice: po.unitCost, totalAmount: po.totalCost, lotNumber: po.lotNumber, expiryDate: po.expiryDate, reference: po.poNumber, notes: `${po.supplier.name} tedarikçisinden mal kabul tamamlandı.`, performedBy } });
    await tx.auditLog.create({ data: { action: 'MAL_KABUL_TAMAMLANDI', details: `${po.poNumber} nolu sipariş kapsamında ${po.supplier.name} firmasından ${po.quantity} adet ${po.product.name} (Lot: ${po.lotNumber || 'STANDART'}) ${po.warehouse.name} deposuna teslim alındı.` } });
    return updatedPo;
  });
}

/**
 * Kurumsal ERP, Stok Hareket Defteri, Tedarik Zinciri (Supplier/PO), FEFO,
 * Uçtan Uca Sipariş Akışı, Raporlama ve CRUD Uç Noktalarını kaydeder.
 */
function registerEnterpriseRoutes(app, { prisma, io, authenticateToken, authorizeAdmin, toPositiveInt, tryLaunchDroneDelivery, tryLaunchHubDelivery, simNow, promiseFor, customerNotification, distance, orderSourceId }) {

  // =========================================================
  // 1. STOK HAREKET DEFTERİ (StockMovement: IN / OUT / TRANSFER / SALE / ADJUST)
  // =========================================================
  app.get('/api/stock-movements', authenticateToken, async (req, res) => {
    try {
      const { warehouseId, productId, type, startDate, endDate, cursor, limit = 50 } = req.query;
      const take = Math.min(Math.max(parseInt(limit) || 50, 1), 200);

      const where = {};
      if (req.user.role === 'STAFF' && req.user.warehouseId) {
        where.warehouseId = Number(req.user.warehouseId);
      } else if (warehouseId) {
        where.warehouseId = parseInt(warehouseId);
      }

      if (productId) where.productId = parseInt(productId);
      if (type && type !== 'ALL') where.type = type;

      if (startDate || endDate) {
        where.createdAt = {};
        if (startDate) where.createdAt.gte = new Date(startDate);
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          where.createdAt.lte = end;
        }
      }

      if (cursor) {
        where.id = { lt: parseInt(cursor) };
      }

      const movements = await prisma.stockMovement.findMany({
        where,
        include: {
          product: { select: { id: true, name: true, sku: true, lotNumber: true, expiryDate: true } },
          warehouse: { select: { id: true, name: true } }
        },
        orderBy: { id: 'desc' },
        take
      });

      const nextCursor = movements.length === take ? movements[movements.length - 1].id : null;
      res.json({ items: movements, nextCursor });
    } catch (error) {
      return sendProblem(res, 500, 'Stok Hareketleri Alınamadı', error.message, req);
    }
  });

  app.post('/api/stock-movements/adjust', authenticateToken, async (req, res) => {
    try {
      const { productId, type, quantity, notes, reference } = req.body;
      const prodId = toPositiveInt(productId, 'ürün kimliği');
      const qty = toPositiveInt(quantity, 'miktar');
      const validTypes = ['IN', 'OUT', 'ADJUST'];

      if (!validTypes.includes(type)) {
        return sendProblem(res, 400, 'Geçersiz Hareket Tipi', 'Hareket tipi IN, OUT veya ADJUST olmalıdır.', req);
      }

      const product = await prisma.product.findUnique({
        where: { id: prodId },
        include: { warehouse: true }
      });
      if (!product) {
        return sendProblem(res, 404, 'Ürün Bulunamadı', 'Stok hareketi yapılacak ürün bulunamadı.', req);
      }

      // Depo Bazlı Yetkilendirme (IDOR kontrolü)
      const access = await checkWarehouseAccess(prisma, req.user, product.warehouseId);
      if (!access.allowed) {
        return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
      }

      const updated = await prisma.$transaction(async (tx) => {
        if (type === 'OUT') {
          const dec = await tx.product.updateMany({
            where: { id: prodId, quantity: { gte: qty } },
            data: { quantity: { decrement: qty } }
          });
          if (dec.count === 0) {
            throw new Error(`Yetersiz stok! Mevcut stok (${product.quantity}) çıkış miktarından (${qty}) az.`);
          }
        } else if (type === 'IN') {
          await tx.product.update({
            where: { id: prodId },
            data: { quantity: { increment: qty } }
          });
        } else if (type === 'ADJUST') {
          await tx.product.update({
            where: { id: prodId },
            data: { quantity: qty }
          });
        }

        const freshProduct = await tx.product.findUnique({ where: { id: prodId } });
        const movement = await tx.stockMovement.create({
          data: {
            productId: prodId,
            warehouseId: product.warehouseId,
            type,
            quantity: qty,
            unitPrice: product.unitPrice || 150,
            totalAmount: qty * (product.unitPrice || 150),
            lotNumber: product.lotNumber,
            expiryDate: product.expiryDate,
            reference: reference || `MANUEL-${Date.now().toString().slice(-6)}`,
            notes: notes || `Kullanıcı (${req.user.username}) tarafından ${type} işlemi uygulandı.`,
            performedBy: req.user.username
          }
        });

        await tx.auditLog.create({
          data: {
            action: `STOK_${type}`,
            details: `${product.warehouse.name} deposundaki ${product.name} (${product.sku}) için ${qty} adet ${type} hareketi işlendi. Güncel stok: ${freshProduct.quantity}`
          }
        });

        return { freshProduct, movement };
      });

      // Kritik stok altına düştüyse bildirim tetikle
      if (updated.freshProduct.quantity <= updated.freshProduct.minQuantity) {
        await sendCriticalNotification(prisma, io, {
          channel: 'TELEGRAM',
          subject: 'Kritik Stok Eşiği Uyarısı',
          message: `${product.warehouse.name} deposunda ${product.name} (${product.sku}) kritik seviyeye düştü! Mevcut: ${updated.freshProduct.quantity}, Kritik Sınır: ${updated.freshProduct.minQuantity}`
        });
      }

      io.emit('data_changed');
      res.json({ success: true, product: updated.freshProduct, movement: updated.movement });
    } catch (error) {
      return sendProblem(res, 400, 'Stok Hareketi İşlenemedi', error.message, req);
    }
  });

  // =========================================================
  // 2. TEDARİKÇİ VE SATIN ALMA SİPARİŞİ (Supplier & PurchaseOrder)
  // =========================================================
  app.get('/api/suppliers', authenticateToken, async (req, res) => {
    try {
      const suppliers = await prisma.supplier.findMany({
        include: { purchaseOrders: true },
        orderBy: { id: 'asc' }
      });
      res.json(suppliers);
    } catch (error) {
      return sendProblem(res, 500, 'Tedarikçiler Alınamadı', error.message, req);
    }
  });

  app.post('/api/suppliers', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const { name, contactName, phone, email, leadTimeDays, reliability, categories } = req.body;
      if (!name || !name.trim()) {
        return sendProblem(res, 400, 'Eksik Bilgi', 'Tedarikçi firma adı zorunludur.', req);
      }
      const supplier = await prisma.supplier.create({
        data: {
          name: name.trim(),
          contactName: contactName || 'Yetkili Temsilci',
          phone: phone || '+90 212 000 00 00',
          email: email || 'iletisim@tedarikci.com.tr',
          leadTimeDays: Math.max(1, parseInt(leadTimeDays) || 2),
          reliability: Math.min(100, Math.max(50, parseFloat(reliability) || 98.0)),
          categories: (Array.isArray(categories) ? categories : String(categories || '').split(',')).map(c => String(c).trim()).filter(Boolean).join(',')
        }
      });
      res.json(supplier);
    } catch (error) {
      return sendProblem(res, 400, 'Tedarikçi Eklenemedi', error.message, req);
    }
  });

  app.get('/api/purchase-orders', authenticateToken, async (req, res) => {
    try {
      const where = {};
      if (req.user.role === 'STAFF' && req.user.warehouseId) {
        where.warehouseId = Number(req.user.warehouseId);
      }
      const orders = await prisma.purchaseOrder.findMany({
        where,
        include: { supplier: true, warehouse: true, product: true },
        orderBy: { id: 'desc' }
      });
      res.json(orders);
    } catch (error) {
      return sendProblem(res, 500, 'Satın Alma Siparişleri Alınamadı', error.message, req);
    }
  });

  app.post('/api/purchase-orders', authenticateToken, async (req, res) => {
    try {
      const { supplierId, warehouseId, productId, quantity, unitCost, lotNumber, expiryDate } = req.body;
      const supId = toPositiveInt(supplierId, 'tedarikçi');
      const whId = toPositiveInt(warehouseId, 'hedef depo');
      const prodId = toPositiveInt(productId, 'ürün');
      const qty = toPositiveInt(quantity, 'sipariş miktarı');

      const access = await checkWarehouseAccess(prisma, req.user, whId);
      if (!access.allowed) {
        return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
      }

      const [supplier, product, targetWh] = await Promise.all([
        prisma.supplier.findUnique({ where: { id: supId } }),
        prisma.product.findUnique({ where: { id: prodId } }),
        prisma.warehouse.findUnique({ where: { id: whId }, select: { id: true, isHub: true } })
      ]);
      if (!supplier || !product || !targetWh) {
        return sendProblem(res, 404, 'Kayıt Bulunamadı', 'Tedarikçi, depo veya ürün bulunamadı.', req);
      }
      if (targetWh.isHub) {
        return sendProblem(res, 400, 'Geçersiz Depo', 'Dağıtım merkezleri için satın alma siparişi açılamaz.', req);
      }

      const cost = Math.max(1, parseFloat(unitCost) || (product.unitPrice ? product.unitPrice * 0.7 : 100));
      const poNumber = `PO-2026-${Date.now().toString().slice(-5)}`;
      const expectedDate = new Date(Date.now() + (supplier.leadTimeDays || 2) * 24 * 60 * 60 * 1000);

      const po = await prisma.purchaseOrder.create({
        data: {
          poNumber,
          supplierId: supId,
          warehouseId: whId,
          productId: prodId,
          quantity: qty,
          unitCost: cost,
          totalCost: Math.round(qty * cost),
          status: 'ONAYLANDI',
          lotNumber: lotNumber || `LOT-2026-${poNumber.slice(-4)}`,
          expiryDate: expiryDate ? new Date(expiryDate) : new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
          expectedDate
        },
        include: { supplier: true, warehouse: true, product: true }
      });

      await prisma.auditLog.create({
        data: {
          action: 'SATINALMA_SIPARISI_ACILDI',
          details: `🛒 ${supplier.name} tedarikçisinden ${po.warehouse.name} deposu için ${qty} adet ${product.name} satın alma siparişi (${poNumber}) oluşturuldu. Tutar: ₺${po.totalCost.toLocaleString('tr-TR')}`
        }
      });

      io.emit('data_changed');
      res.json(po);
    } catch (error) {
      return sendProblem(res, 400, 'Satın Alma Siparişi Oluşturulamadı', error.message, req);
    }
  });

  // Satın Alma Siparişini Teslim Al (Mal Kabul & Atomik Stok Artışı + FEFO Lot Kaydı)
  app.post('/api/purchase-orders/:id/receive', authenticateToken, async (req, res) => {
    try {
      const poId = toPositiveInt(req.params.id, 'sipariş kimliği');
      const po = await prisma.purchaseOrder.findUnique({
        where: { id: poId },
        include: { supplier: true, warehouse: true, product: true }
      });

      if (!po) return sendProblem(res, 404, 'Sipariş Bulunamadı', 'Satın alma siparişi bulunamadı.', req);
      if (po.status === 'TESLIM_ALINDI') {
        return sendProblem(res, 400, 'Mükerrer İşlem', 'Bu satın alma siparişi zaten depoya teslim alınmış.', req);
      }

      const access = await checkWarehouseAccess(prisma, req.user, po.warehouseId);
      if (!access.allowed) {
        return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
      }

      const sharedResult = await receivePurchaseOrder(prisma, poId, req.user.username);
      io.emit('data_changed');
      return res.json({ success: true, purchaseOrder: sharedResult });

      const result = await prisma.$transaction(async (tx) => {
        const updatedPo = await tx.purchaseOrder.update({
          where: { id: poId },
          data: { status: 'TESLIM_ALINDI', receivedAt: new Date() },
          include: { supplier: true, warehouse: true, product: true }
        });

        await tx.product.update({
          where: { id: po.productId },
          data: {
            quantity: { increment: po.quantity },
            lotNumber: po.lotNumber || po.product.lotNumber,
            expiryDate: po.expiryDate || po.product.expiryDate
          }
        });

        await tx.stockMovement.create({
          data: {
            productId: po.productId,
            warehouseId: po.warehouseId,
            type: 'IN',
            quantity: po.quantity,
            unitPrice: po.unitCost,
            totalAmount: po.totalCost,
            lotNumber: po.lotNumber,
            expiryDate: po.expiryDate,
            reference: po.poNumber,
            notes: `${po.supplier.name} tedarikçisinden mal kabul tamamlandı.`,
            performedBy: req.user.username
          }
        });

        await tx.auditLog.create({
          data: {
            action: 'MAL_KABUL_TAMAMLANDI',
            details: `📥 ${po.poNumber} nolu sipariş kapsamında ${po.supplier.name} firmasından ${po.quantity} adet ${po.product.name} (Lot: ${po.lotNumber || 'STANDART'}) ${po.warehouse.name} deposuna teslim alındı.`
          }
        });

        return updatedPo;
      });

      io.emit('data_changed');
      res.json({ success: true, purchaseOrder: result });
    } catch (error) {
      return sendProblem(res, 400, 'Mal Kabul İşlemi Başarısız', error.message, req);
    }
  });

  // =========================================================
  // 3. LOT VE SON KULLANMA TARİHİ (SKT) İLE FEFO YÖNETİMİ
  // =========================================================
  app.get('/api/products/fefo', authenticateToken, async (req, res) => {
    try {
      const products = await prisma.product.findMany({
        include: { warehouse: true, rack: true },
        orderBy: [{ expiryDate: 'asc' }, { quantity: 'asc' }]
      });

      const now = Date.now();
      const enriched = products.map((p, index) => {
        const expMs = p.expiryDate ? new Date(p.expiryDate).getTime() : now + 180 * 86400000;
        const daysRemaining = Math.ceil((expMs - now) / (1000 * 60 * 60 * 24));
        let fefoStatus = 'GÜVENLİ';
        if (daysRemaining <= 0) fefoStatus = 'SKT_GEÇMİŞ';
        else if (daysRemaining <= 15) fefoStatus = 'KRİTİK_ÖNCELİK';
        else if (daysRemaining <= 45) fefoStatus = 'YAKLAŞAN_SKT';

        return {
          ...p,
          fefoRank: index + 1,
          daysRemaining,
          fefoStatus
        };
      });

      res.json(enriched);
    } catch (error) {
      return sendProblem(res, 500, 'FEFO Listesi Alınamadı', error.message, req);
    }
  });

  // =========================================================
  // 4. UÇTAN UCA SİPARİŞ AKIŞI (Sipariş -> TSP -> 3D Yükleme -> VRP -> PoD)
  // =========================================================
  app.post('/api/customer-orders', authenticateToken, async (req, res) => {
    try {
      const { customerId, warehouseId, productId, quantity } = req.body;
      const custId = toPositiveInt(customerId, 'müşteri');
      const whId = warehouseId == null || warehouseId === '' ? null : toPositiveInt(warehouseId, 'depo');
      const prodId = toPositiveInt(productId, 'ürün');
      const qty = toPositiveInt(quantity, 'miktar');

      const [customer, requested] = await Promise.all([
        prisma.customer.findUnique({ where: { id: custId } }),
        prisma.product.findUnique({ where: { id: prodId }, include: { rack: true, warehouse: true } })
      ]);
      if (!customer || !requested) return sendProblem(res, 404, 'Kayıt Bulunamadı', 'Müşteri veya ürün bulunamadı.', req);
      if (whId && requested.warehouseId !== whId) return sendProblem(res, 400, 'Depo uyuşmuyor', 'Ürün seçilen depoya ait değil.', req);

      const insufficient = available => sendProblem(res, 400, 'Yetersiz stok', 'Yetersiz stok. Mevcut miktar: ' + available, req);
      let product = requested;
      if (!whId) {
        const rows = await prisma.product.findMany({ where: { sku: requested.sku, warehouse: { isHub: false } }, include: { rack: true, warehouse: true } });
        product = pickNearestSource(rows, customer, qty, distance);
        if (!product) return insufficient(Math.max(0, ...rows.map(row => row.quantity)));
      }
      const warehouse = product.warehouse;
      if (!warehouse || warehouse.isHub) return sendProblem(res, 400, 'Geçersiz Depo', 'Sipariş yalnızca ana depodan açılabilir.', req);
      const access = await checkWarehouseAccess(prisma, req.user, warehouse.id);
      if (!access.allowed) return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);

      const orderNumber = `ORD-2026-${Date.now().toString().slice(-9)}`;
      const totalWeight = Number(((product.weight || 2.0) * qty).toFixed(1));
      const items = [
        {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          quantity: qty,
          requiresCold: Boolean(product.requiresCold),
          weight: product.weight || 2.0,
          lotNumber: product.lotNumber || 'LOT-FEFO-01',
          rackCode: product.rack?.code || 'R-01-A',
          warehouseId: warehouse.id,
          warehouseName: warehouse.name
        }
      ];

      const result = await prisma.$transaction(async tx => {
        const stock = await tx.product.updateMany({
          where: { id: product.id, warehouseId: warehouse.id, quantity: { gte: qty } },
          data: { quantity: { decrement: qty } }
        });
        if (!stock.count) {
          const current = await tx.product.findUnique({ where: { id: product.id }, select: { quantity: true } });
          return { available: current?.quantity ?? 0 };
        }
        const simAt = simNow();
        const order = await tx.customerOrder.create({
          data: {
            orderNumber,
            customerId: customer.id,
            status: 'BEKLIYOR',
            workflowStage: 'SIPARIS_ALINDI',
            totalWeight,
            itemsJson: JSON.stringify(items),
            barcodeCode: `SKU-${orderNumber}`,
            promisedAt: new Date(Date.now() + 6 * 3600 * 1000),
            simAt,
            promisedSimAt: promiseFor({ customer, totalWeight, source: warehouse, itemsJson: JSON.stringify(items) }, null, simAt)
          },
          include: { customer: true }
        });
        const unitPrice = product.unitPrice || 150;
        await tx.stockMovement.create({ data: {
          productId: product.id, warehouseId: warehouse.id, type: 'OUT', quantity: qty,
          unitPrice, totalAmount: qty * unitPrice, lotNumber: product.lotNumber, expiryDate: product.expiryDate,
          reference: orderNumber, notes: customer.name + ' siparişi', performedBy: req.user.username
        } });
        await tx.auditLog.create({
          data: {
            action: 'YENI_MUSTERI_SIPARISI',
            details: `📦 ${customer.name} için ${orderNumber} nolu uçtan uca sipariş oluşturuldu (${qty} adet ${product.name}, ${totalWeight} kg).`
          }
        });
        return { order };
      });
      if (!result.order) return insufficient(result.available);
      const { order } = result;

      await customerNotification(order, 'SIPARIS_ALINDI', `${order.orderNumber} siparişiniz alındı.`);
      io.emit('data_changed');
      res.json(order);
    } catch (error) {
      return sendProblem(res, 400, 'Müşteri Siparişi Oluşturulamadı', error.message, req);
    }
  });

  app.post('/api/customer-orders/:id/advance-workflow', authenticateToken, async (req, res) => {
    try {
      const orderId = toPositiveInt(req.params.id, 'sipariş kimliği');
      const order = await prisma.customerOrder.findUnique({
        where: { id: orderId },
        include: { customer: true }
      });

      if (!order) return sendProblem(res, 404, 'Sipariş Bulunamadı', 'Sipariş kaydı mevcut değil.', req);

      const sourceWarehouseId = orderSourceId(order);
      if (sourceWarehouseId) {
        const access = await checkWarehouseAccess(prisma, req.user, sourceWarehouseId);
        if (!access.allowed) return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
      }
      const statusByStage = {
        'SIPARIS_ALINDI': 'BEKLIYOR',
        'TSP_TOPLAMA': 'TOPLANIYOR',
        'BIN_PACKING_3D': 'YUKLENDI',
        'VRP_DAGITIM': 'DAGITIMDA'
      };

      const nextStage = nextWorkflowStage(order.workflowStage, req.body.targetStage);
      if (nextStage === 'POD_TESLIM_EDILDI') {
        return sendProblem(res, 400, 'Teslimat Onayı Gerekli', 'Teslimat bu ekrandan kapatılamaz; araç varınca kapanır, imza sürücü ekranından alınır.', req);
      }
      const nextStatus = statusByStage[nextStage];

      let assignedVehicleId = order.assignedVehicleId;
      let promisedSimAt = order.promisedSimAt;
      let stepSummary = '';

      if (nextStage === 'TSP_TOPLAMA') {
        stepSummary = `Depo içi TSP toplama rotası FEFO (İlk Son Kullanma Tarihli) önceliğine göre oluşturuldu ve toplama başlatıldı.`;
      } else if (nextStage === 'BIN_PACKING_3D') {
        stepSummary = `Toplanan koliler (${order.totalWeight} kg) 3D Bin Packing algoritmasıyla dorse yerleşim planına eklendi.`;
      } else if (nextStage === 'VRP_DAGITIM') {
        const sourceWarehouse = sourceWarehouseId ? await prisma.warehouse.findUnique({ where: { id: sourceWarehouseId } }) : null;
        const droneMission = await tryLaunchDroneDelivery(order, sourceWarehouse);
        // Müşteri başka şehirdeyse: kamyon/uçakla aktarma merkezine, oradan drone ile
        const hubMission = droneMission ? null : await tryLaunchHubDelivery(order, sourceWarehouse);
        const vehicle = droneMission?.drone ?? hubMission?.vehicle;
        assignedVehicleId = vehicle?.id ?? null;
        if (!droneMission && !hubMission && order.simAt) promisedSimAt = promiseFor({ ...order, source: sourceWarehouse }, 'TRUCK', order.simAt);

        stepSummary = droneMission
          ? `🚁 Sipariş hafif ve yakın olduğu için ${vehicle.plate} drone'una atandı (${droneMission.distanceKm} km). Drone teslimat için havalandı.`
          : hubMission
            ? `🔁 Müşteri başka şehirde: sipariş ${hubMission.mode} (${vehicle.plate}) ile ${hubMission.hub.name} aktarma merkezine taşınıyor (${hubMission.distanceKm} km). Varışta drone ile teslim edilecek.`
            : 'Sipariş kamyon dağıtım kuyruğuna alındı.';
      }

      const updatedOrder = await prisma.customerOrder.update({
        where: { id: orderId },
        data: {
          workflowStage: nextStage,
          status: nextStatus,
          assignedVehicleId,
          promisedSimAt
        },
        include: { customer: true }
      });

      await prisma.auditLog.create({
        data: {
          action: `SIPARIS_AKISI_${nextStage}`,
          details: `🔄 [${updatedOrder.orderNumber || '#' + updatedOrder.id}] ${order.customer.name}: ${stepSummary}`
        }
      });

      if (nextStage === 'VRP_DAGITIM' && +promisedSimAt !== +order.promisedSimAt) {
        await customerNotification(updatedOrder, 'YOLA_CIKTI', `${order.orderNumber} siparişiniz kamyon dağıtım kuyruğuna alındı.`);
      }
      io.emit('data_changed');
      res.json({ success: true, order: updatedOrder, stepSummary });
    } catch (error) {
      return sendProblem(res, 400, 'Sipariş Aşaması İlerletilemedi', error.message, req);
    }
  });

  // =========================================================
  // 5. EKSİK CRUD İŞLEMLERİ (Ürün PUT, Araç CRUD, Depo CRUD, Kullanıcı CRUD)
  // =========================================================

  // Ürün Düzenleme (PUT /api/products/:id)
  app.put('/api/products/:id', authenticateToken, async (req, res) => {
    try {
      const id = toPositiveInt(req.params.id, 'ürün kimliği');
      const existing = await prisma.product.findUnique({ where: { id } });
      if (!existing) return sendProblem(res, 404, 'Ürün Bulunamadı', 'Güncellenecek ürün bulunamadı.', req);

      const access = await checkWarehouseAccess(prisma, req.user, existing.warehouseId);
      if (!access.allowed) {
        return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
      }

      const { name, sku, quantity, minQuantity, unitPrice, lotNumber, expiryDate, requiresCold, abcClass } = req.body;
      const qty = quantity !== undefined ? Number(quantity) : existing.quantity;
      const minQty = minQuantity !== undefined ? Number(minQuantity) : existing.minQuantity;

      if (!Number.isInteger(qty) || qty < 0 || !Number.isInteger(minQty) || minQty < 0) {
        return sendProblem(res, 400, 'Geçersiz Miktar', 'Stok ve kritik sınır negatif olmayan tam sayı olmalıdır.', req);
      }

      const updated = await prisma.product.update({
        where: { id },
        data: {
          name: name ? String(name).trim() : existing.name,
          sku: sku ? String(sku).trim() : existing.sku,
          quantity: qty,
          minQuantity: minQty,
          unitPrice: unitPrice !== undefined ? Number(unitPrice) : existing.unitPrice,
          lotNumber: lotNumber !== undefined ? String(lotNumber) : existing.lotNumber,
          expiryDate: expiryDate ? new Date(expiryDate) : existing.expiryDate,
          requiresCold: requiresCold !== undefined ? Boolean(requiresCold) : existing.requiresCold,
          abcClass: abcClass || existing.abcClass
        }
      });

      if (qty !== existing.quantity) {
        await prisma.stockMovement.create({
          data: {
            productId: id,
            warehouseId: existing.warehouseId,
            type: 'ADJUST',
            quantity: Math.abs(qty - existing.quantity),
            unitPrice: updated.unitPrice || 150,
            totalAmount: Math.abs(qty - existing.quantity) * (updated.unitPrice || 150),
            lotNumber: updated.lotNumber,
            expiryDate: updated.expiryDate,
            reference: `DUZENLEME-${id}`,
            notes: `Ürün düzenleme ile stok ${existing.quantity} -> ${qty} olarak güncellendi.`,
            performedBy: req.user.username
          }
        });
      }

      await prisma.auditLog.create({
        data: {
          action: 'URUN_GUNCELLENDI',
          details: `${updated.name} (SKU: ${updated.sku}) bilgileri güncellendi (Stok: ${updated.quantity}, Lot: ${updated.lotNumber || '-'}).`
        }
      });

      io.emit('data_changed');
      res.json(updated);
    } catch (error) {
      return sendProblem(res, 400, 'Ürün Güncellenemedi', error.message, req);
    }
  });

  // Araç Ekleme / Güncelleme / Silme
  app.post('/api/vehicles', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const { plate, driverName, type, capacity, latitude, longitude } = req.body;
      if (!plate || !driverName) {
        return sendProblem(res, 400, 'Eksik Araç Bilgisi', 'Plaka ve sürücü adı zorunludur.', req);
      }
      const vehicle = await prisma.vehicle.create({
        data: {
          plate: plate.trim().toUpperCase(),
          driverName: driverName.trim(),
          type: type || 'TRUCK',
          capacity: Number(capacity) || 5000,
          latitude: Number(latitude) || 41.0082,
          longitude: Number(longitude) || 28.9784,
          status: 'Boşta'
        }
      });
      io.emit('data_changed');
      res.json(vehicle);
    } catch (error) {
      return sendProblem(res, 400, 'Araç Eklenemedi', error.message, req);
    }
  });

  app.put('/api/vehicles/:id', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const id = toPositiveInt(req.params.id, 'araç kimliği');
      const { plate, driverName, type, capacity, status } = req.body;
      const updated = await prisma.vehicle.update({
        where: { id },
        data: {
          ...(plate ? { plate: plate.trim().toUpperCase() } : {}),
          ...(driverName ? { driverName: driverName.trim() } : {}),
          ...(type ? { type } : {}),
          ...(capacity !== undefined ? { capacity: Number(capacity) } : {}),
          ...(status ? { status } : {})
        }
      });
      io.emit('data_changed');
      res.json(updated);
    } catch (error) {
      return sendProblem(res, 400, 'Araç Güncellenemedi', error.message, req);
    }
  });

  app.delete('/api/vehicles/:id', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const id = toPositiveInt(req.params.id, 'araç kimliği');
      await prisma.delivery.deleteMany({ where: { vehicleId: id } });
      await prisma.vehicle.delete({ where: { id } });
      io.emit('data_changed');
      res.json({ success: true, message: 'Araç filodan silindi.' });
    } catch (error) {
      return sendProblem(res, 400, 'Araç Silinemedi', error.message, req);
    }
  });

  // Depo Ekleme / Güncelleme
  app.post('/api/warehouses', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const { name, latitude, longitude, capacity, fixedCost } = req.body;
      if (!name || latitude === undefined || longitude === undefined) {
        return sendProblem(res, 400, 'Eksik Depo Bilgisi', 'Depo adı ve koordinatları zorunludur.', req);
      }
      const wh = await prisma.warehouse.create({
        data: {
          name: name.trim(),
          latitude: Number(latitude),
          longitude: Number(longitude),
          capacity: Number(capacity) || 10000,
          fixedCost: Number(fixedCost) || 30000,
          isOpen: true
        }
      });
      io.emit('data_changed');
      res.json(wh);
    } catch (error) {
      return sendProblem(res, 400, 'Depo Eklenemedi', error.message, req);
    }
  });

  app.put('/api/warehouses/:id', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const id = toPositiveInt(req.params.id, 'depo kimliği');
      const { name, capacity, fixedCost, isOpen } = req.body;
      const wh = await prisma.warehouse.update({
        where: { id },
        data: {
          ...(name ? { name: name.trim() } : {}),
          ...(capacity !== undefined ? { capacity: Number(capacity) } : {}),
          ...(fixedCost !== undefined ? { fixedCost: Number(fixedCost) } : {}),
          ...(isOpen !== undefined ? { isOpen: Boolean(isOpen) } : {})
        }
      });
      io.emit('data_changed');
      res.json(wh);
    } catch (error) {
      return sendProblem(res, 400, 'Depo Güncellenemedi', error.message, req);
    }
  });

  // Kullanıcı ve Depo/Araç Yetki Yönetimi (RBAC & IDOR Yönetimi)
  app.get('/api/users', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const users = await prisma.user.findMany({
        select: {
          id: true,
          username: true,
          role: true,
          warehouseId: true,
          vehicleId: true,
          email: true,
          telegramChatId: true,
          createdAt: true
        },
        orderBy: { id: 'asc' }
      });
      res.json(users);
    } catch (error) {
      return sendProblem(res, 500, 'Kullanıcılar Alınamadı', error.message, req);
    }
  });

  app.post('/api/users', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const { username, password, role, warehouseId, vehicleId, email } = req.body;
      if (!username || typeof password !== 'string' || password.length < 8) {
        return sendProblem(res, 400, 'Geçersiz Kullanıcı Bilgisi', 'Kullanıcı adı ve en az 8 karakterli şifre zorunludur.', req);
      }
      const hashedPassword = await bcrypt.hash(password, 10);
      const user = await prisma.user.create({
        data: {
          username: username.trim(),
          password: hashedPassword,
          role: role || 'STAFF',
          warehouseId: warehouseId ? parseInt(warehouseId) : null,
          vehicleId: vehicleId ? parseInt(vehicleId) : null,
          email: email || null
        }
      });
      res.json({ id: user.id, username: user.username, role: user.role, warehouseId: user.warehouseId, vehicleId: user.vehicleId });
    } catch (error) {
      return sendProblem(res, 400, 'Kullanıcı Oluşturulamadı', error.message, req);
    }
  });

  app.post('/api/users/:id/password', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const id = toPositiveInt(req.params.id, 'kullanıcı kimliği');
      const password = req.body?.password;
      if (typeof password !== 'string' || password.length < 8) {
        return sendProblem(res, 400, 'Geçersiz Şifre', 'Şifre en az 8 karakter olmalıdır.', req);
      }
      const user = await prisma.user.update({ where: { id }, data: { password: await bcrypt.hash(password, 10) } });
      await prisma.auditLog.create({ data: { action: 'SIFRE_DEGISTI', details: `${user.username} kullanıcısının şifresi değiştirildi.` } });
      res.json({ success: true });
    } catch (error) {
      return sendProblem(res, 400, 'Şifre Değiştirilemedi', error.message, req);
    }
  });

  app.put('/api/users/:id', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const id = toPositiveInt(req.params.id, 'kullanıcı kimliği');
      const { role, warehouseId, vehicleId, email } = req.body;
      const updated = await prisma.user.update({
        where: { id },
        data: {
          ...(role ? { role } : {}),
          warehouseId: warehouseId ? parseInt(warehouseId) : null,
          vehicleId: vehicleId ? parseInt(vehicleId) : null,
          ...(email !== undefined ? { email } : {})
        }
      });
      res.json({ id: updated.id, username: updated.username, role: updated.role, warehouseId: updated.warehouseId, vehicleId: updated.vehicleId });
    } catch (error) {
      return sendProblem(res, 400, 'Kullanıcı Güncellenemedi', error.message, req);
    }
  });

  app.delete('/api/users/:id', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const id = toPositiveInt(req.params.id, 'kullanıcı kimliği');
      if (id === req.user.id) {
        return sendProblem(res, 400, 'İşlem Reddedildi', 'Kendi aktif yönetici hesabınızı silemezsiniz.', req);
      }
      await prisma.user.delete({ where: { id } });
      res.json({ success: true });
    } catch (error) {
      return sendProblem(res, 400, 'Kullanıcı Silinemedi', error.message, req);
    }
  });

  // =========================================================
  // 6. RAPORLAMA, TARİH FİLTRESİ VE KEYSET PAGINATION
  // =========================================================
  app.get('/api/logs/paginated', authenticateToken, async (req, res) => {
    try {
      const { cursor, limit = 25, action, startDate, endDate, search } = req.query;
      const take = Math.min(Math.max(parseInt(limit) || 25, 1), 200);

      const where = {};
      if (cursor) {
        where.id = { lt: parseInt(cursor) };
      }
      if (action && action !== 'ALL') {
        where.action = action;
      }
      if (startDate || endDate) {
        where.createdAt = {};
        if (startDate) where.createdAt.gte = new Date(startDate);
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          where.createdAt.lte = end;
        }
      }
      if (search && search.trim()) {
        where.details = { contains: search.trim() };
      }

      const logs = await prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        take
      });

      const nextCursor = logs.length === take ? logs[logs.length - 1].id : null;
      res.json({ items: logs, nextCursor });
    } catch (error) {
      return sendProblem(res, 500, 'Log Kayıtları Alınamadı', error.message, req);
    }
  });

  // =========================================================
  // 7. BİLDİRİM SİSTEMİ (E-POSTA & TELEGRAM)
  // =========================================================
  app.get('/api/notifications', authenticateToken, async (req, res) => {
    try {
      const logs = await prisma.notificationLog.findMany({
        orderBy: { id: 'desc' },
        take: 30
      });
      res.json(logs);
    } catch (error) {
      return sendProblem(res, 500, 'Bildirim Geçmişi Alınamadı', error.message, req);
    }
  });

  app.post('/api/notifications/test', authenticateToken, async (req, res) => {
    try {
      const { channel = 'TELEGRAM', recipient, subject, message } = req.body;
      const entry = await sendCriticalNotification(prisma, io, {
        channel,
        recipient: recipient || 'operasyon@moonborn.com',
        subject: subject || 'MoonBorn Lojistik Kritik Stok & SKT Bildirim Testi',
        message: message || 'Sistem üzerindeki kritik stok ve yaklaşan SKT uyarıları aktif olarak izlenmektedir.'
      });
      res.json({ success: true, notification: entry });
    } catch (error) {
      return sendProblem(res, 400, 'Bildirim Gönderilemedi', error.message, req);
    }
  });

  app.post('/api/returns', authenticateToken, async (req, res) => {
    try {
      const orderId = toPositiveInt(req.body.orderId, 'sipariş');
      const reason = String(req.body.reason || '').trim();
      const order = await prisma.customerOrder.findUnique({ where: { id: orderId }, include: { customer: true } });
      if (!order || order.status !== 'TESLIM_EDILDI') return sendProblem(res, 400, 'İade açılamadı', 'Yalnızca teslim edilmiş siparişler için iade talebi açılabilir.', req);
      const open = await prisma.returnRequest.findFirst({ where: { orderId, status: { not: 'IPTAL' } } });
      if (open) return sendProblem(res, 400, 'İade açılamadı', 'Bu sipariş için zaten açık bir iade talebi var.', req);
      let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {}
      const warehouseId = Number(items[0]?.warehouseId);
      const returnWarehouse = warehouseId ? await prisma.warehouse.findUnique({ where: { id: warehouseId }, select: { id: true, isHub: true } }) : null;
      if (!returnWarehouse || returnWarehouse.isHub) return sendProblem(res, 400, 'İade açılamadı', 'Sipariş çıkış deposu bulunamadı.', req);
      const totalWeight = Number(order.totalWeight || items.reduce((s, i) => s + Number(i.quantity ?? i.qty ?? 0) * Number(i.weight || 0), 0));
      const returnNumber = `RET-2026-${String(Date.now()).slice(-6)}`;
      const request = await prisma.returnRequest.create({ data: { returnNumber, orderId, customerId: order.customerId, warehouseId, itemsJson: JSON.stringify(items), totalWeight, reason: reason || 'Müşteri iadesi', simAt: simNow() } });
      const message = `${returnNumber} iade talebiniz alındı.`;
      await prisma.notificationLog.create({ data: { channel: 'SMS', recipient: order.customer.name, subject: 'IADE_TALEBI', message, status: 'SIMULATED', orderId, simAt: simNow() } });
      await prisma.auditLog.create({ data: { action: 'IADE_TALEBI', details: `${order.orderNumber || orderId} için ${returnNumber} iade talebi açıldı.` } });
      io.emit('customer_notification', { orderNumber: order.orderNumber, customerName: order.customer.name, type: 'IADE_TALEBI', message }); io.emit('return_changed'); io.emit('data_changed');
      res.json(request);
    } catch (error) { return sendProblem(res, 400, 'İade açılamadı', error.message, req); }
  });

  app.get('/api/returns', authenticateToken, async (req, res) => {
    try {
      const rows = await prisma.returnRequest.findMany({ orderBy: { id: 'desc' } });
      const ids = [...new Set(rows.flatMap(r => [r.customerId, r.warehouseId, r.receivedWarehouseId, r.vehicleId].filter(Boolean)))];
      const [customers, warehouses, vehicles, orders] = await Promise.all([prisma.customer.findMany({ where: { id: { in: rows.map(r => r.customerId) } } }), prisma.warehouse.findMany({ where: { id: { in: rows.flatMap(r => [r.warehouseId, r.receivedWarehouseId].filter(Boolean)) } } }), prisma.vehicle.findMany({ where: { id: { in: rows.map(r => r.vehicleId).filter(Boolean) } } }), prisma.customerOrder.findMany({ where: { id: { in: rows.map(r => r.orderId) } }, select: { id: true, orderNumber: true } })]);
      const cm = new Map(customers.map(x => [x.id, x.name])), wm = new Map(warehouses.map(x => [x.id, x.name])), vm = new Map(vehicles.map(x => [x.id, x.plate])), om = new Map(orders.map(x => [x.id, x.orderNumber]));
      res.json(rows.map(r => ({ id: r.id, returnNumber: r.returnNumber, orderNumber: om.get(r.orderId), customerName: cm.get(r.customerId), warehouseName: wm.get(r.warehouseId), receivedWarehouseName: wm.get(r.receivedWarehouseId) || null, reason: r.reason, status: r.status, isAuto: r.isAuto, vehiclePlate: vm.get(r.vehicleId) || null, totalWeight: r.totalWeight, itemsJson: r.itemsJson, createdAt: r.createdAt, pickedUpAt: r.pickedUpAt, receivedAt: r.receivedAt })));
    } catch (error) { return sendProblem(res, 500, 'İadeler alınamadı', error.message, req); }
  });

  app.post('/api/returns/:id/cancel', authenticateToken, async (req, res) => {
    try { const id = toPositiveInt(req.params.id, 'iade'); const result = await prisma.returnRequest.updateMany({ where: { id, status: 'TALEP' }, data: { status: 'IPTAL' } }); if (!result.count) return sendProblem(res, 400, 'İade iptal edilemedi', 'İade yalnızca TALEP durumundayken iptal edilebilir.', req); io.emit('return_changed'); io.emit('data_changed'); res.json({ success: true }); }
    catch (error) { return sendProblem(res, 400, 'İade iptal edilemedi', error.message, req); }
  });
}

module.exports = {
  sendProblem,
  checkWarehouseAccess,
  sendCriticalNotification,
  ensureEnterpriseSeed,
  registerEnterpriseRoutes,
  receivePurchaseOrder
};

