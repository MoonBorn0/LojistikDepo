// Depo içi sipariş toplama yardımcıları (saf fonksiyonlar + raf atama)

function parseOrderItems(itemsJson) {
  if (!itemsJson) return [];
  if (Array.isArray(itemsJson)) return itemsJson;
  if (typeof itemsJson !== 'string') return [];
  try {
    const parsed = JSON.parse(itemsJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseQty(raw) {
  const candidate = raw?.quantity ?? raw?.qty;
  if (
    candidate === null ||
    candidate === undefined ||
    candidate === '' ||
    typeof candidate === 'boolean'
  ) {
    return 1;
  }
  const num = Number(candidate);
  return Number.isFinite(num) && num > 0 ? num : 1;
}

function parseCoord(value) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    typeof value === 'boolean'
  ) {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function productCountOf(rack) {
  const raw = rack?.productCount;
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
    return 0;
  }
  const num = Number(raw);
  return Number.isFinite(num) ? num : 0;
}

function chooseRack(product, racks) {
  if (!Array.isArray(racks) || racks.length === 0) return null;
  const isCold = Boolean(product?.requiresCold);
  const matching = racks.filter(rack =>
    isCold ? rack.zoneType === 'COLD_STORAGE' : rack.zoneType !== 'COLD_STORAGE'
  );
  const candidates = matching.length > 0 ? matching : racks;

  let best = candidates[0];
  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const diff = productCountOf(candidate) - productCountOf(best);
    if (diff < 0) {
      best = candidate;
    } else if (diff === 0) {
      const codeA = String(candidate.code ?? '');
      const codeB = String(best.code ?? '');
      if (codeA < codeB) best = candidate;
    }
  }
  return best;
}

async function ensureRacks(prisma, warehouseId) {
  const whId = Number(warehouseId);
  if (!Number.isInteger(whId) || whId <= 0) return;

  const unplaced = await prisma.product.findMany({
    where: { warehouseId: whId, rackId: null },
    orderBy: { id: 'asc' }
  });
  if (unplaced.length === 0) return;

  const dbRacks = await prisma.rack.findMany({
    where: { zone: { warehouseId: whId } },
    include: {
      zone: { select: { type: true } },
      products: { select: { id: true } }
    }
  });
  if (dbRacks.length === 0) return;

  const racks = dbRacks.map(rack => ({
    id: rack.id,
    code: rack.code,
    zoneType: rack.zone?.type ?? 'DRY_STORAGE',
    productCount: Array.isArray(rack.products) ? rack.products.length : 0
  }));

  for (const product of unplaced) {
    const chosen = chooseRack(product, racks);
    if (!chosen) continue;
    await prisma.product.update({
      where: { id: product.id },
      data: { rackId: chosen.id }
    });
    chosen.productCount += 1;
  }
}

function lookupMapOrObject(collection, key) {
  if (collection == null || key === null || key === undefined) return null;
  if (collection instanceof Map) {
    if (collection.has(key)) return collection.get(key);
    const numKey = Number(key);
    if (Number.isFinite(numKey) && collection.has(numKey)) return collection.get(numKey);
    const strKey = String(key);
    if (collection.has(strKey)) return collection.get(strKey);
    return null;
  }
  if (Object.prototype.hasOwnProperty.call(collection, key)) return collection[key];
  const strKey = String(key);
  if (Object.prototype.hasOwnProperty.call(collection, strKey)) return collection[strKey];
  return null;
}

function buildPickItems(orders, productsById, productsBySku = null) {
  const safeOrders = Array.isArray(orders) ? orders : [];
  const itemsByProductId = new Map();
  const missingByKey = new Map();
  const unkeyedMissing = [];

  for (const order of safeOrders) {
    if (!order) continue;
    const rawItems = parseOrderItems(order.itemsJson);
    if (rawItems.length === 0) continue;

    const orderLabel =
      order.orderNumber !== null &&
      order.orderNumber !== undefined &&
      String(order.orderNumber).trim() !== ''
        ? String(order.orderNumber).trim()
        : order.id !== null && order.id !== undefined
          ? `#${order.id}`
          : null;

    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const qty = parseQty(raw);

      const hasProductId =
        raw.productId !== null &&
        raw.productId !== undefined &&
        raw.productId !== '' &&
        typeof raw.productId !== 'boolean';

      let product = null;
      if (hasProductId) {
        const pid = Number(raw.productId);
        if (Number.isFinite(pid)) {
          product = lookupMapOrObject(productsById, pid);
        }
      } else if (raw.sku && productsBySku) {
        const hasWh =
          raw.warehouseId !== null &&
          raw.warehouseId !== undefined &&
          raw.warehouseId !== '' &&
          Number.isFinite(Number(raw.warehouseId));
        if (hasWh) {
          product = lookupMapOrObject(productsBySku, `${raw.sku}::${Number(raw.warehouseId)}`);
        } else {
          product = lookupMapOrObject(productsBySku, String(raw.sku));
        }
      }

      const rack = product?.rack ?? null;
      const rackCode = rack?.code ? String(rack.code).trim() : '';
      const posX = parseCoord(rack?.posX);
      const posY = parseCoord(rack?.posY);

      if (!product || !rack || !rackCode || posX === null || posY === null) {
        const name = product?.name ?? raw.name ?? 'Ürün';
        const sku = product?.sku ?? raw.sku ?? '';
        const missKey =
          product?.id != null
            ? `id:${product.id}`
            : hasProductId
              ? `rawId:${raw.productId}`
              : sku
                ? `sku:${sku}`
                : name
                  ? `name:${name}`
                  : null;
        if (missKey) {
          const existing = missingByKey.get(missKey);
          if (existing) {
            existing.qty += qty;
          } else {
            missingByKey.set(missKey, {
              name,
              sku,
              qty,
              reason: 'Rafı tanımlı değil'
            });
          }
        } else {
          unkeyedMissing.push({
            name,
            sku,
            qty,
            reason: 'Rafı tanımlı değil'
          });
        }
        continue;
      }

      const key = product.id;
      const existing = itemsByProductId.get(key);
      if (existing) {
        existing.qty += qty;
        if (orderLabel && !existing.orderNumbers.includes(orderLabel)) {
          existing.orderNumbers.push(orderLabel);
        }
      } else {
        itemsByProductId.set(key, {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          rackCode,
          posX,
          posY,
          qty,
          orderNumbers: orderLabel ? [orderLabel] : []
        });
      }
    }
  }

  return {
    items: [...itemsByProductId.values()],
    missing: [...missingByKey.values(), ...unkeyedMissing]
  };
}

module.exports = {
  chooseRack,
  ensureRacks,
  buildPickItems,
  parseOrderItems
};
