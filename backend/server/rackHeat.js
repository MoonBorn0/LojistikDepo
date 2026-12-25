// Depo içi raf ısı haritası ve raf yer değiştirme uçları

const { computeRackHeat, suggestMoves, rackFitsProduct } = require('../rackHeat');
const { sendProblem } = require('../enterpriseRoutes');

const DAY_MS = 86400000;
const MIN_DAYS = 1;
const MAX_DAYS = 30;
const DEFAULT_DAYS = 7;

function parsePositiveInt(value) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    typeof value === 'boolean'
  ) {
    return null;
  }
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return null;
  const num = Number(text);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function parseDays(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_DAYS;
  if (typeof value === 'boolean') return null;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return null;
  const num = Number(text);
  return Number.isInteger(num) && num >= MIN_DAYS && num <= MAX_DAYS ? num : null;
}

async function loadWarehouseHeat(db, warehouseId, days, now) {
  const since = new Date(now.getTime() - days * DAY_MS);

  const [orders, products, dbRacks] = await Promise.all([
    db.customerOrder.findMany({
      where: {
        status: { not: 'IPTAL' },
        OR: [
          { simAt: { gte: since, lte: now } },
          { simAt: null, createdAt: { gte: since, lte: now } }
        ]
      },
      select: { id: true, status: true, itemsJson: true }
    }),
    db.product.findMany({
      where: { warehouseId },
      select: { id: true, name: true, sku: true, rackId: true, requiresCold: true }
    }),
    db.rack.findMany({
      where: { zone: { warehouseId } },
      include: { zone: { select: { type: true } } },
      orderBy: [{ code: 'asc' }, { id: 'asc' }]
    })
  ]);

  const racks = dbRacks.map(rack => ({
    id: rack.id,
    code: rack.code,
    posX: rack.posX,
    posY: rack.posY,
    zoneType: rack.zone?.type ?? 'DRY_STORAGE'
  }));

  const { orderCount, racks: rackStats, picksByProduct } = computeRackHeat({
    orders,
    products,
    racks
  });
  const suggestions = suggestMoves({ products, racks, picksByProduct });

  return { days, orderCount, racks: rackStats, suggestions };
}

function register(ctx) {
  const { app, prisma } = ctx;

  const requireAuth = (req, res, next) => ctx.authenticateToken(req, res, next);
  const requireAdmin = (req, res, next) => ctx.authorizeAdmin(req, res, next);

  app.get('/api/warehouses/:id/rack-heat', async (req, res) => {
    try {
      const warehouseId = parsePositiveInt(req.params.id);
      if (warehouseId === null) {
        return sendProblem(res, 400, 'Geçersiz depo kimliği', 'Geçerli bir depo kimliği belirtilmelidir.', req);
      }

      const days = parseDays(req.query.days);
      if (days === null) {
        return sendProblem(res, 400, 'Geçersiz gün aralığı', 'Gün sayısı 1 ile 30 arasında olmalıdır.', req);
      }

      const warehouse = await prisma.warehouse.findUnique({
        where: { id: warehouseId },
        select: { id: true }
      });
      if (!warehouse) {
        return sendProblem(res, 404, 'Depo bulunamadı', 'Depo bulunamadı.', req);
      }

      const result = await loadWarehouseHeat(prisma, warehouseId, days, ctx.simNow());
      return res.json(result);
    } catch (error) {
      return sendProblem(res, 500, 'Raf ısı haritası alınamadı', error.message, req);
    }
  });

  app.post('/api/warehouses/:id/rack-moves', requireAuth, requireAdmin, async (req, res) => {
    try {
      const warehouseId = parsePositiveInt(req.params.id);
      if (warehouseId === null) {
        return sendProblem(res, 400, 'Geçersiz depo kimliği', 'Geçerli bir depo kimliği belirtilmelidir.', req);
      }

      const productId = parsePositiveInt(req.body?.productId);
      const toRackId = parsePositiveInt(req.body?.toRackId);
      if (productId === null || toRackId === null) {
        return sendProblem(res, 400, 'Eksik veya geçersiz bilgi', 'Geçerli ürün ve hedef raf kimliği gereklidir.', req);
      }

      const days = parseDays(req.body?.days ?? req.query?.days);
      if (days === null) {
        return sendProblem(res, 400, 'Geçersiz gün aralığı', 'Gün sayısı 1 ile 30 arasında olmalıdır.', req);
      }

      const [warehouse, product, toRack] = await Promise.all([
        prisma.warehouse.findUnique({
          where: { id: warehouseId },
          select: { id: true, name: true }
        }),
        prisma.product.findUnique({
          where: { id: productId },
          select: { id: true, name: true, sku: true, warehouseId: true, rackId: true, requiresCold: true }
        }),
        prisma.rack.findUnique({
          where: { id: toRackId },
          include: { zone: { select: { warehouseId: true, type: true } } }
        })
      ]);

      if (!warehouse) {
        return sendProblem(res, 404, 'Depo bulunamadı', 'Depo bulunamadı.', req);
      }
      if (!product) {
        return sendProblem(res, 404, 'Ürün bulunamadı', 'Ürün bulunamadı.', req);
      }
      if (product.warehouseId !== warehouseId) {
        return sendProblem(res, 400, 'Depo uyuşmazlığı', 'Ürün seçili depoya ait değil.', req);
      }
      if (!toRack) {
        return sendProblem(res, 404, 'Raf bulunamadı', 'Hedef raf bulunamadı.', req);
      }
      if (toRack.zone?.warehouseId !== warehouseId) {
        return sendProblem(res, 400, 'Depo uyuşmazlığı', 'Hedef raf seçili depoya ait değil.', req);
      }
      if (!rackFitsProduct(product, toRack)) {
        return sendProblem(
          res,
          400,
          'Soğuk zincir kuralı',
          'Soğuk zincir kuralı nedeniyle ürün bu rafa taşınamaz.',
          req
        );
      }

      const moved = await prisma.$transaction(async tx => {
        const { suggestions } = await loadWarehouseHeat(tx, warehouseId, days, ctx.simNow());
        const match = suggestions.find(
          suggestion => suggestion.productId === productId && suggestion.toRackId === toRackId
        );

        if (!match) {
          const conflict = new Error('Öneri artık geçerli değil, listeyi yenileyin.');
          conflict.status = 409;
          throw conflict;
        }

        await tx.product.update({
          where: { id: match.productId },
          data: { rackId: match.toRackId }
        });

        for (const swapped of match.swapWith) {
          await tx.product.update({
            where: { id: swapped.productId },
            data: { rackId: match.fromRackId }
          });
        }

        const swapNote =
          match.swapWith.length > 0
            ? ` Yerine ${match.swapWith.map(item => item.name).join(', ')} ${match.fromCode} rafına geçirildi.`
            : '';

        await tx.auditLog.create({
          data: {
            action: 'RAF_TASINDI',
            details: `${warehouse.name}: ${match.name} (${match.sku}) ürünü ${match.fromCode} rafından ${match.toCode} rafına taşındı.${swapNote}`
          }
        });

        return match;
      });

      ctx.io.emit('data_changed');
      return res.json({ ok: true, moved });
    } catch (error) {
      if (error.status === 409) {
        return sendProblem(res, 409, 'Öneri güncel değil', error.message, req);
      }
      return sendProblem(res, 500, 'Raf taşınamadı', error.message, req);
    }
  });
}

module.exports = { register };
