import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import './cargo.css';

const STEP_INTERVAL_MS = 1800;

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parseOptionalPercent(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const parsed = parseFloat(String(value).replace('%', '').replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function readPositiveDim(...vals) {
  for (const v of vals) {
    const n = toFiniteNumber(v);
    if (n !== null && n > 0) return n;
  }
  return null;
}

function isSkippedStop(stop) {
  if (!stop) return true;
  if (stop.isPickup || stop.isReturn) return true;
  const status = String(stop.status || '').toLocaleLowerCase('tr-TR');
  return (
    status.includes('alım') ||
    status.includes('alim') ||
    status.includes('iade') ||
    status.includes('pickup')
  );
}

function itemVolume(item) {
  const l = toFiniteNumber(item?.dimL);
  const w = toFiniteNumber(item?.dimW);
  const h = toFiniteNumber(item?.dimH);
  if (l === null || w === null || h === null || l <= 0 || w <= 0 || h <= 0) return null;
  return l * w * h;
}

function sumWeight(items) {
  if (items.length === 0) return 0;
  let total = 0;
  let hasAny = false;
  for (const item of items) {
    const w = toFiniteNumber(item?.weightKg);
    if (w !== null && w >= 0) {
      total += w;
      hasAny = true;
    }
  }
  return hasAny ? total : null;
}

function sumVolume(items) {
  let total = 0;
  let hasAny = false;
  for (const item of items) {
    const v = itemVolume(item);
    if (v !== null) {
      total += v;
      hasAny = true;
    }
  }
  return { total, hasAny };
}

function resolveItemStop(value) {
  const n = toFiniteNumber(value);
  return n !== null && n >= 1 ? n : 1;
}

function formatKg(value) {
  if (value === null) return '—';
  return `${Math.round(value).toLocaleString('tr-TR')} kg`;
}

function buildStopSet(list, count) {
  const set = new Set();
  for (let i = 0; i < count && i < list.length; i += 1) {
    set.add(list[i].stopNum);
  }
  return set;
}

export default function UnloadPlayer({
  stops,
  packing,
  boxDims,
  vehicleType = 'TRUCK',
  stopColor,
  onPreviewStopsChange
}) {
  const placed = useMemo(
    () => (Array.isArray(packing?.placedItems) ? packing.placedItems : []),
    [packing]
  );

  const playableStops = useMemo(() => {
    const counts = new Map();
    for (const item of placed) {
      const stopNum = resolveItemStop(item?.destinationStop);
      counts.set(stopNum, (counts.get(stopNum) || 0) + 1);
    }

    const candidates = [];
    const seen = new Set();
    const rawStops = Array.isArray(stops) ? stops : [];
    const sorted = [...rawStops]
      .map((s) => ({ raw: s, stopNum: toFiniteNumber(s?.stop) }))
      .filter((entry) => entry.stopNum !== null)
      .sort((a, b) => a.stopNum - b.stopNum);

    for (const { raw, stopNum } of sorted) {
      if (seen.has(stopNum)) continue;
      if (isSkippedStop(raw)) continue;
      const boxCount = counts.get(stopNum) || 0;
      if (boxCount <= 0) continue;
      seen.add(stopNum);
      candidates.push({
        stopNum,
        label: String(raw.customerName || raw.warehouseName || '').trim(),
        boxCount,
        color: stopColor(stopNum)
      });
    }
    return candidates;
  }, [stops, placed, stopColor]);

  const playableStopsRef = useRef(playableStops);

  useEffect(() => {
    playableStopsRef.current = playableStops;
  }, [playableStops]);

  const totalSteps = playableStops.length;
  const [player, setPlayer] = useState({ step: 0, playing: false, finished: false });

  useEffect(() => {
    if (!player.playing) return undefined;
    const timerId = setTimeout(() => {
      const list = playableStopsRef.current;
      if (player.step >= list.length) {
        setPlayer({ step: list.length, playing: false, finished: true });
      } else {
        const nextStep = player.step + 1;
        setPlayer({ step: nextStep, playing: true, finished: false });
        onPreviewStopsChange(buildStopSet(list, nextStep));
      }
    }, STEP_INTERVAL_MS);
    return () => clearTimeout(timerId);
  }, [player.playing, player.step, onPreviewStopsChange]);

  const clampedStep = Math.min(player.step, totalSteps);
  const unloadedSet = useMemo(
    () => buildStopSet(playableStops, clampedStep),
    [playableStops, clampedStep]
  );

  const metrics = useMemo(() => {
    const remainingItems = unloadedSet.size === 0
      ? placed
      : placed.filter((item) => !unloadedSet.has(resolveItemStop(item?.destinationStop)));

    // Ağırlık durak kaydından gelir (üstteki toplamla aynı); koli ağırlığı yarım koliyi de dolu sayar
    const stopList = Array.isArray(stops) ? stops : [];
    const totalWeight = sumWeight(stopList);
    const remainingWeight = sumWeight(stopList.filter((s) => !unloadedSet.has(toFiniteNumber(s?.stop))));

    const kpiVolumePct = parseOptionalPercent(
      packing?.volumeUtilizationPct ?? packing?.volumeUtilization
    );
    const { total: totalItemVol, hasAny: hasTotalItemVol } = sumVolume(placed);
    const { total: remainingItemVol, hasAny: hasRemainingItemVol } = sumVolume(remainingItems);

    const isVan = vehicleType === 'VAN';
    const box = boxDims || packing?.box || packing?.cargoBox || null;
    const L = readPositiveDim(packing?.lengthCm, box?.lengthCm, packing?.trailerLength, packing?.length)
      || (isVan ? 340 : 1360);
    const W = readPositiveDim(packing?.widthCm, box?.widthCm, packing?.trailerWidth, packing?.width)
      || (isVan ? 175 : 245);
    const H = readPositiveDim(packing?.heightCm, box?.heightCm, packing?.trailerHeight, packing?.height)
      || (isVan ? 185 : 270);
    const trailerBoxVol = L * W * H;

    let remainingPct = null;
    if (remainingItems.length === 0) {
      remainingPct = 0;
    } else if (kpiVolumePct !== null) {
      if (hasTotalItemVol && totalItemVol > 0) {
        remainingPct = kpiVolumePct * (remainingItemVol / totalItemVol);
      } else if (placed.length > 0) {
        remainingPct = kpiVolumePct * (remainingItems.length / placed.length);
      }
    } else if (trailerBoxVol > 0 && hasRemainingItemVol) {
      remainingPct = (remainingItemVol / trailerBoxVol) * 100;
    }

    return {
      totalCount: placed.length,
      totalWeight,
      remainingCount: remainingItems.length,
      remainingWeight,
      remainingPct
    };
  }, [placed, stops, unloadedSet, packing, boxDims, vehicleType]);

  if (totalSteps === 0) return null;

  const isPreviewing = player.playing || clampedStep > 0 || player.finished;

  const handleTogglePlay = () => {
    if (player.playing) {
      setPlayer((prev) => ({ ...prev, playing: false }));
      return;
    }
    if (player.finished) return;
    if (clampedStep >= totalSteps) {
      setPlayer({ step: totalSteps, playing: false, finished: true });
      onPreviewStopsChange(buildStopSet(playableStops, totalSteps));
      return;
    }
    const nextStep = clampedStep + 1;
    setPlayer({ step: nextStep, playing: true, finished: false });
    onPreviewStopsChange(buildStopSet(playableStops, nextStep));
  };

  const handleReset = () => {
    setPlayer({ step: 0, playing: false, finished: false });
    onPreviewStopsChange(new Set());
  };

  const handleJumpTo = (index) => {
    const targetStep = index + 1;
    const finished = targetStep >= totalSteps;
    setPlayer({ step: targetStep, playing: false, finished });
    onPreviewStopsChange(buildStopSet(playableStops, targetStep));
  };

  const playLabel = player.playing
    ? 'Duraklat'
    : clampedStep > 0 && !player.finished
      ? 'Devam et'
      : 'Boşaltmayı oynat';

  const pctText = metrics.remainingPct !== null
    ? `%${Math.max(0, Math.round(metrics.remainingPct)).toLocaleString('tr-TR')} dolu`
    : '—';

  let mainText = '';
  let remText = '';

  if (player.finished) {
    mainText = 'Araç boş';
    remText = `Kalan ${metrics.remainingCount.toLocaleString('tr-TR')} koli · ${formatKg(metrics.remainingWeight)} · ${pctText}`;
  } else if (clampedStep > 0) {
    const activeStop = playableStops[clampedStep - 1];
    const countStr = `${activeStop.boxCount.toLocaleString('tr-TR')} koli iniyor`;
    mainText = activeStop.label
      ? `${activeStop.stopNum}. durak · ${activeStop.label} · ${countStr}`
      : `${activeStop.stopNum}. durak · ${countStr}`;
    remText = `Kalan ${metrics.remainingCount.toLocaleString('tr-TR')} koli · ${formatKg(metrics.remainingWeight)} · ${pctText}`;
  } else {
    mainText = `Başlangıç: ${metrics.totalCount.toLocaleString('tr-TR')} koli · ${formatKg(metrics.totalWeight)}`;
    remText = pctText !== '—' ? pctText : '';
  }

  return (
    <div className={`cg-player${isPreviewing ? ' is-previewing' : ''}`}>
      <div className="cg-bar">
        <div className="cg-actions">
          <button
            type="button"
            className={`btn btn-sm${player.finished ? '' : ' btn-primary'}`}
            onClick={handleTogglePlay}
            disabled={player.finished}
          >
            {player.playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
            <span>{playLabel}</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm${player.finished ? ' btn-primary' : ''}`}
            onClick={handleReset}
            disabled={!isPreviewing}
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>Başa al</span>
          </button>
        </div>

        <div className="cg-track" role="group" aria-label="Boşaltma durak adımları">
          {playableStops.map((stop, idx) => {
            const stepNum = idx + 1;
            const isDone = player.finished ? true : stepNum < clampedStep;
            const isCurrent = !player.finished && stepNum === clampedStep;
            const segClass = `cg-seg${isDone ? ' is-done' : isCurrent ? ' is-current' : ''}`;
            const labelDetail = stop.label ? `, ${stop.label}` : '';
            const ariaLabel = `${stop.stopNum}. durak${labelDetail}, ${stop.boxCount} koli — bu duraktan sonrasına atla`;

            return (
              <button
                key={stop.stopNum}
                type="button"
                className={segClass}
                style={{ '--cg-stop-color': stop.color }}
                onClick={() => handleJumpTo(idx)}
                aria-label={ariaLabel}
                aria-current={isCurrent ? 'step' : undefined}
                title={`${stop.stopNum}. durak${stop.label ? ` · ${stop.label}` : ''} (${stop.boxCount} koli)`}
              >
                {stop.stopNum}
              </button>
            );
          })}
        </div>

        {isPreviewing && (
          <span className="badge badge-info cg-preview-badge">Önizleme</span>
        )}
      </div>

      <div className="cg-status" role="status" aria-live="polite" aria-atomic="true">
        <span className="cg-status-main">{mainText}</span>
        {remText && <span className="cg-status-rem">{remText}</span>}
      </div>
    </div>
  );
}
