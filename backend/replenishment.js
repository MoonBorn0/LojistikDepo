const OPEN_STATUSES = ['BEKLIYOR', 'ONAYLANDI'];
const DAY_MS = 24 * 60 * 60 * 1000;

function n(value, fallback = 0) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; }
function demandForProduct(product, orders, now) {
  const cutoff = new Date(now.getTime() - 72 * 60 * 60 * 1000);
  let total = 0; let oldest = null;
  for (const order of orders) {
    const simAt = order.simAt ? new Date(order.simAt) : null;
    if (!simAt || simAt < cutoff || simAt > now) continue;
    let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch { continue; }
    for (const item of Array.isArray(items) ? items : []) {
      const sameProduct = Number(item.productId) === Number(product.id) || (item.sku && item.sku === product.sku);
      if (!sameProduct || Number(item.warehouseId) !== Number(product.warehouseId)) continue;
      total += Math.max(0, n(item.quantity));
      if (!oldest || simAt < oldest) oldest = simAt;
    }
  }
  if (!total || !oldest) return { dailyDemand: 0, observedDays: 0 };
  const observedDays = Math.max(0.25, Math.min(3, (now - oldest) / DAY_MS));
  return { dailyDemand: total / observedDays, observedDays };
}
function chooseSupplier(product, suppliers) {
  const category = String(product.category || '').toLocaleLowerCase('tr-TR');
  const matching = suppliers.filter(supplier => String(supplier.categories || '').split(',').some(item => item.trim().toLocaleLowerCase('tr-TR') === category));
  return (matching.length ? matching : suppliers).slice().sort((a, b) => n(b.reliability) - n(a.reliability) || n(a.leadTimeDays) - n(b.leadTimeDays))[0] || null;
}
function makeForecast(product, demand, supplier, openPo) {
  const dailyDemand = demand.dailyDemand;
  const leadTimeDays = n(supplier?.leadTimeDays, 0);
  const safetyStock = dailyDemand;
  const reorderPoint = Math.ceil(dailyDemand * leadTimeDays + safetyStock); // adet: tam sayıya yukarı yuvarla
  const orderUpTo = Math.ceil(reorderPoint + dailyDemand * 7);
  const quantity = n(product.quantity);
  const daysOfCover = dailyDemand > 0 ? quantity / dailyDemand : null;
  const status = quantity === 0 || (daysOfCover !== null && daysOfCover < leadTimeDays) ? 'TUKENIYOR' : quantity <= reorderPoint ? 'SIPARIS_NOKTASI' : 'YETERLI';
  return { productId: product.id, sku: product.sku, name: product.name, warehouseName: product.warehouse?.name, quantity, dailyDemand: Math.round(dailyDemand * 10) / 10, reorderPoint, orderUpTo, daysOfCover, leadTimeDays, supplierName: supplier?.name || null, openPo: openPo ? { poNumber: openPo.poNumber, quantity: openPo.quantity, expectedSimAt: openPo.expectedSimAt } : null, status, _dailyDemand: dailyDemand, _supplier: supplier };
}

