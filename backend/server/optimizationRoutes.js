// Yapay zekâ servisini kullanan optimizasyon uçları

const { ensureRacks, buildPickItems, parseOrderItems } = require('./picking');

function buildOrdersBySku(items) {
  const ordersBySku = {};
  for (const item of items) {
    if (!item.sku) continue;
    const prev = ordersBySku[item.sku] || [];
    ordersBySku[item.sku] = [...new Set([...prev, ...item.orderNumbers])];
  }
  return ordersBySku;
}

function register(ctx) {
  const { app, prisma, AI_SERVICE_URL, authenticateToken } = ctx;

  // ==========================================
  // OPTİMİZASYON VE DİJİTAL İKİZ ROUTE'LARI
  // ==========================================

  // FAZ 2: WLP (Warehouse Location Problem)
  app.get('/api/optimization/wlp', async (req, res) => {
    try {
      const { onlyActive } = req.query;
      // Varsayılan olarak sadece açık/faal ana depoları kullanır (dağıtım merkezleri stok barındırmaz)
      const whereClause = onlyActive === 'false' ? { isHub: false } : { isOpen: true, isHub: false };
      const warehouses = await prisma.warehouse.findMany({ where: whereClause });
      const customers = await prisma.customer.findMany();

      if (warehouses.length === 0 || customers.length === 0) {
        return res.status(400).json({ error: 'Veritabanında yeterli aktif depo veya müşteri kaydı yok.' });
      }

      const payload = {
        warehouses: warehouses.map(w => ({
          id: w.id,
          name: w.name,
          latitude: w.latitude,
          longitude: w.longitude,
          // Günlük lojistik bazında sabit işletme maliyeti (denklemin tek bir uzak depoya kilitlenmemesi için)
          fixedCost: Math.round((w.fixedCost || 24000.0) / 30),
          capacity: w.capacity || 15000.0
        })),
        customers: customers.map(c => ({
          id: c.id,
          name: c.name,
          latitude: c.latitude,
          longitude: c.longitude,
          demand: c.demand || 100.0
        })),
        costPerKmPerKg: 0.012
      };

      const aiRes = await fetch(AI_SERVICE_URL + '/api/optimize/wlp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000)
      });

      if (!aiRes.ok) {
        const err = await aiRes.json();
        return res.status(500).json({ error: err.detail || 'WLP optimizasyonu çözülemedi.' });
      }

      const result = await aiRes.json();
      res.json(result);
    } catch (error) {
      console.error('WLP Route Hatası:', error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // FAZ 3: Depo İçi Sipariş Toplama (2-Opt TSP)
  app.get('/api/optimization/picking-tsp/:orderId', async (req, res) => {
    try {
      const orderId = parseInt(req.params.orderId, 10);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ error: 'Geçersiz sipariş kimliği.' });
      }

      const order = await prisma.customerOrder.findUnique({
        where: { id: orderId },
        include: { customer: true }
      });

      if (!order) return res.status(404).json({ error: 'Sipariş bulunamadı.' });

      const rawItems = parseOrderItems(order.itemsJson);
      if (rawItems.length === 0) {
        return res.status(422).json({ error: 'Siparişte ürün yok.' });
      }

      const productIds = [
        ...new Set(
          rawItems
            .map(it =>
              it?.productId !== null && it?.productId !== undefined && it?.productId !== ''
                ? Number(it.productId)
                : NaN
            )
            .filter(id => Number.isInteger(id) && id > 0)
        )
      ];
      const legacySkus = [
        ...new Set(
          rawItems
            .filter(
              it =>
                it &&
                (it.productId === null || it.productId === undefined || it.productId === '') &&
                it.sku
            )
            .map(it => String(it.sku))
        )
      ];

      const warehouseIds = new Set(
        rawItems
          .map(it => Number(it?.warehouseId))
          .filter(id => Number.isInteger(id) && id > 0)
      );

      if (productIds.length > 0 || (warehouseIds.size === 0 && legacySkus.length > 0)) {
        const preliminary = await prisma.product.findMany({
          where: {
            OR: [
              ...(productIds.length ? [{ id: { in: productIds } }] : []),
              ...(warehouseIds.size === 0 && legacySkus.length ? [{ sku: { in: legacySkus } }] : [])
            ]
          },
          select: { warehouseId: true }
        });
        for (const p of preliminary) {
          if (Number.isInteger(p.warehouseId) && p.warehouseId > 0) {
            warehouseIds.add(p.warehouseId);
          }
        }
      }

      for (const whId of warehouseIds) {
        await ensureRacks(prisma, whId);
      }

      const products =
        productIds.length > 0 || legacySkus.length > 0
          ? await prisma.product.findMany({
              where: {
                OR: [
                  ...(productIds.length ? [{ id: { in: productIds } }] : []),
                  ...(legacySkus.length ? [{ sku: { in: legacySkus } }] : [])
                ]
              },
              include: {
                rack: {
                  include: {
                    zone: {
                      include: { warehouse: true }
                    }
                  }
                }
              }
            })
          : [];

      const productsById = new Map(products.map(p => [p.id, p]));
      const productsBySku = new Map();
      const skuCounts = new Map();
      for (const p of products) {
        productsBySku.set(`${p.sku}::${p.warehouseId}`, p);
        skuCounts.set(p.sku, (skuCounts.get(p.sku) || 0) + 1);
      }
      for (const p of products) {
        if (skuCounts.get(p.sku) === 1) {
          productsBySku.set(p.sku, p);
        }
      }

      const { items, missing } = buildPickItems([order], productsById, productsBySku);
      if (items.length === 0) {
        return res.status(422).json({ error: 'Bu siparişteki ürünlerin rafı tanımlı değil.' });
      }

      const payload = {
        startPoint: { posX: 0.0, posY: 0.0 },
        items: items.map(it => ({
          sku: it.sku,
          name: it.name,
          rackCode: it.rackCode,
          posX: it.posX,
          posY: it.posY,
          qty: it.qty
        }))
      };

      const aiRes = await fetch(AI_SERVICE_URL + '/api/optimize/picking-tsp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000)
      });

      if (!aiRes.ok) {
        const err = await aiRes.json();
        return res.status(500).json({ error: err.detail || 'Toplama TSP optimizasyonu yapılamadı.' });
      }

      const result = await aiRes.json();

      const firstProduct = productsById.get(items[0].productId);
      const rackWarehouse = firstProduct?.rack?.zone?.warehouse || null;
      const rawWhId = Number(rawItems[0]?.warehouseId);
      const warehouseId =
        rackWarehouse?.id ?? (Number.isInteger(rawWhId) && rawWhId > 0 ? rawWhId : null);
      const warehouseName = rackWarehouse?.name ?? rawItems[0]?.warehouseName ?? null;
      const ordersBySku = buildOrdersBySku(items);

      res.json({ order, result, warehouseId, warehouseName, missing, ordersBySku });
    } catch (error) {
      console.error('Picking TSP Hatası:', error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // FAZ 3: Depo Bazlı Toplu Sipariş Toplama (Dalga / Wave TSP)
  app.get('/api/optimization/picking-wave/:warehouseId', async (req, res) => {
    try {
      const whId = parseInt(req.params.warehouseId, 10);
      if (!Number.isInteger(whId) || whId <= 0) {
        return res.status(400).json({ error: 'Geçersiz depo kimliği.' });
      }

      const warehouse = await prisma.warehouse.findUnique({ where: { id: whId } });
      if (!warehouse) {
        return res.status(404).json({ error: 'Depo bulunamadı.' });
      }

      await ensureRacks(prisma, whId);

      const pendingOrders = await prisma.customerOrder.findMany({
        where: { status: 'BEKLIYOR' },
        include: { customer: true },
        orderBy: { id: 'asc' }
      });

      const waveOrders = pendingOrders.filter(order => {
        const raw = parseOrderItems(order.itemsJson);
        return raw.length > 0 && Number(raw[0]?.warehouseId) === whId;
      });

      if (waveOrders.length === 0) {
        return res.status(404).json({ error: 'Bu depoda toplanacak sipariş yok.' });
      }

      const referencedIds = [
        ...new Set(
          waveOrders
            .flatMap(order => parseOrderItems(order.itemsJson))
            .map(it =>
              it?.productId !== null && it?.productId !== undefined && it?.productId !== ''
                ? Number(it.productId)
                : NaN
            )
            .filter(id => Number.isInteger(id) && id > 0)
        )
      ];

      const products = await prisma.product.findMany({
        where: {
          OR: [
            { warehouseId: whId },
            ...(referencedIds.length ? [{ id: { in: referencedIds } }] : [])
          ]
        },
        include: {
          rack: {
            include: {
              zone: {
                include: { warehouse: true }
              }
            }
          }
        }
      });

      const productsById = new Map(products.map(p => [p.id, p]));
      const productsBySku = new Map();
      for (const p of products) {
        productsBySku.set(`${p.sku}::${p.warehouseId}`, p);
        if (p.warehouseId === whId) {
          productsBySku.set(p.sku, p);
        }
      }

      const { items, missing } = buildPickItems(waveOrders, productsById, productsBySku);
      if (items.length === 0) {
        if (missing.length > 0) {
          return res.status(422).json({ error: 'Bu siparişteki ürünlerin rafı tanımlı değil.' });
        }
        return res.status(404).json({ error: 'Bu depoda toplanacak sipariş yok.' });
      }

      const payload = {
        startPoint: { posX: 0.0, posY: 0.0 },
        items: items.map(it => ({
          sku: it.sku,
          name: it.name,
          rackCode: it.rackCode,
          posX: it.posX,
          posY: it.posY,
          qty: it.qty
        }))
      };

      const aiRes = await fetch(AI_SERVICE_URL + '/api/optimize/picking-tsp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000)
      });

      if (!aiRes.ok) {
        const err = await aiRes.json();
        return res.status(500).json({ error: err.detail || 'Toplama TSP optimizasyonu yapılamadı.' });
      }

      const result = await aiRes.json();
      const ordersBySku = buildOrdersBySku(items);

      res.json({
        orders: waveOrders.map(order => ({
          id: order.id,
          orderNumber: order.orderNumber,
          customerName: order.customer?.name || null
        })),
        result,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        missing,
        ordersBySku
      });
    } catch (error) {
      console.error('Picking Wave Hatası:', error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // FAZ 4: Dağıtım Rotalama (CVRP)
  app.get('/api/optimization/vrp', async (req, res) => {
    try {
      const depotId = req.query.depotId ? parseInt(req.query.depotId) : null;
      const depot = depotId 
        ? await prisma.warehouse.findUnique({ where: { id: depotId } })
        : await prisma.warehouse.findFirst({ where: { isOpen: true, isHub: false } });
      const vehicles = await prisma.vehicle.findMany({ where: { type: { notIn: ['DRONE', 'PLANE'] } } }); // CVRP karayolu dağıtımıdır; drone ve uçak hariç
      const customers = await prisma.customer.findMany();

      if (!depot || vehicles.length === 0 || customers.length === 0) {
        return res.status(400).json({ error: 'Rotalama için yeterli açık depo, araç veya müşteri yok.' });
      }

      const payload = {
        depot: {
          id: depot.id,
          name: depot.name,
          latitude: depot.latitude,
          longitude: depot.longitude
        },
        vehicles: vehicles.map(v => ({
          id: v.id,
          plate: v.plate,
          capacity: v.capacity || 5000.0
        })),
        customers: customers.map(c => ({
          id: c.id,
          name: c.name,
          latitude: c.latitude,
          longitude: c.longitude,
          demand: c.demand || 50.0,
          timeWindowStart: c.windowStart ?? null,
          timeWindowEnd: c.windowEnd ?? null
        }))
      };

      const aiRes = await fetch(AI_SERVICE_URL + '/api/optimize/vrp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000)
      });

      if (!aiRes.ok) {
        const err = await aiRes.json();
        return res.status(500).json({ error: err.detail || 'CVRP rotalama çözülemedi.' });
      }

      const result = await aiRes.json();

      // Rota segmentlerini gerçek cadde/otoyol geometrisi ile zenginleştir (OSRM)
      if (result.routes && result.routes.length > 0) {
        for (const route of result.routes) {
          if (route.stops && route.stops.length > 1) {
            try {
              const coordsStr = route.stops.map(s => `${s.longitude},${s.latitude}`).join(';');
              const osrmUrl = `http://router.project-osrm.org/route/v1/driving/${coordsStr}?geometries=geojson&overview=full`;
              const osrmRes = await fetch(osrmUrl, {
                signal: AbortSignal.timeout(5000),
                headers: { 'User-Agent': 'LojistikDepo/2.0' }
              });
              if (osrmRes.ok) {
                const osrmData = await osrmRes.json();
                if (osrmData.routes && osrmData.routes.length > 0) {
                  route.geometry = osrmData.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
                }
              }
            } catch {
              // OSRM yanıt vermezse varsayılan durak koordinatları kullanılır
            }
          }
        }
      }

      res.json({
        ...result,
        depot: {
          id: depot.id,
          name: depot.name,
          latitude: depot.latitude,
          longitude: depot.longitude
        }
      });
    } catch (error) {
      console.error('VRP Hatası:', error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // FAZ 5: Dijital İkiz What-If Simülasyonu (Yetkilendirilmiş)
  app.post('/api/digital-twin/simulate', authenticateToken, async (req, res) => {
    try {
      const aiRes = await fetch(AI_SERVICE_URL + '/api/digital-twin/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(5000)
      });

      if (!aiRes.ok) {
        const err = await aiRes.json();
        return res.status(500).json({ error: err.detail || 'Simülasyon çalıştırılamadı.' });
      }

      const result = await aiRes.json();
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post('/api/optimization/bin-packing-3d', async (req, res) => {
    try {
      const aiRes = await fetch(AI_SERVICE_URL + '/api/optimize/bin-packing-3d', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(15000)
      });

      if (!aiRes.ok) {
        const err = await aiRes.json();
        return res.status(500).json({ error: err.detail || '3D Bin Packing optimizasyonu çözülemedi.' });
      }

      const result = await aiRes.json();
      res.json(result);
    } catch (error) {
      console.error('Bin Packing 3D Hatası:', error.message);
      res.status(500).json({ error: error.message });
    }
  });
}

module.exports = { register };
