import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { API_URL } from '../config';
import { socket } from '../socket';
import { Container, Truck, Van } from 'lucide-react';
import { PageHeader, EmptyState, Skeleton, Plate, Mode } from './ui';
import UnloadPlayer from './UnloadPlayer';

const palette = ['#3b8bf5', '#2eb872', '#f0a030', '#9d8cf2', '#e0659a', '#22b8cf'];
const UNLOAD_ANIM_MS = 1200;

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });
const getJson = (path) => fetch(`${API_URL}${path}`, { headers: auth() }).then(r => r.ok ? r.json() : null).catch(() => null);
const isRoadVehicle = (v) => Boolean(v && (v.type === 'TRUCK' || v.type === 'VAN'));
const activeRoadVehicle = (v) => isRoadVehicle(v) && (v.deliveries || []).some(d => d.status === 'Yolda' || d.status === 'Sırada');
const TYPE_FILTERS = [
  { key: 'ALL', label: 'Tümü' },
  { key: 'TRUCK', label: 'Kamyon' },
  { key: 'VAN', label: 'Transit' }
];
const parsePercent = (value) => { const parsed = parseFloat(String(value ?? '').replace('%', '').replace(',', '.')); return Number.isFinite(parsed) ? parsed : 0; };
const stopColor = (stopNumber) => {
  const n = Number(stopNumber);
  return palette[Number.isFinite(n) && n >= 1 ? (n - 1) % palette.length : 0];
};
const planStopsSignature = (p) => {
  if (!p) return '';
  const vid = p.vehicle?.id ?? '';
  const placedList = Array.isArray(p.packing?.placedItems) ? p.packing.placedItems : [];
  const counts = {};
  for (const item of placedList) {
    const raw = item?.destinationStop;
    const k = raw != null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : 1;
    counts[k] = (counts[k] || 0) + 1;
  }
  const stopList = Array.isArray(p.stops) ? p.stops : [];
  const sig = stopList
    .map(s => {
      const rawStop = s?.stop;
      const stopKey = rawStop != null && rawStop !== '' && Number.isFinite(Number(rawStop)) ? Number(rawStop) : null;
      const boxCount = stopKey !== null ? (counts[stopKey] ?? 0) : 0;
      return `${s?.deliveryId ?? ''}:${stopKey ?? ''}:${s?.isPickup ? 'p' : 'd'}:${s?.isReturn ? 'r' : 'f'}:${boxCount}`;
    })
    .sort()
    .join('|');
  return `${vid}#${sig}`;
};
const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const formatClock = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
};

const formatTemp = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
};

const formatLimit = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
};

