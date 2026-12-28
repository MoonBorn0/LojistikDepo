// Depolar arası transfer

const { sendProblem, checkWarehouseAccess } = require('../enterpriseRoutes');

function register(ctx) {
  const {
    app, prisma, io, DRIVER_MAX_DAILY_H, TRUCK_AVG_SPEED_KMH, TRUCK_REACH_KM, VAN_FUEL_L_PER_KM, calculateHaversineDistance,
    interpolateCoordinates, isTruck, hoursText, toPositiveInt, authenticateToken, simNow,
    getRoadRouteAvoiding, coldProductError
  } = ctx;

  Object.assign(ctx, { executeTransfer, computeLegRoute, executeMultiStopTransfer });

  // REUSABLE CORE TRANSFER İŞ MANTIĞI (Hem API Uç Noktası Hem Otonom YZ Tarafından Çağrılır)
  async function executeTransfer({ fromWarehouseId, toWarehouseId, productId, quantity, vehicleId }) {
    const fromId = toPositiveInt(fromWarehouseId, 'kaynak depo');
    const toId = toPositiveInt(toWarehouseId, 'hedef depo');
    const prodId = toPositiveInt(productId, 'ürün');
    const vehId = toPositiveInt(vehicleId, 'araç');
    const qty = toPositiveInt(quantity, 'miktar');

    if (fromId === toId) {
      throw new Error('Kaynak ve hedef depo aynı olamaz.');
    }

    const [source, target, vehicle, productToTransfer] = await Promise.all([
      prisma.warehouse.findUnique({ where: { id: fromId } }),
      prisma.warehouse.findUnique({ where: { id: toId } }),
      prisma.vehicle.findUnique({ where: { id: vehId } }),
      prisma.product.findUnique({ where: { id: prodId } })
    ]);

    if (!source || !target || !vehicle || !productToTransfer) {
      throw new Error('Gerekli transfer kaydı bulunamadı.');
    }
    if (source.isHub || target.isHub) {
      throw new Error('Dağıtım merkezleri stok barındırmaz; transfer yalnızca ana depolar arasında yapılabilir.');
    }
    if (productToTransfer.warehouseId !== source.id) {
      throw new Error('Seçilen ürün kaynak depoya ait değil.');
    }
    if (vehicle.type === 'DRONE' || vehicle.type === 'VAN') {
      throw new Error('Drone ve transit araçlar depolar arası transferde kullanılamaz; yalnızca şehir içi müşteri teslimatı yapar.');
    }
    if (vehicle.type === 'TRUCK') assertTruckInReach(vehicle, source);
    if (productToTransfer.requiresCold && !vehicle.refrigerated) throw coldProductError(productToTransfer.name);
    if (vehicle.status !== 'Boşta') {
      if (isTruck(vehicle) && vehicle.status === 'Dinleniyor') {
        throw Object.assign(new Error(`${vehicle.driverName || 'Sürücü'} günlük dinlenmede; kalan ${hoursText(vehicle.restRemainingH)} saat.`), { title: 'Sürücü dinlenmede' });
      }
      throw new Error(`${vehicle.plate} plakalı araç şu an müsait değil (Durum: ${vehicle.status}).`);
    }
    if (productToTransfer.quantity < qty) {
      throw new Error('Yetersiz stok!');
    }

    const totalWeight = (productToTransfer.weight || 2.0) * qty;
    if (totalWeight > (vehicle.capacity || 5000.0)) {
      throw new Error(`Kapasite Aşıldı! Araç kapasitesi: ${vehicle.capacity} kg, Toplam yük: ${totalWeight} kg.`);
    }

    // Rota hesabı ağ çağrısı içerdiği için transaction DIŞINDA yapılır (kilit süresini kısa tutmak için)
    let coordinates = [];
    let distanceKm = 0;
    let fuelLiters = 0;
    let fuelCost = 0;

    if (vehicle.type === 'PLANE') {
      distanceKm = calculateHaversineDistance(source.latitude, source.longitude, target.latitude, target.longitude).toFixed(2);
      fuelLiters = (distanceKm * 4.5).toFixed(2);
      fuelCost = Math.round(fuelLiters * 42.50).toLocaleString('tr-TR');
      coordinates = interpolateCoordinates(source, target, 150);
    } else {
      const roadRoute = await getRoadRouteAvoiding(source, target);
      coordinates = roadRoute.coordinates;
      distanceKm = roadRoute.distanceKm;

      const totalVehicleWeight = (vehicle.emptyWeight || 8000.0) + totalWeight;
      const baseFuelPerKm = 0.35;
      const extraWeightTons = Math.max(0, (totalVehicleWeight - 8000) / 1000);
      const finalFuelPerKm = baseFuelPerKm + (extraWeightTons * 0.02);
      fuelLiters = (distanceKm * finalFuelPerKm).toFixed(2);
      fuelCost = Math.round(fuelLiters * 42.50).toLocaleString('tr-TR');
    }

    const totalSteps = vehicle.type === 'PLANE' ? 90 : 300;
    const pointsPerStep = Math.max(1, Math.floor(coordinates.length / totalSteps));
    const numericFuelCost = Math.round(Number(fuelLiters) * 42.50);
    const numericDistanceKm = Number(distanceKm) || 0;
    const promisedAt = new Date(Date.now() + (vehicle.type === 'PLANE' ? 2 : 5) * 3600 * 1000);
    const tripHours = vehicle.type === 'TRUCK' ? numericDistanceKm / TRUCK_AVG_SPEED_KMH : 0;
    const remainingDaily = Math.max(0, DRIVER_MAX_DAILY_H - Number(vehicle.drivingHours || 0));
    const warning = vehicle.type === 'TRUCK' && tripHours > remainingDaily
      ? `Sefer yaklaşık ${hoursText(tripHours)} saat sürüş; sürücünün bugün ${hoursText(remainingDaily)} saati kaldı. Yolda günlük dinlenme verecek.`
      : undefined;

    // ATOMİK İŞLEM: Araç rezervasyonu + stok düşümü + stok hareket defteri + teslimat kaydı
    await prisma.$transaction(async (tx) => {
      const vehicleClaim = await tx.vehicle.updateMany({
        where: { id: vehicle.id, status: 'Boşta' },
        data: { latitude: source.latitude, longitude: source.longitude, status: 'Transferde' }
      });
      if (vehicleClaim.count === 0) {
        throw new Error(`${vehicle.plate} plakalı araç az önce başka bir transfere atandı.`);
      }

      const stockUpdate = await tx.product.updateMany({
        where: { id: productToTransfer.id, quantity: { gte: qty } },
        data: { quantity: { decrement: qty } }
      });
      if (stockUpdate.count === 0) {
        throw new Error('Yetersiz stok! (Stok, işlem sırasında başka bir hareketle azaldı.)');
      }

      await tx.stockMovement.create({
        data: {
          productId: productToTransfer.id,
          warehouseId: source.id,
          type: 'TRANSFER_OUT',
          quantity: qty,
          unitPrice: productToTransfer.unitPrice || 150,
          totalAmount: qty * (productToTransfer.unitPrice || 150),
          lotNumber: productToTransfer.lotNumber,
          expiryDate: productToTransfer.expiryDate,
          reference: `TRF-${source.id}-${target.id}-${Date.now().toString().slice(-4)}`,
          notes: `${source.name} -> ${target.name} transfer çıkışı (${vehicle.plate})`,
          performedBy: vehicle.driverName
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'TRANSFER_BASLADI',
          details: `${qty} adet ürün ${source.name} deposundan ${target.name} deposuna yola çıktı. Şoför: ${vehicle.driverName} | Rota: ${distanceKm} km, Yakıt: ${fuelLiters} L, Tahmini Maliyet: ₺${fuelCost}`
        }
      });

      await tx.delivery.create({
        data: {
          vehicleId: vehicle.id,
          warehouseId: target.id,
          sourceId: source.id,
          productId: productToTransfer.id,
          quantity: qty,
          fuelCost: numericFuelCost,
          distanceKm: numericDistanceKm,
          promisedAt,
          promisedSimAt: new Date(simNow().getTime() + (vehicle.type === 'PLANE' ? 2 : 5) * 3600000),
          status: 'Yolda',
          routeJson: JSON.stringify(coordinates),
          currentStep: 0,
          totalSteps: coordinates.length - 1,
          pointsPerStep: pointsPerStep,
          isFlight: vehicle.type === 'PLANE'
        }
      });
    });

    // Yalnızca commit başarılı olduktan sonra istemcilere yayın yap
    const routeLatLons = coordinates.map(c => [c[1], c[0]]);
    io.emit('route_started', { vehicleId: vehicle.id, route: routeLatLons, isFlight: vehicle.type === 'PLANE' });
    io.emit('data_changed');

    return { message: 'Transfer başlatıldı, araç yola çıktı!', vehicleId: vehicle.id, distanceKm, fuelLiters, fuelCost, ...(warning ? { warning } : {}) };
  }

  // Bir etabın (iki nokta arası) rotasını ve yakıtını hesaplar. Yakıt, o etapta araçta kalan yüke göre hesaplanır.
  async function computeLegRoute(vehicle, from, to, cargoWeight) {
    if (vehicle.type === 'PLANE') {
      const distanceKm = Number(calculateHaversineDistance(from.latitude, from.longitude, to.latitude, to.longitude).toFixed(2));
      const fuelLiters = Number((distanceKm * 4.5).toFixed(2));
      return { coordinates: interpolateCoordinates(from, to, 150), distanceKm, fuelLiters };
    }
    // Aynı müşteriye giden ardışık duraklar: yol servisi aynı nokta için anlamsız mesafe döndürebiliyor
    if (calculateHaversineDistance(from.latitude, from.longitude, to.latitude, to.longitude) < 0.05) {
      return { coordinates: [[from.longitude, from.latitude], [to.longitude, to.latitude]], distanceKm: 0, fuelLiters: 0 };
    }
    const roadRoute = await getRoadRouteAvoiding(from, to);
    const distanceKm = Number(roadRoute.distanceKm) || 0;
    if (vehicle.type === 'VAN') {
      const fuelLiters = Number((distanceKm * VAN_FUEL_L_PER_KM).toFixed(2));
      return { coordinates: roadRoute.coordinates, distanceKm, fuelLiters };
    }
    const totalVehicleWeight = (vehicle.emptyWeight || 8000.0) + cargoWeight;
    const extraWeightTons = Math.max(0, (totalVehicleWeight - 8000) / 1000);
    const fuelLiters = Number((distanceKm * (0.35 + extraWeightTons * 0.02)).toFixed(2));
    return { coordinates: roadRoute.coordinates, distanceKm, fuelLiters };
  }

  // DURAKLI TRANSFER: Araç kaynak depodan yüklenir, sırayla her durağa uğrayıp o durağın yükünü bırakır.
  // Her durak ayrı bir Delivery (etap) kaydıdır: ilk etap 'Yolda', diğerleri 'Sırada' bekler.
  async function executeMultiStopTransfer({ fromWarehouseId, vehicleId, stops }) {
    const fromId = toPositiveInt(fromWarehouseId, 'kaynak depo');
    const vehId = toPositiveInt(vehicleId, 'araç');
    if (!Array.isArray(stops) || stops.length === 0) {
      throw new Error('En az bir durak girilmelidir.');
    }
    if (stops.length > 10) {
      throw new Error('Bir seferde en fazla 10 durak olabilir.');
    }

    const parsedStops = stops.map((s, i) => ({
      warehouseId: toPositiveInt(s.warehouseId, `${i + 1}. durak deposu`),
      productId: toPositiveInt(s.productId, `${i + 1}. durak ürünü`),
      quantity: toPositiveInt(s.quantity, `${i + 1}. durak miktarı`)
    }));

    const [source, vehicle] = await Promise.all([
      prisma.warehouse.findUnique({ where: { id: fromId } }),
      prisma.vehicle.findUnique({ where: { id: vehId } })
    ]);
    if (!source || !vehicle) throw new Error('Kaynak depo veya araç bulunamadı.');
    if (source.isHub) {
      throw new Error('Dağıtım merkezleri stok barındırmaz; transfer çıkışı yalnızca ana depolardan yapılabilir.');
    }
    if (vehicle.type === 'DRONE' || vehicle.type === 'VAN') {
      throw new Error('Drone ve transit araçlar depolar arası transferde kullanılamaz; yalnızca şehir içi müşteri teslimatı yapar.');
    }
    if (vehicle.type === 'TRUCK') assertTruckInReach(vehicle, source);
    if (vehicle.status !== 'Boşta') {
      if (isTruck(vehicle) && vehicle.status === 'Dinleniyor') {
        throw Object.assign(new Error(`${vehicle.driverName || 'Sürücü'} günlük dinlenmede; kalan ${hoursText(vehicle.restRemainingH)} saat.`), { title: 'Sürücü dinlenmede' });
      }
      throw new Error(`${vehicle.plate} plakalı araç şu an müsait değil (Durum: ${vehicle.status}).`);
    }

    const targetIds = [...new Set(parsedStops.map(s => s.warehouseId))];
    const productIds = [...new Set(parsedStops.map(s => s.productId))];
    const [targets, products] = await Promise.all([
      prisma.warehouse.findMany({ where: { id: { in: targetIds } } }),
      prisma.product.findMany({ where: { id: { in: productIds } } })
    ]);
    const targetById = new Map(targets.map(w => [w.id, w]));
    const productById = new Map(products.map(p => [p.id, p]));

    // Doğrulama: durak sırası, ürün sahipliği, toplam stok ve araç kapasitesi
    const qtyByProduct = new Map();
    let prevId = fromId;
    parsedStops.forEach((s, i) => {
      const target = targetById.get(s.warehouseId);
      const product = productById.get(s.productId);
      if (!target) throw new Error(`${i + 1}. durağın deposu bulunamadı.`);
      if (target.isHub) throw new Error(`${i + 1}. durak bir dağıtım merkezi olamaz; yalnızca ana depolara transfer yapılabilir.`);
      if (!product) throw new Error(`${i + 1}. durağın ürünü bulunamadı.`);
      if (s.warehouseId === prevId) throw new Error(`${i + 1}. durak bir önceki noktayla aynı depo olamaz.`);
      if (product.warehouseId !== fromId) throw new Error(`${product.name} kaynak depoya ait değil.`);
      if (product.requiresCold && !vehicle.refrigerated) throw coldProductError(product.name);
      qtyByProduct.set(s.productId, (qtyByProduct.get(s.productId) || 0) + s.quantity);
      prevId = s.warehouseId;
    });
    for (const [pid, totalQty] of qtyByProduct) {
      const product = productById.get(pid);
      if (product.quantity < totalQty) {
        throw new Error(`Yetersiz stok: ${product.name} (stok ${product.quantity}, istenen ${totalQty}).`);
      }
    }
    const stopWeights = parsedStops.map(s => (productById.get(s.productId).weight || 2.0) * s.quantity);
    const totalWeight = stopWeights.reduce((a, b) => a + b, 0);
    if (totalWeight > (vehicle.capacity || 5000.0)) {
      throw new Error(`Kapasite Aşıldı! Araç kapasitesi: ${vehicle.capacity} kg, Toplam yük: ${totalWeight} kg.`);
    }

    // Etap rotaları ağ çağrısı içerdiği için transaction DIŞINDA hesaplanır
    const legs = [];
    let from = source;
    let remainingWeight = totalWeight;
    for (let i = 0; i < parsedStops.length; i++) {
      const target = targetById.get(parsedStops[i].warehouseId);
      const leg = await computeLegRoute(vehicle, from, target, remainingWeight);
      legs.push({ ...leg, stop: parsedStops[i], from, target });
      remainingWeight -= stopWeights[i];
      from = target;
    }

    const legHours = vehicle.type === 'PLANE' ? 2 : 5;
    const reference = `MTRF-${source.id}-${Date.now().toString().slice(-4)}`;
    const totalDistance = legs.reduce((a, l) => a + l.distanceKm, 0);
    const totalFuel = legs.reduce((a, l) => a + l.fuelLiters, 0);
    const totalSteps = vehicle.type === 'PLANE' ? 90 : 300;
    const tripHours = vehicle.type === 'TRUCK' ? totalDistance / TRUCK_AVG_SPEED_KMH : 0;
    const remainingDaily = Math.max(0, DRIVER_MAX_DAILY_H - Number(vehicle.drivingHours || 0));
    const warning = vehicle.type === 'TRUCK' && tripHours > remainingDaily
      ? `Sefer yaklaşık ${hoursText(tripHours)} saat sürüş; sürücünün bugün ${hoursText(remainingDaily)} saati kaldı. Yolda günlük dinlenme verecek.`
      : undefined;

    await prisma.$transaction(async (tx) => {
      const vehicleClaim = await tx.vehicle.updateMany({
        where: { id: vehicle.id, status: 'Boşta' },
        data: { latitude: source.latitude, longitude: source.longitude, status: 'Transferde' }
      });
      if (vehicleClaim.count === 0) {
        throw new Error(`${vehicle.plate} plakalı araç az önce başka bir transfere atandı.`);
      }

      for (const [pid, totalQty] of qtyByProduct) {
        const product = productById.get(pid);
        const stockUpdate = await tx.product.updateMany({
          where: { id: pid, quantity: { gte: totalQty } },
          data: { quantity: { decrement: totalQty } }
        });
        if (stockUpdate.count === 0) {
          throw new Error(`Yetersiz stok! (${product.name} stoğu işlem sırasında azaldı.)`);
        }
        await tx.stockMovement.create({
          data: {
            productId: pid,
            warehouseId: source.id,
            type: 'TRANSFER_OUT',
            quantity: totalQty,
            unitPrice: product.unitPrice || 150,
            totalAmount: totalQty * (product.unitPrice || 150),
            lotNumber: product.lotNumber,
            expiryDate: product.expiryDate,
            reference,
            notes: `${source.name} çıkışlı ${legs.length} duraklı transfer (${vehicle.plate})`,
            performedBy: vehicle.driverName
          }
        });
      }

      for (let i = 0; i < legs.length; i++) {
        const leg = legs[i];
        await tx.delivery.create({
          data: {
            vehicleId: vehicle.id,
            warehouseId: leg.target.id,
            sourceId: leg.from.id,
            productId: leg.stop.productId,
            quantity: leg.stop.quantity,
            fuelCost: Math.round(leg.fuelLiters * 42.50),
            distanceKm: leg.distanceKm,
            promisedAt: new Date(Date.now() + (i + 1) * legHours * 3600 * 1000),
            promisedSimAt: new Date(simNow().getTime() + (i + 1) * legHours * 3600000),
            status: i === 0 ? 'Yolda' : 'Sırada',
            routeJson: JSON.stringify(leg.coordinates),
            currentStep: 0,
            totalSteps: leg.coordinates.length - 1,
            pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / totalSteps)),
            isFlight: vehicle.type === 'PLANE'
          }
        });
      }

      await tx.auditLog.create({
        data: {
          action: 'TRANSFER_BASLADI',
          details: `${vehicle.plate} ${source.name} deposundan ${legs.length} duraklı sefere çıktı: ${legs.map(l => l.target.name).join(' → ')} | Rota: ${totalDistance.toFixed(2)} km, Yakıt: ${totalFuel.toFixed(2)} L`
        }
      });
    });

    const firstRoute = legs[0].coordinates.map(c => [c[1], c[0]]);
    io.emit('route_started', { vehicleId: vehicle.id, route: firstRoute, isFlight: vehicle.type === 'PLANE' });
    io.emit('data_changed');

    return {
      message: `${legs.length} duraklı transfer başlatıldı: ${legs.map(l => l.target.name).join(' → ')}`,
      vehicleId: vehicle.id,
      distanceKm: Number(totalDistance.toFixed(2)),
      fuelLiters: Number(totalFuel.toFixed(2)),
      stops: legs.map(l => ({ warehouse: l.target.name, distanceKm: l.distanceKm })),
      ...(warning ? { warning } : {})
    };
  }

  function assertTruckInReach(vehicle, source) {
    const coordinate = value => value === null || value === undefined || value === '' || typeof value === 'boolean'
      ? null
      : Number.isFinite(Number(value)) ? Number(value) : null;
    const latitude = coordinate(vehicle.latitude);
    const longitude = coordinate(vehicle.longitude);
    const sourceLatitude = coordinate(source.latitude);
    const sourceLongitude = coordinate(source.longitude);
    if ([latitude, longitude, sourceLatitude, sourceLongitude].some(value => value === null)) return;
    const distanceKm = calculateHaversineDistance(latitude, longitude, sourceLatitude, sourceLongitude);
    if (distanceKm > TRUCK_REACH_KM) {
      const rounded = Math.round(distanceKm);
      throw new Error(`${vehicle.plate} plakalı araç kaynak depodan ${rounded} km uzakta; bu yük için yakındaki bir kamyon seçin.`);
    }
  }

  // 10. TRANSFER BAŞLATMA (Uç Nokta - Depo Bazlı IDOR Korumalı)
  app.post('/api/transfer', authenticateToken, async (req, res) => {
    try {
      const access = await checkWarehouseAccess(prisma, req.user, req.body.fromWarehouseId);
      if (!access.allowed) {
        return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
      }
      const result = await executeTransfer(req.body);
      res.json(result);
    } catch (error) {
      return sendProblem(res, 400, error.title || 'Transfer Başlatılamadı', error.message, req);
    }
  });

  // 10b. DURAKLI TRANSFER BAŞLATMA
  app.post('/api/transfer/multi-stop', authenticateToken, async (req, res) => {
    try {
      const access = await checkWarehouseAccess(prisma, req.user, req.body.fromWarehouseId);
      if (!access.allowed) {
        return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
      }
      const result = await executeMultiStopTransfer(req.body);
      res.json(result);
    } catch (error) {
      return sendProblem(res, 400, error.title || 'Transfer Başlatılamadı', error.message, req);
    }
  });
}

module.exports = { register };
