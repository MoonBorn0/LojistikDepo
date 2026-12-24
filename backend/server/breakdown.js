// Arıza ve yük devri

const { sendProblem } = require('../enterpriseRoutes');

function register(ctx) {
  const {
    app, prisma, io, TRUCK_AVG_SPEED_KMH, BREAKDOWN_REPAIR_H, calculateHaversineDistance, routeLengthKm,
    toPositiveInt, authenticateToken, authorizeAdmin, simNow, getRoadRouteAvoiding
  } = ctx;

  Object.assign(ctx, { withWorkerPaused, triggerBreakdown, transferBreakdown });

  // ==========================================
  // DİNAMİK YENİDEN ROTALAMA UÇ NOKTALARI (Yol Kapanması + Araç Arızası)
  // ==========================================

  // Hareket worker'ı aynı teslimatın currentStep alanını yazdığı için rota değişiklikleri worker dururken uygulanır
  async function withWorkerPaused(fn) {
    while (ctx.isWorkerRunning) await new Promise(r => setTimeout(r, 50));
    ctx.isWorkerRunning = true;
    try {
      return await fn();
    } finally {
      ctx.isWorkerRunning = false;
    }
  }

  // Araç arızası: en yakın boştaki kamyon arıza noktasına gider, yükü ve sıradaki etapları devralıp hedefe devam eder
  // Yoldaki kamyonu arızalı işaretler; en yakın boştaki kamyon yükü ve sıradaki etapları devralır.
  // Hata durumunda { status, title } alanlı Error fırlatır. Simülasyon worker'ı içinden çağrılmamalı (withWorkerPaused bekler).
  async function triggerBreakdown(vehicleId, reason = 'yolda arızalandı') {
    return withWorkerPaused(() => transferBreakdown(vehicleId, reason));
  }

  async function transferBreakdown(vehicleId, reason, recordIncident) {
    const fail = (status, title, detail) => Object.assign(new Error(detail), { status, title });
    {
      const delivery = await prisma.delivery.findFirst({
        where: { vehicleId, status: 'Yolda' },
        include: { vehicle: true, warehouse: true }
      });
      if (!delivery || !delivery.routeJson) {
        throw fail(400, 'Araç Yolda Değil', 'Arıza devri yalnızca yolda olan bir sefer için yapılabilir.');
      }
      if (delivery.vehicle.type === 'DRONE' || delivery.vehicle.type === 'PLANE') {
        throw fail(400, 'Desteklenmeyen Araç', 'Arıza devri yalnızca karayolu araçları için yapılabilir.');
      }

      if (delivery.vehicle.restType === 'OLAY') throw fail(409, 'Araç bekliyor', 'Duran kamyonun yükü devredilemez.');
      const coords = JSON.parse(delivery.routeJson);
      const step = Math.min(delivery.currentStep, coords.length - 1);
      const point = { latitude: coords[step][1], longitude: coords[step][0] };
      const idle = await prisma.vehicle.findMany({ where: { status: 'Boşta', restType: null, type: 'TRUCK', id: { not: vehicleId } } });
      if (idle.length === 0) {
        throw fail(409, 'Kurtarma Aracı Yok', 'Yükü devralacak boşta bir kamyon bulunamadı.');
      }
      const rescue = idle
        .map(v => ({ v, km: calculateHaversineDistance(v.latitude, v.longitude, point.latitude, point.longitude) }))
        .sort((a, b) => a.km - b.km)[0].v;

      const approach = await getRoadRouteAvoiding({ latitude: rescue.latitude, longitude: rescue.longitude }, point);
      const newCoords = [...approach.coordinates.slice(0, -1), ...coords.slice(step)];
      const approachKm = routeLengthKm(newCoords.slice(0, approach.coordinates.length));

      const ok = await prisma.$transaction(async (tx) => {
        const claim = await tx.vehicle.updateMany({ where: { id: rescue.id, status: 'Boşta', restType: null }, data: { status: 'Transferde' } });
        if (claim.count === 0) return false;
        await tx.vehicle.update({ where: { id: vehicleId }, data: { status: 'Bakımda', maintenanceRemainingH: BREAKDOWN_REPAIR_H, maintenanceAfterTrip: false, latitude: point.latitude, longitude: point.longitude } });
        await tx.delivery.update({
          where: { id: delivery.id },
          data: {
            vehicleId: rescue.id,
            routeJson: JSON.stringify(newCoords),
            currentStep: 0,
            totalSteps: newCoords.length - 1,
            distanceKm: Number((routeLengthKm(coords.slice(step)) + approachKm).toFixed(2))
          }
        });
        await tx.delivery.updateMany({ where: { vehicleId, status: 'Sırada' }, data: { vehicleId: rescue.id } });
        await tx.customerOrder.updateMany({ where: { assignedVehicleId: vehicleId, status: 'DAGITIMDA' }, data: { assignedVehicleId: rescue.id } });
        await tx.auditLog.create({
          data: { action: 'ARAC_ARIZASI', details: `⚠️ ${delivery.vehicle.plate} ${reason}. ${rescue.plate} ${approachKm.toFixed(1)} km uzaktan gelip yükü devralacak ve ${delivery.warehouse.name} hedefine devam edecek.` }
        });
        await tx.returnRequest.updateMany({ where: { vehicleId, status: { in: ['PLANLANDI', 'ARACTA'] } }, data: { vehicleId: rescue.id } });
        if (recordIncident) await recordIncident(tx, rescue, approachKm / TRUCK_AVG_SPEED_KMH, point);
        return true;
      });
      if (!ok) {
        throw fail(409, 'Kurtarma Aracı Meşgul', 'Seçilen kurtarma aracı az önce başka bir göreve atandı, tekrar deneyin.');
      }

      ctx.stepRemainder.delete(delivery.id);
      io.emit('vehicle_breakdown', { vehicleId, plate: delivery.vehicle.plate, rescueVehicleId: rescue.id, rescuePlate: rescue.plate });
      io.emit('location_updated', { id: vehicleId, latitude: point.latitude, longitude: point.longitude, status: 'Bakımda' });
      io.emit('route_started', { vehicleId: rescue.id, route: newCoords.map(c => [c[1], c[0]]), isFlight: false });
      io.emit('data_changed');
      return { message: `${delivery.vehicle.plate} arızalı olarak işaretlendi. ${rescue.plate} yükü devralmak için yola çıktı (${approachKm.toFixed(1)} km).`, rescuePlate: rescue.plate };
    }
  }

  app.post('/api/vehicles/:id/breakdown', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      res.json(await triggerBreakdown(toPositiveInt(req.params.id, 'araç')));
    } catch (error) {
      return sendProblem(res, error.status || 500, error.title || 'Arıza Devri Yapılamadı', error.message, req);
    }
  });

  app.post('/api/vehicles/:id/repair', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const vehicleId = toPositiveInt(req.params.id, 'araç');
      const updated = await prisma.vehicle.updateMany({ where: { id: vehicleId, status: 'Bakımda' }, data: { status: 'Boşta', maintenanceRemainingH: 0, kmSinceService: 0, lastServiceAt: simNow() } });
      if (updated.count === 0) {
        return sendProblem(res, 400, 'Araç Bakımda Değil', 'Yalnızca bakımdaki araçlar servise alınabilir.', req);
      }
      const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
      await prisma.auditLog.create({ data: { action: 'ARAC_ONARILDI', details: `🔧 ${vehicle.plate} onarıldı ve yeniden servise alındı.` } });
      io.emit('location_updated', { id: vehicleId, latitude: vehicle.latitude, longitude: vehicle.longitude, status: 'Boşta' });
      io.emit('data_changed');
      res.json({ message: `${vehicle.plate} onarıldı ve boşta.` });
    } catch (error) {
      return sendProblem(res, 500, 'Onarım Kaydedilemedi', error.message, req);
    }
  });
}

module.exports = { register };
