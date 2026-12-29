import { memo, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { cssVar, MAP_TILES, vehicleIcon, warehouseIcon } from './ui';

const customerIcon = L.divIcon({
  html: '<div class="map-marker dl-approach-customer-marker"></div>',
  className: 'custom-icon',
  iconSize: [16, 16],
  iconAnchor: [8, 8]
});

function isFiniteNum(value) {
  return (
    value !== null &&
    value !== undefined &&
    value !== '' &&
    typeof value !== 'boolean' &&
    Number.isFinite(Number(value))
  );
}

function parseRoutePoints(yol) {
  if (!Array.isArray(yol)) return [];
  const points = [];
  for (let i = 0; i < yol.length; i += 1) {
    const pt = yol[i];
    if (Array.isArray(pt) && pt.length >= 2 && isFiniteNum(pt[0]) && isFiniteNum(pt[1])) {
      points.push([Number(pt[0]), Number(pt[1])]);
    }
  }
  return points;
}

export function getApproachRouteKey(yol) {
  const points = parseRoutePoints(yol);
  if (points.length === 0) return '';
  const first = points[0];
  const last = points[points.length - 1];
  return `${first[0]},${first[1]}|${last[0]},${last[1]}|${points.length}`;
}

export function estimateApproachKalanSim(anchor, now) {
  if (!anchor) return 0;
  const elapsedReal = Math.max(0, (now - anchor.anchorTime) / 1000);
  const speed = Number.isFinite(anchor.simSpeed) && anchor.simSpeed > 0 ? anchor.simSpeed : 0;
  return Math.max(0, anchor.anchorKalan - elapsedReal * speed);
}

export function reconcileApproachAnchor(prev, { routeKey, kalanSn, adimSn, simSpeed, receivedAt }) {
  const safeKalan = isFiniteNum(kalanSn) ? Math.max(0, Number(kalanSn)) : 0;
  const safeAdim = isFiniteNum(adimSn) && Number(adimSn) > 0 ? Number(adimSn) : 0;
  const safeSpeed = isFiniteNum(simSpeed) && Number(simSpeed) > 0 ? Number(simSpeed) : 0;
  const safeReceivedAt = isFiniteNum(receivedAt) ? Number(receivedAt) : performance.now();

  if (!prev || prev.routeKey !== routeKey) {
    return {
      routeKey,
      anchorKalan: safeKalan,
      anchorTime: safeReceivedAt,
      simSpeed: safeSpeed,
      lastReceivedAt: safeReceivedAt,
      lastServerKalan: safeKalan
    };
  }

  const responseChanged =
    safeReceivedAt !== prev.lastReceivedAt || safeKalan !== prev.lastServerKalan;

  if (!responseChanged) {
    if (safeSpeed === prev.simSpeed) return prev;
    const now = performance.now();
    const localNow = estimateApproachKalanSim(prev, now);
    return {
      ...prev,
      anchorKalan: localNow,
      anchorTime: now,
      simSpeed: safeSpeed
    };
  }

  const evalTime = Math.max(safeReceivedAt, prev.anchorTime);
  const localAtEval = estimateApproachKalanSim(prev, evalTime);
  const serverAtEval = Math.max(
    0,
    safeKalan - Math.max(0, (evalTime - safeReceivedAt) / 1000) * safeSpeed
  );
  const serverBehindSim = serverAtEval - localAtEval;

  if (serverBehindSim > 0 && safeAdim > 0 && serverBehindSim <= 1.5 * safeAdim) {
    return {
      routeKey,
      anchorKalan: localAtEval,
      anchorTime: evalTime,
      simSpeed: safeSpeed,
      lastReceivedAt: safeReceivedAt,
      lastServerKalan: safeKalan
    };
  }

  return {
    routeKey,
    anchorKalan: serverAtEval,
    anchorTime: evalTime,
    simSpeed: safeSpeed,
    lastReceivedAt: safeReceivedAt,
    lastServerKalan: safeKalan
  };
}

export function computeApproachRealSec(kalanSim, simSpeed) {
  if (!isFiniteNum(simSpeed) || Number(simSpeed) <= 0) return null;
  const kalan = isFiniteNum(kalanSim) ? Math.max(0, Number(kalanSim)) : 0;
  return Math.ceil(kalan / Number(simSpeed));
}

function formatCountdown(realSec) {
  if (realSec === null) return 'Saat durdu';
  if (realSec < 60) return `Varışa ${realSec} sn`;
  const min = Math.floor(realSec / 60);
  const sec = realSec % 60;
  return sec === 0 ? `Varışa ${min} dk` : `Varışa ${min} dk ${sec} sn`;
}

function computeRouteState(points, kalanSim, adimSn) {
  const n = points.length;
  if (n === 0) return null;
  if (n === 1) {
    return {
      position: points[0],
      flown: [points[0]],
      remaining: [points[0]]
    };
  }

  const maxIdx = n - 1;
  const safeAdim = isFiniteNum(adimSn) && Number(adimSn) > 0 ? Number(adimSn) : 0;
  const rawIdx = safeAdim > 0 ? maxIdx - Math.max(0, kalanSim) / safeAdim : maxIdx;
  const idx = Math.max(0, Math.min(maxIdx, rawIdx));
  const seg = Math.floor(idx);

  if (seg >= maxIdx) {
    return {
      position: points[maxIdx],
      flown: points,
      remaining: [points[maxIdx]]
    };
  }

  const frac = idx - seg;
  const p0 = points[seg];
  const p1 = points[seg + 1];
  const pos = [
    p0[0] + (p1[0] - p0[0]) * frac,
    p0[1] + (p1[1] - p0[1]) * frac
  ];

  const flown = points.slice(0, seg + 1);
  if (frac > 0) flown.push(pos);

  const remaining = [pos, ...points.slice(seg + 1)];

  return { position: pos, flown, remaining };
}

function ApproachMapLayer({
  points,
  initialKalanSn,
  adimSn,
  motionRef,
  applyNowRef,
  homeName,
  customerName
}) {
  const map = useMap();
  const droneMarkerRef = useRef(null);
  const flownLineRef = useRef(null);
  const remainingLineRef = useRef(null);
  const lastKalanRef = useRef(null);
  const adimRef = useRef(adimSn);

  const [initialBundle] = useState(() => ({
    points,
    geometry: computeRouteState(points, initialKalanSn, adimSn)
  }));

  useEffect(() => {
    adimRef.current = adimSn;
  }, [adimSn]);

  // Uçuş başına bir kez haritayı rotaya sığdır (kullanıcı yakınlaştırıp kaydırabilsin)
  useEffect(() => {
    const pts = initialBundle.points;
    if (!pts.length) return;
    map.invalidateSize(false);
    if (pts.length === 1) {
      map.setView(pts[0], 14, { animate: false });
    } else {
      map.fitBounds(pts, {
        paddingTopLeft: [40, 120],
        paddingBottomRight: [40, 40],
        maxZoom: 15,
        animate: false
      });
    }
  }, [map, initialBundle]);

  // Drone işaretini ve çizgileri Leaflet ref üzerinden pürüzsüz yürüt
  useEffect(() => {
    const pts = initialBundle.points;
    if (!pts.length) return undefined;

    const mediaQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let rafId = null;
    let intervalId = null;
    let stopped = false;

    const updateNow = (force = false) => {
      const anchor = motionRef.current;
      if (!anchor) return;
      const kalan = estimateApproachKalanSim(anchor, performance.now());
      if (!force && lastKalanRef.current !== null && Math.abs(kalan - lastKalanRef.current) < 1e-6) {
        return;
      }
      lastKalanRef.current = kalan;
      const next = computeRouteState(pts, kalan, adimRef.current);
      if (!next) return;
      droneMarkerRef.current?.setLatLng(next.position);
      flownLineRef.current?.setLatLngs(next.flown);
      remainingLineRef.current?.setLatLngs(next.remaining);
    };

    applyNowRef.current = updateNow;

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const startLoop = () => {
      stopLoop();
      if (stopped) return;
      updateNow(true);
      if (mediaQuery?.matches) {
        intervalId = setInterval(() => updateNow(false), 1000);
      } else {
        const tick = () => {
          if (stopped) return;
          updateNow(false);
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      }
    };

    startLoop();
    mediaQuery?.addEventListener?.('change', startLoop);

    return () => {
      stopped = true;
      stopLoop();
      mediaQuery?.removeEventListener?.('change', startLoop);
      if (applyNowRef.current === updateNow) {
        applyNowRef.current = null;
      }
    };
  }, [initialBundle, motionRef, applyNowRef]);

  const droneColor = cssVar('--mode-drone') || '#d0714f';
  const flownPathOptions = useMemo(
    () => ({ color: droneColor, weight: 3.5, opacity: 0.95 }),
    [droneColor]
  );
  const remainingPathOptions = useMemo(
    () => ({ color: droneColor, weight: 2.5, opacity: 0.65, dashArray: '6 8' }),
    [droneColor]
  );

  const depotPos = initialBundle.points[0];
  const customerPos = initialBundle.points[initialBundle.points.length - 1];
  const depotLabel = homeName || 'Depo';
  const customerLabel = customerName && customerName !== '—' ? customerName : 'Müşteri';
  const depotIcon = useMemo(() => warehouseIcon(depotLabel), [depotLabel]);
  const droneIcon = useMemo(() => vehicleIcon({ type: 'DRONE', status: 'Yolda' }), []);

  if (!initialBundle.geometry) return null;

  return (
    <>
      <Polyline
        ref={remainingLineRef}
        positions={initialBundle.geometry.remaining}
        pathOptions={remainingPathOptions}
      />
      <Polyline
        ref={flownLineRef}
        positions={initialBundle.geometry.flown}
        pathOptions={flownPathOptions}
      />
      <Marker position={depotPos} icon={depotIcon}>
        <Tooltip direction="top">{depotLabel}</Tooltip>
      </Marker>
      <Marker position={customerPos} icon={customerIcon}>
        <Tooltip direction="top">{customerLabel}</Tooltip>
      </Marker>
      <Marker
        ref={droneMarkerRef}
        position={initialBundle.geometry.position}
        icon={droneIcon}
        zIndexOffset={200}
      >
        <Tooltip direction="top">Drone</Tooltip>
      </Marker>
    </>
  );
}

function ApproachOverlay({ motionRef, initialKalanSn, simSpeed, syncSeq }) {
  const [realSec, setRealSec] = useState(() => computeApproachRealSec(initialKalanSn, simSpeed));

  useEffect(() => {
    const refresh = () => {
      const anchor = motionRef.current;
      const kalan = anchor ? estimateApproachKalanSim(anchor, performance.now()) : initialKalanSn;
      setRealSec(computeApproachRealSec(kalan, simSpeed));
    };

    refresh();
    if (!isFiniteNum(simSpeed) || Number(simSpeed) <= 0) {
      return undefined;
    }
    const id = setInterval(refresh, 1000);
    return () => clearInterval(id);
  }, [motionRef, initialKalanSn, simSpeed, syncSeq]);

  const etaText = formatCountdown(realSec);
  const showSpeedTip = Number(simSpeed) === 1 && realSec !== null && realSec > 60;

  return (
    <div className="dl-approach-overlay" role="region" aria-label="Drone yaklaşma durumu">
      <div className="dl-approach-card">
        <strong className="dl-approach-title">Drone mahalleye uçuyor</strong>
        <span className="dl-approach-eta" aria-live="off">
          {etaText}
        </span>
        <span className="dl-approach-note">Drone varınca 3B görüntü kendiliğinden başlar.</span>
        {showSpeedTip ? (
          <span className="dl-approach-tip">
            Beklemek istemezsen üstteki saatten hızı 10x yapabilirsin.
          </span>
        ) : null}
      </div>
    </div>
  );
}

function DroneApproachMap({ yaklasma, simSpeed, receivedAt, customerName, homeName }) {
  const points = useMemo(() => parseRoutePoints(yaklasma?.yol), [yaklasma?.yol]);
  const routeKey = useMemo(() => {
    if (points.length === 0) return '';
    const first = points[0];
    const last = points[points.length - 1];
    return `${first[0]},${first[1]}|${last[0]},${last[1]}|${points.length}`;
  }, [points]);

  const kalanSn = isFiniteNum(yaklasma?.kalanSn) ? Math.max(0, Number(yaklasma.kalanSn)) : 0;
  const adimSn = isFiniteNum(yaklasma?.adimSn) && Number(yaklasma.adimSn) > 0 ? Number(yaklasma.adimSn) : 0;

  const motionRef = useRef(null);
  const applyNowRef = useRef(null);
  const [syncSeq, setSyncSeq] = useState(0);

  useEffect(() => {
    if (!routeKey) {
      motionRef.current = null;
      return;
    }
    motionRef.current = reconcileApproachAnchor(motionRef.current, {
      routeKey,
      kalanSn,
      adimSn,
      simSpeed,
      receivedAt
    });
    applyNowRef.current?.(true);
    setSyncSeq((n) => n + 1);
  }, [routeKey, kalanSn, adimSn, simSpeed, receivedAt]);

  if (points.length === 0) return null;

  return (
    <div className="dl-approach">
      <MapContainer
        center={points[0]}
        zoom={13}
        scrollWheelZoom={true}
        attributionControl={false}
      >
        <TileLayer url={MAP_TILES} />
        <ApproachMapLayer
          key={routeKey}
          points={points}
          initialKalanSn={kalanSn}
          adimSn={adimSn}
          motionRef={motionRef}
          applyNowRef={applyNowRef}
          homeName={homeName}
          customerName={customerName}
        />
      </MapContainer>
      <ApproachOverlay
        motionRef={motionRef}
        initialKalanSn={kalanSn}
        simSpeed={simSpeed}
        syncSeq={syncSeq}
      />
    </div>
  );
}

export default memo(DroneApproachMap);
