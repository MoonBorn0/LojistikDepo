import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { API_URL } from '../config';
import { socket } from '../socket';
import { PageHeader, Plate } from './ui';

const palette = ['#3b8bf5', '#2eb872', '#f0a030', '#9d8cf2', '#e0659a', '#22b8cf'];
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });
const getJson = (path) => fetch(`${API_URL}${path}`, { headers: auth() }).then(r => r.ok ? r.json() : null).catch(() => null);
const activeTruck = (v) => v.type === 'TRUCK' && (v.deliveries || []).some(d => d.status === 'Yolda' || d.status === 'Sırada');
const parsePercent = (value) => { const parsed = parseFloat(String(value ?? '').replace('%', '').replace(',', '.')); return Number.isFinite(parsed) ? parsed : 0; };

function IsoTrailer({ packing, selectedStop }) {
  const placed = packing?.placedItems || [];
  const L = Number(packing?.trailerLength || packing?.length || 1360), W = Number(packing?.trailerWidth || packing?.width || 245), H = Number(packing?.trailerHeight || packing?.height || 270);
  const cos30 = Math.cos(Math.PI / 6), sin30 = Math.sin(Math.PI / 6);
  const rawProject = (x, y, z) => ({ sx: (x - y) * cos30, sy: (x + y) * sin30 - z });
  const corners = [[0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0], [0, 0, H], [L, 0, H], [L, W, H], [0, W, H]].map(([x, y, z]) => rawProject(x, y, z));
  const minX = Math.min(...corners.map(p => p.sx)), maxX = Math.max(...corners.map(p => p.sx));
  const minY = Math.min(...corners.map(p => p.sy)), maxY = Math.max(...corners.map(p => p.sy));
  const pad = Math.max(maxX - minX, maxY - minY) * 0.055, scale = 0.9;
  const viewMinX = minX * scale - pad, viewMinY = minY * scale - pad;
  const viewWidth = (maxX - minX) * scale + pad * 2, viewHeight = (maxY - minY) * scale + pad * 2;
  const project = (x, y, z) => { const p = rawProject(x, y, z); return { sx: p.sx * scale - viewMinX, sy: p.sy * scale - viewMinY }; };
  const poly = (points) => points.map(p => `${p.sx},${p.sy}`).join(' ');
  const trailerEdges = [[[0, 0, 0], [L, 0, 0]], [[L, 0, 0], [L, W, 0]], [[L, W, 0], [0, W, 0]], [[0, W, 0], [0, 0, 0]], [[0, 0, H], [L, 0, H]], [[L, 0, H], [L, W, H]], [[L, W, H], [0, W, H]], [[0, W, H], [0, 0, H]], [[0, 0, 0], [0, 0, H]], [[L, 0, 0], [L, 0, H]], [[L, W, 0], [L, W, H]], [[0, W, 0], [0, W, H]]];
  const hiddenEdges = new Set([0, 3, 7]);
  const ordered = [...placed].sort((a, b) => ((Number(a.posX) || 0) + (Number(a.posY) || 0) + (Number(a.posZ) || 0)) - ((Number(b.posX) || 0) + (Number(b.posY) || 0) + (Number(b.posZ) || 0)));
  const shade = (hex, amount) => { const value = String(hex).replace('#', ''), rgb = value.length === 3 ? value.split('').map(c => c + c) : [value.slice(0, 2), value.slice(2, 4), value.slice(4, 6)]; return `#${rgb.map(c => Math.max(0, Math.min(255, Math.round(parseInt(c, 16) * amount))).toString(16).padStart(2, '0')).join('')}`; };
  return <div style={{ overflowX: 'auto', background: 'var(--surface-2)', borderRadius: 8, padding: '8px 4px' }}>
    <svg viewBox={`0 0 ${viewWidth} ${viewHeight}`} role="img" aria-label="İzometrik dorse yükü" style={{ display: 'block', width: '100%', minWidth: 620, height: 420 }}>
      <polygon points={poly([project(0, 0, 0), project(L, 0, 0), project(L, W, 0), project(0, W, 0)])} style={{ fill: 'var(--surface-2)', stroke: 'none' }} />
      <polygon points={poly([project(0, 0, 0), project(0, W, 0), project(0, W, H), project(0, 0, H)])} style={{ fill: 'var(--surface-3, var(--surface))', stroke: 'none', opacity: 0.72 }} />
      <g fill="none" strokeWidth="1.4">{trailerEdges.map(([a, b], i) => { const p1 = project(...a), p2 = project(...b); return <line key={i} x1={p1.sx} y1={p1.sy} x2={p2.sx} y2={p2.sy} style={{ stroke: hiddenEdges.has(i) ? 'var(--line)' : 'var(--line-strong)', opacity: hiddenEdges.has(i) ? 0.7 : 0.95 }} strokeDasharray={hiddenEdges.has(i) ? '5 4' : undefined} />; })}</g>
      <text x={project(0, W / 2, H + 40).sx} y={project(0, W / 2, H + 40).sy} style={{ fill: 'var(--text-2)' }} fontSize={viewWidth / 55} fontWeight="600" textAnchor="middle">Kabin</text><text x={project(L, W / 2, H + 40).sx} y={project(L, W / 2, H + 40).sy} style={{ fill: 'var(--text-2)' }} fontSize={viewWidth / 55} fontWeight="600" textAnchor="middle">Kapı</text>
      {ordered.map((item, index) => {
        const x = Number(item.posX) || 0, y = Number(item.posY) || 0, z = Number(item.posZ) || 0, l = Number(item.dimL) || 50, w = Number(item.dimW) || 40, h = Number(item.dimH) || 30;
        const p000 = project(x, y, z), p100 = project(x + l, y, z), p110 = project(x + l, y + w, z), p001 = project(x, y, z + h), p101 = project(x + l, y, z + h), p011 = project(x, y + w, z + h), p111 = project(x + l, y + w, z + h);
        const stop = Number(item.destinationStop) || 1, color = item.color || palette[(stop - 1) % palette.length], faded = selectedStop && stop !== selectedStop;
        const stroke = item.isFragile ? 'var(--warn)' : 'rgba(0,0,0,.35)';
        return <g key={item.id || index} opacity={faded ? 0.12 : 1} style={{ stroke }} strokeWidth={item.isFragile ? 1.8 : 1} strokeDasharray={item.isFragile ? '4 3' : undefined}>
          <title>{`Koli ${index + 1} · ${item.name || 'Koli'} · Durak ${stop} · ${Number(item.weightKg || 0).toFixed(1)} kg · ${item.isFragile ? 'Kırılgan' : 'Kırılgan değil'}`}</title>
          <polygon points={poly([p001, p101, p111, p011])} style={{ fill: shade(color, 1) }} /><polygon points={poly([p000, p100, p101, p001])} style={{ fill: shade(color, 0.8) }} /><polygon points={poly([p100, p110, p111, p101])} style={{ fill: shade(color, 0.62) }} />
        </g>;
      })}
    </svg><div className="muted" style={{ textAlign: 'center', fontSize: 12 }}>İzometrik görünüm · kabinden kapıya doğru yükleme ekseni</div>
  </div>;
}

