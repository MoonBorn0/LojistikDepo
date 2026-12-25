const SERVICE_HOURS = { TRUCK: 6, VAN: 4, DRONE: 1, PLANE: 8 };
function maintenanceDuration(type) { return SERVICE_HOURS[type] || SERVICE_HOURS.TRUCK; }
function probabilityPerTick(km, interval, simHours) {
  if (!interval || km <= interval || simHours <= 0) return 0;
  const pH = Math.min(0.5, 0.02 + 0.3 * ((km - interval) / interval));
  return 1 - Math.pow(1 - pH, simHours);
}
function num(value, fallback = 0) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; }
function emitVehicle(ctx, vehicle) {
  ctx.io.emit('maintenance_changed', { vehicleId: vehicle.id, status: vehicle.status, maintenanceRemainingH: vehicle.maintenanceRemainingH, kmSinceService: vehicle.kmSinceService });
  ctx.io.emit('location_updated', { id: vehicle.id, latitude: vehicle.latitude, longitude: vehicle.longitude, status: vehicle.status });
  ctx.io.emit('data_changed');
}

function register(ctx) {
  const { app, prisma } = ctx;
  let running = false;
  let completionCheckpoint = new Date();
  const countedDeliveryIds = new Set();
  const attemptedBreakdownDeliveryIds = new Set();
  app.get('/api/maintenance', async (req, res) => {
    try {
      const vehicles = await prisma.vehicle.findMany({ orderBy: { id: 'asc' } });
      res.json(vehicles.map(vehicle => {
        const interval = num(vehicle.serviceIntervalKm); const km = num(vehicle.kmSinceService);
        const road = vehicle.type === 'TRUCK' || vehicle.type === 'VAN'; const tank = num(vehicle.tankCapacityL);
        return { fuelLiters: road ? Math.round(num(vehicle.fuelLiters)) : null, tankCapacityL: road ? tank : null, fuelPct: road && tank > 0 ? Math.round(num(vehicle.fuelLiters) * 100 / tank) : null, refueling: vehicle.restType === 'YAKIT',
          vehicleId: vehicle.id, plate: vehicle.plate, type: vehicle.type, status: vehicle.status, kmSinceService: km, serviceIntervalKm: interval, pct: interval > 0 ? Math.round(km / interval * 1000) / 10 : 0, maintenanceRemainingH: num(vehicle.maintenanceRemainingH), lastServiceAt: vehicle.lastServiceAt, due: interval > 0 && km / interval >= 0.9, overdue: interval > 0 && km / interval > 1 };
      }));
    } catch (error) { return ctx.sendProblem(res, 500, 'Bakım bilgileri alınamadı', error.message, req); }
  });
  app.post('/api/maintenance/:vehicleId/start', ctx.authenticateToken, ctx.authorizeAdmin, async (req, res) => {
    try {
      const vehicleId = ctx.toPositiveInt(req.params.vehicleId, 'araç'); const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
      if (!vehicle) return ctx.sendProblem(res, 404, 'Araç bulunamadı', 'Bu kimlikte araç bulunamadı.', req);
      if (vehicle.status !== 'Boşta' || vehicle.restType) return ctx.sendProblem(res, 400, 'Bakım başlatılamadı', 'Araç boşta ve dinlenmede değil.', req);
      const updated = await prisma.vehicle.update({ where: { id: vehicleId }, data: { status: 'Bakımda', maintenanceRemainingH: maintenanceDuration(vehicle.type) } });
      await prisma.auditLog.create({ data: { action: 'BAKIM_BASLADI', details: `${vehicle.plate} planlı bakıma alındı (${num(vehicle.kmSinceService).toLocaleString('tr-TR')} km).` } });
      emitVehicle(ctx, updated); res.json({ message: `${vehicle.plate} bakıma alındı.`, vehicle: updated });
    } catch (error) { return ctx.sendProblem(res, 400, 'Bakım başlatılamadı', error.message, req); }
  });
  async function countCompletedEtaps() {
    const completed = await prisma.delivery.findMany({ where: { status: 'Tamamlandı', arrivedAt: { gt: completionCheckpoint } }, select: { id: true, vehicleId: true, distanceKm: true, arrivedAt: true } });
    if (!completed.length) return;
    const maxArrivedAt = completed.reduce((max, item) => item.arrivedAt > max ? item.arrivedAt : max, completionCheckpoint); const byVehicle = new Map();
    for (const delivery of completed) { if (countedDeliveryIds.has(delivery.id)) continue; countedDeliveryIds.add(delivery.id); byVehicle.set(delivery.vehicleId, (byVehicle.get(delivery.vehicleId) || 0) + num(delivery.distanceKm)); }
    completionCheckpoint = maxArrivedAt; while (countedDeliveryIds.size > 5000) countedDeliveryIds.delete(countedDeliveryIds.values().next().value);
    for (const [vehicleId, distance] of byVehicle) await prisma.vehicle.update({ where: { id: vehicleId }, data: { kmSinceService: { increment: distance } } });
  }
  async function startDueMaintenance(vehicles) {
    for (const vehicle of vehicles) {
      if (vehicle.status !== 'Boşta' || vehicle.restType || num(vehicle.kmSinceService) < num(vehicle.serviceIntervalKm)) continue;
      const updated = await prisma.vehicle.update({ where: { id: vehicle.id }, data: { status: 'Bakımda', maintenanceRemainingH: maintenanceDuration(vehicle.type) } });
      await prisma.auditLog.create({ data: { action: 'BAKIM_BASLADI', details: `${vehicle.plate} planlı bakıma alındı (${num(vehicle.kmSinceService).toLocaleString('tr-TR')} km).` } }); emitVehicle(ctx, updated);
    }
  }
  async function progressMaintenance(vehicles) {
    const step = num(ctx.simHoursPerTick()); if (step <= 0) return;
    for (const vehicle of vehicles) {
      const remaining = num(vehicle.maintenanceRemainingH); if (vehicle.status !== 'Bakımda' || remaining <= 0) continue;
      const next = Math.max(0, remaining - step); const data = { maintenanceRemainingH: next };
      if (next === 0) Object.assign(data, { status: 'Boşta', kmSinceService: 0, lastServiceAt: ctx.simNow() });
      const updated = await prisma.vehicle.update({ where: { id: vehicle.id }, data }); if (next === 0) { await prisma.auditLog.create({ data: { action: 'BAKIM_BITTI', details: `${vehicle.plate} bakımı tamamlandı.` } }); emitVehicle(ctx, updated); }
    }
  }
  async function checkOverdueBreakdowns(vehicles) {
    const step = num(ctx.simHoursPerTick()); if (step <= 0) return;
    const active = await prisma.delivery.findMany({ where: { status: 'Yolda', vehicleId: { in: vehicles.filter(v => v.type === 'TRUCK').map(v => v.id) } }, select: { id: true, vehicleId: true } }); const byVehicle = new Map(active.map(delivery => [delivery.vehicleId, delivery]));
    for (const vehicle of vehicles) { const delivery = byVehicle.get(vehicle.id); if (!delivery || num(vehicle.kmSinceService) <= num(vehicle.serviceIntervalKm) || attemptedBreakdownDeliveryIds.has(delivery.id)) continue; if (Math.random() >= probabilityPerTick(num(vehicle.kmSinceService), num(vehicle.serviceIntervalKm), step)) continue; attemptedBreakdownDeliveryIds.add(delivery.id);
      Promise.resolve(ctx.triggerBreakdown(vehicle.id, 'bakımı geciktiği için yolda arızalandı')).then(() => prisma.vehicle.update({ where: { id: vehicle.id }, data: { maintenanceRemainingH: 8 } })).then(updated => emitVehicle(ctx, updated)).catch(error => { if (error?.status !== 409 || error?.title !== 'Kurtarma Aracı Yok') console.error('Bakım arızası işlenemedi:', error.message); });
    }
  }
  setInterval(async () => { if (running || ctx.getSimulationSpeed() === 0) return; running = true; try { await countCompletedEtaps(); const vehicles = await prisma.vehicle.findMany(); await progressMaintenance(vehicles); await startDueMaintenance(vehicles); await checkOverdueBreakdowns(vehicles); } catch (error) { console.error('Araç bakım zamanlayıcısı hatası:', error.message); } finally { running = false; } }, 1000);
}
module.exports = { register };
