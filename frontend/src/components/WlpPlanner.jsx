import React, { useState, useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import toast from 'react-hot-toast';
import { Building2, ShieldCheck, Layers } from 'lucide-react';
import { API_URL } from '../config';
import {
  PageHeader,
  EmptyState,
  Skeleton,
  cssVar,
  warehouseIcon,
  MAP_TILES,
  NETWORK_BOUNDS,
  stripEmoji
} from './ui';
import './planlama.css';

const createWlpWarehouseIcon = (isOpen, name) =>
  warehouseIcon(name, { tone: isOpen ? 'var(--ok)' : 'var(--text-3)' });

const customerDotIcon = L.divIcon({
  html: '<div class="plan-customer-dot"></div>',
  className: 'custom-icon',
  iconSize: [12, 12],
  iconAnchor: [6, 6],
  popupAnchor: [0, -7]
});

function toNum(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const fmtInt = (v) => {
  const n = toNum(v);
  return n === null ? '—' : Math.round(n).toLocaleString('tr-TR');
};

const fmtTL = (v) => {
  const n = toNum(v);
  return n === null ? '—' : `₺${Math.round(n).toLocaleString('tr-TR')}`;
};

const fmtKg = (v) => {
  const n = toNum(v);
  return n === null ? '—' : `${Math.round(n).toLocaleString('tr-TR')} kg`;
};

const fmtKm = (v) => {
  const n = toNum(v);
  return n === null ? '—' : `${Math.round(n).toLocaleString('tr-TR')} km`;
};

function useThemeKey() {
  const [theme, setTheme] = useState(
    () => document.documentElement.getAttribute('data-theme') || 'dark'
  );
  useEffect(() => {
    const el = document.documentElement;
    const observer = new MutationObserver(() => {
      setTheme(el.getAttribute('data-theme') || 'dark');
    });
    observer.observe(el, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

export default function WlpPlanner() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [resultPoolCount, setResultPoolCount] = useState(null);
  const [rawWarehouses, setRawWarehouses] = useState([]);
  const [onlyActive, setOnlyActive] = useState(true);
  const themeKey = useThemeKey();

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_URL}/api/warehouses`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) setRawWarehouses(data);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') console.error(err);
      });
    return () => controller.abort();
  }, []);

  const displayedWarehouses = useMemo(
    () => (onlyActive ? rawWarehouses.filter((w) => w.isOpen) : rawWarehouses),
    [onlyActive, rawWarehouses]
  );

  const activeCount = useMemo(
    () => rawWarehouses.filter((w) => w.isOpen).length,
    [rawWarehouses]
  );

  const runWlp = async (activeMode = onlyActive) => {
    setLoading(true);
    const poolSize = activeMode
      ? rawWarehouses.filter((w) => w.isOpen).length
      : rawWarehouses.length;
    try {
      const res = await fetch(`${API_URL}/api/optimization/wlp?onlyActive=${activeMode}`);
      const data = await res.json();
      if (!res.ok) {
        toast.error('Hesaplanamadı');
        return;
      }
      setResult(data);
      setResultPoolCount(poolSize);
      toast.success('Hesap tamamlandı');
    } catch {
      toast.error('Hesaplanamadı');
    } finally {
      setLoading(false);
    }
  };

  const handleModeChange = (mode) => {
    setOnlyActive(mode);
  };

  const openedIds = useMemo(
    () => new Set(result?.openedWarehouses?.map((w) => w.id) || []),
    [result]
  );

  const groupedAssignments = useMemo(() => {
    const list = Array.isArray(result?.assignments) ? result.assignments : [];
    const map = new Map();
    for (const a of list) {
      const key = a.warehouseName || '—';
      if (!map.has(key)) {
        map.set(key, { depot: key, rows: [], totalKg: 0, hasKg: false });
      }
      const group = map.get(key);
      group.rows.push(a);
      const kg = toNum(a.deliveredAmount);
      if (kg !== null) {
        group.totalKg += kg;
        group.hasKg = true;
      }
    }
    return Array.from(map.values());
  }, [result]);

  const lineColor = useMemo(() => cssVar('--accent') || '#3db07f', [themeKey]);
  const openedCount = toNum(result?.openedWarehouseCount);
  const poolTotal = toNum(resultPoolCount ?? displayedWarehouses.length);
  const isUpdating = Boolean(result && loading);

  return (
    <div>
      <PageHeader
        title="Depo yeri seçimi"
        description="Açılış ve işletme maliyetiyle müşteriye taşıma mesafesini dengeleyerek hangi depoların açık kalacağını hesaplar."
        actions={
          <>
            <div className="segmented plan-segmented" role="group" aria-label="Depo kapsamı">
              <button
                type="button"
                className={onlyActive ? 'is-active' : ''}
                onClick={() => handleModeChange(true)}
              >
                <ShieldCheck size={16} /> Faal depolar
              </button>
              <button
                type="button"
                className={!onlyActive ? 'is-active' : ''}
                onClick={() => handleModeChange(false)}
              >
                <Layers size={16} /> Aday yerler dahil
              </button>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => runWlp(onlyActive)}
              disabled={loading}
            >
              {loading ? 'Hesaplanıyor…' : 'Hesapla'}
            </button>
          </>
        }
      />

      <p className="panel-sub plan-mode-note">
        {onlyActive
          ? `Yalnızca açık olan ${activeCount} depo hesaba girer.`
          : 'Henüz kurulmamış aday yerler de hesaba girer.'}
      </p>

      {!result && loading && (
        <div className="panel plan-kpi-skeleton" aria-busy="true">
          <Skeleton rows={2} height={20} />
        </div>
      )}

      {result && (
        <div
          className={`kpi-strip plan-kpi-strip${isUpdating ? ' plan-is-updating' : ''}`}
          aria-busy={isUpdating || undefined}
        >
          <div className="kpi">
            <div className="kpi-label">Açık kalması önerilen</div>
            <div className="kpi-value">
              {openedCount !== null
                ? `${fmtInt(openedCount)} / ${fmtInt(poolTotal)}`
                : '—'}
            </div>
            <div className="kpi-note">depo</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Toplam maliyet</div>
            <div className="kpi-value">{fmtTL(result.totalCost)}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Sabit gider</div>
            <div className="kpi-value">{fmtTL(result.totalFixedCost)}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Taşıma gideri</div>
            <div className="kpi-value">{fmtTL(result.totalTransportCost)}</div>
          </div>
        </div>
      )}

      <div className="plan-map-layout">
        <div className="panel card-map plan-map-panel">
          <MapContainer bounds={NETWORK_BOUNDS} attributionControl={false}>
            <TileLayer url={MAP_TILES} />

            {displayedWarehouses.map((w) => {
              const lat = toNum(w.latitude);
              const lon = toNum(w.longitude);
              if (lat === null || lon === null) return null;

              const isSelected = result ? openedIds.has(w.id) : Boolean(w.isOpen);
              const fixedNum = toNum(w.fixedCost);
              const dailyFixed = fixedNum !== null ? fixedNum / 30 : null;
              const products = Array.isArray(w.products) ? w.products : null;
              let stockTotal = null;
              if (products) {
                if (products.length === 0) {
                  stockTotal = 0;
                } else {
                  let sum = 0;
                  let hasValid = false;
                  for (const p of products) {
                    const q = toNum(p?.quantity);
                    if (q !== null) {
                      sum += q;
                      hasValid = true;
                    }
                  }
                  if (hasValid) stockTotal = sum;
                }
              }

              return (
                <Marker
                  key={`wh-${w.id}`}
                  position={[lat, lon]}
                  icon={createWlpWarehouseIcon(isSelected, w.name)}
                >
                  <Popup>
                    <div className="plan-popup">
                      <div className="plan-popup-title">{w.name}</div>
                      <div>
                        <span className={`badge ${w.isOpen ? 'badge-ok' : 'badge-warn'}`}>
                          {w.isOpen ? 'Faal depo' : 'Aday yer'}
                        </span>
                      </div>
                      <dl className="plan-popup-dl">
                        <dt>Öneri</dt>
                        <dd>{isSelected ? 'Açık kalmalı' : 'Kapalı'}</dd>
                        <dt>Günlük sabit gider</dt>
                        <dd>{fmtTL(dailyFixed)}</dd>
                        <dt>Kapasite</dt>
                        <dd>{fmtKg(w.capacity)}</dd>
                        <dt>Ürün çeşidi</dt>
                        <dd>{products ? fmtInt(products.length) : '—'}</dd>
                        <dt>Toplam stok</dt>
                        <dd>{stockTotal !== null ? `${fmtInt(stockTotal)} adet` : '—'}</dd>
                      </dl>
                    </div>
                  </Popup>
                </Marker>
              );
            })}

            {result?.assignments?.map((a, idx) => {
              const cLat = toNum(a.customerLat);
              const cLon = toNum(a.customerLon);
              const wLat = toNum(a.warehouseLat);
              const wLon = toNum(a.warehouseLon);
              if (cLat === null || cLon === null) return null;

              return (
                <React.Fragment key={`assign-${idx}`}>
                  <Marker position={[cLat, cLon]} icon={customerDotIcon}>
                    <Popup>
                      <div className="plan-popup">
                        <div className="plan-popup-title">{a.customerName || '—'}</div>
                        <dl className="plan-popup-dl">
                          <dt>Depo</dt>
                          <dd>{a.warehouseName || '—'}</dd>
                          <dt>Yük</dt>
                          <dd>{fmtKg(a.deliveredAmount)}</dd>
                          <dt>Mesafe</dt>
                          <dd>{fmtKm(a.distanceKm)}</dd>
                        </dl>
                      </div>
                    </Popup>
                  </Marker>
                  {wLat !== null && wLon !== null && (
                    <Polyline
                      positions={[
                        [cLat, cLon],
                        [wLat, wLon]
                      ]}
                      pathOptions={{ color: lineColor, dashArray: '6, 8', weight: 2.5, opacity: 0.85 }}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </MapContainer>
        </div>

        <div className="plan-side">
          {!result && !loading && (
            <div className="panel">
              <EmptyState
                icon={Building2}
                title="Henüz hesaplanmadı"
              >
                Hangi depoların açık kalması gerektiğini ve müşteri eşleşmelerini görmek için Hesapla düğmesine basın.
              </EmptyState>
            </div>
          )}

          {!result && loading && (
            <div className="panel" aria-busy="true">
              <Skeleton rows={5} height={18} />
            </div>
          )}

          {result && (
            <div
              className={`plan-side${isUpdating ? ' plan-is-updating' : ''}`}
              aria-busy={isUpdating || undefined}
            >
              <div className="panel">
                <div className="panel-header">
                  <h2>Öneri</h2>
                </div>
                <p className="plan-rec-text">
                  {stripEmoji(result.aiRecommendation) || '—'}
                </p>
              </div>

              <div className="panel plan-list-panel">
                <div className="panel-header">
                  <h2>Hangi müşteri hangi depodan</h2>
                  <span className="panel-sub">
                    {fmtInt(result.assignments?.length)} eşleşme
                  </span>
                </div>

                {groupedAssignments.length === 0 ? (
                  <p className="panel-sub">Eşleşme bulunamadı.</p>
                ) : (
                  <div className="plan-depot-groups">
                    {groupedAssignments.map((group) => (
                      <div key={group.depot} className="plan-depot-group">
                        <div className="plan-depot-head">
                          <span className="plan-depot-name">{group.depot}</span>
                          <span className="plan-depot-meta">
                            {group.rows.length} müşteri · {group.hasKg ? fmtKg(group.totalKg) : '—'}
                          </span>
                        </div>
                        <ul className="plan-assign-list">
                          {group.rows.map((a, idx) => (
                            <li key={`${group.depot}-${idx}`} className="plan-assign-row">
                              <div className="plan-assign-main">
                                <span className="plan-assign-customer">{a.customerName || '—'}</span>
                              </div>
                              <div className="plan-assign-metrics">
                                <span className="plan-assign-km">{fmtKm(a.distanceKm)}</span>
                                <span className="plan-assign-kg">{fmtKg(a.deliveredAmount)}</span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
