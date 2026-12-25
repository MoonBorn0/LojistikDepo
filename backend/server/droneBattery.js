// Drone bataryaları

function register(ctx) {
  const { prisma, io, DRONE_BATTERY_PER_KM } = ctx;

  Object.assign(ctx, {
    getDroneBattery, loadDroneBatteryState, persistDroneBatteries, droneMissionConsumption, droneTotalKmConsumption, emitDroneBattery
  });

  const droneBatteryState = new Map();
  const droneBatteryReservations = new Map();
  const lastPersistedDroneBattery = new Map();
  let lastDroneBatteryEventAt = 0;

  function getDroneBattery(droneId) {
    if (!droneBatteryState.has(droneId)) {
      droneBatteryState.set(droneId, { batteryPct: 100, charging: false });
    }
    return droneBatteryState.get(droneId);
  }

  async function loadDroneBatteryState() {
    const drones = await prisma.vehicle.findMany({
      where: { type: 'DRONE' },
      select: { id: true, batteryPct: true }
    });
    for (const drone of drones) {
      const batteryPct = Math.max(0, Math.min(100, Number(drone.batteryPct ?? 100)));
      droneBatteryState.set(drone.id, { batteryPct, charging: false });
      lastPersistedDroneBattery.set(drone.id, batteryPct);
    }
  }

  async function persistDroneBatteries(forceIds = [], forceAll = false) {
    const forced = new Set(forceIds);
    const updates = [];
    for (const [id, state] of droneBatteryState) {
      const batteryPct = Math.max(0, Math.min(100, Number(state.batteryPct)));
      const lastPersisted = lastPersistedDroneBattery.get(id);
      const shouldWrite = forceAll || forced.has(id) || lastPersisted === undefined || Math.abs(batteryPct - lastPersisted) >= 1;
      if (shouldWrite) updates.push({ id, batteryPct });
    }
    if (!updates.length) return;

    try {
      await prisma.$transaction(updates.map(({ id, batteryPct }) => prisma.vehicle.update({
        where: { id },
        data: { batteryPct }
      })));
      for (const { id, batteryPct } of updates) lastPersistedDroneBattery.set(id, batteryPct);
    } catch (err) {
      console.error('[DRONE BATTERY] DB yazma hatasi:', err.message);
    }
  }

  const droneBatteryPersistenceTimer = setInterval(() => {
    persistDroneBatteries().catch(err => console.error('[DRONE BATTERY] Kalicilik hatasi:', err.message));
  }, 10000);

  function droneMissionConsumption(oneWayKm) {
    return Math.max(1, Math.min(100, Math.round(Number(oneWayKm || 0) * 2 * DRONE_BATTERY_PER_KM)));
  }

  function droneTotalKmConsumption(totalKm) {
    return Math.max(1, Math.min(100, Math.round(Number(totalKm || 0) * DRONE_BATTERY_PER_KM)));
  }

  function emitDroneBattery(force = false) {
    if (!force && Date.now() - lastDroneBatteryEventAt < 2000) return;
    lastDroneBatteryEventAt = Date.now();
    io.emit('drone_battery', Array.from(droneBatteryState.entries()).map(([id, state]) => ({
      id, batteryPct: Math.round(state.batteryPct), charging: Boolean(state.charging)
    })));
  }

  Object.assign(ctx, { droneBatteryReservations, droneBatteryPersistenceTimer });
}

module.exports = { register };
