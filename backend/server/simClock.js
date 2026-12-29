// Simülasyon saati ve hızı

const { sendProblem } = require('../enterpriseRoutes');
const { nextDeliveryStart } = require('../vanPlan');

function register(ctx) {
  const { app, prisma, io, SIM_HOURS_PER_TICK, authenticateToken, authorizeAdmin } = ctx;

  Object.assign(ctx, {
    simHoursPerTick, simNow, formatSimTime, simStampLabel, simClockPayload, persistSimClock, initSimClock, stepMorningSkip
  });

  let simClockMs = null;

  // ==========================================
  // CANLI SİMÜLASYON KONTROLÜ (Hız + Demo Senaryosu)
  // ==========================================
  const ALLOWED_SIM_SPEEDS = [0, 1, 10, 60, 360, 1440];
  let simulationSpeed = 1;
  let morningSkip = null; // { until, speed }: "Sabaha geç" sürerken hedef saat ve dönülecek hız
  function simHoursPerTick() { return SIM_HOURS_PER_TICK * simulationSpeed; }
  function simNow() { return new Date(simClockMs ?? Date.now()); }

  function formatSimTime(date) { return new Date(date).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' }); }
  // "14:03" (simülasyonun bugünü) ya da "20 Ara 14:03"
  function simStampLabel(date) {
    const day = d => new Date(d).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short' });
    return day(date) === day(simNow()) ? formatSimTime(date) : `${day(date)} ${formatSimTime(date)}`;
  }
  function simClockPayload() { return { simTime: simNow().toISOString(), label: formatSimTime(simNow()), date: simNow().toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short' }), speed: simulationSpeed, skipping: Boolean(morningSkip) }; }
  // Simülasyon saatini kalıcı tutar; yeniden başlatmada kaldığı yerden devam eder
  let lastSimClockPersistAt = 0;
  async function persistSimClock(force = false) {
    if (simClockMs == null || (!force && Date.now() - lastSimClockPersistAt < 10000)) return;
    lastSimClockPersistAt = Date.now();
    const value = String(Math.round(simClockMs));
    await prisma.appSetting.upsert({ where: { key: 'simClockMs' }, update: { value }, create: { key: 'simClockMs', value } }).catch(error => console.warn('Sim saati kaydedilemedi:', error.message));
  }
  // Tüm simülasyon zaman damgalarını kaydırır; saat geri/ileri alındığında kayıtlar arası süreler korunur
  const SIM_TIME_COLUMNS = [
    ['CustomerOrder', 'promisedSimAt'], ['Delivery', 'promisedSimAt'], ['Incident', 'simAt'], ['Incident', 'resolvedSimAt'],
    ['CustomerOrder', 'simAt'], ['CustomerOrder', 'deliveredSimAt'],
    ['AuditLog', 'simAt'], ['PurchaseOrder', 'createdSimAt'], ['PurchaseOrder', 'receivedSimAt'],
    ['Delivery', 'plannedArrivalAt'], ['Delivery', 'arrivedSimAt'], ['Delivery', 'createdSimAt'], ['Delivery', 'departedSimAt'],
    ['NotificationLog', 'simAt'], ['PurchaseOrder', 'expectedSimAt'], ['ReturnRequest', 'simAt'], ['RefuelLog', 'simAt'], ['Vehicle', 'lastServiceAt']
  ];
  async function shiftSimTimestamps(deltaMs) {
    const seconds = Math.round(deltaMs / 1000);
    if (!seconds) return;
    for (const [table, column] of SIM_TIME_COLUMNS) {
      await prisma.$executeRawUnsafe(`UPDATE [${table}] SET [${column}] = DATEADD(second, ${seconds}, [${column}]) WHERE [${column}] IS NOT NULL`);
    }
    const days = Math.round(deltaMs / 86400000);
    if (days) {
      await prisma.$executeRaw`UPDATE [DemandDaily] SET [day] = CONVERT(char(10), DATEADD(day, ${days}, CONVERT(date, [day], 23)), 23)`;
    }
    await ctx.droneOrders?.shiftOpen(deltaMs);
  }
  async function syncSimClockToReal() {
    const delta = Date.now() - simClockMs;
    await shiftSimTimestamps(delta);
    simClockMs = Date.now();
    await persistSimClock(true);
    io.emit('sim_clock', { ...simClockPayload(), shifted: true });
    return delta;
  }
  async function initSimClock() {
    const stored = await prisma.appSetting.findUnique({ where: { key: 'simClockMs' } }).catch(() => null);
    if (stored && Number.isFinite(Number(stored.value))) { simClockMs = Number(stored.value); return; }
    // İlk açılış: eski (hızlandırılmış) saatin bıraktığı yerden gerçek saate geçilir, kayıtlar birlikte kaydırılır
    const [order, delivery] = await Promise.all([
      prisma.customerOrder.findFirst({ where: { simAt: { not: null } }, orderBy: { simAt: 'desc' }, select: { simAt: true } }),
      prisma.delivery.findFirst({ where: { arrivedSimAt: { not: null } }, orderBy: { arrivedSimAt: 'desc' }, select: { arrivedSimAt: true } })
    ]);
    const last = Math.max(order?.simAt?.getTime() || 0, delivery?.arrivedSimAt?.getTime() || 0);
    simClockMs = last || Date.now();
    await syncSimClockToReal();
  }

  app.get('/api/simulation', (req, res) => {
    res.json({ speed: simulationSpeed, clock: simClockPayload() });
  });

  app.post('/api/simulation/speed', authenticateToken, authorizeAdmin, (req, res) => {
    const speed = Number(req.body.speed);
    if (!ALLOWED_SIM_SPEEDS.includes(speed)) {
      return sendProblem(res, 400, 'Geçersiz Hız', `Hız şunlardan biri olmalı: ${ALLOWED_SIM_SPEEDS.join(', ')}`, req);
    }
    morningSkip = null;
    simulationSpeed = speed;
    io.emit('simulation_speed', { speed });
    io.emit('sim_clock', simClockPayload());
    persistSimClock(true);
    res.json({ speed });
  });

  // Gece hızla geçer, araçlar gerçekten ilerler; 09:00'da önceki hıza döner
  app.post('/api/simulation/skip-to-morning', authenticateToken, authorizeAdmin, (req, res) => {
    if (ctx.isDeliveryHour()) return sendProblem(res, 400, 'Zaten gündüz', 'Teslimat saatleri içindesiniz.', req);
    if (!morningSkip) morningSkip = { until: nextDeliveryStart(simNow()).getTime(), speed: simulationSpeed || 1 };
    simulationSpeed = 1440;
    io.emit('simulation_speed', { speed: simulationSpeed });
    io.emit('sim_clock', simClockPayload());
    res.json({ clock: simClockPayload() });
  });
  // Her tikte: hedefe yaklaşınca yavaşlar (09:00 en çok 6 dk aşılır), varınca biter
  function stepMorningSkip() {
    if (!morningSkip) return;
    const left = morningSkip.until - simClockMs;
    const speed = left <= 0 ? morningSkip.speed : left < 24 * 60000 ? 360 : 1440;
    if (left <= 0) morningSkip = null;
    if (speed === simulationSpeed) return;
    simulationSpeed = speed;
    io.emit('simulation_speed', { speed });
  }

  app.post('/api/simulation/sync-real', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const delta = await syncSimClockToReal();
      await prisma.auditLog.create({ data: { action: 'SIM_SAATI_ESITLENDI', details: `Simülasyon saati gerçek saate eşitlendi (${Math.round(Math.abs(delta) / 3600000)} saat ${delta >= 0 ? 'ileri' : 'geri'}).` } });
      io.emit('data_changed');
      res.json({ clock: simClockPayload(), shiftedHours: Math.round(delta / 360000) / 10 });
    } catch (error) { return sendProblem(res, 500, 'Saat eşitlenemedi', error.message, req); }
  });

  Object.defineProperty(ctx, 'simClockMs', { get: () => simClockMs, set: value => { simClockMs = value; }, enumerable: true });
  Object.defineProperty(ctx, 'simulationSpeed', { get: () => simulationSpeed, set: value => { simulationSpeed = value; }, enumerable: true });
}

module.exports = { register };
