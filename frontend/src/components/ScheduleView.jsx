import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Truck } from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { PageHeader, EmptyState, Skeleton, Plate, stripEmoji } from './ui';
import './schedule.css';

const TR_OFFSET_MS = 3 * 3600000;
const DAY_MS = 24 * 3600000;

const TYPE_TABS = [
  { key: 'ALL', label: 'Tümü' },
  { key: 'TRUCK', label: 'Kamyon' },
  { key: 'VAN', label: 'Transit' },
  { key: 'PLANE', label: 'Uçak' },
  { key: 'DRONE', label: 'Drone' }
];

const HOURS = Array.from({ length: 13 }, (_, idx) => idx * 2);

const KIND_LABEL = {
  SEFER: 'Sefer',
  YUKLEME: 'Depodan yükleme',
  DONUS: 'Depoya dönüş',
  MOLA: 'Mola',
  DINLENME: 'Günlük dinlenme',
  YAKIT: 'Yakıt',
  BAKIM: 'Bakım',
  ARIZA: 'Arıza'
};

function trDateString(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + TR_OFFSET_MS).toISOString().slice(0, 10);
}

function getLocalToday() {
  return trDateString(Date.now());
}

function trDayBounds(dateText) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || ''));
  if (!match) return null;
  const startMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - TR_OFFSET_MS;
  return { startMs, endMs: startMs + DAY_MS };
}