function register(ctx) {
  const { app, prisma } = ctx;
  let running = false; let autoPoSequence = 0;
  async function readForecast() {
    const now = ctx.simNow();
    const [products, suppliers, orders, openPos] = await Promise.all([
      prisma.product.findMany({ include: { warehouse: true } }), prisma.supplier.findMany(),
      prisma.customerOrder.findMany({ where: { simAt: { not: null, gte: new Date(now.getTime() - 72 * 60 * 60 * 1000) }, }, select: { simAt: true, itemsJson: true } }),
      prisma.purchaseOrder.findMany({ where: { status: { in: OPEN_STATUSES } }, orderBy: { id: 'asc' } })
    ]);
    const forecasts = products.map(product => {
      const open = openPos.filter(po => po.productId === product.id && po.warehouseId === product.warehouseId);
      return makeForecast(product, demandForProduct(product, orders, now), chooseSupplier(product, suppliers), open[0] || null);
    });
    return { now, products, suppliers, forecasts, openPos };
  }
  app.get('/api/replenishment/forecast', async (req, res) => {
    try { const { forecasts } = await readForecast(); res.json(forecasts.sort((a, b) => ({ TUKENIYOR: 0, SIPARIS_NOKTASI: 1 }[a.status] ?? 2) - ({ TUKENIYOR: 0, SIPARIS_NOKTASI: 1 }[b.status] ?? 2) || (a.daysOfCover ?? Infinity) - (b.daysOfCover ?? Infinity) || a.productId - b.productId).map(({ _dailyDemand, _supplier, ...forecast }) => forecast)); }
    catch (error) { return ctx.sendProblem(res, 500, 'Stok tahmini alınamadı', error.message, req); }
  });
  async function openAutomaticOrders() {
    if (!ctx.automationState.autoProcurement) return;
    const state = await readForecast(); const bySku = new Map(); const forecastByProduct = new Map(state.forecasts.map(item => [item.productId, item]));
    for (const product of state.products) { if (!bySku.has(product.sku)) bySku.set(product.sku, []); bySku.get(product.sku).push(product); }
    for (const forecast of state.forecasts) {
      const product = state.products.find(item => item.id === forecast.productId); if (!product || !forecast._supplier) continue;
      const reorderPoint = forecast._dailyDemand > 0 ? forecast.reorderPoint : product.minQuantity;
      // Başka depodaki fazla (kendi hedef stoğunun üstü) ihtiyacı karşılıyorsa sipariş verilmez, transfer tercih edilir
      const needed = forecast._dailyDemand > 0 ? forecast.orderUpTo - n(product.quantity) : n(product.minQuantity) * 2 - n(product.quantity);
      const excessElsewhere = (bySku.get(product.sku) || []).some(other => {
        if (other.warehouseId === product.warehouseId) return false;
        const otherForecast = forecastByProduct.get(other.id);
        const target = otherForecast?._dailyDemand > 0 ? otherForecast.orderUpTo : n(other.minQuantity) * 2;
        return n(other.quantity) - target >= needed;
      });
      if (excessElsewhere || forecast.openPo || n(product.quantity) > reorderPoint) continue;
      const quantity = forecast._dailyDemand > 0 ? Math.max(1, Math.ceil(forecast.orderUpTo - n(product.quantity))) : Math.max(1, product.minQuantity * 2 - n(product.quantity));
      const now = state.now; const day = now.toISOString().slice(0, 10).replace(/-/g, '');
      const existingAutoCount = await prisma.purchaseOrder.count({ where: { poNumber: { startsWith: `PO-AUTO-${day}-` } } }); autoPoSequence = Math.max(autoPoSequence + 1, existingAutoCount + 1) % 10000;
      const poNumber = `PO-AUTO-${day}-${String(autoPoSequence).padStart(4, '0')}`; const unitCost = Number((n(product.unitPrice, 100) * 0.6).toFixed(2)); const leadTimeDays = n(forecast._supplier.leadTimeDays, 2);
      const expectedSimAt = new Date(now.getTime() + leadTimeDays * DAY_MS); const speed = Math.max(1, n(ctx.getSimulationSpeed(), 1)); const expectedDate = new Date(Date.now() + leadTimeDays * DAY_MS / speed); // 1x gerçek zaman
      const po = await prisma.purchaseOrder.create({ data: { poNumber, supplierId: forecast._supplier.id, warehouseId: product.warehouseId, productId: product.id, quantity, unitCost, totalCost: Math.round(quantity * unitCost), status: 'ONAYLANDI', lotNumber: `LOT-AUTO-${day}-${product.id}`, expiryDate: new Date(Date.now() + 180 * DAY_MS), expectedDate, expectedSimAt }, include: { supplier: true, warehouse: true, product: true } });
      const cover = forecast._dailyDemand > 0 ? `günlük talep ${forecast._dailyDemand.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}, stok ${forecast.daysOfCover.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} günde biter.` : 'Talep gözlenmedi.';
      await prisma.auditLog.create({ data: { action: 'OTOMATIK_TEDARIK', details: `${po.poNumber} ile ${po.warehouse.name} deposuna ${quantity} adet ${po.product.name} siparişi açıldı; ${cover}` } });
      ctx.io.emit('auto_purchase', { poNumber, supplierName: po.supplier.name, productName: product.name, warehouseName: po.warehouse.name, quantity }); ctx.io.emit('data_changed');
    }
  }
  async function receiveDueOrders() {
    const simNow = ctx.simNow(); const realNow = new Date();
    const due = await prisma.purchaseOrder.findMany({ where: { poNumber: { startsWith: 'PO-AUTO-' }, status: { in: OPEN_STATUSES }, OR: [{ expectedSimAt: { lte: simNow } }, { expectedSimAt: null, expectedDate: { lte: realNow } }] } });
    for (const po of due) { await ctx.receivePurchaseOrder(prisma, po.id, 'sistem'); ctx.io.emit('data_changed'); }
  }
  setInterval(async () => { if (running || ctx.getSimulationSpeed() === 0) return; running = true; try { await openAutomaticOrders(); await receiveDueOrders(); } catch (error) { console.error('Otomatik tedarik hatası:', error.message); } finally { running = false; } }, 1000);
}
module.exports = { register };
