// Yapay zekâ servisini kullanan optimizasyon uçları

function register(ctx) {
  const { app, prisma, AI_SERVICE_URL, authenticateToken } = ctx;

  // ==========================================
  // OPTİMİZASYON VE DİJİTAL İKİZ ROUTE'LARI
  // ==========================================

  // FAZ 2: WLP (Warehouse Location Problem)
  app.get('/api/optimization/wlp', async (req, res) => {
    try {
      const { onlyActive } = req.query;
      // Varsayılan olarak sadece açık/faal depoları kullanır (böylece olmayan/kapalı depolardan aktarma yapılamaz)
      const whereClause = onlyActive === 'false' ? {} : { isOpen: true };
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
      const orderId = parseInt(req.params.orderId);
      const order = await prisma.customerOrder.findUnique({
        where: { id: orderId },
        include: { customer: true }
      });

      if (!order) return res.status(404).json({ error: 'Sipariş bulunamadı.' });

      let items = [];
      if (order.itemsJson) {
        items = JSON.parse(order.itemsJson);
      } else {
        const productsWithRack = await prisma.product.findMany({
          where: { rackId: { not: null } },
          include: { rack: true },
          take: 5
        });
        items = productsWithRack.map(p => ({
          sku: p.sku,
          name: p.name,
          rackCode: p.rack.code,
          posX: p.rack.posX,
          posY: p.rack.posY,
          qty: 1
        }));
      }

      const payload = {
        startPoint: { posX: 0.0, posY: 0.0 },
        items: items.map(it => ({
          sku: it.sku,
          name: it.name,
          rackCode: it.rackCode || 'R-01',
          posX: it.posX || 2.0,
          posY: it.posY || 2.0,
          qty: it.qty || 1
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

      let warehouseId = null;
      let warehouseName = null;
      if (items.length > 0 && items[0].warehouseId) {
        warehouseId = items[0].warehouseId;
        warehouseName = items[0].warehouseName;
      } else if (items.length > 0 && items[0].rackCode) {
        const rack = await prisma.rack.findFirst({
          where: { code: items[0].rackCode },
          include: { zone: { include: { warehouse: true } } }
        });
        if (rack?.zone?.warehouse) {
          warehouseId = rack.zone.warehouse.id;
          warehouseName = rack.zone.warehouse.name;
        }
      }

      res.json({ order, result, warehouseId, warehouseName });
    } catch (error) {
      console.error('Picking TSP Hatası:', error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // FAZ 4: Dağıtım Rotalama (CVRP)
  app.get('/api/optimization/vrp', async (req, res) => {
    try {
      const depotId = req.query.depotId ? parseInt(req.query.depotId) : null;
      const depot = depotId 
        ? await prisma.warehouse.findUnique({ where: { id: depotId } })
        : await prisma.warehouse.findFirst({ where: { isOpen: true } });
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
          demand: c.demand || 50.0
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