function fmtTrTime(value) {
  if (value == null || value === '') return '—';
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return '—';
  const d = new Date(ms + TR_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function fmtInt(value) {
  if (value == null || value === '' || typeof value === 'boolean') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return Math.round(n).toLocaleString('tr-TR');
}

function modeColorVar(type) {
  if (type === 'PLANE') return 'var(--mode-plane)';
  if (type === 'DRONE') return 'var(--mode-drone)';
  if (type === 'VAN') return 'var(--mode-van)';
  return 'var(--mode-truck)';
}

function isThinKind(kind) {
  return kind === 'MOLA' || kind === 'DINLENME' || kind === 'YAKIT' || kind === 'BAKIM' || kind === 'ARIZA';
}

function barClassName(seg, isSelected) {
  const classes = ['sched-bar'];
  if (seg.kind === 'DONUS') classes.push('is-return');
  if (seg.kind === 'YUKLEME') classes.push('is-loading');
  if (isThinKind(seg.kind)) classes.push('is-thin');
  if (seg.kind === 'MOLA' || seg.kind === 'DINLENME') classes.push('is-rest');
  if (seg.kind === 'YAKIT') classes.push('is-fuel');
  if (seg.kind === 'BAKIM' || seg.kind === 'ARIZA') classes.push('is-maint');
  if (seg.planned) classes.push('is-planned');
  if (isSelected) classes.push('is-selected');
  return classes.join(' ');
}

function vehicleStateMeta(vehicle, liveNowMs, isViewingToday) {
  if (isViewingToday && Number.isFinite(liveNowMs) && Array.isArray(vehicle.segments)) {
    const activeOverlay = vehicle.segments.find(seg => {
      if (!isThinKind(seg.kind)) return false;
      const s = Date.parse(seg.start);
      const e = Date.parse(seg.end);
      return Number.isFinite(s) && Number.isFinite(e) && liveNowMs >= s && liveNowMs <= e;
    });
    if (activeOverlay) {
      if (activeOverlay.kind === 'ARIZA') return { text: 'Arızalı', cls: 'is-crit' };
      if (activeOverlay.kind === 'BAKIM') return { text: 'Bakımda', cls: 'is-crit' };
      if (activeOverlay.kind === 'YAKIT') return { text: 'Yakıt alıyor', cls: 'is-warn' };
      if (activeOverlay.kind === 'DINLENME') return { text: 'Dinleniyor', cls: 'is-warn' };
      if (activeOverlay.kind === 'MOLA') return { text: 'Molada', cls: 'is-warn' };
    }
    const activeLoading = vehicle.segments.find(seg => {
      if (seg.kind !== 'YUKLEME') return false;
      const s = Date.parse(seg.start);
      const e = Date.parse(seg.end);
      return Number.isFinite(s) && Number.isFinite(e) && liveNowMs >= s && liveNowMs <= e;
    });
    if (activeLoading) return { text: 'Depodan yüklüyor', cls: 'is-road' };
  }

  if (vehicle.status === 'Bakımda') return { text: 'Bakımda', cls: 'is-crit' };
  if (vehicle.status === 'Dinleniyor') return { text: 'Dinleniyor', cls: 'is-warn' };
  if (vehicle.status === 'Transferde' || vehicle.status === 'Yolda') return { text: 'Yolda', cls: 'is-road' };
  return { text: 'Boşta', cls: '' };
}

function formatSegDetail(entry) {
  if (!entry) return null;
  const { plate, seg } = entry;
  const label = seg.label || KIND_LABEL[seg.kind] || seg.kind;
  const startStr = fmtTrTime(seg.start);
  const endStr = fmtTrTime(seg.end);
  const suffix = seg.planned ? ' (planlanan)' : '';
  return `${plate} · ${label} · ${startStr}–${endStr}${suffix}`;
}

export default function ScheduleView() {
  const [today, setToday] = useState(getLocalToday);
  const [date, setDate] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadSeq, setReloadSeq] = useState(0);
  const [liveNowMs, setLiveNowMs] = useState(null);
  const [hoveredSeg, setHoveredSeg] = useState(null);
  const [pinnedSeg, setPinnedSeg] = useState(null);

  const scrollRef = useRef(null);
  const didAutoScrollRef = useRef(false);
  const debounceTimerRef = useRef(null);
  const fetchAbortRef = useRef(null);

  // İlk açılışta simülasyon gününü öğren
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    fetch(`${API_URL}/api/simulation`, { signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then(payload => {
        if (cancelled) return;
        const simMs = Date.parse(payload?.clock?.simTime);
        if (Number.isFinite(simMs)) {
          const simDay = trDateString(simMs);
          setToday(simDay);
          setDate(prev => prev || simDay);
          setLiveNowMs(simMs);
        } else {
          const fallbackDay = getLocalToday();
          setToday(fallbackDay);
          setDate(prev => prev || fallbackDay);
        }
      })
      .catch(() => {
        if (cancelled) return;
        const fallbackDay = getLocalToday();
        setToday(fallbackDay);
        setDate(prev => prev || fallbackDay);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  const fetchSchedule = useCallback((targetDate, { background = false } = {}) => {
    if (!targetDate) return;
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    if (!background) {
      setLoading(true);
      setError('');
    }

    fetch(`${API_URL}/api/schedule?date=${encodeURIComponent(targetDate)}`, {
      signal: controller.signal
    })
      .then(async res => {
        if (controller.signal.aborted) return;
        if (!res.ok) {
          const errBody = await res.json().catch(() => null);
          const msg = errBody?.detail || errBody?.error || errBody?.message || 'Sefer çizelgesi alınamadı.';
          if (!background) {
            setData(null);
            setError(stripEmoji(msg) || 'Sefer çizelgesi alınamadı.');
            setLoading(false);
          }
          return;
        }
        const payload = await res.json();
        if (controller.signal.aborted) return;
        setData(payload && typeof payload === 'object' ? payload : null);
        setError('');
        setLoading(false);
        const serverNowMs = Date.parse(payload?.now);
        if (Number.isFinite(serverNowMs)) {
          setLiveNowMs(serverNowMs);
          setToday(trDateString(serverNowMs));
        }
      })
      .catch(err => {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        if (!background) {
          setData(null);
          setError('Sunucuya bağlanılamadı.');
          setLoading(false);
        }
      });
  }, []);

  // Tarih veya elle yenileme değiştiğinde veriyi çek
  useEffect(() => {
    if (!date) return undefined;
    didAutoScrollRef.current = false;
    setHoveredSeg(null);
    setPinnedSeg(null);
    fetchSchedule(date, { background: false });
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [date, reloadSeq, fetchSchedule]);

  // Canlı saat, 3 sn gecikmeli data_changed yenilemesi ve 60 sn periyodik yenileme
  useEffect(() => {
    if (!date) return undefined;

    const scheduleDebouncedReload = () => {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        fetchSchedule(date, { background: true });
      }, 3000);
    };

    const handleSimClock = (clock) => {
      const ms = Date.parse(clock?.simTime);
      if (Number.isFinite(ms)) {
        setLiveNowMs(ms);
        const simDay = trDateString(ms);
        setToday(simDay);
      }
      if (clock?.shifted) {
        scheduleDebouncedReload();
      }
    };

    socket.on('data_changed', scheduleDebouncedReload);
    socket.on('sim_clock', handleSimClock);
    const intervalId = setInterval(() => {
      fetchSchedule(date, { background: true });
    }, 60000);

    return () => {
      clearTimeout(debounceTimerRef.current);
      clearInterval(intervalId);
      socket.off('data_changed', scheduleDebouncedReload);
      socket.off('sim_clock', handleSimClock);
    };
  }, [date, fetchSchedule]);

  const effectiveDate = data?.date || date;
  const dayBounds = useMemo(() => trDayBounds(effectiveDate), [effectiveDate]);

  const effectiveNowMs = useMemo(() => {
    if (Number.isFinite(liveNowMs)) return liveNowMs;
    const fromData = Date.parse(data?.now);
    return Number.isFinite(fromData) ? fromData : null;
  }, [liveNowMs, data?.now]);

  const isViewingToday = Boolean(
    dayBounds &&
    effectiveNowMs != null &&
    effectiveNowMs >= dayBounds.startMs &&
    effectiveNowMs < dayBounds.endMs
  );

  const nowPct = useMemo(() => {
    if (!isViewingToday || !dayBounds || effectiveNowMs == null) return null;
    const pct = ((effectiveNowMs - dayBounds.startMs) / DAY_MS) * 100;
    return Math.max(0, Math.min(100, pct));
  }, [isViewingToday, dayBounds, effectiveNowMs]);

  const allVehicles = useMemo(
    () => (Array.isArray(data?.vehicles) ? data.vehicles : []),
    [data?.vehicles]
  );

  const visibleVehicles = useMemo(() => {
    if (typeFilter === 'ALL') return allVehicles;
    return allVehicles.filter(v => v.type === typeFilter);
  }, [allVehicles, typeFilter]);

  // Dar ekranda "şu an" çizgisi görünecek biçimde bir kez kaydır
  useEffect(() => {
    if (didAutoScrollRef.current) return;
    if (!isViewingToday || nowPct == null || visibleVehicles.length === 0) return;
    const container = scrollRef.current;
    if (!container) return;
    if (container.scrollWidth <= container.clientWidth) {
      didAutoScrollRef.current = true;
      return;
    }
    const leftW = window.innerWidth <= 860 ? 120 : 196;
    const rightW = window.innerWidth <= 860 ? 126 : 152;
    const trackW = Math.max(0, container.scrollWidth - leftW - rightW);
    const nowX = leftW + (trackW * nowPct) / 100;
    const visibleTrackW = Math.max(0, container.clientWidth - leftW);
    container.scrollLeft = Math.max(0, nowX - leftW - visibleTrackW / 2);
    didAutoScrollRef.current = true;
  }, [isViewingToday, nowPct, visibleVehicles.length]);

  const kpi = useMemo(() => {
    let onRoad = 0;
    let idle = 0;
    let maintenance = 0;
    if (typeFilter === 'ALL' && data?.summary) {
      onRoad = data.summary.onRoad;
      idle = data.summary.idle;
      maintenance = data.summary.maintenance;
    } else {
      for (const v of visibleVehicles) {
        if (v.status === 'Bakımda') maintenance += 1;
        else if (v.status === 'Yolda' || v.status === 'Transferde') onRoad += 1;
        else if (v.status === 'Boşta') idle += 1;
      }
    }

    let firstFree = null;
    if (isViewingToday) {
      for (const v of visibleVehicles) {
        if (!v.freeAt) continue;
        const ms = Date.parse(v.freeAt);
        if (!Number.isFinite(ms)) continue;
        if (!firstFree || ms < firstFree.ms) {
          firstFree = { plate: v.plate, ms, time: fmtTrTime(ms) };
        }
      }
    }

    return { onRoad, idle, maintenance, firstFree };
  }, [typeFilter, data?.summary, visibleVehicles, isViewingToday]);

  const handleDateChange = (e) => {
    const next = e.target.value;
    if (!next) return;
    setDate(today && next > today ? today : next);
  };

  const handleRetry = useCallback(() => {
    setReloadSeq(seq => seq + 1);
  }, []);

  const handleBarClick = (plate, segKey, seg) => {
    setPinnedSeg(prev => (prev && prev.key === segKey ? null : { key: segKey, plate, seg }));
  };

  const activeDetail = hoveredSeg || pinnedSeg;
  const activeDetailText = formatSegDetail(activeDetail);

  const nowTagStyle = useMemo(() => {
    if (nowPct == null) return undefined;
    if (nowPct <= 7) return { left: '0%', transform: 'none' };
    if (nowPct >= 93) return { right: '0%', left: 'auto', transform: 'none' };
    return { left: `${nowPct}%`, transform: 'translateX(-50%)' };
  }, [nowPct]);

  return (
    <div className="sched-root">
      <PageHeader
        title="Sefer çizelgesi"
        description="Her aracın günü saat saat: kim yolda, kim molada, kim ne zaman boşalacak."
        actions={
          <>
            <input
              type="date"
              value={date || today}
              max={today}
              onChange={handleDateChange}
              aria-label="Çizelge tarihi"
              className="sched-date-input"
            />
            <div className="segmented sched-segmented" role="group" aria-label="Araç türü">
              {TYPE_TABS.map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  className={typeFilter === tab.key ? 'is-active' : ''}
                  aria-pressed={typeFilter === tab.key}
                  onClick={() => setTypeFilter(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </>
        }
      />

      {loading && !data && (
        <div>
          <div className="kpi-strip sched-kpi-strip sched-mb-16">
            {[0, 1, 2, 3].map(i => (
              <div className="kpi" key={i}>
                <Skeleton rows={2} height={18} />
              </div>
            ))}
          </div>
          <div className="panel">
            <Skeleton rows={6} height={36} />
          </div>
        </div>
      )}

      {!loading && error && !data && (
        <div className="panel sched-error-panel">
          <div>
            <div className="sched-error-title">Sefer çizelgesi yüklenemedi</div>
            <div className="sched-error-msg">{error}</div>
          </div>
          <button type="button" className="btn btn-sm" onClick={handleRetry}>
            <RefreshCw size={14} /> Tekrar dene
          </button>
        </div>
      )}

      {data && (
        <>
          <div className="kpi-strip sched-kpi-strip sched-mb-16">
            <div className="kpi">
              <div className="kpi-label">Yolda</div>
              <div className="kpi-value">{fmtInt(kpi.onRoad)}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Boşta</div>
              <div className="kpi-value">{fmtInt(kpi.idle)}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Bakımda</div>
              <div className="kpi-value">{fmtInt(kpi.maintenance)}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">İlk boşalacak</div>
              <div className="kpi-value">{kpi.firstFree ? kpi.firstFree.time : '—'}</div>
              {kpi.firstFree && (
                <div className="sched-kpi-first">
                  <Plate value={kpi.firstFree.plate} />
                </div>
              )}
            </div>
          </div>

          <div className="panel sched-panel">
            <div className="sched-panel-top">
              <div className="sched-legend" aria-label="Çizelge açıklaması">
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-truck" aria-hidden="true" />
                  Kamyon
                </span>
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-van" aria-hidden="true" />
                  Transit
                </span>
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-plane" aria-hidden="true" />
                  Uçak
                </span>
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-drone" aria-hidden="true" />
                  Drone
                </span>
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-loading" aria-hidden="true" />
                  Yükleme
                </span>
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-return" aria-hidden="true" />
                  Depoya dönüş
                </span>
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-planned" aria-hidden="true" />
                  Planlanan
                </span>
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-rest" aria-hidden="true" />
                  Mola / dinlenme
                </span>
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-fuel" aria-hidden="true" />
                  Yakıt
                </span>
                <span className="sched-legend-item">
                  <span className="sched-swatch sched-swatch-maint" aria-hidden="true" />
                  Bakım / arıza
                </span>
              </div>
              <span className="panel-sub">{fmtInt(visibleVehicles.length)} araç</span>
            </div>

            {visibleVehicles.length === 0 ? (
              <EmptyState icon={Truck} title="Gösterilecek araç yok">
                Seçilen türde kayıtlı araç bulunmuyor.
              </EmptyState>
            ) : (
              <>
                <div className="sched-scroll" ref={scrollRef}>
                  <div className="sched-canvas">
                    <div className="sched-axis-row">
                      <div className="sched-axis-left">Araç</div>
                      <div className="sched-axis-track">
                        <div
                          className="sched-band-head"
                          style={{ left: '37.5%', width: '37.5%' }}
                          aria-hidden="true"
                        >
                          <span className="sched-band-caption">teslimat saatleri</span>
                        </div>
                        {isViewingToday && nowPct != null && (
                          <div className="sched-now-tag mono" style={nowTagStyle}>
                            şu an {fmtTrTime(effectiveNowMs)}
                          </div>
                        )}
                        {HOURS.map(hour => {
                          const isMinor = hour % 6 !== 0;
                          const tickStyle =
                            hour === 0
                              ? { left: '2px' }
                              : hour === 24
                                ? { right: '2px' }
                                : { left: `${(hour / 24) * 100}%`, transform: 'translateX(-50%)' };
                          return (
                            <span
                              key={hour}
                              className={`sched-tick mono${isMinor ? ' sched-tick-minor' : ''}`}
                              style={tickStyle}
                            >
                              {String(hour).padStart(2, '0')}
                            </span>
                          );
                        })}
                      </div>
                      <div className="sched-axis-right">Doluluk</div>
                    </div>

                    <div className="sched-rows">
                      {visibleVehicles.map(vehicle => {
                        const stateMeta = vehicleStateMeta(vehicle, effectiveNowMs, isViewingToday);
                        const barColor = modeColorVar(vehicle.type);
                        const utilText = vehicle.utilizationPct != null
                          ? `Doluluk %${Math.round(Number(vehicle.utilizationPct))}`
                          : 'Doluluk —';
                        const freeText = isViewingToday ? (vehicle.freeLabel || 'Boşta') : '—';

                        return (
                          <div className="sched-row" key={vehicle.id}>
                            <div className="sched-left">
                              <div className="sched-left-top">
                                <Plate value={vehicle.plate} />
                              </div>
                              <div className="sched-driver" title={vehicle.driverName || undefined}>
                                {vehicle.driverName || '—'}
                              </div>
                              <div className={`sched-state ${stateMeta.cls}`}>
                                {stateMeta.text}
                              </div>
                            </div>

                            <div className="sched-track" style={{ '--bar-color': barColor }}>
                              <div
                                className="sched-band"
                                style={{ left: '37.5%', width: '37.5%' }}
                                aria-hidden="true"
                              />
                              {HOURS.slice(1, -1).map(hour => (
                                <span
                                  key={hour}
                                  className={`sched-gridline${hour % 6 !== 0 ? ' sched-gridline-minor' : ''}`}
                                  style={{ left: `${(hour / 24) * 100}%` }}
                                  aria-hidden="true"
                                />
                              ))}

                              {isViewingToday && nowPct != null && (
                                <span
                                  className="sched-now-line"
                                  style={{ left: `${nowPct}%` }}
                                  aria-hidden="true"
                                />
                              )}

                              {dayBounds && Array.isArray(vehicle.segments) && vehicle.segments.map((seg, idx) => {
                                const startMs = Date.parse(seg.start);
                                const endMs = Date.parse(seg.end);
                                if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
                                  return null;
                                }
                                const leftPct = Math.max(0, Math.min(100, ((startMs - dayBounds.startMs) / DAY_MS) * 100));
                                const widthPct = Math.max(0, Math.min(100 - leftPct, ((endMs - startMs) / DAY_MS) * 100));
                                const segKey = `${vehicle.id}-${seg.kind}-${seg.start}-${seg.end}-${idx}`;
                                const isSelected = pinnedSeg?.key === segKey;
                                const thin = isThinKind(seg.kind);
                                const showInsideLabel = !thin && widthPct >= 4.5 && Boolean(seg.label);
                                const detailText = formatSegDetail({ plate: vehicle.plate, seg });

                                return (
                                  <button
                                    key={segKey}
                                    type="button"
                                    className={barClassName(seg, isSelected)}
                                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                    aria-label={detailText}
                                    aria-pressed={isSelected}
                                    onMouseEnter={() => setHoveredSeg({ key: segKey, plate: vehicle.plate, seg })}
                                    onMouseLeave={() => setHoveredSeg(null)}
                                    onFocus={() => setHoveredSeg({ key: segKey, plate: vehicle.plate, seg })}
                                    onBlur={() => setHoveredSeg(null)}
                                    onClick={() => handleBarClick(vehicle.plate, segKey, seg)}
                                  >
                                    {showInsideLabel && (
                                      <span className="sched-bar-label">{seg.label}</span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            <div className="sched-right">
                              <div className="sched-util">{utilText}</div>
                              <div className="sched-free" title={freeText}>{freeText}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="sched-detail-bar" aria-live="polite">
                  {activeDetailText ? (
                    <span className="sched-detail-text">{activeDetailText}</span>
                  ) : (
                    <span className="sched-detail-text sched-detail-empty">
                      Ayrıntı görmek için bir çubuğun üzerine gelin veya tıklayın.
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
