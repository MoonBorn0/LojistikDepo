import { useEffect, useMemo, useRef, useState } from 'react';
import { useMap } from 'react-leaflet';
import { X } from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { Mode, Plate, stripEmoji } from './ui';
import './follow.css';

const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_KM = 6371;
const ORIGIN_MATCH_KM = 5;
const GAUGE_CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function toFiniteNum(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function extractPoint(pt) {
  if (Array.isArray(pt) && pt.length >= 2) {
    const lat = toFiniteNum(pt[0]);
    const lng = toFiniteNum(pt[1]);
    return lat !== null && lng !== null ? [lat, lng] : null;
  }
  if (pt && typeof pt === 'object') {
    const lat = toFiniteNum(pt.lat ?? pt.latitude);
    const lng = toFiniteNum(pt.lng ?? pt.longitude);
    return lat !== null && lng !== null ? [lat, lng] : null;
  }
  return null;
}

function equirectDistanceKm(lat1, lng1, lat2, lng2) {
  const cosLat = Math.cos(((lat1 + lat2) / 2) * DEG_TO_RAD);
  const dx = (lng2 - lng1) * DEG_TO_RAD * EARTH_RADIUS_KM * cosLat;
  const dy = (lat2 - lat1) * DEG_TO_RAD * EARTH_RADIUS_KM;
  return Math.hypot(dx, dy);
}

function nearestPlaceName(point, places, maxKm) {
  if (!point || !Array.isArray(places) || places.length === 0) return null;
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < places.length; i += 1) {
    const p = places[i];
    if (!p) continue;
    const lat = toFiniteNum(p.latitude);
    const lng = toFiniteNum(p.longitude);
    if (lat === null || lng === null) continue;
    const d = equirectDistanceKm(point[0], point[1], lat, lng);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  if (best && bestDist <= maxKm) {
    return best.name || best.city || null;
  }
  return null;
}

function projectOntoRoute(positions, lat, lng) {
  if (!Array.isArray(positions) || positions.length < 2) return null;
  const pts = [];
  for (let i = 0; i < positions.length; i += 1) {
    const p = extractPoint(positions[i]);
    if (p) pts.push(p);
  }
  if (pts.length < 2) return null;

  const hasPos = lat !== null && lng !== null;
  let totalLen = 0;
  let bestDistSq = Infinity;
  let bestTravelled = 0;

  for (let i = 0; i < pts.length - 1; i += 1) {
    const [latA, lngA] = pts[i];
    const [latB, lngB] = pts[i + 1];
    const cosLat = Math.cos(((latA + latB) / 2) * DEG_TO_RAD);
    const bx = (lngB - lngA) * DEG_TO_RAD * EARTH_RADIUS_KM * cosLat;
    const by = (latB - latA) * DEG_TO_RAD * EARTH_RADIUS_KM;
    const segLenSq = bx * bx + by * by;
    const segLen = Math.sqrt(segLenSq);

    if (hasPos) {
      const px = (lng - lngA) * DEG_TO_RAD * EARTH_RADIUS_KM * cosLat;
      const py = (lat - latA) * DEG_TO_RAD * EARTH_RADIUS_KM;
      let t = 0;
      if (segLenSq > 0) {
        t = Math.max(0, Math.min(1, (px * bx + py * by) / segLenSq));
      }
      const dx = px - t * bx;
      const dy = py - t * by;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestTravelled = totalLen + t * segLen;
      }
    }

    totalLen += segLen;
  }

  if (totalLen <= 0) return null;

  return {
    firstPoint: pts[0],
    lastPoint: pts[pts.length - 1],
    totalLenKm: totalLen,
    rawPct: hasPos ? Math.max(0, Math.min(100, (bestTravelled / totalLen) * 100)) : null
  };
}

