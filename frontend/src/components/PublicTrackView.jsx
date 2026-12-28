import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, TileLayer, useMap } from 'react-leaflet';
import { API_URL } from '../config';
import { Link2Off, Truck, Van } from 'lucide-react';
import { cssVar, EmptyState, MAP_TILES, routeStyle, vehicleIcon, warehouseIcon } from './ui';
import './publicTrack.css';

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function FitMapOnce({ points }) {
  const map = useMap();
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !points.length) return;
    fitted.current = true;
    if (points.length === 1) map.setView(points[0], 12, { animate: false });
    else map.fitBounds(points, { padding: [30, 30], maxZoom: 14, animate: false });
  }, [map, points]);
  return null;
}

const customerIcon = L.divIcon({
  html: '<div class="map-marker public-track-customer-marker"></div>',
  className: 'custom-icon', iconSize: [16, 16], iconAnchor: [8, 8]
});

function formatState(status, channel) {
  if (status === 'TESLIM_EDILDI') return 'Siparişiniz teslim edildi';
  if (status === 'DAGITIMDA') return channel === 'transit' ? 'Transitle dağıtımda' : 'Siparişiniz yolda';
  return 'Siparişiniz hazırlanıyor';
}

function formatTime(value) {
  if (!value) return '—';
  const match = /(?:^|T)(\d{2}:\d{2})/.exec(String(value));
  return match?.[1] || String(value);
}

function parseFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function resolveVehicleMode(vehicleType, channel) {
  if (vehicleType === 'PLANE') return 'plane';
  if (vehicleType === 'DRONE') return 'drone';
  if (vehicleType === 'VAN' || channel === 'transit') return 'van';
  return 'truck';
}

function VehicleGlyph({ mode }) {
  if (mode === 'van') return <Van size={15} strokeWidth={2.2} />;
  if (mode === 'plane') {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" />
      </svg>
    );
  }
  if (mode === 'drone') {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="2" />
        <circle cx="5" cy="5" r="2.5" />
        <circle cx="19" cy="5" r="2.5" />
        <circle cx="5" cy="19" r="2.5" />
        <circle cx="19" cy="19" r="2.5" />
        <path d="M7 7l3 3M17 7l-3 3M7 17l3-3M17 17l-3-3" />
      </svg>
    );
  }
  return <Truck size={15} strokeWidth={2.2} />;
}

function RollingTime({ value }) {
  const text = String(value);
  const parts = text.split(/(\s+)/);
  let charPos = 0;

  return (
    <span className="public-track-time">
      <span className="sr-only">{text}</span>
      <span className="public-track-time-visual" aria-hidden="true">
        {parts.map((part, partIndex) => {
          if (/^\s+$/.test(part)) {
            charPos += part.length;
            return <span key={`sp-${partIndex}`} className="public-track-time-space">{' '}</span>;
          }
          const chars = Array.from(part);
          return (
            <span key={`w-${partIndex}`} className="public-track-time-group">
              {chars.map((ch) => {
                const idx = charPos;
                charPos += 1;
                if (ch >= '0' && ch <= '9') {
                  const digit = Number(ch);
                  return (
                    <span key={`d-${idx}`} className="public-track-digit">
                      <span
                        className="public-track-digit-strip"
                        style={{ transform: `translateY(-${digit * 10}%)` }}
                      >
                        {DIGITS.map((d) => (
                          <span key={d} className="public-track-digit-cell">{d}</span>
                        ))}
                      </span>
                    </span>
                  );
                }
                return <span key={`c-${idx}`} className="public-track-digit-sep">{ch}</span>;
              })}
            </span>
          );
        })}
      </span>
    </span>
  );
}

