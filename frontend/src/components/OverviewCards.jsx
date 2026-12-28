import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { RollingNumber } from './LiveNumber';

function toFiniteNumber(v) {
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

const defaultCountFormat = (n) => Math.round(n).toLocaleString('tr-TR');

export function CountUp({ value, format }) {
  const target = toFiniteNumber(value);
  const shownRef = useRef(0);
  const [display, setDisplay] = useState(() => {
    if (target === null) return null;
    if (prefersReducedMotion()) {
      shownRef.current = target;
      return target;
    }
    return 0;
  });

  useEffect(() => {
    if (target === null) {
      shownRef.current = 0;
      setDisplay(null);
      return undefined;
    }
    if (prefersReducedMotion()) {
      shownRef.current = target;
      setDisplay(target);
      return undefined;
    }

    const from = shownRef.current;
    if (from === target) {
      setDisplay(target);
      return undefined;
    }

    const duration = 700;
    let rafId = 0;
    let startTime = null;

    const tick = (now) => {
      if (startTime === null) startTime = now;
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + (target - from) * eased;
      shownRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        shownRef.current = target;
        setDisplay(target);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [target]);

  if (target === null) {
    return <span>—</span>;
  }

  const fmt = format || defaultCountFormat;
  const shownVal = display === null ? 0 : display;

  return (
    <>
      <span aria-hidden="true">{fmt(shownVal)}</span>
      <span className="sr-only">{fmt(target)}</span>
    </>
  );
}

function parsePercent(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const cleaned = String(raw).replace('%', '').replace(',', '.').trim();
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function formatPercentString(raw) {
  if (raw === null || raw === undefined || raw === '') return '—';
  return String(raw).trim().replace('.', ',');
}

const formatOtifOneDecimal = (n) =>
  '%' + n.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function polarToCartesian(cx, cy, r, angleFromLeftDeg) {
  const rad = (Math.PI * (180 - angleFromLeftDeg)) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy - r * Math.sin(rad)
  };
}

const GAUGE_SEGMENTS = 24;
const GAUGE_CX = 120;
const GAUGE_CY = 114;
const GAUGE_R = 90;
const GAUGE_SLOT_DEG = 180 / GAUGE_SEGMENTS;
const GAUGE_GAP_DEG = 1.6;

const GAUGE_ARCS = Array.from({ length: GAUGE_SEGMENTS }, (_, i) => {
  const startDeg = i * GAUGE_SLOT_DEG + GAUGE_GAP_DEG / 2;
  const endDeg = (i + 1) * GAUGE_SLOT_DEG - GAUGE_GAP_DEG / 2;
  const start = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R, startDeg);
  const end = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R, endDeg);
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${GAUGE_R} ${GAUGE_R} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
});

export function OtifGauge({ otif }) {
  const score = parsePercent(otif?.otifScore);
  const slaTargetNum = parsePercent(otif?.slaTarget) ?? 90;
  const slaTargetLabel = Number.isInteger(slaTargetNum)
    ? `%${slaTargetNum}`
    : `%${slaTargetNum.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`;
  const overdueCount = toFiniteNumber(otif?.overdueOpenCount);

  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (score !== null && !entered) setEntered(true);
  }, [score, entered]);

  const clampedScore = score === null ? 0 : Math.max(0, Math.min(100, score));
  const filledCount = score === null ? 0 : Math.round((clampedScore / 100) * GAUGE_SEGMENTS);
  const activeStroke =
    score === null
      ? 'var(--surface-3)'
      : score >= slaTargetNum
        ? 'var(--ok)'
        : score >= slaTargetNum * 0.7
          ? 'var(--warn)'
          : 'var(--crit)';

  const tickDeg = (Math.max(0, Math.min(100, slaTargetNum)) / 100) * 180;
  const tickInner = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R - 12, tickDeg);
  const tickOuter = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R + 13, tickDeg);

  return (
    <div className="panel otif-card">
      <div className="panel-header">
        <h2>Zamanında ve eksiksiz teslim</h2>
        <span className="panel-sub">OTIF · son 7 gün · hedef {slaTargetLabel}</span>
      </div>

      <div className={`otif-gauge${entered ? ' is-entered' : ''}`}>
        <svg viewBox="0 0 240 124" className="otif-gauge-svg" aria-hidden="true">
          {GAUGE_ARCS.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke={i < filledCount ? activeStroke : 'var(--surface-3)'}
              strokeWidth="18"
              strokeLinecap="butt"
              className="otif-seg"
              style={{ '--i': i }}
            />
          ))}
          <line
            x1={tickInner.x.toFixed(2)}
            y1={tickInner.y.toFixed(2)}
            x2={tickOuter.x.toFixed(2)}
            y2={tickOuter.y.toFixed(2)}
            stroke="var(--text-1)"
            strokeWidth="2"
            strokeLinecap="butt"
          />
        </svg>
        <div className="otif-gauge-value">
          <CountUp value={score} format={formatOtifOneDecimal} />
        </div>
      </div>

      {score === null ? (
        <div className="otif-empty">Henüz değerlendirilecek teslimat yok</div>
      ) : (
        <div className="otif-stats">
          <div className="otif-stat">
            <span className="otif-stat-label">Zamanında</span>
            <span className="otif-stat-val">{formatPercentString(otif?.onTimeRate)}</span>
          </div>
          <div className="otif-stat">
            <span className="otif-stat-label">Eksiksiz</span>
            <span className="otif-stat-val">{formatPercentString(otif?.inFullRate)}</span>
          </div>
        </div>
      )}

      {overdueCount !== null && overdueCount > 0 && (
        <div className="otif-overdue">
          {Math.round(overdueCount).toLocaleString('tr-TR')} gecikmiş açık sipariş
        </div>
      )}
    </div>
  );
}

