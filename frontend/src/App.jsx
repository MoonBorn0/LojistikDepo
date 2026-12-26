import React, { useState, useEffect } from 'react';
import { flushSync } from 'react-dom';
import { BrowserRouter as Router, Routes, Route, Link, NavLink, Navigate, useParams } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, Polyline, Circle, Tooltip, useMapEvents } from 'react-leaflet';
import { Package, Truck, Van, Bell, Map as MapIcon, LogOut, Moon, Sun, Building2, Layers, Cpu, Navigation2, LayoutDashboard, PanelLeftClose, PanelLeftOpen, Smartphone, Boxes, Pause, RefreshCcw, SlidersHorizontal, Clapperboard, Construction, X, Plus, QrCode, Trash2, Container, Plane, Search, Ban, FileText, Archive, CalendarClock, Coins, Video } from 'lucide-react';
import OverviewDashboard from './components/OverviewDashboard';
import LoginView from './components/LoginView';
import { PageHeader, EmptyState, Skeleton, Plate, Mode, ROLE_LABEL, cssVar, vehicleIcon, warehouseIcon, hubIcon, routeStyle, uniqueRoutes, MAP_TILES, stripEmoji, idleDroneIcon } from './components/ui';
import { socket } from './socket';
import { SESSION_EXPIRED } from './session';
import toast, { Toaster, useToasterStore } from 'react-hot-toast';
import { API_URL } from './config';

const WlpPlanner = React.lazy(() => import('./components/WlpPlanner'));
const WarehousePicker = React.lazy(() => import('./components/WarehousePicker'));
const CvrpRouter = React.lazy(() => import('./components/CvrpRouter'));
const DigitalTwinConsole = React.lazy(() => import('./components/DigitalTwinConsole'));
const DriverMobileView = React.lazy(() => import('./components/DriverMobileView'));
const EnterpriseERPView = React.lazy(() => import('./components/EnterpriseERPView'));
const CargoView = React.lazy(() => import('./components/CargoView'));
const DroneOpsView = React.lazy(() => import('./components/DroneOpsView'));
const DroneLiveView = React.lazy(() => import('./components/DroneLiveView'));
const CityDeliveryView = React.lazy(() => import('./components/CityDeliveryView'));
const TrackOrderView = React.lazy(() => import('./components/TrackOrderView'));
const DailyReportView = React.lazy(() => import('./components/DailyReportView'));
const ScheduleView = React.lazy(() => import('./components/ScheduleView'));
const ProfitView = React.lazy(() => import('./components/ProfitView'));
const BackupsView = React.lazy(() => import('./components/BackupsView'));
const TransferSuggestions = React.lazy(() => import('./components/TransferSuggestions'));

const MAX_VISIBLE_TOASTS = 3;

function AppToaster() {
  // Aynı anda en fazla 3 bildirim: canlı olaylar ekranı kaplamasın
  const { toasts } = useToasterStore();
  useEffect(() => {
    toasts.filter(t => t.visible).filter((_, i) => i >= MAX_VISIBLE_TOASTS).forEach(t => toast.dismiss(t.id));
  }, [toasts]);
  return (
    <Toaster
      position="bottom-right"
      toastOptions={{
        style: {
          background: 'var(--surface)', color: 'var(--text-1)', border: '1px solid var(--line)',
          borderRadius: '8px', boxShadow: 'var(--shadow-pop)', fontSize: '13px', maxWidth: '420px'
        }
      }}
    />
  );
}

const NAV = [
  { title: 'Operasyon', items: [
    { to: '/', label: 'Genel bakış', icon: LayoutDashboard, end: true },
    { to: '/map', label: 'Canlı harita', icon: MapIcon },
    { to: '/cargo', label: 'Araç yükleri', icon: Container },
    { to: '/drones', label: 'Drone operasyonu', icon: Plane },
    { to: '/city', label: 'Şehir içi dağıtım', icon: Van },
    { to: '/schedule', label: 'Sefer çizelgesi', icon: CalendarClock },
    { to: '/alerts', label: 'Uyarılar', icon: Bell },
    { to: '/report', label: 'Günlük rapor', icon: FileText },
    { to: '/profit', label: 'Kârlılık', icon: Coins, adminOnly: true },
    { to: '/backups', label: 'Yedekler', icon: Archive, adminOnly: true }
  ] },
  { title: 'Envanter ve siparişler', items: [
    { to: '/inventory', label: 'Stok ve transfer', icon: Package },
    { to: '/erp', label: 'Sipariş ve tedarik', icon: Layers },
    { to: '/track', label: 'Sipariş takibi', icon: Search }
  ] },
  { title: 'Planlama', items: [
    { to: '/cvrp', label: 'Rota ve yükleme', icon: Navigation2 },
    { to: '/warehouse-picking', label: 'Depo içi toplama', icon: Boxes },
    { to: '/wlp', label: 'Depo yeri seçimi', icon: Building2 },
    { to: '/digital-twin', label: 'Senaryo analizi', icon: Cpu }
  ] },
  { title: 'Saha', items: [
    { to: '/driver', label: 'Sürücü ekranı', icon: Smartphone }
  ] }
];

// Sürücü hesabının menüde gördüğü sayfalar (yazma yetkisini sunucu denetler)
const DRIVER_PAGES = ['/map', '/track', '/driver'];

