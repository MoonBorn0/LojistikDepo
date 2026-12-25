// Depo içi raf ısı haritası ve yer değiştirme önerileri (saf fonksiyonlar)

const { parseOrderItems } = require('./server/picking');

const MAX_SUGGESTIONS = 5;

function parsePositiveId(value) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    typeof value === 'boolean'
  ) {
    return null;
  }
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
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

function parseItemQuantity(raw) {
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

function rackZoneType(rack) {
  return rack?.zoneType ?? rack?.zone?.type ?? 'DRY_STORAGE';
}

function rackDistance(rack) {
  const x = parseCoord(rack?.posX);
  const y = parseCoord(rack?.posY);
  if (x === null || y === null) return null;
  return x + y;
}

function rackFitsProduct(product, rack) {
  const isColdRack = rackZoneType(rack) === 'COLD_STORAGE';
  return Boolean(product?.requiresCold) ? isColdRack : !isColdRack;
}

function getPicks(picksByProduct, productId) {
  if (picksByProduct == null || productId === null || productId === undefined) {
    return 0;
  }
  let raw;
  if (picksByProduct instanceof Map) {
    raw = picksByProduct.has(productId)
      ? picksByProduct.get(productId)
      : picksByProduct.get(String(productId));
  } else if (typeof picksByProduct === 'object') {
    if (Object.prototype.hasOwnProperty.call(picksByProduct, productId)) {
      raw = picksByProduct[productId];
    } else if (Object.prototype.hasOwnProperty.call(picksByProduct, String(productId))) {
      raw = picksByProduct[String(productId)];
    }
  }
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
    return 0;
  }
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function roundMeters(value) {
  return Math.round(value * 100) / 100;
}

function computeRackHeat({ orders = [], products = [], racks = [] }) {
  const safeOrders = Array.isArray(orders) ? orders : [];
  const safeProducts = Array.isArray(products) ? products : [];
  const safeRacks = Array.isArray(racks) ? racks : [];

  const productById = new Map();
  for (const product of safeProducts) {
    const id = parsePositiveId(product?.id);
    if (id !== null) productById.set(id, product);
  }

  const rackStatsById = new Map();
  for (const rack of safeRacks) {
    const id = parsePositiveId(rack?.id);
    if (id === null) continue;
    rackStatsById.set(id, {
      rackId: id,
      code: String(rack.code ?? ''),
      picks: 0,
      units: 0
    });
  }

  const picksByProduct = new Map();
  let orderCount = 0;

  for (const order of safeOrders) {
    if (!order || order.status === 'IPTAL') continue;
    const rawItems = parseOrderItems(order.itemsJson);
    if (rawItems.length === 0) continue;

    const seenRacks = new Set();
    const seenProducts = new Set();
    let belongsToWarehouse = false;

    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const productId = parsePositiveId(raw.productId);
      if (productId === null) continue;

      const product = productById.get(productId);
      if (!product) continue;

      belongsToWarehouse = true;

      if (!seenProducts.has(productId)) {
        seenProducts.add(productId);
        picksByProduct.set(productId, (picksByProduct.get(productId) || 0) + 1);
      }

      const rackId = parsePositiveId(product.rackId);
      if (rackId === null) continue;
      const stat = rackStatsById.get(rackId);
      if (!stat) continue;

      stat.units += parseItemQuantity(raw);
      if (!seenRacks.has(rackId)) {
        seenRacks.add(rackId);
        stat.picks += 1;
      }
    }

    if (belongsToWarehouse) {
      orderCount += 1;
    }
  }

  return {
    orderCount,
    racks: [...rackStatsById.values()],
    picksByProduct
  };
}

