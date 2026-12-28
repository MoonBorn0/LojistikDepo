import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Pause, Plane, Play, RotateCcw, TriangleAlert } from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { EmptyState, PageHeader, Plate, Skeleton } from './ui';
import { BatterySegments, FlightProfileChart, MissionRing, TelemetrySparkRow } from './DroneTelemetry';
import './dronelive.css';

const STEPS = [
  { key: 'yukluyor', label: 'Paket yükleniyor' },
  { key: 'gidis', label: 'Müşteriye uçuyor' },
  { key: 'birakma', label: 'Paket iple indiriliyor' },
  { key: 'donus', label: 'Merkeze dönüyor' }
];

const STEP_LABELS = Object.fromEntries(STEPS.map((s) => [s.key, s.label]));

const CAMERA_OPTIONS = [
  { value: 'takip', label: 'Takip' },
  { value: 'goz', label: 'Drone gözü' },
  { value: 'kusbakisi', label: 'Kuşbakışı' }
];

const VIEW_OPTIONS = [
  { value: 'gercek', label: 'Gerçek' },
  { value: 'teknik', label: 'Drone ne görüyor' }
];

const SPEED_OPTIONS = [1, 2, 4];

const INITIAL_STATUS = {
  asama: 'bos',
  kalanSure: null,
  hizKmh: null,
  yukseklikM: null,
  saat: null,
  paket: null,
  neden: '',
  bosta: true
};

const DISPATCHED_STATUS = {
  asama: 'bos',
  kalanSure: null,
  hizKmh: 0,
  yukseklikM: 0,
  saat: null,
  paket: 'sirada',
  neden: '',
  bosta: false
};

