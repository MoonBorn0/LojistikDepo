import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  Fuel,
  Package,
  Snowflake,
  Wrench
} from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { PageHeader, EmptyState, Skeleton, Plate, stripEmoji } from './ui';
import { RollingNumber } from './LiveNumber';
import './alerts.css';

const LEVEL_CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const STOCK_GROUP_THRESHOLD = 6;
const HIGHLIGHT_MS = 1500;

const COLUMNS = [
  { key: 'now', title: 'Şimdi', sub: 'Hemen ilgilen', toneClass: 'alr-level-now' },
  { key: 'today', title: 'Bugün', sub: 'Gün bitmeden çöz', toneClass: 'alr-level-today' },
  { key: 'watch', title: 'İzle', sub: 'Yaklaşıyor', toneClass: 'alr-level-watch' }
];

const FILTERS = [
  { key: 'all', label: 'Tümü' },
  { key: 'stock', label: 'Stok' },
  { key: 'vehicle', label: 'Araç' },
  { key: 'driver', label: 'Sürücü' },
  { key: 'cold', label: 'Soğuk zincir' }
];

const INCIDENT_LABEL = {
  ARIZA: 'Araç arızası',
  YOL_KAPAMA: 'Yol kapanması',
  TRAFIK: 'Trafik gecikmesi',
  HAVA: 'Hava koşulu',
  GEOFENCE: 'Bölge uyarısı',
  SOGUK_ZINCIR: 'Soğuk zincir olayı',
  GECIKME: 'Sefer gecikmesi'
};

const KIND_PRIORITY = {
  incident: 0,
  cold: 1,
  maintenance: 2,
  fuel: 2,
  stock: 3,
  replenishment: 4,
  driver: 5
};

