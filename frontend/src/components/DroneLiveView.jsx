import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Pause, Plane, Play, RotateCcw, TriangleAlert } from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { EmptyState, PageHeader, Plate, Skeleton } from './ui';
import { BatterySegments, FlightProfileChart, MissionRing, TelemetrySparkRow } from './DroneTelemetry';
import DroneApproachMap, {
  computeApproachRealSec,
  estimateApproachKalanSim,
  getApproachRouteKey,
  reconcileApproachAnchor
} from './DroneApproachMap';
import './dronelive.css';

const STEPS = [
  { key: 'mahalle', label: 'Mahalleye uçuyor' },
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

const INITIAL_STATUS = {
  asama: 'bos',
  kalanSure: null,
  hizKmh: null,
  yukseklikM: null,
  saat: null,
  paket: null,
  neden: '',
  bitti: false,
  sonuc: null,
  sariyor: false,
  bekliyor: true
};

const RESULT_TEXTS = {
  teslim: 'Paket teslim edildi',
  dondu: 'Paket bırakılamadı, drone paketle dönüyor',
  dustu: 'Drone düştü, sipariş transite aktarılıyor',
  teslim_dustu: 'Paket teslim edildi, drone dönüşte arızalandı'
};

function isFiniteNum(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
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

function formatDistanceKm(value) {
  if (!isFiniteNum(value)) return null;
  return `${Math.max(0, Number(value)).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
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

function formatApproachDetail(mission) {
  if (!mission) return '';
  const parts = [];
  if (isFiniteNum(mission.progressPct)) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(mission.progressPct))));
    parts.push(`%${pct}`);
  }
  const dist = formatDistanceKm(mission.distanceKm);
  if (dist) parts.push(dist);
  return parts.join(' · ');
}

function resolveOutcome(serverSonuc, currentSn) {
  if (!serverSonuc || currentSn === null) return null;
  const bitisReached = isFiniteNum(serverSonuc.bitisSn) && currentSn >= Number(serverSonuc.bitisSn);
  const birakmaReached = isFiniteNum(serverSonuc.birakmaSn) && currentSn >= Number(serverSonuc.birakmaSn);
  const neden = typeof serverSonuc.neden === 'string' ? serverSonuc.neden.trim() : '';
  const withReason = (base) => (neden ? `${base}: ${neden}` : base);

  if (serverSonuc.sonuc === 'teslim') {
    if (!birakmaReached && !bitisReached) return null;
    return { text: withReason(RESULT_TEXTS.teslim), tone: 'is-ok', finished: bitisReached, delivered: bitisReached, failed: false };
  }
  if (serverSonuc.sonuc === 'teslim_dustu') {
    if (bitisReached) {
      return { text: withReason(RESULT_TEXTS.teslim_dustu), tone: 'is-warn', finished: true, delivered: false, failed: true };
    }
    if (birakmaReached) {
      return { text: RESULT_TEXTS.teslim, tone: 'is-ok', finished: false, delivered: false, failed: false };
    }
    return null;
  }
  if (serverSonuc.sonuc === 'dondu') {
    if (!bitisReached) return null;
    return { text: withReason(RESULT_TEXTS.dondu), tone: 'is-warn', finished: true, delivered: false, failed: true };
  }
  if (serverSonuc.sonuc === 'dustu') {
    if (!bitisReached) return null;
    return { text: withReason(RESULT_TEXTS.dustu), tone: 'is-crit', finished: true, delivered: false, failed: true };
  }
  return null;
}

function DroneLiveInner({ droneId }) {
  const [liveData, setLiveData] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const [activeGorev, setActiveGorev] = useState(null);
  const [shownOrder, setShownOrder] = useState(null);
  const [serverSonuc, setServerSonuc] = useState(null);
  const [flightGecenSn, setFlightGecenSn] = useState(null);
  const [approach, setApproach] = useState(null);
  const [approachRingSec, setApproachRingSec] = useState(null);

  const [engineState, setEngineState] = useState('idle');
  const [engineRetry, setEngineRetry] = useState(0);
  const [bolge, setBolge] = useState(null);
  const [status, setStatus] = useState(INITIAL_STATUS);

  const [samples, setSamples] = useState([]);
  const [ringMeta, setRingMeta] = useState({ phaseFill: { gidis: 0, donus: 0 }, lastStepIndex: -1 });
  const [profileMaxT, setProfileMaxT] = useState(60);
  const [flightSeq, setFlightSeq] = useState(0);

  const [camera, setCamera] = useState('takip');
  const [viewMode, setViewMode] = useState('gercek');
  const [paused, setPaused] = useState(false);

  const hostRef = useRef(null);
  const engineRef = useRef(null);
  const activeFlightKeyRef = useRef(null);
  const latestSyncRef = useRef(null);
  const approachAnchorRef = useRef(null);
  const hasMissionRef = useRef(false);
  const controlsRef = useRef({ camera: 'takip', viewMode: 'gercek', paused: false });
  const telemetryRef = useRef({
    lastSampleSaat: null,
    phaseMaxRemaining: { gidis: 0, donus: 0 },
    phaseFill: { gidis: 0, donus: 0 },
    lastStepIndex: -1,
    profileMaxT: 60
  });

  const resetTelemetry = useCallback(() => {
    telemetryRef.current = {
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

  // Canlı drone verisini yükle: görev varken 3 sn, yokken 10 sn yoklama + soket olayları
  useEffect(() => {
    let cancelled = false;
    let debounceTimer;
    let pollTimer;
    let activeController = null;

    const schedulePoll = () => {
      clearTimeout(pollTimer);
      if (cancelled) return;
      pollTimer = setTimeout(load, hasMissionRef.current ? 3000 : 10000);
    };

    const load = () => {
      clearTimeout(pollTimer);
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
            hasMissionRef.current = false;
            setNotFound(true);
            setLiveData(null);
            setApproach(null);
            setLoaded(true);
            return;
          }
          if (!res.ok) return;
          const data = await res.json().catch(() => null);
          if (cancelled || !data || !data.drone) return;

          setNotFound(false);
          setLiveData(data);
          setLoaded(true);
          hasMissionRef.current = Boolean(data.mission);

          const mission = data.mission;
          const simSpeed = isFiniteNum(data.simSpeed) ? Number(data.simSpeed) : 0;

          if (mission && mission.flight && mission.flight.gorev) {
            const flight = mission.flight;
            const gorev = flight.gorev;
            const key = String(gorev.id);
            const gecenSn = isFiniteNum(flight.gecenSn) ? Number(flight.gecenSn) : null;
            const receivedAt = performance.now();
            const syncPayload = { flightKey: key, gecenSn, simSpeed, receivedAt };
            latestSyncRef.current = syncPayload;

            const rawYaklasma = flight.yaklasma;
            const validYaklasma =
              gecenSn === null &&
              rawYaklasma &&
              getApproachRouteKey(rawYaklasma.yol) &&
              isFiniteNum(rawYaklasma.kalanSn) &&
              isFiniteNum(rawYaklasma.adimSn) &&
              Number(rawYaklasma.adimSn) > 0
                ? rawYaklasma
                : null;

            if (activeFlightKeyRef.current !== key) {
              activeFlightKeyRef.current = key;
              resetTelemetry();
              setStatus(INITIAL_STATUS);
              setBolge(null);
              setActiveGorev(gorev);
              setShownOrder(mission);
              setServerSonuc(flight.sonuc || null);
              setFlightGecenSn(gecenSn);
              setApproach(validYaklasma ? { yaklasma: validYaklasma, simSpeed, receivedAt } : null);
            } else {
              setShownOrder(mission);
              if (flight.sonuc) setServerSonuc(flight.sonuc);
              if (gecenSn !== null) {
                setFlightGecenSn(gecenSn);
                setApproach(null);
              } else {
                setApproach(validYaklasma ? { yaklasma: validYaklasma, simSpeed, receivedAt } : null);
              }
              engineRef.current?.senkron({ gecenSn, simSpeed });
            }
          } else if (mission && !mission.flight) {
            // 3B kaydı olmayan eski teslimat: önceki uçuşu temizle ve boş durumu göster
            activeFlightKeyRef.current = null;
            latestSyncRef.current = null;
            setActiveGorev(null);
            setShownOrder(null);
            setServerSonuc(null);
            setFlightGecenSn(null);
            setApproach(null);
            setBolge(null);
            setStatus(INITIAL_STATUS);
            resetTelemetry();
          }
          // mission === null ise son uçuş ve son senkron korunur; yerel motor uçuşu tamamlar
        })
        .catch(() => {
          // İptal veya geçici ağ hatası: sonraki yoklamada tekrar denenir
        })
        .finally(() => {
          if (!cancelled && activeController === controller) {
            schedulePoll();
          }
        });
    };

    const scheduleLoad = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(load, 600);
    };

    load();
    socket.on('data_changed', scheduleLoad);
    socket.on('drone_assigned', scheduleLoad);
    socket.on('drone_dropped', scheduleLoad);

    return () => {
      cancelled = true;
      activeController?.abort();
      clearTimeout(debounceTimer);
      clearTimeout(pollTimer);
      socket.off('data_changed', scheduleLoad);
      socket.off('drone_assigned', scheduleLoad);
      socket.off('drone_dropped', scheduleLoad);
    };
  }, [droneId, resetTelemetry]);

  // Uçuş (gorev.id) başına tek 3B motor; StrictMode için her seferinde taze canvas oluştur
  useEffect(() => {
    const host = hostRef.current;
    if (!activeGorev || notFound) {
      engineRef.current = null;
      host?.replaceChildren();
      setEngineState('idle');
      return undefined;
    }
    if (!host) return undefined;

    let cancelled = false;
    let instance = null;
    const flightKey = String(activeGorev.id);
    setEngineState('loading');

    host.replaceChildren();
    const canvas = document.createElement('canvas');
    canvas.className = 'dl-canvas';
    host.appendChild(canvas);

    const handleDurum = (next) => {
      if (cancelled) return;

      const tRef = telemetryRef.current;
      let metaChanged = false;

      if (next.bekliyor) {
        if (tRef.lastStepIndex < 0) {
          tRef.lastStepIndex = 0;
          metaChanged = true;
        }
      } else {
        const stepIdx = STEPS.findIndex((s) => s.key === next.asama);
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

        if (isFiniteNum(next.saat)) {
          const saat = Math.max(0, Number(next.saat));
          const rem = isFiniteNum(next.kalanSure) ? Math.max(0, Number(next.kalanSure)) : null;
          const candidateMaxT = Math.max(60, saat, rem !== null ? saat + rem : 0);
          if (candidateMaxT > tRef.profileMaxT) {
            tRef.profileMaxT = candidateMaxT;
            setProfileMaxT(candidateMaxT);
          }

          if (tRef.lastSampleSaat === null || saat - tRef.lastSampleSaat >= 0.5) {
            tRef.lastSampleSaat = saat;
            const sample = {
              t: saat,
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

      if (metaChanged) {
        setRingMeta({
          phaseFill: { ...tRef.phaseFill },
          lastStepIndex: tRef.lastStepIndex
        });
      }

      setStatus(next);
    };

    (async () => {
      try {
        const { DroneUcusu } = await import('../drone3d/ucus.js');
        if (cancelled) return;
        const created = await DroneUcusu.baslat(canvas, activeGorev, handleDurum);
        if (cancelled) {
          created.kapat();
          return;
        }
        instance = created;
        engineRef.current = created;
        const ctrl = controlsRef.current;
        created.kameraAyarla(ctrl.camera);
        created.gorunum = ctrl.viewMode;
        created.duraklat = ctrl.paused;

        const latestSync = latestSyncRef.current;
        if (latestSync && latestSync.flightKey === flightKey) {
          const gecen =
            latestSync.gecenSn === null
              ? null
              : latestSync.gecenSn + Math.max(0, (performance.now() - latestSync.receivedAt) / 1000) * latestSync.simSpeed;
          created.senkron({ gecenSn: gecen, simSpeed: latestSync.simSpeed });
        }

        setBolge(created.bolge || null);
        setEngineState('ready');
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
  }, [activeGorev, engineRetry, notFound]);

  // Yaklaşma aşamasında görev halkasının kalan süresini haritayla aynı tahminle saniyede bir güncelle
  useEffect(() => {
    const waitingWithApproach = Boolean(activeGorev && flightGecenSn === null && approach?.yaklasma);
    if (!waitingWithApproach) {
      approachAnchorRef.current = null;
      setApproachRingSec(null);
      return undefined;
    }

    const routeKey = getApproachRouteKey(approach.yaklasma.yol);
    if (!routeKey) {
      approachAnchorRef.current = null;
      setApproachRingSec(null);
      return undefined;
    }

    approachAnchorRef.current = reconcileApproachAnchor(approachAnchorRef.current, {
      routeKey,
      kalanSn: approach.yaklasma.kalanSn,
      adimSn: approach.yaklasma.adimSn,
      simSpeed: approach.simSpeed,
      receivedAt: approach.receivedAt
    });

    const refreshRing = () => {
      const kalan = estimateApproachKalanSim(approachAnchorRef.current, performance.now());
      setApproachRingSec(computeApproachRealSec(kalan, approach.simSpeed));
    };

    refreshRing();
    if (!isFiniteNum(approach.simSpeed) || Number(approach.simSpeed) <= 0) {
      return undefined;
    }

    const id = setInterval(refreshRing, 1000);
    return () => clearInterval(id);
  }, [activeGorev, flightGecenSn, approach]);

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

  const handleTogglePause = () => {
    setPaused((prev) => {
      const next = !prev;
      controlsRef.current.paused = next;
      if (engineRef.current) engineRef.current.duraklat = next;
      return next;
    });
  };

  const handleRetryEngine = () => {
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

  const hasFlight = Boolean(activeGorev);
  const missionWithoutFlight = Boolean(loaded && !hasFlight && liveData?.mission && !liveData.mission.flight);
  const isWaiting = Boolean(hasFlight && flightGecenSn === null);
  const showApproachMap = Boolean(isWaiting && approach?.yaklasma);
  const currentSn =
    !hasFlight || flightGecenSn === null
      ? null
      : Math.max(flightGecenSn, isFiniteNum(status.saat) ? Number(status.saat) : 0);

  const outcome = resolveOutcome(serverSonuc, currentSn);
  const isDelivered = Boolean(outcome?.delivered);
  const isFailed = Boolean(outcome?.failed);

  const activeStepIndex = !hasFlight
    ? -1
    : isWaiting
      ? 0
      : STEPS.findIndex((s) => s.key === status.asama);
  const effectiveStepIndex = activeStepIndex >= 0 ? activeStepIndex : ringMeta.lastStepIndex;

  let liveStatusText = '';
  let statusBoxTone = '';
  if (outcome) {
    liveStatusText = outcome.text;
    statusBoxTone = outcome.tone;
  } else if (hasFlight) {
    liveStatusText = isWaiting ? STEPS[0].label : STEP_LABELS[status.asama] || '';
    statusBoxTone = liveStatusText ? 'is-info' : '';
  } else if (missionWithoutFlight) {
    liveStatusText = 'Bu uçuşun 3B kaydı yok.';
  } else if (loaded) {
    liveStatusText = 'Bu drone şu an görevde değil. Yeni bir teslimat alınca uçuş burada kendiliğinden başlar.';
  }

  const controlsDisabled = engineState !== 'ready';
  const showTelemetry = engineState === 'ready' && hasFlight && !isWaiting;
  const displayOrder = shownOrder || (missionWithoutFlight ? liveData.mission : null);

  const phaseName = !hasFlight
    ? missionWithoutFlight
      ? liveData.mission.phase || 'Görevde'
      : 'Görevde değil'
    : isDelivered
      ? 'Teslim edildi'
      : isFailed
        ? serverSonuc?.sonuc === 'teslim_dustu'
          ? 'Dönüşte arızalandı'
          : serverSonuc?.sonuc === 'dondu'
            ? 'Paket bırakılamadı'
            : 'Uçuş tamamlanamadı'
        : isWaiting
          ? STEPS[0].label
          : STEP_LABELS[status.asama] || 'Uçuş sürüyor';

  const orderLabel = displayOrder
    ? displayOrder.orderNumber || (displayOrder.orderId != null ? `#${displayOrder.orderId}` : '—')
    : '—';
  const customerName = displayOrder?.customerName || '—';
  const weightText = formatWeightKg(displayOrder?.weightKg);

  const approachDetail = formatApproachDetail(shownOrder);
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

            {showApproachMap && (
              <DroneApproachMap
                yaklasma={approach.yaklasma}
                simSpeed={approach.simSpeed}
                receivedAt={approach.receivedAt}
                customerName={shownOrder?.customerName}
                homeName={liveData?.home?.name}
              />
            )}

            {!loaded && (
              <div className="dl-stage-overlay" role="status">
                <div className="dl-stage-card">
                  <span>Yükleniyor…</span>
                </div>
              </div>
            )}

            {loaded && !hasFlight && (
              <div className="dl-stage-overlay" role="status">
                <div className="dl-stage-card">
                  {missionWithoutFlight ? (
                    <EmptyState className="dl-stage-empty" icon={Plane} title="Bu uçuşun 3B kaydı yok." />
                  ) : (
                    <EmptyState className="dl-stage-empty" icon={Plane} title="Bu drone şu an görevde değil.">
                      Yeni bir teslimat alınca uçuş burada kendiliğinden başlar.
                    </EmptyState>
                  )}
                </div>
              </div>
            )}

            {hasFlight && !showApproachMap && engineState === 'loading' && (
              <div className="dl-stage-overlay" role="status">
                <div className="dl-stage-card">
                  <span>3B mahalle yükleniyor…</span>
                </div>
              </div>
            )}

            {hasFlight && !showApproachMap && engineState === 'error' && (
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

            {hasFlight && !showApproachMap && engineState === 'ready' && isWaiting && (
              <div className="dl-stage-overlay is-passthrough" role="status">
                <div className="dl-stage-card">
                  <strong>Drone mahalleye uçuyor</strong>
                  {approachDetail ? <span className="dl-stage-sub">{approachDetail}</span> : null}
                </div>
              </div>
            )}

            {hasFlight && engineState === 'ready' && !isWaiting && status.sariyor && (
              <div className="dl-stage-overlay is-passthrough" role="status">
                <div className="dl-stage-card">
                  <span>Canlı ana sarılıyor…</span>
                </div>
              </div>
            )}

            {!showApproachMap && (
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
            )}
          </div>

          <FlightProfileChart key={flightSeq} samples={samples} maxTimeSec={profileMaxT} />

          {!showApproachMap && engineState === 'ready' && (
            <p className="dl-note">
              {bolge ? (
                <>
                  {bolge.ad}, {bolge.il} — Harita verisi ©{' '}
                  <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
                    OpenStreetMap
                  </a>{' '}
                  katkıda bulunanlar.
                </>
              ) : (
                'Temsilî mahalle'
              )}
            </p>
          )}
        </div>

        <aside className="panel dl-info">
          {!loaded ? (
            <Skeleton rows={7} height={20} />
          ) : (
            <>
              <MissionRing
                steps={STEPS}
                hasFlight={hasFlight}
                activeStepIndex={activeStepIndex}
                lastStepIndex={ringMeta.lastStepIndex}
                isDelivered={isDelivered}
                isFailed={isFailed}
                phaseFill={ringMeta.phaseFill}
                remainingSec={showApproachMap ? approachRingSec : isWaiting ? null : status.kalanSure}
                showTelemetry={showTelemetry || (showApproachMap && approachRingSec !== null)}
                phaseName={phaseName}
                orderLabel={orderLabel}
                customerName={customerName}
                weightText={weightText}
              />

              <div
                className={statusBoxTone === 'is-info' ? 'sr-only' : `dl-status-box${statusBoxTone ? ` ${statusBoxTone}` : ''}${!liveStatusText ? ' is-empty' : ''}`}
              >
                <div aria-live="polite" aria-atomic="true">
                  {liveStatusText}
                </div>
              </div>

              <ol className="dl-steps" aria-label="Uçuş aşamaları">
                {STEPS.map((step, index) => {
                  const done = isDelivered || (effectiveStepIndex > -1 && index < effectiveStepIndex);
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
