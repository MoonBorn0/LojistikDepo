import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import L from 'leaflet';
import { MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap } from 'react-leaflet';
import toast from 'react-hot-toast';
import { API_URL } from '../config';
import TrackShare from './TrackShare';
import { socket } from '../socket';
import {
  PageHeader,
  Plate,
  Mode,
  cssVar,
  vehicleIcon,
  warehouseIcon,
  routeStyle,
  MAP_TILES,
  stripEmoji
} from './ui';

const DEFAULT_CENTER = [39.0, 35.2];

const RETURN_REASONS = [
  'Hasarlı ürün',
  'Yanlış ürün',
  'Eksik parça',
  'Müşteri vazgeçti'
];

const RETURN_STATUS_META = {
  TALEP: { label: 'Talep alındı', badgeClass: 'badge badge-warn' },
  PLANLANDI: { label: 'Alım planlandı', badgeClass: 'badge badge-info' },
  ARACTA: { label: 'Araçta', badgeClass: 'badge badge-info' },
  DEPODA: { label: 'Depoya ulaştı', badgeClass: 'badge badge-ok' },
  IPTAL: { label: 'İptal', badgeClass: 'badge' }
};

const WINDOW_STATUS_META = {
  ZAMANINDA: { label: 'Zamanında', badgeClass: 'badge badge-ok' },
  GEC: { label: 'Geç', badgeClass: 'badge badge-crit' },
  BEKLIYOR: { label: 'Bekliyor', badgeClass: 'badge' }
};

function formatTimeOrClock(value) {
  if (!value) return '';
  const raw = String(value).trim();
  const hhmm = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw);
  if (hhmm) return `${hhmm[1].padStart(2, '0')}:${hhmm[2]}`;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

// Müşteri noktası işareti: her render'da yeniden üretilmesin diye bileşen dışında tek kez oluşturulur
const CUSTOMER_ICON = L.divIcon({
  html: '<div class="map-marker" style="width:16px;height:16px;background:var(--accent)"></div>',
  className: 'custom-icon',
  iconSize: [16, 16],
  iconAnchor: [8, 8],
  popupAnchor: [0, -10]
});

const authOptions = () => {
  const token = localStorage.getItem('token');
  return token ? { headers: { Authorization: `Bearer ${token}` } } : undefined;
};

const hasCoords = (point) =>
  Boolean(
    point &&
      point.latitude != null &&
      point.longitude != null &&
      Number.isFinite(Number(point.latitude)) &&
      Number.isFinite(Number(point.longitude))
  );