function formatRemainingHours(hours) {
  const n = toFiniteNum(hours);
  if (n === null) return null;
  if (n <= 0) return '0 dk kaldı';
  const totalMin = Math.round(n * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} dk kaldı`;
  if (m === 0) return `${h} sa kaldı`;
  return `${h} sa ${m} dk kaldı`;
}

function statusBadgeClass(status) {
  if (status === 'Bakımda') return 'badge badge-crit';
  if (status === 'Dinleniyor') return 'badge badge-warn';
  if (status === 'Boşta') return 'badge badge-ok';
  return 'badge badge-info';
}

function modeKeyFor(type) {
  if (type === 'PLANE') return 'plane';
  if (type === 'DRONE') return 'drone';
  if (type === 'VAN') return 'van';
  return 'truck';
}

function VehicleGlyph({ modeKey }) {
  if (modeKey === 'plane') {
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" />
      </svg>
    );
  }
  if (modeKey === 'drone') {
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="2" />
        <circle cx="5" cy="5" r="2.5" />
        <circle cx="19" cy="5" r="2.5" />
        <circle cx="5" cy="19" r="2.5" />
        <circle cx="19" cy="19" r="2.5" />
        <path d="M7 7l3 3M17 7l-3 3M7 17l3-3M17 17l-3-3" />
      </svg>
    );
  }
  if (modeKey === 'van') {
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M13 6v5a1 1 0 0 0 1 1h6.102a1 1 0 0 1 .712.298l.898.91a1 1 0 0 1 .288.702V17a1 1 0 0 1-1 1h-3" />
        <path d="M5 18H3a1 1 0 0 1-1-1V8a2 2 0 0 1 2-2h12c1.1 0 2.1.8 2.4 1.8l1.176 4.2" />
        <path d="M9 18h5" />
        <circle cx="16" cy="18" r="2" />
        <circle cx="7" cy="18" r="2" />
      </svg>
    );
  }
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" />
      <path d="M15 18H9" />
      <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14" />
      <circle cx="17" cy="18" r="2" />
      <circle cx="7" cy="18" r="2" />
    </svg>
  );
}

function SegmentedGauge({ label, pct, valueText }) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const filledCount = clamped === 0 ? 0 : Math.max(1, Math.min(10, Math.round(clamped / 10)));
  const toneClass = clamped < 15 ? 'is-crit' : clamped < 30 ? 'is-warn' : 'is-ok';
  const valTone = clamped < 15 ? 'is-crit' : clamped < 30 ? 'is-warn' : '';

  return (
    <div className="fol-gauge" aria-label={`${label}: ${valueText}`}>
      <div className="fol-gauge-head">
        <span className="fol-gauge-label">{label}</span>
        <span className={`fol-gauge-val${valTone ? ` ${valTone}` : ''}`}>{valueText}</span>
      </div>
      <div className="fol-cells" aria-hidden="true">
        {GAUGE_CELLS.map((cellIndex) => (
          <span
            key={cellIndex}
            className={`fol-cell${cellIndex < filledCount ? ` ${toneClass}` : ''}`}
          />
        ))}
      </div>
    </div>
  );
}

export function FollowMapController({ vehicleId, latitude, longitude, paused, resumeSeq, onPause }) {
  const map = useMap();
  const onPauseRef = useRef(onPause);
  const stateRef = useRef({
    vehicleId: null,
    lat: null,
    lng: null,
    resumeSeq: 0,
    wasPaused: false
  });

  useEffect(() => {
    onPauseRef.current = onPause;
  }, [onPause]);

  useEffect(() => {
    if (vehicleId == null) return undefined;
    const handleDragStart = () => {
      onPauseRef.current?.();
    };
    map.on('dragstart', handleDragStart);
    return () => {
      map.off('dragstart', handleDragStart);
    };
  }, [map, vehicleId]);

  const lat = toFiniteNum(latitude);
  const lng = toFiniteNum(longitude);

  useEffect(() => {
    if (vehicleId == null) {
      stateRef.current = {
        vehicleId: null,
        lat: null,
        lng: null,
        resumeSeq: 0,
        wasPaused: false
      };
      return;
    }

    if (paused) {
      stateRef.current.wasPaused = true;
      return;
    }

    if (lat === null || lng === null) return;

    const prev = stateRef.current;
    const isNewFollow = prev.vehicleId !== vehicleId;
    const isResume = prev.wasPaused || prev.resumeSeq !== resumeSeq;
    const posChanged = prev.lat !== lat || prev.lng !== lng;

    if (!isNewFollow && !isResume && !posChanged) return;

    stateRef.current = {
      vehicleId,
      lat,
      lng,
      resumeSeq,
      wasPaused: false
    };

    const reduced = prefersReducedMotion();
    if (isNewFollow) {
      const targetZoom = Math.max(map.getZoom(), 9);
      if (reduced) {
        map.setView([lat, lng], targetZoom, { animate: false });
      } else {
        map.flyTo([lat, lng], targetZoom, { duration: 0.75 });
      }
      return;
    }

    if (reduced) {
      map.setView([lat, lng], map.getZoom(), { animate: false });
    } else {
      map.panTo([lat, lng], { animate: true, duration: 0.8 });
    }
  }, [map, vehicleId, lat, lng, paused, resumeSeq]);

  return null;
}

export default function VehicleFollowBar({
  vehicle,
  route,
  warehouses,
  hubs,
  incident,
  paused,
  tripEnded,
  onResume,
  onClose
}) {
  const [driverHours, setDriverHours] = useState([]);
  const [progressCache, setProgressCache] = useState({
    vehicleId: null,
    positions: null,
    pct: null
  });

  const vehicleId = vehicle?.id ?? null;
  const vType = vehicle?.type || 'TRUCK';
  const isTruck = vType === 'TRUCK';
  const isRoad = vType === 'TRUCK' || vType === 'VAN';
  const modeKey = modeKeyFor(vType);

  // Escape tuşu takibi bırakır
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  // Kamyonlar için sürücü çalışma süreleri (/api/drivers/hours + driver_hours socket olayı)
  useEffect(() => {
    if (!isTruck) return undefined;
    const controller = new AbortController();
    const token = localStorage.getItem('token');
    fetch(`${API_URL}/api/drivers/hours`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: controller.signal
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((list) => {
        if (!controller.signal.aborted && Array.isArray(list)) {
          setDriverHours(list);
        }
      })
      .catch(() => {});

    const onDriverHours = (list) => {
      if (Array.isArray(list)) setDriverHours(list);
    };
    socket.on('driver_hours', onDriverHours);
    return () => {
      controller.abort();
      socket.off('driver_hours', onDriverHours);
    };
  }, [isTruck]);

  const lat = toFiniteNum(vehicle?.latitude);
  const lng = toFiniteNum(vehicle?.longitude);
  const positions = route?.positions ?? null;

  const projection = useMemo(
    () => projectOntoRoute(positions, lat, lng),
    [positions, lat, lng]
  );

  const sameTrack =
    progressCache.vehicleId === vehicleId && progressCache.positions === positions;
  const prevPct = sameTrack ? progressCache.pct : null;
  const rawPct = projection?.rawPct ?? null;

  let stabilizedPct = null;
  if (rawPct !== null) {
    if (prevPct !== null && rawPct < prevPct && prevPct - rawPct < 3) {
      stabilizedPct = prevPct;
    } else {
      stabilizedPct = rawPct;
    }
  }

  useEffect(() => {
    if (
      progressCache.vehicleId !== vehicleId ||
      progressCache.positions !== positions ||
      progressCache.pct !== stabilizedPct
    ) {
      setProgressCache({
        vehicleId,
        positions,
        pct: stabilizedPct
      });
    }
  }, [vehicleId, positions, stabilizedPct, progressCache]);

  const places = useMemo(
    () => [...(Array.isArray(warehouses) ? warehouses : []), ...(Array.isArray(hubs) ? hubs : [])],
    [warehouses, hubs]
  );

  const placeNameById = (id) => {
    if (id == null) return null;
    const match = places.find((p) => p && p.id != null && Number(p.id) === Number(id));
    return match ? (match.name || match.city || null) : null;
  };

  const deliveries = Array.isArray(vehicle?.deliveries) ? vehicle.deliveries : [];
  const activeDelivery =
    deliveries.find((d) => d && d.status === 'Yolda') ||
    deliveries.find(
      (d) =>
        d &&
        (d.status === 'Transferde' ||
          d.status === 'Dağıtımda' ||
          d.status === 'Depodan yüklüyor' ||
          d.status === 'Yükleniyor')
    ) ||
    null;

  const originName = projection
    ? nearestPlaceName(projection.firstPoint, places, ORIGIN_MATCH_KM) || 'Yol üstü'
    : null;

  let destinationName = '—';
  if (activeDelivery) {
    if (activeDelivery.isReturn) {
      const depot =
        placeNameById(activeDelivery.warehouseId) ||
        (projection ? nearestPlaceName(projection.lastPoint, places, ORIGIN_MATCH_KM) : null);
      destinationName = depot ? `Dönüş: ${depot}` : 'Dönüş';
    } else if (activeDelivery.customerId) {
      destinationName = 'Müşteri teslimatı';
    } else {
      destinationName =
        placeNameById(activeDelivery.warehouseId) ||
        (projection ? nearestPlaceName(projection.lastPoint, places, ORIGIN_MATCH_KM) : null) ||
        '—';
    }
  } else if (projection) {
    destinationName =
      nearestPlaceName(projection.lastPoint, places, ORIGIN_MATCH_KM) || '—';
  }

  const deliveryDistKm = toFiniteNum(activeDelivery?.distanceKm);
  const totalKm =
    deliveryDistKm !== null && deliveryDistKm > 0
      ? deliveryDistKm
      : projection
        ? projection.totalLenKm
        : null;

  const displayPct = stabilizedPct !== null ? Math.round(stabilizedPct) : null;
  const remainingKm =
    totalKm !== null && stabilizedPct !== null
      ? Math.max(0, Math.round(totalKm * (1 - stabilizedPct / 100)))
      : null;

  // Göstergeler: yalnızca kara araçları ve mevcut veriler
  const gauges = [];
  if (isRoad) {
    const fuelLiters = toFiniteNum(vehicle?.fuelLiters);
    const tankCapacityL = toFiniteNum(vehicle?.tankCapacityL);
    if (fuelLiters !== null && tankCapacityL !== null && tankCapacityL > 0) {
      const fuelPct = Math.max(0, Math.min(100, Math.round((fuelLiters / tankCapacityL) * 100)));
      gauges.push({
        key: 'fuel',
        label: 'Yakıt',
        pct: fuelPct,
        valueText: `%${fuelPct} · ${Math.round(fuelLiters).toLocaleString('tr-TR')} L`
      });
    }
  }

  if (isTruck) {
    const driverRow = driverHours.find(
      (row) => row && row.vehicleId != null && String(row.vehicleId) === String(vehicleId)
    );
    const remDailyH = toFiniteNum(driverRow?.remainingDailyH);
    if (remDailyH !== null) {
      const dailyPct = Math.max(0, Math.min(100, (Math.max(0, remDailyH) / 9) * 100));
      gauges.push({
        key: 'daily',
        label: 'Bugünkü sürüş',
        pct: dailyPct,
        valueText: formatRemainingHours(remDailyH)
      });
    }
    const remContH = toFiniteNum(driverRow?.remainingContinuousH);
    if (remContH !== null) {
      const contPct = Math.max(0, Math.min(100, (Math.max(0, remContH) / 4.5) * 100));
      gauges.push({
        key: 'break',
        label: 'Molaya kalan',
        pct: contPct,
        valueText: formatRemainingHours(remContH)
      });
    }
  }

  const incidentRemH = toFiniteNum(incident?.remainingH);
  const incidentRemMin =
    incidentRemH !== null ? Math.max(0, Math.ceil(incidentRemH * 60)) : null;
  const incidentCritical = incident?.type === 'ARIZA';

  return (
    <section
      className="fol-bar"
      aria-label={`Takip edilen araç: ${vehicle?.plate || ''}`}
      style={{ '--fol-mode': `var(--mode-${modeKey})` }}
    >
      <div className="fol-head">
        <div className="fol-identity">
          <Plate value={vehicle.plate} />
          <Mode type={vType} />
          <span className={statusBadgeClass(vehicle.status)}>{vehicle.status || '—'}</span>
          {tripEnded && (
            <span className="badge badge-ok" role="status">Sefer bitti</span>
          )}
        </div>
        <div className="fol-actions">
          {paused && !tripEnded && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={onResume}
            >
              Araca dön
            </button>
          )}
          <button
            type="button"
            className="fol-close"
            aria-label="Takibi bırak"
            onClick={onClose}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </div>

      {projection ? (
        <div className="fol-journey">
          <span className="fol-stop fol-stop-origin" title={originName}>
            {originName}
          </span>
          <div
            className="fol-track-wrap"
            role={displayPct !== null ? 'progressbar' : undefined}
            aria-label={displayPct !== null ? 'Sefer ilerlemesi' : undefined}
            aria-valuenow={displayPct !== null ? displayPct : undefined}
            aria-valuemin={displayPct !== null ? 0 : undefined}
            aria-valuemax={displayPct !== null ? 100 : undefined}
          >
            <div className="fol-track-rail">
              <span className="fol-track-end is-start" aria-hidden="true" />
              <span
                className="fol-track-fill"
                style={{ width: `${displayPct !== null ? displayPct : 0}%` }}
                aria-hidden="true"
              />
              <span className="fol-track-end is-end" aria-hidden="true" />
              {displayPct !== null && (
                <span
                  className="fol-marker"
                  style={{ left: `${displayPct}%` }}
                  aria-hidden="true"
                >
                  <VehicleGlyph modeKey={modeKey} />
                </span>
              )}
            </div>
          </div>
          <span className="fol-stop fol-stop-dest" title={destinationName}>
            {destinationName}
          </span>
          <div className="fol-progress-meta">
            <span className="fol-pct">{displayPct !== null ? `%${displayPct}` : '—'}</span>
            {remainingKm !== null && (
              <span className="fol-rem">Kalan {remainingKm.toLocaleString('tr-TR')} km</span>
            )}
          </div>
        </div>
      ) : (
        <div className="fol-journey-empty">
          {tripEnded ? 'Sefer bitti' : 'Rota bilgisi yok'}
        </div>
      )}

      {gauges.length > 0 && (
        <div className="fol-gauges">
          {gauges.map((g) => (
            <SegmentedGauge
              key={g.key}
              label={g.label}
              pct={g.pct}
              valueText={g.valueText}
            />
          ))}
        </div>
      )}

      {incident && (
        <div className="fol-incident" role="alert">
          <span className={incidentCritical ? 'badge badge-crit' : 'badge badge-warn'}>
            {incident.type || 'Olay'}
          </span>
          {incident.details && (
            <span className="fol-incident-text">{stripEmoji(incident.details)}</span>
          )}
          {incidentRemMin !== null && (
            <span className="fol-incident-rem">
              Kalan {incidentRemMin.toLocaleString('tr-TR')} dk
            </span>
          )}
        </div>
      )}
    </section>
  );
}
