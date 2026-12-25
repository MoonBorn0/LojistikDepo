import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ChartNoAxesCombined, RefreshCw } from 'lucide-react';
import { API_URL } from '../config';
import { EmptyState, PageHeader, Skeleton } from './ui';
import './profit.css';

const INITIAL = { goodsPct: 60, driverHourly: 250, kmWear: 4, droneFlight: 15 };
const money = value => {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const amount = Math.round(Math.abs(Number(value)));
  return `${Number(value) < 0 ? '−' : ''}₺${amount.toLocaleString('tr-TR')}`;
};
const percent = value => value == null || !Number.isFinite(Number(value)) ? '—' : `${Number(value) < 0 ? '−' : ''}%${Math.abs(Number(value)).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`;
const CHANNEL = { kamyon: 'Kamyon', transit: 'Transit', drone: 'Drone', aktarma: 'Aktarma' };
const PARTS = [ ['Mal bedeli', 'goods', 'var(--container-blue)'], ['Yakıt', 'fuel', 'var(--warn)'], ['Sürücü', 'driver', 'var(--violet)'], ['Yıpranma', 'wear', 'var(--text-3)'], ['Drone', 'drone', 'var(--container-rust)'], ['Kalan kâr', 'profit', 'var(--ok)'] ];

export default function ProfitView() {
  const [assumptions, setAssumptions] = useState(() => {
    try { return { ...INITIAL, ...JSON.parse(localStorage.getItem('profitAssumptions') || '{}') }; } catch { return INITIAL; }
  });
  const [draft, setDraft] = useState(assumptions);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [filter, setFilter] = useState('loss');
  const [limit, setLimit] = useState(50);

  const load = useCallback(async (values = assumptions) => {
    setLoading(true); setError(''); setForbidden(false);
    try {
      const query = new URLSearchParams(values);
      const response = await fetch(`${API_URL}/api/reports/profit?${query}`);
      if (response.status === 403) { setForbidden(true); setData(null); return; }
      if (!response.ok) throw new Error('Kârlılık verileri alınamadı.');
      setData(await response.json());
    } catch (cause) { setError(cause.message || 'Kârlılık verileri alınamadı.'); }
    finally { setLoading(false); }
  }, [assumptions]);
  useEffect(() => { load(); }, [load]);

  const visibleOrders = useMemo(() => {
    const source = data?.orders || [];
    const filtered = filter === 'loss' ? source.filter(row => row.profit < 0) : filter === 'best' ? [...source].sort((a, b) => b.profit - a.profit) : [...source].sort((a, b) => a.profit - b.profit);
    return filtered.slice(0, limit);
  }, [data, filter, limit]);
  const totals = data?.totals;
  const barTotal = Math.max(0, Number(totals?.revenue) || 0);
  const isLoss = Number(totals?.profit) < 0;

  function recalculate(event) {
    event.preventDefault();
    const values = {};
    for (const [key, value] of Object.entries(draft)) {
      if (value === '' || !Number.isFinite(Number(value))) { setError('Her varsayım için geçerli bir sayı girin.'); return; }
      values[key] = Number(value);
    }
    localStorage.setItem('profitAssumptions', JSON.stringify(values));
    setAssumptions(values); setDraft(values); setLimit(50); load(values);
  }

  if (loading && !data) return <div className="profit-view"><PageHeader title="Kârlılık" description="Teslim edilen her siparişten mal ve taşıma giderinden sonra ne kaldığını gösterir." /><Skeleton rows={6} height={42} /></div>;
  if (forbidden) return <EmptyState icon={AlertCircle} title="Bu sayfayı yalnızca yönetici görebilir" />;

  return <div className="profit-view">
    <PageHeader title="Kârlılık" description="Teslim edilen her siparişten mal ve taşıma giderinden sonra ne kaldığını gösterir." />
    {error && <div className="profit-error" role="alert"><span>{error}</span><button className="btn" onClick={() => load()}>Tekrar dene</button></div>}
    {!data && !loading ? <EmptyState icon={ChartNoAxesCombined} title="Kârlılık verisi alınamadı" action={<button className="btn" onClick={() => load()}>Tekrar dene</button>} /> : data && <>
      <div className="kpi-strip profit-kpis">
        <div className="kpi"><div className="kpi-label">Kalan kâr</div><div className="kpi-value">{money(totals.profit)}</div><div className="kpi-note">Marj {percent(totals.marginPct)}</div></div>
        <div className="kpi"><div className="kpi-label">Satış</div><div className="kpi-value">{money(totals.revenue)}</div></div>
        <div className="kpi"><div className="kpi-label">Mal bedeli</div><div className="kpi-value">{money(totals.goods)}</div></div>
        <div className="kpi"><div className="kpi-label">Taşıma gideri</div><div className="kpi-value">{money(totals.transport)}</div></div>
        <div className="kpi"><div className="kpi-label">Zarar eden sipariş</div><div className="kpi-value">{totals.lossCount}</div></div>
      </div>

      <section className="panel profit-panel">
        <div className="panel-header"><h2>Paranın gittiği yer</h2><span className="panel-sub">{money(totals.revenue)} satış</span></div>
        {barTotal <= 0 ? <EmptyState icon={ChartNoAxesCombined} title="Gösterilecek satış yok" /> : isLoss ? <div className="profit-loss-bars">{PARTS.map(([label, key, color]) => <div className="profit-loss-row" key={key}><span>{label}</span><span className="profit-track"><span style={{ width: `${Math.min(100, Math.abs(Number(totals[key] || 0)) / Math.max(1, ...PARTS.map(([, part]) => Math.abs(Number(totals[part] || 0)))) * 100)}%`, background: Number(totals[key]) < 0 ? 'var(--crit)' : color }} /></span><b>{money(totals[key])}</b></div>)}</div> : <div className="profit-bar-wrap"><div className="profit-bar" role="img" aria-label="Satış gelirinin gider ve kâr dağılımı">{PARTS.map(([label, key, color]) => <span key={key} title={`${label}: ${money(totals[key])}`} style={{ width: `${Math.max(0, Number(totals[key] || 0)) / barTotal * 100}%`, background: color }} />)}</div><div className="profit-legend">{PARTS.map(([label, key, color]) => <span key={key}><i style={{ background: color }} />{label}<b>{money(totals[key])}</b></span>)}</div></div>}
      </section>

      <section className="panel profit-panel"><div className="panel-header"><h2>Varsayımlar</h2></div><form className="profit-assumptions" onSubmit={recalculate}>{[['goodsPct','Mal bedeli (satışın yüzdesi)'],['driverHourly','Sürücü saat ücreti (₺)'],['kmWear','Km başı yıpranma (₺)'],['droneFlight','Drone uçuşu (₺)']].map(([key,label]) => <label key={key}>{label}<input type="number" min="0" max={key === 'goodsPct' ? 100 : 10000} step="any" value={draft[key]} onChange={event => setDraft(prev => ({ ...prev, [key]: event.target.value }))} /></label>)}<button className="btn btn-primary" type="submit"><RefreshCw size={15} />Yeniden hesapla</button></form><p className="profit-note">Yakıt gerçek sefer kaydından gelir. Diğerleri varsayımdır; kendi rakamlarınızı yazın.</p></section>

      <section className="panel profit-panel"><div className="panel-header"><h2>Taşıma şekline göre</h2></div>{data.channels.length ? <div className="profit-channel-list">{data.channels.map(row => <div key={row.channel}><span>{CHANNEL[row.channel] || 'Belirtilmemiş'}</span><span>{row.orders} sipariş</span><b>Ort. taşıma {money(row.avgTransport)}</b></div>)}</div> : <EmptyState title="Teslim edilen sipariş yok" />}</section>

      <section className="panel profit-panel"><div className="panel-header"><h2>Müşteriler</h2></div>{data.customers.length ? <div className="profit-table-scroll"><table className="data-table"><thead><tr><th>Müşteri</th><th className="num">Sipariş</th><th className="num">Satış</th><th className="num">Taşıma gideri</th><th className="num">Kalan</th><th className="num">Marj</th></tr></thead><tbody>{[...data.customers].sort((a,b) => a.profit-b.profit).map((row,index) => <tr key={`${row.name}-${index}`}><td>{row.name}</td><td className="num">{row.orders}</td><td className="num">{money(row.revenue)}</td><td className="num">{money(row.transport)}</td><td className={`num${row.profit < 0 ? ' profit-crit' : ''}`}>{money(row.profit)}</td><td className="num">{percent(row.marginPct)}</td></tr>)}</tbody></table></div> : <EmptyState title="Müşteri verisi yok" />}</section>

      <section className="panel profit-panel"><div className="panel-header"><h2>Siparişler</h2></div><div className="segmented profit-segmented"><button className={filter==='loss'?'active':''} onClick={() => {setFilter('loss');setLimit(50);}}>Zarar edenler</button><button className={filter==='best'?'active':''} onClick={() => {setFilter('best');setLimit(50);}}>En kârlılar</button><button className={filter==='all'?'active':''} onClick={() => {setFilter('all');setLimit(50);}}>Tümü</button></div>{visibleOrders.length ? <><div className="profit-table-scroll"><table className="data-table"><thead><tr><th>Sipariş</th><th>Müşteri</th><th>Taşıma</th><th className="num">Satış</th><th className="num">Taşıma gideri</th><th className="num">Kalan</th><th className="num">Marj</th></tr></thead><tbody>{visibleOrders.map((row,index) => <tr key={`${row.orderNumber}-${index}`}><td><Link to={`/track/${encodeURIComponent(row.orderNumber || '')}`}>{row.orderNumber || '—'}</Link></td><td>{row.customerName}</td><td>{CHANNEL[row.channel] || '—'}</td><td className="num">{money(row.revenue)}</td><td className="num">{money(row.transport)}</td><td className={`num${row.profit < 0 ? ' profit-crit' : ''}`}>{money(row.profit)}</td><td className="num">{percent(row.marginPct)}</td></tr>)}</tbody></table></div>{(filter === 'all' ? data.orders.length : filter === 'loss' ? data.orders.filter(row => row.profit < 0).length : data.orders.length) > limit && <button className="btn profit-more" onClick={() => setLimit(value => value + 50)}>Daha fazla göster</button>}</> : <EmptyState title="Bu görünümde sipariş yok" />}</section>
      {totals.skipped > 0 && <p className="profit-note">{totals.skipped} sipariş hesaba katılmadı: fiyatı ya da sefer kaydı eksik.</p>}
      <p className="profit-note">Geceleri yedeğe taşınan siparişler burada görünmez.</p>
    </>}
  </div>;
}
