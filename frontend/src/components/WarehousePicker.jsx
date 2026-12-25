import React, { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Box, Check, Navigation, Package, Pause, Play, RotateCcw, Zap } from 'lucide-react';
import { API_URL } from '../config';
import { EmptyState, PageHeader, Skeleton } from './ui';
import { distanceAtStep, getFloorPlan, getRoutePoints, pointAtDistance } from './toplamaGeometri';
import './toplama.css';

// Durum kodlarında Türkçe harf yok; ekranda düzgün yazılışı gösterilir
const ORDER_STATUS = { BEKLIYOR: 'Bekliyor', TOPLANIYOR: 'Toplanıyor', YUKLENDI: 'Yüklendi', DAGITIMDA: 'Dağıtımda', TESLIM_EDILDI: 'Teslim edildi', POD_TESLIM_EDILDI: 'İmzalı teslim edildi', IPTAL: 'İptal' };
const numberOrDash = value => value === null || value === undefined || (typeof value === 'string' && !value.trim()) || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('tr-TR');
const sentenceCase = value => {
  const text = String(value ?? '').trim().replace(/I/g, 'İ').toLocaleLowerCase('tr-TR');
  return text ? text.charAt(0).toLocaleUpperCase('tr-TR') + text.slice(1) : '—';
};
const zoneLabel = type => type === 'FAST_MOVING' ? 'Hızlı dönen' : type === 'COLD_STORAGE' ? 'Soğuk zincir' : 'Kuru';
const zoneTone = type => type === 'FAST_MOVING' ? 'fast' : type === 'COLD_STORAGE' ? 'cold' : 'dry';
const safeSteps = result => Array.isArray(result?.steps) ? result.steps : [];

