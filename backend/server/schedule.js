// Araç sefer çizelgesi ucu

const { sendProblem } = require('../enterpriseRoutes');
const { buildSchedule, parseTrDate, trDateString } = require('../scheduleSegments');

const SCHEDULE_AUDIT_ACTIONS = [
  'SURUCU_MOLA',
  'SURUCU_DINLENME',
  'SURUCU_DEVAM',
  'BAKIM_BASLADI',
  'BAKIM_BITTI',
  'ARAC_ARIZASI',
  'ARAC_ONARILDI'
];

function register(ctx) {
  const { app } = ctx;

  const ensureAuth = (req, res, next) => (
    typeof ctx.authenticateToken === 'function' ? ctx.authenticateToken(req, res, next) : next()
  );

  app.get('/api/schedule', ensureAuth, async (req, res) => {
    try {
      const now = ctx.simNow();
      const dateText = req.query.date ? String(req.query.date).trim() : trDateString(now);
      const parsed = parseTrDate(dateText);
      if (!parsed) {
        return sendProblem(
          res,
          400,
          'Geçersiz tarih',
          'Tarih YYYY-AA-GG biçiminde geçerli bir takvim tarihi olmalıdır.',
          req
        );
      }

      const { dayStart, dayEnd } = parsed;
      const deliveryLookback = new Date(dayStart.getTime() - 24 * 3600000);
      const auditLookback = new Date(dayStart.getTime() - 48 * 3600000);
      const auditEnd = new Date(dayEnd.getTime() + 24 * 3600000);
      const refuelLookback = new Date(dayStart.getTime() - 60 * 60000);

      const prisma = ctx.prisma;
      const [vehicles, deliveries, audits, refuels, customers, warehouses] = await Promise.all([
        prisma.vehicle.findMany({
          select: {
            id: true,
            plate: true,
            type: true,
            driverName: true,
            status: true,
            restType: true,
            restRemainingH: true,
            maintenanceRemainingH: true
          }
        }),
        prisma.delivery.findMany({
          where: {
            OR: [
              { status: { in: ['Yolda', 'Sırada'] } },
              { departedSimAt: { gte: deliveryLookback, lt: dayEnd } },
              { arrivedSimAt: { gte: dayStart, lt: dayEnd } },
              { arrivedSimAt: null, arrivedAt: { gte: dayStart, lt: dayEnd } }
            ]
          },
          select: {
            id: true,
            vehicleId: true,
            warehouseId: true,
            customerId: true,
            status: true,
            isReturn: true,
            isLoading: true,
            distanceKm: true,
            currentStep: true,
            totalSteps: true,
            departedSimAt: true,
            arrivedSimAt: true,
            arrivedAt: true,
            plannedArrivalAt: true
          }
        }),
        prisma.auditLog.findMany({
          where: {
            action: { in: SCHEDULE_AUDIT_ACTIONS },
            OR: [
              { simAt: { gte: auditLookback, lt: auditEnd } },
              { simAt: null, createdAt: { gte: auditLookback, lt: auditEnd } }
            ]
          },
          select: {
            id: true,
            action: true,
            details: true,
            simAt: true,
            createdAt: true
          }
        }),
        prisma.refuelLog.findMany({
          where: {
            kind: 'YOLDA',
            OR: [
              { simAt: { gte: refuelLookback, lt: dayEnd } },
              { simAt: null, createdAt: { gte: refuelLookback, lt: dayEnd } }
            ]
          },
          select: {
            id: true,
            vehicleId: true,
            plate: true,
            location: true,
            kind: true,
            simAt: true,
            createdAt: true
          }
        }),
        prisma.customer.findMany({
          select: { id: true, name: true }
        }),
        prisma.warehouse.findMany({
          select: { id: true, name: true }
        })
      ]);

      const liveVehicles = vehicles.map(vehicle => {
        const runtime = ctx.driverRuntime?.get(vehicle.id);
        if (runtime && runtime.restRemainingH != null && vehicle.restType) {
          return { ...vehicle, restRemainingH: runtime.restRemainingH };
        }
        return vehicle;
      });

      const speeds = {
        TRUCK: ctx.VEHICLE_SPEED_KMH?.TRUCK ?? ctx.TRUCK_AVG_SPEED_KMH ?? 70,
        VAN: ctx.VEHICLE_SPEED_KMH?.VAN ?? ctx.VAN_AVG_SPEED_KMH ?? 40,
        DRONE: ctx.VEHICLE_SPEED_KMH?.DRONE ?? 60,
        PLANE: ctx.VEHICLE_SPEED_KMH?.PLANE ?? 750
      };

      const schedule = buildSchedule({
        vehicles: liveVehicles,
        deliveries,
        audits,
        refuels,
        customers,
        warehouses,
        now,
        dayStart,
        dayEnd,
        speeds
      });

      res.json({ ...schedule, date: parsed.date });
    } catch (error) {
      return sendProblem(res, 500, 'Sefer çizelgesi oluşturulamadı', error.message, req);
    }
  });
}

module.exports = { register };
