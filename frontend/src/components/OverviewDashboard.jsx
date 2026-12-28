import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Polyline, Circle, Tooltip, useMap } from 'react-leaflet';
import { Map as MapIcon, Truck, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_URL } from '../config';
import { socket } from '../socket';
import { PageHeader, EmptyState, Plate, Mode, cssVar, vehicleIcon, warehouseIcon, hubIcon, routeStyle, uniqueRoutes, MAP_TILES, NETWORK_BOUNDS } from './ui';
import { OtifGauge, WaitingOrdersCard, HourlyFlowChart } from './OverviewCards';
import { RollingNumber } from './LiveNumber';

const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });
const getJson = (path, auth) => fetch(`${API_URL}${path}`, auth ? { headers: authHeaders() } : undefined).then(r => (r.ok ? r.json() : null)).catch(() => null);

function formatHours(hours) {
  const n = Number(hours);
  if (!Number.isFinite(n) || n <= 0) return '0 dk';
  const totalMin = Math.round(n * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} dk`;
  if (m === 0) return `${h} sa`;
  return `${h} sa ${m} dk`;
}

function driverStatusBadge(d) {
  if (d.restType === 'GUNLUK') {
    return { tone: 'badge-warn', label: `Günlük dinlenme · ${formatHours(d.restRemainingH)} kaldı` };
  }
  if (d.restType === 'YAKIT') {
    const remH = Number(d.restRemainingH);
    return {
      tone: 'badge-info',
      label: Number.isFinite(remH) && remH > 0 ? `Yakıt alıyor · ${formatHours(remH)} kaldı` : 'Yakıt alıyor'
    };
  }
  if (d.restType === 'MOLA') {
    return { tone: 'badge-warn', label: `Molada · ${formatHours(d.restRemainingH)} kaldı` };
  }
  if (d.status === 'Dinleniyor') {
    const restH = Number(d.restRemainingH) || 0;
    return {
      tone: 'badge-warn',
      label: restH > 1 ? `Günlük dinlenme · ${formatHours(restH)} kaldı` : `Molada · ${formatHours(restH)} kaldı`
    };
  }
  if (d.onTrip || d.status === 'Transferde' || d.status === 'Yolda') {
    return { tone: 'badge-info', label: 'Sürüyor' };
  }
  return { tone: 'badge-ok', label: 'Hazır' };
}

function maintenanceStatusBadge(m) {
  if (m.status === 'Bakımda') {
    const remH = Number(m.maintenanceRemainingH);
    if (Number.isFinite(remH) && remH > 0) {
      return { tone: 'badge-warn', label: `Bakımda · ${formatHours(remH)}` };
    }
    return { tone: 'badge-warn', label: 'Bakımda' };
  }
  if (m.refueling) return { tone: 'badge-info', label: 'Yakıt alıyor' };
  if (m.overdue) return { tone: 'badge-crit', label: 'Bakım gecikti' };
  if (m.due) return { tone: 'badge-warn', label: 'Bakım yaklaştı' };
  if (m.status === 'Transferde' || m.status === 'Yolda') {
    return { tone: 'badge-info', label: m.status };
  }
  return { tone: 'badge-ok', label: m.status || 'Hazır' };
}

function MapFocusController({ target }) {
  const map = useMap();
  useEffect(() => {
    if (!target || !Number.isFinite(target.lat) || !Number.isFinite(target.lng)) return;
    map.flyTo([target.lat, target.lng], 8, { duration: 0.7 });
  }, [map, target]);
  return null;
}

export default function OverviewDashboard({ activeRoutes }) {
  const [vehicles, setVehicles] = useState([]);
  const [vehiclesLoaded, setVehiclesLoaded] = useState(false);
  const [warehouses, setWarehouses] = useState([]);
  const [hubs, setHubs] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [alertsLoaded, setAlertsLoaded] = useState(false);
  const [orders, setOrders] = useState({ open: 0, dispatching: 0 }); // yalnızca sayılar
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [otif, setOtif] = useState(null);
  const [salesToday, setSalesToday] = useState(null);
  const [routes, setRoutes] = useState({});
  const [closures, setClosures] = useState([]);
  const [simSpeed, setSimSpeed] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [focusTarget, setFocusTarget] = useState(null);
  const [driverHours, setDriverHours] = useState([]);
  const [resettingId, setResettingId] = useState(null);
  const [maintenance, setMaintenance] = useState(null);
  const [maintBusyId, setMaintBusyId] = useState(null);
  const [fleetTab, setFleetTab] = useState('drivers');
  const [fleetExpanded, setFleetExpanded] = useState(false);
  const isAdmin = localStorage.getItem('role') === 'ADMIN';

  useEffect(() => {
    const load = () => {
      getJson('/api/vehicles').then(d => { if (d) { setVehicles(d); setVehiclesLoaded(true); } });
      getJson('/api/warehouses').then(d => d && setWarehouses(d));
      getJson('/api/hubs', true).then(d => Array.isArray(d) && setHubs(d));
      getJson('/api/alerts').then(d => { if (d) { setAlerts(d); setAlertsLoaded(true); } });
      getJson('/api/customer-orders/summary', true).then(d => {
        if (d && typeof d.open === 'number') {
          setOrders(d);
          setOrdersLoaded(true);
        }
      });
      getJson('/api/stats/otif', true).then(d => d && setOtif(d));
      getJson('/api/sales/today', true).then(d => {
        if (d && typeof d === 'object' && d.count !== undefined) setSalesToday(d);
      });
      getJson('/api/active-routes').then(d => d && setRoutes(d));
      getJson('/api/road-closures').then(d => d && setClosures(d));
      getJson('/api/simulation').then(d => d && setSimSpeed(d.speed));
      getJson('/api/drivers/hours', true).then(d => Array.isArray(d) && setDriverHours(d));
      getJson('/api/maintenance', true).then(d => {
        if (Array.isArray(d)) setMaintenance(d);
      });
    };
    load();
    // Teslimat/varış gibi olaylar art arda gelir; her birinde 8 isteği yeniden atmak yerine
    // kısa bir beklemeyle tek yenilemede topla.
    let timer;
    const scheduleLoad = () => { clearTimeout(timer); timer = setTimeout(load, 600); };
    const onLocation = (data) => setVehicles(prev => prev.map(v => (v.id === data.id ? { ...v, latitude: data.latitude, longitude: data.longitude, status: data.status } : v)));
    const onSpeed = (d) => setSimSpeed(d.speed);
    const onDriverHours = (list) => { if (Array.isArray(list)) setDriverHours(list); };
    const onMaintenanceChanged = (payload) => {
      if (Array.isArray(payload)) {
        setMaintenance(payload);
      } else {
        getJson('/api/maintenance', true).then(d => {
          if (Array.isArray(d)) setMaintenance(d);
        });
      }
      scheduleLoad();
    };
    socket.on('data_changed', scheduleLoad);
    socket.on('auto_sale', scheduleLoad);
    socket.on('van_dispatch', scheduleLoad);
    socket.on('hub_arrival', scheduleLoad);
    socket.on('location_updated', onLocation);
    socket.on('simulation_speed', onSpeed);
    socket.on('road_closures', setClosures);
    socket.on('driver_hours', onDriverHours);
    socket.on('maintenance_changed', onMaintenanceChanged);
    return () => {
      clearTimeout(timer);
      socket.off('data_changed', scheduleLoad);
      socket.off('auto_sale', scheduleLoad);
      socket.off('van_dispatch', scheduleLoad);
      socket.off('hub_arrival', scheduleLoad);
      socket.off('location_updated', onLocation);
      socket.off('simulation_speed', onSpeed);
      socket.off('road_closures', setClosures);
      socket.off('driver_hours', onDriverHours);
      socket.off('maintenance_changed', onMaintenanceChanged);
    };
  }, []);

  const whName = (id) =>
    warehouses.find(w => w.id === id)?.name ||
    hubs.find(h => h.id === id)?.name ||
    '—';
  const moving = vehicles.filter(v => v.status === 'Transferde' || v.status === 'Yolda');
  const broken = vehicles.filter(v => v.status === 'Bakımda');
  const countType = (list, t) => list.filter(v => v.type === t).length;
  const openOrderCount = orders.open;
  const waitingOrders = Math.max(0, (Number(orders.open) || 0) - (Number(orders.dispatching) || 0));
  const trips = moving.map(v => {
    const d = (v.deliveries || []).find(x => x.status === 'Yolda');
    const pct = d && d.totalSteps ? Math.min(100, Math.round((d.currentStep / d.totalSteps) * 100)) : null;
    const rawDist = d && d.distanceKm !== null && d.distanceKm !== undefined && d.distanceKm !== '' ? Number(d.distanceKm) : null;
    const distanceKm = rawDist !== null && Number.isFinite(rawDist) && rawDist > 0 ? rawDist : null;
    return { v, to: d ? (d.isReturn ? `Dönüş: ${whName(d.warehouseId)}` : d.customerId ? 'Müşteri teslimatı' : whName(d.warehouseId)) : '—', pct, distanceKm };
  }).sort((a, b) => a.v.plate.localeCompare(b.v.plate, 'tr'));
  const selectedTrip = selectedId != null ? trips.find(t => t.v.id === selectedId) || null : null;
  const selectedModeKey = selectedTrip
    ? (selectedTrip.v.type === 'PLANE' ? 'plane' : selectedTrip.v.type === 'DRONE' ? 'drone' : selectedTrip.v.type === 'VAN' ? 'van' : 'truck')
    : null;
  const selectedFilledSegs = selectedTrip && selectedTrip.pct !== null ? Math.round((selectedTrip.pct / 100) * 20) : 0;
  const selectedRemainingKm = selectedTrip && selectedTrip.distanceKm !== null && selectedTrip.pct !== null
    ? Math.max(0, Math.round(selectedTrip.distanceKm * (1 - selectedTrip.pct / 100)))
    : null;

  const displayedRoutes = { ...routes, ...(activeRoutes || {}) };
  const otifParsed = otif?.otifScore != null ? parseFloat(String(otif.otifScore).replace('%', '').replace(',', '.')) : null;
  const otifNum = otifParsed !== null && Number.isFinite(otifParsed) ? otifParsed : null;
  const slaParsed = otif?.slaTarget != null ? parseFloat(String(otif.slaTarget).replace('%', '').replace(',', '.')) : null;
  const slaNum = slaParsed !== null && Number.isFinite(slaParsed) ? slaParsed : null;
  const hasSalesToday = salesToday !== null && salesToday.count !== null && salesToday.count !== undefined && Number.isFinite(Number(salesToday.count));
  const salesCountVal = hasSalesToday ? Number(salesToday.count) : null;
  const salesNoteText = hasSalesToday
    ? `₺${Math.round(Number(salesToday.revenue || 0)).toLocaleString('tr-TR')} · ${Number(salesToday.droneCount || 0).toLocaleString('tr-TR')} drone ile`
    : '—';
  const deliveriesToday = Array.isArray(salesToday?.hourly) ? salesToday.hourly.reduce((sum, h) => sum + Number(h.deliveries || 0), 0) : null;
  const attentionItems = [
    ...broken.map(v => ({ key: `vehicle-${v.id}`, tone: 'warn', content: <><Plate value={v.plate} /> <span className="muted">· Bakımda</span></>, to: '/map' })),
    ...(closures.length ? [{ key: 'closures', tone: 'crit', content: <>{closures.length} kapalı yol</>, to: '/map' }] : []),
    ...alerts.slice(0, 5).map(a => ({
      key: `alert-${a.id}`,
      tone: 'crit',
      content: <><span>{a.name}</span> <span className="muted">· {a.warehouse?.name?.split(' ')[0] || 'Depo'} · {a.quantity.toLocaleString('tr-TR')} / {a.minQuantity.toLocaleString('tr-TR')}</span></>,
      to: '/alerts'
    })),
    ...(waitingOrders ? [{ key: 'orders', tone: 'warn', content: <>{waitingOrders} bekleyen sipariş</>, to: '/erp' }] : [])
  ];
  const visibleAttentionItems = attentionItems.slice(0, 4);
  const hiddenAttentionCount = Math.max(0, attentionItems.length - visibleAttentionItems.length);

  const focusVehicle = (v) => {
    setSelectedId(v.id);
    if (Number.isFinite(Number(v.latitude)) && Number.isFinite(Number(v.longitude))) {
      setFocusTarget({ lat: Number(v.latitude), lng: Number(v.longitude), seq: Date.now() });
    }
  };

  const sortedDriverHours = [...driverHours].sort((a, b) => String(a.plate || '').localeCompare(String(b.plate || ''), 'tr'));

  const sortedMaintenance = Array.isArray(maintenance)
    ? maintenance
        .filter(m => m && (m.type === 'TRUCK' || m.type === 'VAN' || m.type === 'DRONE' || !m.type))
        .sort((a, b) => {
          const aInMaint = a.status === 'Bakımda' ? 0 : 1;
          const bInMaint = b.status === 'Bakımda' ? 0 : 1;
          if (aInMaint !== bInMaint) return aInMaint - bInMaint;
          const aPct = Number.isFinite(Number(a.pct))
            ? Number(a.pct)
            : (Number(a.kmSinceService) || 0) / Math.max(1, Number(a.serviceIntervalKm) || 1) * 100;
          const bPct = Number.isFinite(Number(b.pct))
            ? Number(b.pct)
            : (Number(b.kmSinceService) || 0) / Math.max(1, Number(b.serviceIntervalKm) || 1) * 100;
          if (bPct !== aPct) return bPct - aPct;
          return String(a.plate || '').localeCompare(String(b.plate || ''), 'tr');
        })
    : null;

  const handleStartMaintenance = async (vehicleId) => {
    setMaintBusyId(vehicleId);
    try {
      const res = await fetch(`${API_URL}/api/maintenance/${vehicleId}/start`, {
        method: 'POST',
        headers: authHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || data.title || data.error || 'Bakım başlatılamadı.');
      } else {
        toast.success(data.message || 'Araç bakıma alındı.');
        getJson('/api/maintenance', true).then(d => Array.isArray(d) && setMaintenance(d));
        getJson('/api/vehicles').then(d => d && setVehicles(d));
      }
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setMaintBusyId(null);
    }
  };

  const handleFinishRepair = async (vehicleId) => {
    setMaintBusyId(vehicleId);
    try {
      const res = await fetch(`${API_URL}/api/vehicles/${vehicleId}/repair`, {
        method: 'POST',
        headers: authHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || data.title || data.error || 'Onarım tamamlanamadı.');
      } else {
        toast.success(data.message || 'Onarım tamamlandı.');
        getJson('/api/maintenance', true).then(d => Array.isArray(d) && setMaintenance(d));
        getJson('/api/vehicles').then(d => d && setVehicles(d));
      }
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setMaintBusyId(null);
    }
  };

  const handleResetHours = async (vehicleId) => {
    setResettingId(vehicleId);
    try {
      const res = await fetch(`${API_URL}/api/drivers/${vehicleId}/reset-hours`, {
        method: 'POST',
        headers: authHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || data.error || 'Sürücü süresi sıfırlanamadı.');
      } else {
        toast.success(data.message || 'Sürücü çalışma süresi sıfırlandı.');
        getJson('/api/drivers/hours', true).then(d => Array.isArray(d) && setDriverHours(d));
      }
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setResettingId(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Genel bakış"
        description={new Date().toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' }) + ' · filo, stok ve sipariş durumu'}
        actions={<>
          <span
            className={`badge ${simSpeed === 0 ? 'badge-warn' : 'badge-ok'}`}
            title={
              simSpeed === 1 ? 'Gerçek zaman'
                : simSpeed === 60 ? '1 saat = 1 dakika'
                : simSpeed === 360 ? '1 gün = 4 dakika'
                : simSpeed === 1440 ? '1 gün = 1 dakika'
                : undefined
            }
          >
            {simSpeed === 0
              ? 'Simülasyon duraklatıldı'
              : simSpeed === 1
                ? 'Simülasyon 1x gerçek'
                : `Simülasyon ${simSpeed}x`}
          </span>
          <Link to="/map" className="btn"><MapIcon size={15} /> Canlı haritayı aç</Link>
        </>}
      />

      <div className="overview-map-row">
        <div className="panel card-map" style={{ height: '460px', position: 'relative' }}>
          <MapContainer bounds={NETWORK_BOUNDS} zoomSnap={0.25} scrollWheelZoom={false} zoomControl={false} attributionControl={false}>
            <TileLayer url={MAP_TILES} />
            <MapFocusController target={focusTarget} />
            {closures.map(c => <Circle key={c.id} center={[c.latitude, c.longitude]} radius={c.radiusKm * 1000} pathOptions={{ color: cssVar('--crit'), fillOpacity: 0.2, weight: 1.5 }} />)}
            {uniqueRoutes(displayedRoutes).map(([id, r]) => <Polyline key={id} positions={r.positions} {...routeStyle(r)} opacity={0.8} />)}
            {warehouses.map(w => <Marker key={w.id} position={[w.latitude, w.longitude]} icon={warehouseIcon(w.name, { showLabel: false })}><Tooltip direction="top">{w.name}</Tooltip></Marker>)}
            {hubs
              .filter(h => h && h.latitude != null && h.longitude != null && Number.isFinite(Number(h.latitude)) && Number.isFinite(Number(h.longitude)))
              .map(h => (
                <Marker key={`hub-${h.id}`} position={[Number(h.latitude), Number(h.longitude)]} icon={hubIcon(h.city || h.name, { showLabel: false })}>
                  <Tooltip direction="top">{h.name || `${h.city || 'Şehir'} Dağıtım Merkezi`}</Tooltip>
                </Marker>
              ))}
            {[...moving, ...broken].map(v => (
              <Marker
                key={v.id}
                position={[v.latitude, v.longitude]}
                icon={vehicleIcon(v)}
                eventHandlers={
                  v.status === 'Transferde' || v.status === 'Yolda'
                    ? { click: () => setSelectedId(v.id) }
                    : undefined
                }
              >
                <Tooltip direction="top">{v.plate}</Tooltip>
              </Marker>
            ))}
          </MapContainer>
          {selectedTrip && (
            <div
              className="map-vehicle-card"
              role="region"
              aria-label={`Seçili araç ${selectedTrip.v.plate}`}
              tabIndex={-1}
              onKeyDown={(e) => { if (e.key === 'Escape') setSelectedId(null); }}
            >
              <div className="map-vehicle-head">
                <div className="map-vehicle-id">
                  <Plate value={selectedTrip.v.plate} />
                  <Mode type={selectedTrip.v.type} />
                </div>
                <button
                  type="button"
                  className="map-vehicle-close"
                  onClick={() => setSelectedId(null)}
                  aria-label="Kartı kapat"
                >
                  <X size={15} />
                </button>
              </div>
              <div className="map-vehicle-to">{selectedTrip.to}</div>
              <div className="map-vehicle-progress">
                <div
                  className="map-vehicle-segs"
                  role={selectedTrip.pct !== null ? 'progressbar' : undefined}
                  aria-valuenow={selectedTrip.pct !== null ? selectedTrip.pct : undefined}
                  aria-valuemin={selectedTrip.pct !== null ? 0 : undefined}
                  aria-valuemax={selectedTrip.pct !== null ? 100 : undefined}
                >
                  {Array.from({ length: 20 }, (_, i) => (
                    <span
                      key={i}
                      className="map-vehicle-seg"
                      style={
                        selectedTrip.pct !== null && i < selectedFilledSegs
                          ? { background: `var(--mode-${selectedModeKey})` }
                          : undefined
                      }
                    />
                  ))}
                </div>
                <span className="map-vehicle-pct">
                  {selectedTrip.pct !== null ? `%${selectedTrip.pct}` : '—'}
                </span>
              </div>
              {(selectedRemainingKm !== null || selectedTrip.distanceKm !== null) && (
                <div className="map-vehicle-stats">
                  {selectedRemainingKm !== null && (
                    <div className="map-vehicle-row">
                      <span>Kalan yol</span>
                      <strong>{selectedRemainingKm.toLocaleString('tr-TR')} km</strong>
                    </div>
                  )}
                  {selectedTrip.distanceKm !== null && (
                    <div className="map-vehicle-row">
                      <span>Toplam</span>
                      <strong>{Math.round(selectedTrip.distanceKm).toLocaleString('tr-TR')} km</strong>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          <div style={{ position: 'absolute', left: '12px', bottom: '12px', zIndex: 1000, display: 'flex', flexWrap: 'wrap', gap: '8px 12px', maxWidth: 'calc(100% - 24px)', padding: '8px 10px', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: '6px', fontSize: '0.75rem' }}>
            <span className="mode mode-truck">Kamyon</span>
            <span className="mode mode-van">Transit</span>
            <span className="mode mode-plane">Uçak</span>
            <span className="mode mode-drone">Drone</span>
          </div>
        </div>

        <div
          className="panel"
          style={{ padding: 0, height: '460px', overflowY: 'auto' }}
          onKeyDown={(e) => { if (e.key === 'Escape') setSelectedId(null); }}
        >
          <div className="panel-header" style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)', position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 1 }}>
            <h2>Yoldaki araçlar</h2>
            <span className="panel-sub">{moving.length} sefer</span>
          </div>
          {trips.length === 0 ? <EmptyState icon={Truck} title="Yolda araç yok">Yola çıkan her araç burada görünür.</EmptyState> : (
            <div>
              {trips.map(({ v, to, pct }) => {
                const isSelected = selectedId === v.id;
                const modeKey = v.type === 'PLANE' ? 'plane' : v.type === 'DRONE' ? 'drone' : v.type === 'VAN' ? 'van' : 'truck';
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => focusVehicle(v)}
                    aria-pressed={isSelected}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      padding: '12px 16px 12px 13px',
                      border: 'none',
                      borderLeft: isSelected ? '3px solid var(--accent)' : '3px solid transparent',
                      borderBottom: '1px solid var(--line)',
                      background: isSelected ? 'var(--accent-soft)' : 'transparent',
                      cursor: 'pointer'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' }}>
                      <Plate value={v.plate} />
                      <Mode type={v.type} />
                    </div>
                    <div style={{ fontSize: '0.8125rem', color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: '6px' }}>
                      {to}
                    </div>
                    {pct === null ? (
                      <span className="muted" style={{ fontSize: '0.75rem' }}>—</span>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{ flex: 1, height: '4px', background: 'var(--surface-3)', borderRadius: '2px', overflow: 'hidden' }}>
                          <div style={{ width: `${pct}%`, height: '100%', background: `var(--mode-${modeKey})` }} />
                        </div>
                        <span className="muted" style={{ fontSize: '0.75rem', width: '32px', textAlign: 'right' }}>%{pct}</span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="overview-row">
        <OtifGauge otif={otif} />
        <WaitingOrdersCard waiting={waitingOrders} dispatching={orders.dispatching} loaded={ordersLoaded} />
        <HourlyFlowChart hourly={salesToday?.hourly} currentHour={salesToday?.currentHour} />
      </div>

      <div className="ship-label" style={{ marginBottom: '16px' }}>
        <div className="ship-label-head">
          <div className="ship-label-title">Bugünkü sevkiyat</div>
          <div className="ship-label-meta">{new Date().toLocaleDateString('tr-TR')}</div>
        </div>
        <div className="ship-label-cells">
          <div className="ship-label-cell"><div className="ship-label-num"><RollingNumber value={vehiclesLoaded ? moving.length : null} showDelta /></div><div className="ship-label-cap">Yoldaki araç</div><div className="ship-label-note">{countType(moving, 'TRUCK')} kamyon, {countType(moving, 'VAN')} transit, {countType(moving, 'PLANE')} uçak, {countType(moving, 'DRONE')} drone</div></div>
          <div className="ship-label-cell"><div className={`ship-label-num ${alerts.length > 0 && otifNum !== null && slaNum !== null && otifNum < slaNum ? 'is-risk' : ''}`}><RollingNumber value={alertsLoaded ? alerts.length : null} showDelta /></div><div className="ship-label-cap">Kritik stok</div><div className="ship-label-note">kalem sınırın altında</div></div>
          <div className="ship-label-cell"><div className="ship-label-num"><RollingNumber value={ordersLoaded ? openOrderCount : null} showDelta /></div><div className="ship-label-cap">Açık sipariş</div><div className="ship-label-note">{orders.dispatching} dağıtımda</div></div>
          <div className="ship-label-cell"><div className="ship-label-num"><RollingNumber value={deliveriesToday} showDelta /></div><div className="ship-label-cap">Bugünkü teslimat</div><div className="ship-label-note">bu saate kadar tamamlanan</div></div>
          <div className="ship-label-cell"><div className="ship-label-num"><RollingNumber value={salesCountVal} showDelta /></div><div className="ship-label-cap">Bugünkü satış</div><div className="ship-label-note">{salesNoteText}</div></div>
        </div>
        <div className="ship-label-attention">
          <div className="ship-label-cap">Dikkat gerektirenler</div>
          {visibleAttentionItems.length === 0 ? <div className="label-row">Şu an müdahale gerektiren bir şey yok.</div> : visibleAttentionItems.map(item => (
            <Link key={item.key} to={item.to} className="label-row">
              <span className={`label-tag ${item.tone === 'warn' ? 'is-warn' : item.tone === 'crit' ? '' : 'is-info'}`}>{item.tone === 'crit' ? 'DİKKAT' : item.tone === 'warn' ? 'UYARI' : 'BİLGİ'}</span>
              <span>{item.content}</span>
            </Link>
          ))}
          {hiddenAttentionCount > 0 && <Link to="/alerts" className="label-row">+{hiddenAttentionCount} uyarı daha</Link>}
        </div>
      </div>

      <div className="panel" style={{ padding: 0, marginBottom: '16px' }}>
        <div className="panel-header" style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}>
          <h2>Filo durumu</h2>
          <div className="tabs">
            <button type="button" className={fleetTab === 'drivers' ? 'is-active' : ''} onClick={() => { setFleetTab('drivers'); setFleetExpanded(false); }}>Sürücü süreleri</button>
            <button type="button" className={fleetTab === 'maintenance' ? 'is-active' : ''} onClick={() => { setFleetTab('maintenance'); setFleetExpanded(false); }}>Bakım ve yakıt</button>
          </div>
        </div>
        {fleetTab === 'drivers' && (sortedDriverHours.length === 0 ? (
          <div className="empty-state">Sürücü çalışma süresi verisi yok.</div>
        ) : (<>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Araç ve sürücü</th>
                  <th style={{ minWidth: '220px' }}>Günlük sürüş (9 sa)</th>
                  <th>Kesintisiz sürüş</th>
                  <th>Durum</th>
                  {isAdmin && <th style={{ textAlign: 'right' }}></th>}
                </tr>
              </thead>
              <tbody>
                {(fleetExpanded ? sortedDriverHours : sortedDriverHours.slice(0, 6)).map(d => {
                  const driving = Math.max(0, Number(d.drivingHours) || 0);
                  const continuous = Math.max(0, Number(d.continuousHours) || 0);
                  const remainingDaily = Number.isFinite(Number(d.remainingDailyH))
                    ? Math.max(0, Number(d.remainingDailyH))
                    : Math.max(0, 9 - driving);
                  const dailyPct = Math.min(100, Math.round((driving / 9) * 100));
                  const barColor = (driving >= 9 || remainingDaily <= 0 || dailyPct >= 100)
                    ? 'var(--crit)'
                    : dailyPct > 80
                      ? 'var(--warn)'
                      : 'var(--accent)';
                  const badge = driverStatusBadge(d);
                  return (
                    <tr key={d.vehicleId ?? d.plate}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <Plate value={d.plate} />
                          <span>{d.driverName}</span>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '200px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '0.75rem' }}>
                            <span>{formatHours(driving)} / 9 sa</span>
                            <span className="muted">kalan {formatHours(remainingDaily)}</span>
                          </div>
                          <div style={{ height: '6px', background: 'var(--surface-3)', borderRadius: '3px', overflow: 'hidden' }}>
                            <div style={{ width: `${dailyPct}%`, height: '100%', background: barColor }} />
                          </div>
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', color: continuous >= 4.5 ? 'var(--crit)' : continuous >= 3.6 ? 'var(--warn)' : undefined }}>
                        {formatHours(continuous)} / 4,5 sa
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <span className={`badge ${badge.tone}`}>{badge.label}</span>
                      </td>
                      {isAdmin && (
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={resettingId === d.vehicleId}
                            onClick={() => handleResetHours(d.vehicleId)}
                          >
                            {resettingId === d.vehicleId ? 'Sıfırlanıyor...' : 'Süreyi sıfırla'}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {sortedDriverHours.length > 6 && <button type="button" className="btn btn-sm btn-ghost" style={{ margin: '12px 16px 16px' }} onClick={() => setFleetExpanded(value => !value)}>{fleetExpanded ? 'Tümünü gizle' : `Tümünü göster (${sortedDriverHours.length})`}</button>}
        </>))}

      {sortedMaintenance !== null && fleetTab === 'maintenance' && (
        <>
          {sortedMaintenance.length === 0 ? (
            <div className="empty-state">Araç bakım verisi yok.</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Plaka</th>
                    <th>Tür</th>
                    <th style={{ minWidth: '240px' }}>Bakım aralığı</th>
                    <th style={{ minWidth: '160px' }}>Yakıt</th>
                    <th>Durum</th>
                    {isAdmin && <th style={{ textAlign: 'right' }}></th>}
                  </tr>
                </thead>
                <tbody>
                  {(fleetExpanded ? sortedMaintenance : sortedMaintenance.slice(0, 6)).map(m => {
                    const kmSince = Math.max(0, Number(m.kmSinceService) || 0);
                    const interval = Math.max(1, Number(m.serviceIntervalKm) || 1);
                    const pct = Number.isFinite(Number(m.pct)) ? Number(m.pct) : (kmSince / interval) * 100;
                    const barPct = Math.min(100, Math.max(0, Math.round(pct)));
                    const remainingKm = Math.round(interval - kmSince);
                    const isOverdue = Boolean(m.overdue) || remainingKm < 0;
                    const barColor = (isOverdue || pct >= 100)
                      ? 'var(--crit)'
                      : (m.due || pct >= 80)
                        ? 'var(--warn)'
                        : 'var(--accent)';
                    const hasFuelVehicle = m.type === 'TRUCK' || m.type === 'VAN' || !m.type;
                    const hasFuel = hasFuelVehicle && m.fuelPct !== null && m.fuelPct !== undefined && Number.isFinite(Number(m.fuelPct));
                    const fuelPct = hasFuel ? Math.min(100, Math.max(0, Math.round(Number(m.fuelPct)))) : null;
                    const hasFuelLiters = m.fuelLiters !== null && m.fuelLiters !== undefined && Number.isFinite(Number(m.fuelLiters));
                    const hasTankCap = m.tankCapacityL !== null && m.tankCapacityL !== undefined && Number.isFinite(Number(m.tankCapacityL));
                    const fuelBarColor = fuelPct !== null
                      ? (fuelPct < 20 ? 'var(--crit)' : fuelPct < 35 ? 'var(--warn)' : 'var(--ok)')
                      : 'var(--ok)';
                    const badge = maintenanceStatusBadge(m);
                    const canStart = isAdmin && m.status === 'Boşta';
                    const canFinishRepair = isAdmin && m.status === 'Bakımda' && Number(m.maintenanceRemainingH || 0) <= 0;
                    return (
                      <tr key={m.vehicleId ?? m.plate}>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <Plate value={m.plate} />
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <Mode type={m.type || 'TRUCK'} />
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '220px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '0.75rem' }}>
                              <span>{Math.round(kmSince).toLocaleString('tr-TR')} / {Math.round(interval).toLocaleString('tr-TR')} km</span>
                              <span className={isOverdue ? undefined : 'muted'} style={isOverdue ? { color: 'var(--crit)', fontWeight: 500 } : undefined}>
                                {isOverdue
                                  ? `${Math.abs(remainingKm).toLocaleString('tr-TR')} km geçti`
                                  : `kalan ${remainingKm.toLocaleString('tr-TR')} km`}
                              </span>
                            </div>
                            <div style={{ height: '6px', background: 'var(--surface-3)', borderRadius: '3px', overflow: 'hidden' }}>
                              <div style={{ width: `${barPct}%`, height: '100%', background: barColor }} />
                            </div>
                          </div>
                        </td>
                        <td>
                          {!hasFuel ? (
                            <span className="muted">—</span>
                          ) : (
                            <div
                              style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '140px' }}
                              title={hasFuelLiters && hasTankCap ? `${Math.round(Number(m.fuelLiters)).toLocaleString('tr-TR')} / ${Math.round(Number(m.tankCapacityL)).toLocaleString('tr-TR')} L` : undefined}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '0.75rem' }}>
                                <span style={fuelPct < 20 ? { color: 'var(--crit)', fontWeight: 500 } : undefined}>
                                  %{fuelPct}{hasFuelLiters ? ` · ${Math.round(Number(m.fuelLiters)).toLocaleString('tr-TR')} L` : ''}
                                </span>
                              </div>
                              <div style={{ height: '6px', background: 'var(--surface-3)', borderRadius: '3px', overflow: 'hidden' }}>
                                <div style={{ width: `${fuelPct}%`, height: '100%', background: fuelBarColor }} />
                              </div>
                            </div>
                          )}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <span className={`badge ${badge.tone}`}>{badge.label}</span>
                        </td>
                        {isAdmin && (
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            {canStart && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                disabled={maintBusyId === m.vehicleId}
                                onClick={() => handleStartMaintenance(m.vehicleId)}
                              >
                                {maintBusyId === m.vehicleId ? 'İşleniyor...' : 'Bakıma al'}
                              </button>
                            )}
                            {canFinishRepair && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={maintBusyId === m.vehicleId}
                                onClick={() => handleFinishRepair(m.vehicleId)}
                              >
                                {maintBusyId === m.vehicleId ? 'İşleniyor...' : 'Onarımı bitir'}
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {sortedMaintenance.length > 6 && <button type="button" className="btn btn-sm btn-ghost" style={{ margin: '12px 16px 16px' }} onClick={() => setFleetExpanded(value => !value)}>{fleetExpanded ? 'Tümünü gizle' : `Tümünü göster (${sortedMaintenance.length})`}</button>}
        </>
      )}
      </div>

    </div>
  );
}
