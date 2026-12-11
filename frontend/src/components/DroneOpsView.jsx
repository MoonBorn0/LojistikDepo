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
  automation: { autoSales: true, autoDispatch: true, lastSaleAt: null, salesToday: 0 }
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

function statusBadge(drone) {
  if (isFlying(drone)) return <span className="badge badge-info">Uçuşta</span>;
  if (isMaintenance(drone)) return <span className="badge badge-warn">Bakımda</span>;
  return <span className="badge badge-ok">Depoda</span>;
}

export default function DroneOpsView({ activeRoutes }) {
  const [overview, setOverview] = useState(DEFAULT_OVERVIEW);
  const [routes, setRoutes] = useState({});
  const [automationBusy, setAutomationBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer;

    const load = () => {
      getJson('/api/drones/overview').then(data => {
        if (cancelled || !data) return;
        setOverview({
          limits: data.limits || DEFAULT_OVERVIEW.limits,
          drones: Array.isArray(data.drones) ? data.drones : [],
          warehouses: Array.isArray(data.warehouses) ? data.warehouses : [],
          history: Array.isArray(data.history) ? data.history : []
          ,queue: Array.isArray(data.queue) ? data.queue : [], automation: data.automation || DEFAULT_OVERVIEW.automation
        });
      });
      getJson('/api/active-routes').then(data => {
        if (!cancelled && data && typeof data === 'object') {
          setRoutes(data);
        }
      });
    };

    const scheduleLoad = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 600);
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

    load();
    socket.on('location_updated', onLocation);
    socket.on('data_changed', scheduleLoad);
    socket.on('drone_dropped', scheduleLoad);
    socket.on('auto_sale', scheduleLoad);
    socket.on('drone_assigned', scheduleLoad);
    socket.on('drone_battery', scheduleLoad);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      socket.off('location_updated', onLocation);
      socket.off('data_changed', scheduleLoad);
      socket.off('drone_dropped', scheduleLoad);
      socket.off('auto_sale', scheduleLoad);
      socket.off('drone_assigned', scheduleLoad);
      socket.off('drone_battery', scheduleLoad);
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
      await fetch(`${API_URL}/api/automation`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ [key]: !automation[key] }) });
      getJson('/api/drones/overview').then(data => data && setOverview(prev => ({ ...prev, automation: data.automation || prev.automation, queue: data.queue || prev.queue })));
    } finally { setAutomationBusy(false); }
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

  const droneStrokeColor = cssVar('--mode-drone');

  return (
    <div>
      <PageHeader
        title="Drone operasyonu"
        description={`Şehir içi drone teslimatları: ${maxPayloadKg} kg'a kadar, depoya ${maxRangeKm} km içindeki müşterilere.`}
        actions={<div style={{ display: 'flex', gap: '8px' }}>
          <button className={`btn btn-sm ${automation.autoSales ? 'is-active' : ''}`} disabled={!isAdmin || automationBusy} onClick={() => toggleAutomation('autoSales')}>Otomatik satış</button>
          <button className={`btn btn-sm ${automation.autoDispatch ? 'is-active' : ''}`} disabled={!isAdmin || automationBusy} onClick={() => toggleAutomation('autoDispatch')}>Otomatik drone dağıtımı</button>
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
