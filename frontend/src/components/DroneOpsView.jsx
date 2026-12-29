import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Polyline, Circle, Tooltip, useMap } from 'react-leaflet';
import { Clock, Inbox, Plane, Video, Zap } from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import FlyingDrones from './FlyingDrones';
import {
  PageHeader,
  EmptyState,
  Skeleton,
  Plate,
  cssVar,
  vehicleIcon,
  idleDroneIcon,
  warehouseIcon,
  hubIcon,
  routeStyle,
  uniqueRoutes,
  MAP_TILES,
  NETWORK_BOUNDS,
  stripEmoji
} from './ui';
import './operasyon.css';

const DEFAULT_OVERVIEW = {
  limits: { maxPayloadKg: 2, maxRangeKm: 15 },
  simSpeed: 1,
  receivedAt: null,
  drones: [],
  warehouses: [],
  history: [],
  queue: [],
  automation: { autoSales: true, autoDispatch: true, autoProcurement: true, lastSaleAt: null, salesToday: 0 }
};

const getJson = (path) => {
  const token = localStorage.getItem('token');
  const options = token ? { headers: { Authorization: `Bearer ${token}` } } : undefined;
  return fetch(`${API_URL}${path}`, options)
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);
};

const isFlying = (drone) => drone.status === 'Transferde' || drone.status === 'Yolda';
const isMaintenance = (drone) => drone.status === 'Bakımda';

const hasCoords = (item) =>
  item && Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude));

