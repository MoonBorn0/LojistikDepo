import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, TileLayer, useMap } from 'react-leaflet';
import { API_URL } from '../config';
import { Link2Off, Truck, Van } from 'lucide-react';
import { cssVar, EmptyState, MAP_TILES, routeStyle, vehicleIcon, warehouseIcon } from './ui';
import './publicTrack.css';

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

export default function PublicTrackView({ token }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [invalid, setInvalid] = useState(false);
  const [connectionError, setConnectionError] = useState(false);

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
  if (loading && !data) return <main className="public-track"><div className="public-track-bar">MoonBorn Logistics</div><div className="public-track-loading" aria-label="Yükleniyor" /></main>;

  const delivered = data?.status === 'TESLIM_EDILDI';
  const isTransit = data?.channel === 'transit' || data?.vehicle?.type === 'VAN';
  const progress = Math.max(0, Math.min(100, Number(data?.progressPct) || 0));
  return (
    <main className="public-track">
      <header className="public-track-bar">MoonBorn Logistics</header>
      {connectionError && <p className="public-track-error" role="status">Bağlantı kurulamadı, yeniden deneniyor.</p>}
      <section className="public-track-body">
        <h1>{formatState(data?.status, data?.channel)}</h1>
        <p className="public-track-estimate">{delivered ? `Teslim saati ${formatTime(data?.deliveredSim)}` : data?.etaSim ? `Tahmini varış ${formatTime(data.etaSim)}` : data?.promisedLabel ? `Söz verilen teslim ${data.promisedLabel}` : 'Varış saati yola çıkınca belli olur'}</p>
        <div className="public-track-progress" aria-label={`İlerleme yüzde ${progress}`}>
          <span className="public-track-progress-line"><span style={{ width: `${progress}%` }} /></span>
          <span className="public-track-progress-vehicle" style={{ left: `${progress}%` }} aria-hidden="true">{isTransit ? <Van size={18} /> : <Truck size={18} />}</span>
          <div className="public-track-progress-labels"><span>{data?.originName || 'Depo'}</span><span>Müşteri</span></div>
        </div>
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
        {data?.window?.start && <p className="public-track-window">Kabul saatiniz {data.window.start}–{data.window.end}</p>}
        {data?.truckRoute && <p className="public-track-stops">{Number(data.truckRoute.stopIndex) + 1}. duraksınız, toplam {data.truckRoute.totalStops} durak</p>}
        <ol className="public-track-timeline">
          {(data?.timeline || []).map((step, index) => <li key={`${step.key}-${index}`} className={step.done ? 'is-done' : ''}>
            <span className="public-track-timeline-dot" aria-hidden="true" />
            <span>{step.label}</span><time>{step.time || ''}</time>
          </li>)}
        </ol>
      </section>
    </main>
  );
}
