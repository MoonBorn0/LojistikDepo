import React, { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { Cpu, AlertTriangle, Activity, Sliders } from 'lucide-react';
import { API_URL } from '../config';
import { PageHeader, EmptyState, Skeleton, stripEmoji } from './ui';
import './planlama.css';

function toNum(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const fmtTL = (v) => {
  const n = toNum(v);
  return n === null ? '—' : `₺${Math.round(n).toLocaleString('tr-TR')}`;
};

const fmtDelay = (v) => {
  const n = toNum(v);
  if (n === null) return '—';
  const rounded = Math.round(n * 10) / 10;
  const formatted = rounded.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
  return rounded > 0 ? `+${formatted} saat` : `${formatted} saat`;
};

const fmtPercentDelta = (multiplier) => {
  const pct = Math.round((Number(multiplier) - 1) * 100);
  if (pct > 0) return `+%${pct}`;
  if (pct < 0) return `-%${Math.abs(pct)}`;
  return '%0';
};

function getRiskMeta(level) {
  const normalized = String(level ?? '').trim().toUpperCase();
  if (normalized === 'DÜŞÜK' || normalized === 'DUSUK') {
    return { stroke: 'var(--ok)', badge: 'badge-ok', label: 'Düşük risk' };
  }
  if (normalized === 'ORTA') {
    return { stroke: 'var(--warn)', badge: 'badge-warn', label: 'Orta risk' };
  }
  if (normalized === 'KRİTİK' || normalized === 'KRITIK' || normalized === 'YÜKSEK' || normalized === 'YUKSEK') {
    return { stroke: 'var(--crit)', badge: 'badge-crit', label: 'Kritik risk' };
  }
  return { stroke: 'var(--accent)', badge: 'badge-info', label: 'Belirsiz' };
}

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

function ResilienceGauge({ score, riskLevel }) {
  const numScore = toNum(score);
  const clamped = numScore === null ? 0 : Math.max(0, Math.min(100, numScore));
  const filledCount = numScore === null ? 0 : Math.round((clamped / 100) * GAUGE_SEGMENTS);
  const risk = getRiskMeta(riskLevel);
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    if (numScore !== null && !entered) setEntered(true);
  }, [numScore, entered]);

  return (
    <div className="panel">
      <div className="panel-header">
        <h2>Dayanıklılık puanı</h2>
        <span className={`badge ${risk.badge}`}>{risk.label}</span>
      </div>

      <div
        className={`plan-gauge-wrap${entered ? ' is-entered' : ''}`}
        role="img"
        aria-label={
          numScore !== null
            ? `Dayanıklılık puanı 100 üzerinden ${Math.round(clamped)}, ${risk.label}`
            : 'Dayanıklılık puanı yok'
        }
      >
        <svg viewBox="0 0 240 124" className="plan-gauge-svg" aria-hidden="true">
          {GAUGE_ARCS.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke={i < filledCount ? risk.stroke : 'var(--surface-3)'}
              strokeWidth="18"
              strokeLinecap="butt"
              className="plan-gauge-seg"
              style={{ '--i': i }}
            />
          ))}
        </svg>
        <div className="plan-gauge-value">
          {numScore !== null ? Math.round(clamped).toLocaleString('tr-TR') : '—'}
        </div>
      </div>

      <div className="plan-gauge-caption">100 üzerinden</div>
    </div>
  );
}