function suggestMoves({ products = [], racks = [], picksByProduct }) {
  const safeProducts = Array.isArray(products) ? products : [];
  const safeRacks = Array.isArray(racks) ? racks : [];

  const rackById = new Map();
  const distanceByRackId = new Map();
  const validRacks = [];

  for (const rack of safeRacks) {
    const id = parsePositiveId(rack?.id);
    const dist = rackDistance(rack);
    if (id === null || dist === null) continue;
    rackById.set(id, rack);
    distanceByRackId.set(id, dist);
    validRacks.push(rack);
  }

  if (validRacks.length < 2) return [];

  const sortedRacks = validRacks.slice().sort((a, b) => {
    const distDiff = distanceByRackId.get(Number(a.id)) - distanceByRackId.get(Number(b.id));
    if (distDiff !== 0) return distDiff;
    const codeA = String(a.code ?? '');
    const codeB = String(b.code ?? '');
    if (codeA !== codeB) return codeA < codeB ? -1 : 1;
    return Number(a.id) - Number(b.id);
  });

  const productsByRackId = new Map();
  const candidates = [];

  for (const product of safeProducts) {
    const productId = parsePositiveId(product?.id);
    const rackId = parsePositiveId(product?.rackId);
    if (productId === null || rackId === null) continue;
    if (!rackById.has(rackId)) continue;

    if (!productsByRackId.has(rackId)) {
      productsByRackId.set(rackId, []);
    }
    productsByRackId.get(rackId).push(product);

    const picks = getPicks(picksByProduct, productId);
    if (picks > 0) {
      candidates.push({
        product,
        productId,
        rackId,
        picks,
        fromDist: distanceByRackId.get(rackId)
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.picks !== a.picks) return b.picks - a.picks;
    if (b.fromDist !== a.fromDist) return b.fromDist - a.fromDist;
    return a.productId - b.productId;
  });

  const usedProducts = new Set();
  const usedRacks = new Set();
  const suggestions = [];

  for (const candidate of candidates) {
    const { product, productId, rackId: fromRackId, picks, fromDist } = candidate;
    if (usedProducts.has(productId) || usedRacks.has(fromRackId)) continue;

    const fromRack = rackById.get(fromRackId);

    for (const targetRack of sortedRacks) {
      const toRackId = Number(targetRack.id);
      if (toRackId === fromRackId) continue;
      if (usedRacks.has(toRackId)) continue;

      const toDist = distanceByRackId.get(toRackId);
      if (toDist >= fromDist) break;

      if (!rackFitsProduct(product, targetRack)) continue;

      const residents = productsByRackId.get(toRackId) || [];
      if (residents.some(resident => usedProducts.has(Number(resident.id)))) continue;
      if (residents.some(resident => getPicks(picksByProduct, Number(resident.id)) >= picks)) {
        continue;
      }
      if (residents.some(resident => !rackFitsProduct(resident, fromRack))) continue;

      const distanceDiff = fromDist - toDist;
      const swappedPicks = residents.reduce(
        (sum, resident) => sum + getPicks(picksByProduct, Number(resident.id)),
        0
      );
      const savedMeters = roundMeters(2 * distanceDiff * picks - 2 * distanceDiff * swappedPicks);
      if (savedMeters <= 0) continue;

      suggestions.push({
        productId,
        name: String(product.name ?? ''),
        sku: String(product.sku ?? ''),
        picks,
        fromRackId,
        fromCode: String(fromRack.code ?? ''),
        toRackId,
        toCode: String(targetRack.code ?? ''),
        swapWith: residents.map(resident => ({
          productId: Number(resident.id),
          name: String(resident.name ?? '')
        })),
        savedMeters
      });

      usedProducts.add(productId);
      for (const resident of residents) {
        usedProducts.add(Number(resident.id));
      }
      usedRacks.add(fromRackId);
      usedRacks.add(toRackId);
      break;
    }
  }

  suggestions.sort((a, b) => {
    if (b.savedMeters !== a.savedMeters) return b.savedMeters - a.savedMeters;
    if (b.picks !== a.picks) return b.picks - a.picks;
    return a.productId - b.productId;
  });

  return suggestions.slice(0, MAX_SUGGESTIONS);
}

module.exports = {
  parseItemQuantity,
  rackDistance,
  rackFitsProduct,
  computeRackHeat,
  suggestMoves
};
