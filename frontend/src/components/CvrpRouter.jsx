import React, { useState, useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import toast from 'react-hot-toast';
import {
  Navigation2,
  Building2,
  Store,
  Scale,
  Leaf,
  Box,
  X,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import { API_URL } from '../config';
import {
  PageHeader,
  EmptyState,
  Skeleton,
  Plate,
  warehouseIcon,
  MAP_TILES,
  stripEmoji
} from './ui';
import './planlama.css';

const createDepotMarkerIcon = (name) => warehouseIcon(name);

const customerDotIcon = L.divIcon({
  html: '<div class="plan-customer-dot"></div>',
  className: 'custom-icon',
  iconSize: [12, 12],
  iconAnchor: [6, 6],
  popupAnchor: [0, -7]
});

const ROUTE_COLORS = [
  '#2d74da',
  '#1f9d63',
  '#d4821c',
  '#826ae0',
  '#cc4b82',
  '#1796aa',
  '#68798a'
];

function toNum(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const fmtInt = (v) => {
  const n = toNum(v);
  return n === null ? '—' : Math.round(n).toLocaleString('tr-TR');
};

const fmtKg = (v) => {
  const n = toNum(v);
  return n === null ? '—' : `${Math.round(n).toLocaleString('tr-TR')} kg`;
};

const fmtKm = (v) => {
  const n = toNum(v);
  return n === null ? '—' : `${Math.round(n).toLocaleString('tr-TR')} km`;
};

const fmtLiters = (v) => {
  const n = toNum(v);
  return n === null ? '—' : `${Math.round(n).toLocaleString('tr-TR')} L`;
};

function fmtMinutesOfDay(value) {
  const n = toNum(value);
  if (n === null) return null;
  const total = Math.max(0, Math.round(n));
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatStopWindow(stop) {
  const start = fmtMinutesOfDay(stop?.windowStart);
  const end = fmtMinutesOfDay(stop?.windowEnd);
  if (start && end) return `${start}–${end}`;
  if (typeof stop?.timeWindow === 'string' && stop.timeWindow.includes('-')) {
    const parts = stop.timeWindow.split('-').map((p) => p.trim()).filter(Boolean);
    if (parts.length === 2) return `${parts[0]}–${parts[1]}`;
  }
  return null;
}

function fmtLateDuration(value) {
  const n = toNum(value);
  if (n === null) return null;
  const mins = Math.round(n);
  if (mins <= 0) return null;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hours > 0 && rem > 0) return `${hours} sa ${rem} dk geç`;
  if (hours > 0) return `${hours} sa geç`;
  return `${mins} dk geç`;
}

function parseUtilizationPct(raw, totalLoad, capacity) {
  const load = toNum(totalLoad);
  const cap = toNum(capacity);
  if (load !== null && cap !== null && cap > 0) {
    return Math.min(100, Math.max(0, Math.round((load / cap) * 100)));
  }
  if (raw !== null && raw !== undefined && raw !== '') {
    const cleaned = Number(String(raw).replace('%', '').replace(',', '.').trim());
    if (Number.isFinite(cleaned)) return Math.min(100, Math.max(0, Math.round(cleaned)));
  }
  return null;
}

export default function CvrpRouter() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [warehouses, setWarehouses] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [selectedDepotId, setSelectedDepotId] = useState(null);

  // 3B yükleme planı penceresi durumu
  const [selectedVehicleFor3D, setSelectedVehicleFor3D] = useState(null);
  const [binPackingResult, setBinPackingResult] = useState(null);
  const [packingLoading, setPackingLoading] = useState(false);
  const [packingError, setPackingError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();

    fetch(`${API_URL}/api/warehouses`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!Array.isArray(data)) return;
        const active = data.filter((w) => w.isOpen);
        setWarehouses(active);
        if (active.length > 0) {
          setSelectedDepotId(active[0].id);
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') console.error('Depolar yüklenemedi:', err);
      });

    fetch(`${API_URL}/api/customers`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) setCustomers(data);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') console.error('Müşteriler yüklenemedi:', err);
      });

    return () => controller.abort();
  }, []);

  const close3DModal = () => {
    setSelectedVehicleFor3D(null);
    setBinPackingResult(null);
    setPackingError(null);
  };

  useEffect(() => {
    if (!selectedVehicleFor3D) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') close3DModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedVehicleFor3D]);

  const runCvrp = async () => {
    setLoading(true);
    try {
      const url = selectedDepotId
        ? `${API_URL}/api/optimization/vrp?depotId=${selectedDepotId}`
        : `${API_URL}/api/optimization/vrp`;

      const res = await fetch(url);
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Rotalar hesaplanamadı');
        return;
      }
      setResult(data);
      toast.success('Rotalar hesaplandı');
    } catch {
      toast.error('Sunucuya bağlanılamadı');
    } finally {
      setLoading(false);
    }
  };

  // 3B kasa yükleme hesaplayıcı
  const handleOpen3DBinPacking = async (vehicleRoute) => {
    setSelectedVehicleFor3D(vehicleRoute);
    setBinPackingResult(null);
    setPackingError(null);
    setPackingLoading(true);

    const items = [];
    const stops = Array.isArray(vehicleRoute.stops) ? vehicleRoute.stops : [];
    const customerStops = stops.filter((_, idx) => idx > 0 && idx < stops.length - 1);

    customerStops.forEach((stop, stopIdx) => {
      const demand = stop.demand || 50;
      const boxCount = Math.max(2, Math.round(demand / 20));
      for (let i = 0; i < boxCount; i++) {
        items.push({
          name: `${stop.name} sevkiyat kolisi #${i + 1}`,
          sku: `SKU-${stop.id}-${i + 1}`,
          lengthCm: 55.0,
          widthCm: 45.0,
          heightCm: 35.0,
          weightKg: Math.round(demand / boxCount),
          quantity: 1,
          isFragile: i % 3 === 0,
          destinationStop: stopIdx + 1
        });
      }
    });

    try {
      const res = await fetch(`${API_URL}/api/optimization/bin-packing-3d`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          truck: {
            name: `${vehicleRoute.plate} Taşıma Kasası`,
            lengthCm: 650.0,
            widthCm: 245.0,
            heightCm: 240.0,
            maxWeightKg: vehicleRoute.capacity || 5000.0
          },
          items
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setPackingError(data.error || '3B yükleme planı hesaplanamadı.');
        toast.error(data.error || '3B yükleme planı hesaplanamadı');
        return;
      }
      setBinPackingResult(data);
    } catch {
      setPackingError('3B yükleme servisine erişilemedi.');
      toast.error('3B yükleme servisine erişilemedi');
    } finally {
      setPackingLoading(false);
    }
  };

  const currentDepot =
    result?.depot || warehouses.find((w) => w.id === selectedDepotId) || warehouses[0];

  const totalDemand = useMemo(() => {
    if (customers.length === 0) return null;
    let sum = 0;
    let hasAny = false;
    for (const c of customers) {
      const d = toNum(c?.demand);
      if (d !== null) {
        sum += d;
        hasAny = true;
      }
    }
    return hasAny ? sum : null;
  }, [customers]);

  const depotLat = toNum(currentDepot?.latitude);
  const depotLon = toNum(currentDepot?.longitude);
  const treesNeeded = toNum(result?.treesOffsetNeeded);
  const isUpdating = Boolean(result && loading);

  const lateStopCount = useMemo(() => {
    if (!Array.isArray(result?.routes)) return 0;
    let count = 0;
    for (const route of result.routes) {
      const stops = Array.isArray(route?.stops) ? route.stops : [];
      stops.forEach((st, idx) => {
        const isDepot = idx === 0 || idx === stops.length - 1;
        if (isDepot) return;
        const lateMin = toNum(st?.lateMinutes);
        if (st?.onTime === false || (lateMin !== null && lateMin > 0)) {
          count += 1;
        }
      });
    }
    return count;
  }, [result]);

  return (
    <div>
      <PageHeader
        title="Rota ve yükleme"
        description="Seçilen depodan mağazalara zaman pencereli dağıtım rotası ve her araç için 3B yükleme planı."
        actions={
          <>
            <select
              className="plan-depot-select"
              value={selectedDepotId || ''}
              onChange={(e) => setSelectedDepotId(Number(e.target.value))}
              aria-label="Çıkış deposu"
              title="Çıkış deposu"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-primary"
              onClick={runCvrp}
              disabled={loading}
            >
              <Navigation2 size={16} /> {loading ? 'Hesaplanıyor…' : 'Rotaları hesapla'}
            </button>
          </>
        }
      />

      <div className="panel plan-summary-bar">
        <div className="plan-summary-group">
          <span className="plan-summary-item">
            <Building2 size={16} />
            Çıkış deposu: <strong>{currentDepot?.name || 'Yükleniyor…'}</strong>
          </span>
          {depotLat !== null && depotLon !== null && (
            <span className="panel-sub">
              {depotLat.toFixed(4)}, {depotLon.toFixed(4)}
            </span>
          )}
        </div>
        <div className="plan-summary-group">
          <span className="plan-summary-item">
            <Store size={16} />
            Teslimat noktası: <strong>{fmtInt(customers.length)}</strong>
          </span>
          <span className="plan-summary-item">
            <Scale size={16} />
            Toplam yük: <strong>{totalDemand !== null ? fmtKg(totalDemand) : '—'}</strong>
          </span>
        </div>
      </div>

      {!result && loading && (
        <div className="panel plan-kpi-skeleton" aria-busy="true">
          <Skeleton rows={2} height={20} />
        </div>
      )}

      {result && (
        <div
          className={isUpdating ? 'plan-is-updating' : undefined}
          aria-busy={isUpdating || undefined}
        >
          <div className="kpi-strip plan-kpi-strip">
            <div className="kpi">
              <div className="kpi-label">Toplam yol</div>
              <div className="kpi-value">{fmtKm(result.totalDistanceKm)}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Araç</div>
              <div className="kpi-value">{fmtInt(result.activeVehicleCount)}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Yakıt</div>
              <div className="kpi-value">{fmtLiters(result.totalFuelLiters)}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Geç varış</div>
              <div className={`kpi-value${lateStopCount > 0 ? ' is-crit' : ''}`}>
                {fmtInt(lateStopCount)}
              </div>
            </div>
          </div>

          <p className="panel-sub plan-co2-line">
            <Leaf size={16} className="plan-co2-icon" />
            <span>
              Toplam salım: {fmtKg(result.totalCo2Kg)} CO₂ · Dengelemek için{' '}
              {treesNeeded !== null ? `${fmtInt(treesNeeded)} ağaç / yıl` : '—'}
            </span>
          </p>
        </div>
      )}

      <div className="plan-map-layout">
        <div className="panel card-map plan-map-panel">
          <MapContainer center={[39.2, 33.0]} zoom={6} attributionControl={false}>
            <TileLayer url={MAP_TILES} />

            {currentDepot && depotLat !== null && depotLon !== null && (
              <Marker
                position={[depotLat, depotLon]}
                icon={createDepotMarkerIcon(currentDepot.name)}
              >
                <Popup>
                  <div className="plan-popup">
                    <div className="plan-popup-title">{currentDepot.name}</div>
                    <dl className="plan-popup-dl">
                      <dt>Rol</dt>
                      <dd>Çıkış deposu</dd>
                      <dt>Kapasite</dt>
                      <dd>{fmtKg(currentDepot.capacity)}</dd>
                      <dt>Konum</dt>
                      <dd>
                        {depotLat.toFixed(4)}, {depotLon.toFixed(4)}
                      </dd>
                    </dl>
                  </div>
                </Popup>
              </Marker>
            )}

            {!result &&
              customers.map((c) => {
                const cLat = toNum(c.latitude);
                const cLon = toNum(c.longitude);
                if (cLat === null || cLon === null) return null;
                return (
                  <Marker key={`cust-${c.id}`} position={[cLat, cLon]} icon={customerDotIcon}>
                    <Popup>
                      <div className="plan-popup">
                        <div className="plan-popup-title">{c.name || '—'}</div>
                        <dl className="plan-popup-dl">
                          <dt>Adres</dt>
                          <dd>{c.address || 'Şube'}</dd>
                          <dt>Talep</dt>
                          <dd>{fmtKg(c.demand)}</dd>
                        </dl>
                      </div>
                    </Popup>
                  </Marker>
                );
              })}

            {result?.routes?.map((r, vIdx) => {
              const routeColor = ROUTE_COLORS[vIdx % ROUTE_COLORS.length];
              const stops = Array.isArray(r.stops) ? r.stops : [];
              const positions = stops
                .map((s) => [toNum(s.latitude), toNum(s.longitude)])
                .filter(([la, lo]) => la !== null && lo !== null);
              const polylineCoords =
                Array.isArray(r.geometry) && r.geometry.length > 0 ? r.geometry : positions;

              return (
                <React.Fragment key={`vrp-route-${vIdx}`}>
                  {polylineCoords.length > 1 && (
                    <Polyline
                      positions={polylineCoords}
                      pathOptions={{ color: routeColor, weight: 4, opacity: 0.88 }}
                    />
                  )}
                  {stops.map((stop, sIdx) => {
                    const sLat = toNum(stop.latitude);
                    const sLon = toNum(stop.longitude);
                    if (sLat === null || sLon === null) return null;
                    const isDepot = sIdx === 0 || sIdx === stops.length - 1;
                    const stopDemand = toNum(stop.demand);
                    return (
                      <Marker
                        key={`stop-${vIdx}-${sIdx}`}
                        position={[sLat, sLon]}
                        icon={isDepot ? createDepotMarkerIcon(stop.name) : customerDotIcon}
                      >
                        <Popup>
                          <div className="plan-popup">
                            <div className="plan-popup-title">
                              <span
                                className="plan-route-chip"
                                style={{ backgroundColor: routeColor }}
                                aria-hidden="true"
                              />
                              <span>{stop.name || '—'}</span>
                            </div>
                            <dl className="plan-popup-dl">
                              <dt>Araç</dt>
                              <dd>{r.plate || `Araç ${vIdx + 1}`}</dd>
                              <dt>Durak</dt>
                              <dd>
                                {sIdx === 0
                                  ? 'Çıkış deposu'
                                  : sIdx === stops.length - 1
                                    ? 'Dönüş deposu'
                                    : `${sIdx}. teslimat`}
                              </dd>
                              <dt>Varış</dt>
                              <dd>{stop.estimatedArrival || '—'}</dd>
                              <dt>Zaman aralığı</dt>
                              <dd>{stop.timeWindow || '—'}</dd>
                              {stopDemand !== null && stopDemand > 0 && (
                                <>
                                  <dt>Teslim yükü</dt>
                                  <dd>{fmtKg(stopDemand)}</dd>
                                </>
                              )}
                            </dl>
                          </div>
                        </Popup>
                      </Marker>
                    );
                  })}
                </React.Fragment>
              );
            })}
          </MapContainer>
        </div>

        <div className="plan-side-scroll">
          {!result && !loading && (
            <div className="panel">
              <EmptyState
                icon={Navigation2}
                title="Rota oluşturulmadı"
              >
                Seçilen depodan mağazalara araç kapasitesi ve kabul saatlerine göre dağıtım rotası çıkarmak için Rotaları hesapla düğmesine basın.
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
              <div className="plan-stop-legend" aria-label="Varış durumu açıklaması">
                <span className="plan-stop-legend-item">
                  <CheckCircle2 size={15} className="plan-stop-ok" aria-hidden="true" />
                  Kabul saati içinde varış
                </span>
                <span className="plan-stop-legend-item">
                  <AlertCircle size={15} className="plan-stop-late" aria-hidden="true" />
                  Kabul saatinden sonra varış
                </span>
              </div>

              {(result.routes || []).map((r, i) => {
                const cardColor = ROUTE_COLORS[i % ROUTE_COLORS.length];
                const loadPct = parseUtilizationPct(r.capacityUtilization, r.totalLoad, r.capacity);
                const stops = Array.isArray(r.stops) ? r.stops : [];

                return (
                  <div key={`route-card-${i}`} className="panel plan-route-card">
                    <div className="plan-route-head">
                      <div className="plan-route-id">
                        <span
                          className="plan-route-chip"
                          style={{ backgroundColor: cardColor }}
                          aria-hidden="true"
                        />
                        {r.plate ? (
                          <Plate value={r.plate} />
                        ) : (
                          <span className="plan-route-fallback">Araç {i + 1}</span>
                        )}
                      </div>
                      <span className="plan-route-dist">{fmtKm(r.routeDistanceKm)}</span>
                    </div>

                    <div className="plan-load-block">
                      <div className="plan-load-meta">
                        <span>
                          Yük: <strong>{fmtKg(r.totalLoad)}</strong> / {fmtKg(r.capacity)}
                        </span>
                        <span>
                          {loadPct !== null
                            ? `%${loadPct}`
                            : r.capacityUtilization || '—'}
                        </span>
                      </div>
                      <div className="plan-load-bar" aria-hidden="true">
                        <div
                          className="plan-load-fill"
                          style={{
                            width: `${loadPct ?? 0}%`,
                            backgroundColor: cardColor
                          }}
                        />
                      </div>
                    </div>

                    <div className="plan-route-meta">
                      <span>
                        Sefer:{' '}
                        <strong>
                          {r.departureTime || '—'} – {r.returnTime || '—'}
                        </strong>
                      </span>
                      <span>{fmtKg(r.co2EmissionKg)} CO₂</span>
                    </div>

                    <button
                      type="button"
                      className="btn btn-sm plan-pack-btn"
                      onClick={() => handleOpen3DBinPacking(r)}
                    >
                      <Box size={16} /> 3B yükleme planı
                    </button>

                    <ol className="plan-stops">
                      {stops.map((st, idx) => {
                        const isDepot = idx === 0 || idx === stops.length - 1;
                        const stopDemand = toNum(st.demand);
                        const lateMin = toNum(st.lateMinutes);
                        const isLate =
                          !isDepot && (st.onTime === false || (lateMin !== null && lateMin > 0));
                        const windowText = !isDepot ? formatStopWindow(st) : null;
                        const lateText = isLate ? fmtLateDuration(lateMin) : null;
                        const lateTitle = lateText
                          ? `Kabul saatinden sonra varış (${lateText})`
                          : 'Kabul saatinden sonra varış';

                        return (
                          <li
                            key={`st-${idx}`}
                            className="plan-stop"
                            style={{ '--stop-color': cardColor }}
                          >
                            <span className="plan-stop-dot" aria-hidden="true">
                              {idx}
                            </span>
                            <div className="plan-stop-main">
                              <span className={`plan-stop-name${isDepot ? ' is-depot' : ''}`}>
                                {st.name || '—'}
                                {stopDemand !== null && stopDemand > 0 && (
                                  <span className="plan-stop-demand"> ({fmtKg(stopDemand)})</span>
                                )}
                              </span>
                              {!isDepot &&
                                (isLate ? (
                                  <span className="plan-stop-window is-late">
                                    {windowText && lateText
                                      ? `Kabul saati ${windowText}, ${lateText}`
                                      : windowText
                                        ? `Kabul saati ${windowText}, geç`
                                        : lateText || 'Kabul saatinden sonra varış'}
                                  </span>
                                ) : windowText ? (
                                  <span className="plan-stop-window">
                                    Kabul saati {windowText}
                                  </span>
                                ) : null)}
                            </div>
                            <span className="plan-stop-time">
                              <span>{st.estimatedArrival || '—'}</span>
                              {st.onTime === true && (
                                <span
                                  className="plan-stop-icon"
                                  title="Kabul saati içinde varış"
                                >
                                  <CheckCircle2
                                    size={16}
                                    className="plan-stop-ok"
                                    aria-label="Zaman aralığında"
                                    title="Kabul saati içinde varış"
                                  />
                                </span>
                              )}
                              {st.onTime === false && (
                                <span className="plan-stop-icon" title={lateTitle}>
                                  <AlertCircle
                                    size={16}
                                    className="plan-stop-late"
                                    aria-label="Zaman aralığı dışında"
                                    title={lateTitle}
                                  />
                                </span>
                              )}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {selectedVehicleFor3D && (
        <div
          className="plan-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) close3DModal();
          }}
        >
          <div
            className="panel plan-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="plan-modal-title"
          >
            <div className="plan-modal-head">
              <div className="plan-modal-title">
                <Box size={16} />
                <h2 id="plan-modal-title">3B yükleme planı</h2>
                {selectedVehicleFor3D.plate && <Plate value={selectedVehicleFor3D.plate} />}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm plan-icon-btn"
                onClick={close3DModal}
                aria-label="Kapat"
              >
                <X size={16} />
              </button>
            </div>

            <p className="plan-modal-note">
              İlk teslim edilecek mağazaların kolileri kapıya en yakın yerleştirilir; böylece sürücü koli aramak için kasayı boşaltmak zorunda kalmaz.
            </p>

            {packingLoading && (
              <div aria-busy="true">
                <Skeleton rows={5} height={20} />
              </div>
            )}

            {!packingLoading && packingError && (
              <p className="plan-error-note" role="alert">
                {packingError}
              </p>
            )}

            {!packingLoading && binPackingResult && (
              <>
                <div className="kpi-strip plan-kpi-strip is-flush">
                  <div className="kpi">
                    <div className="kpi-label">Yerleşen koli</div>
                    <div className="kpi-value">
                      {fmtInt(binPackingResult.totalBoxesPlaced)} /{' '}
                      {fmtInt(binPackingResult.totalBoxesPlanned)}
                    </div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Hacim doluluğu</div>
                    <div className="kpi-value">
                      {binPackingResult.volumeUtilizationPct ?? '—'}
                    </div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Ağırlık doluluğu</div>
                    <div className="kpi-value">
                      {binPackingResult.weightUtilizationPct ?? '—'}
                    </div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Aks dengesi</div>
                    <div className="kpi-value">
                      {binPackingResult.axleBalance?.frontAxlePct ?? '—'} /{' '}
                      {binPackingResult.axleBalance?.rearAxlePct ?? '—'}
                    </div>
                    <div className="kpi-note">
                      Ön {fmtKg(binPackingResult.axleBalance?.frontAxleKg)} · Arka{' '}
                      {fmtKg(binPackingResult.axleBalance?.rearAxleKg)}
                    </div>
                    {binPackingResult.axleBalance?.status && (
                      <div className="plan-axle-status">
                        <span
                          className={`badge ${
                            binPackingResult.axleBalance.status.startsWith('Dengeli')
                              ? 'badge-ok'
                              : 'badge-crit'
                          }`}
                        >
                          {binPackingResult.axleBalance.status}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {binPackingResult.aiRecommendation && (
                  <p className="panel-sub">{stripEmoji(binPackingResult.aiRecommendation)}</p>
                )}

                {toNum(binPackingResult.totalBoxesUnplaced) > 0 && (
                  <p className="plan-warn-note">
                    {fmtInt(binPackingResult.totalBoxesUnplaced)} koli yerleştirilemedi:{' '}
                    {[...new Set(binPackingResult.unplacedItems?.map((u) => u.reason))]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}

                <div className="plan-wireframe">
                  <svg
                    className="plan-wireframe-svg"
                    viewBox="0 0 800 280"
                    role="img"
                    aria-label="Kasa içi 3B koli yerleşim çizimi"
                  >
                    <path
                      d="M 120 220 L 680 220 L 750 160 L 190 160 Z"
                      fill="var(--surface-3)"
                      stroke="var(--line-strong)"
                      strokeWidth="1"
                    />
                    <line
                      x1="680"
                      y1="220"
                      x2="680"
                      y2="80"
                      stroke="var(--line-strong)"
                      strokeWidth="2"
                      strokeDasharray="4,4"
                    />
                    <line
                      x1="750"
                      y1="160"
                      x2="750"
                      y2="30"
                      stroke="var(--line-strong)"
                      strokeWidth="2"
                      strokeDasharray="4,4"
                    />
                    <path
                      d="M 120 220 L 120 80 L 190 30 L 190 160 Z"
                      fill="var(--surface)"
                      fillOpacity="0.7"
                      stroke="var(--line-strong)"
                      strokeWidth="1.5"
                    />
                    <line
                      x1="120"
                      y1="80"
                      x2="680"
                      y2="80"
                      stroke="var(--line-strong)"
                      strokeWidth="1.5"
                    />
                    <line
                      x1="190"
                      y1="30"
                      x2="750"
                      y2="30"
                      stroke="var(--line-strong)"
                      strokeWidth="1.5"
                    />
                    <line
                      x1="680"
                      y1="80"
                      x2="750"
                      y2="30"
                      stroke="var(--line-strong)"
                      strokeWidth="1.5"
                    />

                    <text x="130" y="248" className="plan-wireframe-label">
                      Sürücü kabini (ön duvar)
                    </text>
                    <text x="620" y="248" className="plan-wireframe-door">
                      Kasa kapısı (arka)
                    </text>

                    {binPackingResult.placedItems?.map((box, idx) => {
                      const scaleX = 520.0 / 650.0;
                      const scaleY = 60.0 / 245.0;
                      const scaleZ = 120.0 / 240.0;

                      const posX = toNum(box.posX) ?? 0;
                      const posY = toNum(box.posY) ?? 0;
                      const posZ = toNum(box.posZ) ?? 0;
                      const dimL = toNum(box.dimL) ?? 55;
                      const dimH = toNum(box.dimH) ?? 35;

                      const baseScreenX = 130 + posX * scaleX + posY * scaleY * 0.7;
                      const baseScreenY = 210 - posZ * scaleZ - posY * scaleY * 0.4;

                      const boxW = Math.max(16, dimL * scaleX * 0.7);
                      const boxH = Math.max(14, dimH * scaleZ * 0.7);

                      return (
                        <g key={`box-3d-${idx}`}>
                          <rect
                            x={baseScreenX}
                            y={baseScreenY - boxH}
                            width={boxW}
                            height={boxH}
                            fill={box.color}
                            stroke="var(--surface)"
                            strokeWidth="1"
                            opacity="0.92"
                          />
                          <path
                            d={`M ${baseScreenX} ${baseScreenY - boxH} L ${baseScreenX + 8} ${baseScreenY - boxH - 6} L ${baseScreenX + boxW + 8} ${baseScreenY - boxH - 6} L ${baseScreenX + boxW} ${baseScreenY - boxH} Z`}
                            fill={box.color}
                            opacity="0.78"
                            stroke="var(--surface)"
                            strokeWidth="0.8"
                          />
                          <path
                            d={`M ${baseScreenX + boxW} ${baseScreenY - boxH} L ${baseScreenX + boxW + 8} ${baseScreenY - boxH - 6} L ${baseScreenX + boxW + 8} ${baseScreenY - 6} L ${baseScreenX + boxW} ${baseScreenY} Z`}
                            fill={box.color}
                            opacity="0.62"
                            stroke="var(--surface)"
                            strokeWidth="0.8"
                          />
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div>
                  <h4 className="plan-table-title">Yüklenen kolilerin durak ve yerleşim sırası</h4>
                  <div className="plan-table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Koli no</th>
                          <th>İçerik</th>
                          <th>İneceği durak</th>
                          <th className="num">Ağırlık</th>
                          <th>Konum (X, Y, Z)</th>
                          <th>Durum</th>
                        </tr>
                      </thead>
                      <tbody>
                        {binPackingResult.placedItems?.map((box, i) => (
                          <tr key={i}>
                            <td>
                              <strong>{box.boxId ?? '—'}</strong>
                            </td>
                            <td>{box.name || '—'}</td>
                            <td>
                              <span className="plan-stop-tag">
                                <span
                                  className="plan-color-dot"
                                  style={{ backgroundColor: box.color || 'var(--container-blue)' }}
                                  aria-hidden="true"
                                />
                                Durak {fmtInt(box.destinationStop)}
                              </span>
                            </td>
                            <td className="num">{fmtKg(box.weightKg)}</td>
                            <td className="mono">
                              {toNum(box.posX) === null &&
                              toNum(box.posY) === null &&
                              toNum(box.posZ) === null
                                ? '—'
                                : `${fmtInt(box.posX)}, ${fmtInt(box.posY)}, ${fmtInt(box.posZ)} cm`}
                            </td>
                            <td>
                              <div className="plan-status-tags">
                                <span className="badge badge-ok">Yüklendi</span>
                                {box.rotated && (
                                  <span className="badge badge-info" title="Yatayda 90° döndürüldü">
                                    Döndürüldü
                                  </span>
                                )}
                                {box.isFragile && (
                                  <span className="badge badge-warn" title="Üstüne koli konmaz">
                                    Kırılgan
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            <div className="plan-modal-foot">
              <button type="button" className="btn btn-primary" onClick={close3DModal}>
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