export default function WarehousePicker() {
  const [warehouses, setWarehouses] = useState([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
  const [orders, setOrders] = useState([]);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [layout, setLayout] = useState(null);
  const [pickingResult, setPickingResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [isSimRunning, setIsSimRunning] = useState(false);
  const [simStepIndex, setSimStepIndex] = useState(0);
  const [simSpeed, setSimSpeed] = useState(1);
  const [selectedRackForModal, setSelectedRackForModal] = useState(null);
  const simTimerRef = useRef(null);
  const dialogRef = useRef(null);
  const rackTriggerRef = useRef(null);
  const listRef = useRef(null);
  const forkliftRef = useRef(null);
  const animationRef = useRef(null);
  const previousStepRef = useRef(0);

  useEffect(() => {
    fetch(`${API_URL}/api/warehouses`).then(res => res.json()).then(data => {
      const active = Array.isArray(data) ? data.filter(w => w.isOpen) : [];
      setWarehouses(active);
      if (active.length) setSelectedWarehouseId(String(active[0].id));
    }).catch(() => toast.error('Depolar yüklenemedi.'));
    fetch(`${API_URL}/api/customer-orders`).then(res => res.json()).then(data => {
      const list = Array.isArray(data) ? data : [];
      setOrders(list);
      if (list.length) setSelectedOrderId(String(list[0].id));
    }).catch(() => toast.error('Siparişler yüklenemedi.'));
  }, []);

  const resetSimulation = () => {
    setIsSimRunning(false);
    setSimStepIndex(0);
    previousStepRef.current = 0;
    if (simTimerRef.current) clearInterval(simTimerRef.current);
    if (animationRef.current) cancelAnimationFrame(animationRef.current);
  };

  useEffect(() => {
    if (!selectedWarehouseId) return;
    fetch(`${API_URL}/api/warehouses/${selectedWarehouseId}/layout`).then(res => res.json()).then(data => {
      setLayout(data);
      setPickingResult(null);
      resetSimulation();
    }).catch(() => toast.error('Depo planı yüklenemedi.'));
  }, [selectedWarehouseId]);

  const selectedOrder = orders.find(order => String(order.id) === String(selectedOrderId));
  const handleWarehouseChange = value => {
    setSelectedWarehouseId(value);
    setPickingResult(null);
    resetSimulation();
    const match = orders.find(order => String(order.warehouseId) === value);
    if (match) setSelectedOrderId(String(match.id));
  };
  const handleOrderChange = value => {
    setSelectedOrderId(value);
    setPickingResult(null);
    resetSimulation();
    const found = orders.find(order => String(order.id) === value);
    if (found?.warehouseId && String(found.warehouseId) !== selectedWarehouseId) setSelectedWarehouseId(String(found.warehouseId));
  };

  const runPickerTsp = async () => {
    if (!selectedOrderId) {
      toast.error('Önce bir sipariş seçin.');
      return;
    }
    setLoading(true);
    resetSimulation();
    try {
      const res = await fetch(`${API_URL}/api/optimization/picking-tsp/${selectedOrderId}`);
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Toplama rotası oluşturulamadı.');
        return;
      }
      setPickingResult(data.result);
      if (data.warehouseId && String(data.warehouseId) !== selectedWarehouseId) setSelectedWarehouseId(String(data.warehouseId));
      toast.success('Rota hazır');
    } catch {
      toast.error('Sunucuya ulaşılamadı.');
    } finally {
      setLoading(false);
    }
  };

  const steps = safeSteps(pickingResult);
  useEffect(() => {
    if (!isSimRunning || !steps.length) return undefined;
    simTimerRef.current = setInterval(() => {
      setSimStepIndex(current => {
        if (current < steps.length - 1) return current + 1;
        setIsSimRunning(false);
        toast.success('Toplama tamamlandı');
        return current;
      });
    }, Math.max(250, Math.floor(1100 / simSpeed)));
    return () => clearInterval(simTimerRef.current);
  }, [isSimRunning, simSpeed, pickingResult, steps.length]);

  useEffect(() => {
    const container = listRef.current;
    const current = container?.querySelector(`[data-step="${simStepIndex}"]`);
    if (current && container) {
      const itemTop = current.offsetTop;
      if (itemTop < container.scrollTop) container.scrollTop = itemTop;
      else if (itemTop + current.offsetHeight > container.scrollTop + container.clientHeight) container.scrollTop = itemTop + current.offsetHeight - container.clientHeight;
    }
  }, [simStepIndex]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (selectedRackForModal && dialog && !dialog.open) dialog.showModal();
    if (!selectedRackForModal && dialog?.open) dialog.close();
  }, [selectedRackForModal]);

  useEffect(() => {
    if (selectedRackForModal) rackTriggerRef.current?.focus();
  }, [selectedRackForModal]);

  const floor = useMemo(() => getFloorPlan(layout?.zones || []), [layout]);
  const routePoints = useMemo(() => getRoutePoints(steps, floor), [steps, floor]);
  const routePath = routePoints.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ');
  const pathLength = routePoints.reduce((sum, point, index) => index ? sum + Math.abs(point.x - routePoints[index - 1].x) + Math.abs(point.y - routePoints[index - 1].y) : 0, 0);
  const travelProgress = distanceAtStep(routePoints, simStepIndex);

  useEffect(() => {
    const node = forkliftRef.current;
    if (!node || !routePoints.length) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = previousStepRef.current;
    const to = simStepIndex;
    previousStepRef.current = to;
    if (animationRef.current) cancelAnimationFrame(animationRef.current);
    const startDistance = distanceAtStep(routePoints, from);
    const endDistance = distanceAtStep(routePoints, to);
    const move = distance => {
      const point = pointAtDistance(routePoints, distance);
      node.setAttribute('transform', `translate(${point.x} ${point.y})`);
    };
    if (reduced || to <= from) {
      move(endDistance);
      return;
    }
    const started = performance.now();
    const frame = now => {
      const progress = Math.min(1, (now - started) / 350);
      move(startDistance + (endDistance - startDistance) * progress);
      if (progress < 1) animationRef.current = requestAnimationFrame(frame);
    };
    animationRef.current = requestAnimationFrame(frame);
    return () => animationRef.current && cancelAnimationFrame(animationRef.current);
  }, [simStepIndex, routePoints]);

  const openRack = (rack, zone, trigger) => {
    rackTriggerRef.current = trigger;
    setSelectedRackForModal({ rack, zone });
  };
  const activeZones = [...new Map((layout?.zones || []).filter(zone => zone.racks?.length).map(zone => [zone.type || 'OTHER', zone])).values()];
  const orderedSteps = steps;
  const savings = typeof pickingResult?.savingPercentage === 'string'
    ? pickingResult.savingPercentage.replace('.', ',')
    : pickingResult?.savingPercentage == null ? '—' : `${numberOrDash(pickingResult.savingPercentage)}%`;
  const visited = new Map();
  steps.forEach((step, index) => {
    if (step.rackCode && !visited.has(step.rackCode)) visited.set(step.rackCode, index);
  });

  return (
    <main className="toplama-page">
      <PageHeader title="Depo içi toplama" description="Depo planında rafları ve sipariş toplama rotasını görüntüleyin." actions={(
        <div className="toplama-controls">
          <label className="field">Depo<select value={selectedWarehouseId} onChange={event => handleWarehouseChange(event.target.value)}><option value="">Depo seçin</option>{warehouses.map((warehouse, index) => <option key={`${warehouse.id}-${index}`} value={warehouse.id}>{warehouse.name}</option>)}</select></label>
          <label className="field">Sipariş<select value={selectedOrderId} onChange={event => handleOrderChange(event.target.value)}><option value="">Sipariş seçin</option>{orders.map((order, index) => <option key={`${order.id}-${index}`} value={order.id}>Sipariş #{order.id} · {order.customer?.name || 'Müşteri'}</option>)}</select></label>
          <button className="btn btn-primary" onClick={runPickerTsp} disabled={loading || !selectedOrderId}><Zap size={16} />{loading ? 'Hesaplanıyor…' : 'Rotayı çiz'}</button>
        </div>
      )} />

      {!orders.length ? <section className="panel"><EmptyState icon={Package} title="Toplanacak sipariş yok">Depoda henüz toplanacak sipariş bulunmuyor.</EmptyState></section> : null}

      {selectedOrder && <section className="panel toplama-order">
        <div><span className="panel-sub">Müşteri</span><strong>{selectedOrder.customer?.name || '—'}</strong></div>
        <div><span className="panel-sub">Adres</span><strong>{selectedOrder.customer?.address || '—'}</strong></div>
        <div><span className="panel-sub">Ağırlık</span><strong>{numberOrDash(selectedOrder.totalWeight)} kg</strong></div>
        <div><span className="panel-sub">Depo</span><strong>{selectedOrder.warehouseName || layout?.name || '—'}</strong></div>
        <div><span className="panel-sub">Durum</span><strong>{ORDER_STATUS[selectedOrder.status] || sentenceCase(String(selectedOrder.status || 'Bekliyor').replaceAll('_', ' '))}</strong></div>
      </section>}

      {pickingResult && <section className="kpi-strip toplama-kpis">
        <div className="kpi"><div className="kpi-label">Yürüme yolu</div><div className="kpi-value">{numberOrDash(pickingResult.optimizedDistanceMeters)} m</div></div>
        <div className="kpi"><div className="kpi-label">Sırasız gidilseydi</div><div className="kpi-value">{numberOrDash(pickingResult.initialDistanceMeters)} m</div></div>
        <div className="kpi"><div className="kpi-label">Tasarruf</div><div className="kpi-value">{savings}</div></div>
        <div className="kpi"><div className="kpi-label">Toplanacak</div><div className="kpi-value">{numberOrDash(pickingResult.totalItems)} kalem</div></div>
      </section>}

      <div className="toplama-layout">
        <section className="panel toplama-plan-panel">
          <header className="panel-header toplama-plan-header">
            <div><h2>{layout?.name || 'Depo planı'}</h2><p className="panel-sub">{floor.racks.length} raf · üstten görünüm</p></div>
            {pickingResult && <div className="toplama-playback">
              <button className="btn btn-sm" onClick={() => setIsSimRunning(running => !running)} aria-label={isSimRunning ? 'Duraklat' : 'Oynat'}>{isSimRunning ? <Pause size={15} /> : <Play size={15} />}</button>
              <button className="btn btn-sm" onClick={resetSimulation}><RotateCcw size={14} /> Başa al</button>
              <div className="segmented">{[1, 2, 4].map(speed => <button key={speed} className={simSpeed === speed ? 'is-active' : ''} onClick={() => setSimSpeed(speed)}>{speed}x</button>)}</div>
              <span className="toplama-step-count">{Math.min(simStepIndex + 1, steps.length)} / {steps.length} adım</span>
            </div>}
          </header>
          {!layout ? <Skeleton rows={5} height={32} /> : <div className="toplama-svg-scroll">
            <svg className="toplama-floor" viewBox={`0 0 ${floor.width} ${floor.height}`} role="img" aria-label="Depo raf planı">
              <defs><pattern id="toplama-grid" width={floor.scale} height={floor.scale} patternUnits="userSpaceOnUse"><path d={`M ${floor.scale} 0 L 0 0 0 ${floor.scale}`} fill="none" stroke="var(--line)" strokeWidth="1" /></pattern></defs>
              <rect className="toplama-wall" x="1" y="1" width={floor.width - 2} height={floor.height - 2} rx="5" />
              <rect x="2" y="2" width={floor.width - 4} height={floor.height - 4} fill="url(#toplama-grid)" />
              {floor.columns.map((column, index) => <text key={column} className="toplama-aisle-label" x={floor.toX(column)} y={floor.padding - 8} textAnchor="middle">Koridor {index + 1}</text>)}
              {floor.racks.map(({ rack, zone, key, x, y, width, height }) => {
                const stepIndex = visited.get(rack.code);
                const done = stepIndex !== undefined && stepIndex < simStepIndex;
                return <g key={key} className={`toplama-rack toplama-rack-${zoneTone(zone.type)}`} role="button" tabIndex="0" aria-label={`Raf ${rack.code}, ${zoneLabel(zone.type)}, ${(rack.products || []).length} ürün`} onClick={event => openRack(rack, zone, event.currentTarget)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openRack(rack, zone, event.currentTarget); } }}>
                  <rect className="toplama-rack-body" x={x} y={y} width={width} height={height} rx="3" />
                  <path className="toplama-shelf-line" d={`M ${x + 5} ${y + height / 3} H ${x + width - 5} M ${x + 5} ${y + height * 2 / 3} H ${x + width - 5}`} />
                  <text className="toplama-rack-code" x={x + width / 2} y={y + height / 2 + 4} textAnchor="middle">{rack.code}</text>
                  {stepIndex !== undefined && <g className="toplama-rack-badge" transform={`translate(${x + width - 5} ${y + 5})`}><circle r="10" /><text textAnchor="middle" y="4">{done ? '✓' : stepIndex + 1}</text></g>}
                </g>;
              })}
              <g className="toplama-desk" transform={`translate(${floor.desk.x} ${floor.desk.y})`}><rect x="-39" y="-13" width="78" height="26" rx="4" /><text textAnchor="middle" y="4">Paketleme</text></g>
              {routePoints.length > 1 && <>
                <path d={routePath} className="toplama-route-rest" />
                <path d={routePath} className="toplama-route-done" strokeDasharray={`${travelProgress} ${pathLength}`} />
                <g ref={forkliftRef} className="toplama-forklift" transform={`translate(${routePoints[0].x} ${routePoints[0].y})`} aria-label="Toplayıcı konumu"><circle r="12" /><path d="M-5 -5h7v7h-7z M2 -3h4v5H2 M6 -5v12 M-7 7h14" /></g>
              </>}
            </svg>
          </div>}
          <div className="toplama-legend">{activeZones.map(zone => <span key={zone.type || 'OTHER'} className={`toplama-legend-item toplama-rack-${zoneTone(zone.type)}`}><i />{zoneLabel(zone.type)}</span>)}</div>
        </section>

        <section className="panel toplama-list-panel">
          <header className="panel-header"><div><h2><Navigation size={17} /> Toplama listesi</h2>{pickingResult && <p className="panel-sub">{simStepIndex} / {Math.max(steps.length - 1, 0)} tamamlandı</p>}</div></header>
          {!pickingResult ? <EmptyState icon={Navigation} title="Henüz rota yok">Bir sipariş seçip Rotayı çiz'e basın.</EmptyState> : <div className="toplama-step-list" ref={listRef}>
            {orderedSteps.map((step, index) => <div className={`toplama-step ${index === simStepIndex ? 'is-current' : ''} ${index < simStepIndex ? 'is-done' : ''}`} key={index} data-step={index}>
              <span className="toplama-step-dot">{index < simStepIndex ? <Check size={13} /> : index + 1}</span>
              <div><strong>{step.item?.name || (index === 0 ? 'Başlangıç' : 'Paketlemeye dönüş')}</strong><span>{step.item && step.rackCode ? `Raf ${step.rackCode}` : 'Paketleme masası'}{step.item?.qty != null ? ` · ${numberOrDash(step.item.qty)} adet` : ''}</span></div>
            </div>)}
          </div>}
        </section>
      </div>

      <dialog className="toplama-dialog" ref={dialogRef} onCancel={event => { event.preventDefault(); setSelectedRackForModal(null); }} onClick={event => { if (event.target === dialogRef.current) setSelectedRackForModal(null); }}>
        {selectedRackForModal && <>
          <header className="panel-header"><div><h2><Box size={18} /> Raf {selectedRackForModal.rack.code}</h2><p className="panel-sub">{zoneLabel(selectedRackForModal.zone.type)}</p></div><button className="btn btn-sm" aria-label="Kapat" onClick={() => setSelectedRackForModal(null)}>×</button></header>
          <div className="toplama-table-wrap"><table className="data-table"><thead><tr><th>Ürün</th><th>SKU</th><th>Stok</th><th>ABC</th></tr></thead><tbody>{(selectedRackForModal.rack.products || []).map((product, index) => <tr key={`${product.id ?? product.sku ?? product.name ?? 'product'}-${index}`}><td>{product.name || '—'}</td><td>{product.sku || '—'}</td><td>{numberOrDash(product.quantity)}</td><td>{product.abcClass || '—'}</td></tr>)}</tbody></table></div>
        </>}
      </dialog>
    </main>
  );
}
