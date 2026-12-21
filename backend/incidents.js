const TYPES = ['LASTIK', 'TRAFIK', 'ARIZA'];

function randomType() {
  const draw = Math.random();
  return draw < 0.4 ? 'LASTIK' : draw < 0.8 ? 'TRAFIK' : 'ARIZA';
}

function moving(delivery) {
  return delivery.status === 'Yolda' && delivery.vehicle.type === 'TRUCK' && !delivery.vehicle.restType &&
    delivery.routeJson && delivery.currentStep < delivery.totalSteps;
}

function register(ctx) {
  const { app, prisma, io, authenticateToken, authorizeAdmin, sendProblem, simNow, simStampLabel,
    nearestCityName, locativeName, customerNotification, plannedWindowArrival, TRUCK_AVG_SPEED_KMH } = ctx;

  async function notifyStops(incident, legs) {
    const orderIds = legs.map(leg => leg.orderId).filter(Boolean);
    if (!orderIds.length) return;
    const orders = await prisma.customerOrder.findMany({ where: { id: { in: orderIds } }, include: { customer: true } });
    const byId = new Map(orders.map(order => [order.id, order]));
    let start = new Date(incident.simAt.getTime() + incident.durationH * 3600000);
    for (const leg of legs) {
      const remainingKm = leg.distanceKm * (1 - leg.currentStep / Math.max(1, leg.totalSteps));
      const arrival = (leg.customerId && plannedWindowArrival(leg, remainingKm, start)) ||
        new Date(start.getTime() + remainingKm / TRUCK_AVG_SPEED_KMH * 3600000);
      const order = byId.get(leg.orderId);
      if (order) {
        const destination = leg.customerId ? 'teslim' : 'aktarma merkezine varış';
        await customerNotification(order, 'GECIKME', order.orderNumber + ' siparişinizde gecikme var. Yeni tahmini ' + destination + ': ' + simStampLabel(arrival) + '.');
      }
      start = new Date(arrival.getTime() + 15 * 60000);
    }
  }

  async function trigger(delivery, active, type) {
    const { vehicle, vehicleId } = delivery;
    const { plate, latitude, longitude } = vehicle;
    const city = nearestCityName(latitude, longitude);
    const simAt = simNow();
    const legs = active.filter(leg => leg.vehicleId === vehicleId).sort((left, right) => left.id - right.id);
    let incident;
    async function record(tx, rescue, durationH, point = { latitude, longitude }) {
      const reason = type === 'LASTIK' ? 'lastiği patladı' : type === 'TRAFIK' ? 'trafikte bekliyor' : 'mekanik arıza yaptı';
      const delay = rescue ? rescue.plate + ' yükü devralıyor, yaklaşık ' : '';
      const details = plate + ' ' + city + ' yakınında ' + reason + '; ' + delay + Math.ceil(durationH * 60) + ' dk gecikme.';
      incident = await tx.incident.create({ data: { vehicleId, plate, ...point, simAt, type, details, durationH, rescueVehicleId: rescue?.id } });
      await tx.auditLog.create({ data: { action: 'ARAC_OLAYI', details, simAt } });
    }
    if (type === 'ARIZA') {
      try {
        await ctx.transferBreakdown(vehicleId, 'mekanik arıza yaşadı', record);
      } catch (error) {
        if (error.status !== 409 || !['Kurtarma Aracı Yok', 'Kurtarma Aracı Meşgul'].includes(error.title)) throw error;
      }
    }
    if (!incident) {
      const durationH = type === 'LASTIK' ? 0.75 : type === 'TRAFIK' ? (30 + Math.floor(Math.random() * 61)) / 60 : 3;
      await prisma.$transaction(async tx => {
        await tx.vehicle.update({ where: { id: vehicleId }, data: {
          restType: 'OLAY', restRemainingH: durationH, ...(type === 'ARIZA' ? { maintenanceAfterTrip: true } : {})
        } });
        await record(tx, null, durationH);
      });
      ctx.setPauseRuntime(vehicleId, durationH);
    }
    io.emit('vehicle_incident', incident);
    io.emit('data_changed');
    await notifyStops(incident, legs).catch(error => console.warn('Olay bildirimi:', error.message));
    return incident;
  }

  async function maybeTrigger(delivery, active) {
    if (!ctx.automationState.autoIncidents || !ctx.getSimulationSpeed() || !moving(delivery)) return false;
    if (Math.random() >= 1 - Math.pow(0.985, ctx.simHoursPerTick())) return false;
    await trigger(delivery, active, randomType());
    return true;
  }

  function resolved(incident) {
    io.emit('vehicle_incident_resolved', incident);
    io.emit('data_changed');
  }

  async function finishPause(vehicleId, data) {
    const incident = await prisma.$transaction(async tx => {
      await tx.vehicle.update({ where: { id: vehicleId }, data });
      const row = await tx.incident.findFirst({ where: { vehicleId, resolvedSimAt: null, rescueVehicleId: null } });
      if (row) return tx.incident.update({ where: { id: row.id }, data: { resolvedSimAt: simNow() } });
    });
    if (incident) resolved(incident);
  }

  async function resolveRescues(active) {
    const rescues = await prisma.incident.findMany({ where: { resolvedSimAt: null, rescueVehicleId: { not: null } } });
    for (const row of rescues) {
      const leg = active.find(item => item.vehicleId === row.rescueVehicleId && item.status === 'Yolda');
      const route = leg?.routeJson ? JSON.parse(leg.routeJson) : [];
      const pickup = route.findIndex(([lng, lat]) => Math.abs(lat - row.latitude) < 1e-7 && Math.abs(lng - row.longitude) < 1e-7);
      if (pickup >= 0 ? leg.currentStep < pickup : leg && simNow() - row.simAt < row.durationH * 3600000) continue;
      resolved(await prisma.incident.update({ where: { id: row.id }, data: { resolvedSimAt: simNow() } }));
    }
  }

  app.get('/api/incidents', authenticateToken, async (req, res) => {
    try {
      const now = simNow();
      const open = { resolvedSimAt: null };
      const where = req.query.active === '1' ? open : { OR: [open, { simAt: { gte: new Date(now - 86400000), lte: now } }] };
      const rows = await prisma.incident.findMany({ where, orderBy: { simAt: 'desc' } });
      res.json(rows.map(row => ({ ...row, remainingH: row.resolvedSimAt ? 0 : Math.max(0, row.durationH - (now - row.simAt) / 3600000) })));
    } catch (error) { sendProblem(res, 500, 'Olaylar okunamadı', error.message, req); }
  });

  app.post('/api/incidents/trigger', authenticateToken, authorizeAdmin, async (req, res) => {
    const { vehicleId, type } = req.body || {};
    if (type != null && !TYPES.includes(type)) return sendProblem(res, 400, 'Geçersiz olay', TYPES.join(', '), req);
    if (vehicleId != null && (!Number.isSafeInteger(Number(vehicleId)) || Number(vehicleId) < 1)) {
      return sendProblem(res, 400, 'Geçersiz araç', 'Pozitif bir araç kimliği girin.', req);
    }
    try {
      const incident = await ctx.withWorkerPaused(async () => {
        const active = await prisma.delivery.findMany({ where: { status: { in: ['Yolda', 'Sırada'] }, vehicleId: vehicleId == null ? undefined : Number(vehicleId) }, include: { vehicle: true } });
        const candidates = active.filter(moving);
        if (!candidates.length) return null;
        return trigger(candidates[Math.floor(Math.random() * candidates.length)], active, type ?? randomType());
      });
      if (!incident) return sendProblem(res, 409, 'Uygun kamyon yok', 'Hareket halinde bir kamyon bulunamadı.', req);
      res.json(incident);
    } catch (error) { sendProblem(res, error.status || 500, error.title || 'Olay başlatılamadı', error.message, req); }
  });

  return { maybeTrigger, finishPause, resolveRescues };
}

module.exports = { register };