function normalizeRoute(route) {
  if (!Array.isArray(route)) return [];
  return route
    .filter(pt => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
    .map(pt => [Number(pt[0]), Number(pt[1])]);
}

function formatClock(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return formatClock(date);
  return date.toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function formatRelative(value) {
  if (!value) return '—';
  const ts = new Date(value).getTime();
  if (!Number.isFinite(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Az önce';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${Math.max(1, diffMin)} dk önce`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} sa önce`;
  return formatDateTime(value);
}

function getStatusInfo(status) {
  const raw = String(status || '').trim();
  const upper = raw.toUpperCase();
  if (upper === 'TESLIM_EDILDI' || raw.toLocaleLowerCase('tr') === 'teslim edildi') {
    return { label: 'Teslim edildi', badgeClass: 'badge badge-ok', tone: 'var(--ok)', isDelivered: true };
  }
  if (upper === 'DAGITIMDA' || raw === 'Yolda' || raw === 'Transferde') {
    return { label: 'Yolda', badgeClass: 'badge badge-info', tone: 'var(--accent)', isDelivered: false };
  }
  if (upper === 'YUKLENDI' || raw === 'Yüklendi') {
    return { label: 'Yüklendi', badgeClass: 'badge badge-info', tone: 'var(--accent)', isDelivered: false };
  }
  if (upper === 'TOPLANIYOR' || raw === 'Hazırlanıyor') {
    return { label: 'Hazırlanıyor', badgeClass: 'badge badge-warn', tone: 'var(--warn)', isDelivered: false };
  }
  if (upper === 'BEKLIYOR' || raw === 'Bekliyor') {
    return { label: 'Bekliyor', badgeClass: 'badge', tone: 'var(--text-2)', isDelivered: false };
  }
  return { label: stripEmoji(raw) || 'Bilinmiyor', badgeClass: 'badge', tone: 'var(--text-2)', isDelivered: false };
}

function ChannelBadge({ channel }) {
  if (channel === 'drone') return <Mode type="DRONE" />;
  if (channel === 'transit') return <Mode type="VAN" />;
  if (channel === 'kamyon') return <Mode type="TRUCK" />;
  if (channel === 'aktarma') {
    return <span className="mode" style={{ color: 'var(--accent)' }}>Aktarma</span>;
  }
  return null;
}

function trackRouteStyle(channel) {
  if (channel === 'drone') return routeStyle({ isDrone: true });
  if (channel === 'transit') return routeStyle({ isVan: true });
  if (channel === 'kamyon') return routeStyle({ isDrone: false, isFlight: false });
  return { color: cssVar('--accent'), weight: 3.5 };
}

function FitBoundsOnce({ fitKey, points }) {
  const map = useMap();
  const fittedKeyRef = useRef(null);

  useEffect(() => {
    if (!fitKey || points.length === 0 || fittedKeyRef.current === fitKey) return;
    fittedKeyRef.current = fitKey;
    if (points.length === 1) {
      map.setView(points[0], 12, { animate: false });
    } else {
      map.fitBounds(points, { padding: [44, 44], maxZoom: 14, animate: false });
    }
  }, [map, fitKey, points]);

  return null;
}

function RecentOrdersList({ items, activeOrderNo, onSelect }) {
  if (items.length === 0) {
    return <div className="empty-state">Henüz takip edilecek sipariş yok.</div>;
  }

  return (
    <div>
      {items.map((item, idx) => {
        const isSelected = item.orderNumber === activeOrderNo;
        const statusInfo = getStatusInfo(item.status);
        return (
          <button
            key={item.orderNumber || idx}
            type="button"
            onClick={() => onSelect(item.orderNumber)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              width: '100%',
              textAlign: 'left',
              padding: '12px 16px',
              border: 'none',
              borderBottom: '1px solid var(--line)',
              background: isSelected ? 'var(--accent-soft)' : 'transparent',
              cursor: 'pointer'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
              <span className="mono" style={{ fontWeight: 600, color: 'var(--text-1)', whiteSpace: 'nowrap' }}>
                {item.orderNumber}
              </span>
              <span style={{ color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.customerName || 'Müşteri'}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
              <span className={statusInfo.badgeClass}>{statusInfo.label}</span>
              <span className="muted" style={{ fontSize: '0.75rem', minWidth: '64px', textAlign: 'right' }}>
                {formatRelative(item.createdAt)}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

export default function TrackOrderView() {
  const { orderNumber } = useParams();
  const navigate = useNavigate();
  const activeOrderNo = (orderNumber || '').trim();

  const [query, setQuery] = useState(activeOrderNo);
  const [order, setOrder] = useState(null);
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadSeq, setReloadSeq] = useState(0);
  const [showReturnForm, setShowReturnForm] = useState(false);
  const [returnReason, setReturnReason] = useState(RETURN_REASONS[0]);
  const [returnBusy, setReturnBusy] = useState(false);
  const plateToIdRef = useRef({});

  useEffect(() => {
    setQuery(activeOrderNo);
    setShowReturnForm(false);
    setReturnReason(RETURN_REASONS[0]);
  }, [activeOrderNo]);

  useEffect(() => {
    let cancelled = false;
    let timer;

    const loadRecent = () => {
      fetch(`${API_URL}/api/track-recent`, authOptions())
        .then(r => (r.ok ? r.json() : null))
        .then(data => {
          if (!cancelled && Array.isArray(data)) setRecent(data);
        })
        .catch(() => {});
    };

    const ensureVehicleId = (veh) => {
      if (!veh || veh.id != null || veh.vehicleId != null || !veh.plate) return;
      if (plateToIdRef.current[veh.plate] != null) return;
      fetch(`${API_URL}/api/vehicles`, authOptions())
        .then(r => (r.ok ? r.json() : null))
        .then(list => {
          if (cancelled || !Array.isArray(list)) return;
          const map = {};
          for (const v of list) {
            if (v && v.plate && v.id != null) map[v.plate] = v.id;
          }
          plateToIdRef.current = map;
        })
        .catch(() => {});
    };

    const loadOrder = ({ initial = false } = {}) => {
      if (!activeOrderNo) {
        setOrder(null);
        setNotFound(false);
        setErrorMsg('');
        setLoading(false);
        return;
      }

      if (initial) {
        setOrder(null);
        setLoading(true);
        setNotFound(false);
        setErrorMsg('');
      }

      fetch(`${API_URL}/api/track/${encodeURIComponent(activeOrderNo)}`, authOptions())
        .then(async (res) => {
          if (cancelled) return;
          if (res.status === 404) {
            setOrder(null);
            setNotFound(true);
            setErrorMsg('');
            setLoading(false);
            return;
          }
          if (!res.ok) {
            if (initial) {
              setOrder(null);
              setErrorMsg('Sipariş bilgisi alınamadı.');
            }
            setLoading(false);
            return;
          }
          const data = await res.json();
          if (cancelled) return;
          setOrder(data);
          setNotFound(false);
          setErrorMsg('');
          setLoading(false);
          if (data?.vehicle) ensureVehicleId(data.vehicle);
        })
        .catch(() => {
          if (cancelled) return;
          if (initial) {
            setOrder(null);
            setErrorMsg('Sunucuya bağlanılamadı.');
          }
          setLoading(false);
        });
    };

    loadRecent();
    loadOrder({ initial: true });

    const scheduleLoad = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        loadRecent();
        if (activeOrderNo) loadOrder({ initial: false });
      }, 600);
    };

    const onLocation = (data) => {
      if (!data || data.id == null) return;
      const lat = Number(data.latitude);
      const lng = Number(data.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

      setOrder(prev => {
        if (!prev || !prev.vehicle) return prev;
        const vehicleId = prev.vehicle.id ?? prev.vehicle.vehicleId ?? plateToIdRef.current[prev.vehicle.plate];
        if (vehicleId == null || Number(vehicleId) !== Number(data.id)) return prev;
        return {
          ...prev,
          vehicle: { ...prev.vehicle, latitude: lat, longitude: lng }
        };
      });
    };

    const onCustomerNotification = (payload) => {
      if (!activeOrderNo) return;
      if (!payload?.orderNumber || String(payload.orderNumber).trim() === activeOrderNo) {
        scheduleLoad();
      }
    };

    const onReturnChanged = (payload) => {
      if (!activeOrderNo) return;
      if (!payload?.orderNumber || String(payload.orderNumber).trim() === activeOrderNo) {
        scheduleLoad();
      }
    };

    socket.on('location_updated', onLocation);
    socket.on('data_changed', scheduleLoad);
    socket.on('drone_dropped', scheduleLoad);
    socket.on('truck_dispatch', scheduleLoad);
    socket.on('truck_delivered', scheduleLoad);
    socket.on('van_dispatch', scheduleLoad);
    socket.on('hub_arrival', scheduleLoad);
    socket.on('customer_notification', onCustomerNotification);
    socket.on('return_changed', onReturnChanged);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      socket.off('location_updated', onLocation);
      socket.off('data_changed', scheduleLoad);
      socket.off('drone_dropped', scheduleLoad);
      socket.off('truck_dispatch', scheduleLoad);
      socket.off('truck_delivered', scheduleLoad);
      socket.off('van_dispatch', scheduleLoad);
      socket.off('hub_arrival', scheduleLoad);
      socket.off('customer_notification', onCustomerNotification);
      socket.off('return_changed', onReturnChanged);
    };
  }, [activeOrderNo, reloadSeq]);

  const goToOrder = (no) => {
    const trimmed = String(no || '').trim();
    if (!trimmed) {
      navigate('/track');
      return;
    }
    if (trimmed === activeOrderNo) {
      setReloadSeq(s => s + 1);
      return;
    }
    navigate(`/track/${encodeURIComponent(trimmed)}`);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    goToOrder(query);
  };

  const handleReturnSubmit = async (e) => {
    e.preventDefault();
    const targetOrderId = order?.id ?? order?.orderId;
    if (targetOrderId == null || returnBusy) return;
    setReturnBusy(true);
    try {
      const token = localStorage.getItem('token');
      const headers = {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      };
      const res = await fetch(`${API_URL}/api/returns`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ orderId: targetOrderId, reason: returnReason })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || data.title || data.error || 'İade talebi oluşturulamadı.');
      } else {
        toast.success(data.message || (data.returnNumber ? `İade talebi oluşturuldu (${data.returnNumber}).` : 'İade talebi oluşturuldu.'));
        setShowReturnForm(false);
        setReturnReason(RETURN_REASONS[0]);
        setReloadSeq(s => s + 1);
      }
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setReturnBusy(false);
    }
  };

  const routePositions = useMemo(() => normalizeRoute(order?.route), [order?.route]);

  const boundsPoints = useMemo(() => {
    const pts = [...routePositions];
    if (hasCoords(order?.origin)) pts.push([Number(order.origin.latitude), Number(order.origin.longitude)]);
    if (hasCoords(order?.customer)) pts.push([Number(order.customer.latitude), Number(order.customer.longitude)]);
    if (hasCoords(order?.vehicle)) pts.push([Number(order.vehicle.latitude), Number(order.vehicle.longitude)]);
    return pts;
  }, [routePositions, order?.origin, order?.customer, order?.vehicle]);

  const statusInfo = order ? getStatusInfo(order.status) : null;
  const isDelivered = Boolean(statusInfo?.isDelivered || order?.deliveredAt);
  const progressPct = order
    ? Math.max(0, Math.min(100, Math.round(Number(order.progressPct ?? (isDelivered ? 100 : 0)))))
    : 0;

  const progressColor = isDelivered || progressPct >= 100
    ? 'var(--ok)'
    : order?.channel === 'drone'
      ? 'var(--mode-drone)'
      : order?.channel === 'transit'
        ? 'var(--mode-van)'
        : order?.channel === 'kamyon'
          ? 'var(--mode-truck)'
          : 'var(--accent)';

  const isTransitActive = Boolean(
    order && !isDelivered && (order.channel === 'transit' || order.vehicle?.type === 'VAN') && statusInfo?.label === 'Yolda'
  );
  const effectiveStatusLabel = isTransitActive ? 'Transitle dağıtımda' : statusInfo?.label;

  let headlineText = '';
  if (order && statusInfo) {
    if (isDelivered) {
      const clock = order.deliveredSim || formatClock(order.deliveredAt);
      headlineText = clock ? `Teslim edildi · ${clock}` : 'Teslim edildi';
    } else if (order.etaSim) {
      headlineText = `${effectiveStatusLabel} · tahmini varış ${order.etaSim}`;
    } else if (order.etaMinutes != null && Number.isFinite(Number(order.etaMinutes))) {
      const mins = Math.max(1, Math.round(Number(order.etaMinutes)));
      headlineText = `${effectiveStatusLabel} · tahmini ${mins} dk`;
    } else {
      headlineText = effectiveStatusLabel;
    }
  }

  const timeline = Array.isArray(order?.timeline) ? order.timeline : [];
  const nextStepIdx = timeline.findIndex(step => !step.done);
  const hasWindow = Boolean(order?.window && (order.window.start || order.window.end));
  const windowMeta = order?.windowStatus ? WINDOW_STATUS_META[order.windowStatus] : null;
  const orderNotifications = Array.isArray(order?.notifications) ? order.notifications : [];
  const returnReq = order?.returnRequest && typeof order.returnRequest === 'object' ? order.returnRequest : null;
  const returnReqMeta = returnReq ? (RETURN_STATUS_META[returnReq.status] || { label: returnReq.status || '—', badgeClass: 'badge' }) : null;
  const returnOrderId = order?.id ?? order?.orderId ?? null;
  const canRequestReturn = Boolean(isDelivered && !returnReq && returnOrderId != null && localStorage.getItem('role') !== 'DRIVER');

  return (
    <div>
      <PageHeader
        title="Sipariş takibi"
        description="Sipariş numarasıyla teslimatı canlı izleyin."
        actions={order?.orderNumber ? <TrackShare orderNumber={order.orderNumber} /> : null}
      />

      <div className="panel" style={{ marginBottom: '16px' }}>
        <form onSubmit={handleSubmit} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="text"
            className="mono"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Sipariş numarası"
            aria-label="Sipariş numarası"
            style={{ flex: '1 1 240px', maxWidth: '360px' }}
          />
          <button type="submit" className="btn btn-primary">Takip et</button>
        </form>

        {order && recent.length > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              flexWrap: 'wrap',
              marginTop: '12px',
              paddingTop: '12px',
              borderTop: '1px solid var(--line)'
            }}
          >
            <span className="muted" style={{ fontSize: '0.75rem' }}>Son siparişler</span>
            {recent.slice(0, 8).map(item => (
              <button
                key={item.orderNumber}
                type="button"
                className={`btn btn-sm ${item.orderNumber === activeOrderNo ? 'is-active' : ''}`}
                onClick={() => goToOrder(item.orderNumber)}
              >
                <span className="mono">{item.orderNumber}</span>
                {item.customerName && <span className="muted">· {item.customerName}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading && (
        <div className="panel empty-state">Sipariş bilgisi yükleniyor…</div>
      )}

      {!loading && notFound && (
        <div className="panel" style={{ padding: 0 }}>
          <div style={{ padding: '16px', borderBottom: '1px solid var(--line)', borderLeft: '3px solid var(--crit)' }}>
            <div style={{ fontWeight: 600, color: 'var(--text-1)' }}>Bu numarayla sipariş bulunamadı.</div>
            <div className="muted" style={{ fontSize: '0.8125rem', marginTop: '4px' }}>
              <span className="mono">{activeOrderNo}</span> için kayıt yok; aşağıdan son siparişlerden birini seçebilirsiniz.
            </div>
          </div>
          <div className="panel-header" style={{ padding: '14px 16px 10px', margin: 0, borderBottom: '1px solid var(--line)' }}>
            <h3>Son siparişler</h3>
            <span className="panel-sub">{recent.length} sipariş</span>
          </div>
          <RecentOrdersList items={recent} activeOrderNo={activeOrderNo} onSelect={goToOrder} />
        </div>
      )}

      {!loading && !notFound && errorMsg && (
        <div className="panel" style={{ padding: 0 }}>
          <div style={{ padding: '16px', borderBottom: '1px solid var(--line)', borderLeft: '3px solid var(--warn)' }}>
            <div style={{ fontWeight: 600, color: 'var(--text-1)' }}>{errorMsg}</div>
          </div>
          <div className="panel-header" style={{ padding: '14px 16px 10px', margin: 0, borderBottom: '1px solid var(--line)' }}>
            <h3>Son siparişler</h3>
            <span className="panel-sub">{recent.length} sipariş</span>
          </div>
          <RecentOrdersList items={recent} activeOrderNo={activeOrderNo} onSelect={goToOrder} />
        </div>
      )}

      {!loading && !notFound && !errorMsg && !order && (
        <div className="panel" style={{ padding: 0 }}>
          <div className="panel-header" style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}>
            <h2>Son siparişler</h2>
            <span className="panel-sub">{recent.length} sipariş</span>
          </div>
          <RecentOrdersList items={recent} activeOrderNo={activeOrderNo} onSelect={goToOrder} />
        </div>
      )}

      {!loading && order && (
        <>
          <div
            className="panel"
            style={{
              marginBottom: '16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
              flexWrap: 'wrap'
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <span
                  style={{
                    width: '9px',
                    height: '9px',
                    borderRadius: '50%',
                    background: isDelivered ? 'var(--ok)' : statusInfo.tone,
                    flexShrink: 0
                  }}
                />
                <span style={{ fontSize: '1.25rem', fontWeight: 600, letterSpacing: '-0.01em', color: 'var(--text-1)' }}>
                  {headlineText}
                </span>
              </div>
              <div className="muted" style={{ fontSize: '0.8125rem', marginTop: '6px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span className="mono" style={{ color: 'var(--text-1)' }}>{order.orderNumber}</span>
                {order.customer?.name && <span>· {order.customer.name}</span>}
                {order.origin?.warehouseName && <span>· Çıkış: {order.origin.warehouseName}</span>}
              </div>
              {order.promisedLabel && (
                <div style={{ marginTop: '8px' }}>Söz verilen teslim: <strong>{order.promisedLabel}</strong></div>
              )}
              {hasWindow && (
                <div style={{ fontSize: '0.8125rem', marginTop: '8px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span>
                    Teslimat aralığı{' '}
                    <span className="mono" style={{ fontWeight: 500 }}>
                      {formatTimeOrClock(order.window.start)}–{formatTimeOrClock(order.window.end)}
                    </span>
                  </span>
                  {(order.plannedArrival || (!order.arrivedSim && order.etaSim)) && (
                    <span className="muted">
                      · Planlanan <span className="mono">{formatTimeOrClock(order.plannedArrival || order.etaSim)}</span>
                    </span>
                  )}
                  {order.arrivedSim && (
                    <span className="muted">
                      · Varış <span className="mono">{formatTimeOrClock(order.arrivedSim)}</span>
                    </span>
                  )}
                  {windowMeta && <span className={windowMeta.badgeClass}>{windowMeta.label}</span>}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <ChannelBadge channel={order.channel} />
              {order.truckRoute && (
                <span className="badge badge-info">
                  {Number.isFinite(Number(order.truckRoute.stopIndex)) && Number(order.truckRoute.totalStops) > 0
                    ? `${order.channel === 'transit' || order.vehicle?.type === 'VAN' ? 'Transit' : 'Kamyon'} rotası · ${order.truckRoute.stopIndex}/${order.truckRoute.totalStops}. durak`
                    : (order.channel === 'transit' || order.vehicle?.type === 'VAN' ? 'Transit rotası' : 'Kamyon rotası')}
                </span>
              )}
              {(order.vehicle?.plate || order.truckRoute?.plate) && (
                <Plate value={order.vehicle?.plate || order.truckRoute?.plate} />
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(300px, 1fr)', gap: '16px', alignItems: 'start' }}>
            <div className="panel card-map" style={{ height: '420px', position: 'relative' }}>
              <MapContainer center={boundsPoints[0] || DEFAULT_CENTER} zoom={9} scrollWheelZoom={true} attributionControl={false}>
                <TileLayer url={MAP_TILES} />
                <FitBoundsOnce fitKey={order.orderNumber} points={boundsPoints} />
                {routePositions.length > 1 && (
                  <Polyline
                    positions={routePositions}
                    {...trackRouteStyle(order.channel)}
                    opacity={0.85}
                  />
                )}
                {hasCoords(order.origin) && (
                  <Marker
                    position={[Number(order.origin.latitude), Number(order.origin.longitude)]}
                    icon={warehouseIcon(order.origin.warehouseName || 'Depo')}
                  >
                    <Tooltip direction="top">{order.origin.warehouseName || 'Çıkış deposu'}</Tooltip>
                  </Marker>
                )}
                {hasCoords(order.customer) && (
                  <Marker
                    position={[Number(order.customer.latitude), Number(order.customer.longitude)]}
                    icon={CUSTOMER_ICON}
                    zIndexOffset={150}
                  >
                    <Tooltip direction="top">{order.customer.name || 'Teslimat noktası'}</Tooltip>
                  </Marker>
                )}
                {hasCoords(order.vehicle) && (
                  <Marker
                    position={[Number(order.vehicle.latitude), Number(order.vehicle.longitude)]}
                    icon={vehicleIcon({ type: order.vehicle.type || 'TRUCK', status: 'Yolda' })}
                    zIndexOffset={250}
                  >
                    <Tooltip direction="top">{order.vehicle.plate || 'Araç'}</Tooltip>
                  </Marker>
                )}
              </MapContainer>

              <div
                style={{
                  position: 'absolute',
                  left: '12px',
                  bottom: '12px',
                  zIndex: 1000,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '8px 10px',
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  borderRadius: '6px',
                  fontSize: '0.75rem',
                  color: 'var(--text-2)'
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--accent)' }} />
                  Müşteri
                </span>
                {order.channel && <ChannelBadge channel={order.channel} />}
              </div>
            </div>

            <div className="panel" style={{ minHeight: '420px', display: 'flex', flexDirection: 'column' }}>
              <div className="panel-header" style={{ marginBottom: '10px' }}>
                <h2>Teslimat adımları</h2>
                <span className="mono" style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-1)' }}>
                  %{progressPct}
                </span>
              </div>

              <div
                style={{
                  height: '6px',
                  background: 'var(--surface-3)',
                  borderRadius: '3px',
                  overflow: 'hidden',
                  marginBottom: '20px'
                }}
              >
                <div
                  style={{
                    width: `${progressPct}%`,
                    height: '100%',
                    background: progressColor,
                    transition: 'width 0.35s ease'
                  }}
                />
              </div>

              {timeline.length === 0 ? (
                <div className="empty-state">Zaman çizelgesi bilgisi bulunmuyor.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {timeline.map((step, idx) => {
                    const isDone = Boolean(step.done);
                    const isCurrent = !isDone && idx === nextStepIdx;
                    const isFuture = !isDone && !isCurrent;
                    const isLast = idx === timeline.length - 1;
                    const dotColor = isDone ? 'var(--ok)' : isCurrent ? 'var(--accent)' : 'var(--line-strong)';

                    return (
                      <div
                        key={step.key || idx}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '20px minmax(0, 1fr)',
                          gap: '12px',
                          alignItems: 'stretch'
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: '4px' }}>
                          <span
                            style={{
                              width: isCurrent ? '12px' : '10px',
                              height: isCurrent ? '12px' : '10px',
                              borderRadius: '50%',
                              background: isFuture ? 'var(--surface-3)' : dotColor,
                              border: isFuture ? '2px solid var(--line-strong)' : 'none',
                              boxShadow: isCurrent ? '0 0 0 4px var(--accent-soft)' : 'none',
                              flexShrink: 0
                            }}
                          />
                          {!isLast && (
                            <span
                              style={{
                                width: '2px',
                                flex: 1,
                                minHeight: '26px',
                                background: isDone ? 'var(--ok)' : 'var(--line)',
                                opacity: isDone ? 0.55 : 1,
                                marginTop: '4px'
                              }}
                            />
                          )}
                        </div>

                        <div
                          style={{
                            paddingBottom: isLast ? 0 : '18px',
                            opacity: isFuture ? 0.55 : 1
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' }}>
                            <span
                              style={{
                                fontSize: '0.875rem',
                                fontWeight: isCurrent ? 600 : 500,
                                color: isFuture ? 'var(--text-3)' : 'var(--text-1)'
                              }}
                            >
                              {stripEmoji(step.label)}
                            </span>
                            {step.at ? (
                              <span className="mono muted" style={{ fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
                                {step.time || formatDateTime(step.at)}
                              </span>
                            ) : isCurrent ? (
                              <span style={{ fontSize: '0.75rem', color: 'var(--accent)', whiteSpace: 'nowrap' }}>
                                Sırada
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {isDelivered && (
            <div className="panel" style={{ marginTop: '16px' }}>
              <h3 style={{ margin: '0 0 8px' }}>Teslim kanıtı</h3>
              {order.proof ? (
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                  <img src={order.proof.signatureData} alt="Teslim alan kişinin imzası"
                    style={{ background: '#fff', width: '100%', maxWidth: '320px' }} />
                  <div>
                    <div>Teslim alan: {order.proof.recipientName}</div>
                    <div>İmzayı alan sürücü: {order.proof.signedBy}</div>
                  </div>
                </div>
              ) : (
                <span className="muted">Bu teslimat için imza alınmadı.</span>
              )}
            </div>
          )}

          {(returnReq || canRequestReturn) && (
            <div className="panel" style={{ marginTop: '16px' }}>
              <div className="panel-header" style={{ marginBottom: showReturnForm || returnReq ? '12px' : 0, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <h2>İade durumu</h2>
                  {returnReqMeta && <span className={returnReqMeta.badgeClass}>{returnReqMeta.label}</span>}
                </div>
                {canRequestReturn && !showReturnForm && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setShowReturnForm(true);
                      setReturnReason(RETURN_REASONS[0]);
                    }}
                  >
                    İade talebi
                  </button>
                )}
              </div>

              {returnReq && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', fontSize: '0.8125rem' }}>
                  {returnReq.returnNumber && <span className="mono" style={{ fontWeight: 600 }}>{returnReq.returnNumber}</span>}
                  {returnReq.reason && <span>{returnReq.reason}</span>}
                  {returnReq.pickedUpAt && (
                    <span className="muted">· Alındı: <span className="mono">{formatDateTime(returnReq.pickedUpAt)}</span></span>
                  )}
                  {returnReq.receivedAt && (
                    <span className="muted">· Depoda: <span className="mono">{formatDateTime(returnReq.receivedAt)}</span></span>
                  )}
                </div>
              )}

              {canRequestReturn && showReturnForm && (
                <form
                  onSubmit={handleReturnSubmit}
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}
                >
                  <label htmlFor="track-return-reason">Gerekçe</label>
                  <select
                    id="track-return-reason"
                    value={returnReason}
                    onChange={e => setReturnReason(e.target.value)}
                    style={{ minHeight: '30px', padding: '4px 8px', fontSize: '0.8125rem' }}
                  >
                    {RETURN_REASONS.map(reason => (
                      <option key={reason} value={reason}>{reason}</option>
                    ))}
                  </select>
                  <button type="submit" className="btn btn-sm btn-primary" disabled={returnBusy}>
                    {returnBusy ? 'Gönderiliyor...' : 'Talebi gönder'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={returnBusy}
                    onClick={() => setShowReturnForm(false)}
                  >
                    Vazgeç
                  </button>
                </form>
              )}
            </div>
          )}

          {orderNotifications.length > 0 && (
            <div className="panel" style={{ padding: 0, marginTop: '16px' }}>
              <div
                className="panel-header"
                style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}
              >
                <h2>Müşteriye gönderilen bildirimler</h2>
                <span className="panel-sub">{orderNotifications.length} bildirim</span>
              </div>
              <div>
                {orderNotifications.map((n, idx) => {
                  const clock = n?.time || formatTimeOrClock(n?.simAt);
                  return (
                    <div
                      key={`${n?.simAt || n?.time || 'n'}-${idx}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '10px 16px',
                        borderBottom: idx === orderNotifications.length - 1 ? 'none' : '1px solid var(--line)',
                        fontSize: '0.8125rem',
                        flexWrap: 'wrap'
                      }}
                    >
                      <span className="mono muted" style={{ fontSize: '0.75rem', minWidth: '42px' }}>
                        {clock || '—'}
                      </span>
                      <span className="badge badge-info">SMS</span>
                      <span style={{ color: 'var(--text-1)', flex: '1 1 200px' }}>
                        {stripEmoji(n?.message) || '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
