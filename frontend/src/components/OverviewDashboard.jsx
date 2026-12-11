import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Polyline, Circle, Tooltip, useMap } from 'react-leaflet';
import { Map as MapIcon } from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { PageHeader, Plate, Mode, cssVar, vehicleIcon, warehouseIcon, routeStyle, uniqueRoutes, MAP_TILES } from './ui';

const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });
const getJson = (path, auth) => fetch(`${API_URL}${path}`, auth ? { headers: authHeaders() } : undefined).then(r => (r.ok ? r.json() : null)).catch(() => null);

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
  const [warehouses, setWarehouses] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [otif, setOtif] = useState(null);
  const [salesToday, setSalesToday] = useState(null);
  const [routes, setRoutes] = useState({});
  const [closures, setClosures] = useState([]);
  const [simSpeed, setSimSpeed] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [focusTarget, setFocusTarget] = useState(null);

  useEffect(() => {
    const load = () => {
      getJson('/api/vehicles').then(d => d && setVehicles(d));
      getJson('/api/warehouses').then(d => d && setWarehouses(d));
      getJson('/api/alerts').then(d => d && setAlerts(d));
      getJson('/api/customer-orders', true).then(d => Array.isArray(d) && setOrders(d));
      getJson('/api/stats/otif', true).then(d => d && setOtif(d));
      getJson('/api/sales/today', true).then(d => {
        if (d && typeof d === 'object' && d.count !== undefined) setSalesToday(d);
      });
      getJson('/api/active-routes').then(d => d && setRoutes(d));
      getJson('/api/road-closures').then(d => d && setClosures(d));
      getJson('/api/simulation').then(d => d && setSimSpeed(d.speed));
    };
    load();
    // Teslimat/varış gibi olaylar art arda gelir; her birinde 8 isteği yeniden atmak yerine
    // kısa bir beklemeyle tek yenilemede topla.
    let timer;
    const scheduleLoad = () => { clearTimeout(timer); timer = setTimeout(load, 600); };
    const onLocation = (data) => setVehicles(prev => prev.map(v => (v.id === data.id ? { ...v, latitude: data.latitude, longitude: data.longitude, status: data.status } : v)));
    const onSpeed = (d) => setSimSpeed(d.speed);
    socket.on('data_changed', scheduleLoad);
    socket.on('auto_sale', scheduleLoad);
    socket.on('location_updated', onLocation);
    socket.on('simulation_speed', onSpeed);
    socket.on('road_closures', setClosures);
    return () => {
      clearTimeout(timer);
      socket.off('data_changed', scheduleLoad);
      socket.off('auto_sale', scheduleLoad);
      socket.off('location_updated', onLocation);
      socket.off('simulation_speed', onSpeed);
      socket.off('road_closures', setClosures);
    };
  }, []);

  const whName = (id) => warehouses.find(w => w.id === id)?.name || '—';
  const moving = vehicles.filter(v => v.status === 'Transferde' || v.status === 'Yolda');
  const broken = vehicles.filter(v => v.status === 'Bakımda');
  const countType = (list, t) => list.filter(v => v.type === t).length;
  const openOrders = orders.filter(o => o.status !== 'TESLIM_EDILDI');
  const trips = moving.map(v => {
    const d = (v.deliveries || []).find(x => x.status === 'Yolda');
    const pct = d && d.totalSteps ? Math.min(100, Math.round((d.currentStep / d.totalSteps) * 100)) : null;
    return { v, to: d ? (d.orderId ? 'Müşteri teslimatı' : whName(d.warehouseId)) : '—', pct };
  }).sort((a, b) => a.v.plate.localeCompare(b.v.plate, 'tr'));

  const displayedRoutes = { ...routes, ...(activeRoutes || {}) };
  const otifNum = otif ? parseFloat(String(otif.otifScore).replace('%', '')) : null;
  const slaNum = otif ? parseFloat(String(otif.slaTarget).replace('%', '')) : null;
  const hasSalesToday = salesToday !== null && Number.isFinite(Number(salesToday.count));
  const salesCountText = hasSalesToday ? Number(salesToday.count).toLocaleString('tr-TR') : '—';
  const salesNoteText = hasSalesToday
    ? `₺${Math.round(Number(salesToday.revenue || 0)).toLocaleString('tr-TR')} · ${Number(salesToday.droneCount || 0).toLocaleString('tr-TR')} drone ile`
    : '—';
  const attentionItems = [
    ...broken.map(v => ({ key: `vehicle-${v.id}`, tone: 'warn', content: <><Plate value={v.plate} /> <span className="muted">· Bakımda</span></>, to: '/map' })),
    ...(closures.length ? [{ key: 'closures', tone: 'crit', content: <>{closures.length} kapalı yol</>, to: '/map' }] : []),
    ...alerts.slice(0, 5).map(a => ({
      key: `alert-${a.id}`,
      tone: 'crit',
      content: <><span>{a.name}</span> <span className="muted">· {a.warehouse?.name?.split(' ')[0] || 'Depo'} · {a.quantity.toLocaleString('tr-TR')} / {a.minQuantity.toLocaleString('tr-TR')}</span></>,
      to: '/alerts'
    })),
    ...(openOrders.length ? [{ key: 'orders', tone: 'warn', content: <>{openOrders.length} bekleyen sipariş</>, to: '/erp' }] : [])
  ];

  const focusVehicle = (v) => {
    setSelectedId(v.id);
    if (Number.isFinite(Number(v.latitude)) && Number.isFinite(Number(v.longitude))) {
      setFocusTarget({ lat: Number(v.latitude), lng: Number(v.longitude), seq: Date.now() });
    }
  };

  return (
    <div>
      <PageHeader
        title="Genel bakış"
        description={new Date().toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' }) + ' · filo, stok ve sipariş durumu'}
        actions={<>
          <span className={`badge ${simSpeed === 0 ? 'badge-warn' : 'badge-ok'}`}>{simSpeed === 0 ? 'Simülasyon duraklatıldı' : `Simülasyon ${simSpeed}x`}</span>
          <Link to="/map" className="btn"><MapIcon size={15} /> Canlı haritayı aç</Link>
        </>}
      />

      <div className="kpi-strip" style={{ marginBottom: '16px', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <div className="kpi">
          <div className="kpi-label">Yoldaki araç</div>
          <div className="kpi-value">{moving.length}</div>
          <div className="kpi-note">{countType(moving, 'TRUCK')} kamyon, {countType(moving, 'PLANE')} uçak, {countType(moving, 'DRONE')} drone</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Kritik stok</div>
          <div className="kpi-value" style={{ color: alerts.length ? 'var(--crit)' : undefined }}>{alerts.length}</div>
          <div className="kpi-note">kalem sınırın altında</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Açık sipariş</div>
          <div className="kpi-value">{openOrders.length}</div>
          <div className="kpi-note">{orders.filter(o => o.status === 'DAGITIMDA').length} dağıtımda</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">OTIF</div>
          <div className="kpi-value" style={{ color: otifNum !== null && slaNum !== null && otifNum < slaNum ? 'var(--warn)' : undefined }}>{otif?.otifScore ?? '—'}</div>
          <div className="kpi-note">hedef {otif?.slaTarget ?? '—'}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Bugünkü satış</div>
          <div className="kpi-value">{salesCountText}</div>
          <div className="kpi-note">{salesNoteText}</div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(300px, 1fr)', gap: '16px', marginBottom: '16px' }}>
        <div className="panel card-map" style={{ height: '520px', position: 'relative' }}>
          <MapContainer center={[39.0, 35.2]} zoom={6} scrollWheelZoom={false} zoomControl={false} attributionControl={false}>
            <TileLayer url={MAP_TILES} />
            <MapFocusController target={focusTarget} />
            {closures.map(c => <Circle key={c.id} center={[c.latitude, c.longitude]} radius={c.radiusKm * 1000} pathOptions={{ color: cssVar('--crit'), fillOpacity: 0.2, weight: 1.5 }} />)}
            {uniqueRoutes(displayedRoutes).map(([id, r]) => <Polyline key={id} positions={r.positions} {...routeStyle(r)} opacity={0.8} />)}
            {warehouses.map(w => <Marker key={w.id} position={[w.latitude, w.longitude]} icon={warehouseIcon(w.name, { showLabel: false })}><Tooltip direction="top">{w.name}</Tooltip></Marker>)}
            {[...moving, ...broken].map(v => <Marker key={v.id} position={[v.latitude, v.longitude]} icon={vehicleIcon(v)}><Tooltip direction="top">{v.plate}</Tooltip></Marker>)}
          </MapContainer>
          <div style={{ position: 'absolute', left: '12px', bottom: '12px', zIndex: 1000, display: 'flex', gap: '12px', padding: '8px 10px', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: '6px', fontSize: '0.75rem' }}>
            <span className="mode mode-truck">Kamyon</span>
            <span className="mode mode-plane">Uçak</span>
            <span className="mode mode-drone">Drone</span>
          </div>
        </div>

        <div className="panel" style={{ padding: 0, height: '520px', overflowY: 'auto' }}>
          <div className="panel-header" style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)', position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 1 }}>
            <h2>Yoldaki araçlar</h2>
            <span className="panel-sub">{moving.length} sefer</span>
          </div>
          {trips.length === 0 ? <div className="empty-state">Şu an yolda araç yok.</div> : (
            <div>
              {trips.map(({ v, to, pct }) => {
                const isSelected = selectedId === v.id;
                const modeKey = v.type === 'PLANE' ? 'plane' : v.type === 'DRONE' ? 'drone' : 'truck';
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

      <div className="panel" style={{ padding: 0 }}>
        <div className="panel-header" style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}>
          <h2>Dikkat gerektirenler</h2>
          <span className="panel-sub">{attentionItems.length}</span>
        </div>
        {attentionItems.length === 0 ? <div className="empty-state">Şu an müdahale gerektiren bir şey yok.</div> : (
          <div className="grid-2" style={{ gap: '0 24px', padding: '0 16px' }}>
            {attentionItems.map(item => (
              <Link key={item.key} to={item.to} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 0', borderBottom: '1px solid var(--line)', color: 'inherit', textDecoration: 'none', fontSize: '0.8125rem' }}>
                <span style={{ width: '7px', height: '7px', flex: '0 0 7px', borderRadius: '50%', background: `var(--${item.tone})` }} />
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.content}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