export default function CargoView() {
  const [vehicles, setVehicles] = useState([]), [warehouses, setWarehouses] = useState([]), [selectedId, setSelectedId] = useState(null), [plan, setPlan] = useState(null), [loading, setLoading] = useState(false), [selectedStop, setSelectedStop] = useState(null), [error, setError] = useState('');
  const load = async (keepSelection = true) => {
    const [all, warehouseData] = await Promise.all([getJson('/api/vehicles'), getJson('/api/warehouses')]);
    if (Array.isArray(warehouseData)) setWarehouses(warehouseData);
    const trucks = Array.isArray(all) ? all.filter(activeTruck) : [];
    setVehicles(trucks); const nextId = keepSelection && trucks.some(v => v.id === selectedId) ? selectedId : trucks[0]?.id || null; setSelectedId(nextId);
    if (!nextId) { setPlan(null); return; } setLoading(true); setError(''); const next = await getJson(`/api/vehicles/${nextId}/load-plan`); if (next) setPlan(next); else setError('Dorse yük planı alınamadı.'); setLoading(false);
  };
  useEffect(() => { load(false); let timer; const refresh = () => { clearTimeout(timer); timer = setTimeout(() => load(true), 600); }; socket.on('data_changed', refresh); return () => { clearTimeout(timer); socket.off('data_changed', refresh); }; }, []);
  useEffect(() => { if (!selectedId) return; let cancelled = false; setLoading(true); getJson(`/api/vehicles/${selectedId}/load-plan`).then(next => { if (!cancelled) { setPlan(next); setLoading(false); } }); return () => { cancelled = true; }; }, [selectedId]);
  const chooseVehicle = (id) => { setSelectedId(id); setSelectedStop(null); setPlan(null); };
  const packing = plan?.packing, placed = packing?.placedItems || [], volumePct = parsePercent(packing?.volumeUtilizationPct ?? packing?.volumeUtilization), totalWeight = plan?.stops?.reduce((sum, s) => sum + Number(s.weightKg || 0), 0) || 0, axle = packing?.axleBalance;
  const axleStatus = String(axle?.status || 'Bilinmiyor'), axleHeadline = axleStatus.split('(')[0].trim();
  const stopCounts = useMemo(() => placed.reduce((map, item) => { const k = Number(item.destinationStop) || 1; map[k] = (map[k] || 0) + 1; return map; }, {}), [placed]);
  const selectedVehicle = vehicles.find(v => v.id === selectedId);
  const warehouseName = (id) => warehouses.find(w => w.id === id)?.name || `Depo #${id}`;
  return <div><PageHeader title="Dorse yükleri" description="Yoldaki kamyonların kolilerini durak sırasına göre, gerçek dorse yerleşimiyle izleyin." />
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(210px, 0.32fr) minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
      <section className="panel"><div className="panel-header"><div><h2>Yüklü kamyonlar</h2><div className="panel-sub">Aktif duraklı seferler</div></div></div>
        {vehicles.length === 0 ? <div className="empty-state">Şu an yükü olan kamyon yok. <Link to="/map">Canlı harita</Link> üzerindeki Demo senaryosu duraklı bir sefer başlatır.</div> : <div style={{ padding: 8 }}>{vehicles.map(v => { const current = (v.deliveries || []).find(d => d.status === 'Yolda'); const remaining = (v.deliveries || []).filter(d => d.status === 'Yolda' || d.status === 'Sırada').length; return <button key={v.id} className={`btn ${v.id === selectedId ? 'is-active' : ''}`} onClick={() => chooseVehicle(v.id)} style={{ width: '100%', display: 'block', textAlign: 'left', height: 'auto', padding: '12px 10px', marginBottom: 6 }}><Plate value={v.plate} /><div style={{ marginTop: 8, color: 'var(--text-2)', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Sıradaki hedef: {current ? warehouseName(current.warehouseId) : 'Etap bilgisi yok'}</div><div className="muted" style={{ fontSize: 12, marginTop: 3 }}>{remaining} durak kaldı</div></button>; })}</div>}
      </section>
      <main>{!selectedVehicle ? null : loading ? <div className="panel empty-state">Dorse planı yükleniyor…</div> : error ? <div className="panel empty-state">{error}</div> : plan && <>
        <div className="panel" style={{ padding: 0, overflow: 'hidden' }}><div className="kpi-strip"><div className="kpi"><div className="kpi-label">Koli sayısı</div><div className="kpi-value">{placed.length}</div><div className="kpi-note">{packing?.unplacedItems?.length || 0} yerleşemedi</div></div><div className="kpi"><div className="kpi-label">Toplam ağırlık</div><div className="kpi-value">{totalWeight.toFixed(1)} kg</div><div className="kpi-note">Kapasite {selectedVehicle.capacity || '—'} kg</div></div><div className="kpi"><div className="kpi-label">Hacim doluluğu</div><div className="kpi-value">%{volumePct.toFixed(1)}</div><div className="kpi-note">Dorse iç hacmi</div></div><div className="kpi"><div className="kpi-label">Aks dengesi</div><div className="kpi-value" style={{ fontSize: 18, color: axleStatus.startsWith('Dengeli') ? undefined : 'var(--warn)' }}>{axleHeadline}</div><div className="kpi-note">{axle ? `%${parsePercent(axle.frontAxlePct).toFixed(1)} ön · %${parsePercent(axle.rearAxlePct).toFixed(1)} arka` : 'Motor verisi bekleniyor'}</div></div></div></div>
        <section className="panel" style={{ marginTop: 16 }}><div className="panel-header"><div><h2>{selectedVehicle.plate} dorse yerleşimi</h2><div className="panel-sub">İlk durak kapıya, son durak kabine yakın yerleştirilir.</div></div></div><IsoTrailer packing={packing} selectedStop={selectedStop} /></section>
        <section className="panel" style={{ marginTop: 16 }}><div className="panel-header"><div><h2>Boşaltma sırası</h2><div className="panel-sub">Bir durağı seçerek kolilerini vurgulayın.</div></div></div><div style={{ padding: '0 14px 8px' }}>{(plan.stops || []).map(s => <button key={s.stop} className={`btn btn-sm ${selectedStop === s.stop ? 'is-active' : ''}`} onClick={() => setSelectedStop(selectedStop === s.stop ? null : s.stop)} style={{ display: 'flex', width: '100%', justifyContent: 'space-between', marginBottom: 6, textAlign: 'left' }}><span><span style={{ color: palette[(s.stop - 1) % palette.length], fontWeight: 600 }}>{s.stop}.</span> durak · {s.warehouseName} · {stopCounts[s.stop] || 0} koli</span><span className="muted">{s.stop === 1 ? 'kapıya en yakın' : s.stop === plan.stops.length ? 'kabine en yakın' : 'sırada'}</span></button>)}</div></section>
        <p className="panel-sub" style={{ margin: '12px 2px' }}>İlk inilecek durağın kolileri kapı tarafına, son duraktakiler kabin tarafına yerleştirilir; böylece her durakta yalnızca o durağın kolileri indirilir.</p>{packing?.unplacedItems?.length > 0 && <div className="badge badge-warn" style={{ marginTop: 4 }}>{packing.unplacedItems.length} koli dorseye sığmadı.</div>}
      </>}</main>
    </div></div>;
}