export default function DigitalTwinConsole() {
  const [demandMultiplier, setDemandMultiplier] = useState(1.2);
  const [fuelCostMultiplier, setFuelCostMultiplier] = useState(1.15);
  const [brokenVehicle, setBrokenVehicle] = useState('YOK');
  const [closedWarehouse, setClosedWarehouse] = useState('YOK');
  const [loading, setLoading] = useState(false);
  const [simResult, setSimResult] = useState(null);

  const runSimulation = async () => {
    setLoading(true);
    try {
      const payload = {
        demandMultiplier: parseFloat(demandMultiplier),
        fuelCostMultiplier: parseFloat(fuelCostMultiplier),
        brokenVehiclePlate: brokenVehicle === 'YOK' ? null : brokenVehicle,
        closedWarehouseId: closedWarehouse === 'YOK' ? null : 1
      };

      const res = await fetch(`${API_URL}/api/digital-twin/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error('Senaryo hesaplanamadı');
        return;
      }
      setSimResult(data);
      toast.success('Senaryo tamamlandı');
    } catch {
      toast.error('Sunucuya bağlanılamadı');
    } finally {
      setLoading(false);
    }
  };

  const warnings = Array.isArray(simResult?.warnings) ? simResult.warnings : [];
  const isUpdating = Boolean(simResult && loading);

  return (
    <div>
      <PageHeader
        title="Senaryo analizi"
        description="Talep artışı, yakıt fiyatı, araç arızası ve depo kapanması gibi senaryoları gerçek operasyonu etkilemeden dener."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={runSimulation}
            disabled={loading}
          >
            <Activity size={16} /> {loading ? 'Hesaplanıyor…' : 'Senaryoyu çalıştır'}
          </button>
        }
      />

      <div className="plan-twin-layout">
        <div className="panel">
          <div className="panel-header">
            <h2>
              <Sliders size={16} /> Varsayımlar
            </h2>
          </div>

          <div className="plan-form">
            <div className="field">
              <div className="plan-range-head">
                <label htmlFor="twin-demand">Sipariş artışı</label>
                <span className="plan-range-val">{fmtPercentDelta(demandMultiplier)}</span>
              </div>
              <input
                id="twin-demand"
                type="range"
                min="0.8"
                max="2.0"
                step="0.1"
                value={demandMultiplier}
                onChange={(e) => setDemandMultiplier(e.target.value)}
              />
            </div>

            <div className="field">
              <div className="plan-range-head">
                <label htmlFor="twin-fuel">Yakıt fiyatı artışı</label>
                <span className="plan-range-val">{fmtPercentDelta(fuelCostMultiplier)}</span>
              </div>
              <input
                id="twin-fuel"
                type="range"
                min="1.0"
                max="1.8"
                step="0.05"
                value={fuelCostMultiplier}
                onChange={(e) => setFuelCostMultiplier(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="twin-vehicle">Devre dışı araç</label>
              <select
                id="twin-vehicle"
                value={brokenVehicle}
                onChange={(e) => setBrokenVehicle(e.target.value)}
              >
                <option value="YOK">Yok</option>
                <option value="34 ABC 123">34 ABC 123</option>
                <option value="06 LOJ 456">06 LOJ 456</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="twin-warehouse">Kapalı depo</label>
              <select
                id="twin-warehouse"
                value={closedWarehouse}
                onChange={(e) => setClosedWarehouse(e.target.value)}
              >
                <option value="YOK">Yok</option>
                <option value="1">İstanbul deposu</option>
              </select>
            </div>
          </div>
        </div>

        <div className="plan-side">
          {!simResult && !loading && (
            <div className="panel">
              <EmptyState
                icon={Cpu}
                title="Henüz senaryo çalıştırılmadı"
              >
                Varsayımların maliyet, gecikme ve sistem dayanıklılığına etkisini görmek için Senaryoyu çalıştır düğmesine basın.
              </EmptyState>
            </div>
          )}

          {!simResult && loading && (
            <div className="panel" aria-busy="true">
              <Skeleton rows={5} height={20} />
            </div>
          )}

          {simResult && (
            <div
              className={`plan-side${isUpdating ? ' plan-is-updating' : ''}`}
              aria-busy={isUpdating || undefined}
            >
              <ResilienceGauge
                score={simResult.systemHealthScore}
                riskLevel={simResult.riskLevel}
              />

              <div className="kpi-strip plan-kpi-strip is-two is-flush">
                <div className="kpi">
                  <div className="kpi-label">Tahmini maliyet</div>
                  <div className="kpi-value">{fmtTL(simResult.estimatedCostTL)}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">Ortalama gecikme</div>
                  <div className="kpi-value">{fmtDelay(simResult.estimatedAvgDelayHours)}</div>
                </div>
              </div>

              <div className="panel">
                <div className="panel-header">
                  <h2>
                    <AlertTriangle size={16} /> Darboğazlar
                  </h2>
                </div>
                {warnings.length === 0 ? (
                  <p className="plan-ok-note">Bu varsayımlarla darboğaz görünmüyor.</p>
                ) : (
                  <ul className="plan-warnings-list">
                    {warnings.map((w, idx) => (
                      <li key={idx}>{stripEmoji(w)}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="panel">
                <div className="panel-header">
                  <h2>Öneri</h2>
                </div>
                <p className="plan-rec-text">
                  {stripEmoji(simResult.recommendation) || '—'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