function ColdChainCard({ coldChain, isAdmin, faultBusy, faultError, onToggleFault }) {
  const minC = Number.isFinite(Number(coldChain.minC)) ? Number(coldChain.minC) : 2;
  const maxC = Number.isFinite(Number(coldChain.maxC)) ? Number(coldChain.maxC) : 8;
  const setpointC = Number.isFinite(Number(coldChain.setpointC)) ? Number(coldChain.setpointC) : 4;
  const tempC = Number(coldChain.tempC);
  const isAlarm = coldChain.alarm != null
    ? Boolean(coldChain.alarm)
    : (Number.isFinite(tempC) && (tempC < minC || tempC > maxC));

  const series = (Array.isArray(coldChain.history) ? coldChain.history : [])
    .slice(-60)
    .map(pt => ({ t: pt?.t, tempC: Number(pt?.tempC) }))
    .filter(pt => Number.isFinite(pt.tempC));
  if (series.length === 0 && Number.isFinite(tempC)) {
    series.push({ t: Date.now(), tempC });
  }

  const W = 420;
  const H = 96;
  const padL = 34;
  const padR = 10;
  const padT = 10;
  const padB = 12;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const temps = series.map(p => p.tempC);
  const dataMin = temps.length > 0 ? Math.min(...temps) : minC;
  const dataMax = temps.length > 0 ? Math.max(...temps) : maxC;
  const yMin = Math.floor(Math.min(minC - 2, dataMin - 0.5));
  const yMax = Math.ceil(Math.max(maxC + 2, dataMax + 0.5));
  const span = Math.max(4, yMax - yMin);
  const yFor = (val) => padT + ((yMax - val) / span) * plotH;
  const xFor = (idx) => (series.length <= 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW);
  const yMaxLine = yFor(maxC);
  const yMinLine = yFor(minC);
  const linePoints = series.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.tempC).toFixed(1)}`).join(' ');
  const lastPt = series[series.length - 1];
  const lineColor = isAlarm ? 'var(--crit)' : 'var(--accent)';

  return (
    <section
      className="panel"
      style={{
        marginTop: 16,
        borderColor: isAlarm ? 'var(--crit)' : undefined
      }}
    >
      <div className="panel-header" style={{ flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2>Soğuk zincir</h2>
          <span className={`badge ${isAlarm ? 'badge-crit' : 'badge-ok'}`}>
            {isAlarm ? 'Sınır aşıldı' : 'Sınırda'}
          </span>
        </div>
        <button
          type="button"
          className={`btn btn-sm ${coldChain.fault ? '' : 'btn-danger'}`}
          disabled={!isAdmin || faultBusy}
          onClick={onToggleFault}
          title={!isAdmin ? 'Yalnızca yönetici kullanabilir' : undefined}
        >
          {coldChain.fault ? 'Arızayı gider' : 'Soğutma arızası simüle et'}
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
        <div style={{ flex: '0 0 auto', minWidth: 180 }}>
          <div
            style={{
              fontSize: 30,
              fontWeight: 600,
              lineHeight: 1.15,
              letterSpacing: '-0.02em',
              color: isAlarm ? 'var(--crit)' : 'var(--text-1)',
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            {formatTemp(coldChain.tempC)} °C
          </div>
          <div className="panel-sub" style={{ marginTop: 6 }}>
            Hedef {formatLimit(setpointC)} °C · sınır {formatLimit(minC)}–{formatLimit(maxC)} °C
          </div>
          {coldChain.fault && (
            <div style={{ fontSize: 12, color: 'var(--crit)', marginTop: 4 }}>
              Soğutma ünitesi arızalı
            </div>
          )}
          {faultError && (
            <div style={{ fontSize: 12, color: 'var(--crit)', marginTop: 4 }}>
              {faultError}
            </div>
          )}
        </div>

        <div style={{ flex: '1 1 260px', minWidth: 0, background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px' }}>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Son sıcaklık ölçümleri grafiği" style={{ display: 'block', width: '100%', height: 96 }}>
            <rect x={padL} y={padT} width={plotW} height={Math.max(0, yMaxLine - padT)} style={{ fill: 'var(--crit)', opacity: 0.1 }} />
            <rect x={padL} y={yMinLine} width={plotW} height={Math.max(0, padT + plotH - yMinLine)} style={{ fill: 'var(--crit)', opacity: 0.1 }} />
            <rect x={padL} y={padT} width={plotW} height={plotH} fill="none" style={{ stroke: 'var(--line)' }} strokeWidth="1" />
            <line x1={padL} y1={yMaxLine} x2={padL + plotW} y2={yMaxLine} style={{ stroke: 'var(--crit)', opacity: 0.65 }} strokeWidth="1" strokeDasharray="4 3" />
            <line x1={padL} y1={yMinLine} x2={padL + plotW} y2={yMinLine} style={{ stroke: 'var(--crit)', opacity: 0.65 }} strokeWidth="1" strokeDasharray="4 3" />
            <text x={padL - 5} y={yMaxLine + 3} textAnchor="end" fontSize="10" style={{ fill: 'var(--text-3)' }}>{formatLimit(maxC)}°</text>
            <text x={padL - 5} y={yMinLine + 3} textAnchor="end" fontSize="10" style={{ fill: 'var(--text-3)' }}>{formatLimit(minC)}°</text>
            {series.length > 1 && (
              <polyline fill="none" points={linePoints} style={{ stroke: lineColor }} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            )}
            {lastPt && (
              <circle cx={xFor(series.length - 1)} cy={yFor(lastPt.tempC)} r="3.2" style={{ fill: lineColor }} />
            )}
          </svg>
          <div className="muted" style={{ fontSize: 11, textAlign: 'right', marginTop: 2 }}>
            Son {series.length} ölçüm
          </div>
        </div>
      </div>
    </section>
  );
}

function IsoTrailer({ packing, boxDims, vehicleType = 'TRUCK', selectedStop, unloadingStops = [] }) {
  const placed = packing?.placedItems || [];
  const isVan = vehicleType === 'VAN';
  const box = boxDims || packing?.box || packing?.cargoBox || null;
  const defaultL = isVan ? 340 : 1360;
  const defaultW = isVan ? 175 : 245;
  const defaultH = isVan ? 185 : 270;
  const readDim = (...vals) => {
    for (const v of vals) {
      if (v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v)) && Number(v) > 0) {
        return Number(v);
      }
    }
    return null;
  };
  const L = readDim(packing?.lengthCm, box?.lengthCm, packing?.trailerLength, packing?.length) || defaultL;
  const W = readDim(packing?.widthCm, box?.widthCm, packing?.trailerWidth, packing?.width) || defaultW;
  const H = readDim(packing?.heightCm, box?.heightCm, packing?.trailerHeight, packing?.height) || defaultH;

  // Transit için entegre burun/ön cam, kamyon için ayrı çekici kabini silueti
  const cabLen = isVan ? L * 0.28 : L * 0.16;
  const cabGap = isVan ? 0 : L * 0.04;
  const hoodX = -(cabGap + cabLen);
  const windX = -(cabGap + cabLen * 0.56);
  const cabBackX = -cabGap;
  const cabH = isVan ? H * 0.92 : H * 0.88;
  const hoodH = isVan ? H * 0.44 : H * 0.48;

  const cos30 = Math.cos(Math.PI / 6), sin30 = Math.sin(Math.PI / 6);
  const rawProject = (x, y, z) => ({ sx: (x - y) * cos30, sy: (x + y) * sin30 - z });
  const corners = [
    [hoodX, 0, 0], [hoodX, W, 0], [hoodX, 0, cabH], [hoodX, W, cabH],
    [0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0],
    [0, 0, H], [L, 0, H], [L, W, H], [0, W, H]
  ].map(([x, y, z]) => rawProject(x, y, z));
  const minX = Math.min(...corners.map(p => p.sx)), maxX = Math.max(...corners.map(p => p.sx));
  const minY = Math.min(...corners.map(p => p.sy)), maxY = Math.max(...corners.map(p => p.sy));
  const pad = Math.max(maxX - minX, maxY - minY) * 0.06, scale = 0.9;
  const viewMinX = minX * scale - pad, viewMinY = minY * scale - pad;
  const viewWidth = (maxX - minX) * scale + pad * 2, viewHeight = (maxY - minY) * scale + pad * 2;
  const project = (x, y, z) => { const p = rawProject(x, y, z); return { sx: p.sx * scale - viewMinX, sy: p.sy * scale - viewMinY }; };
  const poly = (points) => points.map(p => `${p.sx},${p.sy}`).join(' ');
  const trailerEdges = [[[0, 0, 0], [L, 0, 0]], [[L, 0, 0], [L, W, 0]], [[L, W, 0], [0, W, 0]], [[0, W, 0], [0, 0, 0]], [[0, 0, H], [L, 0, H]], [[L, 0, H], [L, W, H]], [[L, W, H], [0, W, H]], [[0, W, H], [0, 0, H]], [[0, 0, 0], [0, 0, H]], [[L, 0, 0], [L, 0, H]], [[L, W, 0], [L, W, H]], [[0, W, 0], [0, W, H]]];
  const hiddenEdges = new Set([0, 3, 7]);
  const ordered = [...placed].sort((a, b) => ((Number(a.posX) || 0) + (Number(a.posY) || 0) + (Number(a.posZ) || 0)) - ((Number(b.posX) || 0) + (Number(b.posY) || 0) + (Number(b.posZ) || 0)));
  const shade = (hex, amount) => { const value = String(hex).replace('#', ''), rgb = value.length === 3 ? value.split('').map(c => c + c) : [value.slice(0, 2), value.slice(2, 4), value.slice(4, 6)]; return `#${rgb.map(c => Math.max(0, Math.min(255, Math.round(parseInt(c, 16) * amount))).toString(16).padStart(2, '0')).join('')}`; };

  const unloadingSet = new Set(unloadingStops.map(Number));
  const reducedMotion = prefersReducedMotion();
  const exitDist = L * 0.26;
  const exitDx = exitDist * cos30 * scale;
  const exitDy = exitDist * sin30 * scale;
  const hasColdItems = placed.some(item => item.requiresCold);

  return (
    <div style={{ overflowX: 'auto', background: 'var(--surface-2)', borderRadius: 8, padding: '8px 4px' }}>
      <svg viewBox={`0 0 ${viewWidth} ${viewHeight}`} role="img" aria-label={isVan ? 'İzometrik araç yükü' : 'İzometrik dorse yükü'} style={{ display: 'block', width: '100%', minWidth: 520, height: 400 }}>
        {isVan ? (
          <g fill="none" strokeWidth="1.3">
            <polygon
              points={poly([project(cabBackX, 0, 0), project(hoodX, 0, 0), project(hoodX, 0, hoodH), project(windX, 0, hoodH * 1.12), project(cabBackX, 0, cabH)])}
              style={{ fill: 'var(--surface-3, var(--surface))', stroke: 'var(--line-strong)', opacity: 0.7 }}
            />
            <polygon
              points={poly([project(cabBackX, 0, cabH), project(cabBackX, W, cabH), project(windX, W, hoodH * 1.12), project(windX, 0, hoodH * 1.12)])}
              style={{ fill: 'var(--accent-soft)', stroke: 'var(--line-strong)', opacity: 0.85 }}
            />
            <polygon
              points={poly([project(windX, 0, hoodH * 1.12), project(windX, W, hoodH * 1.12), project(hoodX, W, hoodH), project(hoodX, 0, hoodH)])}
              style={{ fill: 'var(--surface-3, var(--surface))', stroke: 'var(--line-strong)', opacity: 0.8 }}
            />
            <polygon
              points={poly([project(hoodX, 0, 0), project(hoodX, W, 0), project(hoodX, W, hoodH), project(hoodX, 0, hoodH)])}
              style={{ fill: 'var(--surface-3, var(--surface))', stroke: 'var(--line-strong)', opacity: 0.6 }}
            />
            <polygon
              points={poly([project(cabBackX, W, 0), project(hoodX, W, 0), project(hoodX, W, hoodH), project(windX, W, hoodH * 1.12), project(cabBackX, W, cabH)])}
              style={{ fill: 'none', stroke: 'var(--line)', opacity: 0.65 }}
              strokeDasharray="4 4"
            />
          </g>
        ) : (
          <g fill="none" strokeWidth="1.2">
            <polygon
              points={poly([project(cabBackX, 0, 0), project(hoodX, 0, 0), project(hoodX, 0, cabH), project(cabBackX, 0, cabH)])}
              style={{ fill: 'var(--surface-3, var(--surface))', stroke: 'var(--line-strong)', opacity: 0.55 }}
            />
            <polygon
              points={poly([project(cabBackX, 0, cabH), project(cabBackX, W, cabH), project(hoodX, W, cabH), project(hoodX, 0, cabH)])}
              style={{ fill: 'var(--surface-3, var(--surface))', stroke: 'var(--line-strong)', opacity: 0.7 }}
            />
            <polygon
              points={poly([project(hoodX, 0, 0), project(hoodX, W, 0), project(hoodX, W, cabH), project(hoodX, 0, cabH)])}
              style={{ fill: 'var(--surface-3, var(--surface))', stroke: 'var(--line-strong)', opacity: 0.45 }}
            />
          </g>
        )}
        <polygon points={poly([project(0, 0, 0), project(L, 0, 0), project(L, W, 0), project(0, W, 0)])} style={{ fill: 'var(--surface-2)', stroke: 'none' }} />
        <polygon points={poly([project(0, 0, 0), project(0, W, 0), project(0, W, H), project(0, 0, H)])} style={{ fill: 'var(--surface-3, var(--surface))', stroke: 'none', opacity: 0.72 }} />
        <g fill="none" strokeWidth="1.4">
          {trailerEdges.map(([a, b], i) => {
            const p1 = project(...a), p2 = project(...b);
            return <line key={i} x1={p1.sx} y1={p1.sy} x2={p2.sx} y2={p2.sy} style={{ stroke: hiddenEdges.has(i) ? 'var(--line)' : 'var(--line-strong)', opacity: hiddenEdges.has(i) ? 0.7 : 0.95 }} strokeDasharray={hiddenEdges.has(i) ? '5 4' : undefined} />;
          })}
        </g>
        <text x={project(hoodX / 2, W / 2, H + 40).sx} y={project(hoodX / 2, W / 2, H + 40).sy} style={{ fill: 'var(--text-2)' }} fontSize={viewWidth / 55} fontWeight="600" textAnchor="middle">{isVan ? 'Ön kabin' : 'Kabin'}</text>
        <text x={project(L, W / 2, H + 40).sx} y={project(L, W / 2, H + 40).sy} style={{ fill: 'var(--text-2)' }} fontSize={viewWidth / 55} fontWeight="600" textAnchor="middle">Kapı</text>
        {ordered.map((item, index) => {
          const x = Number(item.posX) || 0, y = Number(item.posY) || 0, z = Number(item.posZ) || 0;
          const l = Number(item.dimL) || 50, w = Number(item.dimW) || 40, h = Number(item.dimH) || 30;
          const p000 = project(x, y, z), p100 = project(x + l, y, z), p110 = project(x + l, y + w, z);
          const p001 = project(x, y, z + h), p101 = project(x + l, y, z + h), p011 = project(x, y + w, z + h), p111 = project(x + l, y + w, z + h);
          const stop = Number(item.destinationStop) || 1;
          const color = stopColor(stop);
          const faded = selectedStop && stop !== Number(selectedStop);
          const isUnloading = unloadingSet.has(stop);
          const isCold = Boolean(item.requiresCold);
          const stroke = item.isFragile ? 'var(--warn)' : isCold ? 'var(--mode-plane)' : 'rgba(0,0,0,.35)';
          const boxOpacity = isUnloading ? 0 : (faded ? 0.12 : 1);
          const topCx = (p001.sx + p101.sx + p111.sx + p011.sx) / 4;
          const topCy = (p001.sy + p101.sy + p111.sy + p011.sy) / 4;
          return (
            <g
              key={item.boxId || `${item.id || 'koli'}-${stop}-${index}`}
              style={{
                stroke,
                opacity: boxOpacity,
                transform: isUnloading && !reducedMotion ? `translate(${exitDx}px, ${exitDy}px)` : 'translate(0px, 0px)',
                transition: reducedMotion ? 'none' : 'transform 1.15s cubic-bezier(0.4, 0, 0.2, 1), opacity 1.15s ease-out'
              }}
              strokeWidth={item.isFragile ? 1.8 : isCold ? 1.4 : 1}
              strokeDasharray={item.isFragile ? '4 3' : undefined}
            >
              <title>{`Koli ${index + 1} · ${item.name || 'Koli'} · Durak ${stop} · ${Number(item.weightKg || 0).toFixed(1)} kg · ${item.isFragile ? 'Kırılgan' : 'Kırılgan değil'}${isCold ? ' · Soğuk zincir' : ''}`}</title>
              <polygon points={poly([p001, p101, p111, p011])} style={{ fill: shade(color, 1) }} />
              <polygon points={poly([p000, p100, p101, p001])} style={{ fill: shade(color, 0.8) }} />
              <polygon points={poly([p100, p110, p111, p101])} style={{ fill: shade(color, 0.62) }} />
              {isCold && (
                <circle
                  cx={topCx}
                  cy={topCy}
                  r={Math.max(2.5, viewWidth / 220)}
                  style={{ fill: 'var(--mode-plane)', stroke: 'var(--surface)' }}
                  strokeWidth="1"
                  strokeDasharray="none"
                />
              )}
            </g>
          );
        })}
      </svg>
      <div className="muted" style={{ textAlign: 'center', fontSize: 12 }}>
        İzometrik görünüm · {Math.round(L)} × {Math.round(W)} × {Math.round(H)} cm · kabinden kapıya doğru yükleme ekseni{hasColdItems ? ' · turkuaz nokta: soğuk ürün' : ''}
      </div>
    </div>
  );
}