function toNum(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function formatHours(hours) {
  const n = toNum(hours);
  if (n === null) return '—';
  if (n <= 0) return '0 dk';
  const totalMin = Math.round(n * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} dk`;
  if (m === 0) return `${h} sa`;
  return `${h} sa ${m} dk`;
}

function formatTemp(v) {
  const n = toNum(v);
  return n !== null ? n.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—';
}

function formatBound(v) {
  const n = toNum(v);
  return n !== null ? n.toLocaleString('tr-TR', { maximumFractionDigits: 1 }) : '—';
}

function formatInt(v) {
  const n = toNum(v);
  return n !== null ? Math.round(n).toLocaleString('tr-TR') : '—';
}

function normText(v) {
  return String(v ?? '').trim().toLocaleLowerCase('tr');
}

function filterGroupOf(kind) {
  if (kind === 'stock' || kind === 'replenishment') return 'stock';
  if (kind === 'incident' || kind === 'fuel' || kind === 'maintenance') return 'vehicle';
  if (kind === 'driver') return 'driver';
  if (kind === 'cold') return 'cold';
  return 'vehicle';
}

function KindIcon({ kind }) {
  if (kind === 'incident') return <AlertTriangle size={15} aria-hidden="true" />;
  if (kind === 'cold') return <Snowflake size={15} aria-hidden="true" />;
  if (kind === 'fuel') return <Fuel size={15} aria-hidden="true" />;
  if (kind === 'maintenance') return <Wrench size={15} aria-hidden="true" />;
  if (kind === 'driver') return <Clock size={15} aria-hidden="true" />;
  return <Package size={15} aria-hidden="true" />;
}

function StockLevelBar({ pct, level }) {
  const hasPct = pct !== null && Number.isFinite(pct);
  const clamped = hasPct ? Math.max(0, Math.min(100, Math.round(pct))) : null;
  const filled =
    clamped === null ? 0 : clamped === 0 ? 0 : Math.max(1, Math.min(10, Math.round(clamped / 10)));
  const toneClass = level === 'now' ? 'is-crit' : 'is-warn';
  const ariaLabel = clamped !== null ? `Stok doluluğu yüzde ${clamped}` : 'Stok doluluğu bilinmiyor';

  return (
    <div className="alr-bar-row" role="img" aria-label={ariaLabel}>
      <div className="alr-bar-cells" aria-hidden="true">
        {LEVEL_CELLS.map((idx) => (
          <span
            key={idx}
            className={`alr-bar-cell${idx < filled ? ` ${toneClass}` : ''}`}
          />
        ))}
      </div>
      <span className="alr-bar-pct" aria-hidden="true">
        {clamped !== null ? `%${clamped}` : '—'}
      </span>
    </div>
  );
}

function findMatchingReplenishment(stockItem, repList, matchedIndices) {
  const stockWhId = stockItem.warehouseId ?? stockItem.warehouse?.id ?? null;
  const stockWhName = stockItem.warehouse?.name ?? '';

  const sameWarehouse = (r) => {
    if (stockWhId !== null && r.warehouseId !== null && r.warehouseId !== undefined) {
      return String(stockWhId) === String(r.warehouseId);
    }
    if (stockWhName && r.warehouseName) {
      return normText(stockWhName) === normText(r.warehouseName);
    }
    return true;
  };

  for (let i = 0; i < repList.length; i += 1) {
    if (matchedIndices.has(i)) continue;
    const r = repList[i];
    if (!r) continue;
    if (stockItem.id != null && r.productId != null && String(stockItem.id) === String(r.productId) && sameWarehouse(r)) {
      return i;
    }
  }

  for (let i = 0; i < repList.length; i += 1) {
    if (matchedIndices.has(i)) continue;
    const r = repList[i];
    if (!r) continue;
    const hasWhContext = (stockWhId !== null && r.warehouseId != null) || Boolean(stockWhName && r.warehouseName);
    if (!hasWhContext || !sameWarehouse(r)) continue;
    if (stockItem.sku && r.sku && normText(stockItem.sku) === normText(r.sku)) return i;
    if (stockItem.name && r.name && normText(stockItem.name) === normText(r.name)) return i;
  }

  return -1;
}

function compareItems(a, b) {
  const pa = KIND_PRIORITY[a.kind] ?? 99;
  const pb = KIND_PRIORITY[b.kind] ?? 99;
  if (pa !== pb) return pa - pb;

  const va = toNum(a.value);
  const vb = toNum(b.value);
  if (va !== null && vb !== null && va !== vb) {
    return va - vb;
  }
  if (va !== null && vb === null) return -1;
  if (va === null && vb !== null) return 1;

  return String(a.title ?? '').localeCompare(String(b.title ?? ''), 'tr', { sensitivity: 'base' });
}

export default function AlertsView() {
  const [incidents, setIncidents] = useState([]);
  const [alerts, setAlerts] = useState(null);
  const [coldAlarms, setColdAlarms] = useState([]);
  const [driverWarnings, setDriverWarnings] = useState([]);
  const [maintenanceWarnings, setMaintenanceWarnings] = useState([]);
  const [fuelWarnings, setFuelWarnings] = useState([]);
  const [replenishmentWarnings, setReplenishmentWarnings] = useState([]);
  const [plateByVehicle, setPlateByVehicle] = useState(() => ({}));
  const [settledSources, setSettledSources] = useState(() => ({
    incidents: false,
    alerts: false,
    cold: false,
    drivers: false,
    maintenance: false,
    replenishment: false
  }));
  const [filter, setFilter] = useState('all');
  const [expandedGroups, setExpandedGroups] = useState(() => ({}));
  const [freshIds, setFreshIds] = useState(() => new Set());

  const initializedRef = useRef(false);
  const seenIdsRef = useRef(new Set());
  const highlightTimersRef = useRef(new Map());

  const initialLoaded =
    settledSources.incidents &&
    settledSources.alerts &&
    settledSources.cold &&
    settledSources.drivers &&
    settledSources.maintenance &&
    settledSources.replenishment;

  useEffect(() => {
    let controller;
    let active = true;
    const markSettled = () => {
      if (active) setSettledSources((prev) => (prev.incidents ? prev : { ...prev, incidents: true }));
    };
    const load = () => {
      controller?.abort();
      controller = new AbortController();
      fetch(API_URL + '/api/incidents?active=1', {
        headers: { Authorization: 'Bearer ' + localStorage.getItem('token') },
        signal: controller.signal
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((rows) => {
          if (active && Array.isArray(rows)) setIncidents(rows);
        })
        .catch(() => {})
        .finally(markSettled);
    };
    const started = load;
    const clock = ({ simTime, shifted }) =>
      shifted
        ? load()
        : setIncidents((rows) =>
            rows.length
              ? rows.map((row) => ({
                  ...row,
                  remainingH: Math.max(0, row.durationH - (Date.parse(simTime) - Date.parse(row.simAt)) / 3600000)
                }))
              : rows
          );
    load();
    socket.on('connect', load);
    socket.on('vehicle_incident', started);
    socket.on('vehicle_incident_resolved', load);
    socket.on('sim_clock', clock);
    return () => {
      active = false;
      controller?.abort();
      socket.off('connect', load);
      socket.off('vehicle_incident', started);
      socket.off('vehicle_incident_resolved', load);
      socket.off('sim_clock', clock);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const authHeader = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });
    const markSettled = (key) => {
      if (active) setSettledSources((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
    };
    const collectPlates = (list) => {
      if (!active || !Array.isArray(list) || list.length === 0) return;
      setPlateByVehicle((prev) => {
        let changed = false;
        const next = { ...prev };
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i];
          if (item && item.vehicleId != null && item.plate) {
            const k = String(item.vehicleId);
            if (next[k] !== item.plate) {
              next[k] = item.plate;
              changed = true;
            }
          }
        }
        return changed ? next : prev;
      });
    };

    const loadAlerts = () => {
      fetch(`${API_URL}/api/alerts`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (active && Array.isArray(data)) setAlerts(data);
        })
        .catch(() => {})
        .finally(() => markSettled('alerts'));
    };
    const applyColdChain = (list) => {
      if (!active || !Array.isArray(list)) return;
      collectPlates(list);
      setColdAlarms(list.filter((item) => item && item.alarm));
    };
    const loadColdChain = () => {
      fetch(`${API_URL}/api/cold-chain`, { headers: authHeader() })
        .then((res) => (res.ok ? res.json() : null))
        .then(applyColdChain)
        .catch(() => {})
        .finally(() => markSettled('cold'));
    };
    const applyDriverHours = (list) => {
      if (!active || !Array.isArray(list)) return;
      collectPlates(list);
      setDriverWarnings(
        list.filter((item) => {
          if (!item || item.restType === 'YAKIT') return false;
          const driving = toNum(item.drivingHours);
          return item.restType === 'GUNLUK' || (driving !== null && driving >= 8);
        })
      );
    };
    const loadDriverHours = () => {
      fetch(`${API_URL}/api/drivers/hours`, { headers: authHeader() })
        .then((res) => (res.ok ? res.json() : null))
        .then(applyDriverHours)
        .catch(() => {})
        .finally(() => markSettled('drivers'));
    };
    const applyMaintenance = (list) => {
      if (!active || !Array.isArray(list)) return;
      collectPlates(list);
      setMaintenanceWarnings(list.filter((item) => item && item.status !== 'Bakımda' && (item.due || item.overdue)));
      setFuelWarnings(
        list.filter((item) => {
          if (!item || item.refueling) return false;
          if (!(item.type === 'TRUCK' || item.type === 'VAN' || !item.type)) return false;
          const pct = toNum(item.fuelPct);
          return pct !== null && pct < 20;
        })
      );
    };
    const loadMaintenance = () => {
      fetch(`${API_URL}/api/maintenance`, { headers: authHeader() })
        .then((res) => (res.ok ? res.json() : null))
        .then(applyMaintenance)
        .catch(() => {})
        .finally(() => markSettled('maintenance'));
    };
    const onMaintenanceChanged = (payload) => {
      if (Array.isArray(payload)) applyMaintenance(payload);
      else loadMaintenance();
    };
    const loadReplenishment = () => {
      fetch(`${API_URL}/api/replenishment/forecast`, { headers: authHeader() })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!active || !Array.isArray(data)) return;
          setReplenishmentWarnings(data.filter((item) => item && item.status === 'TUKENIYOR'));
        })
        .catch(() => {})
        .finally(() => markSettled('replenishment'));
    };
    const onDataChanged = () => {
      loadAlerts();
      loadMaintenance();
      loadReplenishment();
    };
    let timer;
    const scheduleDataChanged = () => {
      clearTimeout(timer);
      timer = setTimeout(onDataChanged, 600);
    };
    loadAlerts();
    loadColdChain();
    loadDriverHours();
    loadMaintenance();
    loadReplenishment();
    socket.on('data_changed', scheduleDataChanged);
    socket.on('cold_chain', applyColdChain);
    socket.on('driver_hours', applyDriverHours);
    socket.on('maintenance_changed', onMaintenanceChanged);
    socket.on('truck_refuel', loadMaintenance);
    socket.on('auto_purchase', loadReplenishment);
    return () => {
      active = false;
      clearTimeout(timer);
      socket.off('data_changed', scheduleDataChanged);
      socket.off('cold_chain', applyColdChain);
      socket.off('driver_hours', applyDriverHours);
      socket.off('maintenance_changed', onMaintenanceChanged);
      socket.off('truck_refuel', loadMaintenance);
      socket.off('auto_purchase', loadReplenishment);
    };
  }, []);

  const items = useMemo(() => {
    const list = [];

    for (let i = 0; i < incidents.length; i += 1) {
      const row = incidents[i];
      if (!row) continue;
      const plate =
        row.plate ||
        row.vehiclePlate ||
        row.vehicle?.plate ||
        (row.vehicleId != null ? plateByVehicle[String(row.vehicleId)] : null) ||
        null;
      const typeLabel = INCIDENT_LABEL[row.type] || 'Araç olayı';
      const cleanDetails = stripEmoji(row.details || '');
      const rem = toNum(row.remainingH);
      const remPart = rem !== null ? `Kalan ${formatHours(rem)}` : null;
      const detail = [cleanDetails || typeLabel, remPart].filter(Boolean).join(' · ');

      list.push({
        id: `incident-${row.id ?? `${row.vehicleId ?? i}`}`,
        level: row.type === 'ARIZA' ? 'now' : 'today',
        kind: 'incident',
        title: plate || typeLabel,
        isPlate: Boolean(plate),
        subtitle: plate ? typeLabel : '',
        detail,
        value: rem,
        to: '/map',
        action: 'Haritada gör'
      });
    }

    for (let i = 0; i < coldAlarms.length; i += 1) {
      const c = coldAlarms[i];
      if (!c) continue;
      list.push({
        id: `cold-${c.vehicleId ?? c.plate ?? i}`,
        level: 'now',
        kind: 'cold',
        title: c.plate || 'Soğuk zincir aracı',
        isPlate: Boolean(c.plate),
        subtitle: '',
        detail: `Dorse ${formatTemp(c.tempC)} °C · sınır ${formatBound(c.minC ?? 2)}–${formatBound(c.maxC ?? 8)} °C`,
        value: toNum(c.tempC),
        to: '/cargo',
        action: 'Yükü aç'
      });
    }

    for (let i = 0; i < maintenanceWarnings.length; i += 1) {
      const m = maintenanceWarnings[i];
      if (!m) continue;
      const kmSince = toNum(m.kmSinceService);
      const interval = toNum(m.serviceIntervalKm);
      const diff = kmSince !== null && interval !== null ? Math.round(interval - kmSince) : null;
      const isOverdue = Boolean(m.overdue) || (diff !== null && diff <= 0);
      const kmText = diff !== null ? Math.abs(diff).toLocaleString('tr-TR') : null;
      const detail = isOverdue
        ? (kmText !== null ? `Bakımı ${kmText} km geçti` : 'Bakım süresi geçti')
        : (kmText !== null ? `Bakıma ${kmText} km kaldı` : 'Bakım yaklaşıyor');

      list.push({
        id: `maint-${m.vehicleId ?? m.plate ?? i}`,
        level: isOverdue ? 'now' : 'watch',
        kind: 'maintenance',
        title: m.plate || 'Araç',
        isPlate: Boolean(m.plate),
        subtitle: '',
        detail,
        value: diff,
        to: '/',
        action: 'Filoyu aç'
      });
    }

    for (let i = 0; i < fuelWarnings.length; i += 1) {
      const f = fuelWarnings[i];
      if (!f) continue;
      const pct = toNum(f.fuelPct);
      const roundedPct = pct !== null ? Math.max(0, Math.round(pct)) : null;
      list.push({
        id: `fuel-${f.vehicleId ?? f.plate ?? i}`,
        level: 'today',
        kind: 'fuel',
        title: f.plate || 'Araç',
        isPlate: Boolean(f.plate),
        subtitle: '',
        detail: roundedPct !== null ? `Yakıtı azaldı (%${roundedPct})` : 'Yakıtı azaldı',
        value: roundedPct,
        to: '/',
        action: 'Filoyu aç'
      });
    }

    for (let i = 0; i < driverWarnings.length; i += 1) {
      const d = driverWarnings[i];
      if (!d) continue;
      const isDailyRest = d.restType === 'GUNLUK';
      const drivingH = toNum(d.drivingHours);
      const remDailyRaw = toNum(d.remainingDailyH);
      const remainingDaily =
        remDailyRaw !== null
          ? Math.max(0, remDailyRaw)
          : (drivingH !== null ? Math.max(0, 9 - drivingH) : null);
      const restRem = toNum(d.restRemainingH);
      const detail = isDailyRest
        ? `Günlük dinlenmede · ${formatHours(restRem)} kaldı`
        : `Bugün ${formatHours(drivingH)} sürdü · ${formatHours(remainingDaily)} kaldı`;

      list.push({
        id: `driver-${d.vehicleId ?? d.plate ?? i}`,
        level: 'watch',
        kind: 'driver',
        title: d.plate || d.driverName || 'Sürücü',
        isPlate: Boolean(d.plate),
        subtitle: d.plate && d.driverName ? d.driverName : '',
        detail,
        value: isDailyRest ? restRem : remainingDaily,
        to: '/',
        action: 'Filoyu aç'
      });
    }

    const stockRows = Array.isArray(alerts) ? alerts : [];
    const matchedRepIndices = new Set();

    for (let i = 0; i < stockRows.length; i += 1) {
      const a = stockRows[i];
      if (!a) continue;
      const qty = toNum(a.quantity);
      const minQty = toNum(a.minQuantity);
      const isCrit = qty !== null && (qty <= 0 || (minQty !== null && minQty > 0 && qty < minQty / 2));
      const level = isCrit ? 'now' : 'today';
      const ratio = qty !== null && minQty !== null && minQty > 0 ? qty / minQty : qty === 0 ? 0 : null;
      const stockPct = ratio !== null ? Math.max(0, Math.min(100, Math.round(ratio * 100))) : null;

      const repIdx = findMatchingReplenishment(a, replenishmentWarnings, matchedRepIndices);
      const rep = repIdx >= 0 ? replenishmentWarnings[repIdx] : null;
      if (repIdx >= 0) matchedRepIndices.add(repIdx);

      const baseDetail = `${formatInt(qty)} / ${formatInt(minQty)} adet`;
      const detail = rep
        ? `${baseDetail} · ${formatBound(rep.daysOfCover)} günde biter, tedarik ${formatBound(rep.leadTimeDays)} gün`
        : baseDetail;

      const warehouseName = a.warehouse?.name || rep?.warehouseName || '';

      list.push({
        id: `stock-${a.id ?? `${a.sku ?? i}-${warehouseName}`}`,
        level,
        kind: 'stock',
        title: a.name || a.sku || 'Ürün',
        isPlate: false,
        subtitle: warehouseName,
        warehouseName,
        detail,
        value: ratio,
        stockPct,
        to: '/inventory',
        action: 'Transfer planla'
      });
    }

    for (let i = 0; i < replenishmentWarnings.length; i += 1) {
      if (matchedRepIndices.has(i)) continue;
      const r = replenishmentWarnings[i];
      if (!r) continue;
      const warehouseName = r.warehouseName || '';
      list.push({
        id: `rep-${r.productId ?? r.sku ?? i}-${warehouseName}`,
        level: 'today',
        kind: 'replenishment',
        title: r.name || r.sku || 'Ürün',
        isPlate: false,
        subtitle: warehouseName,
        warehouseName,
        detail: `${formatBound(r.daysOfCover)} günde biter, tedarik ${formatBound(r.leadTimeDays)} gün`,
        value: toNum(r.daysOfCover),
        to: '/erp',
        action: 'Satın al'
      });
    }

    return list;
  }, [incidents, coldAlarms, maintenanceWarnings, fuelWarnings, driverWarnings, alerts, replenishmentWarnings, plateByVehicle]);

  useEffect(() => {
    if (!initialLoaded) return;
    const currentIds = new Set(items.map((it) => it.id));

    if (!initializedRef.current) {
      initializedRef.current = true;
      seenIdsRef.current = currentIds;
      return;
    }

    const added = [];
    for (let i = 0; i < items.length; i += 1) {
      const id = items[i].id;
      if (!seenIdsRef.current.has(id)) added.push(id);
    }
    seenIdsRef.current = currentIds;

    if (added.length === 0) return;

    setFreshIds((prev) => {
      const next = new Set(prev);
      for (let i = 0; i < added.length; i += 1) next.add(added[i]);
      return next;
    });

    for (let i = 0; i < added.length; i += 1) {
      const id = added[i];
      const existing = highlightTimersRef.current.get(id);
      if (existing) clearTimeout(existing);
      const timeoutId = setTimeout(() => {
        highlightTimersRef.current.delete(id);
        setFreshIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, HIGHLIGHT_MS);
      highlightTimersRef.current.set(id, timeoutId);
    }
  }, [initialLoaded, items]);

  useEffect(() => {
    const timers = highlightTimersRef.current;
    return () => {
      timers.forEach((timerId) => clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const filterCounts = useMemo(() => {
    const counts = { all: items.length, stock: 0, vehicle: 0, driver: 0, cold: 0 };
    for (let i = 0; i < items.length; i += 1) {
      const group = filterGroupOf(items[i].kind);
      counts[group] += 1;
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((it) => filterGroupOf(it.kind) === filter);
  }, [items, filter]);

  const columnsData = useMemo(() => {
    const byLevel = { now: [], today: [], watch: [] };
    for (let i = 0; i < filteredItems.length; i += 1) {
      const it = filteredItems[i];
      if (byLevel[it.level]) byLevel[it.level].push(it);
    }
    byLevel.now.sort(compareItems);
    byLevel.today.sort(compareItems);
    byLevel.watch.sort(compareItems);
    return byLevel;
  }, [filteredItems]);

  const toggleWarehouseGroup = (groupKey) => {
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  return (
    <div className="alr-page">
      <PageHeader
        title="Uyarılar"
        description="Öncelik sırasına göre ilgilenilmesi gerekenler."
      />

      {!initialLoaded ? (
        <div className="alr-board" aria-busy="true">
          {COLUMNS.map((col) => (
            <div key={col.key} className={`panel alr-skeleton-col ${col.toneClass}`}>
              <div className="alr-col-head">
                <div className="alr-col-heading">
                  <div className="alr-col-title-row">
                    <span className="alr-col-dot" aria-hidden="true" />
                    <h2 className="alr-col-title">{col.title}</h2>
                  </div>
                  <span className="alr-col-sub">{col.sub}</span>
                </div>
              </div>
              <Skeleton rows={4} height={24} />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="panel">
          <EmptyState icon={CheckCircle2} title="Her şey yolunda">
            Şu anda ilgilenilmesi gereken stok, araç, sürücü veya soğuk zincir uyarısı yok.
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="alr-filter-bar">
            <div className="segmented alr-filters" role="group" aria-label="Uyarı kategorileri">
              {FILTERS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={filter === opt.key ? 'is-active' : ''}
                  aria-pressed={filter === opt.key}
                  onClick={() => setFilter(opt.key)}
                >
                  <span>{opt.label}</span>
                  <span className="alr-filter-count">{filterCounts[opt.key]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="alr-board">
            {COLUMNS.map((col) => {
              const colItems = columnsData[col.key];
              const stockItems = colItems.filter((it) => it.kind === 'stock');
              const shouldGroupStock = stockItems.length > STOCK_GROUP_THRESHOLD;
              const nonStockItems = shouldGroupStock ? colItems.filter((it) => it.kind !== 'stock') : colItems;

              const warehouseGroups = [];
              if (shouldGroupStock) {
                const map = new Map();
                for (let i = 0; i < stockItems.length; i += 1) {
                  const it = stockItems[i];
                  const whLabel = it.warehouseName || 'Diğer depolar';
                  if (!map.has(whLabel)) map.set(whLabel, []);
                  map.get(whLabel).push(it);
                }
                map.forEach((groupItems, whLabel) => {
                  let minRatio = null;
                  for (let i = 0; i < groupItems.length; i += 1) {
                    const v = toNum(groupItems[i].value);
                    if (v !== null && (minRatio === null || v < minRatio)) minRatio = v;
                  }
                  warehouseGroups.push({
                    key: `${col.key}::${whLabel}`,
                    warehouseName: whLabel,
                    items: groupItems,
                    minRatio
                  });
                });
                warehouseGroups.sort((a, b) => {
                  if (a.minRatio !== null && b.minRatio !== null && a.minRatio !== b.minRatio) {
                    return a.minRatio - b.minRatio;
                  }
                  if (a.minRatio !== null && b.minRatio === null) return -1;
                  if (a.minRatio === null && b.minRatio !== null) return 1;
                  if (b.items.length !== a.items.length) return b.items.length - a.items.length;
                  return a.warehouseName.localeCompare(b.warehouseName, 'tr', { sensitivity: 'base' });
                });
              }

              return (
                <section
                  key={col.key}
                  className={`panel alr-col ${col.toneClass}`}
                  aria-label={`${col.title} uyarıları`}
                >
                  <header className="alr-col-head">
                    <div className="alr-col-heading">
                      <div className="alr-col-title-row">
                        <span className="alr-col-dot" aria-hidden="true" />
                        <h2 className="alr-col-title">{col.title}</h2>
                      </div>
                      <span className="alr-col-sub">{col.sub}</span>
                    </div>
                    <div className={`alr-col-count${colItems.length === 0 ? ' is-zero' : ''}`}>
                      <RollingNumber value={colItems.length} />
                    </div>
                  </header>

                  <div className="alr-col-body">
                    {colItems.length === 0 ? (
                      <div className="alr-col-empty">Burada bekleyen iş yok.</div>
                    ) : (
                      <>
                        {nonStockItems.map((item) => (
                          <article
                            key={item.id}
                            className={`alr-card${freshIds.has(item.id) ? ' is-fresh' : ''}`}
                          >
                            <div className="alr-card-head">
                              <span className="alr-icon">
                                <KindIcon kind={item.kind} />
                              </span>
                              <div className="alr-card-title-wrap">
                                <div className="alr-card-title-line">
                                  {item.isPlate ? (
                                    <Plate value={item.title} />
                                  ) : (
                                    <span className="alr-card-title">{item.title}</span>
                                  )}
                                </div>
                                {item.subtitle ? (
                                  <span className="alr-card-sub">{item.subtitle}</span>
                                ) : null}
                              </div>
                            </div>

                            <p className="alr-card-detail">{item.detail}</p>

                            {item.kind === 'stock' ? (
                              <StockLevelBar pct={item.stockPct} level={item.level} />
                            ) : null}

                            <div className="alr-card-foot">
                              <Link to={item.to} className="btn btn-sm alr-action-btn">
                                {item.action}
                                <ArrowRight size={13} aria-hidden="true" />
                              </Link>
                            </div>
                          </article>
                        ))}

                        {warehouseGroups.map((group, groupIdx) => {
                          const isOpen = Boolean(expandedGroups[group.key]);
                          const hasFresh = group.items.some((it) => freshIds.has(it.id));
                          const listId = `alr-grp-${col.key}-${groupIdx}`;
                          const worst = group.items[0];
                          return (
                            <article
                              key={group.key}
                              className={`alr-card${hasFresh ? ' is-fresh' : ''}`}
                            >
                              <button
                                type="button"
                                className="alr-group-toggle"
                                aria-expanded={isOpen}
                                aria-controls={listId}
                                onClick={() => toggleWarehouseGroup(group.key)}
                              >
                                <span className="alr-group-toggle-left">
                                  <span className="alr-icon">
                                    <Package size={15} aria-hidden="true" />
                                  </span>
                                  <span className="alr-group-label">
                                    {group.warehouseName} · {group.items.length} ürün
                                  </span>
                                </span>
                                <ChevronRight
                                  size={16}
                                  aria-hidden="true"
                                  className={`alr-group-chevron${isOpen ? ' is-open' : ''}`}
                                />
                              </button>

                              {!isOpen && worst ? (
                                <p className="alr-card-detail">
                                  En düşük: {worst.title} · {worst.detail}
                                </p>
                              ) : null}

                              {isOpen ? (
                                <ul id={listId} className="alr-group-list">
                                  {group.items.map((item) => (
                                    <li
                                      key={item.id}
                                      className={`alr-group-item${freshIds.has(item.id) ? ' is-fresh' : ''}`}
                                    >
                                      <span className="alr-group-item-title">{item.title}</span>
                                      <span className="alr-group-item-detail">{item.detail}</span>
                                      <StockLevelBar pct={item.stockPct} level={item.level} />
                                    </li>
                                  ))}
                                </ul>
                              ) : null}

                              <div className="alr-card-foot">
                                <Link to="/inventory" className="btn btn-sm alr-action-btn">
                                  Transfer planla
                                  <ArrowRight size={13} aria-hidden="true" />
                                </Link>
                              </div>
                            </article>
                          );
                        })}
                      </>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
