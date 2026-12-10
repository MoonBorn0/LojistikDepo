import React, { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Link, useParams } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, Polyline, Circle, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { io } from 'socket.io-client';
import { Package, Truck, Bell, Map as MapIcon, LogOut, Moon, Sun, Building2, Layers, Cpu, Navigation2, Gauge, PanelLeftClose, PanelLeftOpen, Smartphone } from 'lucide-react';
import WlpPlanner from './components/WlpPlanner';
import WarehousePicker from './components/WarehousePicker';
import CvrpRouter from './components/CvrpRouter';
import DigitalTwinConsole from './components/DigitalTwinConsole';
import CockpitHome from './components/CockpitHome';
import DriverMobileView from './components/DriverMobileView';
import EnterpriseERPView from './components/EnterpriseERPView';
import LoginView from './components/LoginView';
import toast, { Toaster } from 'react-hot-toast';
import { API_URL } from './config';

const socket = io(API_URL);

function App() {
  const [role, setRole] = useState(localStorage.getItem('role') || null);
  const [token, setToken] = useState(localStorage.getItem('token') || null);
  const [activeRoutes, setActiveRoutes] = useState({});
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'dark');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const toggleSidebar = () => {
    setIsSidebarOpen(prev => !prev);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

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

    const handleNewSale = (data) => {
      toast.success(`💰 ${data.message} (+₺${data.profit.toLocaleString('tr-TR')})`, { 
        duration: 6000, 
        style: { background: '#10b981', color: '#fff', fontSize: '15px', fontWeight: 'bold', border: '1px solid #059669' } 
      });
    };

    const handleRouteStarted = (data) => {
      if (data.vehicleId && data.route) {
        setActiveRoutes(prev => ({ ...prev, [data.vehicleId]: { positions: data.route, isFlight: data.isFlight, isDrone: data.isDrone } }));
      }
      toast.success(data.isDrone ? "🚁 Drone şehir içi teslimat için havalandı!" : data.isFlight ? "Uçuş planı oluşturuldu: Kargo uçağı havalanıyor!" : "Gerçek otoyol rotası hesaplandı ve haritaya çizildi!", { duration: 5000 });
    };

    const handleDroneDropped = (data) => {
      toast.success(`🚁 ${data.vehiclePlate} paketi ${data.customerName} noktasına bıraktı (${data.orderNumber || 'sipariş'}).`, { duration: 6000 });
    };

    const handleRouteRerouted = (data) => {
      setActiveRoutes(prev => ({ ...prev, [data.vehicleId]: { positions: data.route, oldPositions: data.oldRoute, isFlight: false } }));
      toast('🚧 Kapalı yol nedeniyle bir araç yeniden rotalandı. Eski rota gri kesik çizgiyle gösteriliyor.', { duration: 6000 });
    };

    const handleVehicleBreakdown = (data) => {
      setActiveRoutes(prev => {
        const next = { ...prev };
        delete next[data.vehicleId];
        return next;
      });
      toast.error(`⚠️ ${data.plate} arızalandı. ${data.rescuePlate} yükü devralmak için yola çıktı.`, { duration: 7000 });
    };

    const handleHubHandoff = (data) => {
      toast.success(`🔁 ${data.orderNumber || 'Sipariş'} ${data.hubName} aktarma merkezinde ${data.dronePlate} drone'una aktarıldı.`, { duration: 6000 });
    };

    const handleProximityAlert = (data) => {
      toast.custom(() => (
        <div style={{ padding: '16px', background: 'var(--bg-card)', color: 'var(--text-main)', border: '1px solid var(--primary)', borderRadius: '12px', boxShadow: 'var(--card-shadow)', display: 'flex', gap: '12px', alignItems: 'center' }}>
          <span style={{ fontSize: '24px' }}>📍</span>
          <div>
            <h4 style={{ color: 'var(--primary)', margin: '0 0 4px 0' }}>Akıllı Erken Uyarı (Geofence)</h4>
            <p style={{ margin: 0, fontSize: '14px' }}>{data.vehiclePlate} plakalı araç {data.targetWarehouse} hedefine yaklaştı. Depo personeline bildirim iletildi!</p>
          </div>
        </div>
      ), { duration: 8000 });
    };

    const handleLowStockAlert = (data) => {
      toast.error(data.message, { style: { border: '1px solid #ef4444', padding: '16px', color: '#7f1d1d' }, iconTheme: { primary: '#ef4444', secondary: '#FFFAEE' }, duration: 6000 });
    };

    const handleTransferCompleted = (data) => {
      if (data.message && data.message.includes("YZ Otonom")) {
        toast.success(data.message, { style: { background: '#8b5cf6', color: '#fff' }, icon: '🤖' });
      } else if (data.message) {
        toast.success(data.message);
      }
      
      if (data.vehicleId) {
        setActiveRoutes(prev => {
          const newRoutes = { ...prev };
          delete newRoutes[data.vehicleId];
          return newRoutes;
        });
      }
    };

    socket.on('new_sale', handleNewSale);
    socket.on('route_started', handleRouteStarted);
    socket.on('proximity_alert', handleProximityAlert);
    socket.on('low_stock_alert', handleLowStockAlert);
    socket.on('transfer_completed', handleTransferCompleted);
    socket.on('drone_dropped', handleDroneDropped);
    socket.on('hub_handoff', handleHubHandoff);
    socket.on('route_rerouted', handleRouteRerouted);
    socket.on('vehicle_breakdown', handleVehicleBreakdown);

    return () => {
      socket.off('drone_dropped', handleDroneDropped);
      socket.off('hub_handoff', handleHubHandoff);
      socket.off('route_rerouted', handleRouteRerouted);
      socket.off('vehicle_breakdown', handleVehicleBreakdown);
      socket.off('new_sale', handleNewSale);
      socket.off('route_started', handleRouteStarted);
      socket.off('proximity_alert', handleProximityAlert);
      socket.off('low_stock_alert', handleLowStockAlert);
      socket.off('transfer_completed', handleTransferCompleted);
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
        toast.error(data.error || 'Giriş başarısız!');
        return;
      }
      localStorage.setItem('role', data.role);
      localStorage.setItem('token', data.token);
      setRole(data.role);
      setToken(data.token);
      toast.success(`Sisteme ${data.role} olarak giriş yapıldı!`);
    } catch {
      toast.error('Sunucuya bağlanılamadı!');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('role');
    localStorage.removeItem('token');
    setRole(null);
    setToken(null);
    toast('Çıkış yapıldı.', { icon: '👋' });
  };

  if (!token) {
    return <LoginView loginForm={loginForm} setLoginForm={setLoginForm} handleLogin={handleLogin} />;
  }

  return (
    <Router>
      <div className="app-container">
        <Toaster position="top-right" />

        {/* Kenar Çubuğu Gizliyken Açma Düğmesi */}
        {!isSidebarOpen && (
          <button 
            onClick={toggleSidebar}
            className="sidebar-floating-toggle"
            title="Menüyü Göster (Kenar Çubuğu)"
          >
            <PanelLeftOpen size={18} />
            <span>Menüyü Aç</span>
          </button>
        )}

        <nav className={`sidebar ${!isSidebarOpen ? 'collapsed' : ''}`}>
          <div className="sidebar-header">
            <div className="logo" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', margin: '0 auto' }}>
              <Truck size={32} color="var(--primary)" style={{ marginBottom: '8px' }} />
              <h2>Lojistik Yönetim</h2>
            </div>
            <button 
              onClick={toggleSidebar}
              className="sidebar-close-btn"
              title="Menüyü Gizle"
            >
              <PanelLeftClose size={18} />
            </button>
          </div>
          <div style={{ textAlign: 'center', marginBottom: '24px', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
            Giriş yapan: <b style={{ color: role === 'ADMIN' ? 'var(--primary)' : 'var(--success)' }}>{role}</b>
          </div>
          <ul className="nav-links" style={{ listStyle: 'none' }}>
            <li><Link to="/" className="nav-link"><Gauge size={20} /> Kokpit & Genel Bakış</Link></li>
            <li><Link to="/erp" className="nav-link" style={{ color: '#10b981', fontWeight: 'bold' }}><Layers size={20} /> Kurumsal ERP & Tedarik</Link></li>
            <li><Link to="/map" className="nav-link"><MapIcon size={20} /> Canlı Harita</Link></li>
            <li><Link to="/inventory" className="nav-link"><Package size={20} /> Stok & Depo</Link></li>
            <li><Link to="/alerts" className="nav-link"><Bell size={20} /> Uyarılar</Link></li>

            <li style={{ marginTop: "16px", borderTop: "1px solid var(--border-color)", paddingTop: "16px" }}>
              <div style={{ padding: "0 12px", fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: "bold", textTransform: "uppercase" }}>YZ & Optimizasyon</div>
            </li>
            <li><Link to="/wlp" className="nav-link"><Building2 size={20} /> WLP Depo Seçimi</Link></li>
            <li><Link to="/warehouse-picking" className="nav-link"><Layers size={20} /> Depo İçi TSP</Link></li>
            <li><Link to="/cvrp" className="nav-link"><Navigation2 size={20} /> Filo Rotalama (CVRP)</Link></li>
            <li><Link to="/digital-twin" className="nav-link"><Cpu size={20} /> Dijital İkiz (What-If)</Link></li>
            <li><Link to="/driver" className="nav-link" style={{ color: '#38bdf8' }}><Smartphone size={20} /> Sürücü Modu (PoD)</Link></li>

            <li style={{ marginTop: "30px" }}>
              <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className="nav-link" style={{ width: "100%", background: "transparent", border: "none", color: "var(--text-main)", cursor: "pointer" }}>
                {theme === "dark" ? <><Sun size={20} /> Açık Tema</> : <><Moon size={20} /> Gece Modu</>}
              </button>
            </li>
            <li style={{ marginTop: "10px" }}>
              <button onClick={handleLogout} className="nav-link" style={{ width: "100%", background: "transparent", border: "none", color: "var(--danger)", cursor: "pointer" }}>
                <LogOut size={20} /> Çıkış Yap
              </button>
            </li>
          </ul>
        </nav>
        
        <main className="main-content">
          <div className="page-container">
            <Routes>
              <Route path="/" element={<CockpitHome role={role} />} />
              <Route path="/erp" element={<EnterpriseERPView role={role} />} />
              <Route path="/map" element={<LiveMap activeRoutes={activeRoutes} />} />
              <Route path="/inventory" element={<Inventory role={role} />} />
              <Route path="/alerts" element={<Alerts />} />
              <Route path="/warehouse/:id" element={<WarehouseDetail />} />
              <Route path="/wlp" element={<WlpPlanner />} />
              <Route path="/warehouse-picking" element={<WarehousePicker />} />
              <Route path="/cvrp" element={<CvrpRouter />} />
              <Route path="/digital-twin" element={<DigitalTwinConsole />} />
              <Route path="/driver" element={<DriverMobileView />} />
            </Routes>
          </div>
        </main>
      </div>
    </Router>
  );
}

const createWarehouseIcon = (name) => new L.divIcon({
  html: `
    <div style="display: flex; flex-direction: column; align-items: center; cursor: pointer; user-select: none;">
      <div style="
        width: 40px;
        height: 40px;
        background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
        border: 2px solid #f97316;
        border-radius: 10px;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 4px 14px rgba(249, 115, 22, 0.45), 0 2px 6px rgba(0,0,0,0.5);
        position: relative;
      ">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#f97316" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <!-- Depo Hangar Yapısı -->
          <path d="M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35Z" fill="#f97316" fill-opacity="0.18"/>
          <!-- Depo Rampa Kapısı (Rolling Shutter) -->
          <path d="M7 13.5h10v8.5H7z" fill="#f97316" fill-opacity="0.85"/>
          <line x1="7" y1="16" x2="17" y2="16" stroke="#ffffff" stroke-width="1"/>
          <line x1="7" y1="18.5" x2="17" y2="18.5" stroke="#ffffff" stroke-width="1"/>
          <!-- Çatı Çizgisi -->
          <path d="M2 8.5L12 4.5l10 4"/>
        </svg>
      </div>
      <div style="
        width: 0;
        height: 0;
        border-left: 6px solid transparent;
        border-right: 6px solid transparent;
        border-top: 7px solid #f97316;
        margin-top: -1px;
      "></div>
      <div style="
        background: rgba(15, 23, 42, 0.95);
        color: #f1f5f9;
        border: 1px solid rgba(249, 115, 22, 0.6);
        border-radius: 5px;
        padding: 1px 6px;
        font-size: 10px;
        font-weight: 700;
        white-space: nowrap;
        box-shadow: 0 2px 6px rgba(0,0,0,0.6);
        margin-top: 2px;
        letter-spacing: 0.2px;
      ">
        ${name || 'Depo'}
      </div>
    </div>
  `,
  className: 'custom-warehouse-marker',
  iconSize: [40, 62],
  iconAnchor: [20, 46],
  popupAnchor: [0, -46]
});

const warehouseIcon = createWarehouseIcon('Depo');

const truckIcon = new L.divIcon({ 
  html: '<div style="font-size: 28px; line-height: 28px; text-shadow: 0 2px 4px rgba(0,0,0,0.4); user-select: none;">🚚</div>', 
  className: 'custom-icon', 
  iconSize: [32, 32], 
  iconAnchor: [16, 28] 
});

const planeIcon = new L.divIcon({ 
  html: '<div style="font-size: 28px; line-height: 28px; text-shadow: 0 2px 4px rgba(0,0,0,0.4); user-select: none;">✈️</div>', 
  className: 'custom-icon', 
  iconSize: [32, 32], 
  iconAnchor: [16, 28] 
});

const droneIcon = new L.divIcon({
  html: '<div style="font-size: 24px; line-height: 24px; text-shadow: 0 2px 4px rgba(0,0,0,0.4); user-select: none;">🚁</div>',
  className: 'custom-icon',
  iconSize: [28, 28],
  iconAnchor: [14, 24]
});

const repairIcon = new L.divIcon({
  html: '<div style="font-size: 26px; line-height: 26px; text-shadow: 0 2px 4px rgba(0,0,0,0.4); user-select: none;">🛠️</div>',
  className: 'custom-icon',
  iconSize: [30, 30],
  iconAnchor: [15, 26]
});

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

function LiveMap({ activeRoutes }) {
  const [vehicles, setVehicles] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [fetchedRoutes, setFetchedRoutes] = useState({});
  const [simSpeed, setSimSpeed] = useState(1);
  const [closures, setClosures] = useState([]);
  const [closeMode, setCloseMode] = useState(false);
  const centerPosition = [39.9334, 32.8597];

  useEffect(() => {
    fetch(`${API_URL}/api/simulation`).then(res => res.json()).then(data => setSimSpeed(data.speed)).catch(() => {});
    fetch(`${API_URL}/api/road-closures`).then(res => res.json()).then(data => setClosures(data)).catch(() => {});
    const handleSpeed = (data) => setSimSpeed(data.speed);
    socket.on('simulation_speed', handleSpeed);
    socket.on('road_closures', setClosures);
    return () => {
      socket.off('simulation_speed', handleSpeed);
      socket.off('road_closures', setClosures);
    };
  }, []);

  // Yönetici işlemleri: yol kapatma/açma, arıza bildirme, onarım
  const runAdminAction = async (request, loadingText) => {
    const loadingToast = toast.loading(loadingText);
    try {
      const res = await request();
      const data = await res.json();
      if (!res.ok) toast.error(data.detail || data.error || 'İşlem başarısız oldu.', { id: loadingToast });
      else toast.success(data.message, { id: loadingToast, duration: 6000 });
    } catch {
      toast.error('Sunucuya bağlanılamadı!', { id: loadingToast });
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
  const reportBreakdown = (vehicleId) => runAdminAction(() => adminPost(`/api/vehicles/${vehicleId}/breakdown`), 'Arıza bildiriliyor, kurtarma aracı aranıyor...');
  const repairVehicle = (vehicleId) => runAdminAction(() => adminPost(`/api/vehicles/${vehicleId}/repair`), 'Onarım kaydediliyor...');

  useEffect(() => {
    fetch(`${API_URL}/api/vehicles`).then(res => res.json()).then(data => setVehicles(data));
    fetch(`${API_URL}/api/warehouses`).then(res => res.json()).then(data => setWarehouses(data));
    fetch(`${API_URL}/api/active-routes`)
      .then(res => res.json())
      .then(data => {
        if (data && typeof data === 'object') setFetchedRoutes(data);
      })
      .catch(() => {});

    const handleLocationUpdate = (data) => {
      setVehicles(prev => prev.map(v => v.id === data.id ? { ...v, latitude: data.latitude, longitude: data.longitude, status: data.status, weather: data.weather } : v));
    };

    socket.on('location_updated', handleLocationUpdate);
    return () => { socket.off('location_updated', handleLocationUpdate); };
  }, []);

  const displayedRoutes = { ...fetchedRoutes, ...(activeRoutes || {}) };

  const changeSpeed = async (speed) => {
    const res = await fetch(`${API_URL}/api/simulation/speed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('token')}` },
      body: JSON.stringify({ speed })
    }).catch(() => null);
    if (!res || !res.ok) toast.error('Simülasyon hızı değiştirilemedi (yönetici yetkisi gerekir).');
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
      toast.error('Sunucuya bağlanılamadı!', { id: loadingToast });
    }
  };

  const speedButtonStyle = (active) => ({
    padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold',
    border: '1px solid var(--primary)', background: active ? 'var(--primary)' : 'transparent', color: active ? '#fff' : 'var(--primary)'
  });

  return (
    <div style={{ height: 'calc(100vh - 150px)', width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '15px' }}>
        <h2 style={{ margin: 0 }}>Canlı Araç Takibi</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Simülasyon:</span>
          <button type="button" onClick={() => changeSpeed(0)} style={speedButtonStyle(simSpeed === 0)}>⏸ Duraklat</button>
          {[1, 5, 20].map(s => (
            <button key={s} type="button" onClick={() => changeSpeed(s)} style={speedButtonStyle(simSpeed === s)}>{s === 1 ? '▶' : '⏩'} {s}x</button>
          ))}
          <button type="button" onClick={startDemo} style={{ ...speedButtonStyle(false), borderColor: '#a855f7', color: '#a855f7' }}>🎬 Demo Senaryosu</button>
          <button type="button" onClick={() => setCloseMode(m => !m)} style={{ ...speedButtonStyle(closeMode), borderColor: '#ef4444', color: closeMode ? '#fff' : '#ef4444', background: closeMode ? '#ef4444' : 'transparent' }}>
            🚧 {closeMode ? 'Haritada bir noktaya tıklayın' : 'Yol Kapat'}
          </button>
        </div>
      </div>
      <div className="card card-map" style={{ height: '100%', padding: 0, overflow: 'hidden' }}>
        <MapContainer center={centerPosition} zoom={6} scrollWheelZoom={false}>
          <TileLayer attribution='&copy; Google Maps' url="https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}" />
          <MapClickHandler active={closeMode} onClick={createClosure} />
          {closures.map(c => (
            <Circle key={`closure-${c.id}`} center={[c.latitude, c.longitude]} radius={c.radiusKm * 1000} pathOptions={{ color: '#ef4444', fillColor: '#ef4444', fillOpacity: 0.25, weight: 2 }}>
              <Popup>
                <b>🚧 Yol Kapanması #{c.id}</b><br />
                Yarıçap: {c.radiusKm} km<br />
                <button type="button" onClick={() => removeClosure(c.id)} style={{ marginTop: '6px', padding: '4px 10px', cursor: 'pointer' }}>✅ Yolu Aç</button>
              </Popup>
            </Circle>
          ))}
          {Object.entries(displayedRoutes).map(([vId, route]) => route.oldPositions && route.oldPositions.length > 1 && (
            <Polyline key={`old-${vId}`} positions={route.oldPositions} color="#94a3b8" weight={3} dashArray="6, 8" opacity={0.7} />
          ))}
          {(() => {
            const seenPaths = new Set();
            return Object.entries(displayedRoutes).map(([vId, route]) => {
              if (!route.positions || route.positions.length === 0) return null;
              const start = route.positions[0];
              const end = route.positions[route.positions.length - 1];
              const pathKey = `${route.isFlight ? 'F' : 'D'}_${start[0]},${start[1]}_${end[0]},${end[1]}`;
              
              if (seenPaths.has(pathKey)) return null;
              seenPaths.add(pathKey);
              
              const colors = ['#f97316', '#3b82f6', '#10b981', '#eab308', '#ec4899', '#8b5cf6', '#14b8a6'];
              const color = route.isDrone ? "#a855f7" : route.isFlight ? "#ef4444" : colors[parseInt(vId) % colors.length];
              return (
                <Polyline
                  key={vId}
                  positions={route.positions}
                  color={color}
                  weight={route.isDrone ? 2 : route.isFlight ? 3 : 5}
                  dashArray={route.isDrone ? "4, 6" : route.isFlight ? "12, 12" : undefined}
                  opacity={0.9} 
                />
              );
            });
          })()}
          {vehicles.filter(v => v.status === 'Transferde' || v.status === 'Yolda' || v.status === 'Bakımda').map(v => (
            <Marker key={v.id} position={[v.latitude, v.longitude]} icon={v.status === 'Bakımda' ? repairIcon : v.type === 'PLANE' ? planeIcon : v.type === 'DRONE' ? droneIcon : truckIcon}>
              <Popup>
                <b>Araç: {v.plate}</b> <br /> Durum: {v.status} <br /> Şoför/Pilot: {v.driverName} {v.weather && <><br /><b>Anlık Hava:</b> {v.weather}</>}
                {v.status === 'Transferde' && v.type !== 'PLANE' && v.type !== 'DRONE' && (
                  <><br /><button type="button" onClick={() => reportBreakdown(v.id)} style={{ marginTop: '6px', padding: '4px 10px', cursor: 'pointer', color: '#b91c1c' }}>⚠️ Arıza Bildir</button></>
                )}
                {v.status === 'Bakımda' && (
                  <><br /><button type="button" onClick={() => repairVehicle(v.id)} style={{ marginTop: '6px', padding: '4px 10px', cursor: 'pointer', color: '#047857' }}>🔧 Onarıldı</button></>
                )}
              </Popup>
            </Marker>
          ))}
          {warehouses.map(w => (
            <Marker key={w.id} position={[w.latitude, w.longitude]} icon={createWarehouseIcon(w.name)}>
              <Popup>
                <b>Depo: {w.name}</b><br/>
                <Link to={`/warehouse/${w.id}`} style={{ color: 'var(--primary)', textDecoration: 'underline', marginTop: '8px', display: 'inline-block' }}>
                  Depo Hakkında Detaylı Bilgi
                </Link>
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      </div>
    </div>
  );
}

function Inventory({ role }) {
  const [warehouses, setWarehouses] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const emptyStop = { warehouseId: '', productId: '', quantity: 1 };
  const [transfer, setTransfer] = useState({ fromWarehouseId: '', vehicleId: '', stops: [emptyStop] });
  const updateStop = (idx, field, value) => setTransfer(prev => ({ ...prev, stops: prev.stops.map((s, i) => i === idx ? { ...s, [field]: value } : s) }));
  const addStop = () => setTransfer(prev => ({ ...prev, stops: [...prev.stops, emptyStop] }));
  const removeStop = (idx) => setTransfer(prev => ({ ...prev, stops: prev.stops.filter((_, i) => i !== idx) }));
  const sourceProducts = warehouses.find(w => w.id == transfer.fromWarehouseId)?.products || [];
  const [newProduct, setNewProduct] = useState({ warehouseId: '', name: '', sku: '', quantity: 0, minQuantity: 0 });

  useEffect(() => {
    const loadData = () => {
      fetch(`${API_URL}/api/warehouses`).then(res => res.json()).then(data => setWarehouses(data));
      fetch(`${API_URL}/api/vehicles`).then(res => res.json()).then(data => setVehicles(data));
    };
    loadData();
    socket.on('data_changed', loadData);
    return () => socket.off('data_changed', loadData);
  }, []);

  const handleTransfer = async (e) => {
    e.preventDefault();
    if(!transfer.fromWarehouseId || !transfer.vehicleId || transfer.stops.some(s => !s.warehouseId || !s.productId || !(s.quantity > 0))) {
      toast.error('Lütfen tüm alanları doldurun!');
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
      const data = await response.json();
      
      if (!response.ok) {
        toast.error(data.error || 'Transfer başarısız oldu.', { id: loadingToast });
      } else {
        toast.success(data.message || 'Transfer başarıyla yola çıktı!', { id: loadingToast });
      }
    } catch {
      toast.error('Sunucuya bağlanılamadı!', { id: loadingToast });
    }
  };

  const handleAddProduct = async (e) => {
    e.preventDefault();
    if(!newProduct.warehouseId || !newProduct.name || !newProduct.sku) { 
      toast.error('Lütfen zorunlu alanları doldurun!'); 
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
        toast.error(data.error || 'Ürün eklenemedi.');
        return;
      }
      toast.success('Yeni ürün depoya başarıyla eklendi!');
      setNewProduct({ warehouseId: '', name: '', sku: '', quantity: 0, minQuantity: 0 });
    } catch {
      toast.error('Sunucu hatası!');
    }
  };

  return (
    <div>
      <Toaster />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <h2 style={{ margin: 0 }}>Stok ve Transfer Yönetimi</h2>
      </div>
      
      {role === 'ADMIN' ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '20px' }}>
          {/* Transfer Formu */}
          <div className="card" 
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const productId = e.dataTransfer.getData('productId');
              const fromWarehouseId = e.dataTransfer.getData('fromWarehouseId');
              if(productId && fromWarehouseId) {
                setTransfer({ ...transfer, fromWarehouseId, stops: transfer.stops.map((s, i) => i === 0 ? { ...s, productId } : s) });
                toast.success('📦 Ürün başarıyla panele sürüklendi! Şimdi miktar, araç ve hedef seçin.', { style: { border: '1px solid var(--primary)', padding: '16px', color: 'var(--primary)' } });
              }
            }}
            style={{ backgroundColor: 'rgba(59, 130, 246, 0.05)', borderColor: 'var(--primary)', borderStyle: 'dashed', borderWidth: '2px' }}>
            <h3 style={{ marginBottom: '15px', color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>🚀 Ürün Transferi Başlat (Sürükle-Bırak)</h3>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '15px' }}>Aşağıdaki tablodan bir ürünü buraya sürükleyip bırakabilirsiniz.</p>
            <form onSubmit={handleTransfer} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 1 }}><label>Kaynak Depo</label><br/><select style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={transfer.fromWarehouseId} onChange={e => setTransfer({...transfer, fromWarehouseId: e.target.value, stops: transfer.stops.map(s => ({ ...s, productId: '' }))})}><option value="">Seçiniz...</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
                <div style={{ flex: 1 }}><label>Araç</label><br/><select style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={transfer.vehicleId} onChange={e => setTransfer({...transfer, vehicleId: e.target.value})}><option value="">Seçiniz...</option>{vehicles.filter(v => v.status === 'Boşta' && v.type !== 'DRONE').map(v => <option key={v.id} value={v.id}>{v.plate} ({v.driverName} - {v.status})</option>)}</select></div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <label style={{ fontWeight: 'bold' }}>Duraklar (sırayla uğranır)</label>
                {transfer.stops.map((stop, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'flex-end', padding: '8px', border: '1px solid var(--border, #334155)', borderRadius: '6px' }}>
                    <div style={{ fontWeight: 'bold', color: 'var(--primary)', paddingBottom: '8px' }}>{idx + 1}.</div>
                    <div style={{ flex: 2 }}><label>Hedef Depo</label><br/><select style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={stop.warehouseId} onChange={e => updateStop(idx, 'warehouseId', e.target.value)}><option value="">Seçiniz...</option>{warehouses.filter(w => w.id != (idx === 0 ? transfer.fromWarehouseId : transfer.stops[idx - 1].warehouseId)).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
                    <div style={{ flex: 2 }}><label>Bırakılacak Ürün</label><br/><select style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={stop.productId} onChange={e => updateStop(idx, 'productId', e.target.value)}><option value="">Seçiniz...</option>{sourceProducts.map(p => <option key={p.id} value={p.id}>{p.name} (Stok: {p.quantity})</option>)}</select></div>
                    <div style={{ flex: 1 }}><label>Miktar</label><br/><input type="number" min="1" style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={stop.quantity} onChange={e => updateStop(idx, 'quantity', parseInt(e.target.value))} /></div>
                    {transfer.stops.length > 1 && (
                      <button type="button" onClick={() => removeStop(idx)} title="Durağı kaldır" style={{ padding: '8px 10px', background: 'transparent', color: '#ef4444', border: '1px solid #ef4444', borderRadius: '4px', cursor: 'pointer' }}>✕</button>
                    )}
                  </div>
                ))}
                <button type="button" onClick={addStop} disabled={transfer.stops.length >= 10} style={{ padding: '7px', background: 'transparent', color: 'var(--primary)', border: '1px dashed var(--primary)', borderRadius: '4px', cursor: 'pointer' }}>+ Durak Ekle</button>
              </div>
              <button type="submit" style={{ padding: '9px 20px', backgroundColor: 'var(--primary)', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>Kamyonu Yola Çıkar</button>
            </form>
          </div>
          {/* Yeni Ürün Ekleme Formu */}
          <div className="card" style={{ backgroundColor: 'rgba(34, 197, 94, 0.05)', borderColor: 'var(--success)' }}>
            <h3 style={{ marginBottom: '15px', color: 'var(--success)' }}>Depoya Ürün Ekle (Admin Yetkisi)</h3>
            <form onSubmit={handleAddProduct} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
              <div><label>Eklenecek Depo</label><br/><select style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={newProduct.warehouseId} onChange={e => setNewProduct({...newProduct, warehouseId: e.target.value})}><option value="">Seçiniz...</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 2 }}><label>Ürün Adı</label><br/><input type="text" style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={newProduct.name} onChange={e => setNewProduct({...newProduct, name: e.target.value})} /></div>
                <div style={{ flex: 1 }}><label>SKU</label><br/><input type="text" style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={newProduct.sku} onChange={e => setNewProduct({...newProduct, sku: e.target.value})} /></div>
              </div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 1 }}><label>Miktar</label><br/><input type="number" min="0" style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={newProduct.quantity} onChange={e => setNewProduct({...newProduct, quantity: parseInt(e.target.value)})} /></div>
                <div style={{ flex: 1 }}><label>Kritik Sınır</label><br/><input type="number" min="0" style={{ width: '100%', padding: '8px', borderRadius: '4px' }} value={newProduct.minQuantity} onChange={e => setNewProduct({...newProduct, minQuantity: parseInt(e.target.value)})} /></div>
              </div>
              <button type="submit" style={{ padding: '9px 20px', backgroundColor: 'var(--success)', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold', marginTop: '13px' }}>Ürünü Depoya Ekle</button>
            </form>
          </div>
        </div>
      ) : (
        <div className="card" style={{ marginBottom: '20px', backgroundColor: 'rgba(239, 68, 68, 0.05)', borderColor: 'var(--danger)', color: 'var(--danger)' }}>
          <h3 style={{ marginBottom: '10px' }}>Yetki Kısıtlaması (Role-Based Access)</h3>
          <p>Sisteme <b>Depo Personeli (STAFF)</b> rolü ile giriş yaptığınız için transfer başlatma ve yeni ürün ekleme panellerini göremiyorsunuz. Sadece stok izleme yetkiniz bulunmaktadır.</p>
        </div>
      )}

      <div className="card">
        <table className="data-table">
          <thead><tr><th>Depo</th><th>Ürün Kodu</th><th>Ürün Adı</th><th>Miktar</th><th>Durum</th><th>İşlemler</th></tr></thead>
          <tbody>
            {warehouses.map(wh => wh.products.map(p => (
              <tr key={p.id} draggable onDragStart={(e) => {
                e.dataTransfer.setData('productId', p.id);
                e.dataTransfer.setData('fromWarehouseId', wh.id);
              }} style={{ cursor: 'grab' }} title="Bu ürünü transfer paneline sürükleyebilirsiniz">
                <td>{wh.name}</td><td>{p.sku}</td><td>{p.name}</td><td>{p.quantity}</td>
                <td>{p.quantity <= p.minQuantity ? <span className="status-badge status-critical">Kritik Stok ({p.minQuantity} Altı)</span> : <span className="status-badge status-delivered">Yeterli</span>}</td>
                <td>
                  <button onClick={() => {
                     const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=SKU:${p.sku}-DEPO:${wh.id}`;
                     toast.custom((t) => (
                       <div style={{ padding: '20px', background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', textAlign: 'center', color: 'var(--text-main)' }}>
                         <h3 style={{ margin: '0 0 10px 0' }}>{p.name} Koli Etiketi</h3>
                         <img src={qrUrl} alt="QR Code" style={{ borderRadius: '8px', marginBottom: '15px' }} />
                         <div><button onClick={() => toast.dismiss(t.id)} style={{ padding: '8px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer' }}>Kapat</button></div>
                       </div>
                     ), { duration: 10000 });
                  }} style={{ padding: '6px 12px', background: '#8b5cf6', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '4px' }}>QR Üret</button>
                  {role === 'ADMIN' && (
                    <button onClick={async () => {
                      if (window.confirm(`${p.name} ürününü silmek istediğinize emin misiniz?`)) {
                        const delRes = await fetch(`${API_URL}/api/products/${p.id}`, { 
                          method: 'DELETE',
                          headers: {
                            'Authorization': `Bearer ${localStorage.getItem('token')}`
                          }
                        });
                        if (delRes.ok) {
                          toast.success('Ürün başarıyla silindi.');
                        } else {
                          const errData = await delRes.json();
                          toast.error(errData.error || 'Silme başarısız!');
                        }
                      }
                    }} style={{ marginLeft: '10px', padding: '6px 12px', background: 'var(--danger)', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.8rem' }}>Sil</button>
                  )}
                </td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Alerts() {
  const [alerts, setAlerts] = useState([]);
  
  useEffect(() => {
    const loadAlerts = () => {
      fetch(`${API_URL}/api/alerts`).then(res => res.json()).then(data => setAlerts(data));
    };
    loadAlerts();
    socket.on('data_changed', loadAlerts);
    return () => socket.off('data_changed', loadAlerts);
  }, []);

  return (
    <div>
      <h2 style={{ marginBottom: '20px' }}>Aktif Uyarılar</h2>
      {alerts.length === 0 ? <p>Mükemmel! Şu an hiçbir depoda kritik stok uyarısı yok.</p> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
          {alerts.map(a => (
            <div key={a.id} className="card" style={{ borderLeft: '4px solid var(--danger)' }}>
              <h3>🚨 {a.warehouse.name} - Kritik Stok</h3>
              <p>{a.name} (SKU: {a.sku}) adlı üründen sadece <b>{a.quantity}</b> adet kaldı! (Minimum sınır: {a.minQuantity})</p>
            </div>
          ))}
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
        toast.error("Depo bilgileri yüklenemedi!");
        setLoading(false);
      });
  }, [id]);

  if (loading) return <div style={{ padding: '20px' }}>Yükleniyor...</div>;
  if (!warehouse || warehouse.error) return <div style={{ padding: '20px' }}>Depo bulunamadı!</div>;

  const totalProducts = warehouse.products.reduce((acc, p) => acc + p.quantity, 0);
  // Düzeltildi: 'Tamamlandı' temiz Türkçe kontrolü
  const activeDeliveries = warehouse.deliveries.filter(d => d.status !== 'Tamamlandı');

  return (
    <div style={{ padding: '30px', maxWidth: '1200px', margin: '0 auto' }}>
      <h1 style={{ color: 'var(--primary)', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '10px' }}>
        <Package size={32} /> {warehouse.name} - Detaylı Rapor
      </h1>
      <p style={{ color: 'var(--text-muted)', marginBottom: '30px' }}>
        Koordinatlar: {warehouse.latitude.toFixed(4)}, {warehouse.longitude.toFixed(4)}
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '20px', marginBottom: '30px' }}>
        <div className="card">
          <h4 style={{ color: 'var(--text-muted)' }}>Toplam Ürün Çeşidi</h4>
          <h1 style={{ fontSize: '2.5rem', marginTop: '10px' }}>{warehouse.products.length}</h1>
        </div>
        <div className="card">
          <h4 style={{ color: 'var(--text-muted)' }}>Toplam Stok Adedi</h4>
          <h1 style={{ fontSize: '2.5rem', marginTop: '10px', color: 'var(--primary)' }}>{totalProducts}</h1>
        </div>
        <div className="card">
          <h4 style={{ color: 'var(--text-muted)' }}>Hedeflenen/Gelen Teslimatlar</h4>
          <h1 style={{ fontSize: '2.5rem', marginTop: '10px', color: 'var(--success)' }}>{activeDeliveries.length}</h1>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '20px' }}>
        <div className="card">
          <h3 style={{ marginBottom: '15px' }}>Mevcut Ürünler</h3>
          <table className="data-table">
            <thead><tr><th>Ürün Kodu</th><th>Ürün Adı</th><th>Miktar</th><th>Durum</th></tr></thead>
            <tbody>
              {warehouse.products.map(p => (
                <tr key={p.id}>
                  <td>{p.sku}</td>
                  <td>{p.name}</td>
                  <td>{p.quantity}</td>
                  <td>{p.quantity <= p.minQuantity ? <span className="status-badge status-critical">Kritik</span> : <span className="status-badge status-delivered">Yeterli</span>}</td>
                </tr>
              ))}
              {warehouse.products.length === 0 && <tr><td colSpan="4">Bu depoda henüz ürün bulunmuyor.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3 style={{ marginBottom: '15px' }}>Depoya Gelen Araçlar</h3>
          {activeDeliveries.length === 0 ? <p style={{ color: 'var(--text-muted)' }}>Şu an bu depoya doğru yola çıkan araç yok.</p> : (
            <ul style={{ listStyle: 'none', padding: 0 }}>
              {activeDeliveries.map(d => (
                <li key={d.id} style={{ padding: '15px 0', borderBottom: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '5px' }}>
                    <Truck size={20} color="var(--primary)" />
                    <b>{d.vehicle.plate}</b>
                  </div>
                  <div style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>Şoför: {d.vehicle.driverName}</div>
                  <div style={{ fontSize: '0.85rem', marginTop: '5px' }}><span className="status-badge status-on-way">{d.status}</span></div>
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
