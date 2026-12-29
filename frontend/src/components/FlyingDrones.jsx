import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plane, Video } from 'lucide-react';
import { EmptyState, Plate, Skeleton } from './ui';

const STAGE_LABELS = {
  yaklasiyor: 'Mahalleye uçuyor',
  teslimatta: 'Paketi bırakıyor',
  donuyor: 'Depoya dönüyor'
};

function isFiniteNum(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function isFlyingDrone(drone) {
  if (!drone) return false;
  if (drone.status === 'Transferde' || drone.status === 'Yolda') return true;
  return drone.status == null && Boolean(drone.mission);
}

function formatWeight(value) {
  if (!isFiniteNum(value)) return null;
  return `${Number(value).toLocaleString('tr-TR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  })} kg`;
}

function formatCountdown(kalanSn, simSpeed, receivedAt, now) {
  if (!isFiniteNum(kalanSn)) return null;
  if (!isFiniteNum(simSpeed)) return null;
  const speed = Number(simSpeed);
  if (speed === 0) return 'Saat durdu';
  if (speed < 0) return null;

  const elapsedSec = isFiniteNum(receivedAt) ? Math.max(0, (now - Number(receivedAt)) / 1000) : 0;
  const kalanSim = Number(kalanSn) - elapsedSec * speed;
  const realSec = Math.round(kalanSim / speed);

  if (realSec <= 0) return 'az kaldı';
  if (realSec < 60) return `${realSec} sn`;

  const mins = Math.floor(realSec / 60);
  const secs = realSec % 60;
  return secs > 0 ? `${mins} dk ${secs} sn` : `${mins} dk`;
}

function rowRank(drone) {
  const mission = drone?.mission;
  if (mission?.izlenebilir) return 0;
  if (mission?.asama === 'teslimatta') return 1;
  if (mission?.asama === 'yaklasiyor') return 2;
  if (mission?.asama === 'donuyor') return 3;
  if (mission?.phase && /dön/i.test(String(mission.phase))) return 3;
  return 2;
}

function stageLabel(drone) {
  const mission = drone?.mission;
  if (mission?.asama && STAGE_LABELS[mission.asama]) {
    return STAGE_LABELS[mission.asama];
  }
  return mission?.phase || drone?.status || 'Uçuşta';
}

export default function FlyingDrones({
  drones = [],
  simSpeed = 1,
  receivedAt = null,
  loaded = false,
  onSelect,
  selectedId = null
}) {
  const [now, setNow] = useState(() => performance.now());

  const sortedFlying = useMemo(() => {
    const list = (Array.isArray(drones) ? drones : []).filter(isFlyingDrone);
    return [...list].sort((a, b) => {
      const rankDiff = rowRank(a) - rowRank(b);
      if (rankDiff !== 0) return rankDiff;

      const aRem = isFiniteNum(a.mission?.kalanSn) ? Number(a.mission.kalanSn) : Infinity;
      const bRem = isFiniteNum(b.mission?.kalanSn) ? Number(b.mission.kalanSn) : Infinity;
      if (aRem !== bRem) return aRem - bRem;

      const plateCmp = String(a.plate || '').localeCompare(String(b.plate || ''), 'tr');
      if (plateCmp !== 0) return plateCmp;
      return String(a.id ?? '').localeCompare(String(b.id ?? ''));
    });
  }, [drones]);

  const shouldTick = sortedFlying.length > 0 && isFiniteNum(simSpeed) && Number(simSpeed) > 0;

  useEffect(() => {
    setNow(performance.now());
    if (!shouldTick) return undefined;
    const id = setInterval(() => {
      setNow(performance.now());
    }, 1000);
    return () => clearInterval(id);
  }, [shouldTick, receivedAt]);

  return (
    <div className="panel op-panel-flush op-flying-panel">
      <div className="panel-header op-panel-head">
        <h2>Şu an uçanlar</h2>
        <span className="panel-sub">{loaded ? `${sortedFlying.length} drone` : '—'}</span>
      </div>
      <div className="op-flying-list">
        {!loaded ? (
          <div className="op-panel-body">
            <Skeleton rows={6} height={18} />
          </div>
        ) : sortedFlying.length === 0 ? (
          <EmptyState icon={Plane} title="Şu an uçan drone yok">
            Uygun sipariş gelince drone&apos;lar 09:00–18:00 arasında kendiliğinden kalkar.
          </EmptyState>
        ) : (
          <div>
            {sortedFlying.map(drone => {
              const mission = drone.mission;
              const izlenebilir = Boolean(mission?.izlenebilir);
              const isSelected = selectedId != null && String(selectedId) === String(drone.id);
              const customer = typeof mission?.customerName === 'string' ? mission.customerName.trim() : '';
              const weight = formatWeight(mission?.weightKg);
              const detailText = [customer, weight].filter(Boolean).join(' · ');
              const countdownText = formatCountdown(mission?.kalanSn, simSpeed, receivedAt, now);
              const pct = isFiniteNum(mission?.progressPct)
                ? Math.max(0, Math.min(100, Math.round(Number(mission.progressPct))))
                : null;

              return (
                <div
                  key={drone.id}
                  className={`op-flying-row${isSelected ? ' is-selected' : ''}${izlenebilir ? ' is-live' : ''}`}
                >
                  <button
                    type="button"
                    className="op-flying-main"
                    aria-pressed={isSelected}
                    onClick={() => onSelect && onSelect(drone.id)}
                  >
                    <span className="op-flying-top">
                      <Plate value={drone.plate} />
                      {izlenebilir && (
                        <span className="badge badge-info op-flying-live-badge">3B canlı</span>
                      )}
                    </span>
                    {detailText && <span className="op-flying-detail">{detailText}</span>}
                    <span className="op-flying-meta">
                      <span className="op-flying-stage">{stageLabel(drone)}</span>
                      {countdownText && <span className="op-flying-eta">{countdownText}</span>}
                    </span>
                    {pct !== null && (
                      <span className="op-flying-progress" aria-hidden="true">
                        <span className="op-flying-progress-fill" style={{ width: `${pct}%` }} />
                      </span>
                    )}
                  </button>
                  <div className="op-flying-action">
                    <Link
                      to={`/drones/${drone.id}/live`}
                      className={`btn btn-sm${izlenebilir ? ' btn-primary' : ''}`}
                    >
                      <Video size={14} aria-hidden="true" /> Canlı izle
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