function StopTimeline({ completedStops, stops, stopCounts, selectedStop, onSelectStop, unloadingStops }) {
  const unloadingSet = useMemo(() => new Set(unloadingStops.map(Number)), [unloadingStops]);
  const sortedCompleted = useMemo(
    () => [...completedStops].sort((a, b) => Number(a.stop || 0) - Number(b.stop || 0)),
    [completedStops]
  );
  const sortedStops = useMemo(
    () => [...stops].sort((a, b) => Number(a.stop || 0) - Number(b.stop || 0)),
    [stops]
  );
  const totalCount = sortedCompleted.length + sortedStops.length;
  if (totalCount === 0) return null;

  let rowIndex = 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {sortedCompleted.map((s, idx) => {
        const currentIdx = rowIndex++;
        const isLast = currentIdx === totalCount - 1;
        const stopNum = Number(s.stop) || 1;
        const color = stopColor(stopNum);
        const clock = formatClock(s.arrivedAt);
        const boxes = Number(s.boxCount || 0);
        return (
          <div
            key={`done-${s.deliveryId ?? stopNum}-${idx}`}
            style={{ display: 'grid', gridTemplateColumns: '20px minmax(0, 1fr)', gap: 10, alignItems: 'stretch' }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: 12 }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: color, opacity: 0.45, flexShrink: 0 }} />
              {!isLast && <span style={{ width: 2, flex: 1, minHeight: 16, background: 'var(--line)', marginTop: 4 }} />}
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                padding: '8px 12px',
                borderRadius: 6,
                border: '1px solid var(--line)',
                background: 'var(--surface-2)',
                opacity: 0.62
              }}
            >
              <div style={{ minWidth: 0, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>
                  <span style={{ color, fontWeight: 600 }}>{stopNum}.</span> durak
                </span>
                {s.isPickup && (
                  <span className="badge badge-warn" style={{ height: 18, padding: '0 6px', fontSize: 11 }}>
                    Alım
                  </span>
                )}
                {s.customerName && (
                  <span className="badge badge-info" style={{ height: 18, padding: '0 6px', fontSize: 11 }}>
                    Müşteri
                  </span>
                )}
                <span>· {s.customerName || s.warehouseName}</span>
                {boxes > 0 ? (
                  <span className="muted">· {boxes} koli</span>
                ) : s.isPickup ? (
                  <span className="muted">· iade alımı</span>
                ) : null}
              </div>
              <span className="badge badge-ok">
                {clock
                  ? `${s.isPickup ? 'Alındı' : 'Boşaltıldı'} · ${clock}`
                  : (s.isPickup ? 'Alındı' : 'Boşaltıldı')}
              </span>
            </div>
          </div>
        );
      })}

      {sortedStops.map((s, idx) => {
        const currentIdx = rowIndex++;
        const isLast = currentIdx === totalCount - 1;
        const stopNum = Number(s.stop) || 1;
        const color = stopColor(stopNum);
        const isCurrent = s.status === 'Yolda';
        const isUnloading = unloadingSet.has(stopNum);
        const isSelected = Number(selectedStop) === stopNum;
        const boxes = stopCounts[stopNum] ?? Number(s.boxCount || 0);

        return (
          <div
            key={`stop-${s.deliveryId ?? stopNum}-${idx}`}
            style={{ display: 'grid', gridTemplateColumns: '20px minmax(0, 1fr)', gap: 10, alignItems: 'stretch' }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: 12 }}>
              <span
                style={{
                  width: isCurrent ? 12 : 10,
                  height: isCurrent ? 12 : 10,
                  borderRadius: '50%',
                  background: isCurrent ? color : 'var(--surface)',
                  border: `2px solid ${color}`,
                  boxShadow: isCurrent ? '0 0 0 3px var(--accent-soft)' : 'none',
                  flexShrink: 0
                }}
              />
              {!isLast && <span style={{ width: 2, flex: 1, minHeight: 16, background: 'var(--line)', marginTop: 4 }} />}
            </div>
            <button
              type="button"
              className={`btn btn-sm ${isSelected ? 'is-active' : ''}`}
              onClick={() => onSelectStop(isSelected ? null : stopNum)}
              style={{
                display: 'flex',
                width: '100%',
                height: 'auto',
                minHeight: 38,
                padding: '8px 12px',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                textAlign: 'left',
                borderColor: isSelected ? 'var(--accent)' : isCurrent ? color : 'var(--line-strong)',
                background: isSelected ? 'var(--accent-soft)' : isCurrent ? 'var(--surface-2)' : 'var(--surface)',
                opacity: isUnloading ? 0.55 : 1
              }}
            >
              <span style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>
                  <span style={{ color, fontWeight: 600 }}>{stopNum}.</span> durak
                </span>
                {s.isPickup && (
                  <span className="badge badge-warn" style={{ height: 18, padding: '0 6px', fontSize: 11 }}>
                    Alım
                  </span>
                )}
                {s.customerName && (
                  <span className="badge badge-info" style={{ height: 18, padding: '0 6px', fontSize: 11 }}>
                    Müşteri
                  </span>
                )}
                <span>
                  · {s.customerName || s.warehouseName} · {boxes > 0 ? `${boxes} koli` : (s.isPickup ? 'iade alımı' : '0 koli')}
                </span>
              </span>
              {isUnloading ? (
                <span className="badge badge-warn">Boşaltılıyor…</span>
              ) : isCurrent ? (
                <span className="badge badge-info">Sıradaki durak</span>
              ) : (
                <span className="muted" style={{ fontSize: 12 }}>Sırada</span>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export default function CargoView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedVehicleParam = searchParams.get('arac');
  const [vehicles, setVehicles] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [hubs, setHubs] = useState([]);
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState(null);
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selectedStop, setSelectedStop] = useState(null);
  const [error, setError] = useState('');
  const [unloadingStops, setUnloadingStops] = useState([]);
  const [previewStops, setPreviewStops] = useState(() => new Set());
  const [previewResetNonce, setPreviewResetNonce] = useState(0);
  const [unloadNotice, setUnloadNotice] = useState(null);
  const [coldChain, setColdChain] = useState(null);
  const [faultBusy, setFaultBusy] = useState(false);
  const [faultError, setFaultError] = useState('');

  const isAdmin = localStorage.getItem('role') === 'ADMIN';
  const selectedIdRef = useRef(null);
  const requestedIdRef = useRef(requestedVehicleParam);
  const planRef = useRef(null);
  const vehiclesRef = useRef([]);
  const coldChainMapRef = useRef({});
  const unloadingStopsRef = useRef([]);
  const pendingPlanRef = useRef(null);
  const animatingRef = useRef(false);
  const animTimerRef = useRef(null);
  const refreshTimerRef = useRef(null);
  const fetchSeqRef = useRef(0);
  const notifiedDeliveriesRef = useRef(new Set());

  requestedIdRef.current = requestedVehicleParam;

  const clearAnimation = () => {
    if (animTimerRef.current) {
      clearTimeout(animTimerRef.current);
      animTimerRef.current = null;
    }
    animatingRef.current = false;
    pendingPlanRef.current = null;
    unloadingStopsRef.current = [];
    setUnloadingStops([]);
  };

  const clearPreview = () => {
    setPreviewStops(prev => (prev.size === 0 ? prev : new Set()));
    setPreviewResetNonce(n => n + 1);
  };

  const commitPlan = (nextPlan) => {
    const prevSig = planStopsSignature(planRef.current);
    const nextSig = planStopsSignature(nextPlan);
    if (prevSig !== nextSig) {
      clearPreview();
    }
    clearAnimation();
    planRef.current = nextPlan;
    setPlan(nextPlan);
    if (nextPlan && Object.prototype.hasOwnProperty.call(nextPlan, 'coldChain')) {
      setColdChain(nextPlan.coldChain || null);
    } else {
      const vid = Number(nextPlan?.vehicle?.id ?? selectedIdRef.current);
      setColdChain(Number.isFinite(vid) ? (coldChainMapRef.current[vid] || null) : null);
    }
    setSelectedStop(prev => {
      if (!prev) return null;
      return (nextPlan?.stops || []).some(s => Number(s.stop) === Number(prev)) ? prev : null;
    });
  };

  const showUnloadNotice = ({ plate, warehouse, boxCount, deliveryId }) => {
    const key = deliveryId != null ? `d-${deliveryId}` : `${plate}-${warehouse}-${Date.now()}`;
    if (deliveryId != null && notifiedDeliveriesRef.current.has(key)) return;
    if (deliveryId != null) notifiedDeliveriesRef.current.add(key);

    const count = Number(boxCount);
    const hasCount = boxCount !== undefined && boxCount !== null && Number.isFinite(count) && count >= 0;
    const text = hasCount
      ? `${plate} · ${warehouse} durağında ${count} koli indirildi.`
      : `${plate} · ${warehouse} durağında yük indirildi.`;
    setUnloadNotice({ key, text });
  };

  const startUnloadAnimation = (stopNumbers) => {
    const valid = stopNumbers.map(Number).filter(Number.isFinite);
    const uniqueStops = Array.from(new Set([...unloadingStopsRef.current, ...valid]));
    if (uniqueStops.length === 0) return;

    if (prefersReducedMotion()) {
      if (pendingPlanRef.current) commitPlan(pendingPlanRef.current);
      return;
    }

    unloadingStopsRef.current = uniqueStops;
    setUnloadingStops(uniqueStops);
    animatingRef.current = true;

    if (animTimerRef.current) clearTimeout(animTimerRef.current);
    animTimerRef.current = setTimeout(() => {
      animTimerRef.current = null;
      animatingRef.current = false;
      if (pendingPlanRef.current) {
        commitPlan(pendingPlanRef.current);
      }
    }, UNLOAD_ANIM_MS);
  };

  const applyIncomingPlan = (nextPlan) => {
    if (!nextPlan) return;
    const prevPlan = planRef.current;
    const sameVehicle = prevPlan && Number(prevPlan.vehicle?.id) === Number(nextPlan.vehicle?.id);

    if (!sameVehicle) {
      commitPlan(nextPlan);
      return;
    }

    const prevStops = Array.isArray(prevPlan.stops) ? prevPlan.stops : [];
    const nextStops = Array.isArray(nextPlan.stops) ? nextPlan.stops : [];
    const nextCompleted = Array.isArray(nextPlan.completedStops) ? nextPlan.completedStops : [];

    const completedDeliveryIds = new Set(nextCompleted.map(s => s.deliveryId).filter(v => v != null).map(Number));
    const completedStopNums = new Set(nextCompleted.map(s => Number(s.stop)).filter(Number.isFinite));
    const nextStopNums = new Set(nextStops.map(s => Number(s.stop)).filter(Number.isFinite));

    const movedStops = prevStops.filter(s => {
      const stopNum = Number(s.stop);
      const inCompleted = (s.deliveryId != null && completedDeliveryIds.has(Number(s.deliveryId))) || completedStopNums.has(stopNum);
      return inCompleted && !nextStopNums.has(stopNum);
    });

    if (movedStops.length > 0) {
      clearPreview();
      const prevPlaced = prevPlan.packing?.placedItems || [];
      const lastMoved = movedStops[movedStops.length - 1];
      const completedInfo = nextCompleted.find(c =>
        (lastMoved.deliveryId != null && Number(c.deliveryId) === Number(lastMoved.deliveryId)) || Number(c.stop) === Number(lastMoved.stop)
      );
      const placedCount = prevPlaced.filter(item => Number(item.destinationStop) === Number(lastMoved.stop)).length;
      const boxCount = placedCount > 0 ? placedCount : (completedInfo?.boxCount ?? lastMoved.boxCount ?? 0);
      showUnloadNotice({
        plate: nextPlan.vehicle?.plate || prevPlan.vehicle?.plate || '',
        warehouse: completedInfo?.customerName || completedInfo?.warehouseName || lastMoved.customerName || lastMoved.warehouseName || 'Depo',
        boxCount,
        deliveryId: lastMoved.deliveryId ?? completedInfo?.deliveryId
      });
    }

    if (animatingRef.current) {
      pendingPlanRef.current = nextPlan;
      const extraStops = movedStops
        .map(s => Number(s.stop))
        .filter(n => Number.isFinite(n) && !unloadingStopsRef.current.includes(n));
      if (extraStops.length > 0 && !prefersReducedMotion()) {
        const merged = [...unloadingStopsRef.current, ...extraStops];
        unloadingStopsRef.current = merged;
        setUnloadingStops(merged);
      }
      return;
    }

    const unAnimatedMoved = movedStops
      .map(s => Number(s.stop))
      .filter(n => Number.isFinite(n) && !unloadingStopsRef.current.includes(n));

    if (unAnimatedMoved.length > 0 && !prefersReducedMotion()) {
      pendingPlanRef.current = nextPlan;
      startUnloadAnimation(unAnimatedMoved);
      return;
    }

    commitPlan(nextPlan);
  };

  const fetchPlanFor = async (vehicleId, { showSpinner = false } = {}) => {
    const seq = ++fetchSeqRef.current;
    if (showSpinner) setLoading(true);
    setError('');
    const next = await getJson(`/api/vehicles/${vehicleId}/load-plan`);
    if (seq !== fetchSeqRef.current || Number(selectedIdRef.current) !== Number(vehicleId)) return;
    if (next) {
      applyIncomingPlan(next);
    } else if (!planRef.current) {
      setError('Araç yük planı alınamadı.');
    }
    if (showSpinner) setLoading(false);
  };

  const load = async (keepSelection = true) => {
    const seq = ++fetchSeqRef.current;
    const [all, warehouseData, hubData] = await Promise.all([
      getJson('/api/vehicles'),
      getJson('/api/warehouses'),
      getJson('/api/hubs')
    ]);
    if (seq !== fetchSeqRef.current) return;
    if (Array.isArray(warehouseData)) setWarehouses(warehouseData);
    if (Array.isArray(hubData)) setHubs(hubData);

    const currentId = selectedIdRef.current;
    const requestedId = requestedIdRef.current != null && requestedIdRef.current !== '' && Number.isFinite(Number(requestedIdRef.current))
      ? Number(requestedIdRef.current)
      : null;
    const allList = Array.isArray(all) ? all : [];
    const roadVehicles = allList.filter(v =>
      activeRoadVehicle(v) ||
      (keepSelection && currentId != null && isRoadVehicle(v) && Number(v.id) === Number(currentId)) ||
      (requestedId != null && isRoadVehicle(v) && Number(v.id) === requestedId)
    );
    vehiclesRef.current = roadVehicles;
    setVehicles(roadVehicles);

    let nextId = null;
    if (!keepSelection && requestedId != null && roadVehicles.some(v => Number(v.id) === requestedId)) {
      nextId = requestedId;
    } else if (keepSelection && currentId != null && roadVehicles.some(v => Number(v.id) === Number(currentId))) {
      nextId = currentId;
    } else if (requestedId != null && roadVehicles.some(v => Number(v.id) === requestedId)) {
      nextId = requestedId;
    } else {
      nextId = roadVehicles[0]?.id ?? null;
    }

    const vehicleChanged = Number(nextId) !== Number(currentId);
    if (vehicleChanged) clearPreview();
    selectedIdRef.current = nextId;
    setSelectedId(nextId);

    if (!nextId) {
      clearPreview();
      clearAnimation();
      planRef.current = null;
      setPlan(null);
      setColdChain(null);
      setLoading(false);
      return;
    }

    const showSpinner = vehicleChanged || !planRef.current;
    if (showSpinner) setLoading(true);
    setError('');
    const next = await getJson(`/api/vehicles/${nextId}/load-plan`);
    if (seq !== fetchSeqRef.current || Number(selectedIdRef.current) !== Number(nextId)) return;
    if (next) {
      applyIncomingPlan(next);
    } else if (!planRef.current) {
      setError('Araç yük planı alınamadı.');
    }
    if (showSpinner) setLoading(false);
  };

  useEffect(() => {
    load(false);

    const scheduleRefresh = (delayMs = 600) => {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => load(true), delayMs);
    };

    const onDataChanged = () => scheduleRefresh(600);

    const onStopUnloaded = (payload) => {
      if (!payload) return;
      const isSelected = selectedIdRef.current != null && Number(payload.vehicleId) === Number(selectedIdRef.current);
      if (isSelected) {
        clearPreview();
        const currentPlan = planRef.current;
        const currentStops = Array.isArray(currentPlan?.stops) ? currentPlan.stops : [];
        const currentCompleted = Array.isArray(currentPlan?.completedStops) ? currentPlan.completedStops : [];
        const matchedStop =
          currentStops.find(s => payload.deliveryId != null && Number(s.deliveryId) === Number(payload.deliveryId)) ||
          currentStops.find(s => payload.warehouseName && s.warehouseName === payload.warehouseName) ||
          currentStops.find(s => s.status === 'Yolda') ||
          currentStops[0];

        const matchedCompleted = currentCompleted.find(
          s => payload.deliveryId != null && Number(s.deliveryId) === Number(payload.deliveryId)
        );

        const placedItems = currentPlan?.packing?.placedItems || [];
        const placedCount = matchedStop
          ? placedItems.filter(item => Number(item.destinationStop) === Number(matchedStop.stop)).length
          : 0;
        const boxCount = placedCount > 0
          ? placedCount
          : (matchedStop?.boxCount ?? matchedCompleted?.boxCount ?? payload.boxCount);

        const plate = payload.vehiclePlate || currentPlan?.vehicle?.plate || vehiclesRef.current.find(v => Number(v.id) === Number(payload.vehicleId))?.plate || '';
        const warehouse = payload.customerName || payload.warehouseName || matchedStop?.customerName || matchedStop?.warehouseName || matchedCompleted?.customerName || matchedCompleted?.warehouseName || 'Depo';

        if (boxCount !== undefined && boxCount !== null) {
          showUnloadNotice({ plate, warehouse, boxCount, deliveryId: payload.deliveryId });
        }

        if (matchedStop && Number.isFinite(Number(matchedStop.stop))) {
          fetchSeqRef.current += 1;
          startUnloadAnimation([Number(matchedStop.stop)]);
        }
        scheduleRefresh(250);
      } else {
        const plate = payload.vehiclePlate || vehiclesRef.current.find(v => Number(v.id) === Number(payload.vehicleId))?.plate || '';
        const warehouse = payload.warehouseName || 'Depo';
        if (plate) {
          showUnloadNotice({ plate, warehouse, boxCount: payload.boxCount, deliveryId: payload.deliveryId });
        }
        scheduleRefresh(600);
      }
    };

    const onColdChain = (list) => {
      if (!Array.isArray(list)) return;
      const nextMap = {};
      for (const item of list) {
        if (item && item.vehicleId != null) {
          nextMap[Number(item.vehicleId)] = item;
        }
      }
      coldChainMapRef.current = nextMap;
      const curId = selectedIdRef.current;
      if (curId != null) {
        setColdChain(nextMap[Number(curId)] || null);
      }
    };

    socket.on('data_changed', onDataChanged);
    socket.on('stop_unloaded', onStopUnloaded);
    socket.on('cold_chain', onColdChain);

    return () => {
      fetchSeqRef.current += 1;
      clearTimeout(refreshTimerRef.current);
      clearTimeout(animTimerRef.current);
      socket.off('data_changed', onDataChanged);
      socket.off('stop_unloaded', onStopUnloaded);
      socket.off('cold_chain', onColdChain);
    };
  }, []);

  const chooseVehicle = (id) => {
    if (Number(id) === Number(selectedIdRef.current)) return;
    clearPreview();
    clearAnimation();
    selectedIdRef.current = id;
    planRef.current = null;
    setSelectedId(id);
    setSelectedStop(null);
    setPlan(null);
    setColdChain(coldChainMapRef.current[Number(id)] || null);
    setFaultError('');
    setError('');
    setSearchParams({ arac: String(id) }, { replace: true });
    fetchPlanFor(id, { showSpinner: true });
  };

  useEffect(() => {
    if (!requestedVehicleParam || !Number.isFinite(Number(requestedVehicleParam))) return;
    const reqNum = Number(requestedVehicleParam);
    if (Number(selectedIdRef.current) === reqNum) return;
    if (vehiclesRef.current.some(v => Number(v.id) === reqNum)) {
      clearPreview();
      clearAnimation();
      selectedIdRef.current = reqNum;
      planRef.current = null;
      setSelectedId(reqNum);
      setSelectedStop(null);
      setPlan(null);
      setColdChain(coldChainMapRef.current[reqNum] || null);
      setFaultError('');
      setError('');
      fetchPlanFor(reqNum, { showSpinner: true });
    } else {
      load(false);
    }
  }, [requestedVehicleParam]);

  const toggleCoolingFault = async () => {
    if (!selectedId || !coldChain || !isAdmin || faultBusy) return;
    const nextFault = !coldChain.fault;
    setFaultBusy(true);
    setFaultError('');
    try {
      const res = await fetch(`${API_URL}/api/vehicles/${selectedId}/cooling-fault`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth() },
        body: JSON.stringify({ fault: nextFault })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setFaultError(data?.detail || data?.error || 'Soğutma durumu güncellenemedi.');
      } else if (data?.coldChain) {
        setColdChain(data.coldChain);
      } else if (data && data.vehicleId != null && data.tempC != null) {
        setColdChain(data);
      } else {
        setColdChain(prev => (prev ? { ...prev, fault: nextFault } : prev));
      }
    } catch {
      setFaultError('Sunucuya bağlanılamadı.');
    } finally {
      setFaultBusy(false);
    }
  };

  const stops = useMemo(() => (Array.isArray(plan?.stops) ? plan.stops : []), [plan]);
  const completedStops = useMemo(() => (Array.isArray(plan?.completedStops) ? plan.completedStops : []), [plan]);
  const packing = plan?.packing;
  const placed = useMemo(() => packing?.placedItems || [], [packing]);
  const volumePct = parsePercent(packing?.volumeUtilizationPct ?? packing?.volumeUtilization);
  const totalWeight = stops.reduce((sum, s) => sum + Number(s.weightKg || 0), 0);
  const axle = packing?.axleBalance;
  const axleStatus = String(axle?.status || 'Bilinmiyor');
  const axleHeadline = axleStatus.split('(')[0].trim();
  const stopCounts = useMemo(
    () => placed.reduce((map, item) => { const k = Number(item.destinationStop) || 1; map[k] = (map[k] || 0) + 1; return map; }, {}),
    [placed]
  );
  const effectiveUnloadingStops = useMemo(() => {
    if (previewStops.size === 0) return unloadingStops;
    return Array.from(new Set([...unloadingStops, ...previewStops]));
  }, [unloadingStops, previewStops]);
  const filteredVehicles = useMemo(() => {
    if (typeFilter === 'ALL') return vehicles;
    return vehicles.filter(v => v.type === typeFilter);
  }, [vehicles, typeFilter]);

  const handleFilterChange = (nextFilter) => {
    setTypeFilter(nextFilter);
    const nextList = nextFilter === 'ALL' ? vehicles : vehicles.filter(v => v.type === nextFilter);
    if (nextList.length === 0) {
      clearPreview();
      clearAnimation();
      selectedIdRef.current = null;
      planRef.current = null;
      setSelectedId(null);
      setPlan(null);
      setColdChain(null);
      return;
    }
    if (!nextList.some(v => Number(v.id) === Number(selectedIdRef.current))) {
      chooseVehicle(nextList[0].id);
    }
  };

  const hubIdSet = useMemo(() => new Set(hubs.map(h => Number(h.id))), [hubs]);
  const selectedVehicle = filteredVehicles.find(v => Number(v.id) === Number(selectedId));
  const selectedVehicleType = plan?.vehicle?.type || selectedVehicle?.type || 'TRUCK';
  const isSelectedVan = selectedVehicleType === 'VAN';
  const isRefrigerated = Boolean(selectedVehicle?.refrigerated || plan?.vehicle?.refrigerated);
  const warehouseName = (id) =>
    warehouses.find(w => Number(w.id) === Number(id))?.name ||
    hubs.find(h => Number(h.id) === Number(id))?.name ||
    `Depo #${id}`;
  const allUnloaded = Boolean(plan) && stops.length === 0 && completedStops.length > 0;
  const noStopsAtAll = Boolean(plan) && stops.length === 0 && completedStops.length === 0;

  return (
    <div>
      <PageHeader title="Araç yükleri" description="Yoldaki kamyon ve transitlerin kolilerini durak sırasına göre, gerçek yerleşimiyle izleyin." />

      {unloadNotice && (
        <div
          role="status"
          aria-live="polite"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 8,
            border: '1px solid var(--line)',
            borderLeft: '3px solid var(--ok)',
            background: 'var(--surface)',
            fontSize: 13
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--ok)', flexShrink: 0 }} />
            <span>{unloadNotice.text}</span>
          </span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setUnloadNotice(null)}
            style={{ color: 'var(--text-2)' }}
          >
            Kapat
          </button>
        </div>
      )}

      <div className="cargo-layout">
        <section className="panel" style={{ minWidth: 0 }}>
          <div className="panel-header" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
            <div>
              <h2>Yüklü araçlar</h2>
              <div className="panel-sub">Aktif duraklı seferler</div>
            </div>
            <div className="segmented" role="group" aria-label="Araç türü" style={{ width: '100%' }}>
              {TYPE_FILTERS.map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  className={typeFilter === tab.key ? 'is-active' : ''}
                  aria-pressed={typeFilter === tab.key}
                  onClick={() => handleFilterChange(tab.key)}
                  style={{ flex: 1, justifyContent: 'center', padding: '0 8px' }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          {filteredVehicles.length === 0 ? (
            <EmptyState
              icon={typeFilter === 'VAN' ? Van : Truck}
              title={typeFilter === 'VAN' ? 'Yüklü transit yok' : typeFilter === 'TRUCK' ? 'Yüklü kamyon yok' : 'Yüklü araç yok'}
              action={
                typeFilter === 'VAN'
                  ? <Link to="/city" className="btn btn-sm">Şehir içi dağıtımı aç</Link>
                  : <Link to="/map" className="btn btn-sm">Canlı haritayı aç</Link>
              }
            >
              {typeFilter === 'VAN'
                ? 'Şehir içi dağıtıma çıkan transitlerin yük yerleşimi burada görünür.'
                : 'Haritadaki demo senaryosu duraklı seferleri başlatır.'}
            </EmptyState>
          ) : (
            <div style={{ padding: 8 }}>
              {filteredVehicles.map(v => {
                const isSelected = Number(v.id) === Number(selectedId);
                const isVan = v.type === 'VAN';
                const planMatches = isSelected && plan && (!plan.vehicle?.id || Number(plan.vehicle.id) === Number(v.id));
                const activeDeliveries = (v.deliveries || []).filter(d => d.status === 'Yolda' || d.status === 'Sırada');
                const tripDeliveries = activeDeliveries.length > 0 ? activeDeliveries : (v.deliveries || []);
                const current = activeDeliveries.find(d => d.status === 'Yolda');
                const remaining = planMatches
                  ? stops.length
                  : new Set(activeDeliveries.filter(d => !d.isReturn && !d.isLoading).map(d => (d.customerId ? `m${d.customerId}` : `d${d.warehouseId}`))).size;
                const completedCount = planMatches
                  ? completedStops.length
                  : (Array.isArray(v.completedStops) ? v.completedStops.length : 0);
                const isCustomerTrip =
                  tripDeliveries.some(d => d.customerId != null || Boolean(d.customerName)) ||
                  (planMatches && [...stops, ...completedStops].some(s => Boolean(s.customerName || s.customerId)));
                const hasHubLeg = !isVan && (
                  tripDeliveries.some(d =>
                    Boolean(d.isHub || d.toHub || d.targetIsHub) ||
                    (d.warehouseId != null && hubIdSet.has(Number(d.warehouseId))) ||
                    /dağıtım merkezi|aktarma merkezi/i.test(String(d.warehouseName || ''))
                  ) ||
                  (planMatches && [...stops, ...completedStops].some(s =>
                    Boolean(s.isHub || s.toHub) ||
                    (s.warehouseId != null && hubIdSet.has(Number(s.warehouseId))) ||
                    /dağıtım merkezi|aktarma merkezi/i.test(String(s.warehouseName || ''))
                  ))
                );
                const nonReturnDeliveries = tripDeliveries.filter(d => !d.isReturn);
                const nonReturnPlanStops = planMatches ? [...stops, ...completedStops].filter(s => !s.isReturn) : [];
                const isPickupOnlyTrip = !current?.isReturn && (
                  (nonReturnPlanStops.length > 0 && nonReturnPlanStops.every(s => Boolean(s.isPickup))) ||
                  (nonReturnPlanStops.length === 0 && nonReturnDeliveries.length > 0 && nonReturnDeliveries.every(d => Boolean(d.isPickup)))
                );
                const currentPlanStop = planMatches
                  ? (stops.find(s => s.status === 'Yolda') || stops[0])
                  : null;
                const nextTargetLabel = currentPlanStop?.customerName
                  || currentPlanStop?.warehouseName
                  || current?.customerName
                  || (current
                    ? (current.customerId != null ? 'Müşteri durağı' : warehouseName(current.warehouseId))
                    : 'Etap bilgisi yok');

                const tripBadgeText = isVan
                  ? (current?.isReturn ? 'Merkeze dönüş · boş' : 'Şehir içi dağıtım')
                  : current?.isReturn
                    ? 'Depoya dönüş · boş'
                    : isPickupOnlyTrip
                      ? 'İade alımı'
                      : hasHubLeg
                        ? 'Şehirler arası'
                        : isCustomerTrip
                          ? 'Müşteri dağıtımı'
                          : 'Depo transferi';
                const tripBadgeClass = current?.isReturn
                  ? 'badge'
                  : isPickupOnlyTrip
                    ? 'badge badge-warn'
                    : (isVan || hasHubLeg || isCustomerTrip)
                      ? 'badge badge-info'
                      : 'badge';

                return (
                  <button
                    key={v.id}
                    type="button"
                    className={`btn ${isSelected ? 'is-active' : ''}`}
                    onClick={() => chooseVehicle(v.id)}
                    style={{ width: '100%', display: 'block', textAlign: 'left', height: 'auto', padding: '12px 10px', marginBottom: 6 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                      <Plate value={v.plate} />
                      <Mode type={v.type || 'TRUCK'} />
                    </div>
                    <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className={tripBadgeClass} style={{ height: 18, padding: '0 6px', fontSize: 11 }}>
                        {tripBadgeText}
                      </span>
                      {v.refrigerated && <span className="muted" style={{ fontSize: 11 }}>frigorifik</span>}
                    </div>
                    <div style={{ marginTop: 6, color: 'var(--text-2)', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {remaining === 0 && completedCount > 0
                        ? 'Sefer tamamlandı'
                        : `Sıradaki hedef: ${nextTargetLabel}`}
                    </div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                      {remaining} durak kaldı{completedCount > 0 ? ` · ${completedCount} boşaltıldı` : ''}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <main style={{ minWidth: 0 }}>
          {!selectedVehicle ? null : loading ? (
            <div className="panel"><Skeleton rows={4} height={44} /></div>
          ) : error ? (
            <div className="panel empty-state">{error}</div>
          ) : allUnloaded ? (
            <>
              <section className="panel">
                <div className="empty-state" style={{ padding: '24px 16px' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 16, fontWeight: 600, color: 'var(--text-1)', flexWrap: 'wrap', justifyContent: 'center' }}>
                    <span>Bu seferin tüm durakları boşaltıldı.</span>
                    {isRefrigerated && <span className="badge badge-info">Frigorifik</span>}
                  </div>
                  <div className="panel-sub" style={{ marginTop: 6 }}>
                    {selectedVehicle.plate} için {completedStops.length} durak tamamlandı, {isSelectedVan ? 'araçta' : 'dorsede'} kalan yük yok.
                  </div>
                </div>
              </section>
              <section className="panel" style={{ marginTop: 16 }}>
                <div className="panel-header">
                  <div>
                    <h2>Boşaltma sırası</h2>
                    <div className="panel-sub">Tamamlanan duraklar</div>
                  </div>
                </div>
                <StopTimeline
                  completedStops={completedStops}
                  stops={[]}
                  stopCounts={stopCounts}
                  selectedStop={null}
                  onSelectStop={() => {}}
                  unloadingStops={[]}
                />
              </section>
            </>
          ) : noStopsAtAll ? (
            <div className="panel">
              <EmptyState icon={Container} title={isSelectedVan ? 'Araçta kayıtlı yük yok' : 'Dorsede kayıtlı yük yok'}>
                Bu araç yolda ama seferine yük tanımlanmamış.
              </EmptyState>
            </div>
          ) : plan && (
            <>
              <div className="panel" style={{ padding: 0, overflow: 'hidden' }}>
                <div className="kpi-strip">
                  <div className="kpi">
                    <div className="kpi-label">Koli sayısı</div>
                    <div className="kpi-value">{placed.length}</div>
                    <div className="kpi-note">{packing?.unplacedItems?.length || 0} yerleşemedi</div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Toplam ağırlık</div>
                    <div className="kpi-value">{totalWeight.toFixed(1)} kg</div>
                    <div className="kpi-note">Kapasite {selectedVehicle.capacity != null ? Number(selectedVehicle.capacity).toLocaleString('tr-TR') : '—'} kg</div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Hacim doluluğu</div>
                    <div className="kpi-value">%{volumePct.toFixed(1)}</div>
                    <div className="kpi-note">{isSelectedVan ? 'Araç iç hacmi' : 'Dorse iç hacmi'}</div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Aks dengesi</div>
                    <div className="kpi-value" style={{ fontSize: 18, color: axleStatus.startsWith('Dengeli') ? undefined : 'var(--warn)' }}>{axleHeadline}</div>
                    <div className="kpi-note">{axle ? `%${parsePercent(axle.frontAxlePct).toFixed(1)} ön · %${parsePercent(axle.rearAxlePct).toFixed(1)} arka` : 'Motor verisi bekleniyor'}</div>
                  </div>
                </div>
              </div>

              {coldChain && (
                <ColdChainCard
                  coldChain={coldChain}
                  isAdmin={isAdmin}
                  faultBusy={faultBusy}
                  faultError={faultError}
                  onToggleFault={toggleCoolingFault}
                />
              )}

              <section className="panel" style={{ marginTop: 16 }}>
                <div className="panel-header">
                  <div>
                    <h2 style={{ flexWrap: 'wrap' }}>
                      {selectedVehicle.plate} {isSelectedVan ? 'araç yerleşimi' : 'dorse yerleşimi'}
                      {isRefrigerated && <span className="badge badge-info">Frigorifik</span>}
                    </h2>
                    <div className="panel-sub">İlk durak kapıya, son durak kabine yakın yerleştirilir.</div>
                  </div>
                </div>
                <IsoTrailer
                  packing={packing}
                  boxDims={plan?.box || plan?.cargoBox || plan?.vehicle || plan}
                  vehicleType={selectedVehicleType}
                  selectedStop={selectedStop}
                  unloadingStops={effectiveUnloadingStops}
                />
                <UnloadPlayer
                  key={previewResetNonce}
                  stops={stops}
                  packing={packing}
                  boxDims={plan?.box || plan?.cargoBox || plan?.vehicle || plan}
                  vehicleType={selectedVehicleType}
                  stopColor={stopColor}
                  onPreviewStopsChange={setPreviewStops}
                />
              </section>

              <section className="panel" style={{ marginTop: 16 }}>
                <div className="panel-header">
                  <div>
                    <h2>Boşaltma sırası</h2>
                    <div className="panel-sub">Bir durağı seçerek kolilerini vurgulayın.</div>
                  </div>
                </div>
                <StopTimeline
                  completedStops={completedStops}
                  stops={stops}
                  stopCounts={stopCounts}
                  selectedStop={selectedStop}
                  onSelectStop={setSelectedStop}
                  unloadingStops={unloadingStops}
                />
              </section>

              <p className="panel-sub" style={{ margin: '12px 2px' }}>
                İlk inilecek durağın kolileri kapı tarafına, son duraktakiler kabin tarafına yerleştirilir; böylece her durakta yalnızca o durağın kolileri indirilir.
              </p>
              {packing?.unplacedItems?.length > 0 && (
                <div className="badge badge-warn" style={{ marginTop: 4 }}>
                  {packing.unplacedItems.length} koli {isSelectedVan ? 'araca' : 'dorseye'} sığmadı.
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
