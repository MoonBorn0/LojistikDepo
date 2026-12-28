import { useEffect, useMemo, useRef, useState } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import { EmptyState } from './ui';
import './profit.css';

const COST_PARTS = [
  { key: 'goods', label: 'Mal bedeli', color: 'var(--container-blue)' },
  { key: 'fuel', label: 'Yakıt', color: 'var(--warn)' },
  { key: 'driver', label: 'Sürücü', color: 'var(--violet)' },
  { key: 'wear', label: 'Yıpranma', color: 'var(--text-3)' },
  { key: 'drone', label: 'Drone', color: 'var(--container-rust)' }
];

const PLOT_HEIGHT = 260;
const TOP_PAD = 26;
const BOTTOM_PAD = 8;
const USABLE_HEIGHT = PLOT_HEIGHT - TOP_PAD - BOTTOM_PAD;
const OTHER_THRESHOLD = 0.005;

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function shortMoney(value) {
  const num = toFiniteNumber(value);
  if (num === null) return '—';
  const abs = Math.abs(num);
  if (abs < 0.5) return '₺0';
  const sign = num < 0 ? '−' : '';

  if (abs >= 999_500_000) {
    const scaled = abs / 1_000_000_000;
    const digits = scaled < 10 ? 2 : scaled < 100 ? 1 : 0;
    return `${sign}₺${scaled.toLocaleString('tr-TR', { maximumFractionDigits: digits })} Mr`;
  }
  if (abs >= 999_500) {
    const scaled = abs / 1_000_000;
    const digits = scaled < 10 ? 2 : scaled < 100 ? 1 : 0;
    return `${sign}₺${scaled.toLocaleString('tr-TR', { maximumFractionDigits: digits })} Mn`;
  }
  if (abs >= 999.5) {
    const scaled = abs / 1_000;
    const digits = scaled < 100 ? 1 : 0;
    return `${sign}₺${scaled.toLocaleString('tr-TR', { maximumFractionDigits: digits })} B`;
  }
  return `${sign}₺${Math.round(abs).toLocaleString('tr-TR')}`;
}

function turkishPercentWithSuffix(formattedPct) {
  if (!formattedPct || formattedPct === '—') return '—';
  const clean = formattedPct.replace(/^−/, '').replace(/^%/, '').replace(/\./g, '');
  const parts = clean.split(',');
  const decimalPart = parts[1];
  const DIGIT_SUFFIX = {
    '1': "'i",
    '2': "'si",
    '3': "'ü",
    '4': "'ü",
    '5': "'i",
    '6': "'sı",
    '7': "'si",
    '8': "'i",
    '9': "'u"
  };

  let suffix = "'i";
  if (decimalPart && decimalPart.length > 0) {
    const lastDigit = decimalPart[decimalPart.length - 1];
    suffix = DIGIT_SUFFIX[lastDigit] || "'ı";
  } else {
    const intPart = parts[0] || '0';
    const lastDigit = intPart[intPart.length - 1];
    if (lastDigit !== '0') {
      suffix = DIGIT_SUFFIX[lastDigit] || "'i";
    } else if (intPart === '0') {
      suffix = "'ı";
    } else if (intPart.endsWith('000')) {
      suffix = "'i";
    } else if (intPart.endsWith('00')) {
      suffix = "'ü";
    } else {
      const lastTwo = intPart.slice(-2);
      const TENS_SUFFIX = {
        '10': "'u",
        '20': "'si",
        '30': "'u",
        '40': "'ı",
        '50': "'si",
        '60': "'ı",
        '70': "'i",
        '80': "'i",
        '90': "'ı"
      };
      suffix = TENS_SUFFIX[lastTwo] || "'ı";
    }
  }
  return `${formattedPct}${suffix}`;
}