function App() {
  const [role, setRole] = useState(localStorage.getItem('role') || null);
  const [token, setToken] = useState(localStorage.getItem('token') || null);
  const [activeRoutes, setActiveRoutes] = useState({});
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'dark');
  const [collapsed, setCollapsed] = useState(localStorage.getItem('sidebarCollapsed') === '1');
  const [simClock, setSimClock] = useState(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

  // Yeni tema, düğmeden başlayan bir daire hâlinde açılır; desteklemeyen tarayıcıda doğrudan değişir
  const toggleTheme = (event) => {
    const next = theme === 'dark' ? 'light' : 'dark';
    if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setTheme(next);
    const box = event.currentTarget.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const transition = document.startViewTransition(() => {
      flushSync(() => setTheme(next));
      document.documentElement.setAttribute('data-theme', next);
    });
    transition.ready.then(() => document.documentElement.animate(
      { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 520, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' }
    )).catch(() => {});
  };

  useEffect(() => {
    localStorage.setItem('sidebarCollapsed', collapsed ? '1' : '0');
  }, [collapsed]);

  useEffect(() => {
    if (!token) return;
    socket.connect();
    return () => { socket.disconnect(); };
  }, [token]);

  useEffect(() => {
    const onExpired = () => {
      if (!localStorage.getItem('token')) return;
      handleLogout();
      toast.error('Oturumunuz sona erdi. Yeniden giriş yapın.');
    };
    window.addEventListener(SESSION_EXPIRED, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired);
  }, []);

  useEffect(() => {
    if (!token) return;

    // Aktif transfer rotalarını sunucudan çek (sayfa yenilense de canlı harita kaybolmaz)
    fetch(`${API_URL}/api/active-routes`)
      .then(res => res.json())
      .then(data => {
        if (data && typeof data === 'object') {
          setActiveRoutes(prev => ({ ...prev, ...data }));
        }
      })
      .catch(() => {});

    fetch(`${API_URL}/api/simulation`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data?.clock && typeof data.clock === 'object' && data.clock.label) {
          setSimClock({ ...data.clock, speed: data.clock.speed ?? data.speed });
        }
      })
      .catch(() => {});

    const handleSimClock = (clock) => {
      if (clock && typeof clock === 'object' && clock.label) {
        setSimClock(prev => ({ ...clock, speed: clock.speed ?? prev?.speed }));
      }
    };

    const handleSimSpeed = (data) => {
      if (data && data.speed !== undefined) {
        setSimClock(prev => (prev ? { ...prev, speed: data.speed } : prev));
      }
    };

    const handleNewSale = (data) => {
      toast.success(`${stripEmoji(data.message)} (+₺${data.profit.toLocaleString('tr-TR')})`, { duration: 5000 });
    };

    // Yeni rotalar haritada görünür; her sefer için ayrıca bildirim gösterilmez
    const handleRouteStarted = (data) => {
      if (data.vehicleId && data.route) {
        setActiveRoutes(prev => ({
          ...prev,
          [data.vehicleId]: {
            positions: data.route,
            isFlight: data.isFlight,
            isDrone: data.isDrone,
            isVan: data.isVan
          }
        }));
      }
    };

    const handleDroneDropped = (data) => {
      toast.success(`${data.vehiclePlate} paketi ${data.customerName} noktasına bıraktı (${data.orderNumber || 'sipariş'}).`, { duration: 5000 });
    };

    const handleRouteRerouted = (data) => {
      setActiveRoutes(prev => ({
        ...prev,
        [data.vehicleId]: {
          positions: data.route,
          oldPositions: data.oldRoute,
          isFlight: false,
          isVan: Boolean(prev[data.vehicleId]?.isVan)
        }
      }));
      toast('Kapalı yol nedeniyle bir araç yeniden rotalandı. Eski rota gri kesik çizgiyle gösteriliyor.', { duration: 6000 });
    };

    const handleVehicleBreakdown = (data) => {
      setActiveRoutes(prev => {
        const next = { ...prev };
        delete next[data.vehicleId];
        return next;
      });
      toast.error(`${data.plate} arızalandı. ${data.rescuePlate} yükü devralmak için yola çıktı.`, { duration: 7000 });
    };

    const handleHubHandoff = (data) => {
      toast.success(`${data.orderNumber || 'Sipariş'} ${data.hubName} aktarma merkezinde ${data.dronePlate} drone'una aktarıldı.`, { duration: 5000 });
    };

    const handleProximityAlert = (data) => {
      toast(`${data.vehiclePlate} ${data.targetWarehouse} deposuna yaklaştı. Depo ekibine haber verildi.`, { duration: 6000 });
    };

    const handleLowStockAlert = (data) => {
      toast.error(stripEmoji(data.message), { duration: 6000 });
    };

    const handleTransferCompleted = (data) => {
      if (data.message) toast.success(stripEmoji(data.message), { duration: 4000 });
      if (data.vehicleId) {
        setActiveRoutes(prev => {
          const newRoutes = { ...prev };
          delete newRoutes[data.vehicleId];
          return newRoutes;
        });
      }
    };

    const handleTruckRefuel = (data) => {
      const msg = data?.message ? stripEmoji(data.message) : (data?.plate ? `${data.plate} yakıt aldı.` : '');
      if (msg) toast(msg, { duration: 4000 });
    };

    socket.on('new_sale', handleNewSale);
    socket.on('route_started', handleRouteStarted);
    socket.on('proximity_alert', handleProximityAlert);
    socket.on('low_stock_alert', handleLowStockAlert);
    socket.on('transfer_completed', handleTransferCompleted);
    socket.on('truck_refuel', handleTruckRefuel);
    socket.on('drone_dropped', handleDroneDropped);
    socket.on('hub_handoff', handleHubHandoff);
    socket.on('route_rerouted', handleRouteRerouted);
    socket.on('vehicle_breakdown', handleVehicleBreakdown);
    socket.on('sim_clock', handleSimClock);
    socket.on('simulation_speed', handleSimSpeed);

    return () => {
      socket.off('simulation_speed', handleSimSpeed);
      socket.off('sim_clock', handleSimClock);
      socket.off('drone_dropped', handleDroneDropped);
      socket.off('hub_handoff', handleHubHandoff);
      socket.off('route_rerouted', handleRouteRerouted);
      socket.off('vehicle_breakdown', handleVehicleBreakdown);
      socket.off('new_sale', handleNewSale);
      socket.off('route_started', handleRouteStarted);
      socket.off('proximity_alert', handleProximityAlert);
      socket.off('low_stock_alert', handleLowStockAlert);
      socket.off('transfer_completed', handleTransferCompleted);
      socket.off('truck_refuel', handleTruckRefuel);
    };
  }, [token]);

  const handleLogin = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loginForm)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Kullanıcı adı veya şifre hatalı.');
        return;
      }
      localStorage.setItem('role', data.role);
      localStorage.setItem('token', data.token);
      setRole(data.role);
      setToken(data.token);
    } catch {
      toast.error('Sunucuya bağlanılamadı. Backend çalışıyor mu?');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('role');
    localStorage.removeItem('token');
    setRole(null);
    setToken(null);
  };

  if (!token) {
    return (
      <>
        <AppToaster />
        <LoginView loginForm={loginForm} setLoginForm={setLoginForm} handleLogin={handleLogin} />
      </>
    );
  }

  const roleLabel = ROLE_LABEL[role] || role;
  const simSpeedVal = simClock?.speed != null ? Number(simClock.speed) : null;
  const simSpeedSuffix = simSpeedVal !== null && Number.isFinite(simSpeedVal) && simSpeedVal !== 1
    ? (simSpeedVal === 0 ? ' · duraklatıldı' : ` · ${simSpeedVal}x`)
    : '';
  const simClockTitle = simClock?.label
    ? `Simülasyon saati ${simClock.label}${simClock.date ? ` · ${simClock.date}` : ''}${simSpeedSuffix}`
    : undefined;

  return (
    <Router>
      <div className="app-container">
        <AppToaster />

        <nav className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Ana menü">
          <div className="sidebar-brand">
            <div className="brand-mark"><Truck size={17} /></div>
            <div className="brand-text">
              <strong>MoonBorn Logistics</strong>
              <span
                title={simClockTitle}
                style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
              >
                {simClock?.label ? (
                  <>
                    {`Sim saati ${simClock.label}${simClock.date ? ` · ${simClock.date}` : ''}`}
                    {simSpeedSuffix && <small style={{ fontSize: '0.6875rem', color: 'var(--text-3)' }}>{simSpeedSuffix}</small>}
                  </>
                ) : 'Operasyon merkezi'}
              </span>
            </div>
          </div>
          {collapsed && simClock?.label && (
            <div
              className="mono"
              title={simClockTitle}
              style={{
                textAlign: 'center',
                fontSize: '0.6875rem',
                color: 'var(--text-2)',
                padding: '6px 4px',
                borderBottom: '1px solid var(--line)',
                fontWeight: 500
              }}
            >
              <div>{simClock.label}</div>
              {simSpeedVal !== null && Number.isFinite(simSpeedVal) && simSpeedVal !== 1 && (
                <div style={{ fontSize: '0.625rem', color: 'var(--text-3)', marginTop: '1px' }}>
                  {simSpeedVal === 0 ? '0x' : `${simSpeedVal}x`}
                </div>
              )}
            </div>
          )}

          {NAV.map(group => {
            const visibleItems = group.items.filter(item => (!item.adminOnly || role === 'ADMIN') && (role !== 'DRIVER' || DRIVER_PAGES.includes(item.to)));
            if (visibleItems.length === 0) return null;
            return (
              <div className="nav-group" key={group.title}>
                <div className="nav-group-title">{group.title}</div>
                {visibleItems.map(item => (
                  <NavLink key={item.to} to={item.to} end={item.end} className="nav-link" title={collapsed ? item.label : undefined}>
                    <item.icon size={17} />
                    <span className="nav-label">{item.label}</span>
                  </NavLink>
                ))}
              </div>
            );
          })}

          <div className="sidebar-footer">
            <div className="sidebar-user">
              <div className="avatar">{roleLabel?.[0] || '?'}</div>
              <div className="sidebar-user-text">
                <strong>{roleLabel}</strong>
                <span>Oturum açık</span>
              </div>
            </div>
            <button type="button" className="nav-link" onClick={toggleTheme} title={collapsed ? 'Temayı değiştir' : undefined}>
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
              <span className="nav-label">{theme === 'dark' ? 'Açık tema' : 'Koyu tema'}</span>
            </button>
            <button type="button" className="nav-link" onClick={() => setCollapsed(c => !c)} title={collapsed ? 'Menüyü genişlet' : undefined}>
              {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
              <span className="nav-label">Menüyü daralt</span>
            </button>
            <button type="button" className="nav-link" onClick={handleLogout} title={collapsed ? 'Çıkış yap' : undefined}>
              <LogOut size={17} />
              <span className="nav-label">Çıkış yap</span>
            </button>
          </div>
        </nav>

        <main className="main-content">
          <div className="page-container">
            <React.Suspense fallback={<div style={{ padding: '24px 0', fontSize: '0.8125rem', color: 'var(--text-3)' }}>Yükleniyor…</div>}>
              <Routes>
                <Route path="/" element={role === 'DRIVER' ? <Navigate to="/driver" replace /> : <OverviewDashboard activeRoutes={activeRoutes} />} />
                <Route path="/erp" element={<EnterpriseERPView role={role} />} />
                <Route path="/map" element={<LiveMap activeRoutes={activeRoutes} />} />
                <Route path="/cargo" element={<CargoView />} />
                <Route path="/track" element={<TrackOrderView />} />
                <Route path="/schedule" element={<ScheduleView />} />
                <Route path="/profit" element={<ProfitView />} />
                <Route path="/report" element={<DailyReportView />} />
                <Route path="/backups" element={<BackupsView />} />
                <Route path="/track/:orderNumber" element={<TrackOrderView />} />
                <Route path="/drones" element={<DroneOpsView activeRoutes={activeRoutes} />} />
                <Route path="/drones/:id/live" element={<DroneLiveView />} />
                <Route path="/city" element={<CityDeliveryView activeRoutes={activeRoutes} />} />
                <Route path="/inventory" element={<Inventory role={role} />} />
                <Route path="/alerts" element={<Alerts />} />
                <Route path="/warehouse/:id" element={<WarehouseDetail />} />
                <Route path="/wlp" element={<WlpPlanner />} />
                <Route path="/warehouse-picking" element={<WarehousePicker />} />
                <Route path="/cvrp" element={<CvrpRouter />} />
                <Route path="/digital-twin" element={<DigitalTwinConsole />} />
                <Route path="/driver" element={<DriverMobileView />} />
              </Routes>
            </React.Suspense>
          </div>
        </main>
      </div>
    </Router>
  );
}

// "Yol Kapat" modu açıkken haritaya yapılan tıklamayı yakalar
function MapClickHandler({ active, onClick }) {
  useMapEvents({
    click: (e) => { if (active) onClick(e.latlng); }
  });
  return null;
}

const adminPost = (path, body) => fetch(`${API_URL}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('token')}` },
  body: JSON.stringify(body || {})
});

const SIM_SPEED_OPTIONS = [
  { value: 0, label: 'Duraklat', title: undefined },
  { value: 1, label: '1x gerçek', title: 'Gerçek zaman' },
  { value: 10, label: '10x', title: undefined },
  { value: 60, label: '60x', title: '1 saat = 1 dakika' },
  { value: 360, label: '360x', title: '1 gün = 4 dakika' },
  { value: 1440, label: '1440x', title: '1 gün = 1 dakika' }
];