export function WaitingOrdersCard({ waiting, dispatching, loaded }) {
  const safeWaiting = loaded ? Math.max(0, toFiniteNumber(waiting) ?? 0) : null;
  const safeDispatching = loaded ? Math.max(0, toFiniteNumber(dispatching) ?? 0) : null;

  const noteText = !loaded
    ? '—'
    : safeWaiting === 0
      ? 'Bekleyen sipariş yok'
      : `${Math.round(safeDispatching).toLocaleString('tr-TR')} sipariş dağıtımda`;

  return (
    <div className="waiting-card">
      <div className="waiting-card-title">Bekleyen siparişler</div>
      <div className="waiting-card-body">
        <div className="waiting-card-num">
          <RollingNumber value={safeWaiting} showDelta />
        </div>
        <div className="waiting-card-foot">
          <div className="waiting-card-note">{noteText}</div>
          <Link to="/erp" className="waiting-card-btn">
            Siparişleri aç
          </Link>
        </div>
      </div>
    </div>
  );
}

const AXIS_TICKS = [
  { hour: 0, label: '00', align: 'left' },
  { hour: 6, label: '06', align: 'center' },
  { hour: 9, label: '09', align: 'center' },
  { hour: 12, label: '12', align: 'center' },
  { hour: 18, label: '18', align: 'center' },
  { hour: 23, label: '23', align: 'right' }
];

