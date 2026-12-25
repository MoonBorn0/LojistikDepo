// Sefer çizelgesi saf mantığı (veritabanı erişimi yok)

const TR_OFFSET_MS = 3 * 3600000;
const DAY_MS = 24 * 3600000;
const MINUTE_MS = 60000;
const HOUR_MS = 3600000;

const BREAK_MS = 45 * MINUTE_MS;
const DAILY_REST_MS = 11 * HOUR_MS;
const REFUEL_MS = 20 * MINUTE_MS;
const WAITING_SERVICE_MS = 20 * MINUTE_MS;
const DEFAULT_BREAKDOWN_H = 8;
const SERVICE_HOURS = { TRUCK: 6, VAN: 4, DRONE: 1, PLANE: 8 };
const DEFAULT_SPEEDS = { TRUCK: 70, VAN: 40, DRONE: 60, PLANE: 750 };
const TYPE_ORDER = { TRUCK: 0, VAN: 1, PLANE: 2, DRONE: 3 };
const BASE_KINDS = new Set(['SEFER', 'DONUS', 'YUKLEME']);

function toMs(value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function toFiniteNumber(value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function parseTrDate(dateText) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  const dayStart = new Date(Date.UTC(year, month - 1, day) - TR_OFFSET_MS);
  const dayEnd = new Date(dayStart.getTime() + DAY_MS);
  return { date: match[0], dayStart, dayEnd };
}

function trDateString(value) {
  const ms = toMs(value);
  if (ms == null) return null;
  return new Date(ms + TR_OFFSET_MS).toISOString().slice(0, 10);
}

function formatTrTime(value) {
  const ms = toMs(value);
  if (ms == null) return null;
  const d = new Date(ms + TR_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function locativeTimeSuffix(hours, minutes) {
  const n = minutes === 0 ? hours : minutes;
  if (n === 0) return 'da';
  if (n === 40) return 'ta';
  if (n === 10 || n === 30) return 'da';
  if (n === 20 || n === 50) return 'de';
  const last = n % 10;
  if (last === 3 || last === 4 || last === 5) return 'te';
  if (last === 6 || last === 9) return 'da';
  return 'de';
}

function formatFreeLabel(freeAtMs, dayStartMs, dayEndMs) {
  const ms = toMs(freeAtMs);
  if (ms == null) return null;
  const d = new Date(ms + TR_OFFSET_MS);
  const hours = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const clock = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  const suffix = locativeTimeSuffix(hours, minutes);
  const nextDay = dayEndMs != null && ms >= dayEndMs;
  const prefix = nextDay ? 'Yarın ' : '';
  return `${prefix}${clock}'${suffix} boşalır`;
}

function speedForType(type, speeds) {
  const direct = toFiniteNumber(speeds?.[type]);
  if (direct != null && direct > 0) return direct;
  const fallback = toFiniteNumber(speeds?.TRUCK);
  if (fallback != null && fallback > 0) return fallback;
  return DEFAULT_SPEEDS[type] || DEFAULT_SPEEDS.TRUCK;
}

function isOnRoadStatus(status) {
  return status === 'Yolda' || status === 'Transferde';
}

function toLookupMap(source) {
  if (source instanceof Map) return source;
  const map = new Map();
  if (Array.isArray(source)) {
    for (const item of source) {
      if (item && item.id != null) map.set(item.id, item);
    }
  }
  return map;
}

function isBoundaryChar(ch) {
  return ch === undefined || /[\s,.;:!?()\-/]/.test(ch);
}

function matchLeadingPlate(text, sortedPlates) {
  if (!text) return null;
  for (const plate of sortedPlates) {
    if (text.startsWith(plate) && isBoundaryChar(text[plate.length])) {
      return plate;
    }
  }
  return null;
}

function extractPlateFromAudit(action, details, sortedPlates, plateSet) {
  const raw = String(details || '');
  if (!raw) return null;

  if (action === 'SURUCU_MOLA' || action === 'SURUCU_DINLENME' || action === 'SURUCU_DEVAM') {
    const regex = /\(([^)]+)\)/g;
    let match;
    while ((match = regex.exec(raw)) !== null) {
      const candidate = match[1].trim();
      if (plateSet.has(candidate)) return candidate;
    }
    return null;
  }

  if (action === 'BAKIM_BASLADI' || action === 'BAKIM_BITTI') {
    return matchLeadingPlate(raw.trimStart(), sortedPlates);
  }

  if (action === 'ARAC_ARIZASI' || action === 'ARAC_ONARILDI') {
    const cleaned = raw.replace(/^[^\p{L}\p{N}]+/u, '');
    return matchLeadingPlate(cleaned, sortedPlates);
  }

  return null;
}

function deliveryLabel(delivery, customerById, warehouseById) {
  if (delivery.isLoading) return 'Depodan yükleme';
  if (delivery.isReturn) return 'Depoya dönüş';
  if (delivery.customerId != null) {
    const customerName = customerById.get(delivery.customerId)?.name || delivery.customer?.name;
    if (customerName) return customerName;
  }
  if (delivery.warehouseId != null) {
    const warehouseName = warehouseById.get(delivery.warehouseId)?.name || delivery.warehouse?.name;
    if (warehouseName) return warehouseName;
  }
  return 'Sefer';
}

function computeRemainingKm(delivery) {
  const distKm = toFiniteNumber(delivery.distanceKm);
  if (distKm == null || distKm <= 0) return 0;
  const totalSteps = toFiniteNumber(delivery.totalSteps);
  const currentStep = Math.max(0, toFiniteNumber(delivery.currentStep) ?? 0);
  if (totalSteps != null && totalSteps > 0) {
    const remainingSteps = Math.max(0, totalSteps - currentStep);
    return distKm * (remainingSteps / totalSteps);
  }
  if (delivery.totalSteps == null) {
    return distKm;
  }
  return 0;
}

function clipSegment(seg, dayStartMs, dayEndMs) {
  if (!seg) return null;
  const rawStart = toMs(seg.start);
  const rawEnd = toMs(seg.end);
  if (rawStart == null || rawEnd == null || rawEnd <= rawStart) return null;
  const start = Math.max(rawStart, dayStartMs);
  const end = Math.min(rawEnd, dayEndMs);
  if (end <= start) return null;
  return {
    kind: seg.kind,
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    planned: Boolean(seg.planned),
    label: String(seg.label || ''),
    _startMs: start,
    _endMs: end
  };
}

function mergeIntervalMs(intervals) {
  const valid = intervals
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => a[0] - b[0]);
  if (valid.length === 0) return 0;

  let total = 0;
  let [curStart, curEnd] = valid[0];
  for (let i = 1; i < valid.length; i++) {
    const [s, e] = valid[i];
    if (s <= curEnd) {
      if (e > curEnd) curEnd = e;
    } else {
      total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  total += curEnd - curStart;
  return total;
}

function buildDeliverySegments(vehicle, vehicleDeliveries, customerById, warehouseById, nowMs, speeds) {
  const rawSegments = [];
  const speed = speedForType(vehicle.type, speeds);
  const waiting = [];
  let runningEndMs = null;

  for (let idx = 0; idx < vehicleDeliveries.length; idx++) {
    const delivery = vehicleDeliveries[idx];
    if (!delivery) continue;

    if (delivery.status === 'Sırada') {
      waiting.push({ delivery, idx });
      continue;
    }

    const startMs = toMs(delivery.departedSimAt);
    if (startMs == null) continue;

    const kind = delivery.isLoading ? 'YUKLEME' : delivery.isReturn ? 'DONUS' : 'SEFER';
    const label = deliveryLabel(delivery, customerById, warehouseById);

    if (delivery.status === 'Yolda') {
      const remainingKm = computeRemainingKm(delivery);
      const remainingMs = (remainingKm / speed) * HOUR_MS;
      const plannedEndMs = nowMs + remainingMs;
      const splitPoint = Math.max(startMs, nowMs);

      if (nowMs > startMs) {
        rawSegments.push({ kind, start: startMs, end: nowMs, planned: false, label });
      }
      if (plannedEndMs > splitPoint) {
        rawSegments.push({ kind, start: splitPoint, end: plannedEndMs, planned: true, label });
      }
      runningEndMs = runningEndMs == null ? plannedEndMs : Math.max(runningEndMs, plannedEndMs);
      continue;
    }

    const endMs = toMs(delivery.arrivedSimAt ?? delivery.arrivedAt);
    if (endMs == null || endMs <= startMs) continue;
    rawSegments.push({ kind, start: startMs, end: endMs, planned: false, label });
  }

  if (waiting.length > 0) {
    waiting.sort((a, b) => {
      const aId = toFiniteNumber(a.delivery.id);
      const bId = toFiniteNumber(b.delivery.id);
      if (aId != null && bId != null && aId !== bId) return aId - bId;
      return a.idx - b.idx;
    });

    let prevEndMs = runningEndMs != null ? Math.max(nowMs, runningEndMs) : nowMs;
    for (const { delivery } of waiting) {
      const kind = delivery.isLoading ? 'YUKLEME' : delivery.isReturn ? 'DONUS' : 'SEFER';
      const label = deliveryLabel(delivery, customerById, warehouseById);
      const legStartMs = prevEndMs;
      const plannedArrMs = toMs(delivery.plannedArrivalAt);
      let legEndMs;

      if (plannedArrMs != null && plannedArrMs > legStartMs) {
        legEndMs = plannedArrMs;
      } else {
        const distKm = Math.max(0, toFiniteNumber(delivery.distanceKm) ?? 0);
        const durationMs = (distKm / speed) * HOUR_MS + WAITING_SERVICE_MS;
        legEndMs = legStartMs + durationMs;
      }

      if (legEndMs > legStartMs) {
        rawSegments.push({ kind, start: legStartMs, end: legEndMs, planned: true, label });
        prevEndMs = legEndMs;
      }
    }
  }

  return rawSegments;
}

function buildRestSegments(vehicle, vehicleAudits, nowMs, isToday) {
  const rawSegments = [];
  const restEvents = vehicleAudits
    .filter(a => a.action === 'SURUCU_MOLA' || a.action === 'SURUCU_DINLENME' || a.action === 'SURUCU_DEVAM')
    .sort((a, b) => a._timeMs - b._timeMs);

  let openRest = null;

  for (const event of restEvents) {
    if (event.action === 'SURUCU_MOLA' || event.action === 'SURUCU_DINLENME') {
      if (openRest) {
        const closedEnd = Math.min(event._timeMs, openRest.startMs + openRest.nominalMs);
        if (closedEnd > openRest.startMs) {
          rawSegments.push({
            kind: openRest.kind,
            start: openRest.startMs,
            end: closedEnd,
            planned: false,
            label: openRest.label
          });
        }
      }
      const isDaily = event.action === 'SURUCU_DINLENME';
      openRest = {
        kind: isDaily ? 'DINLENME' : 'MOLA',
        startMs: event._timeMs,
        nominalMs: isDaily ? DAILY_REST_MS : BREAK_MS,
        label: isDaily ? 'Günlük dinlenme' : 'Mola'
      };
    } else if (event.action === 'SURUCU_DEVAM') {
      if (openRest && event._timeMs > openRest.startMs) {
        rawSegments.push({
          kind: openRest.kind,
          start: openRest.startMs,
          end: event._timeMs,
          planned: false,
          label: openRest.label
        });
        openRest = null;
      }
    }
  }

  const activeRestKind =
    vehicle.restType === 'MOLA' ? 'MOLA' :
    vehicle.restType === 'GUNLUK' ? 'DINLENME' :
    null;
  const restRemH = Math.max(0, toFiniteNumber(vehicle.restRemainingH) ?? 0);

  if (openRest) {
    const withinWindow = openRest.startMs <= nowMs && (nowMs - openRest.startMs) <= (openRest.nominalMs + 30 * MINUTE_MS);
    if (activeRestKind && openRest.kind === activeRestKind && withinWindow) {
      const plannedEndMs = nowMs + restRemH * HOUR_MS;
      if (nowMs > openRest.startMs) {
        rawSegments.push({
          kind: openRest.kind,
          start: openRest.startMs,
          end: nowMs,
          planned: false,
          label: openRest.label
        });
      }
      if (plannedEndMs > nowMs) {
        rawSegments.push({
          kind: openRest.kind,
          start: nowMs,
          end: plannedEndMs,
          planned: true,
          label: openRest.label
        });
      }
      return rawSegments;
    }

    rawSegments.push({
      kind: openRest.kind,
      start: openRest.startMs,
      end: openRest.startMs + openRest.nominalMs,
      planned: false,
      label: openRest.label
    });
  }

  if (activeRestKind && isToday) {
    const nominalMs = activeRestKind === 'DINLENME' ? DAILY_REST_MS : BREAK_MS;
    const label = activeRestKind === 'DINLENME' ? 'Günlük dinlenme' : 'Mola';
    const remMs = restRemH * HOUR_MS;
    const elapsedMs = Math.max(0, nominalMs - remMs);
    const inferredStartMs = nowMs - elapsedMs;
    const plannedEndMs = nowMs + remMs;

    if (nowMs > inferredStartMs) {
      rawSegments.push({ kind: activeRestKind, start: inferredStartMs, end: nowMs, planned: false, label });
    }
    if (plannedEndMs > nowMs) {
      rawSegments.push({ kind: activeRestKind, start: nowMs, end: plannedEndMs, planned: true, label });
    }
  }

  return rawSegments;
}

function buildRefuelSegments(vehicle, vehicleRefuels, nowMs) {
  const rawSegments = [];
  for (const refuel of vehicleRefuels) {
    if (!refuel || refuel.kind !== 'YOLDA') continue;
    const startMs = toMs(refuel.simAt ?? refuel.createdAt);
    if (startMs == null) continue;
    const endMs = startMs + REFUEL_MS;
    const label = String(refuel.location || 'Yakıt');

    if (vehicle.restType === 'YAKIT' && startMs < nowMs && endMs > nowMs) {
      rawSegments.push({ kind: 'YAKIT', start: startMs, end: nowMs, planned: false, label });
      rawSegments.push({ kind: 'YAKIT', start: nowMs, end: endMs, planned: true, label });
    } else {
      rawSegments.push({ kind: 'YAKIT', start: startMs, end: endMs, planned: false, label });
    }
  }
  return rawSegments;
}

function buildMaintenanceSegments(vehicle, vehicleAudits, nowMs, dayStartMs, isToday) {
  const rawSegments = [];
  const maintEvents = vehicleAudits
    .filter(a =>
      a.action === 'BAKIM_BASLADI' ||
      a.action === 'BAKIM_BITTI' ||
      a.action === 'ARAC_ARIZASI' ||
      a.action === 'ARAC_ONARILDI'
    )
    .sort((a, b) => a._timeMs - b._timeMs);

  const serviceMs = (SERVICE_HOURS[vehicle.type] || SERVICE_HOURS.TRUCK) * HOUR_MS;
  const breakdownMs = DEFAULT_BREAKDOWN_H * HOUR_MS;
  let openMaint = null;

  for (const event of maintEvents) {
    if (event.action === 'BAKIM_BASLADI' || event.action === 'ARAC_ARIZASI') {
      if (openMaint) {
        const closedEnd = Math.min(event._timeMs, openMaint.startMs + openMaint.nominalMs);
        if (closedEnd > openMaint.startMs) {
          rawSegments.push({
            kind: openMaint.kind,
            start: openMaint.startMs,
            end: closedEnd,
            planned: false,
            label: openMaint.label
          });
        }
      }
      const isBreakdown = event.action === 'ARAC_ARIZASI';
      openMaint = {
        kind: isBreakdown ? 'ARIZA' : 'BAKIM',
        startMs: event._timeMs,
        nominalMs: isBreakdown ? breakdownMs : serviceMs,
        label: isBreakdown ? 'Arıza' : 'Bakım'
      };
    } else if (event.action === 'BAKIM_BITTI' || event.action === 'ARAC_ONARILDI') {
      if (openMaint && event._timeMs > openMaint.startMs) {
        rawSegments.push({
          kind: openMaint.kind,
          start: openMaint.startMs,
          end: event._timeMs,
          planned: false,
          label: openMaint.label
        });
        openMaint = null;
      }
    }
  }

  const inMaintenance = vehicle.status === 'Bakımda';
  const remH = Math.max(0, toFiniteNumber(vehicle.maintenanceRemainingH) ?? 0);

  if (openMaint) {
    if (inMaintenance && openMaint.startMs <= nowMs) {
      if (nowMs > openMaint.startMs) {
        rawSegments.push({
          kind: openMaint.kind,
          start: openMaint.startMs,
          end: nowMs,
          planned: false,
          label: openMaint.label
        });
      }
      if (remH > 0) {
        rawSegments.push({
          kind: openMaint.kind,
          start: nowMs,
          end: nowMs + remH * HOUR_MS,
          planned: true,
          label: openMaint.label
        });
      }
      return rawSegments;
    }

    rawSegments.push({
      kind: openMaint.kind,
      start: openMaint.startMs,
      end: openMaint.startMs + openMaint.nominalMs,
      planned: false,
      label: openMaint.label
    });
  } else if (inMaintenance && isToday) {
    if (remH > 0) {
      const elapsedMs = Math.max(0, serviceMs - remH * HOUR_MS);
      const inferredStartMs = nowMs - elapsedMs;
      if (nowMs > inferredStartMs) {
        rawSegments.push({ kind: 'BAKIM', start: inferredStartMs, end: nowMs, planned: false, label: 'Bakım' });
      }
      rawSegments.push({ kind: 'BAKIM', start: nowMs, end: nowMs + remH * HOUR_MS, planned: true, label: 'Bakım' });
    } else if (nowMs > dayStartMs) {
      rawSegments.push({ kind: 'BAKIM', start: dayStartMs, end: nowMs, planned: false, label: 'Bakım' });
    }
  }

  return rawSegments;
}

function buildSchedule({
  vehicles = [],
  deliveries = [],
  audits = [],
  refuels = [],
  customers = [],
  warehouses = [],
  now,
  dayStart,
  dayEnd,
  speeds = DEFAULT_SPEEDS
} = {}) {
  const nowMs = toMs(now) ?? Date.now();
  const dayStartMs = toMs(dayStart) ?? (parseTrDate(trDateString(nowMs)).dayStart.getTime());
  const dayEndMs = toMs(dayEnd) ?? (dayStartMs + DAY_MS);
  const isToday = nowMs >= dayStartMs && nowMs < dayEndMs;

  const customerById = toLookupMap(customers);
  const warehouseById = toLookupMap(warehouses);

  const normalizedVehicles = Array.isArray(vehicles) ? vehicles.filter(Boolean) : [];
  const plateSet = new Set();
  for (const v of normalizedVehicles) {
    const plate = String(v.plate || '').trim();
    if (plate) plateSet.add(plate);
  }
  const sortedPlates = [...plateSet].sort((a, b) => b.length - a.length);

  const deliveriesByVehicle = new Map();
  for (const delivery of (Array.isArray(deliveries) ? deliveries : [])) {
    if (!delivery || delivery.vehicleId == null) continue;
    if (!deliveriesByVehicle.has(delivery.vehicleId)) deliveriesByVehicle.set(delivery.vehicleId, []);
    deliveriesByVehicle.get(delivery.vehicleId).push(delivery);
  }

  const auditsByPlate = new Map();
  for (const audit of (Array.isArray(audits) ? audits : [])) {
    if (!audit || !audit.action) continue;
    const timeMs = toMs(audit.simAt ?? audit.createdAt);
    if (timeMs == null) continue;
    const plate = extractPlateFromAudit(audit.action, audit.details, sortedPlates, plateSet);
    if (!plate) continue;
    if (!auditsByPlate.has(plate)) auditsByPlate.set(plate, []);
    auditsByPlate.get(plate).push({ ...audit, _timeMs: timeMs });
  }

  const refuelsByVehicleId = new Map();
  const refuelsByPlate = new Map();
  for (const refuel of (Array.isArray(refuels) ? refuels : [])) {
    if (!refuel) continue;
    if (refuel.vehicleId != null) {
      if (!refuelsByVehicleId.has(refuel.vehicleId)) refuelsByVehicleId.set(refuel.vehicleId, []);
      refuelsByVehicleId.get(refuel.vehicleId).push(refuel);
    } else if (refuel.plate) {
      const plate = String(refuel.plate).trim();
      if (!refuelsByPlate.has(plate)) refuelsByPlate.set(plate, []);
      refuelsByPlate.get(plate).push(refuel);
    }
  }

  const elapsedCutoffMs = Math.min(nowMs, dayEndMs);
  const elapsedMs = Math.max(0, elapsedCutoffMs - dayStartMs);

  let onRoad = 0;
  let idle = 0;
  let maintenance = 0;

  const builtVehicles = normalizedVehicles.map(vehicle => {
    const status = vehicle.status || 'Boşta';
    if (status === 'Bakımda') maintenance += 1;
    else if (isOnRoadStatus(status)) onRoad += 1;
    else if (status === 'Boşta') idle += 1;

    const plate = String(vehicle.plate || '').trim();
    const vDeliveries = deliveriesByVehicle.get(vehicle.id) || [];
    const vAudits = auditsByPlate.get(plate) || [];
    const vRefuels = [
      ...(refuelsByVehicleId.get(vehicle.id) || []),
      ...(refuelsByPlate.get(plate) || [])
    ];

    const rawSegments = [
      ...buildDeliverySegments(vehicle, vDeliveries, customerById, warehouseById, nowMs, speeds),
      ...buildRestSegments(vehicle, vAudits, nowMs, isToday),
      ...buildRefuelSegments(vehicle, vRefuels, nowMs),
      ...buildMaintenanceSegments(vehicle, vAudits, nowMs, dayStartMs, isToday)
    ];

    const clipped = rawSegments
      .map(seg => clipSegment(seg, dayStartMs, dayEndMs))
      .filter(Boolean)
      .sort((a, b) => {
        if (a._startMs !== b._startMs) return a._startMs - b._startMs;
        if (a._endMs !== b._endMs) return a._endMs - b._endMs;
        const aBase = BASE_KINDS.has(a.kind) ? 0 : 1;
        const bBase = BASE_KINDS.has(b.kind) ? 0 : 1;
        if (aBase !== bBase) return aBase - bBase;
        return Number(a.planned) - Number(b.planned);
      });

    let utilizationPct = null;
    if (elapsedMs > 0) {
      const activeTripIntervals = [];
      for (const seg of clipped) {
        if (!BASE_KINDS.has(seg.kind) || seg.planned) continue;
        const start = Math.max(seg._startMs, dayStartMs);
        const end = Math.min(seg._endMs, elapsedCutoffMs);
        if (end > start) activeTripIntervals.push([start, end]);
      }
      const mergedMs = mergeIntervalMs(activeTripIntervals);
      utilizationPct = Math.min(100, Math.max(0, Math.round((mergedMs / elapsedMs) * 100)));
    }

    let freeAtMs = null;
    if (isToday) {
      for (const seg of rawSegments) {
        if (!seg || !seg.planned) continue;
        const endMs = toMs(seg.end);
        if (endMs != null && endMs > nowMs && (freeAtMs == null || endMs > freeAtMs)) {
          freeAtMs = endMs;
        }
      }
    }

    const freeAt = freeAtMs != null ? new Date(freeAtMs).toISOString() : null;
    const freeLabel = !isToday
      ? null
      : freeAtMs != null
        ? formatFreeLabel(freeAtMs, dayStartMs, dayEndMs)
        : status === 'Bakımda'
          ? 'Bakımda'
          : status === 'Dinleniyor'
            ? 'Dinleniyor'
            : isOnRoadStatus(status)
              ? 'Kapıda bekliyor'
              : 'Boşta';

    const segments = clipped.map(({ kind, start, end, planned, label }) => ({
      kind,
      start,
      end,
      planned,
      label
    }));

    return {
      id: vehicle.id,
      plate,
      type: vehicle.type || 'TRUCK',
      driverName: vehicle.driverName || '',
      status,
      segments,
      utilizationPct,
      freeAt,
      freeLabel
    };
  });

  builtVehicles.sort((a, b) => {
    const aType = TYPE_ORDER[a.type] ?? 3;
    const bType = TYPE_ORDER[b.type] ?? 3;
    if (aType !== bType) return aType - bType;
    const aRoad = isOnRoadStatus(a.status) ? 0 : 1;
    const bRoad = isOnRoadStatus(b.status) ? 0 : 1;
    if (aRoad !== bRoad) return aRoad - bRoad;
    return a.plate.localeCompare(b.plate, 'tr');
  });

  return {
    date: trDateString(dayStartMs),
    now: new Date(nowMs).toISOString(),
    isToday,
    vehicles: builtVehicles,
    summary: { onRoad, idle, maintenance }
  };
}

module.exports = {
  buildSchedule,
  parseTrDate,
  trDateString,
  formatTrTime,
  formatFreeLabel,
  extractPlateFromAudit,
  mergeIntervalMs
};
