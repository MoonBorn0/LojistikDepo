import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Polyline, Circle, Tooltip } from 'react-leaflet';
import { API_URL } from '../config';
import { socket } from '../socket';
import {
  PageHeader,
  Plate,
  cssVar,
  vehicleIcon,
  idleDroneIcon,
  warehouseIcon,
  routeStyle,
  uniqueRoutes,
  MAP_TILES,
  stripEmoji
} from './ui';

const DEFAULT_OVERVIEW = {
  limits: { maxPayloadKg: 5, maxRangeKm: 15 },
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

function formatMetric(value) {
  const n = Number(value);
  if (value == null || !Number.isFinite(n)) return '—';
  return n.toFixed(1).replace(/\.0$/, '');
}

function statusBadge(drone) {
  if (isFlying(drone)) return <span className="badge badge-info">Uçuşta</span>;
  if (isMaintenance(drone)) return <span className="badge badge-warn">Bakımda</span>;
  return <span className="badge badge-ok">Depoda</span>;
}

export default function DroneOpsView({ activeRoutes }) {
  const [overview, setOverview] = useState(DEFAULT_OVERVIEW);
  const [routes, setRoutes] = useState({});
  const [noFlyZones, setNoFlyZones] = useState([]);
  const [automationBusy, setAutomationBusy] = useState(false);
  const [weatherBusyId, setWeatherBusyId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let timer;
    let weatherTimer;

    const load = () => {
      getJson('/api/drones/overview').then(data => {
        if (cancelled || !data) return;
        setOverview(prev => ({
          limits: data.limits || DEFAULT_OVERVIEW.limits,
          drones: Array.isArray(data.drones) ? data.drones : [],
          warehouses: Array.isArray(data.warehouses) ? data.warehouses : [],
          history: Array.isArray(data.history) ? data.history : [],
          queue: Array.isArray(data.queue) ? data.queue : [],
          automation: data.automation ? { ...prev.automation, ...data.automation } : prev.automation
        }));
      });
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
  }, []);

  const maxPayloadKg = overview.limits?.maxPayloadKg ?? 5;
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

  const sortedDrones = [...drones].sort((a, b) =>
    String(a.plate || '').localeCompare(String(b.plate || ''), 'tr')
  );
  const flyingDrones = sortedDrones.filter(isFlying);
  const maintenanceDrones = sortedDrones.filter(isMaintenance);
  const idleDrones = sortedDrones.filter(d => !isFlying(d) && !isMaintenance(d));
  const todayDeliveries = history.filter(item => isToday(item.createdAt)).length;

  // Bağlı depoları tekilleştirerek her depo için tek menzil dairesi çiz
  const rangeWarehouses = Array.from(
    new Map(
      drones
        .filter(d => hasCoords(d.homeWarehouse))
        .map(d => [d.homeWarehouse.id, d.homeWarehouse])
    ).values()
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
        actions={<div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className={`btn btn-sm ${automation.autoSales ? 'is-active' : ''}`} disabled={!isAdmin || automationBusy} onClick={() => toggleAutomation('autoSales')}>Otomatik satış</button>
          <button type="button" className={`btn btn-sm ${automation.autoDispatch ? 'is-active' : ''}`} disabled={!isAdmin || automationBusy} onClick={() => toggleAutomation('autoDispatch')}>Otomatik drone dağıtımı</button>
          <button type="button" className={`btn btn-sm ${automation.autoProcurement ? 'is-active' : ''}`} disabled={!isAdmin || automationBusy} onClick={() => toggleAutomation('autoProcurement')}>Otomatik tedarik</button>
        </div>}
      />

      <div className="kpi-strip" style={{ marginBottom: '16px' }}>
        <div className="kpi">
          <div className="kpi-label">Toplam drone</div>
          <div className="kpi-value">{drones.length}</div>
          <div className="kpi-note">{maxRangeKm} km menzil · {maxPayloadKg} kg limit</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Uçuşta</div>
          <div className="kpi-value" style={{ color: flyingDrones.length ? 'var(--mode-drone)' : undefined }}>
            {flyingDrones.length}
          </div>
          <div className="kpi-note">aktif teslimat görevi</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Depoda bekleyen</div>
          <div className="kpi-value">{idleDrones.length}</div>
          <div className="kpi-note">
            {[maintenanceDrones.length ? `${maintenanceDrones.length} bakımda` : null, `${drones.filter(d => d.charging).length} şarjda`].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Bugünkü teslimat</div>
          <div className="kpi-value">{todayDeliveries}</div>
          <div className="kpi-note">toplam {history.length} kayıt</div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(300px, 1fr)', gap: '16px', marginBottom: '16px' }}>
        <div className="panel card-map" style={{ height: '480px', position: 'relative' }}>
          <MapContainer center={[39.0, 35.2]} zoom={6} scrollWheelZoom={true} attributionControl={false}>
            <TileLayer url={MAP_TILES} />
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
            {warehouses.filter(hasCoords).map(w => (
              <Marker key={`wh-${w.id}`} position={[w.latitude, w.longitude]} icon={warehouseIcon(w.name)}>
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
          <div
            style={{
              position: 'absolute',
              left: '12px',
              bottom: '12px',
              zIndex: 1000,
              display: 'flex',
              gap: '12px',
              padding: '8px 10px',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              borderRadius: '6px',
              fontSize: '0.75rem'
            }}
          >
            <span className="mode mode-drone">Drone rotası ve {maxRangeKm} km menzil</span>
            {noFlyZones.length > 0 && (
              <span className="mode" style={{ color: 'var(--crit)' }}>
                Uçuşa yasak bölge ({noFlyZones.length})
              </span>
            )}
          </div>
        </div>

        <div className="panel" style={{ padding: 0, height: '480px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div
            className="panel-header"
            style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)', flexShrink: 0 }}
          >
            <h2>Son teslimatlar</h2>
            <span className="panel-sub">{history.length} kayıt</span>
          </div>
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {history.length === 0 ? (
              <div className="empty-state">
                <p style={{ marginBottom: '12px' }}>
                  Henüz drone teslimatı yok. Canlı haritadaki Demo senaryosu drone uçuşlarını da başlatır.
                </p>
                <Link to="/map" className="btn btn-sm">Canlı haritayı aç</Link>
              </div>
            ) : (
              <div>
                {history.map(item => (
                  <div
                    key={item.id}
                    style={{
                      padding: '12px 16px',
                      borderBottom: '1px solid var(--line)',
                      fontSize: '0.8125rem'
                    }}
                  >
                    <div style={{ color: 'var(--text-1)', lineHeight: 1.45 }}>
                      {stripEmoji(item.details)}
                    </div>
                    <div className="muted" style={{ fontSize: '0.75rem', marginTop: '4px' }}>
                      {formatRelativeTime(item.createdAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {weatherWarehouses.length > 0 && (
        <div className="panel" style={{ padding: 0, marginBottom: '16px' }}>
          <div
            className="panel-header"
            style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}
          >
            <h2>Depo hava durumu</h2>
            <span className="panel-sub">{weatherWarehouses.length} depo</span>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Depo</th>
                <th className="num">Rüzgâr</th>
                <th className="num">Hamle</th>
                <th className="num">Yağış</th>
                <th>Durum</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {weatherWarehouses.map(w => {
                const wx = w.weather;
                const overridden = Boolean(wx.overridden);
                return (
                  <tr key={`wx-${w.id}`}>
                    <td>{w.name}</td>
                    <td className="num">{formatMetric(wx.windKmh)} km/s</td>
                    <td className="num">{formatMetric(wx.gustKmh)} km/s</td>
                    <td className="num">{formatMetric(wx.precipitationMm)} mm</td>
                    <td>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {wx.flyable ? (
                          <span className="badge badge-ok">Uçuşa uygun</span>
                        ) : (
                          <span className="badge badge-crit">
                            Uçuş yok{wx.reason ? ` · ${wx.reason}` : ''}
                          </span>
                        )}
                        {overridden && (
                          <span className="muted" style={{ fontSize: '0.75rem' }}>simülasyon</span>
                        )}
                      </div>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${overridden ? 'is-active' : ''}`}
                        disabled={!isAdmin || weatherBusyId === w.id}
                        onClick={() => toggleWeatherOverride(w)}
                      >
                        {overridden ? 'Fırtınayı kaldır' : 'Fırtına simüle et'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="panel" style={{ padding: 0 }}>
        <div
          className="panel-header"
          style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}
        >
          <h2>Drone filosu</h2>
          <span className="panel-sub">{sortedDrones.length} drone</span>
        </div>
        {sortedDrones.length === 0 ? (
          <div className="empty-state">Kayıtlı drone bulunamadı.</div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Plaka</th>
                <th>Bağlı depo</th>
                <th>Durum</th>
                <th>Görev</th>
                <th>Batarya</th>
                <th>İlerleme</th>
              </tr>
            </thead>
            <tbody>
              {sortedDrones.map(d => {
                const pct =
                  d.mission && d.mission.progressPct != null
                    ? Math.max(0, Math.min(100, Math.round(Number(d.mission.progressPct))))
                    : null;
                return (
                  <tr key={d.id}>
                    <td><Plate value={d.plate} /></td>
                    <td>{d.homeWarehouse?.name || <span className="muted">—</span>}</td>
                    <td>{statusBadge(d)}</td>
                    <td>
                      {d.mission?.phase ? (
                        <>
                          {d.mission.phase}
                          {d.mission.distanceKm != null && (
                            <span className="muted"> · {Number(d.mission.distanceKm).toFixed(1)} km</span>
                          )}
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td style={{ minWidth: '125px' }}>
                      {(() => {
                        const battery = Math.max(0, Math.min(100, Math.round(Number(d.batteryPct ?? 100))));
                        const color = battery < 15 ? 'var(--crit)' : battery < 30 ? 'var(--warn)' : 'var(--mode-drone)';
                        return <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                          <div style={{ flex: 1, height: '4px', background: 'var(--surface-3)', borderRadius: '2px', overflow: 'hidden' }}>
                            <div style={{ width: `${battery}%`, height: '100%', background: color }} />
                          </div>
                          <span className="muted" style={{ width: '30px', textAlign: 'right' }}>%{battery}</span>
                          {d.charging && <span className="muted" style={{ fontSize: '0.7rem' }}>şarjda</span>}
                        </div>;
                      })()}
                    </td>
                    <td style={{ minWidth: '160px' }}>
                      {pct === null ? (
                        <span className="muted">—</span>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div
                            style={{
                              flex: 1,
                              height: '4px',
                              background: 'var(--surface-3)',
                              borderRadius: '2px',
                              overflow: 'hidden'
                            }}
                          >
                            <div
                              style={{
                                width: `${pct}%`,
                                height: '100%',
                                background: 'var(--mode-drone)'
                              }}
                            />
                          </div>
                          <span className="muted" style={{ width: '36px', textAlign: 'right' }}>%{pct}</span>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel" style={{ padding: 0, marginTop: '16px' }}>
        <div className="panel-header" style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}>
          <h2>Drone bekleyen siparişler</h2><span className="panel-sub">{queue.length} sipariş</span>
        </div>
        {queue.length === 0 ? <div className="empty-state">Kuyruk boş; uygun siparişler doğrudan drone'a atanıyor.</div> : (
          <div>{queue.map(item => <div key={item.orderId} style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr .6fr 1fr 1.5fr', gap: '12px', padding: '12px 16px', borderBottom: '1px solid var(--line)', fontSize: '0.8125rem', alignItems: 'center' }}>
            <span className="mono">{item.orderNumber || `#${item.orderId}`}</span><span>{item.customerName}</span><span>{Number(item.totalWeight || 0).toFixed(1)} kg</span><span className="muted">{formatRelativeTime(item.waitingSince)}</span><span className="muted">{item.reason}</span>
          </div>)}</div>
        )}
      </div>
    </div>
  );
}