export function HourlyFlowChart({ hourly, currentHour }) {
  const hasHourly = Array.isArray(hourly) && hourly.length > 0;
  const [activeHour, setActiveHour] = useState(null);
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    if (hasHourly && !entered) setEntered(true);
  }, [hasHourly, entered]);

  const items = hasHourly
    ? Array.from({ length: 24 }, (_, h) => {
        const found = hourly.find((x) => x && toFiniteNumber(x.hour) === h);
        const deliveries = found ? Math.max(0, toFiniteNumber(found.deliveries) ?? 0) : 0;
        const orders = found ? Math.max(0, toFiniteNumber(found.orders) ?? 0) : 0;
        return { hour: h, deliveries, orders };
      })
    : [];

  const curHourRaw = toFiniteNumber(currentHour);
  const curHour = curHourRaw !== null ? Math.max(0, Math.min(23, Math.floor(curHourRaw))) : null;

  const maxVal = items.reduce((m, it) => Math.max(m, it.deliveries, it.orders), 1);
  const totalDeliveries = items.reduce((s, it) => s + it.deliveries, 0);
  const totalOrders = items.reduce((s, it) => s + it.orders, 0);

  const curItem = curHour !== null && items[curHour] ? items[curHour] : null;
  const calloutStyle =
    curHour === null
      ? undefined
      : curHour <= 4
        ? { left: '0%', transform: 'none' }
        : curHour >= 19
          ? { right: '0%', left: 'auto', transform: 'none' }
          : { left: `${((curHour + 0.5) / 24) * 100}%`, transform: 'translateX(-50%)' };

  const activeItem = activeHour !== null && items[activeHour] ? items[activeHour] : null;
  const summaryLine = activeItem
    ? `${String(activeItem.hour).padStart(2, '0')}:00 · ${Math.round(activeItem.deliveries).toLocaleString('tr-TR')} teslimat, ${Math.round(activeItem.orders).toLocaleString('tr-TR')} sipariş`
    : `Bugün toplam ${Math.round(totalDeliveries).toLocaleString('tr-TR')} teslimat, ${Math.round(totalOrders).toLocaleString('tr-TR')} sipariş`;

  return (
    <div className="panel flow-card">
      <div className="panel-header">
        <div>
          <h2>Bugünün akışı</h2>
          <div className="panel-sub">Saat saat teslimat ve sipariş</div>
        </div>
        <div className="flow-legend" aria-hidden="true">
          <span className="flow-legend-item">
            <span className="flow-swatch flow-swatch-delivery" />
            Teslimat
          </span>
          <span className="flow-legend-item">
            <span className="flow-swatch flow-swatch-order" />
            Sipariş
          </span>
        </div>
      </div>

      {!hasHourly ? (
        <div className="flow-empty">Veri bekleniyor…</div>
      ) : (
        <div className="flow-body">
          <div
            className={`flow-chart${entered ? ' is-entered' : ''}`}
            role="group"
            aria-label={`Bugünün saatlik akışı: toplam ${Math.round(totalDeliveries).toLocaleString('tr-TR')} teslimat, ${Math.round(totalOrders).toLocaleString('tr-TR')} sipariş`}
          >
            <div className="flow-callout-row">
              {curItem && (
                <div className="flow-now-label" style={calloutStyle}>
                  Şu an · {Math.round(curItem.deliveries).toLocaleString('tr-TR')} teslimat
                </div>
              )}
            </div>

            <div className="flow-plot">
              <div
                className="flow-band"
                style={{ left: `${(9 / 24) * 100}%`, width: `${(9 / 24) * 100}%` }}
                aria-hidden="true"
              >
                <span className="flow-band-caption">teslimat saatleri</span>
              </div>

              <div className="flow-bars">
                {items.map((item) => {
                  const isFuture = curHour !== null && item.hour > curHour;
                  const isCurrent = curHour !== null && item.hour === curHour;
                  const deliveryPct = Math.max(0, Math.min(100, (item.deliveries / maxVal) * 100));
                  const orderPct = Math.max(0, Math.min(100, (item.orders / maxVal) * 100));
                  const isActive = activeHour === item.hour;

                  return (
                    <button
                      key={item.hour}
                      type="button"
                      className={`flow-col${isActive ? ' is-active' : ''}${isFuture ? ' is-future' : ''}`}
                      onMouseEnter={() => setActiveHour(item.hour)}
                      onMouseLeave={() => setActiveHour(null)}
                      onFocus={() => setActiveHour(item.hour)}
                      onBlur={() => setActiveHour(null)}
                      aria-label={`${String(item.hour).padStart(2, '0')}:00, ${Math.round(item.deliveries).toLocaleString('tr-TR')} teslimat, ${Math.round(item.orders).toLocaleString('tr-TR')} sipariş`}
                    >
                      <span className="flow-bar-track">
                        {isFuture ? (
                          <span className="flow-baseline" />
                        ) : (
                          <>
                            {item.deliveries > 0 && (
                              <span
                                className={`flow-bar-fill${isCurrent ? ' is-current' : ''}`}
                                style={{ height: `${deliveryPct}%`, '--i': item.hour }}
                              />
                            )}
                            {item.orders > 0 && (
                              <span
                                className="flow-order-marker"
                                style={{ bottom: `calc(${orderPct}% - 2px)` }}
                              />
                            )}
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flow-axis" aria-hidden="true">
              {AXIS_TICKS.map((tick) => {
                const posStyle =
                  tick.align === 'left'
                    ? { left: '0%' }
                    : tick.align === 'right'
                      ? { right: '0%' }
                      : { left: `${((tick.hour + 0.5) / 24) * 100}%`, transform: 'translateX(-50%)' };
                return (
                  <span key={tick.hour} className="flow-axis-tick" style={posStyle}>
                    {tick.label}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="flow-summary">
            {summaryLine}
          </div>
        </div>
      )}
    </div>
  );
}