function LiveMap({ activeRoutes }) {
  const [incidents, setIncidents] = useState([]);
  useEffect(() => {
    let controller;
    const load = () => {
      controller?.abort();
      controller = new AbortController();
      fetch(API_URL + '/api/incidents?active=1', {
        headers: { Authorization: 'Bearer ' + localStorage.getItem('token') }, signal: controller.signal
      }).then(response => response.ok ? response.json() : null).then(rows => {
        if (Array.isArray(rows)) setIncidents(rows);
      }).catch(() => {});
    };
    const started = incident => {
      toast(incident.details, { id: 'incident-' + incident.id });
      load();
    };
    const clock = ({ simTime, shifted }) => shifted ? load() : setIncidents(rows => rows.length ? rows.map(row => ({
      ...row, remainingH: Math.max(0, row.durationH - (Date.parse(simTime) - Date.parse(row.simAt)) / 3600000)
    })) : rows);
    load();
    socket.on('connect', load);
    socket.on('vehicle_incident', started);
    socket.on('vehicle_incident_resolved', load);
    socket.on('sim_clock', clock);
    return () => {
      controller?.abort();
      socket.off('connect', load);
      socket.off('vehicle_incident', started);
      socket.off('vehicle_incident_resolved', load);
      socket.off('sim_clock', clock);
    };
  }, []);
  const incidentMarkers = React.useRef(new Map());
  const TriangleAlert = React.useMemo(() => React.lazy(() => import('lucide-react/dist/esm/icons/triangle-alert.mjs')), []);
  const triggerIncident = async () => {
    setToolsOpen(false);
    try {
      const response = await fetch(API_URL + '/api/incidents/trigger', {
        method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('token'), 'Content-Type': 'application/json' }, body: '{}'
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || data.title || 'Olay başlatılamadı.');
    } catch (error) { toast.error(error.message); }
  };
  const [vehicles, setVehicles] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [hubs, setHubs] = useState([]);
  const [showHubs, setShowHubs] = useState(true);
  const [fetchedRoutes, setFetchedRoutes] = useState({});
  const [simSpeed, setSimSpeed] = useState(1);
  const [syncingClock, setSyncingClock] = useState(false);
  const [closures, setClosures] = useState([]);
  const [closeMode, setCloseMode] = useState(false);
  const [noFlyZones, setNoFlyZones] = useState([]);
  const [noFlyMode, setNoFlyMode] = useState(false);
  const [visibleTypes, setVisibleTypes] = useState({ TRUCK: true, VAN: true, PLANE: true, DRONE: true });
  const [droneDeliveries, setDroneDeliveries] = useState([]);
  const [dronePanelOpen, setDronePanelOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsMenuRef = React.useRef(null);
  const isAdmin = localStorage.getItem('role') === 'ADMIN';
  const centerPosition = [39.0, 35.2];

  useEffect(() => {
    if (!toolsOpen) return;
    const handlePointerDown = (e) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target)) {
        setToolsOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setToolsOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [toolsOpen]);

  useEffect(() => {
    fetch(`${API_URL}/api/simulation`).then(res => res.json()).then(data => setSimSpeed(data.speed)).catch(() => {});
    fetch(`${API_URL}/api/road-closures`).then(res => res.json()).then(data => setClosures(data)).catch(() => {});
    fetch(`${API_URL}/api/no-fly-zones`).then(res => (res.ok ? res.json() : [])).then(data => { if (Array.isArray(data)) setNoFlyZones(data); }).catch(() => {});
    // Kutu yalnızca canlı olaylarla dolarsa sayfa açılınca boş kalır; son teslimatları kayıttan yükle.
    fetch(`${API_URL}/api/drones/overview`).then(res => (res.ok ? res.json() : null)).then(data => {
      if (!Array.isArray(data?.history)) return;
      const loaded = data.history.slice(0, 5).map(h => {
        const m = /^\W*(\S+?),\s*(?:(\S+) siparişini|demo paketini) (.+) noktasına bıraktı/.exec(h.details || '');
        return {
          id: `log-${h.id}`,
          vehiclePlate: m?.[1] || 'IHA',
          customerName: m?.[3] || 'Müşteri',
          orderNumber: m?.[2] || '',
          time: new Date(h.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        };
      });
      setDroneDeliveries(prev => (prev.length ? prev : loaded));
    }).catch(() => {});
    const handleSpeed = (data) => setSimSpeed(data.speed);
    const handleNoFlyZones = (list) => { if (Array.isArray(list)) setNoFlyZones(list); };
    const handleDroneDropped = (data) => {
      const time = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setDroneDeliveries(prev => [{
        id: `${Date.now()}-${Math.random()}`,
        vehiclePlate: data?.vehiclePlate || 'IHA',
        customerName: data?.customerName || 'Müşteri',
        orderNumber: data?.orderNumber || '',
        time
      }, ...prev].slice(0, 5));
    };
    socket.on('simulation_speed', handleSpeed);
    socket.on('road_closures', setClosures);
    socket.on('no_fly_zones', handleNoFlyZones);
    socket.on('drone_dropped', handleDroneDropped);
    return () => {
      socket.off('simulation_speed', handleSpeed);
      socket.off('road_closures', setClosures);
      socket.off('no_fly_zones', handleNoFlyZones);
      socket.off('drone_dropped', handleDroneDropped);
    };
  }, []);

  // Yönetici işlemleri: yol kapatma/açma, uçuşa yasak bölge, arıza bildirme, onarım
  const runAdminAction = async (request, loadingText, fallbackSuccess = 'İşlem tamamlandı.') => {
    const loadingToast = toast.loading(loadingText);
    try {
      const res = await request();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.detail || data.error || 'İşlem başarısız oldu.', { id: loadingToast });
      else toast.success(stripEmoji(data.message) || fallbackSuccess, { id: loadingToast, duration: 6000 });
    } catch {
      toast.error('Sunucuya bağlanılamadı.', { id: loadingToast });
    }
  };

  const createClosure = (latlng) => {
    setCloseMode(false);
    runAdminAction(() => adminPost('/api/road-closures', { latitude: latlng.lat, longitude: latlng.lng, radiusKm: 10 }), 'Yol kapatılıyor, etkilenen araçlar yeniden rotalanıyor...');
  };
  const removeClosure = (id) => runAdminAction(() => fetch(`${API_URL}/api/road-closures/${id}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
  }), 'Yol açılıyor...');
  const createNoFlyZone = (latlng) => {
    setNoFlyMode(false);
    runAdminAction(
      () => adminPost('/api/no-fly-zones', { latitude: latlng.lat, longitude: latlng.lng, radiusKm: 3, name: 'Geçici yasak bölge' }),
      'Uçuşa yasak bölge oluşturuluyor...',
      'Uçuşa yasak bölge oluşturuldu.'
    );
  };
  const removeNoFlyZone = (id) => runAdminAction(() => fetch(`${API_URL}/api/no-fly-zones/${id}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
  }), 'Uçuşa yasak bölge kaldırılıyor...', 'Uçuşa yasak bölge kaldırıldı.');
  const reportBreakdown = (vehicleId) => runAdminAction(() => adminPost(`/api/vehicles/${vehicleId}/breakdown`), 'Arıza bildiriliyor, kurtarma aracı aranıyor...');
  const repairVehicle = (vehicleId) => runAdminAction(() => adminPost(`/api/vehicles/${vehicleId}/repair`), 'Onarım kaydediliyor...');

  useEffect(() => {
    let cancelled = false;
    let hubTimer;
    const authHeader = () => {
      const t = localStorage.getItem('token');
      return t ? { Authorization: `Bearer ${t}` } : undefined;
    };
    const loadHubs = () => {
      fetch(`${API_URL}/api/hubs`, { headers: authHeader() })
        .then(res => (res.ok ? res.json() : null))
        .then(data => { if (!cancelled && Array.isArray(data)) setHubs(data); })
        .catch(() => {});
    };
    const scheduleHubs = () => {
      clearTimeout(hubTimer);
      hubTimer = setTimeout(loadHubs, 1500);
    };

    fetch(`${API_URL}/api/vehicles`).then(res => (res.ok ? res.json() : null)).then(data => { if (!cancelled && Array.isArray(data)) setVehicles(data); }).catch(() => {});
    fetch(`${API_URL}/api/warehouses`).then(res => (res.ok ? res.json() : null)).then(data => { if (!cancelled && Array.isArray(data)) setWarehouses(data); }).catch(() => {});
    loadHubs();
    fetch(`${API_URL}/api/active-routes`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!cancelled && data && typeof data === 'object') setFetchedRoutes(data);
      })
      .catch(() => {});

    const handleLocationUpdate = (data) => {
      setVehicles(prev => prev.map(v => v.id === data.id ? { ...v, latitude: data.latitude, longitude: data.longitude, status: data.status, weather: data.weather } : v));
    };

    socket.on('location_updated', handleLocationUpdate);
    socket.on('data_changed', scheduleHubs);
    socket.on('van_dispatch', scheduleHubs);
    socket.on('hub_arrival', scheduleHubs);
    return () => {
      cancelled = true;
      clearTimeout(hubTimer);
      socket.off('location_updated', handleLocationUpdate);
      socket.off('data_changed', scheduleHubs);
      socket.off('van_dispatch', scheduleHubs);
      socket.off('hub_arrival', scheduleHubs);
    };
  }, []);

  const toggleType = (type) => setVisibleTypes(prev => ({ ...prev, [type]: !prev[type] }));
  const vehicleType = (v) => (
    v.type === 'PLANE' ? 'PLANE'
      : v.type === 'DRONE' ? 'DRONE'
        : v.type === 'VAN' ? 'VAN'
          : 'TRUCK'
  );
  const routeType = (route) => (
    route.isDrone ? 'DRONE'
      : route.isFlight ? 'PLANE'
        : route.isVan ? 'VAN'
          : 'TRUCK'
  );

  const displayedRoutes = { ...fetchedRoutes, ...(activeRoutes || {}) };
  const incidentByVehicle = new Map(incidents.map(row => [row.vehicleId, row]));
  const isMovingStatus = (s) => s === 'Transferde' || s === 'Yolda' || s === 'Dağıtımda' || s === 'Depodan yüklüyor' || s === 'Yükleniyor';
  const onMap = vehicles.filter(v => incidentByVehicle.has(v.id) || isMovingStatus(v.status) || v.status === 'Bakımda');
  const idleDrones = vehicles.filter(v => v.type === 'DRONE' && v.status === 'Boşta' && v.latitude != null && v.longitude != null);
  const countBy = (type) => onMap.filter(v => vehicleType(v) === type && v.status !== 'Bakımda').length;
  const activeDroneCount = countBy('DRONE');
  const visibleOnMap = onMap.filter(v => visibleTypes[vehicleType(v)]);
  const hubVanStats = (hub) => {
    const liveVans = vehicles.filter(v => v.type === 'VAN' && v.homeWarehouseId != null && Number(v.homeWarehouseId) === Number(hub.id));
    const list = liveVans.length > 0 ? liveVans : (Array.isArray(hub.vans) ? hub.vans : []);
    const outCount = list.filter(v => v.status === 'Transferde' || v.status === 'Yolda' || v.status === 'Dağıtımda' || v.status === 'Depodan yüklüyor' || v.status === 'Yükleniyor').length;
    const idleCount = list.filter(v => v.status !== 'Transferde' && v.status !== 'Yolda' && v.status !== 'Dağıtımda' && v.status !== 'Depodan yüklüyor' && v.status !== 'Yükleniyor' && v.status !== 'Bakımda').length;
    return { idleCount, outCount };
  };

  const changeSpeed = async (speed) => {
    const res = await fetch(`${API_URL}/api/simulation/speed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('token')}` },
      body: JSON.stringify({ speed })
    }).catch(() => null);
    if (!res || !res.ok) toast.error('Simülasyon hızını yalnızca yönetici değiştirebilir.');
  };

  const syncRealTime = async () => {
    if (syncingClock) return;
    setSyncingClock(true);
    try {
      const res = await fetch(`${API_URL}/api/simulation/sync-real`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(stripEmoji(data.detail || data.title) || 'Yalnızca yönetici yapabilir.');
      } else {
        toast.success('Simülasyon saati gerçek saate eşitlendi.');
      }
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setSyncingClock(false);
    }
  };

  const startDemo = async () => {
    const loadingToast = toast.loading('Demo senaryosu başlatılıyor...');
    try {
      const res = await fetch(`${API_URL}/api/simulation/demo`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
      });
      const data = await res.json();
      if (!res.ok) toast.error(data.detail || data.error || 'Demo başlatılamadı.', { id: loadingToast });
      else toast.success(data.message, { id: loadingToast });
    } catch {
      toast.error('Sunucuya bağlanılamadı.', { id: loadingToast });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 64px)' }}>
      <PageHeader
        title="Canlı harita"
        description="Yoldaki araçlar, rotalar ve yol kapanmaları."
        actions={<>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <div className="segmented" role="group" aria-label="Simülasyon hızı">
              {SIM_SPEED_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  className={simSpeed === opt.value ? 'is-active' : ''}
                  title={opt.value === 0 ? 'Duraklat' : opt.title}
                  aria-label={opt.value === 0 ? 'Duraklat' : undefined}
                  onClick={() => changeSpeed(opt.value)}
                >
                  {opt.value === 0 ? <Pause size={14} /> : `${opt.value}x`}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              title="Gerçek saate eşitle"
              aria-label="Gerçek saate eşitle"
              disabled={syncingClock}
              onClick={syncRealTime}
              style={{ width: '28px', padding: 0 }}
            >
              <RefreshCcw size={14} />
            </button>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <div ref={toolsMenuRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className={`btn ${(toolsOpen || closeMode || noFlyMode) ? 'is-active' : ''}`}
                aria-expanded={toolsOpen}
                aria-haspopup="menu"
                onClick={() => setToolsOpen(o => !o)}
              >
                <SlidersHorizontal size={15} /> Araçlar
              </button>
              {toolsOpen && (
                <div
                  role="menu"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 6px)',
                    right: 0,
                    minWidth: '200px',
                    background: 'var(--surface)',
                    border: '1px solid var(--line)',
                    borderRadius: '6px',
                    boxShadow: 'var(--shadow-pop)',
                    padding: '6px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                    zIndex: 1000
                  }}
                >
                  {isAdmin && (
                    <button type="button" role="menuitem" className="btn btn-sm btn-ghost" style={{ justifyContent: 'flex-start' }} onClick={triggerIncident}>
                      <React.Suspense fallback={null}><TriangleAlert size={14} /></React.Suspense> Olay çıkar
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="btn btn-sm btn-ghost"
                    style={{ justifyContent: 'flex-start', width: '100%' }}
                    onClick={() => {
                      setToolsOpen(false);
                      startDemo();
                    }}
                  >
                    <Clapperboard size={14} /> Demo senaryosu
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`btn btn-sm btn-ghost ${closeMode ? 'is-active' : ''}`}
                    style={{ justifyContent: 'flex-start', width: '100%' }}
                    onClick={() => {
                      setToolsOpen(false);
                      setCloseMode(m => {
                        const next = !m;
                        if (next) setNoFlyMode(false);
                        return next;
                      });
                    }}
                  >
                    <Construction size={14} /> Yol kapat
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`btn btn-sm btn-ghost ${noFlyMode ? 'is-active' : ''}`}
                    style={{ justifyContent: 'flex-start', width: '100%' }}
                    disabled={!isAdmin}
                    onClick={() => {
                      setToolsOpen(false);
                      setNoFlyMode(m => {
                        const next = !m;
                        if (next) setCloseMode(false);
                        return next;
                      });
                    }}
                  >
                    <Ban size={14} /> Uçuşa yasak bölge
                  </button>
                </div>
              )}
            </div>
            {(closeMode || noFlyMode) && (
              <>
                <span className="badge badge-warn">Haritada bir nokta seçin</span>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setCloseMode(false);
                    setNoFlyMode(false);
                  }}
                >
                  Vazgeç
                </button>
              </>
            )}
          </div>
        </>}
      />

      <div className="card card-map" style={{ flex: 1, minHeight: '420px', cursor: (closeMode || noFlyMode) ? 'crosshair' : undefined }}>
        <div
          style={{
            position: 'absolute',
            top: '12px',
            left: '60px',
            zIndex: 500,
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            borderRadius: '6px',
            padding: '6px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexWrap: 'wrap',
            maxWidth: 'calc(100% - 72px)',
            boxShadow: 'var(--shadow-pop)',
            fontSize: '0.75rem',
            cursor: 'default'
          }}
        >
          <button
            type="button"
            className={`btn btn-sm ${visibleTypes.TRUCK ? 'is-active' : ''}`}
            aria-pressed={visibleTypes.TRUCK}
            onClick={() => toggleType('TRUCK')}
          >
            <span className="mode mode-truck" aria-hidden="true" />
            Kamyon · {countBy('TRUCK')}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${visibleTypes.VAN ? 'is-active' : ''}`}
            aria-pressed={visibleTypes.VAN}
            onClick={() => toggleType('VAN')}
          >
            <span className="mode mode-van" aria-hidden="true" />
            Transit · {countBy('VAN')}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${visibleTypes.PLANE ? 'is-active' : ''}`}
            aria-pressed={visibleTypes.PLANE}
            onClick={() => toggleType('PLANE')}
          >
            <span className="mode mode-plane" aria-hidden="true" />
            Uçak · {countBy('PLANE')}
          </button>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className={`btn btn-sm ${visibleTypes.DRONE ? 'is-active' : ''}`}
              aria-pressed={visibleTypes.DRONE}
              onClick={() => toggleType('DRONE')}
            >
              <span className="mode mode-drone" aria-hidden="true" />
              Drone · {activeDroneCount + idleDrones.length}
            </button>
            <span className="muted" style={{ fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
              {activeDroneCount} uçuşta / {idleDrones.length} depoda
            </span>
          </span>
          <button
            type="button"
            className={`btn btn-sm ${showHubs ? 'is-active' : ''}`}
            aria-pressed={showHubs}
            onClick={() => setShowHubs(s => !s)}
          >
            Dağıtım merkezleri{hubs.length > 0 ? ` · ${hubs.length}` : ''}
          </button>
          <span
            aria-hidden="true"
            style={{ width: '1px', height: '18px', background: 'var(--line)', margin: '0 2px', flexShrink: 0 }}
          />
          <span className="mode" style={{ color: 'var(--warn)', fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
            Bakımda · {onMap.filter(v => v.status === 'Bakımda').length}
          </span>
          <span className="mode" style={{ color: 'var(--crit)', fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
            Kapalı yol · {closures.length}
          </span>
          <span className="mode" style={{ color: 'var(--crit)', fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
            Yasak bölge · {noFlyZones.length}
          </span>
        </div>
        <MapContainer center={centerPosition} zoom={6} scrollWheelZoom={true}>
          <TileLayer attribution='&copy; Google Maps' url={MAP_TILES} />
          <MapClickHandler active={closeMode || noFlyMode} onClick={noFlyMode ? createNoFlyZone : createClosure} />
          {closures.map(c => (
            <Circle key={`closure-${c.id}`} center={[c.latitude, c.longitude]} radius={c.radiusKm * 1000} pathOptions={{ color: cssVar('--crit'), fillColor: cssVar('--crit'), fillOpacity: 0.2, weight: 2 }}>
              <Popup>
                <strong>Yol kapanması #{c.id}</strong><br />
                <span className="muted">Yarıçap {c.radiusKm} km</span><br />
                <button type="button" className="btn btn-sm" style={{ marginTop: '8px' }} onClick={() => removeClosure(c.id)}>Yolu aç</button>
              </Popup>
            </Circle>
          ))}
          {noFlyZones
            .filter(z => z && Number.isFinite(Number(z.latitude)) && Number.isFinite(Number(z.longitude)))
            .map(z => (
              <Circle
                key={`nfz-${z.id}`}
                center={[Number(z.latitude), Number(z.longitude)]}
                radius={Number(z.radiusKm || 3) * 1000}
                pathOptions={{
                  color: cssVar('--crit'),
                  fillColor: cssVar('--crit'),
                  fillOpacity: 0.08,
                  dashArray: '6 6',
                  weight: 1.5
                }}
              >
                <Tooltip>{z.name || 'Uçuşa yasak bölge'}</Tooltip>
                <Popup>
                  <strong>{z.name || 'Uçuşa yasak bölge'}</strong><br />
                  <span className="muted">Yarıçap {z.radiusKm ?? 3} km</span><br />
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    style={{ marginTop: '8px' }}
                    disabled={!isAdmin}
                    onClick={() => removeNoFlyZone(z.id)}
                  >
                    Bölgeyi kaldır
                  </button>
                </Popup>
              </Circle>
            ))}
          {Object.entries(displayedRoutes).map(([vId, route]) => visibleTypes[routeType(route)] && route.oldPositions && route.oldPositions.length > 1 && (
            <Polyline key={`old-${vId}`} positions={route.oldPositions} color={cssVar('--text-3')} weight={3} dashArray="6, 8" opacity={0.8} />
          ))}
          {uniqueRoutes(displayedRoutes).filter(([, route]) => visibleTypes[routeType(route)]).map(([vId, route]) => (
            <Polyline key={vId} positions={route.positions} {...routeStyle(route)} opacity={0.85} />
          ))}
          {warehouses.map(w => (
            <Marker key={w.id} position={[w.latitude, w.longitude]} icon={warehouseIcon(w.name)}>
              <Popup>
                <strong>{w.name}</strong><br />
                <Link to={`/warehouse/${w.id}`}>Depo raporunu aç</Link>
              </Popup>
            </Marker>
          ))}
          {showHubs && hubs
            .filter(h => h && h.latitude != null && h.longitude != null && Number.isFinite(Number(h.latitude)) && Number.isFinite(Number(h.longitude)))
            .map(h => {
              const { idleCount, outCount } = hubVanStats(h);
              const waitingCount = Array.isArray(h.waiting) ? h.waiting.length : 0;
              const lateCount = h.lateWaiting != null && Number.isFinite(Number(h.lateWaiting)) ? Number(h.lateWaiting) : 0;
              return (
                <Marker
                  key={`hub-${h.id}`}
                  position={[Number(h.latitude), Number(h.longitude)]}
                  icon={hubIcon(h.city || h.name, { showLabel: true, idleCount: visibleTypes.VAN ? idleCount : 0 })}
                  zIndexOffset={80}
                >
                  <Popup>
                    <strong>{h.name || `${h.city || 'Şehir'} Dağıtım Merkezi`}</strong>
                    <div style={{ marginTop: '4px' }}>
                      Bekleyen paket: {waitingCount}{lateCount > 0 ? ` (${lateCount} geciken)` : ''}
                    </div>
                    <div>Transit: {idleCount} merkezde · {outCount} yolda</div>
                    <div style={{ marginTop: '6px' }}>
                      <Link to="/city">Şehir içi dağıtımı aç</Link>
                    </div>
                  </Popup>
                </Marker>
              );
            })}
          {visibleTypes.DRONE && idleDrones.map(v => (
            <Marker key={v.id} position={[v.latitude, v.longitude]} icon={idleDroneIcon()} opacity={0.8} zIndexOffset={100}>
              <Popup>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}><Plate value={v.plate} /> <Mode type={v.type} /></div>
                <div>Depoda bekliyor</div>
                <div className="muted">Menzil 15 km · en fazla 5 kg</div>
                <div style={{ marginTop: '8px' }}>
                  <Link to={`/drones/${v.id}/live`} className="btn btn-sm" style={{ color: 'var(--text-1)' }}>
                    <Video size={14} aria-hidden="true" /> Canlı izle
                  </Link>
                </div>
              </Popup>
            </Marker>
          ))}
          {visibleOnMap.map(v => {
            const incident = incidentByVehicle.get(v.id);
            const critical = incident?.type === 'ARIZA';
            return <Marker key={v.id} ref={marker => {
              if (marker && incident) incidentMarkers.current.set(v.id, marker);
              else incidentMarkers.current.delete(v.id);
            }} position={[v.latitude, v.longitude]} icon={vehicleIcon(v)} zIndexOffset={incident ? 500 : 200}>
              {incident && (
                <Tooltip permanent direction="top" offset={[0, -14]} interactive eventHandlers={{ click: () => incidentMarkers.current.get(v.id)?.openPopup() }}>
                  <React.Suspense fallback="!"><TriangleAlert aria-label={incident.type} size={20} color={critical ? 'var(--crit)' : 'var(--warn)'} /></React.Suspense>
                </Tooltip>
              )}
              <Popup>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}><Plate value={v.plate} /> <Mode type={v.type} /></div>
                <div>Durum: {v.status}</div>
                {incident && <div role="alert">
                  <span className={critical ? 'badge badge-crit' : 'badge badge-warn'}>{incident.type}</span>
                  <div>{incident.details}</div>
                  <strong>Kalan: {Math.ceil(incident.remainingH * 60)} dk</strong>
                </div>}
                <div>{v.type === 'PLANE' ? 'Pilot' : 'Sürücü'}: {v.driverName}</div>
                {(v.type === 'TRUCK' || v.type === 'VAN' || !v.type) && v.fuelLiters != null && Number.isFinite(Number(v.fuelLiters)) && (
                  <div>
                    Yakıt: {Math.round(Number(v.fuelLiters)).toLocaleString('tr-TR')}
                    {v.tankCapacityL != null && Number.isFinite(Number(v.tankCapacityL))
                      ? ` / ${Math.round(Number(v.tankCapacityL)).toLocaleString('tr-TR')}`
                      : ''} L
                  </div>
                )}
                {v.weather && <div>Hava: {v.weather}</div>}
                {v.type === 'DRONE' && v.status !== 'Bakımda' && (
                  <div style={{ marginTop: '8px' }}>
                    <Link to={`/drones/${v.id}/live`} className="btn btn-sm" style={{ color: 'var(--text-1)' }}>
                      <Video size={14} aria-hidden="true" /> Canlı izle
                    </Link>
                  </div>
                )}
                {v.status === 'Transferde' && (v.type === 'TRUCK' || !v.type) && (
                  <button type="button" className="btn btn-sm btn-danger" style={{ marginTop: '8px' }} onClick={() => reportBreakdown(v.id)}>Arıza bildir</button>
                )}
                {v.status === 'Bakımda' && (
                  <button type="button" className="btn btn-sm" style={{ marginTop: '8px' }} onClick={() => repairVehicle(v.id)}>Onarıldı olarak işaretle</button>
                )}
              </Popup>
            </Marker>;
          })}
        </MapContainer>

        {!dronePanelOpen ? (
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={false}
            onClick={() => setDronePanelOpen(true)}
            style={{
              position: 'absolute',
              top: '12px',
              right: '12px',
              zIndex: 500,
              boxShadow: 'var(--shadow-pop)'
            }}
          >
            <span className="mode mode-drone" aria-hidden="true" />
            Drone teslimatları ({droneDeliveries.length})
          </button>
        ) : (
          <div
            className="panel"
            style={{
              position: 'absolute',
              top: '12px',
              right: '12px',
              zIndex: 500,
              width: '272px',
              maxWidth: 'calc(100% - 24px)',
              padding: '10px 12px',
              boxShadow: 'var(--shadow-pop)',
              cursor: 'default'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.8125rem', fontWeight: 600 }}>
                <span className="mode mode-drone" aria-hidden="true" />
                Drone teslimatları ({droneDeliveries.length})
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-expanded={true}
                onClick={() => setDronePanelOpen(false)}
                style={{ height: '24px', padding: '0 6px', color: 'var(--text-2)' }}
              >
                Gizle
              </button>
            </div>
            {droneDeliveries.length === 0 ? (
              <p className="muted" style={{ fontSize: '0.75rem', marginTop: '8px', lineHeight: 1.45 }}>
                Henüz drone teslimatı yok. Demo senaryosu drone uçuşlarını da başlatır.
              </p>
            ) : (
              <ul style={{ listStyle: 'none', marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {droneDeliveries.map(d => (
                  <li key={d.id} style={{ paddingTop: '6px', borderTop: '1px solid var(--line)', fontSize: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                      <span className="mono" style={{ fontWeight: 600, color: 'var(--mode-drone)' }}>{d.vehiclePlate}</span>
                      <span className="mono muted">{d.time}</span>
                    </div>
                    <div style={{ color: 'var(--text-1)', marginTop: '2px' }}>
                      {d.customerName}{d.orderNumber ? <span className="muted"> · {d.orderNumber}</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Inventory({ role }) {
  const [warehouses, setWarehouses] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [driverHours, setDriverHours] = useState([]);
  const emptyStop = { warehouseId: '', productId: '', quantity: 1 };
  const [transfer, setTransfer] = useState({ fromWarehouseId: '', vehicleId: '', stops: [emptyStop] });
  const updateStop = (idx, field, value) => setTransfer(prev => ({ ...prev, stops: prev.stops.map((s, i) => i === idx ? { ...s, [field]: value } : s) }));
  const addStop = () => setTransfer(prev => ({ ...prev, stops: [...prev.stops, emptyStop] }));
  const removeStop = (idx) => setTransfer(prev => ({ ...prev, stops: prev.stops.filter((_, i) => i !== idx) }));
  const sourceProducts = warehouses.find(w => w.id == transfer.fromWarehouseId)?.products || [];
  const selectedVehicle = vehicles.find(v => String(v.id) === String(transfer.vehicleId));
  const hasColdStop = transfer.stops.some(s => s.productId && sourceProducts.find(p => String(p.id) === String(s.productId))?.requiresCold);
  const coldVehicleMismatch = Boolean(hasColdStop && selectedVehicle && !selectedVehicle.refrigerated);
  const categories = ['Elektronik', 'Soğutma', 'Endüstriyel', 'Otomotiv', 'Medikal', 'Ambalaj', 'Genel'];
  const [newProduct, setNewProduct] = useState({ warehouseId: '', name: '', sku: '', category: 'Genel', quantity: 0, minQuantity: 0 });
  const [filter, setFilter] = useState({ warehouseId: '', criticalOnly: false, query: '' });

  const formatHours = (hours) => {
    const n = Number(hours);
    if (!Number.isFinite(n) || n <= 0) return '0 dk';
    const totalMin = Math.round(n * 60);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h === 0) return `${m} dk`;
    if (m === 0) return `${h} sa`;
    return `${h} sa ${m} dk`;
  };

  useEffect(() => {
    const loadDriverHours = () => {
      fetch(`${API_URL}/api/drivers/hours`, {
        headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
      })
        .then(res => (res.ok ? res.json() : null))
        .then(data => { if (Array.isArray(data)) setDriverHours(data); })
        .catch(() => {});
    };
    const loadData = () => {
      fetch(`${API_URL}/api/warehouses`).then(res => res.json()).then(data => setWarehouses(data));
      fetch(`${API_URL}/api/vehicles`).then(res => res.json()).then(data => setVehicles(data));
      loadDriverHours();
    };
    const onDriverHours = (list) => { if (Array.isArray(list)) setDriverHours(list); };
    let timer;
    const scheduleLoad = () => {
      clearTimeout(timer);
      timer = setTimeout(loadData, 600);
    };
    loadData();
    socket.on('data_changed', scheduleLoad);
    socket.on('driver_hours', onDriverHours);
    return () => {
      clearTimeout(timer);
      socket.off('data_changed', scheduleLoad);
      socket.off('driver_hours', onDriverHours);
    };
  }, []);

  const hoursByVehicle = new Map(driverHours.map(h => [String(h.vehicleId), h]));

  const handleTransfer = async (e) => {
    e.preventDefault();
    if (coldVehicleMismatch) {
      toast.error('Soğuk zincir ürünü var; frigorifik araç seçin.');
      return;
    }
    if(!transfer.fromWarehouseId || !transfer.vehicleId || transfer.stops.some(s => !s.warehouseId || !s.productId || !(s.quantity > 0))) {
      toast.error('Kaynak depo, araç ve her durak için depo, ürün ve miktar seçin.');
      return;
    }

    const loadingToast = toast.loading('Transfer başlatılıyor...');
    try {
      const response = await fetch(`${API_URL}/api/transfer/multi-stop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(transfer)
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        toast.error(data.detail || data.error || 'Transfer başlatılamadı.', { id: loadingToast });
      } else {
        toast.success(data.message || 'Araç yola çıktı.', { id: loadingToast });
        if (data.warning) {
          toast(stripEmoji(data.warning), {
            duration: 7000,
            style: {
              borderColor: 'var(--warn)',
              borderLeft: '3px solid var(--warn)'
            }
          });
        }
      }
    } catch {
      toast.error('Sunucuya bağlanılamadı.', { id: loadingToast });
    }
  };

  const handleAddProduct = async (e) => {
    e.preventDefault();
    if(!newProduct.warehouseId || !newProduct.name || !newProduct.sku) {
      toast.error('Depo, ürün adı ve SKU zorunludur.');
      return;
    }
    try {
      const res = await fetch(`${API_URL}/api/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(newProduct)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.detail || data.error || 'Ürün eklenemedi.');
        return;
      }
      toast.success('Ürün depoya eklendi.');
      setNewProduct({ warehouseId: '', name: '', sku: '', category: 'Genel', quantity: 0, minQuantity: 0 });
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    }
  };

  const showQr = (p, wh) => {
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=SKU:${p.sku}-DEPO:${wh.id}`;
    toast.custom((t) => (
      <div className="panel" style={{ textAlign: 'center', boxShadow: 'var(--shadow-pop)' }}>
        <h3 style={{ marginBottom: '10px' }}>{p.name} koli etiketi</h3>
        <img src={qrUrl} alt={`${p.sku} QR kodu`} style={{ borderRadius: '4px', marginBottom: '12px', background: '#fff', padding: '6px' }} />
        <div><button type="button" className="btn btn-sm" onClick={() => toast.dismiss(t.id)}>Kapat</button></div>
      </div>
    ), { duration: 10000 });
  };

  const deleteProduct = async (p) => {
    if (!window.confirm(`${p.name} ürünü silinsin mi?`)) return;
    const delRes = await fetch(`${API_URL}/api/products/${p.id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (delRes.ok) {
      toast.success('Ürün silindi.');
    } else {
      const errData = await delRes.json();
      toast.error(errData.detail || errData.error || 'Ürün silinemedi.');
    }
  };

  const rows = warehouses
    .filter(wh => !filter.warehouseId || wh.id == filter.warehouseId)
    .flatMap(wh => wh.products.map(p => ({ wh, p })))
    .filter(({ p }) => !filter.criticalOnly || p.quantity <= p.minQuantity)
    .filter(({ p }) => !filter.query || `${p.name} ${p.sku}`.toLocaleLowerCase('tr').includes(filter.query.toLocaleLowerCase('tr')));
  const criticalCount = warehouses.flatMap(w => w.products).filter(p => p.quantity <= p.minQuantity).length;

  return (
    <div>
      <PageHeader
        title="Stok ve transfer"
        description="Depolardaki stok durumu. Bir satırı transfer formuna sürükleyerek kaynak depo ve ürünü hızlıca seçebilirsiniz."
      />

      <React.Suspense fallback={null}>
        <TransferSuggestions />
      </React.Suspense>

      {role === 'ADMIN' ? (
        <div className="grid-2" style={{ marginBottom: '16px', alignItems: 'start' }}>
          <div className="panel"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const productId = e.dataTransfer.getData('productId');
              const fromWarehouseId = e.dataTransfer.getData('fromWarehouseId');
              if(productId && fromWarehouseId) {
                setTransfer({ ...transfer, fromWarehouseId, stops: transfer.stops.map((s, i) => i === 0 ? { ...s, productId } : s) });
                toast.success('Ürün seçildi. Araç, hedef ve miktarı belirleyin.');
              }
            }}>
            <div className="panel-header">
              <h2><Truck size={17} /> Duraklı transfer</h2>
              <span className="panel-sub">En fazla 10 durak</span>
            </div>
            <form onSubmit={handleTransfer} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '10px' }}>
                <div className="field" style={{ flex: 1 }}><label htmlFor="tr-src">Kaynak depo</label><select id="tr-src" value={transfer.fromWarehouseId} onChange={e => setTransfer({...transfer, fromWarehouseId: e.target.value, stops: transfer.stops.map(s => ({ ...s, productId: '' }))})}><option value="">Seçin</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
                <div className="field" style={{ flex: 1 }}>
                  <label htmlFor="tr-veh">Araç</label>
                  <select id="tr-veh" value={transfer.vehicleId} onChange={e => setTransfer({...transfer, vehicleId: e.target.value})}>
                    <option value="">Seçin</option>
                    {vehicles.filter(v => (v.status === 'Boşta' || v.status === 'Dinleniyor') && v.type !== 'DRONE' && v.type !== 'VAN').map(v => {
                      const h = hoursByVehicle.get(String(v.id));
                      const isTruck = v.type === 'TRUCK' || !v.type;
                      const isResting = v.status === 'Dinleniyor' || h?.status === 'Dinleniyor' || h?.restType === 'GUNLUK' || h?.restType === 'MOLA';
                      const hourSuffix = isResting
                        ? ' · dinlenmede'
                        : (isTruck && h && Number.isFinite(Number(h.remainingDailyH)) ? ` · ${formatHours(h.remainingDailyH)} kaldı` : '');
                      return (
                        <option key={v.id} value={v.id} disabled={isResting}>
                          {v.plate} · {v.driverName}{v.refrigerated ? ' · frigorifik' : ''}{hourSuffix}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label>Duraklar (sırayla uğranır)</label>
                {transfer.stops.map((stop, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'flex-end', padding: '10px', background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: '6px' }}>
                    <div style={{ width: '22px', height: '34px', display: 'grid', placeItems: 'center', fontWeight: 600, color: 'var(--text-2)' }}>{idx + 1}</div>
                    <div className="field" style={{ flex: 2 }}><label>Hedef depo</label><select value={stop.warehouseId} onChange={e => updateStop(idx, 'warehouseId', e.target.value)}><option value="">Seçin</option>{warehouses.filter(w => w.id != (idx === 0 ? transfer.fromWarehouseId : transfer.stops[idx - 1].warehouseId)).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
                    <div className="field" style={{ flex: 2 }}><label>Bırakılacak ürün</label><select value={stop.productId} onChange={e => updateStop(idx, 'productId', e.target.value)}><option value="">Seçin</option>{sourceProducts.map(p => <option key={p.id} value={p.id}>{p.name} (stok {p.quantity})</option>)}</select></div>
                    <div className="field" style={{ width: '90px' }}><label>Miktar</label><input type="number" min="1" value={stop.quantity} onChange={e => updateStop(idx, 'quantity', parseInt(e.target.value))} /></div>
                    {transfer.stops.length > 1 && (
                      <button type="button" className="btn btn-ghost" onClick={() => removeStop(idx)} title="Durağı kaldır" aria-label={`${idx + 1}. durağı kaldır`} style={{ padding: '0 8px' }}><X size={15} /></button>
                    )}
                  </div>
                ))}
                <button type="button" className="btn btn-ghost" onClick={addStop} disabled={transfer.stops.length >= 10} style={{ alignSelf: 'flex-start' }}><Plus size={15} /> Durak ekle</button>
              </div>
              {coldVehicleMismatch && (
                <div role="alert" style={{ padding: '8px 10px', borderRadius: '6px', background: 'var(--crit-soft)', border: '1px solid var(--crit)', color: 'var(--crit)', fontSize: '0.8125rem' }}>
                  Soğuk zincir ürünü var; frigorifik araç seçin.
                </div>
              )}
              <button type="submit" className="btn btn-primary" disabled={coldVehicleMismatch} style={{ alignSelf: 'flex-start' }}>Aracı yola çıkar</button>
            </form>
          </div>

          <div className="panel">
            <div className="panel-header">
              <h2><Package size={17} /> Depoya ürün ekle</h2>
            </div>
            <form onSubmit={handleAddProduct} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '10px' }}>
                <div className="field" style={{ flex: 1 }}><label htmlFor="np-wh">Depo</label><select id="np-wh" value={newProduct.warehouseId} onChange={e => setNewProduct({...newProduct, warehouseId: e.target.value})}><option value="">Seçin</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
                <div className="field" style={{ flex: 1 }}><label htmlFor="np-cat">Kategori</label><select id="np-cat" value={newProduct.category} onChange={e => setNewProduct({...newProduct, category: e.target.value})}>{categories.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
              </div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <div className="field" style={{ flex: 2 }}><label htmlFor="np-name">Ürün adı</label><input id="np-name" type="text" value={newProduct.name} onChange={e => setNewProduct({...newProduct, name: e.target.value})} /></div>
                <div className="field" style={{ flex: 1 }}><label htmlFor="np-sku">SKU</label><input id="np-sku" type="text" value={newProduct.sku} onChange={e => setNewProduct({...newProduct, sku: e.target.value})} /></div>
              </div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <div className="field" style={{ flex: 1 }}><label htmlFor="np-qty">Miktar</label><input id="np-qty" type="number" min="0" value={newProduct.quantity} onChange={e => setNewProduct({...newProduct, quantity: parseInt(e.target.value)})} /></div>
                <div className="field" style={{ flex: 1 }}><label htmlFor="np-min">Kritik sınır</label><input id="np-min" type="number" min="0" value={newProduct.minQuantity} onChange={e => setNewProduct({...newProduct, minQuantity: parseInt(e.target.value)})} /></div>
              </div>
              <button type="submit" className="btn" style={{ alignSelf: 'flex-start' }}>Ürünü ekle</button>
            </form>
          </div>
        </div>
      ) : (
        <div className="panel" style={{ marginBottom: '16px', borderLeft: '3px solid var(--warn)' }}>
          <h3 style={{ marginBottom: '4px' }}>Salt okunur erişim</h3>
          <p className="muted">Depo personeli rolüyle stokları görüntüleyebilirsiniz. Transfer başlatmak ve ürün eklemek için yönetici yetkisi gerekir.</p>
        </div>
      )}

      <div className="panel" style={{ padding: 0 }}>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
          <input type="search" placeholder="Ürün adı veya SKU ara" aria-label="Ürün ara" value={filter.query} onChange={e => setFilter({ ...filter, query: e.target.value })} style={{ width: '240px' }} />
          <select aria-label="Depo filtresi" value={filter.warehouseId} onChange={e => setFilter({ ...filter, warehouseId: e.target.value })}>
            <option value="">Tüm depolar</option>
            {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-1)' }}>
            <input type="checkbox" checked={filter.criticalOnly} onChange={e => setFilter({ ...filter, criticalOnly: e.target.checked })} />
            Yalnızca kritik ({criticalCount})
          </label>
          <span className="muted" style={{ marginLeft: 'auto', fontSize: '0.8125rem' }}>{rows.length} kalem</span>
        </div>
        <div style={{ maxHeight: '560px', overflowY: 'auto' }}>
          <table className="data-table">
            <thead><tr><th>Depo</th><th>SKU</th><th>Ürün</th><th className="num">Miktar</th><th className="num">Kritik sınır</th><th>Durum</th><th></th></tr></thead>
            <tbody>
              {rows.map(({ wh, p }) => (
                <tr key={p.id} draggable={role === 'ADMIN'} onDragStart={(e) => {
                  e.dataTransfer.setData('productId', p.id);
                  e.dataTransfer.setData('fromWarehouseId', wh.id);
                }} style={{ cursor: role === 'ADMIN' ? 'grab' : undefined }}>
                  <td>{wh.name}</td>
                  <td className="mono">{p.sku}</td>
                  <td>
                    {p.name}
                    {p.category ? <span className="muted" style={{ fontSize: '0.75rem' }}> · {p.category}</span> : null}
                    {p.requiresCold ? <span style={{ fontSize: '0.75rem', color: 'var(--accent)', background: 'var(--accent-soft)', padding: '1px 6px', borderRadius: '4px', marginLeft: '6px' }}>soğuk</span> : null}
                  </td>
                  <td className="num">{p.quantity.toLocaleString('tr-TR')}</td>
                  <td className="num muted">{p.minQuantity.toLocaleString('tr-TR')}</td>
                  <td>{p.quantity <= p.minQuantity ? <span className="badge badge-crit">Kritik</span> : <span className="badge badge-ok">Yeterli</span>}</td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => showQr(p, wh)} title="Koli etiketi (QR)"><QrCode size={14} /> Etiket</button>
                    {role === 'ADMIN' && (
                      <button type="button" className="btn btn-ghost btn-sm btn-danger" onClick={() => deleteProduct(p)} title="Ürünü sil" aria-label={`${p.name} ürününü sil`}><Trash2 size={14} /></button>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan="7" className="empty-state">Filtreye uyan ürün yok.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Alerts() {
  const [incidents, setIncidents] = useState([]);
  useEffect(() => {
    let controller;
    const load = () => {
      controller?.abort();
      controller = new AbortController();
      fetch(API_URL + '/api/incidents?active=1', {
        headers: { Authorization: 'Bearer ' + localStorage.getItem('token') }, signal: controller.signal
      }).then(response => response.ok ? response.json() : null).then(rows => {
        if (Array.isArray(rows)) setIncidents(rows);
      }).catch(() => {});
    };
    const started = load;
    const clock = ({ simTime, shifted }) => shifted ? load() : setIncidents(rows => rows.length ? rows.map(row => ({
      ...row, remainingH: Math.max(0, row.durationH - (Date.parse(simTime) - Date.parse(row.simAt)) / 3600000)
    })) : rows);
    load();
    socket.on('connect', load);
    socket.on('vehicle_incident', started);
    socket.on('vehicle_incident_resolved', load);
    socket.on('sim_clock', clock);
    return () => {
      controller?.abort();
      socket.off('connect', load);
      socket.off('vehicle_incident', started);
      socket.off('vehicle_incident_resolved', load);
      socket.off('sim_clock', clock);
    };
  }, []);
  const [alerts, setAlerts] = useState(null);
  const [coldAlarms, setColdAlarms] = useState([]);
  const [driverWarnings, setDriverWarnings] = useState([]);
  const [maintenanceWarnings, setMaintenanceWarnings] = useState([]);
  const [fuelWarnings, setFuelWarnings] = useState([]);
  const [replenishmentWarnings, setReplenishmentWarnings] = useState([]);

  const formatHours = (hours) => {
    const n = Number(hours);
    if (!Number.isFinite(n) || n <= 0) return '0 dk';
    const totalMin = Math.round(n * 60);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h === 0) return `${m} dk`;
    if (m === 0) return `${h} sa`;
    return `${h} sa ${m} dk`;
  };

  useEffect(() => {
    const authHeader = () => ({ 'Authorization': `Bearer ${localStorage.getItem('token')}` });
    const loadAlerts = () => {
      fetch(`${API_URL}/api/alerts`).then(res => res.json()).then(data => setAlerts(data)).catch(() => {});
    };
    const applyColdChain = (list) => {
      if (!Array.isArray(list)) return;
      setColdAlarms(list.filter(item => item && item.alarm));
    };
    const loadColdChain = () => {
      fetch(`${API_URL}/api/cold-chain`, { headers: authHeader() })
        .then(res => (res.ok ? res.json() : null))
        .then(applyColdChain)
        .catch(() => {});
    };
    const applyDriverHours = (list) => {
      if (!Array.isArray(list)) return;
      setDriverWarnings(list.filter(item => item && item.restType !== 'YAKIT' && (item.restType === 'GUNLUK' || Number(item.drivingHours) >= 8)));
    };
    const loadDriverHours = () => {
      fetch(`${API_URL}/api/drivers/hours`, { headers: authHeader() })
        .then(res => (res.ok ? res.json() : null))
        .then(applyDriverHours)
        .catch(() => {});
    };
    const applyMaintenance = (list) => {
      if (!Array.isArray(list)) return;
      setMaintenanceWarnings(list.filter(item => item && item.status !== 'Bakımda' && (item.due || item.overdue)));
      setFuelWarnings(
        list.filter(item =>
          item &&
          (item.type === 'TRUCK' || item.type === 'VAN' || !item.type) &&
          !item.refueling &&
          item.fuelPct !== null &&
          item.fuelPct !== undefined &&
          Number.isFinite(Number(item.fuelPct)) &&
          Number(item.fuelPct) < 20
        )
      );
    };
    const loadMaintenance = () => {
      fetch(`${API_URL}/api/maintenance`, { headers: authHeader() })
        .then(res => (res.ok ? res.json() : null))
        .then(applyMaintenance)
        .catch(() => {});
    };
    const onMaintenanceChanged = (payload) => {
      if (Array.isArray(payload)) applyMaintenance(payload);
      else loadMaintenance();
    };
    const loadReplenishment = () => {
      fetch(`${API_URL}/api/replenishment/forecast`, { headers: authHeader() })
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          if (!Array.isArray(data)) return;
          setReplenishmentWarnings(data.filter(item => item && item.status === 'TUKENIYOR'));
        })
        .catch(() => {});
    };
    const onDataChanged = () => {
      loadAlerts();
      loadMaintenance();
      loadReplenishment();
    };
    let timer;
    const scheduleDataChanged = () => {
      clearTimeout(timer);
      timer = setTimeout(onDataChanged, 600);
    };
    loadAlerts();
    loadColdChain();
    loadDriverHours();
    loadMaintenance();
    loadReplenishment();
    socket.on('data_changed', scheduleDataChanged);
    socket.on('cold_chain', applyColdChain);
    socket.on('driver_hours', applyDriverHours);
    socket.on('maintenance_changed', onMaintenanceChanged);
    socket.on('truck_refuel', loadMaintenance);
    socket.on('auto_purchase', loadReplenishment);
    return () => {
      clearTimeout(timer);
      socket.off('data_changed', scheduleDataChanged);
      socket.off('cold_chain', applyColdChain);
      socket.off('driver_hours', applyDriverHours);
      socket.off('maintenance_changed', onMaintenanceChanged);
      socket.off('truck_refuel', loadMaintenance);
      socket.off('auto_purchase', loadReplenishment);
    };
  }, []);

  const formatTemp = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—';
  };
  const formatBound = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString('tr-TR', { maximumFractionDigits: 1 }) : '—';
  };

  return (
    <div>
      <PageHeader title="Uyarılar" description="Stoğu kritik sınırın altına düşen ürünler. Transfer veya satın alma ile tamamlanınca listeden kalkar." />
      {incidents.length > 0 && (
        <section className="panel" style={{ marginBottom: '16px' }}>
          <div className="panel-header">Aktif araç olayları ({incidents.length})</div>
          {incidents.map(row => (
            <div key={row.id} style={{ display: 'flex', gap: '12px', alignItems: 'center', padding: '12px', flexWrap: 'wrap' }}>
              <span className={row.type === 'ARIZA' ? 'badge badge-crit' : 'badge badge-warn'}>{row.type}</span>
              <span style={{ flex: 1 }}>{row.details}</span>
              <strong>Kalan: {formatHours(row.remainingH)}</strong>
            </div>
          ))}
        </section>
      )}
      {coldAlarms.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
          {coldAlarms.map(c => (
            <div
              key={c.vehicleId ?? c.plate}
              role="alert"
              className="panel"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
                padding: '12px 16px',
                borderColor: 'var(--crit)',
                borderLeft: '3px solid var(--crit)',
                background: 'var(--crit-soft)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '0.875rem' }}>
                <Plate value={c.plate} />
                <span>
                  dorse sıcaklığı <strong style={{ color: 'var(--crit)' }}>{formatTemp(c.tempC)} °C</strong> · sınır {formatBound(c.minC ?? 2)}–{formatBound(c.maxC ?? 8)} °C
                </span>
              </div>
              <Link to="/cargo" className="btn btn-sm">Araç yüklerinde aç</Link>
            </div>
          ))}
        </div>
      )}
      {driverWarnings.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
          {driverWarnings.map(d => {
            const isDailyRest = d.restType === 'GUNLUK';
            const remainingDaily = Number.isFinite(Number(d.remainingDailyH))
              ? Math.max(0, Number(d.remainingDailyH))
              : Math.max(0, 9 - (Number(d.drivingHours) || 0));
            return (
              <div
                key={d.vehicleId ?? d.plate}
                role="alert"
                className="panel"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                  padding: '12px 16px',
                  borderColor: 'var(--warn)',
                  borderLeft: '3px solid var(--warn)',
                  background: 'var(--warn-soft)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '0.875rem' }}>
                  <Plate value={d.plate} />
                  <span>
                    {isDailyRest
                      ? `${d.driverName} (${d.plate}) günlük dinlenmede; ${formatHours(d.restRemainingH)} kaldı.`
                      : `${d.driverName} (${d.plate}) bugün ${formatHours(d.drivingHours)} sürdü; ${formatHours(remainingDaily)} kaldı.`}
                  </span>
                </div>
                <Link to="/" className="btn btn-sm">Genel bakışta aç</Link>
              </div>
            );
          })}
        </div>
      )}
      {maintenanceWarnings.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
          {maintenanceWarnings.map(m => {
            const kmSince = Number(m.kmSinceService);
            const interval = Number(m.serviceIntervalKm);
            const diff = Number.isFinite(kmSince) && Number.isFinite(interval) ? Math.round(interval - kmSince) : null;
            const isOverdue = Boolean(m.overdue) || (diff !== null && diff <= 0);
            const kmVal = diff !== null ? Math.abs(diff).toLocaleString('tr-TR') : '0';
            return (
              <div
                key={`maint-${m.vehicleId ?? m.plate}`}
                role="alert"
                className="panel"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                  padding: '12px 16px',
                  borderColor: 'var(--warn)',
                  borderLeft: '3px solid var(--warn)',
                  background: 'var(--warn-soft)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '0.875rem' }}>
                  <Plate value={m.plate} />
                  <span>
                    {isOverdue ? `bakımı ${kmVal} km geçti` : `bakıma ${kmVal} km kaldı`}
                  </span>
                </div>
                <Link to="/" className="btn btn-sm">Genel bakışta aç</Link>
              </div>
            );
          })}
        </div>
      )}
      {fuelWarnings.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
          {fuelWarnings.map(f => (
            <div
              key={`fuel-${f.vehicleId ?? f.plate}`}
              role="alert"
              className="panel"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
                padding: '12px 16px',
                borderColor: 'var(--warn)',
                borderLeft: '3px solid var(--warn)',
                background: 'var(--warn-soft)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '0.875rem' }}>
                <Plate value={f.plate} />
                <span>
                  yakıtı azaldı (%{Math.max(0, Math.round(Number(f.fuelPct)))})
                </span>
              </div>
              <Link to="/" className="btn btn-sm">Genel bakışta aç</Link>
            </div>
          ))}
        </div>
      )}
      {replenishmentWarnings.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
          {replenishmentWarnings.map(r => (
            <div
              key={`rep-${r.productId ?? r.sku}-${r.warehouseName || ''}`}
              role="alert"
              className="panel"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
                padding: '12px 16px',
                borderColor: 'var(--warn)',
                borderLeft: '3px solid var(--warn)',
                background: 'var(--warn-soft)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '0.875rem' }}>
                <span>
                  {r.name}{r.warehouseName ? ` (${r.warehouseName})` : ''} {formatBound(r.daysOfCover)} günde biter; tedarik {formatBound(r.leadTimeDays)} gün
                </span>
              </div>
              <Link to="/erp" className="btn btn-sm">Tedarikte aç</Link>
            </div>
          ))}
        </div>
      )}
      {alerts === null ? (
        <div className="panel"><Skeleton rows={5} /></div>
      ) : alerts.length === 0 ? (
        <div className="panel"><EmptyState icon={Package} title="Stoklar yeterli">Bir ürün kritik sınırın altına inince burada listelenir.</EmptyState></div>
      ) : (
        <div className="panel" style={{ padding: 0 }}>
          <table className="data-table">
            <thead><tr><th>Depo</th><th>Ürün</th><th>SKU</th><th className="num">Mevcut</th><th className="num">Kritik sınır</th><th style={{ width: '28%' }}>Doluluk</th></tr></thead>
            <tbody>
              {alerts.map(a => {
                const pct = Math.min(100, Math.round((a.quantity / Math.max(1, a.minQuantity)) * 100));
                return (
                  <tr key={a.id}>
                    <td>{a.warehouse.name}</td>
                    <td>{a.name}</td>
                    <td className="mono">{a.sku}</td>
                    <td className="num" style={{ color: 'var(--crit)', fontWeight: 600 }}>{a.quantity.toLocaleString('tr-TR')}</td>
                    <td className="num muted">{a.minQuantity.toLocaleString('tr-TR')}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{ flex: 1, height: '6px', background: 'var(--surface-3)', borderRadius: '3px', overflow: 'hidden' }}>
                          <div style={{ width: `${pct}%`, height: '100%', background: pct < 50 ? 'var(--crit)' : 'var(--warn)' }} />
                        </div>
                        <span className="muted" style={{ width: '36px', textAlign: 'right' }}>%{pct}</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function WarehouseDetail() {
  const { id } = useParams();
  const [warehouse, setWarehouse] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${API_URL}/api/warehouses/${id}`)
      .then(res => res.json())
      .then(data => {
        setWarehouse(data);
        setLoading(false);
      })
      .catch(() => {
        toast.error('Depo bilgileri yüklenemedi.');
        setLoading(false);
      });
  }, [id]);

  if (loading) return <div className="empty-state">Yükleniyor...</div>;
  if (!warehouse || warehouse.error) return <div className="panel empty-state">Depo bulunamadı.</div>;

  const totalProducts = warehouse.products.reduce((acc, p) => acc + p.quantity, 0);
  const activeDeliveries = warehouse.deliveries.filter(d => d.status !== 'Tamamlandı');

  return (
    <div>
      <PageHeader
        title={warehouse.name}
        description={`Konum ${warehouse.latitude.toFixed(4)}, ${warehouse.longitude.toFixed(4)}`}
        actions={<Link to="/map" className="btn">Haritada göster</Link>}
      />

      <div className="kpi-strip" style={{ marginBottom: '16px' }}>
        <div className="kpi"><div className="kpi-label">Ürün çeşidi</div><div className="kpi-value">{warehouse.products.length}</div></div>
        <div className="kpi"><div className="kpi-label">Toplam stok</div><div className="kpi-value">{totalProducts.toLocaleString('tr-TR')}</div><div className="kpi-note">kapasite {warehouse.capacity?.toLocaleString('tr-TR') ?? '—'}</div></div>
        <div className="kpi"><div className="kpi-label">Gelen araç</div><div className="kpi-value">{activeDeliveries.length}</div></div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: '16px' }}>
        <div className="panel" style={{ padding: 0 }}>
          <div className="panel-header" style={{ padding: '14px 16px 0' }}><h2>Ürünler</h2></div>
          <table className="data-table">
            <thead><tr><th>SKU</th><th>Ürün</th><th className="num">Miktar</th><th>Durum</th></tr></thead>
            <tbody>
              {warehouse.products.map(p => (
                <tr key={p.id}>
                  <td className="mono">{p.sku}</td>
                  <td>{p.name}</td>
                  <td className="num">{p.quantity.toLocaleString('tr-TR')}</td>
                  <td>{p.quantity <= p.minQuantity ? <span className="badge badge-crit">Kritik</span> : <span className="badge badge-ok">Yeterli</span>}</td>
                </tr>
              ))}
              {warehouse.products.length === 0 && <tr><td colSpan="4" className="empty-state">Bu depoda ürün yok.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="panel">
          <div className="panel-header"><h2>Depoya gelen araçlar</h2></div>
          {activeDeliveries.length === 0 ? <p className="muted">Bu depoya yolda olan araç yok.</p> : (
            <ul style={{ listStyle: 'none' }}>
              {activeDeliveries.map(d => (
                <li key={d.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <div>
                    <Plate value={d.vehicle.plate} />
                    <div className="muted" style={{ fontSize: '0.8125rem', marginTop: '4px' }}>{d.vehicle.driverName}</div>
                  </div>
                  <span className={`badge ${d.status === 'Yolda' ? 'badge-info' : ''}`}>{d.status}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
