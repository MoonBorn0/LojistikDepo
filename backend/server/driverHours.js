// Sürücü çalışma süresi ve kamyon yakıtı

const { sendProblem } = require('../enterpriseRoutes');

function register(ctx) {
  const {
    app, prisma, io, DRIVER_MAX_CONTINUOUS_H, DRIVER_MAX_DAILY_H, TRUCK_REFUEL_AT_REST_BELOW,
    DAILY_REPORT_FUEL_PRICE_PER_LITER, locativeName, nearestCityName, isTruck, fixedHours, authenticateToken,
    authorizeAdmin, simNow
  } = ctx;

  Object.assign(ctx, { emitDriverHours, driverAudit, refuelTruck, startDriverRest, finishDriverRest });

  const driverRuntime = new Map();
  const driverLastPersistAt = new Map();
  function driverHoursPayload(vehicle) {
    const drivingHours = Number(vehicle.drivingHours || 0);
    const continuousHours = Number(vehicle.continuousHours || 0);
    return {
      vehicleId: vehicle.id, plate: vehicle.plate, driverName: vehicle.driverName, status: vehicle.status,
      drivingHours: fixedHours(drivingHours), continuousHours: fixedHours(continuousHours),
      remainingDailyH: fixedHours(Math.max(0, DRIVER_MAX_DAILY_H - drivingHours)),
      remainingContinuousH: fixedHours(Math.max(0, DRIVER_MAX_CONTINUOUS_H - continuousHours)),
      restType: vehicle.restType || null, restRemainingH: fixedHours(vehicle.restRemainingH),
      onTrip: Boolean(vehicle.deliveries?.some(d => ['Yolda', 'Sırada'].includes(d.status)))
    };
  }
  async function emitDriverHours() {
    const vehicles = await prisma.vehicle.findMany({ where: { type: 'TRUCK' }, include: { deliveries: { where: { status: { in: ['Yolda', 'Sırada'] } }, select: { status: true } } } });
    io.emit('driver_hours', vehicles.map(driverHoursPayload));
  }
  async function driverAudit(action, details) {
    await prisma.auditLog.create({ data: { action, details } });
    await emitDriverHours();
    io.emit('data_changed');
  }
  // Kamyon veya transitin deposunu doldurur ve kaydını tutar. kind: YOLDA (istasyonda 20 dk), MOLADA, DEPODA
  async function refuelTruck(vehicle, kind) {
    const capacity = Number(vehicle.tankCapacityL || (vehicle.type === 'VAN' ? 70 : 600));
    const liters = Math.round((capacity - Number(vehicle.fuelLiters || 0)) * 10) / 10;
    if (liters <= 0.5) return null;
    const location = nearestCityName(vehicle.latitude, vehicle.longitude);
    const cost = Math.round(liters * DAILY_REPORT_FUEL_PRICE_PER_LITER);
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { fuelLiters: capacity } });
    vehicle.fuelLiters = capacity;
    await prisma.refuelLog.create({ data: { vehicleId: vehicle.id, plate: vehicle.plate, liters, cost, location, kind, simAt: simNow() } });
    if (kind !== 'DEPODA') {
      const message = kind === 'YOLDA'
        ? `${vehicle.plate} ${locativeName(location)} yakıt alıyor (${liters.toLocaleString('tr-TR')} L, ₺${cost.toLocaleString('tr-TR')}).`
        : `${vehicle.plate} mola sırasında ${locativeName(location)} yakıt aldı (${liters.toLocaleString('tr-TR')} L).`;
      await prisma.auditLog.create({ data: { action: 'YAKIT_ALINDI', details: message } });
      io.emit('truck_refuel', { vehicleId: vehicle.id, plate: vehicle.plate, message });
    }
    io.emit('maintenance_changed');
    return { liters, cost, location };
  }
  async function startDriverRest(vehicle, type, remaining, onTrip) {
    if (!isTruck(vehicle) || vehicle.restType === type) return;
    const status = type === 'GUNLUK' ? 'Dinleniyor' : (onTrip ? 'Transferde' : 'Boşta');
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { restType: type, restRemainingH: remaining, status } });
    Object.assign(vehicle, { restType: type, restRemainingH: remaining, status });
    // Bellekteki kalan süre de yeni dinlenmeyle başlamalı; önceki moladan kalan 0 değeri dinlenmeyi hemen bitirir.
    driverRuntime.set(vehicle.id, { ...(driverRuntime.get(vehicle.id) || { idleH: 0 }), restRemainingH: remaining, idleH: 0 });
    driverLastPersistAt.set(vehicle.id, Date.now());
    if (type === 'YAKIT') { await refuelTruck(vehicle, 'YOLDA'); await emitDriverHours(); return; }
    if (onTrip && Number(vehicle.fuelLiters || 0) < Number(vehicle.tankCapacityL || 600) * TRUCK_REFUEL_AT_REST_BELOW) await refuelTruck(vehicle, 'MOLADA');
    await driverAudit(type === 'MOLA' ? 'SURUCU_MOLA' : 'SURUCU_DINLENME',
      type === 'MOLA'
        ? `${vehicle.driverName || 'Sürücü'} (${vehicle.plate}) 4,5 saat kesintisiz sürdü; 45 dk mola verdi.`
        : `${vehicle.driverName || 'Sürücü'} (${vehicle.plate}) günlük sürüş sınırına ulaştı; 11 saat günlük dinlenme verdi.`);
  }
  async function finishDriverRest(vehicle, onTrip) {
    if (!isTruck(vehicle) || !vehicle.restType) return;
    const oldType = vehicle.restType;
    // 20 dk yakıt molası AETR molası sayılmaz; kesintisiz sürüş süresi sıfırlanmaz
    const data = oldType === 'GUNLUK'
      ? { drivingHours: 0, continuousHours: 0, restType: null, restRemainingH: 0, status: onTrip ? 'Transferde' : 'Boşta' }
      : oldType === 'YAKIT' || oldType === 'OLAY'
        ? { restType: null, restRemainingH: 0, status: onTrip ? 'Transferde' : 'Boşta' }
        : { continuousHours: 0, restType: null, restRemainingH: 0, status: onTrip ? 'Transferde' : 'Boşta' };
    if (oldType === 'OLAY') await ctx.incidents.finishPause(vehicle.id, data);
    else await prisma.vehicle.update({ where: { id: vehicle.id }, data });
    Object.assign(vehicle, data);
    driverRuntime.set(vehicle.id, { ...(driverRuntime.get(vehicle.id) || { idleH: 0 }), restRemainingH: undefined, idleH: 0 });
    driverLastPersistAt.set(vehicle.id, Date.now());
    if (oldType === 'YAKIT' || oldType === 'OLAY') { await emitDriverHours(); return; }
    await driverAudit('SURUCU_DEVAM', `${vehicle.driverName || 'Sürücü'} (${vehicle.plate}) ${oldType === 'MOLA' ? 'molasını' : 'günlük dinlenmesini'} tamamladı; sefere devam ediyor.`);
  }

  app.get('/api/drivers/hours', async (req, res) => {
    try {
      const vehicles = await prisma.vehicle.findMany({ where: { type: 'TRUCK' }, include: { deliveries: { where: { status: { in: ['Yolda', 'Sırada'] } }, select: { status: true } } } });
      res.json(vehicles.map(driverHoursPayload));
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  app.post('/api/drivers/:vehicleId/reset-hours', authenticateToken, authorizeAdmin, async (req, res) => {
    const vehicleId = Number.parseInt(req.params.vehicleId, 10);
    try {
      const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
      if (!vehicle || !isTruck(vehicle)) return sendProblem(res, 404, 'Kamyon bulunamadı', 'Yalnızca kamyon sürücülerinin süreleri sıfırlanabilir.', req);
      if (vehicle.restType === 'OLAY') return sendProblem(res, 409, 'Olay sürüyor', 'Olay sırasında sayaçlar sıfırlanamaz.', req);
      if (vehicle.status === 'Bakımda') return sendProblem(res, 400, 'Araç bakımda', 'Bakımda olan aracın sürücü süresi sıfırlanamaz.', req);
      const updated = await prisma.vehicle.update({ where: { id: vehicleId }, data: { drivingHours: 0, continuousHours: 0, restRemainingH: 0, restType: null, status: vehicle.status === 'Dinleniyor' ? 'Boşta' : vehicle.status } });
      driverRuntime.set(vehicleId, { idleH: 0 });
      await prisma.auditLog.create({ data: { action: 'SURUCU_DEVAM', details: `${updated.driverName || 'Sürücü'} (${updated.plate}) sürücü süreleri yeni gün için sıfırlandı.` } });
      await emitDriverHours();
      io.emit('data_changed');
      res.json(driverHoursPayload(updated));
    } catch (error) { return sendProblem(res, 500, 'Sürücü süresi sıfırlanamadı', error.message, req); }
  });

  Object.assign(ctx, { driverRuntime, driverLastPersistAt });
}

module.exports = { register };