export default function ProfitWaterfall({ totals, money, percent }) {
  const [hoverKey, setHoverKey] = useState(null);
  const [focusKey, setFocusKey] = useState(null);
  const [pinnedKey, setPinnedKey] = useState(null);
  const [canAnimate, setCanAnimate] = useState(false);

  const verticalBtnRefs = useRef([]);
  const horizontalBtnRefs = useRef([]);

  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setCanAnimate(true);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);

  const model = useMemo(() => {
    const revenue = toFiniteNumber(totals?.revenue);
    if (revenue === null || revenue <= 0) return null;

    const profit = toFiniteNumber(totals?.profit);
    const columns = [];

    columns.push({
      key: 'revenue',
      kind: 'total',
      label: 'Satış',
      value: revenue,
      sharePct: 100,
      start: 0,
      end: revenue,
      low: 0,
      high: revenue,
      color: 'var(--accent)'
    });

    let running = revenue;
    let knownPartsSum = 0;

    for (const part of COST_PARTS) {
      const val = toFiniteNumber(totals?.[part.key]);
      if (val === null) {
        columns.push({
          key: part.key,
          kind: 'cost',
          label: part.label,
          value: null,
          sharePct: null,
          start: running,
          end: running,
          low: running,
          high: running,
          color: part.color
        });
      } else {
        const next = running - val;
        knownPartsSum += val;
        columns.push({
          key: part.key,
          kind: 'cost',
          label: part.label,
          value: val,
          sharePct: (val / revenue) * 100,
          start: running,
          end: next,
          low: Math.min(running, next),
          high: Math.max(running, next),
          color: part.color
        });
        running = next;
      }
    }

    if (profit !== null) {
      const expectedCost = revenue - profit;
      const rest = expectedCost - knownPartsSum;
      if (Math.abs(rest) > revenue * OTHER_THRESHOLD) {
        const next = running - rest;
        columns.push({
          key: 'other',
          kind: 'cost',
          label: 'Diğer',
          value: rest,
          sharePct: (rest / revenue) * 100,
          start: running,
          end: next,
          low: Math.min(running, next),
          high: Math.max(running, next),
          color: 'var(--text-2)'
        });
        running = next;
      }
    }

    const isNegativeProfit = profit !== null && profit < 0;
    columns.push({
      key: 'profit',
      kind: 'result',
      label: 'Kalan kâr',
      value: profit,
      sharePct: profit !== null ? (profit / revenue) * 100 : null,
      start: 0,
      end: profit !== null ? profit : 0,
      low: profit !== null ? Math.min(0, profit) : 0,
      high: profit !== null ? Math.max(0, profit) : 0,
      color: isNegativeProfit ? 'var(--crit)' : 'var(--ok)',
      isNegative: isNegativeProfit
    });

    let maxVal = revenue;
    let minVal = 0;
    for (const col of columns) {
      if (col.high > maxVal) maxVal = col.high;
      if (col.low < minVal) minVal = col.low;
    }
    const span = Math.max(1, maxVal - minVal);

    const enriched = columns.map((col, idx) => {
      const shareText = percent(col.sharePct);
      const shortVal = shortMoney(col.value);
      const fullVal = money(col.value);

      let detailText = '';
      if (col.kind === 'total') {
        detailText = `Satış: ${fullVal} · satışın %100'ü`;
      } else if (col.kind === 'result') {
        if (col.value === null) {
          detailText = 'Kalan kâr: —';
        } else if (col.value < 0) {
          const absPct = percent(Math.abs(col.sharePct));
          detailText = `Kalan kâr: ${fullVal} · satışın ${turkishPercentWithSuffix(absPct)} kadar zarar`;
        } else {
          detailText = `Kalan kâr: ${fullVal} · satışın ${turkishPercentWithSuffix(shareText)}`;
        }
      } else if (col.value === null) {
        detailText = `${col.label}: — · sonrasında ${money(col.end)} kalıyor`;
      } else {
        const pctLabel = turkishPercentWithSuffix(percent(Math.abs(col.sharePct)));
        detailText = `${col.label}: ${fullVal} · satışın ${pctLabel} · sonrasında ${money(col.end)} kalıyor`;
      }

      const nextCol = columns[idx + 1] || null;
      let connectorValue = null;
      if (nextCol) {
        if (nextCol.kind === 'result') {
          connectorValue = nextCol.value !== null ? nextCol.end : null;
        } else {
          connectorValue = col.end;
        }
      }

      return {
        ...col,
        shortVal,
        fullVal,
        shareText,
        detailText,
        connectorValue
      };
    });

    let defaultSummary = 'Kalan kâr hesaplanamadı.';
    let defaultIsLoss = false;
    if (profit !== null) {
      const per100 = (profit / revenue) * 100;
      const roundedPer100 = Math.round(Math.abs(per100) * 10) / 10;
      const formattedPer100 = roundedPer100.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
      if (per100 < 0 && roundedPer100 > 0) {
        defaultSummary = `Her 100 liralık satıştan ₺${formattedPer100} zarar ediliyor.`;
        defaultIsLoss = true;
      } else {
        defaultSummary = `Her 100 liralık satıştan ₺${formattedPer100} kalıyor.`;
      }
    }

    return {
      columns: enriched,
      minVal,
      maxVal,
      span,
      defaultSummary,
      defaultIsLoss
    };
  }, [totals, money, percent]);

  if (!model) {
    return <EmptyState icon={ChartNoAxesCombined} title="Gösterilecek satış yok" />;
  }

  const { columns, minVal, maxVal, span, defaultSummary, defaultIsLoss } = model;
  const activeKey = hoverKey ?? focusKey ?? pinnedKey;
  const activeCol = activeKey ? columns.find(col => col.key === activeKey) || null : null;

  const yOf = (val) => TOP_PAD + ((maxVal - val) / span) * USABLE_HEIGHT;
  const xPctOf = (val) => ((val - minVal) / span) * 100;
  const zeroY = yOf(0);
  const zeroXPct = xPctOf(0);

  const handleTogglePin = (key) => {
    setPinnedKey(prev => (prev === key ? null : key));
    setFocusKey(null);
  };

  const handleKeyDown = (event, idx, refs, orientation) => {
    const prevKey = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
    const nextKey = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown';

    if (event.key === prevKey) {
      event.preventDefault();
      const target = refs.current[(idx - 1 + columns.length) % columns.length];
      target?.focus();
    } else if (event.key === nextKey) {
      event.preventDefault();
      const target = refs.current[(idx + 1) % columns.length];
      target?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      refs.current[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      refs.current[columns.length - 1]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setPinnedKey(null);
      setFocusKey(null);
      setHoverKey(null);
    }
  };

  return (
    <div
      className={`profit-wf${canAnimate ? ' is-animated' : ''}`}
      role="group"
      aria-label="Satış gelirinin gider ve kâr şelalesi"
    >
      <div
        className="profit-wf-v"
        style={{ '--profit-wf-cols': columns.length }}
        onMouseLeave={() => setHoverKey(null)}
      >
        <div className="profit-wf-stage">
          <span
            className="profit-wf-zero"
            style={{ top: `${zeroY}px` }}
            aria-hidden="true"
          />

          <div className="profit-wf-cols">
            {columns.map((col, idx) => {
              const yHigh = yOf(col.high);
              const yLow = yOf(col.low);
              const rawHeight = yLow - yHigh;
              const isEmptyBar = col.value === null || rawHeight < 0.5;
              const barHeight = isEmptyBar ? 2 : Math.max(2, rawHeight);
              const barTop = isEmptyBar
                ? Math.min(PLOT_HEIGHT - BOTTOM_PAD - 2, Math.max(TOP_PAD, yHigh - 1))
                : Math.min(PLOT_HEIGHT - BOTTOM_PAD - barHeight, yHigh);
              const valTop = Math.max(2, barTop - 21);
              const connY = col.connectorValue !== null ? yOf(col.connectorValue) : null;
              const isActive = activeCol?.key === col.key;

              const barShapeClass =
                col.kind === 'total' || (col.kind === 'result' && !col.isNegative)
                  ? ' is-from-zero-up'
                  : col.kind === 'result' && col.isNegative
                    ? ' is-from-zero-down'
                    : '';

              return (
                <button
                  key={col.key}
                  ref={el => { verticalBtnRefs.current[idx] = el; }}
                  type="button"
                  className={`profit-wf-col${isActive ? ' is-active' : ''}`}
                  title={col.detailText}
                  aria-label={col.detailText}
                  aria-pressed={pinnedKey === col.key}
                  onMouseEnter={() => setHoverKey(col.key)}
                  onFocus={() => setFocusKey(col.key)}
                  onBlur={() => setFocusKey(null)}
                  onClick={() => handleTogglePin(col.key)}
                  onKeyDown={e => handleKeyDown(e, idx, verticalBtnRefs, 'vertical')}
                >
                  <span className="profit-wf-plot" aria-hidden="true">
                    {connY !== null && (
                      <span
                        className="profit-wf-conn"
                        style={{ top: `${connY}px` }}
                      />
                    )}
                    <span
                      className={`profit-wf-val${col.isNegative ? ' is-crit' : ''}`}
                      style={{ top: `${valTop}px` }}
                    >
                      {col.shortVal}
                    </span>
                    <span
                      className={`profit-wf-bar${barShapeClass}${col.value === null ? ' is-unknown' : ''}`}
                      style={{
                        top: `${barTop}px`,
                        height: `${barHeight}px`,
                        background: col.value === null ? 'var(--line-strong)' : col.color
                      }}
                    />
                  </span>
                  <span className="profit-wf-meta" aria-hidden="true">
                    <span className="profit-wf-name">{col.label}</span>
                    <span className="profit-wf-share">{col.shareText}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        className="profit-wf-h"
        onMouseLeave={() => setHoverKey(null)}
      >
        {columns.map((col, idx) => {
          const rawLeft = xPctOf(col.low);
          const rawRight = xPctOf(col.high);
          const rawWidth = rawRight - rawLeft;
          const isEmptyBar = col.value === null || rawWidth < 0.4;
          const barLeft = isEmptyBar || rawWidth < 1.5
            ? Math.min(98.5, Math.max(0, rawLeft))
            : rawLeft;
          const barWidth = isEmptyBar ? 0 : rawWidth;
          const isActive = activeCol?.key === col.key;

          return (
            <button
              key={col.key}
              ref={el => { horizontalBtnRefs.current[idx] = el; }}
              type="button"
              className={`profit-wf-hrow${isActive ? ' is-active' : ''}`}
              title={col.detailText}
              aria-label={col.detailText}
              aria-pressed={pinnedKey === col.key}
              onMouseEnter={() => setHoverKey(col.key)}
              onFocus={() => setFocusKey(col.key)}
              onBlur={() => setFocusKey(null)}
              onClick={() => handleTogglePin(col.key)}
              onKeyDown={e => handleKeyDown(e, idx, horizontalBtnRefs, 'horizontal')}
            >
              <span className="profit-wf-hhead" aria-hidden="true">
                <span className="profit-wf-hlabel">
                  <span className="profit-wf-hname">{col.label}</span>
                  <span className="profit-wf-hshare">{col.shareText}</span>
                </span>
                <span className={`profit-wf-hval${col.isNegative ? ' is-crit' : ''}`}>
                  {col.shortVal}
                </span>
              </span>
              <span className="profit-wf-htrack" aria-hidden="true">
                <span
                  className="profit-wf-hzero"
                  style={{ left: `${zeroXPct}%` }}
                />
                <span
                  className={`profit-wf-hbar${isEmptyBar ? ' is-mark' : ''}`}
                  style={{
                    left: `${barLeft}%`,
                    width: isEmptyBar ? '2px' : `${barWidth}%`,
                    background: col.value === null ? 'var(--line-strong)' : col.color
                  }}
                />
              </span>
            </button>
          );
        })}
      </div>

      <div className="profit-wf-summary" aria-live="polite">
        {activeCol ? (
          <span className="profit-wf-summary-active">
            <span
              className="profit-wf-swatch"
              style={{ background: activeCol.value === null ? 'var(--line-strong)' : activeCol.color }}
              aria-hidden="true"
            />
            <span>{activeCol.detailText}</span>
          </span>
        ) : (
          <span className={defaultIsLoss ? 'profit-wf-summary-crit' : ''}>
            {defaultSummary}
          </span>
        )}
      </div>
    </div>
  );
}
