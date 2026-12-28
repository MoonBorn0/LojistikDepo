import { useState } from 'react';

const RING_SIZE = 132;
const RING_CENTER = RING_SIZE / 2;
const RING_RADIUS = 54;
const RING_STROKE = 8;
const RING_GAP_DEG = 6;
const RING_ARC_DEG = 90 - RING_GAP_DEG;
const RING_ARC_LEN = (RING_ARC_DEG / 360) * 2 * Math.PI * RING_RADIUS;

const SPARK_W = 120;
const SPARK_H = 24;
const SPARK_PAD_Y = 3;

const PROFILE_W = 1000;
const PROFILE_H = 120;
const PROFILE_TOP = 22;
const PROFILE_BOTTOM = 112;
const PROFILE_PLOT_H = PROFILE_BOTTOM - PROFILE_TOP;

const PHASE_SHORT_LABELS = {
  yukluyor: 'Yükleme',
  gidis: 'Gidiş',
  birakma: 'Bırakma',
  donus: 'Dönüş'
};

function isFiniteNum(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function formatClock(seconds) {
  if (!isFiniteNum(seconds)) return null;
  const total = Math.max(0, Math.round(Number(seconds)));
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad)
  };
}

function describeArc(cx, cy, r, startDeg, endDeg) {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const RING_ARCS = [0, 1, 2, 3].map((idx) => {
  const start = idx * 90 + RING_GAP_DEG / 2;
  const end = start + RING_ARC_DEG;
  return describeArc(RING_CENTER, RING_CENTER, RING_RADIUS, start, end);
});

export function MissionRing({
  steps,
  hasFlight,
  activeStepIndex,
  lastStepIndex,
  isDelivered,
  isFailed,
  phaseFill,
  remainingSec,
  showTelemetry,
  phaseName,
  orderLabel,
  customerName,
  weightText
}) {
  const failedIndex = lastStepIndex >= 0 ? lastStepIndex : 0;
  const remainingClock =
    hasFlight && !isDelivered && !isFailed && showTelemetry ? formatClock(remainingSec) : null;

  let centerMain = '—';
  let centerSub = '';
  if (!hasFlight) {
    centerMain = '—';
    centerSub = '';
  } else if (isDelivered) {
    centerMain = '4/4';
    centerSub = 'tamamlandı';
  } else if (remainingClock) {
    centerMain = remainingClock;
    centerSub = 'kalan';
  } else if (isFailed) {
    centerMain = `${failedIndex + 1}/4`;
    centerSub = 'aşama';
  } else {
    const stepNumber = activeStepIndex >= 0 ? activeStepIndex + 1 : 1;
    centerMain = `${stepNumber}/4`;
    centerSub = 'aşama';
  }

  const ringLabel = !hasFlight
    ? 'Görev halkası: aktif görev yok'
    : isDelivered
      ? 'Görev halkası: 4/4 tamamlandı'
      : remainingClock
        ? `Görev halkası: ${phaseName}, ${remainingClock} kalan`
        : `Görev halkası: ${phaseName}, ${centerMain} aşama`;

  return (
    <div className="dl-mission-hero">
      <div className="dl-ring-wrap" role="img" aria-label={ringLabel}>
        <svg
          className="dl-ring-svg"
          viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
          width={RING_SIZE}
          height={RING_SIZE}
          aria-hidden="true"
        >
          {steps.map((step, index) => {
            const path = RING_ARCS[index];

            if (!hasFlight) {
              return (
                <path
                  key={step.key}
                  d={path}
                  fill="none"
                  stroke="var(--line)"
                  strokeWidth={RING_STROKE}
                  strokeLinecap="butt"
                />
              );
            }

            if (isDelivered) {
              return (
                <path
                  key={step.key}
                  d={path}
                  fill="none"
                  stroke="var(--ok)"
                  strokeWidth={RING_STROKE}
                  strokeLinecap="butt"
                />
              );
            }

            if (isFailed) {
              const stroke =
                index < failedIndex
                  ? 'var(--ok)'
                  : index === failedIndex
                    ? 'var(--crit)'
                    : 'var(--line)';
              return (
                <path
                  key={step.key}
                  d={path}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={RING_STROKE}
                  strokeLinecap="butt"
                />
              );
            }

            if (activeStepIndex > -1 && index < activeStepIndex) {
              return (
                <path
                  key={step.key}
                  d={path}
                  fill="none"
                  stroke="var(--ok)"
                  strokeWidth={RING_STROKE}
                  strokeLinecap="butt"
                />
              );
            }

            if (activeStepIndex === index) {
              const hasMeasure = step.key === 'gidis' || step.key === 'donus';
              if (!hasMeasure) {
                return (
                  <path
                    key={step.key}
                    d={path}
                    fill="none"
                    stroke="var(--accent)"
                    strokeOpacity={0.45}
                    strokeWidth={RING_STROKE}
                    strokeLinecap="butt"
                  />
                );
              }

              const rawFill = phaseFill && isFiniteNum(phaseFill[step.key]) ? Number(phaseFill[step.key]) : 0;
              const clampedFill = Math.max(0, Math.min(1, rawFill));
              const dashOffset = RING_ARC_LEN * (1 - clampedFill);

              return (
                <g key={step.key}>
                  <path
                    d={path}
                    fill="none"
                    stroke="var(--line-strong)"
                    strokeWidth={RING_STROKE}
                    strokeLinecap="butt"
                  />
                  <path
                    className="dl-ring-fill"
                    d={path}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={RING_STROKE}
                    strokeLinecap="butt"
                    strokeDasharray={RING_ARC_LEN}
                    strokeDashoffset={dashOffset}
                  />
                </g>
              );
            }

            return (
              <path
                key={step.key}
                d={path}
                fill="none"
                stroke="var(--line)"
                strokeWidth={RING_STROKE}
                strokeLinecap="butt"
              />
            );
          })}
        </svg>

        <div className="dl-ring-center" aria-hidden="true">
          <span className="dl-ring-main">{centerMain}</span>
          {centerSub ? <span className="dl-ring-sub">{centerSub}</span> : null}
        </div>
      </div>

      <div className="dl-mission-text">
        <div className="dl-mission-phase">{phaseName}</div>
        <dl className="dl-mission-meta">
          <div className="dl-mission-meta-row">
            <dt>Sipariş</dt>
            <dd>{orderLabel}</dd>
          </div>
          <div className="dl-mission-meta-row">
            <dt>Müşteri</dt>
            <dd>{customerName}</dd>
          </div>
          <div className="dl-mission-meta-row">
            <dt>Paket</dt>
            <dd>{weightText}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

export function TelemetrySparkRow({ label, values, formattedValue, minCeiling = 10 }) {
  const numericValues = [];
  for (let i = 0; i < values.length; i += 1) {
    if (isFiniteNum(values[i])) {
      numericValues.push(Math.max(0, Number(values[i])));
    }
  }

  let maxVal = minCeiling;
  for (let i = 0; i < numericValues.length; i += 1) {
    if (numericValues[i] > maxVal) maxVal = numericValues[i];
  }

  const usableH = SPARK_H - SPARK_PAD_Y * 2;
  const count = numericValues.length;
  let polylinePoints = '';
  let dotPos = null;

  if (count === 1) {
    const y = SPARK_PAD_Y + (1 - numericValues[0] / maxVal) * usableH;
    dotPos = { xPct: 100, yPct: (y / SPARK_H) * 100 };
  } else if (count >= 2) {
    const pts = [];
    for (let i = 0; i < count; i += 1) {
      const x = (i / (count - 1)) * SPARK_W;
      const y = SPARK_PAD_Y + (1 - numericValues[i] / maxVal) * usableH;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      if (i === count - 1) {
        dotPos = { xPct: 100, yPct: (y / SPARK_H) * 100 };
      }
    }
    polylinePoints = pts.join(' ');
  }

  return (
    <div className="dl-telem-row">
      <span className="dl-telem-label">{label}</span>
      <div className="dl-spark-wrap" aria-hidden="true">
        <svg
          className="dl-spark-svg"
          viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
          preserveAspectRatio="none"
        >
          <line
            x1="0"
            y1={SPARK_H - SPARK_PAD_Y}
            x2={SPARK_W}
            y2={SPARK_H - SPARK_PAD_Y}
            stroke="var(--line)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
          {polylinePoints ? (
            <polyline
              points={polylinePoints}
              fill="none"
              stroke="var(--mode-drone)"
              strokeWidth="1.75"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>
        {dotPos ? (
          <span
            className="dl-spark-dot"
            style={{ left: `${dotPos.xPct}%`, top: `${dotPos.yPct}%` }}
          />
        ) : null}
      </div>
      <span className="dl-telem-val">{formattedValue}</span>
    </div>
  );
}

const BATTERY_CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export function BatterySegments({ batteryPct }) {
  const hasValue = isFiniteNum(batteryPct);
  const pct = hasValue ? Math.max(0, Math.min(100, Math.round(Number(batteryPct)))) : null;
  const filledCount =
    pct === null ? 0 : pct === 0 ? 0 : Math.max(1, Math.min(10, Math.round(pct / 10)));
  const toneClass =
    pct === null ? '' : pct < 15 ? 'is-crit' : pct < 30 ? 'is-warn' : 'is-ok';

  return (
    <div className="dl-telem-row">
      <span className="dl-telem-label">Batarya</span>
      <div className="dl-battery-shell" aria-hidden="true">
        <div className="dl-battery-cells">
          {BATTERY_CELLS.map((cellIndex) => (
            <span
              key={cellIndex}
              className={`dl-battery-cell${cellIndex < filledCount && toneClass ? ` ${toneClass}` : ''}`}
            />
          ))}
        </div>
        <span className="dl-battery-cap" />
      </div>
      <span className="dl-telem-val">{pct !== null ? `%${pct}` : '—'}</span>
    </div>
  );
}

export function FlightProfileChart({ samples, maxTimeSec }) {
  const [inspectIndex, setInspectIndex] = useState(null);

  const validPoints = [];
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    if (s && isFiniteNum(s.t) && isFiniteNum(s.h)) {
      validPoints.push({
        t: Math.max(0, Number(s.t)),
        h: Math.max(0, Number(s.h)),
        v: isFiniteNum(s.v) ? Math.max(0, Number(s.v)) : null,
        asama: s.asama
      });
    }
  }

  const hasData = validPoints.length > 0;
  let highestM = 0;
  for (let i = 0; i < validPoints.length; i += 1) {
    if (validPoints[i].h > highestM) highestM = validPoints[i].h;
  }

  const lastPoint = hasData ? validPoints[validPoints.length - 1] : null;
  const elapsedSec = lastPoint ? lastPoint.t : 0;
  const xMax = Math.max(60, elapsedSec, isFiniteNum(maxTimeSec) ? Number(maxTimeSec) : 60);
  const yMax = Math.max(50, highestM * 1.15);
  const midY = Math.round(yMax / 2);
  const midYSvg = PROFILE_BOTTOM - (midY / yMax) * PROFILE_PLOT_H;

  const toXFrac = (t) => Math.max(0, Math.min(1, t / xMax));
  const toYSvg = (h) => PROFILE_BOTTOM - Math.max(0, Math.min(1, h / yMax)) * PROFILE_PLOT_H;

  let linePoints = '';
  let areaPoints = '';
  if (validPoints.length >= 2) {
    const coords = validPoints.map((pt) => {
      const x = toXFrac(pt.t) * PROFILE_W;
      const y = toYSvg(pt.h);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    linePoints = coords.join(' ');
    const firstX = (toXFrac(validPoints[0].t) * PROFILE_W).toFixed(1);
    const lastX = (toXFrac(lastPoint.t) * PROFILE_W).toFixed(1);
    areaPoints = `${firstX},${PROFILE_BOTTOM} ${linePoints} ${lastX},${PROFILE_BOTTOM}`;
  }

  // Faz geçişleri ve bant etiketleri
  const bands = [];
  for (let i = 0; i < validPoints.length; i += 1) {
    const pt = validPoints[i];
    if (!PHASE_SHORT_LABELS[pt.asama]) continue;
    const prevBand = bands[bands.length - 1];
    if (!prevBand || prevBand.asama !== pt.asama) {
      if (prevBand) prevBand.endT = pt.t;
      bands.push({ asama: pt.asama, startT: pt.t, endT: pt.t });
    } else {
      prevBand.endT = pt.t;
    }
  }
  if (bands.length > 0 && lastPoint) {
    bands[bands.length - 1].endT = lastPoint.t;
  }

  const activeInspectIdx =
    hasData && inspectIndex !== null && inspectIndex >= 0 && inspectIndex < validPoints.length
      ? inspectIndex
      : null;
  const inspected = activeInspectIdx !== null ? validPoints[activeInspectIdx] : null;

  const newestDot = lastPoint
    ? {
        xPct: toXFrac(lastPoint.t) * 100,
        yPct: (toYSvg(lastPoint.h) / PROFILE_H) * 100
      }
    : null;

  const inspectedPos = inspected
    ? {
        xPct: toXFrac(inspected.t) * 100,
        yPct: (toYSvg(inspected.h) / PROFILE_H) * 100
      }
    : null;

  const summaryText = hasData
    ? `En yüksek ${Math.round(highestM).toLocaleString('tr-TR')} m · ${formatClock(elapsedSec) || '0:00'} uçuş`
    : '';

  const chartAriaLabel = hasData
    ? `Uçuş profili: en yüksek ${Math.round(highestM)} m, ${formatClock(elapsedSec) || '0:00'} uçuş, son yükseklik ${Math.round(lastPoint.h)} m${
        lastPoint.v !== null ? `, son hız ${Math.round(lastPoint.v)} km/sa` : ''
      }.`
    : 'Uçuş profili: henüz uçuş verisi yok.';

  const handlePointerMove = (e) => {
    if (!hasData) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetT = ratio * xMax;
    let bestIdx = 0;
    let bestDiff = Math.abs(validPoints[0].t - targetT);
    for (let i = 1; i < validPoints.length; i += 1) {
      const diff = Math.abs(validPoints[i].t - targetT);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    setInspectIndex(bestIdx);
  };

  const handlePointerLeave = () => {
    setInspectIndex(null);
  };

  const handleFocus = () => {
    if (hasData) {
      setInspectIndex((prev) => (prev === null ? validPoints.length - 1 : prev));
    }
  };

  const handleBlur = () => {
    setInspectIndex(null);
  };

  const handleKeyDown = (e) => {
    if (!hasData) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setInspectIndex((prev) => (prev === null ? validPoints.length - 1 : Math.max(0, prev - 1)));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setInspectIndex((prev) => (prev === null ? 0 : Math.min(validPoints.length - 1, prev + 1)));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setInspectIndex(null);
    }
  };

  let readoutText = '';
  let readoutAlignClass = '';
  if (inspected && inspectedPos) {
    const tStr = formatClock(inspected.t) || '0:00';
    const hStr = `${Math.round(inspected.h).toLocaleString('tr-TR')} m`;
    const vStr =
      inspected.v !== null ? `${Math.round(inspected.v).toLocaleString('tr-TR')} km/sa` : '—';
    readoutText = `${tStr} · ${hStr} · ${vStr}`;
    readoutAlignClass =
      inspectedPos.xPct < 24 ? 'is-left' : inspectedPos.xPct > 76 ? 'is-right' : 'is-center';
  }

  return (
    <section className="panel dl-profile">
      <div className="dl-profile-head">
        <h3 className="dl-profile-title">Uçuş profili</h3>
        <span className="dl-profile-summary">{summaryText}</span>
      </div>

      {!hasData ? (
        <div className="dl-profile-body dl-profile-empty" role="img" aria-label={chartAriaLabel}>
          <span>Uçuş başlayınca yükseklik burada çizilir.</span>
        </div>
      ) : (
        <div
          className="dl-profile-body dl-profile-plot"
          role="img"
          aria-label={chartAriaLabel}
          tabIndex={0}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
        >
          <svg
            className="dl-profile-svg"
            viewBox={`0 0 ${PROFILE_W} ${PROFILE_H}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line
              x1="0"
              y1={midYSvg}
              x2={PROFILE_W}
              y2={midYSvg}
              stroke="var(--line)"
              strokeWidth="1"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1="0"
              y1={PROFILE_BOTTOM}
              x2={PROFILE_W}
              y2={PROFILE_BOTTOM}
              stroke="var(--line)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />

            {bands.map((band, idx) => {
              if (idx === 0) return null;
              const xSvg = toXFrac(band.startT) * PROFILE_W;
              return (
                <line
                  key={`${band.asama}-${band.startT}`}
                  x1={xSvg}
                  y1="0"
                  x2={xSvg}
                  y2={PROFILE_BOTTOM}
                  stroke="var(--line-strong)"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {areaPoints ? (
              <polygon
                points={areaPoints}
                fill="var(--mode-drone)"
                fillOpacity="0.16"
                stroke="none"
              />
            ) : null}

            {linePoints ? (
              <polyline
                points={linePoints}
                fill="none"
                stroke="var(--mode-drone)"
                strokeWidth="2"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>

          {bands.map((band) => {
            const leftPct = toXFrac(band.startT) * 100;
            const rightPct = toXFrac(band.endT) * 100;
            const widthPct = rightPct - leftPct;
            if (widthPct <= 14) return null;
            return (
              <span
                key={`label-${band.asama}-${band.startT}`}
                className="dl-profile-band-label"
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                aria-hidden="true"
              >
                {PHASE_SHORT_LABELS[band.asama]}
              </span>
            );
          })}

          <span
            className="dl-profile-axis-label"
            style={{ top: `${(midYSvg / PROFILE_H) * 100}%` }}
            aria-hidden="true"
          >
            {midY} m
          </span>
          <span
            className="dl-profile-axis-label"
            style={{ top: `${(PROFILE_BOTTOM / PROFILE_H) * 100}%` }}
            aria-hidden="true"
          >
            0 m
          </span>

          {newestDot ? (
            <span
              className="dl-profile-dot"
              style={{ left: `${newestDot.xPct}%`, top: `${newestDot.yPct}%` }}
              aria-hidden="true"
            />
          ) : null}

          {inspectedPos ? (
            <>
              <span
                className="dl-profile-guide"
                style={{ left: `${inspectedPos.xPct}%` }}
                aria-hidden="true"
              />
              <span
                className="dl-profile-inspect-dot"
                style={{ left: `${inspectedPos.xPct}%`, top: `${inspectedPos.yPct}%` }}
                aria-hidden="true"
              />
              <span
                className={`dl-profile-readout ${readoutAlignClass}`}
                style={{ left: `${inspectedPos.xPct}%` }}
                aria-hidden="true"
              >
                {readoutText}
              </span>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