function isToday(value) {
  if (!value) return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

function formatRelativeTime(value) {
  if (!value) return '—';
  const ts = new Date(value).getTime();
  if (!Number.isFinite(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Az önce';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${Math.max(1, diffMin)} dk önce`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} sa önce`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} gün önce`;
}

function isFiniteNum(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function formatMetric(value) {
  if (!isFiniteNum(value)) return '—';
  return Number(value).toLocaleString('tr-TR', { maximumFractionDigits: 1 });
}

function formatDecimal(value) {
  if (!isFiniteNum(value)) return '—';
  return Number(value).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function droneRank(drone) {
  if (isFlying(drone)) return 0;
  if (isMaintenance(drone)) return 2;
  return 1;
}

function isHubHome(home) {
  if (!home) return false;
  return Boolean(home.isHub || /dağıtım merkezi/i.test(String(home.name || '')));
}

function getDroneCity(drone) {
  if (drone?.city) return String(drone.city).trim();
  if (drone?.homeWarehouse?.city) return String(drone.homeWarehouse.city).trim();
  if (drone?.homeWarehouse?.name) {
    const first = String(drone.homeWarehouse.name).trim().split(/\s+/)[0];
    if (first) return first;
  }
  return 'Diğer';
}

function statusBadge(drone) {
  if (isFlying(drone)) return <span className="badge badge-info">Uçuşta</span>;
  if (isMaintenance(drone)) return <span className="badge badge-warn">Bakımda</span>;
  return <span className="badge badge-ok">Depoda</span>;
}

const ROTOR_POSITIONS = [
  { x: 18, y: 18, ccw: false },
  { x: 66, y: 18, ccw: true },
  { x: 18, y: 66, ccw: true },
  { x: 66, y: 66, ccw: false }
];

function DroneIllustration() {
  return (
    <svg className="op-drone-svg" viewBox="0 0 84 84" fill="none" aria-hidden="true">
      <line x1="20" y1="20" x2="64" y2="64" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      <line x1="64" y1="20" x2="20" y2="64" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      <rect x="33" y="30" width="18" height="24" rx="5" fill="var(--surface)" stroke="currentColor" strokeWidth="2.5" />
      <circle cx="42" cy="36" r="2.2" fill="currentColor" />
      {ROTOR_POSITIONS.map((pos, idx) => (
        <g key={idx} transform={`translate(${pos.x} ${pos.y})`}>
          <circle cx="0" cy="0" r="13" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
          <g className={`op-drone-rotor${pos.ccw ? ' is-ccw' : ''}`}>
            <rect x="-12.5" y="-1.75" width="25" height="3.5" rx="1.75" fill="currentColor" fillOpacity="0.88" />
          </g>
          <circle cx="0" cy="0" r="3" fill="var(--surface)" stroke="currentColor" strokeWidth="2" />
        </g>
      ))}
    </svg>
  );
}

function MapFocusController({ target }) {
  const map = useMap();

  useEffect(() => {
    if (!target) return;
    const { lat, lng } = target;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      map.setView([lat, lng], 13, { animate: false });
    } else {
      map.flyTo([lat, lng], 13);
    }
  }, [map, target]);

  return null;
}

const AUTOMATION_ITEMS = [
  { key: 'autoSales', label: 'Otomatik satış' },
  { key: 'autoDispatch', label: 'Otomatik drone dağıtımı' },
  { key: 'autoProcurement', label: 'Otomatik tedarik' }
];

export default function DroneOpsView({ activeRoutes }) {
  const [overview, setOverview] = useState(DEFAULT_OVERVIEW);
  const [loaded, setLoaded] = useState(false);
  const [routes, setRoutes] = useState({});
  const [noFlyZones, setNoFlyZones] = useState([]);
  const [automationBusy, setAutomationBusy] = useState(false);
  const [weatherBusyId, setWeatherBusyId] = useState(null);
  const [selectedDroneId, setSelectedDroneId] = useState(null);
  const [mapFocus, setMapFocus] = useState(null);

  const mountedRef = useRef(true);
  const overviewInFlightRef = useRef(false);
  const overviewPendingRef = useRef(false);
  const focusSeqRef = useRef(0);

  const loadOverview = useCallback((queueIfBusy = false) => {
    if (overviewInFlightRef.current) {
      if (queueIfBusy) overviewPendingRef.current = true;
      return;
    }
    overviewInFlightRef.current = true;
    getJson('/api/drones/overview')
      .then(data => {
        if (!mountedRef.current || !data) return;
        const receivedAt = performance.now();
        setOverview(prev => ({
          limits: data.limits || DEFAULT_OVERVIEW.limits,
          simSpeed: isFiniteNum(data.simSpeed) ? Number(data.simSpeed) : prev.simSpeed,
          receivedAt,
          drones: Array.isArray(data.drones) ? data.drones : [],
          warehouses: Array.isArray(data.warehouses) ? data.warehouses : [],
          history: Array.isArray(data.history) ? data.history : [],
          queue: Array.isArray(data.queue) ? data.queue : [],
          automation: data.automation ? { ...prev.automation, ...data.automation } : prev.automation
        }));
        setLoaded(true);
      })
      .finally(() => {
        overviewInFlightRef.current = false;
        if (overviewPendingRef.current && mountedRef.current) {
          overviewPendingRef.current = false;
          loadOverview(false);
        }
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    let timer;
    let weatherTimer;

    const load = () => {
      loadOverview(true);
      getJson('/api/active-routes').then(data => {
        if (!cancelled && data && typeof data === 'object') {
          setRoutes(data);
        }
      });
    };

    const loadNoFlyZones = () => {
      getJson('/api/no-fly-zones').then(data => {
        if (!cancelled && Array.isArray(data)) {
          setNoFlyZones(data);
        }
      });
    };

    const scheduleLoad = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 600);
    };

    const scheduleWeatherLoad = () => {
      clearTimeout(weatherTimer);
      weatherTimer = setTimeout(load, 2000);
    };

    const onNoFlyZones = (list) => {
      if (!cancelled && Array.isArray(list)) {
        setNoFlyZones(list);
      }
      scheduleLoad();
    };

    const onLocation = (data) => {
      if (!data || data.id == null) return;
      setOverview(prev => {
        if (!prev.drones.some(d => d.id === data.id)) return prev;
        return {
          ...prev,
          drones: prev.drones.map(d =>
            d.id === data.id
              ? { ...d, latitude: data.latitude, longitude: data.longitude, status: data.status }
              : d
          )
        };
      });
    };

    const onDroneBattery = (list) => {
      if (cancelled || !Array.isArray(list) || list.length === 0) return;
      const byId = new Map(
        list.filter(item => item && item.id != null).map(item => [String(item.id), item])
      );
      if (byId.size === 0) return;
      setOverview(prev => {
        let changed = false;
        const nextDrones = prev.drones.map(d => {
          const patch = byId.get(String(d.id));
          if (!patch) return d;
          const nextBattery = patch.batteryPct !== undefined ? patch.batteryPct : d.batteryPct;
          const nextCharging = patch.charging !== undefined ? Boolean(patch.charging) : d.charging;
          if (nextBattery === d.batteryPct && nextCharging === d.charging) return d;
          changed = true;
          return { ...d, batteryPct: nextBattery, charging: nextCharging };
        });
        return changed ? { ...prev, drones: nextDrones } : prev;
      });
    };

    const onDroneWeather = (payload) => {
      if (cancelled) return;
      const items = Array.isArray(payload)
        ? payload
        : (payload && typeof payload === 'object' ? [payload] : []);
      const updates = new Map();
      for (const item of items) {
        const wid = item?.warehouseId ?? item?.id;
        if (wid != null && item?.weather && typeof item.weather === 'object') {
          updates.set(String(wid), item.weather);
        }
      }
      if (updates.size === 0) {
        scheduleWeatherLoad();
        return;
      }
      setOverview(prev => {
        let changed = false;
        const nextWarehouses = prev.warehouses.map(w => {
          const wx = updates.get(String(w.id));
          if (!wx) return w;
          changed = true;
          return { ...w, weather: { ...w.weather, ...wx } };
        });
        return changed ? { ...prev, warehouses: nextWarehouses } : prev;
      });
    };

    load();
    loadNoFlyZones();
    getJson('/api/automation').then(data => {
      if (!cancelled && data && typeof data === 'object') {
        setOverview(prev => ({ ...prev, automation: { ...prev.automation, ...data } }));
      }
    });
    socket.on('location_updated', onLocation);
    socket.on('data_changed', scheduleLoad);
    socket.on('drone_dropped', scheduleLoad);
    socket.on('auto_sale', scheduleLoad);
    socket.on('drone_assigned', scheduleLoad);
    socket.on('drone_battery', onDroneBattery);
    socket.on('drone_weather', onDroneWeather);
    socket.on('no_fly_zones', onNoFlyZones);

    return () => {
      mountedRef.current = false;
      overviewPendingRef.current = false;
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(weatherTimer);
      socket.off('location_updated', onLocation);
      socket.off('data_changed', scheduleLoad);
      socket.off('drone_dropped', scheduleLoad);
      socket.off('auto_sale', scheduleLoad);
      socket.off('drone_assigned', scheduleLoad);
      socket.off('drone_battery', onDroneBattery);
      socket.off('drone_weather', onDroneWeather);
      socket.off('no_fly_zones', onNoFlyZones);
    };
  }, [loadOverview]);

  const maxPayloadKg = overview.limits?.maxPayloadKg ?? 2;
  const maxRangeKm = overview.limits?.maxRangeKm ?? 15;
  const drones = overview.drones;
  const warehouses = overview.warehouses;
  const history = overview.history;
  const queue = overview.queue || [];
  const automation = overview.automation || DEFAULT_OVERVIEW.automation;
  const isAdmin = localStorage.getItem('role') === 'ADMIN';

  const toggleAutomation = async (key) => {
    if (!isAdmin || automationBusy) return;
    setAutomationBusy(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_URL}/api/automation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ [key]: !automation[key] })
      });
      const updated = res.ok ? await res.json().catch(() => null) : null;
      if (updated && typeof updated === 'object') {
        setOverview(prev => ({ ...prev, automation: { ...prev.automation, ...updated } }));
      }
      getJson('/api/drones/overview').then(data => data && setOverview(prev => ({
        ...prev,
        automation: data.automation ? { ...prev.automation, ...data.automation } : prev.automation,
        queue: data.queue || prev.queue
      })));
    } finally { setAutomationBusy(false); }
  };

  const toggleWeatherOverride = async (warehouse) => {
    if (!isAdmin || weatherBusyId != null) return;
    setWeatherBusyId(warehouse.id);
    try {
      const token = localStorage.getItem('token');
      const condition = warehouse.weather?.overridden ? null : 'storm';
      const res = await fetch(`${API_URL}/api/weather/override`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ warehouseId: warehouse.id, condition })
      });
      if (res.ok) {
        getJson('/api/drones/overview').then(data => {
          if (!data) return;
          setOverview(prev => ({
            ...prev,
            warehouses: Array.isArray(data.warehouses) ? data.warehouses : prev.warehouses,
            queue: Array.isArray(data.queue) ? data.queue : prev.queue
          }));
        });
      }
    } catch {
      // Sessizce yoksay
    } finally {
      setWeatherBusyId(null);
    }
  };

  const sortedDrones = [...drones].sort((a, b) => {
    const rankDiff = droneRank(a) - droneRank(b);
    if (rankDiff !== 0) return rankDiff;
    return String(a.plate || '').localeCompare(String(b.plate || ''), 'tr');
  });
  const dronesByCity = Array.from(
    sortedDrones.reduce((map, d) => {
      const city = getDroneCity(d);
      if (!map.has(city)) map.set(city, []);
      map.get(city).push(d);
      return map;
    }, new Map()).entries()
  ).sort(([cityA], [cityB]) => {
    if (cityA === 'Diğer') return 1;
    if (cityB === 'Diğer') return -1;
    return cityA.localeCompare(cityB, 'tr');
  });
  const flyingDrones = sortedDrones.filter(isFlying);
  const hasFlyingDrones = flyingDrones.length > 0;
  const maintenanceDrones = sortedDrones.filter(isMaintenance);
  const idleDrones = sortedDrones.filter(d => !isFlying(d) && !isMaintenance(d));
  const todayDeliveries = history.filter(item => isToday(item.createdAt)).length;
  const chargingCount = drones.filter(d => d.charging).length;

  useEffect(() => {
    if (!hasFlyingDrones) return undefined;
    const id = setInterval(() => {
      loadOverview(false);
    }, 5000);
    return () => clearInterval(id);
  }, [hasFlyingDrones, loadOverview]);

  const handleSelectDrone = (droneId) => {
    setSelectedDroneId(droneId);
    const target = drones.find(d => String(d.id) === String(droneId));
    if (hasCoords(target)) {
      focusSeqRef.current += 1;
      setMapFocus({
        lat: Number(target.latitude),
        lng: Number(target.longitude),
        seq: focusSeqRef.current
      });
    }
  };

  // Bağlı depoları/merkezleri tekilleştirerek her nokta için tek menzil dairesi ve işaret çiz
  const rangeWarehouses = Array.from(
    new Map(
      drones
        .filter(d => hasCoords(d.homeWarehouse))
        .map(d => [d.homeWarehouse.id, d.homeWarehouse])
    ).values()
  );
  const mapHomes = Array.from(
    new Map([
      ...warehouses.filter(hasCoords).map(w => [String(w.id), w]),
      ...rangeWarehouses.map(w => [String(w.id), w])
    ]).values()
  );

  const droneIdSet = new Set(drones.map(d => String(d.id)));
  const displayedRoutes = { ...routes, ...(activeRoutes || {}) };
  const droneRoutes = uniqueRoutes(displayedRoutes).filter(
    ([id, r]) => r.isDrone || droneIdSet.has(String(id))
  );

  const droneWarehouseIds = new Set(
    drones
      .map(d => d.homeWarehouse?.id ?? d.homeWarehouseId)
      .filter(id => id != null)
  );
  const weatherWarehouses = warehouses
    .filter(w => w && w.weather && (droneWarehouseIds.size === 0 || droneWarehouseIds.has(w.id)))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'tr'));

  const droneStrokeColor = cssVar('--mode-drone');
  const critStrokeColor = cssVar('--crit');

  return (
    <div>
      <PageHeader
        title="Drone operasyonu"
        description={`Şehir içi drone teslimatları: ${maxPayloadKg} kg'a kadar, depoya ${maxRangeKm} km içindeki müşterilere.`}
        actions={
          <div className="op-switches">
            {AUTOMATION_ITEMS.map(({ key, label }) => {
              const checked = Boolean(automation[key]);
              return (
                <button
                  key={key}
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  className={`op-switch${checked ? ' is-on' : ''}`}
                  disabled={!isAdmin || automationBusy}
                  onClick={() => toggleAutomation(key)}
                >
                  <span className="op-switch-track" aria-hidden="true">
                    <span className="op-switch-knob" />
                  </span>
                  <span className="op-switch-label">{label}</span>
                </button>
              );
            })}
          </div>
        }
      />

      <div className="kpi-strip op-mb-16">
        <div className="kpi">
          <div className="kpi-label">Toplam drone</div>
          <div className="kpi-value">{loaded ? drones.length : '—'}</div>
          <div className="kpi-note">{loaded ? `${maxRangeKm} km menzil · ${maxPayloadKg} kg limit` : '—'}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Uçuşta</div>
          <div className={`kpi-value${loaded && flyingDrones.length ? ' op-kpi-accent' : ''}`}>
            {loaded ? flyingDrones.length : '—'}
          </div>
          <div className="kpi-note">aktif teslimat görevi</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Depoda bekleyen</div>
          <div className="kpi-value">{loaded ? idleDrones.length : '—'}</div>
          <div className="kpi-note">
            {loaded
              ? [maintenanceDrones.length ? `${maintenanceDrones.length} bakımda` : null, `${chargingCount} şarjda`].filter(Boolean).join(' · ')
              : '—'}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Bugünkü teslimat</div>
          <div className="kpi-value">{loaded ? todayDeliveries : '—'}</div>
          <div className="kpi-note">{loaded ? `toplam ${history.length} kayıt` : '—'}</div>
        </div>
      </div>

      <div className="op-map-row">
        <div className="panel card-map op-map-box">
          <MapContainer bounds={NETWORK_BOUNDS} scrollWheelZoom={true} attributionControl={false}>
            <TileLayer url={MAP_TILES} />
            <MapFocusController target={mapFocus} />
            {rangeWarehouses.map(w => (
              <Circle
                key={`range-${w.id}`}
                center={[w.latitude, w.longitude]}
                radius={maxRangeKm * 1000}
                pathOptions={{
                  color: droneStrokeColor,
                  fillColor: droneStrokeColor,
                  fillOpacity: 0.06,
                  weight: 1,
                  dashArray: '4 6'
                }}
              />
            ))}
            {noFlyZones.filter(hasCoords).map(z => (
              <Circle
                key={`nfz-${z.id}`}
                center={[Number(z.latitude), Number(z.longitude)]}
                radius={Number(z.radiusKm || 3) * 1000}
                pathOptions={{
                  color: critStrokeColor,
                  fillColor: critStrokeColor,
                  fillOpacity: 0.08,
                  weight: 1.5,
                  dashArray: '6 6'
                }}
              >
                <Tooltip>{z.name || 'Uçuşa yasak bölge'}</Tooltip>
              </Circle>
            ))}
            {droneRoutes.map(([id, route]) => (
              <Polyline
                key={`route-${id}`}
                positions={route.positions}
                {...routeStyle(route.isDrone ? route : { ...route, isDrone: true })}
                opacity={0.85}
              />
            ))}
            {mapHomes.map(w => (
              <Marker
                key={`wh-${w.id}`}
                position={[Number(w.latitude), Number(w.longitude)]}
                icon={isHubHome(w) ? hubIcon(w.city || w.name) : warehouseIcon(w.name)}
              >
                <Tooltip direction="top">{w.name}</Tooltip>
              </Marker>
            ))}
            {idleDrones.filter(hasCoords).map(d => (
              <Marker
                key={`drone-${d.id}`}
                position={[d.latitude, d.longitude]}
                icon={idleDroneIcon()}
                opacity={0.85}
                zIndexOffset={100}
              >
                <Tooltip direction="top">{d.plate} · Depoda</Tooltip>
              </Marker>
            ))}
            {[...flyingDrones, ...maintenanceDrones].filter(hasCoords).map(d => (
              <Marker
                key={`drone-${d.id}`}
                position={[d.latitude, d.longitude]}
                icon={vehicleIcon({ type: 'DRONE', status: d.status })}
                zIndexOffset={200}
              >
                <Tooltip direction="top">
                  {d.plate} · {d.mission?.phase || d.status}
                </Tooltip>
              </Marker>
            ))}
          </MapContainer>
          <div className="op-map-legend">
            <span className="mode mode-drone">Drone rotası ve {maxRangeKm} km menzil</span>
            {noFlyZones.length > 0 && (
              <span className="mode op-legend-crit">
                Uçuşa yasak bölge ({noFlyZones.length})
              </span>
            )}
          </div>
        </div>

        <FlyingDrones
          drones={flyingDrones}
          simSpeed={overview.simSpeed}
          receivedAt={overview.receivedAt}
          loaded={loaded}
          onSelect={handleSelectDrone}
          selectedId={selectedDroneId}
        />
      </div>

      <div className="panel op-panel-flush op-mb-16">
        <div className="panel-header op-panel-head">
          <h2>Drone filosu</h2>
          <span className="panel-sub">{loaded ? `${sortedDrones.length} drone` : '—'}</span>
        </div>
        {!loaded ? (
          <div className="op-panel-body">
            <Skeleton rows={4} height={24} />
          </div>
        ) : sortedDrones.length === 0 ? (
          <EmptyState icon={Plane} title="Kayıtlı drone bulunamadı">
            Sistemde tanımlı drone olduğunda filo kartları burada görünür.
          </EmptyState>
        ) : (
          <div className="op-city-groups">
            {dronesByCity.map(([city, cityDrones]) => (
              <div key={city} className="op-city-group">
                <h3 className="op-city-heading">
                  <span>{city}</span>
                  <span className="op-city-count">{cityDrones.length} drone</span>
                </h3>
                <div className="op-drone-grid">
                  {cityDrones.map(d => {
                    const flying = isFlying(d);
                    const maintenance = isMaintenance(d);
                    const hasBattery = isFiniteNum(d.batteryPct);
                    const battery = hasBattery ? Math.max(0, Math.min(100, Math.round(Number(d.batteryPct)))) : null;
                    const filledCells = battery === null || battery === 0 ? 0 : Math.max(1, Math.round(battery / 10));
                    const cellClass =
                      battery === null
                        ? ''
                        : battery < 15
                          ? 'is-crit'
                          : battery < 30
                            ? 'is-warn'
                            : 'is-ok';

                    const hasMission = Boolean(d.mission);
                    const pct =
                      hasMission && isFiniteNum(d.mission.progressPct)
                        ? Math.max(0, Math.min(100, Math.round(Number(d.mission.progressPct))))
                        : null;
                    const missionParts = [];
                    if (d.mission?.phase) missionParts.push(d.mission.phase);
                    if (hasMission && isFiniteNum(d.mission.distanceKm)) {
                      missionParts.push(`${formatDecimal(d.mission.distanceKm)} km`);
                    }
                    if (pct !== null) missionParts.push(`%${pct}`);

                    const cardStateClass = flying
                      ? ' is-flying'
                      : maintenance
                        ? ' is-maintenance'
                        : '';
                    const homeIsHub = isHubHome(d.homeWarehouse);

                    return (
                      <div key={d.id} className={`op-drone-card${cardStateClass}`}>
                        <div className="op-drone-top">
                          <Plate value={d.plate} />
                          {statusBadge(d)}
                        </div>

                        <div className="op-drone-visual">
                          <DroneIllustration />
                          <div className="op-battery">
                            <div className="op-battery-head">
                              <span className="op-battery-pct">{battery === null ? '—' : `%${battery}`}</span>
                              {d.charging && (
                                <span className="op-battery-charge">
                                  <Zap size={12} aria-hidden="true" /> şarjda
                                </span>
                              )}
                            </div>
                            <div
                              className="op-battery-shell"
                              role="meter"
                              aria-label="Batarya düzeyi"
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={battery ?? undefined}
                              aria-valuetext={battery === null ? 'Bilinmiyor' : `%${battery}${d.charging ? ', şarjda' : ''}`}
                            >
                              <div className="op-battery-cells">
                                {Array.from({ length: 10 }, (_, idx) => (
                                  <span
                                    key={idx}
                                    className={`op-battery-cell${idx < filledCells ? ` ${cellClass}` : ''}`}
                                  />
                                ))}
                              </div>
                              <span className="op-battery-cap" aria-hidden="true" />
                            </div>
                          </div>
                        </div>

                        <div className="op-drone-meta">
                          <div className="op-drone-depot">
                            <span>{d.homeWarehouse?.name || '—'}</span>
                            {d.homeWarehouse?.name && (
                              <span className={`op-drone-home-kind${homeIsHub ? ' is-hub' : ''}`}>
                                {homeIsHub ? 'Dağıtım merkezi' : 'Depo'}
                              </span>
                            )}
                          </div>
                          {hasMission ? (
                            <div className="op-route">
                              <div className="op-route-line-wrap" aria-hidden="true">
                                <span className="op-route-dot" />
                                <span className="op-route-track">
                                  {pct !== null && (
                                    <span
                                      className="op-route-carrier"
                                      style={{ transform: `translateX(${/dön/i.test(d.mission.phase || '') ? 100 - pct : pct}%)` }}
                                    >
                                      <span className="op-route-marker" />
                                    </span>
                                  )}
                                </span>
                                <span className="op-route-dot is-end" />
                              </div>
                              <div className="op-route-caption">
                                {missionParts.length > 0 ? missionParts.join(' · ') : 'Görevde'}
                              </div>
                            </div>
                          ) : (
                            <div className="op-drone-idle-note">Görev bekliyor</div>
                          )}
                          {!maintenance && (
                            <Link to={`/drones/${d.id}/live`} className="btn btn-sm" style={{ alignSelf: 'flex-start' }}>
                              <Video size={14} aria-hidden="true" /> Canlı izle
                            </Link>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {weatherWarehouses.length > 0 && (
        <div className="panel op-panel-flush op-mb-16">
          <div className="panel-header op-panel-head">
            <h2>Depo hava durumu</h2>
            <span className="panel-sub">{weatherWarehouses.length} depo</span>
          </div>
          <div className="op-weather-grid">
            {weatherWarehouses.map(w => {
              const wx = w.weather;
              const overridden = Boolean(wx.overridden);
              const windText = formatMetric(wx.windKmh);
              const gustText = formatMetric(wx.gustKmh);
              const precipText = formatMetric(wx.precipitationMm);
              return (
                <div key={`wx-${w.id}`} className={`op-weather-tile${wx.flyable ? '' : ' is-blocked'}`}>
                  <div className="op-weather-head">
                    <span className="op-weather-name">{w.name}</span>
                    {wx.flyable ? (
                      <span className="badge badge-ok op-weather-badge">Uçuşa uygun</span>
                    ) : (
                      <span className="badge badge-crit op-weather-badge">
                        Uçuş yok{wx.reason ? ` · ${wx.reason}` : ''}
                      </span>
                    )}
                  </div>
                  <div>
                    <div className="op-weather-wind">
                      {windText}
                      {windText !== '—' && <span className="op-weather-wind-unit">km/sa</span>}
                    </div>
                    <div className="op-weather-sub">
                      hamle {gustText} · yağış {precipText}{precipText !== '—' ? ' mm' : ''}
                    </div>
                  </div>
                  <div className="op-weather-foot">
                    <span className="op-weather-sim">{overridden ? 'simülasyon' : ''}</span>
                    <button
                      type="button"
                      className={`btn btn-sm ${overridden ? 'is-active' : ''}`}
                      disabled={!isAdmin || weatherBusyId === w.id}
                      onClick={() => toggleWeatherOverride(w)}
                    >
                      {overridden ? 'Fırtınayı kaldır' : 'Fırtına simüle et'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="panel op-panel-flush op-mt-16">
        <div className="panel-header op-panel-head">
          <h2>Drone bekleyen siparişler</h2>
          <span className="panel-sub">{loaded ? `${queue.length} sipariş` : '—'}</span>
        </div>
        {!loaded ? (
          <div className="op-panel-body">
            <Skeleton rows={3} height={18} />
          </div>
        ) : queue.length === 0 ? (
          <EmptyState icon={Inbox} title="Bekleyen sipariş yok">
            Uygun siparişler doğrudan drone&apos;a atanıyor.
          </EmptyState>
        ) : (
          <div>
            {queue.map(item => (
              <div key={item.orderId} className="op-queue-row">
                <span className="mono op-queue-order">{item.orderNumber || `#${item.orderId}`}</span>
                <span className="op-queue-customer">{item.customerName || '—'}</span>
                <span className="op-queue-weight">
                  {isFiniteNum(item.totalWeight) ? `${formatDecimal(item.totalWeight)} kg` : '—'}
                </span>
                <span className="op-queue-time">{formatRelativeTime(item.waitingSince)}</span>
                <span className="op-queue-reason">{item.reason || '—'}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="panel op-panel-flush op-history-panel op-mt-16">
        <div className="panel-header op-panel-head">
          <h2>Son teslimatlar</h2>
          <span className="panel-sub">{loaded ? `${history.length} kayıt` : '—'}</span>
        </div>
        <div className="op-history-list">
          {!loaded ? (
            <div className="op-panel-body">
              <Skeleton rows={6} height={18} />
            </div>
          ) : history.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="Henüz drone teslimatı yok"
              action={<Link to="/map" className="btn btn-sm">Canlı haritayı aç</Link>}
            >
              Canlı haritadaki demo senaryosu drone uçuşlarını da başlatır.
            </EmptyState>
          ) : (
            <div>
              {history.map(item => (
                <div key={item.id} className="op-history-item">
                  <div className="op-history-text">
                    {stripEmoji(item.details)}
                  </div>
                  <div className="op-history-time">
                    {formatRelativeTime(item.createdAt)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
