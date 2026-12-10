import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Polyline, Circle, Tooltip } from 'react-leaflet';
import { Map as MapIcon } from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { PageHeader, Plate, Mode, cssVar, vehicleIcon, warehouseIcon, routeStyle, uniqueRoutes, MAP_TILES, stripEmoji } from './ui';

const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });
const getJson = (path, auth) => fetch(`${API_URL}${path}`, auth ? { headers: authHeaders() } : undefined).then(r => (r.ok ? r.json() : null)).catch(() => null);

const timeAgo = (iso) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'şimdi';
  if (min < 60) return `${min} dk önce`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} sa önce`;
  return new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
};

const ORDER_STATUS = {
  BEKLIYOR: { label: 'Bekliyor', cls: 'badge-warn' },
  HAZIRLANIYOR: { label: 'Hazırlanıyor', cls: 'badge-info' },
  DAGITIMDA: { label: 'Dağıtımda', cls: 'badge-info' },
  TESLIM_EDILDI: { label: 'Teslim edildi', cls: 'badge-ok' }
};

export default function OverviewDashboard({ activeRoutes }) {
  const [vehicles, setVehicles] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [otif, setOtif] = useState(null);
  const [logs, setLogs] = useState([]);
  const [routes, setRoutes] = useState({});
  const [closures, setClosures] = useState([]);
  const [simSpeed, setSimSpeed] = useState(1);

  useEffect(() => {
    const load = () => {
      getJson('/api/vehicles').then(d => d && setVehicles(d));
      getJson('/api/warehouses').then(d => d && setWarehouses(d));
      getJson('/api/alerts').then(d => d && setAlerts(d));
      getJson('/api/customer-orders', true).then(d => Array.isArray(d) && setOrders(d));
      getJson('/api/stats/otif', true).then(d => d && setOtif(d));
      getJson('/api/dashboard-stats', true).then(d => d && setLogs(d.logs || []));
      getJson('/api/active-routes').then(d => d && setRoutes(d));
      getJson('/api/road-closures').then(d => d && setClosures(d));
      getJson('/api/simulation').then(d => d && setSimSpeed(d.speed));
    };
    load();
    const onLocation = (data) => setVehicles(prev => prev.map(v => (v.id === data.id ? { ...v, latitude: data.latitude, longitude: data.longitude, status: data.status } : v)));
    const onSpeed = (d) => setSimSpeed(d.speed);
    socket.on('data_changed', load);
    socket.on('location_updated', onLocation);
    socket.on('simulation_speed', onSpeed);
    socket.on('road_closures', setClosures);
    return () => {
      socket.off('data_changed', load);
      socket.off('location_updated', onLocation);
      socket.off('simulation_speed', onSpeed);
      socket.off('road_closures', setClosures);
    };
  }, []);

  const whName = (id) => warehouses.find(w => w.id === id)?.name || '—';
  const moving = vehicles.filter(v => v.status === 'Transferde' || v.status === 'Yolda');
  const idle = vehicles.filter(v => v.status === 'Boşta');
  const broken = vehicles.filter(v => v.status === 'Bakımda');
  const countType = (list, t) => list.filter(v => v.type === t).length;
  const openOrders = orders.filter(o => o.status !== 'TESLIM_EDILDI');

  const trips = moving.map(v => {
    const d = (v.deliveries || []).find(x => x.status === 'Yolda');
    const pct = d && d.totalSteps ? Math.min(100, Math.round((d.currentStep / d.totalSteps) * 100)) : null;
    return { v, to: d ? (d.orderId ? 'Müşteri teslimatı' : whName(d.warehouseId)) : '—', pct };
  }).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));

  const occupancy = warehouses.map(w => {
    const stock = (w.products || []).reduce((s, p) => s + p.quantity, 0);
    return { w, stock, pct: w.capacity ? Math.round((stock / w.capacity) * 100) : 0 };
  }).sort((a, b) => b.pct - a.pct);

  const displayedRoutes = { ...routes, ...(activeRoutes || {}) };
  const otifNum = otif ? parseFloat(String(otif.otifScore).replace('%', '')) : null;
  const slaNum = otif ? parseFloat(String(otif.slaTarget).replace('%', '')) : null;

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

      <div className="kpi-strip" style={{ marginBottom: '16px' }}>
        <div className="kpi">
          <div className="kpi-label">Yoldaki araç</div>
          <div className="kpi-value">{moving.length}</div>
          <div className="kpi-note">{countType(moving, 'TRUCK')} kamyon, {countType(moving, 'PLANE')} uçak, {countType(moving, 'DRONE')} drone</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Boşta</div>
          <div className="kpi-value">{idle.length}</div>
          <div className="kpi-note">{countType(idle, 'TRUCK')} kamyon, {countType(idle, 'DRONE')} drone</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Bakımda</div>
          <div className="kpi-value" style={{ color: broken.length ? 'var(--warn)' : undefined }}>{broken.length}</div>
          <div className="kpi-note">{closures.length ? `${closures.length} kapalı yol` : 'Kapalı yol yok'}</div>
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
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.7fr) minmax(320px, 1fr)', gap: '16px', marginBottom: '16px' }}>
        <div className="panel card-map" style={{ height: '400px' }}>
          <MapContainer center={[39.0, 35.2]} zoom={6} scrollWheelZoom={false} zoomControl={false} attributionControl={false}>
            <TileLayer url={MAP_TILES} />
            {closures.map(c => (
              <Circle key={c.id} center={[c.latitude, c.longitude]} radius={c.radiusKm * 1000} pathOptions={{ color: cssVar('--crit'), fillOpacity: 0.2, weight: 1.5 }} />
            ))}
            {uniqueRoutes(displayedRoutes).map(([id, r]) => <Polyline key={id} positions={r.positions} {...routeStyle(r)} opacity={0.8} />)}
            {warehouses.map(w => <Marker key={w.id} position={[w.latitude, w.longitude]} icon={warehouseIcon(w.name, { showLabel: false })}><Tooltip direction="top">{w.name}</Tooltip></Marker>)}
            {[...moving, ...broken].map(v => <Marker key={v.id} position={[v.latitude, v.longitude]} icon={vehicleIcon(v)}><Tooltip direction="top">{v.plate}</Tooltip></Marker>)}
          </MapContainer>
        </div>

        <div className="panel" style={{ padding: 0, display: 'flex', flexDirection: 'column', height: '400px' }}>
          <div className="panel-header" style={{ padding: '14px 16px 10px', margin: 0, borderBottom: '1px solid var(--line)' }}>
            <h2>Yoldaki araçlar</h2>
            <span className="panel-sub">{moving.length} sefer</span>
          </div>
          <div style={{ overflowY: 'auto', flex: 1 }}>
            {trips.length === 0 && <div className="empty-state">Şu an yolda araç yok. Canlı haritadan demo senaryosunu başlatabilirsiniz.</div>}
            {trips.map(({ v, to, pct }) => (
              <div key={v.id} style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <Plate value={v.plate} />
                  <Mode type={v.type} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '8px' }}>
                  <span style={{ fontSize: '0.8125rem', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{to}</span>
                  {pct !== null && <>
                    <div style={{ width: '90px', height: '4px', background: 'var(--surface-3)', borderRadius: '2px', overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: `var(--mode-${v.type === 'PLANE' ? 'plane' : v.type === 'DRONE' ? 'drone' : 'truck'})` }} />
                    </div>
                    <span className="muted" style={{ fontSize: '0.75rem', width: '32px', textAlign: 'right' }}>%{pct}</span>
                  </>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid-3">
        <div className="panel">
          <div className="panel-header"><h2>Depo doluluğu</h2><span className="panel-sub">stok / kapasite</span></div>
          {occupancy.map(({ w, stock, pct }) => (
            <Link key={w.id} to={`/warehouse/${w.id}`} style={{ display: 'block', textDecoration: 'none', color: 'inherit', padding: '7px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8125rem', marginBottom: '5px' }}>
                <span>{w.name}</span>
                <span className="muted">{stock.toLocaleString('tr-TR')} · %{pct}</span>
              </div>
              <div style={{ height: '6px', background: 'var(--surface-3)', borderRadius: '3px', overflow: 'hidden' }}>
                <div style={{ width: `${Math.min(100, pct)}%`, height: '100%', background: pct >= 90 ? 'var(--crit)' : pct >= 75 ? 'var(--warn)' : 'var(--accent)' }} />
              </div>
            </Link>
          ))}
        </div>

        <div className="panel" style={{ padding: 0 }}>
          <div className="panel-header" style={{ padding: '16px 16px 0' }}>
            <h2>Kritik stok</h2>
            <Link to="/alerts" className="btn btn-ghost btn-sm">Tümü</Link>
          </div>
          {alerts.length === 0 ? <div className="empty-state">Kritik stokta ürün yok.</div> : (
            <table className="data-table">
              <thead><tr><th>Ürün</th><th>Depo</th><th className="num">Mevcut / sınır</th></tr></thead>
              <tbody>
                {alerts.slice(0, 7).map(a => (
                  <tr key={a.id}>
                    <td>{a.name}</td>
                    <td className="muted">{a.warehouse?.name?.split(' ')[0]}</td>
                    <td className="num"><span style={{ color: 'var(--crit)', fontWeight: 600 }}>{a.quantity.toLocaleString('tr-TR')}</span><span className="muted"> / {a.minQuantity.toLocaleString('tr-TR')}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="panel" style={{ padding: 0 }}>
          <div className="panel-header" style={{ padding: '16px 16px 0' }}>
            <h2>Açık siparişler</h2>
            <Link to="/erp" className="btn btn-ghost btn-sm">Siparişlere git</Link>
          </div>
          {openOrders.length === 0 ? <div className="empty-state">Açık sipariş yok.</div> : (
            <table className="data-table">
              <tbody>
                {openOrders.slice(0, 7).map(o => (
                  <tr key={o.id}>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>{o.orderNumber}</td>
                    <td style={{ maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.customer?.name}</td>
                    <td style={{ textAlign: 'right' }}><span className={`badge ${ORDER_STATUS[o.status]?.cls || ''}`}>{ORDER_STATUS[o.status]?.label || o.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="panel" style={{ marginTop: '16px', padding: 0 }}>
        <div className="panel-header" style={{ padding: '16px 16px 0' }}><h2>Son olaylar</h2></div>
        <table className="data-table">
          <tbody>
            {logs.slice(0, 10).map(l => (
              <tr key={l.id}>
                <td className="muted" style={{ width: '110px', whiteSpace: 'nowrap' }}>{timeAgo(l.createdAt)}</td>
                <td>{stripEmoji(l.details)}</td>
              </tr>
            ))}
            {logs.length === 0 && <tr><td className="empty-state">Henüz olay kaydı yok.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
