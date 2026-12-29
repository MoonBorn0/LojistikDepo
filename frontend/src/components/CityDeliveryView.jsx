import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap } from 'react-leaflet';
import { Inbox, Truck, Van } from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import {
  PageHeader,
  EmptyState,
  Skeleton,
  Plate,
  Mode,
  vehicleIcon,
  idleDroneIcon,
  warehouseIcon,
  hubIcon,
  routeStyle,
  uniqueRoutes,
  MAP_TILES
} from './ui';
import './operasyon.css';
import NightNotice from './NightNotice';
import './city.css';

const DEFAULT_CENTER = [39.0, 35.2];

function isFiniteNum(value) {
  return value !== null && value !== undefined && value !== '' && typeof value !== 'boolean' && Number.isFinite(Number(value));
}

function hasCoords(point) {
  return Boolean(point && isFiniteNum(point.latitude) && isFiniteNum(point.longitude));
}

function fmtInt(value) {
  if (!isFiniteNum(value)) return '—';
  return Math.round(Number(value)).toLocaleString('tr-TR');
}

function fmtDec(value, maxDigits = 1) {
  if (!isFiniteNum(value)) return '—';
  return Number(value).toLocaleString('tr-TR', { maximumFractionDigits: maxDigits });
}

function fmtWait(minutes) {
  if (!isFiniteNum(minutes)) return '—';
  const total = Math.max(0, Math.round(Number(minutes)));
  if (total < 60) return `${total} dk`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h} sa` : `${h} sa ${m} dk`;
}

function fmtSimTime(value) {
  if (!value) return '—';
  const raw = String(value).trim();
  const hhmm = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw);
  if (hhmm) return `${hhmm[1].padStart(2, '0')}:${hhmm[2]}`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function getVanState(van) {
  const status = String(van?.status || '').trim();
  if (status === 'Bakımda') {
    return { label: 'Bakımda', badgeClass: 'badge badge-warn', active: false, maintenance: true };
  }
  if (
    status === 'Depodan yüklüyor' ||
    status === 'Yükleniyor' ||
    status === 'YUKLEME' ||
    van?.phase === 'YUKLEME'
  ) {
    return { label: 'Depodan yüklüyor', badgeClass: 'badge badge-warn', active: true, maintenance: false };
  }
  if (status === 'Dağıtımda' || status === 'Transferde' || status === 'Yolda') {
    return { label: 'Dağıtımda', badgeClass: 'badge badge-info', active: true, maintenance: false };
  }
  return { label: 'Merkezde', badgeClass: 'badge badge-ok', active: false, maintenance: false };
}

function isDroneFlying(drone) {
  return drone?.status === 'Transferde' || drone?.status === 'Yolda';
}

function getAuthHeaders() {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : undefined;
}

function FitCityOnce({ fitKey, points }) {
  const map = useMap();
  const fittedRef = useRef(null);

  useEffect(() => {
    if (!fitKey || points.length === 0 || fittedRef.current === fitKey) return;
    fittedRef.current = fitKey;
    if (points.length === 1) {
      map.setView(points[0], 11, { animate: false });
    } else {
      map.fitBounds(points, { padding: [42, 42], maxZoom: 13, animate: false });
    }
  }, [map, fitKey, points]);

  return null;
}

export default function CityDeliveryView({ activeRoutes }) {
  const [hubs, setHubs] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [fetchedRoutes, setFetchedRoutes] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [selectedHubId, setSelectedHubId] = useState(null);
  const [autoVanDispatch, setAutoVanDispatch] = useState(true);
  const [automationBusy, setAutomationBusy] = useState(false);

  const isAdmin = localStorage.getItem('role') === 'ADMIN';

  useEffect(() => {
    let cancelled = false;
    let reloadTimer;
    let controller;

    const getJson = (path, signal) =>
      fetch(`${API_URL}${path}`, { headers: getAuthHeaders(), signal })
        .then(res => (res.ok ? res.json() : null))
        .catch(() => null);

    const loadAll = () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;

      Promise.all([
        getJson('/api/hubs', signal),
        getJson('/api/warehouses', signal),
        getJson('/api/vehicles', signal),
        getJson('/api/active-routes', signal),
        getJson('/api/automation', signal)
      ]).then(([hubData, whData, vehData, routeData, autoData]) => {
        if (cancelled) return;
        if (Array.isArray(hubData)) {
          setHubs(hubData);
        } else {
          setHubs(prev => (prev.length ? prev : []));
        }
        if (Array.isArray(whData)) setWarehouses(whData);
        if (Array.isArray(vehData)) setVehicles(vehData);
        if (routeData && typeof routeData === 'object') setFetchedRoutes(routeData);
        if (autoData && typeof autoData.autoVanDispatch === 'boolean') {
          setAutoVanDispatch(autoData.autoVanDispatch);
        }
        setLoaded(true);
      });
    };

    const scheduleReload = () => {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(loadAll, 1500);
    };

    const onLocation = (data) => {
      if (!data || data.id == null) return;
      const lat = isFiniteNum(data.latitude) ? Number(data.latitude) : null;
      const lng = isFiniteNum(data.longitude) ? Number(data.longitude) : null;

      setVehicles(prev => {
        if (!prev.some(v => Number(v.id) === Number(data.id))) return prev;
        return prev.map(v =>
          Number(v.id) === Number(data.id)
            ? {
                ...v,
                latitude: lat ?? v.latitude,
                longitude: lng ?? v.longitude,
                status: data.status ?? v.status
              }
            : v
        );
      });

      setHubs(prev => {
        let changed = false;
        const next = prev.map(hub => {
          const vans = Array.isArray(hub.vans) ? hub.vans : [];
          if (!vans.some(v => Number(v.id) === Number(data.id))) return hub;
          changed = true;
          return {
            ...hub,
            vans: vans.map(v =>
              Number(v.id) === Number(data.id)
                ? {
                    ...v,
                    latitude: lat ?? v.latitude,
                    longitude: lng ?? v.longitude,
                    status: data.status ?? v.status
                  }
                : v
            )
          };
        });
        return changed ? next : prev;
      });
    };

    loadAll();
    socket.on('location_updated', onLocation);
    socket.on('data_changed', scheduleReload);
    socket.on('van_dispatch', scheduleReload);
    socket.on('hub_arrival', scheduleReload);

    return () => {
      cancelled = true;
      clearTimeout(reloadTimer);
      controller?.abort();
      socket.off('location_updated', onLocation);
      socket.off('data_changed', scheduleReload);
      socket.off('van_dispatch', scheduleReload);
      socket.off('hub_arrival', scheduleReload);
    };
  }, []);

  // İlk yüklemede en çok bekleyen paketi olan şehri seç
  useEffect(() => {
    if (hubs.length === 0) return;
    setSelectedHubId(prev => {
      if (prev != null && hubs.some(h => String(h.id) === String(prev))) return prev;
      const sorted = [...hubs].sort((a, b) => {
        const wa = Array.isArray(a.waiting) ? a.waiting.length : 0;
        const wb = Array.isArray(b.waiting) ? b.waiting.length : 0;
        if (wb !== wa) return wb - wa;
        const la = isFiniteNum(a.lateWaiting) ? Number(a.lateWaiting) : 0;
        const lb = isFiniteNum(b.lateWaiting) ? Number(b.lateWaiting) : 0;
        if (lb !== la) return lb - la;
        return String(a.city || a.name || '').localeCompare(String(b.city || b.name || ''), 'tr');
      });
      return sorted[0]?.id ?? null;
    });
  }, [hubs]);

  const toggleAutoVanDispatch = async () => {
    if (!isAdmin || automationBusy) return;
    setAutomationBusy(true);
    try {
      const nextVal = !autoVanDispatch;
      const res = await fetch(`${API_URL}/api/automation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(getAuthHeaders() || {}) },
        body: JSON.stringify({ autoVanDispatch: nextVal })
      });
      const updated = res.ok ? await res.json().catch(() => null) : null;
      if (updated && typeof updated.autoVanDispatch === 'boolean') {
        setAutoVanDispatch(updated.autoVanDispatch);
      } else if (res.ok) {
        setAutoVanDispatch(nextVal);
      }
    } catch {
      // Sessizce yoksay
    } finally {
      setAutomationBusy(false);
    }
  };

  const warehouseById = useMemo(
    () => new Map(warehouses.map(w => [String(w.id), w])),
    [warehouses]
  );

  const vehicleById = useMemo(
    () => new Map(vehicles.map(v => [String(v.id), v])),
    [vehicles]
  );

  // Genel özet (tüm şehirler toplamı)
  const summary = useMemo(() => {
    let totalVans = 0;
    let activeVans = 0;
    let waitingTotal = 0;
    let waitingAtHub = 0;
    let waitingAtDepot = 0;
    let lateTotal = 0;
    let deliveredVan = 0;
    let deliveredDrone = 0;
    let hasDelivered = false;

    for (const hub of hubs) {
      const vans = Array.isArray(hub.vans) ? hub.vans : [];
      totalVans += vans.length;
      for (const v of vans) {
        if (getVanState(v).active) activeVans += 1;
      }

      const waiting = Array.isArray(hub.waiting) ? hub.waiting : [];
      waitingTotal += waiting.length;
      for (const item of waiting) {
        if (item?.at === 'HUB') waitingAtHub += 1;
        else if (item?.at === 'DEPO') waitingAtDepot += 1;
      }

      if (isFiniteNum(hub.lateWaiting)) {
        lateTotal += Number(hub.lateWaiting);
      } else {
        lateTotal += waiting.filter(w => Boolean(w?.late)).length;
      }

      if (hub.deliveredToday && typeof hub.deliveredToday === 'object') {
        if (isFiniteNum(hub.deliveredToday.van)) {
          deliveredVan += Number(hub.deliveredToday.van);
          hasDelivered = true;
        }
        if (isFiniteNum(hub.deliveredToday.drone)) {
          deliveredDrone += Number(hub.deliveredToday.drone);
          hasDelivered = true;
        }
      }
    }

    return {
      totalVans,
      activeVans,
      idleVans: Math.max(0, totalVans - activeVans),
      waitingTotal,
      waitingAtHub,
      waitingAtDepot,
      lateTotal,
      deliveredVan,
      deliveredDrone,
      deliveredCityTotal: hasDelivered ? deliveredVan + deliveredDrone : null
    };
  }, [hubs]);

  const selectedHub = useMemo(
    () => hubs.find(h => String(h.id) === String(selectedHubId)) || hubs[0] || null,
    [hubs, selectedHubId]
  );

  const cityVans = useMemo(() => {
    const list = Array.isArray(selectedHub?.vans) ? selectedHub.vans : [];
    return [...list].sort((a, b) => {
      const sa = getVanState(a);
      const sb = getVanState(b);
      const ra = sa.active ? 0 : sa.maintenance ? 2 : 1;
      const rb = sb.active ? 0 : sb.maintenance ? 2 : 1;
      if (ra !== rb) return ra - rb;
      return String(a.plate || '').localeCompare(String(b.plate || ''), 'tr');
    });
  }, [selectedHub]);

  const cityDrones = useMemo(() => {
    const list = Array.isArray(selectedHub?.drones) ? selectedHub.drones : [];
    return list.map(d => {
      const live = vehicleById.get(String(d.id));
      return {
        ...d,
        latitude: hasCoords(d) ? Number(d.latitude) : (hasCoords(live) ? Number(live.latitude) : null),
        longitude: hasCoords(d) ? Number(d.longitude) : (hasCoords(live) ? Number(live.longitude) : null),
        status: live?.status || d.status
      };
    });
  }, [selectedHub, vehicleById]);

  const cityMainDepot = useMemo(() => {
    if (!selectedHub?.mainDepot) return null;
    const ref = selectedHub.mainDepot;
    const full = warehouseById.get(String(ref.id));
    return {
      id: ref.id,
      name: ref.name || full?.name || 'Ana depo',
      latitude: hasCoords(ref) ? Number(ref.latitude) : (hasCoords(full) ? Number(full.latitude) : null),
      longitude: hasCoords(ref) ? Number(ref.longitude) : (hasCoords(full) ? Number(full.longitude) : null)
    };
  }, [selectedHub, warehouseById]);

  const cityWaiting = useMemo(() => {
    const list = Array.isArray(selectedHub?.waiting) ? selectedHub.waiting : [];
    return [...list].sort((a, b) => {
      const lateDiff = Number(Boolean(b?.late)) - Number(Boolean(a?.late));
      if (lateDiff !== 0) return lateDiff;
      const aHasWait = isFiniteNum(a?.waitingMinutes);
      const bHasWait = isFiniteNum(b?.waitingMinutes);
      if (aHasWait && bHasWait) {
        const diff = Number(b.waitingMinutes) - Number(a.waitingMinutes);
        if (diff !== 0) return diff;
      } else if (aHasWait !== bHasWait) {
        return aHasWait ? -1 : 1;
      }
      return String(a?.orderNumber || '').localeCompare(String(b?.orderNumber || ''), 'tr');
    });
  }, [selectedHub]);

  const cityIncoming = useMemo(
    () => (Array.isArray(selectedHub?.incoming) ? selectedHub.incoming : []),
    [selectedHub]
  );

  const displayedRoutes = useMemo(
    () => ({ ...fetchedRoutes, ...(activeRoutes || {}) }),
    [fetchedRoutes, activeRoutes]
  );

  const cityVanIdSet = useMemo(() => new Set(cityVans.map(v => String(v.id))), [cityVans]);
  const cityDroneIdSet = useMemo(() => new Set(cityDrones.map(d => String(d.id))), [cityDrones]);

  const cityRoutes = useMemo(() => {
    return uniqueRoutes(displayedRoutes)
      .filter(([id]) => cityVanIdSet.has(String(id)) || cityDroneIdSet.has(String(id)))
      .map(([id, route]) => {
        const isVan = cityVanIdSet.has(String(id));
        const isDrone = cityDroneIdSet.has(String(id));
        return [id, { ...route, isVan: route.isVan || isVan, isDrone: route.isDrone || isDrone }];
      });
  }, [displayedRoutes, cityVanIdSet, cityDroneIdSet]);

  const activeCityVans = cityVans.filter(v => getVanState(v).active || getVanState(v).maintenance);
  const idleCityVanCount = cityVans.filter(v => !getVanState(v).active && !getVanState(v).maintenance).length;
  const activeCityVanCount = cityVans.filter(v => getVanState(v).active).length;

  const fitPoints = useMemo(() => {
    const pts = [];
    if (hasCoords(selectedHub)) pts.push([Number(selectedHub.latitude), Number(selectedHub.longitude)]);
    if (hasCoords(cityMainDepot)) pts.push([Number(cityMainDepot.latitude), Number(cityMainDepot.longitude)]);
    for (const v of activeCityVans) {
      if (hasCoords(v)) pts.push([Number(v.latitude), Number(v.longitude)]);
    }
    for (const d of cityDrones) {
      if (hasCoords(d)) pts.push([Number(d.latitude), Number(d.longitude)]);
    }
    for (const [, route] of cityRoutes) {
      if (Array.isArray(route.positions)) {
        for (const pt of route.positions) {
          if (Array.isArray(pt) && pt.length >= 2 && isFiniteNum(pt[0]) && isFiniteNum(pt[1])) {
            pts.push([Number(pt[0]), Number(pt[1])]);
          }
        }
      }
    }
    return pts;
  }, [selectedHub, cityMainDepot, activeCityVans, cityDrones, cityRoutes]);

  const selectedCityLateCount = cityWaiting.filter(w => Boolean(w?.late)).length;

  return (
    <div>
      <PageHeader
        title="Şehir içi dağıtım"
        description="Her şehrin dağıtım merkezi, transitleri ve bekleyen paketleri."
        actions={
          <div className="op-switches">
            <button
              type="button"
              role="switch"
              aria-checked={autoVanDispatch}
              className={`op-switch${autoVanDispatch ? ' is-on' : ''}`}
              disabled={!isAdmin || automationBusy}
              onClick={toggleAutoVanDispatch}
            >
              <span className="op-switch-track" aria-hidden="true">
                <span className="op-switch-knob" />
              </span>
              <span className="op-switch-label">Otomatik transit dağıtımı</span>
            </button>
          </div>
        }
      />

      <NightNotice />

      <div className="kpi-strip city-kpi-strip city-mb-16">
        <div className="kpi">
          <div className="kpi-label">Yoldaki transit</div>
          <div className={`kpi-value${loaded && summary.activeVans > 0 ? ' city-kpi-van' : ''}`}>
            {loaded ? `${fmtInt(summary.activeVans)} / ${fmtInt(summary.totalVans)}` : '—'}
          </div>
          <div className="kpi-note">{loaded ? `${fmtInt(summary.idleVans)} merkezde` : '—'}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Merkezde bekleyen</div>
          <div className="kpi-value">{loaded ? fmtInt(summary.waitingTotal) : '—'}</div>
          <div className="kpi-note">
            {loaded
              ? `${fmtInt(summary.waitingAtHub)} merkezde · ${fmtInt(summary.waitingAtDepot)} ana depoda`
              : '—'}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Geciken bekleyen</div>
          <div className={`kpi-value${loaded && summary.lateTotal > 0 ? ' city-kpi-crit' : ''}`}>
            {loaded ? fmtInt(summary.lateTotal) : '—'}
          </div>
          <div className="kpi-note">söz verilen saati geçen</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Bugün dağıtılan</div>
          <div className="kpi-value">
            {loaded && summary.deliveredCityTotal !== null ? fmtInt(summary.deliveredCityTotal) : '—'}
          </div>
          <div className="kpi-note">
            {loaded && summary.deliveredCityTotal !== null
              ? `${fmtInt(summary.deliveredVan)} transit · ${fmtInt(summary.deliveredDrone)} drone`
              : '—'}
          </div>
        </div>
      </div>

      {!loaded ? (
        <div className="panel">
          <Skeleton rows={6} height={24} />
        </div>
      ) : hubs.length === 0 ? (
        <div className="panel">
          <EmptyState icon={Van} title="Dağıtım merkezi bulunamadı">
            Şehir içi dağıtım merkezleri tanımlandığında harita, transit filosu ve bekleyen paketler burada görünür.
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="city-tabs" role="tablist" aria-label="Şehirler">
            {hubs.map(hub => {
              const isSelected = selectedHub && String(hub.id) === String(selectedHub.id);
              const waitCount = Array.isArray(hub.waiting) ? hub.waiting.length : 0;
              const lateCount = isFiniteNum(hub.lateWaiting)
                ? Number(hub.lateWaiting)
                : (Array.isArray(hub.waiting) ? hub.waiting.filter(w => w?.late).length : 0);
              return (
                <button
                  key={hub.id}
                  type="button"
                  role="tab"
                  aria-selected={Boolean(isSelected)}
                  className={isSelected ? 'is-active' : ''}
                  onClick={() => setSelectedHubId(hub.id)}
                >
                  <span>{hub.city || hub.name}</span>
                  <span className={`city-tab-count${lateCount > 0 ? ' is-late' : ''}`}>
                    {fmtInt(waitCount)}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedHub && (
            <>
              <div className="city-grid">
                <div className="panel card-map city-map-box">
                  <MapContainer
                    center={hasCoords(selectedHub) ? [Number(selectedHub.latitude), Number(selectedHub.longitude)] : DEFAULT_CENTER}
                    zoom={10}
                    scrollWheelZoom={true}
                    attributionControl={false}
                  >
                    <TileLayer url={MAP_TILES} />
                    <FitCityOnce fitKey={String(selectedHub.id)} points={fitPoints} />

                    {cityRoutes.map(([id, route]) => (
                      <Polyline
                        key={`route-${id}`}
                        positions={route.positions}
                        {...routeStyle(route)}
                        opacity={0.85}
                      />
                    ))}

                    {hasCoords(cityMainDepot) && (
                      <Marker
                        position={[Number(cityMainDepot.latitude), Number(cityMainDepot.longitude)]}
                        icon={warehouseIcon(cityMainDepot.name)}
                      >
                        <Tooltip direction="top">{cityMainDepot.name}</Tooltip>
                      </Marker>
                    )}

                    {hasCoords(selectedHub) && (
                      <Marker
                        position={[Number(selectedHub.latitude), Number(selectedHub.longitude)]}
                        icon={hubIcon(selectedHub.city || selectedHub.name, {
                          showLabel: true,
                          idleCount: idleCityVanCount
                        })}
                        zIndexOffset={90}
                      >
                        <Tooltip direction="top">
                          {selectedHub.name || `${selectedHub.city} Dağıtım Merkezi`}
                        </Tooltip>
                      </Marker>
                    )}

                    {cityDrones.filter(hasCoords).map(d => {
                      const flying = isDroneFlying(d);
                      return (
                        <Marker
                          key={`drone-${d.id}`}
                          position={[Number(d.latitude), Number(d.longitude)]}
                          icon={flying ? vehicleIcon({ type: 'DRONE', status: d.status }) : idleDroneIcon()}
                          opacity={flying ? 1 : 0.85}
                          zIndexOffset={flying ? 180 : 100}
                        >
                          <Tooltip direction="top">
                            {d.plate} · {flying ? 'Uçuşta' : (d.status || 'Merkezde')}
                            {isFiniteNum(d.batteryPct) ? ` · %${Math.round(Number(d.batteryPct))}` : ''}
                          </Tooltip>
                        </Marker>
                      );
                    })}

                    {activeCityVans.filter(hasCoords).map(v => {
                      const st = getVanState(v);
                      return (
                        <Marker
                          key={`van-${v.id}`}
                          position={[Number(v.latitude), Number(v.longitude)]}
                          icon={vehicleIcon({ type: 'VAN', status: v.status })}
                          zIndexOffset={220}
                        >
                          <Tooltip direction="top">
                            {v.plate} · {st.label}
                          </Tooltip>
                        </Marker>
                      );
                    })}
                  </MapContainer>

                  <div className="city-map-legend">
                    <span className="city-legend-hub">
                      <span className="city-legend-hub-mark" aria-hidden="true" />
                      Dağıtım merkezi
                    </span>
                    <span className="mode mode-van">Transit</span>
                    <span className="mode mode-drone">Drone</span>
                  </div>
                </div>

                <section className="panel city-panel-flush city-vans-panel">
                  <div className="panel-header city-panel-head">
                    <h2>Transitler</h2>
                    <span className="panel-sub">
                      {fmtInt(activeCityVanCount)} / {fmtInt(cityVans.length)} yolda
                    </span>
                  </div>
                  {cityVans.length === 0 ? (
                    <EmptyState icon={Van} title="Bu şehirde transit yok">
                      Merkeze bağlı transit aracı tanımlandığında burada listelenir.
                    </EmptyState>
                  ) : (
                    <div className="city-vans-list">
                      {cityVans.map(v => {
                        const st = getVanState(v);
                        const hasLoad = isFiniteNum(v.loadKg);
                        const hasCap = isFiniteNum(v.capacity) && Number(v.capacity) > 0;
                        const loadPct = hasLoad && hasCap
                          ? Math.min(100, Math.max(0, Math.round((Number(v.loadKg) / Number(v.capacity)) * 100)))
                          : 0;
                        const loadText = hasLoad && hasCap
                          ? `${fmtInt(v.loadKg)} / ${fmtInt(v.capacity)} kg`
                          : hasLoad
                            ? `${fmtInt(v.loadKg)} kg`
                            : '—';

                        const hasFuel = isFiniteNum(v.fuelLiters);
                        const hasTank = isFiniteNum(v.tankCapacityL) && Number(v.tankCapacityL) > 0;
                        const fuelPct = hasFuel && hasTank
                          ? Math.min(100, Math.max(0, Math.round((Number(v.fuelLiters) / Number(v.tankCapacityL)) * 100)))
                          : null;
                        const fuelClass = fuelPct !== null
                          ? (fuelPct < 20 ? ' is-crit' : fuelPct < 35 ? ' is-warn' : '')
                          : '';

                        const stopsText = isFiniteNum(v.stopsLeft)
                          ? (Number(v.stopsLeft) > 0 ? `${fmtInt(v.stopsLeft)} durak kaldı` : 'Durak yok')
                          : '—';

                        return (
                          <article
                            key={v.id}
                            className={`city-van-card${st.active ? ' is-active' : st.maintenance ? ' is-maintenance' : ''}`}
                          >
                            <div className="city-van-top">
                              <Plate value={v.plate} />
                              <div className="city-van-badges">
                                <span className={st.badgeClass}>{st.label}</span>
                                {v.refrigerated && <span className="badge badge-info">Frigorifik</span>}
                              </div>
                            </div>

                            {v.driverName && (
                              <div className="city-van-driver">Sürücü: {v.driverName}</div>
                            )}

                            <div className="city-load-wrap">
                              <div className="city-load-head">
                                <span className="city-load-label">Yük</span>
                                <span className="city-load-val">{loadText}</span>
                              </div>
                              <div
                                className="city-bar-track"
                                role="meter"
                                aria-label="Araç yük doluluğu"
                                aria-valuemin={0}
                                aria-valuemax={hasCap ? Number(v.capacity) : 100}
                                aria-valuenow={hasLoad ? Number(v.loadKg) : undefined}
                              >
                                <div
                                  className={`city-bar-fill${loadPct >= 95 ? ' is-crit' : loadPct >= 80 ? ' is-warn' : ''}`}
                                  style={{ width: `${loadPct}%` }}
                                />
                              </div>
                            </div>

                            <div className="city-van-details">
                              <div>{stopsText}</div>
                              {v.nextStop && (
                                <div className="city-van-next">Sıradaki: {v.nextStop}</div>
                              )}
                            </div>

                            <div className="city-van-foot">
                              <span className={`city-fuel${fuelClass}`}>
                                {hasFuel
                                  ? `Yakıt: ${fmtInt(v.fuelLiters)}${hasTank ? ` / ${fmtInt(v.tankCapacityL)}` : ''} L${fuelPct !== null ? ` (%${fuelPct})` : ''}`
                                  : 'Yakıt: —'}
                              </span>
                              <Link to={`/cargo?arac=${encodeURIComponent(v.id)}`} className="btn btn-sm">
                                Yükü gör
                              </Link>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              <section className="panel city-panel-flush city-mb-16">
                <div className="panel-header city-panel-head">
                  <h2>Bekleyen paketler</h2>
                  <span className="panel-sub">
                    {fmtInt(cityWaiting.length)} paket
                    {selectedCityLateCount > 0 ? ` · ${fmtInt(selectedCityLateCount)} geciken` : ''}
                  </span>
                </div>
                {cityWaiting.length === 0 ? (
                  <EmptyState icon={Inbox} title="Bekleyen paket yok">
                    Bu şehirde dağıtım bekleyen sipariş bulunmuyor.
                  </EmptyState>
                ) : (
                  <div className="city-table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Sipariş</th>
                          <th>Müşteri</th>
                          <th className="num">Ağırlık</th>
                          <th>Nerede</th>
                          <th>Nasıl gidecek</th>
                          <th>Söz verilen</th>
                          <th>Bekleme</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cityWaiting.map((item, idx) => {
                          const isLate = Boolean(item?.late);
                          const orderNo = item?.orderNumber || (item?.orderId != null ? `#${item.orderId}` : '—');
                          const whereLabel = item?.at === 'HUB'
                            ? 'Dağıtım merkezi'
                            : item?.at === 'DEPO'
                              ? 'Ana depo'
                              : '—';
                          return (
                            <tr
                              key={item?.orderId ?? item?.orderNumber ?? idx}
                              className={isLate ? 'city-row-late' : undefined}
                            >
                              <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                                {item?.orderNumber ? (
                                  <Link to={`/track/${encodeURIComponent(item.orderNumber)}`}>
                                    {item.orderNumber}
                                  </Link>
                                ) : (
                                  orderNo
                                )}
                              </td>
                              <td>
                                <div>{item?.customerName || '—'}</div>
                                {item?.reason && <div className="city-cell-sub">{item.reason}</div>}
                              </td>
                              <td className="num" style={{ whiteSpace: 'nowrap' }}>
                                {isFiniteNum(item?.totalWeight) ? `${fmtDec(item.totalWeight, 1)} kg` : '—'}
                                {item?.cold && <span className="city-cold-tag">soğuk</span>}
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>{whereLabel}</td>
                              <td style={{ whiteSpace: 'nowrap' }}>
                                {item?.plan === 'DRONE' ? (
                                  <Mode type="DRONE" />
                                ) : item?.plan === 'TRANSIT' ? (
                                  <Mode type="VAN" />
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                                {fmtSimTime(item?.promisedSimAt)}
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>
                                <span className="city-wait-cell">
                                  <span>{fmtWait(item?.waitingMinutes)}</span>
                                  {isLate && <span className="badge badge-crit">Gecikti</span>}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="panel city-panel-flush">
                <div className="panel-header city-panel-head">
                  <h2>Yoldan gelenler</h2>
                  <span className="panel-sub">{fmtInt(cityIncoming.length)} paket</span>
                </div>
                {cityIncoming.length === 0 ? (
                  <EmptyState icon={Truck} title="Yoldan gelen paket yok">
                    Şehirler arası kamyonlarla bu merkeze gelen siparişler burada listelenir.
                  </EmptyState>
                ) : (
                  <div className="city-table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Sipariş</th>
                          <th>Müşteri</th>
                          <th>Kamyon</th>
                          <th>Tahmini varış</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cityIncoming.map((item, idx) => (
                          <tr key={item?.orderId ?? item?.orderNumber ?? idx}>
                            <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                              {item?.orderNumber ? (
                                <Link to={`/track/${encodeURIComponent(item.orderNumber)}`}>
                                  {item.orderNumber}
                                </Link>
                              ) : (
                                item?.orderId != null ? `#${item.orderId}` : '—'
                              )}
                            </td>
                            <td>{item?.customerName || '—'}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {item?.plate ? <Plate value={item.plate} /> : <span className="muted">—</span>}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>{item?.etaLabel || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
