// Soğuk zincir

const { sendProblem } = require('../enterpriseRoutes');

function register(ctx) {
  const { app, prisma, io, authenticateToken, authorizeAdmin } = ctx;

  Object.assign(ctx, { coldProductError, orderRequiresCold, updateColdChain });

  // Soğuk zincir yalnızca simülasyon belleğinde tutulur.
  const coldChainState = new Map();
  const coldChainActiveVehicles = new Set();
  let lastColdChainEventAt = 0;
  function coldProductError(productName) {
    const error = new Error(`${productName} soğuk zincir ürünü; yalnızca frigorifik araçla taşınabilir.`);
    error.title = 'Frigorifik araç gerekli';
    return error;
  }
  function orderRequiresCold(order) {
    let items = [];
    try { items = JSON.parse(order?.itemsJson || '[]'); } catch {}
    return items.some(item => item.requiresCold === true);
  }
  function coldChainPayload() {
    return [...coldChainState.entries()].filter(([vehicleId]) => coldChainActiveVehicles.has(vehicleId)).map(([vehicleId, state]) => ({
      vehicleId, plate: state.plate, tempC: Number(state.tempC.toFixed(1)), setpoint: state.setpointC,
      min: state.minC, max: state.maxC, fault: state.fault, alarm: state.alarm,
      history: state.history.map(point => ({ ...point, tempC: Number(point.tempC.toFixed(1)) }))
    }));
  }
  function emitColdChain(force = false) {
    if (!force && Date.now() - lastColdChainEventAt < 1000) return;
    lastColdChainEventAt = Date.now();
    io.emit('cold_chain', coldChainPayload());
  }
  async function updateColdChain(activeDeliveries) {
    const loaded = new Map();
    const orderIds = [...new Set(activeDeliveries.map(delivery => delivery.orderId).filter(Boolean))];
    const coldOrderIds = new Set();
    if (orderIds.length) {
      const orders = await prisma.customerOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, itemsJson: true } });
      for (const order of orders) if (orderRequiresCold(order)) coldOrderIds.add(order.id);
    }
    for (const delivery of activeDeliveries) {
      if (delivery.vehicle?.refrigerated && (delivery.product?.requiresCold || coldOrderIds.has(delivery.orderId))) {
        if (!loaded.has(delivery.vehicleId)) loaded.set(delivery.vehicleId, []);
        loaded.get(delivery.vehicleId).push(delivery);
      }
    }
    for (const [vehicleId, deliveries] of loaded) {
      if (!deliveries.some(d => d.status === 'Yolda')) continue;
      const vehicle = deliveries[0].vehicle;
      const state = coldChainState.get(vehicleId) || {
        plate: vehicle.plate, tempC: 4, setpointC: 4, minC: 2, maxC: 8, fault: false, alarm: false, history: []
      };
      const wasAlarm = state.alarm;
      coldChainActiveVehicles.add(vehicleId);
      state.tempC = state.fault
        ? Math.min(25, state.tempC + 0.4)
        : state.tempC > state.setpointC
          ? Math.max(state.setpointC, state.tempC - 0.5)
          : Math.max(state.minC, Math.min(state.maxC, state.tempC + (Math.random() * 0.6 - 0.3)));
      state.history.push({ t: new Date().toISOString(), tempC: state.tempC });
      if (state.history.length > 60) state.history.shift();
      state.alarm = state.tempC > state.maxC || state.tempC < state.minC;
      const alarmStarted = state.alarm && !wasAlarm;
      coldChainState.set(vehicleId, state);

      if (state.alarm && !wasAlarm) {
        await prisma.auditLog.create({ data: { action: 'SOGUK_ZINCIR_ALARM', details: `${vehicle.plate} dorse sıcaklığı ${state.tempC.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} °C — sınır ${state.minC}–${state.maxC} °C.` } });
        io.emit('cold_chain_alarm', { vehicleId, plate: vehicle.plate, tempC: state.tempC });
      } else if (!state.alarm && wasAlarm) {
        await prisma.auditLog.create({ data: { action: 'SOGUK_ZINCIR_NORMAL', details: `${vehicle.plate} dorse sıcaklığı normal aralığa döndü.` } });
      }

      for (const delivery of deliveries) {
        const oldMax = Number(delivery.maxTempC ?? -Infinity);
        if (alarmStarted || state.tempC >= oldMax + 0.5) {
          await prisma.delivery.update({ where: { id: delivery.id }, data: { maxTempC: Math.max(oldMax, state.tempC) } });
        }
      }
    }
    for (const vehicleId of coldChainState.keys()) {
      if (!loaded.has(vehicleId) || !loaded.get(vehicleId).some(d => d.status === 'Yolda')) {
        coldChainState.delete(vehicleId);
        coldChainActiveVehicles.delete(vehicleId);
      }
    }
    emitColdChain();
  }

  app.get('/api/cold-chain', (req, res) => {
    res.json(coldChainPayload());
  });

  app.post('/api/vehicles/:id/cooling-fault', authenticateToken, authorizeAdmin, async (req, res) => {
    const vehicleId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(vehicleId) || typeof req.body?.fault !== 'boolean') {
      return sendProblem(res, 400, 'Geçersiz soğutma arızası', 'Araç kimliği ve fault (true/false) zorunludur.', req);
    }
    try {
      const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
      if (!vehicle) return sendProblem(res, 404, 'Araç bulunamadı', 'Araç bulunamadı.', req);
      const state = coldChainState.get(vehicleId) || {
        plate: vehicle.plate, tempC: 4, setpointC: 4, minC: 2, maxC: 8, fault: false, alarm: false, history: []
      };
      state.fault = req.body.fault;
      coldChainState.set(vehicleId, state);
      emitColdChain(true);
      res.json({ vehicleId, fault: state.fault });
    } catch (error) {
      return sendProblem(res, 500, 'Soğutma arızası güncellenemedi', error.message, req);
    }
  });

  Object.assign(ctx, { coldChainState, coldChainActiveVehicles });
}

module.exports = { register };