function isFiniteNum(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function hasCoords(item) {
  return Boolean(item && isFiniteNum(item.latitude) && isFiniteNum(item.longitude));
}

function formatWeightKg(value) {
  if (!isFiniteNum(value)) return '—';
  return `${Number(value).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;
}

function formatSpeedKmh(value) {
  if (!isFiniteNum(value)) return '—';
  return `${Math.max(0, Math.round(Number(value))).toLocaleString('tr-TR')} km/sa`;
}

function formatHeightM(value) {
  if (!isFiniteNum(value)) return '—';
  return `${Math.max(0, Math.round(Number(value))).toLocaleString('tr-TR')} m`;
}

function formatSystemStatus(liveData) {
  const mission = liveData?.mission;
  if (mission) {
    const parts = [];
    if (mission.phase) parts.push(mission.phase);
    if (isFiniteNum(mission.progressPct)) {
      const pct = Math.max(0, Math.min(100, Math.round(Number(mission.progressPct))));
      parts.push(`%${pct}`);
    }
    if (parts.length > 0) return parts.join(' · ');
  }
  return liveData?.drone?.status || '—';
}

function missionKeyOf(mission) {
  if (!mission) return null;
  const raw = mission.deliveryId ?? mission.orderId ?? mission.orderNumber;
  return raw != null ? String(raw) : null;
}

function DroneLiveInner({ droneId }) {
  const [liveData, setLiveData] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const [engineOrigin, setEngineOrigin] = useState(null);
  const [engineState, setEngineState] = useState('loading');
  const [engineRetry, setEngineRetry] = useState(0);
  const [bolge, setBolge] = useState(null);

  const [status, setStatus] = useState(INITIAL_STATUS);
  const [shownOrder, setShownOrder] = useState(null);
  const [noDropNotice, setNoDropNotice] = useState(false);

  const [samples, setSamples] = useState([]);
  const [ringMeta, setRingMeta] = useState({ phaseFill: { gidis: 0, donus: 0 }, lastStepIndex: -1 });
  const [profileMaxT, setProfileMaxT] = useState(60);
  const [flightSeq, setFlightSeq] = useState(0);

  const [camera, setCamera] = useState('takip');
  const [viewMode, setViewMode] = useState('gercek');
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);

  const hostRef = useRef(null);
  const engineRef = useRef(null);
  const latestMissionRef = useRef(null);
  const shownOrderRef = useRef(null);
  const shownDeliveryIdsRef = useRef(new Set());
  const controlsRef = useRef({ camera: 'takip', viewMode: 'gercek', speed: 1, paused: false });
  const telemetryRef = useRef({
    startSaat: null,
    lastSampleSaat: null,
    phaseMaxRemaining: { gidis: 0, donus: 0 },
    phaseFill: { gidis: 0, donus: 0 },
    lastStepIndex: -1,
    profileMaxT: 60
  });

  const resetTelemetry = useCallback(() => {
    telemetryRef.current = {
      startSaat: null,
      lastSampleSaat: null,
      phaseMaxRemaining: { gidis: 0, donus: 0 },
      phaseFill: { gidis: 0, donus: 0 },
      lastStepIndex: -1,
      profileMaxT: 60
    };
    setSamples([]);
    setRingMeta({ phaseFill: { gidis: 0, donus: 0 }, lastStepIndex: -1 });
    setProfileMaxT(60);
    setFlightSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    latestMissionRef.current = liveData?.mission || null;
  }, [liveData]);

  useEffect(() => {
    shownOrderRef.current = shownOrder;
  }, [shownOrder]);

  const tryDispatch = useCallback(() => {
    const engine = engineRef.current;
    const mission = latestMissionRef.current;
    if (!engine || !mission || !engine.bosta) return false;
    const key = missionKeyOf(mission);
    if (!key || shownDeliveryIdsRef.current.has(key)) return false;

    shownDeliveryIdsRef.current.add(key);
    const weight = isFiniteNum(mission.weightKg) ? Number(mission.weightKg) : 1;
    const ok = engine.gonder({ customerId: mission.customerId, weightKg: weight });
    if (ok) {
      shownOrderRef.current = mission;
      resetTelemetry();
      setShownOrder(mission);
      setNoDropNotice(false);
      setStatus(DISPATCHED_STATUS);
      return true;
    }
    setNoDropNotice(true);
    return false;
  }, [resetTelemetry]);

  const tryDispatchRef = useRef(tryDispatch);
  useEffect(() => {
    tryDispatchRef.current = tryDispatch;
  }, [tryDispatch]);

  // Canlı drone verisini yükle, soket olaylarını (600 ms gecikmeli) ve 10 sn aralıkla yenile
  useEffect(() => {
    let cancelled = false;
    let debounceTimer;
    let activeController = null;

    const load = () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      const token = localStorage.getItem('token');
      const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

      fetch(`${API_URL}/api/drones/${encodeURIComponent(droneId)}/live`, {
        headers,
        signal: controller.signal
      })
        .then(async (res) => {
          if (cancelled) return;
          if (res.status === 404) {
            setNotFound(true);
            setLiveData(null);
            setLoaded(true);
            return;
          }
          if (!res.ok) return;
          const data = await res.json().catch(() => null);
          if (cancelled || !data || !data.drone) return;

          setNotFound(false);
          setLiveData(data);
          setLoaded(true);
          latestMissionRef.current = data.mission || null;

          setEngineOrigin((prev) => {
            if (prev) return prev;
            if (hasCoords(data.mission)) {
              return { latitude: Number(data.mission.latitude), longitude: Number(data.mission.longitude) };
            }
            if (hasCoords(data.home)) {
              return { latitude: Number(data.home.latitude), longitude: Number(data.home.longitude) };
            }
            return { latitude: 0, longitude: 0 };
          });
        })
        .catch(() => {
          // İptal veya geçici ağ hatası: sonraki yoklamada tekrar denenir
        });
    };

    const scheduleLoad = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(load, 600);
    };

    load();
    const pollTimer = setInterval(load, 10000);
    socket.on('data_changed', scheduleLoad);
    socket.on('drone_assigned', scheduleLoad);
    socket.on('drone_dropped', scheduleLoad);

    return () => {
      cancelled = true;
      activeController?.abort();
      clearTimeout(debounceTimer);
      clearInterval(pollTimer);
      socket.off('data_changed', scheduleLoad);
      socket.off('drone_assigned', scheduleLoad);
      socket.off('drone_dropped', scheduleLoad);
    };
  }, [droneId]);

  // Motor hazırsa yeni gelen görevi hemen gönder
  useEffect(() => {
    if (engineState === 'ready' && liveData?.mission) {
      tryDispatch();
    }
  }, [engineState, liveData, tryDispatch]);

  // 3B motoru drone kimliği başına tek kez başlat; StrictMode için her seferinde taze canvas oluştur
  useEffect(() => {
    if (!engineOrigin || notFound) return undefined;
    const host = hostRef.current;
    if (!host) return undefined;

    let cancelled = false;
    let instance = null;
    setEngineState('loading');

    host.replaceChildren();
    const canvas = document.createElement('canvas');
    canvas.className = 'dl-canvas';
    host.appendChild(canvas);

    const handleDurum = (next) => {
      if (cancelled) return;
      if (next.bosta && tryDispatchRef.current()) {
        return;
      }

      if (shownOrderRef.current && !next.bosta) {
        const tRef = telemetryRef.current;
        const stepIdx = STEPS.findIndex((s) => s.key === next.asama);
        let metaChanged = false;

        if (stepIdx >= 0 && stepIdx !== tRef.lastStepIndex) {
          tRef.lastStepIndex = stepIdx;
          metaChanged = true;
        }

        if ((next.asama === 'gidis' || next.asama === 'donus') && isFiniteNum(next.kalanSure)) {
          const rem = Math.max(0, Number(next.kalanSure));
          const nextMax = Math.max(tRef.phaseMaxRemaining[next.asama], rem);
          tRef.phaseMaxRemaining[next.asama] = nextMax;
          if (nextMax > 0) {
            const rawFill = Math.max(0, Math.min(1, 1 - rem / nextMax));
            const nextFill = Math.max(tRef.phaseFill[next.asama], rawFill);
            if (nextFill !== tRef.phaseFill[next.asama]) {
              tRef.phaseFill = { ...tRef.phaseFill, [next.asama]: nextFill };
              metaChanged = true;
            }
          }
        }

        if (metaChanged) {
          setRingMeta({
            phaseFill: { ...tRef.phaseFill },
            lastStepIndex: tRef.lastStepIndex
          });
        }

        if (isFiniteNum(next.saat)) {
          const saat = Number(next.saat);
          if (tRef.startSaat === null) {
            tRef.startSaat = saat;
          }
          const elapsed = Math.max(0, saat - tRef.startSaat);
          const rem = isFiniteNum(next.kalanSure) ? Math.max(0, Number(next.kalanSure)) : null;
          const candidateMaxT = Math.max(60, elapsed, rem !== null ? elapsed + rem : 0);
          if (candidateMaxT > tRef.profileMaxT) {
            tRef.profileMaxT = candidateMaxT;
            setProfileMaxT(candidateMaxT);
          }

          if (tRef.lastSampleSaat === null || saat - tRef.lastSampleSaat >= 0.5) {
            tRef.lastSampleSaat = saat;
            const sample = {
              t: elapsed,
              h: isFiniteNum(next.yukseklikM) ? Math.max(0, Number(next.yukseklikM)) : null,
              v: isFiniteNum(next.hizKmh) ? Math.max(0, Number(next.hizKmh)) : null,
              asama: next.asama
            };
            setSamples((prev) => {
              const appended = [...prev, sample];
              if (appended.length > 600) {
                return appended.filter((_, idx) => idx % 2 === 0);
              }
              return appended;
            });
          }
        }
      }

      setStatus(next);
    };

    (async () => {
      try {
        const { DroneUcusu } = await import('../drone3d/ucus.js');
        if (cancelled) return;
        const created = await DroneUcusu.baslat(canvas, engineOrigin, handleDurum);
        if (cancelled) {
          created.kapat();
          return;
        }
        instance = created;
        engineRef.current = created;
        const ctrl = controlsRef.current;
        created.kameraAyarla(ctrl.camera);
        created.gorunum = ctrl.viewMode;
        created.hiz = ctrl.speed;
        created.duraklat = ctrl.paused;
        setBolge(created.bolge || null);
        setEngineState('ready');
        tryDispatchRef.current();
      } catch {
        if (!cancelled) {
          setEngineState('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (instance) {
        instance.kapat();
        if (engineRef.current === instance) engineRef.current = null;
      }
      canvas.remove();
    };
  }, [engineOrigin, engineRetry, notFound]);

  const handleCamera = (mode) => {
    setCamera(mode);
    controlsRef.current.camera = mode;
    engineRef.current?.kameraAyarla(mode);
  };

  const handleViewMode = (mode) => {
    setViewMode(mode);
    controlsRef.current.viewMode = mode;
    if (engineRef.current) engineRef.current.gorunum = mode;
  };

  const handleSpeed = (val) => {
    setSpeed(val);
    controlsRef.current.speed = val;
    if (engineRef.current) engineRef.current.hiz = val;
  };

  const handleTogglePause = () => {
    setPaused((prev) => {
      const next = !prev;
      controlsRef.current.paused = next;
      if (engineRef.current) engineRef.current.duraklat = next;
      return next;
    });
  };

  const handleReplay = () => {
    const engine = engineRef.current;
    const order = shownOrderRef.current;
    if (!engine || !order) return;
    if (controlsRef.current.paused) {
      controlsRef.current.paused = false;
      setPaused(false);
      engine.duraklat = false;
    }
    const weight = isFiniteNum(order.weightKg) ? Number(order.weightKg) : 1;
    const ok = engine.gonder({ customerId: order.customerId, weightKg: weight });
    if (ok) {
      resetTelemetry();
      setNoDropNotice(false);
      setStatus(DISPATCHED_STATUS);
    } else {
      setNoDropNotice(true);
    }
  };

  const handleRetryEngine = () => {
    shownDeliveryIdsRef.current.clear(); // yeni motor görevi baştan uçursun
    setEngineRetry((n) => n + 1);
  };

  const headerDescription = liveData?.drone ? (
    <span className="dl-header-desc">
      <Plate value={liveData.drone.plate} />
      {liveData.home?.name ? <span>{liveData.home.name}</span> : null}
    </span>
  ) : undefined;

  const backAction = (
    <Link to="/drones" className="btn btn-sm">
      <ArrowLeft size={14} aria-hidden="true" /> Drone operasyonuna dön
    </Link>
  );

  if (notFound) {
    return (
      <div>
        <PageHeader title="Canlı drone görüntüsü" actions={backAction} />
        <div className="panel">
          <EmptyState icon={Plane} title="Drone bulunamadı." action={backAction} />
        </div>
      </div>
    );
  }

  const isFaulted = Boolean(shownOrder && status.asama === 'arizali');
  const isDelivered = Boolean(shownOrder && !isFaulted && status.bosta && status.paket === 'teslim');
  const isFailed = Boolean(
    shownOrder &&
      (isFaulted || (status.bosta && (status.paket === 'edilemedi' || status.paket === 'yardim')))
  );
  const flightEnded = isDelivered || isFailed;

  const activeStepIndex = shownOrder ? STEPS.findIndex((s) => s.key === status.asama) : -1;

  let liveStatusText = '';
  let statusBoxTone = '';
  if (noDropNotice) {
    liveStatusText = 'Bu mahallede uygun bir bırakma noktası bulunamadı.';
    statusBoxTone = 'is-warn';
  } else if (isDelivered) {
    liveStatusText = 'Paket teslim edildi, drone merkeze döndü.';
    statusBoxTone = 'is-ok';
  } else if (isFailed) {
    const reasonText = status.neden ? status.neden : 'Bilinmeyen neden';
    liveStatusText = `3B uçuş tamamlanamadı: ${reasonText}`;
    statusBoxTone = 'is-crit';
  } else if (shownOrder) {
    liveStatusText = STEP_LABELS[status.asama] || '';
    statusBoxTone = liveStatusText ? 'is-info' : '';
  } else if (loaded) {
    liveStatusText = 'Bu drone şu an görevde değil. Yeni bir teslimat alınca uçuş burada kendiliğinden başlar.';
  }

  const controlsDisabled = engineState !== 'ready';
  const showTelemetry = engineState === 'ready';

  const phaseName = !shownOrder
    ? 'Görevde değil'
    : isDelivered
      ? 'Teslim edildi'
      : isFailed
        ? 'Uçuş tamamlanamadı'
        : STEP_LABELS[status.asama] ||
          (status.asama === 'pil' ? 'Batarya hazırlanıyor' : 'Görev hazırlanıyor');

  const orderLabel = shownOrder
    ? shownOrder.orderNumber || (shownOrder.orderId != null ? `#${shownOrder.orderId}` : '—')
    : '—';
  const customerName = shownOrder?.customerName || '—';
  const weightText = formatWeightKg(shownOrder?.weightKg);

  const recentSamples = samples.slice(-60);
  const speedSeries = recentSamples.map((s) => s.v);
  const heightSeries = recentSamples.map((s) => s.h);

  return (
    <div>
      <PageHeader
        title="Canlı drone görüntüsü"
        description={headerDescription}
        actions={backAction}
      />

      <div className="dl-layout">
        <div className="dl-stage-col">
          <div className="dl-stage">
            <div className="dl-stage-host" ref={hostRef} />

            {engineState === 'loading' && (
              <div className="dl-stage-overlay" role="status">
                <div className="dl-stage-card">
                  <span>3B mahalle yükleniyor…</span>
                </div>
              </div>
            )}

            {engineState === 'error' && (
              <div className="dl-stage-overlay" role="alert">
                <div className="dl-stage-card">
                  <TriangleAlert size={22} color="var(--warn)" aria-hidden="true" />
                  <span>3B görüntü açılamadı. Tarayıcının donanım hızlandırması kapalı olabilir.</span>
                  <button type="button" className="btn btn-sm btn-primary" onClick={handleRetryEngine}>
                    <RotateCcw size={14} aria-hidden="true" /> Tekrar dene
                  </button>
                </div>
              </div>
            )}

            <div className="dl-stage-controls">
              <div className="dl-controls-left">
                <div className="dl-seg" role="group" aria-label="Kamera açısı">
                  {CAMERA_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={camera === opt.value ? 'is-active' : ''}
                      aria-pressed={camera === opt.value}
                      disabled={controlsDisabled}
                      onClick={() => handleCamera(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="dl-controls-right">
                <div className="dl-seg" role="group" aria-label="Görünüm">
                  {VIEW_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={viewMode === opt.value ? 'is-active' : ''}
                      aria-pressed={viewMode === opt.value}
                      disabled={controlsDisabled}
                      onClick={() => handleViewMode(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="dl-seg" role="group" aria-label="Oynatma hızı">
                  {SPEED_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className={speed === opt ? 'is-active' : ''}
                      aria-pressed={speed === opt}
                      disabled={controlsDisabled}
                      onClick={() => handleSpeed(opt)}
                    >
                      {opt}x
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className={`btn btn-sm dl-ctrl-btn${paused ? ' is-active' : ''}`}
                  aria-pressed={paused}
                  disabled={controlsDisabled}
                  onClick={handleTogglePause}
                >
                  {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
                  {paused ? 'Devam et' : 'Duraklat'}
                </button>
              </div>
            </div>
          </div>

          <FlightProfileChart key={flightSeq} samples={samples} maxTimeSec={profileMaxT} />

          <p className="dl-note">
            {engineState === 'ready' && bolge ? (
              <>
                Mahalle: {bolge.ad}, {bolge.il}. Harita verisi ©{' '}
                <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
                  OpenStreetMap
                </a>{' '}
                katkıda bulunanlar.{' '}
              </>
            ) : engineState === 'ready' ? (
              <>Bu şehir için gerçek mahalle verisi yok, üretilmiş bir mahalle gösteriliyor. </>
            ) : null}
            Görüntü temsilîdir: ev müşterinin gerçek adresi değildir ve uçuş gerçek zamanlı ilerler, bu yüzden sistemdeki kayıttan önce ya da sonra bitebilir.
          </p>
        </div>

        <aside className="panel dl-info">
          {!loaded ? (
            <Skeleton rows={7} height={20} />
          ) : (
            <>
              <MissionRing
                steps={STEPS}
                hasFlight={Boolean(shownOrder)}
                activeStepIndex={activeStepIndex}
                lastStepIndex={ringMeta.lastStepIndex}
                isDelivered={isDelivered}
                isFailed={isFailed}
                phaseFill={ringMeta.phaseFill}
                remainingSec={status.kalanSure}
                showTelemetry={showTelemetry}
                phaseName={phaseName}
                orderLabel={orderLabel}
                customerName={customerName}
                weightText={weightText}
              />

              <div
                className={statusBoxTone === 'is-info' ? 'sr-only' : `dl-status-box${statusBoxTone ? ` ${statusBoxTone}` : ''}${!liveStatusText && !flightEnded ? ' is-empty' : ''}`}
              >
                <div aria-live="polite" aria-atomic="true">
                  {liveStatusText}
                </div>
                {flightEnded && engineState === 'ready' && (
                  <button type="button" className="btn btn-sm" onClick={handleReplay}>
                    <RotateCcw size={14} aria-hidden="true" /> Baştan izle
                  </button>
                )}
              </div>

              <ol className="dl-steps" aria-label="Uçuş aşamaları">
                {STEPS.map((step, index) => {
                  const done = isDelivered || (activeStepIndex > -1 && index < activeStepIndex);
                  const current = !isDelivered && !isFailed && activeStepIndex === index;
                  const cls = current ? 'is-current' : done ? 'is-done' : '';
                  return (
                    <li
                      key={step.key}
                      className={`dl-step${cls ? ` ${cls}` : ''}`}
                      aria-current={current ? 'step' : undefined}
                    >
                      <span className="dl-step-dot" aria-hidden="true" />
                      <span className="dl-step-label">{step.label}</span>
                    </li>
                  );
                })}
              </ol>

              <div className="dl-telemetry">
                <h3 className="dl-section-title">Canlı telemetri</h3>
                <div className="dl-telem-list">
                  <TelemetrySparkRow
                    label="Hız"
                    values={speedSeries}
                    formattedValue={showTelemetry ? formatSpeedKmh(status.hizKmh) : '—'}
                    minCeiling={20}
                  />
                  <TelemetrySparkRow
                    label="Yükseklik"
                    values={heightSeries}
                    formattedValue={showTelemetry ? formatHeightM(status.yukseklikM) : '—'}
                    minCeiling={20}
                  />
                  <BatterySegments batteryPct={liveData?.drone?.batteryPct} />
                </div>

                <div className="dl-kv dl-system-row">
                  <div className="dl-kv-row">
                    <span className="dl-kv-label">Sistemdeki durum</span>
                    <span className="dl-kv-val">{formatSystemStatus(liveData)}</span>
                  </div>
                </div>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

export default function DroneLiveView() {
  const { id } = useParams();
  return <DroneLiveInner key={id} droneId={id} />;
}