export default function PublicTrackView({ token }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [invalid, setInvalid] = useState(false);
  const [connectionError, setConnectionError] = useState(false);
  const [etaUpdated, setEtaUpdated] = useState(false);
  const prevEtaRef = useRef({ token, eta: null });
  const etaTimerRef = useRef(null);

  useEffect(() => {
    document.title = 'Sipariş takibi';
    const savedTheme = localStorage.getItem('theme');
    const root = document.documentElement;
    if (savedTheme) root.dataset.theme = savedTheme;
    else {
      const applySystemTheme = event => { root.dataset.theme = event.matches ? 'dark' : 'light'; };
      applySystemTheme({ matches: window.matchMedia('(prefers-color-scheme: dark)').matches });
      const query = window.matchMedia('(prefers-color-scheme: dark)');
      query.addEventListener?.('change', applySystemTheme);
      return () => query.removeEventListener?.('change', applySystemTheme);
    }
    return undefined;
  }, []);

  useEffect(() => {
    let active = true;
    let timer;
    async function load() {
      try {
        const response = await fetch(`${API_URL}/api/public/track/${encodeURIComponent(token)}`);
        if (response.status === 404) { if (active) setInvalid(true); return; }
        if (!response.ok) throw new Error();
        const next = await response.json();
        if (active) { setData(next); setConnectionError(false); setInvalid(false); }
      } catch {
        if (active) setConnectionError(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    function schedule() {
      clearInterval(timer);
      if (document.visibilityState === 'visible' && data?.status !== 'TESLIM_EDILDI') timer = setInterval(load, 10000);
    }
    load();
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', schedule); };
  }, [token, data?.status]);

  const delivered = data?.status === 'TESLIM_EDILDI';
  const rawEta = !delivered && data?.etaSim != null && String(data.etaSim).trim() !== ''
    ? formatTime(data.etaSim)
    : null;
  const etaDisplay = rawEta && rawEta !== '—' ? rawEta : null;

  useEffect(() => {
    if (prevEtaRef.current.token !== token) {
      prevEtaRef.current = { token, eta: etaDisplay };
      clearTimeout(etaTimerRef.current);
      setEtaUpdated(false);
      return;
    }

    if (delivered || !etaDisplay) {
      prevEtaRef.current = { token, eta: null };
      clearTimeout(etaTimerRef.current);
      setEtaUpdated(false);
      return;
    }

    const previous = prevEtaRef.current.eta;
    prevEtaRef.current = { token, eta: etaDisplay };

    if (previous !== null && previous !== etaDisplay) {
      setEtaUpdated(true);
      clearTimeout(etaTimerRef.current);
      etaTimerRef.current = setTimeout(() => {
        setEtaUpdated(false);
      }, 6000);
    }
  }, [token, delivered, etaDisplay]);

  useEffect(() => () => clearTimeout(etaTimerRef.current), []);

  const points = useMemo(() => {
    const route = Array.isArray(data?.route) ? data.route : [];
    const coords = route.map(point => [Number(point[0]), Number(point[1])]).filter(point => point.every(Number.isFinite));
    if (data?.status === 'DAGITIMDA' && !coords.length && data?.originPos?.lat != null && data?.destination?.lat != null) {
      coords.push([Number(data.originPos.lat), Number(data.originPos.lng)], [Number(data.destination.lat), Number(data.destination.lng)]);
    }
    return coords;
  }, [data?.route, data?.originPos, data?.destination, data?.status]);
  const mapPoints = useMemo(() => {
    if (points.length) return points;
    return [data?.originPos, data?.destination]
      .filter(point => point?.lat != null && point?.lng != null)
      .map(point => [Number(point.lat), Number(point.lng)])
      .filter(point => point.every(Number.isFinite));
  }, [points, data?.originPos, data?.destination]);

  if (invalid) return <main className="public-track"><EmptyState icon={Link2Off} title="Bu bağlantı geçerli değil">Bağlantıyı gönderen firmadan yenisini isteyin.</EmptyState></main>;
  if (loading && !data) {
    return (
      <main className="public-track">
        <header className="public-track-bar">
          <div className="public-track-bar-inner">
            <span className="public-track-brand">MoonBorn Logistics</span>
          </div>
        </header>
        <div className="public-track-loading" aria-label="Yükleniyor" />
      </main>
    );
  }

  const orderNumber = data?.orderNumber != null && String(data.orderNumber).trim() !== ''
    ? String(data.orderNumber).trim()
    : null;
  const isTransit = data?.channel === 'transit' || data?.vehicle?.type === 'VAN';
  const vehicleMode = resolveVehicleMode(data?.vehicle?.type, data?.channel);

  const rawProgress = parseFiniteNumber(data?.progressPct);
  const progress = delivered ? 100 : rawProgress === null ? 0 : Math.max(0, Math.min(100, rawProgress));
  const roundedProgress = Math.round(progress);
  const journeyAriaLabel = delivered
    ? 'Teslimat ilerlemesi: yüzde 100, teslim edildi'
    : rawProgress !== null
      ? `Teslimat ilerlemesi: yüzde ${roundedProgress}`
      : 'Teslimat ilerlemesi: henüz başlamadı';

  const rawStopIndex = !delivered ? parseFiniteNumber(data?.truckRoute?.stopsAhead) : null;
  const stopsAhead = rawStopIndex !== null ? Math.max(0, Math.round(rawStopIndex)) : null;

  const deliveredDisplay = delivered ? formatTime(data?.deliveredSim) : null;
  const timeline = Array.isArray(data?.timeline) ? data.timeline : [];
  const allStepsDone = delivered || (timeline.length > 0 && timeline.every(step => step.done));
  let currentStepIndex = -1;
  if (!allStepsDone && timeline.length > 0) {
    for (let i = timeline.length - 1; i >= 0; i -= 1) {
      if (timeline[i].done) {
        currentStepIndex = i;
        break;
      }
    }
    if (currentStepIndex === -1) currentStepIndex = 0;
  }

  return (
    <main className="public-track">
      <header className="public-track-bar">
        <div className="public-track-bar-inner">
          <span className="public-track-brand">MoonBorn Logistics</span>
          {orderNumber && (
            <span className="public-track-order-no" aria-label={`Sipariş numarası ${orderNumber}`}>
              {orderNumber}
            </span>
          )}
        </div>
      </header>
      {connectionError && <p className="public-track-error" role="status">Bağlantı kurulamadı, yeniden deneniyor.</p>}
      <section className="public-track-body">
        <div className={`panel public-track-hero${delivered ? ' is-delivered' : ''}`}>
          <h1 className="public-track-heading">{formatState(data?.status, data?.channel)}</h1>
          {delivered ? (
            <div className="public-track-hero-main">
              <div className="public-track-hero-metric">
                <div className="public-track-hero-time">{deliveredDisplay}</div>
                <p className="public-track-hero-caption">Teslim edildi</p>
              </div>
              <div className="public-track-stamp" aria-hidden="true">TESLİM EDİLDİ</div>
            </div>
          ) : etaDisplay ? (
            <div className="public-track-hero-main">
              <div className="public-track-hero-metric">
                <div className="public-track-hero-time">
                  <RollingTime value={etaDisplay} />
                </div>
                <p className="public-track-hero-caption">Tahmini varış</p>
                <p className="public-track-updated" role="status">
                  {etaUpdated ? 'Varış saati güncellendi' : ''}
                </p>
              </div>
            </div>
          ) : (
            <p className="public-track-no-eta">Varış saati araç yola çıkınca burada görünür.</p>
          )}
        </div>

        <div className="panel public-track-journey">
          <div className="public-track-road-stage" role="img" aria-label={journeyAriaLabel}>
            <div className="public-track-road">
              <span className="public-track-road-dashes" aria-hidden="true" />
              <span className="public-track-road-fill" style={{ width: `${progress}%` }} aria-hidden="true" />
            </div>
            <span
              className={`public-track-marker is-start${progress > 0 || delivered ? ' is-reached' : ''}`}
              aria-hidden="true"
            />
            <span
              className={`public-track-marker is-end${delivered ? ' is-reached' : ''}`}
              aria-hidden="true"
            />
            <span
              className={`public-track-vehicle is-${vehicleMode}`}
              style={{ left: `${progress}%` }}
              aria-hidden="true"
            >
              <VehicleGlyph mode={vehicleMode} />
            </span>
          </div>
          <div className="public-track-road-labels">
            <span className="public-track-road-place">{data?.originName || 'Depo'}</span>
            <span className="public-track-road-place is-end">Müşteri</span>
          </div>
          {stopsAhead !== null && (
            <p className="public-track-stops-ahead">
              {stopsAhead === 0 ? 'Sıradaki durak sizsiniz' : `Sizden önce ${stopsAhead} durak var`}
            </p>
          )}
        </div>

        <div className="public-track-lower">
          <div className="public-track-map">
            {mapPoints.length > 0 && <MapContainer center={mapPoints[0]} zoom={11} scrollWheelZoom={false}>
              <TileLayer url={MAP_TILES} />
              <FitMapOnce points={mapPoints} />
              {data?.status === 'DAGITIMDA' && points.length > 1 && <Polyline positions={points} pathOptions={isTransit ? routeStyle({ isVan: true }) : { color: cssVar('--accent'), weight: 4 }} />}
              {data?.originPos?.lat != null && <Marker position={[Number(data.originPos.lat), Number(data.originPos.lng)]} icon={warehouseIcon(data.originName || 'Depo')} />}
              {data?.destination?.lat != null && <Marker position={[Number(data.destination.lat), Number(data.destination.lng)]} icon={customerIcon} />}
              {data?.vehicle?.latitude != null && <Marker position={[Number(data.vehicle.latitude), Number(data.vehicle.longitude)]} icon={vehicleIcon({ type: data.vehicle.type })} />}
            </MapContainer>}
          </div>

          <div className="public-track-details">
            {data?.window?.start && (
              <p className="public-track-window">
                Kabul saatiniz {data.window.start}–{data.window.end || '—'}
              </p>
            )}
            {timeline.length > 0 && (
              <div className="panel public-track-timeline-panel">
                <h2 className="public-track-timeline-title">Gönderi adımları</h2>
                <ol className="public-track-timeline">
                  {timeline.map((step, index) => {
                    const isCurrent = index === currentStepIndex;
                    const isDone = !isCurrent && Boolean(step.done);
                    const isFinalDone = allStepsDone && index === timeline.length - 1;
                    const rowClass = [
                      'public-track-step',
                      isDone ? 'is-done' : '',
                      isCurrent ? 'is-current' : '',
                      isFinalDone ? 'is-final' : ''
                    ].filter(Boolean).join(' ');
                    return (
                      <li
                        key={`${step.key}-${index}`}
                        className={rowClass}
                        aria-current={isCurrent ? 'step' : undefined}
                      >
                        <span className="public-track-step-dot" aria-hidden="true" />
                        <span className="public-track-step-label">{step.label}</span>
                        <time className="public-track-step-time">{step.time || ''}</time>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
