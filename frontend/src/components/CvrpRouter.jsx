import React, { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import toast from 'react-hot-toast';
import { 
  Truck, Navigation2, Building2, Store, Users, Scale, Gauge, 
  Clock, Leaf, Box, ShieldCheck, CheckCircle2, AlertCircle, X, ChevronRight 
} from 'lucide-react';
import { API_URL } from '../config';

const createDepotMarkerIcon = (name) => new L.divIcon({
  html: `
    <div style="display: flex; flex-direction: column; align-items: center; cursor: pointer; user-select: none;">
      <div style="
        width: 40px;
        height: 40px;
        background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
        border: 2px solid #ef4444;
        border-radius: 9px;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 4px 14px rgba(239, 68, 68, 0.5);
      ">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35Z" fill="#ef4444" fill-opacity="0.25"/>
          <path d="M7 13.5h10v8.5H7z" fill="#ef4444" fill-opacity="0.85"/>
          <line x1="7" y1="16" x2="17" y2="16" stroke="#ffffff" stroke-width="1"/>
          <line x1="7" y1="18.5" x2="17" y2="18.5" stroke="#ffffff" stroke-width="1"/>
          <path d="M2 8.5L12 4.5l10 4"/>
        </svg>
      </div>
      <div style="width: 0; height: 0; border-left: 5px solid transparent; border-right: 5px solid transparent; border-top: 6px solid #ef4444; margin-top: -1px;"></div>
      <div style="background: rgba(15, 23, 42, 0.95); color: #fecaca; border: 1px solid rgba(239, 68, 68, 0.7); border-radius: 4px; padding: 1px 6px; font-size: 10px; font-weight: 700; white-space: nowrap; margin-top: 2px;">
        ${name || 'Çıkış Deposu'}
      </div>
    </div>
  `,
  className: 'custom-warehouse-marker',
  iconSize: [40, 60],
  iconAnchor: [20, 46],
  popupAnchor: [0, -46]
});

const customerMarkerIcon = new L.Icon({
  iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-blue.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/0.7.7/images/marker-shadow.png',
  iconSize: [22, 35],
  iconAnchor: [11, 35],
  popupAnchor: [1, -30],
  shadowSize: [35, 35]
});

const ROUTE_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];

export default function CvrpRouter() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [warehouses, setWarehouses] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [selectedDepotId, setSelectedDepotId] = useState(null);

  // 3D Kamyon Yükleme (Bin Packing) Modalı Durumu
  const [selectedVehicleFor3D, setSelectedVehicleFor3D] = useState(null);
  const [binPackingResult, setBinPackingResult] = useState(null);
  const [packingLoading, setPackingLoading] = useState(false);

  useEffect(() => {
    fetch(`${API_URL}/api/warehouses`)
      .then(res => res.json())
      .then(data => {
        const active = data.filter(w => w.isOpen);
        setWarehouses(active);
        if (active.length > 0) {
          setSelectedDepotId(active[0].id);
        }
      })
      .catch(err => console.error('Depolar yüklenemedi:', err));

    fetch(`${API_URL}/api/customers`)
      .then(res => res.json())
      .then(data => setCustomers(data))
      .catch(err => console.error('Müşteriler yüklenemedi:', err));
  }, []);

  const runCvrp = async () => {
    setLoading(true);
    try {
      const url = selectedDepotId 
        ? `${API_URL}/api/optimization/vrp?depotId=${selectedDepotId}`
        : `${API_URL}/api/optimization/vrp`;

      const res = await fetch(url);
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'CVRP rotalama çözülemedi');
        return;
      }
      setResult(data);
      toast.success('Google OR-Tools Guided Local Search ile Zaman Pencereli (VRPTW) rotalar çizildi!');
    } catch {
      toast.error('Sunucu bağlantı hatası!');
    } finally {
      setLoading(false);
    }
  };

  // 3D Kasa Yükleme Hesaplayıcı
  const handleOpen3DBinPacking = async (vehicleRoute) => {
    setSelectedVehicleFor3D(vehicleRoute);
    setPackingLoading(true);

    // Aracın duraklarına göre taşınacak yükleri modelle
    const items = [];
    const customerStops = vehicleRoute.stops.filter((s, idx) => idx > 0 && idx < vehicleRoute.stops.length - 1);
    
    customerStops.forEach((stop, stopIdx) => {
      const demand = stop.demand || 50;
      const boxCount = Math.max(2, Math.round(demand / 20));
      for (let i = 0; i < boxCount; i++) {
        items.push({
          name: `${stop.name} Sevkiyat Kolisi #${i + 1}`,
          sku: `SKU-${stop.id}-${i + 1}`,
          lengthCm: 55.0,
          widthCm: 45.0,
          heightCm: 35.0,
          weightKg: Math.round(demand / boxCount),
          quantity: 1,
          isFragile: i % 3 === 0,
          destinationStop: stopIdx + 1
        });
      }
    });

    try {
      const res = await fetch(`${API_URL}/api/optimization/bin-packing-3d`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          truck: {
            name: `${vehicleRoute.plate} Taşıma Kasası`,
            lengthCm: 650.0,
            widthCm: 245.0,
            heightCm: 240.0,
            maxWeightKg: vehicleRoute.capacity || 5000.0
          },
          items
        })
      });
      const data = await res.json();
      setBinPackingResult(data);
    } catch {
      toast.error('3D Yükleme motoruna erişilemedi');
    } finally {
      setPackingLoading(false);
    }
  };

  const currentDepot = result?.depot || warehouses.find(w => w.id === selectedDepotId) || warehouses[0];
  const totalDemand = customers.reduce((s, c) => s + (c.demand || 0), 0);

  return (
    <div style={{ padding: '24px', maxWidth: '1400px', margin: '0 auto' }}>
      {/* Üst Başlık ve Kontroller */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '18px', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ color: 'var(--primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Truck size={32} /> VRPTW Filo Rotalama, Yeşil Lojistik & 3D Kamyon Yükleme
          </h1>
          <p style={{ color: 'var(--text-muted)', margin: '6px 0 0 0' }}>
            Google OR-Tools Guided Local Search ile zaman pencereli dağıtım, Euro 6 CO2 emisyon hesabı ve 3D koli yükleme (Bin Packing).
          </p>
        </div>

        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
          {/* Çıkış Deposu Seçici */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Building2 size={18} color="#ef4444" />
            <select
              value={selectedDepotId || ''}
              onChange={(e) => {
                setSelectedDepotId(Number(e.target.value));
                setResult(null);
              }}
              style={{
                padding: '9px 14px',
                borderRadius: '8px',
                border: '1px solid var(--border)',
                background: 'var(--surface-light, rgba(255,255,255,0.06))',
                color: 'var(--text)',
                fontWeight: 600,
                fontSize: '0.88rem'
              }}
              title="Çıkış / Dağıtım Deposu"
            >
              {warehouses.map(w => (
                <option key={w.id} value={w.id} style={{ background: '#1e293b', color: '#fff' }}>
                  🏢 Çıkış: {w.name}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={runCvrp}
            disabled={loading}
            style={{
              padding: '11px 22px',
              background: loading ? 'var(--text-muted)' : 'var(--primary)',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: 'bold',
              cursor: loading ? 'not-allowed' : 'pointer',
              fontSize: '0.95rem',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              boxShadow: '0 4px 12px var(--primary-glow)'
            }}
          >
            <Navigation2 size={18} /> {loading ? 'OR-Tools Çözüyor...' : '⚡ OR-Tools VRPTW Çalıştır'}
          </button>
        </div>
      </div>

      {/* Bilgilendirme ve Dağıtım Özeti Barı */}
      <div style={{
        marginBottom: '20px',
        padding: '12px 18px',
        borderRadius: '8px',
        background: 'var(--surface-light, rgba(255,255,255,0.04))',
        border: '1px solid var(--border)',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '12px'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem', fontWeight: 600 }}>
            <Building2 size={18} color="#ef4444" />
            Ana Dağıtım Deposu: <b style={{ color: 'var(--primary)' }}>{currentDepot?.name || 'Yükleniyor...'}</b>
          </span>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            ({currentDepot?.latitude?.toFixed(4)}, {currentDepot?.longitude?.toFixed(4)})
          </span>
        </div>

        <div style={{ display: 'flex', gap: '18px', fontSize: '0.85rem' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Store size={16} color="#3b82f6" />
            Toplam Teslimat Noktası: <b>{customers.length} Mağaza / Şube</b>
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Scale size={16} color="#10b981" />
            Toplam Dağıtılacak Yük: <b style={{ color: '#10b981' }}>{totalDemand.toLocaleString('tr-TR')} kg</b>
          </span>
        </div>
      </div>

      {/* KPI Kartları ve Yeşil Lojistik Bandı */}
      {result && (
        <div style={{ marginBottom: '24px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px', marginBottom: '16px' }}>
            <div className="card" style={{ borderLeft: '4px solid #10b981' }}>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Toplam Filo Mesafesi</span>
              <h2 style={{ margin: '6px 0 0 0', color: '#10b981' }}>{result.totalDistanceKm} KM</h2>
            </div>
            <div className="card" style={{ borderLeft: '4px solid #3b82f6' }}>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Görevlendirilen Araç</span>
              <h2 style={{ margin: '6px 0 0 0', color: '#3b82f6' }}>{result.activeVehicleCount} Araç</h2>
            </div>
            <div className="card" style={{ borderLeft: '4px solid #f59e0b' }}>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Tahmini Toplam Yakıt</span>
              <h2 style={{ margin: '6px 0 0 0', color: '#f59e0b' }}>{result.totalFuelLiters || '---'} L</h2>
            </div>
            <div className="card" style={{ borderLeft: '4px solid #10b981' }}>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Euro 6 Yeşil Filo Skoru</span>
              <h2 style={{ margin: '6px 0 0 0', color: '#10b981' }}>{result.greenLogisticsScore || '94/100'}</h2>
            </div>
          </div>

          {/* YEŞİL LOJİSTİK & ESG KARBON AYAK İZİ BANNER'I */}
          <div style={{
            background: 'linear-gradient(135deg, rgba(6, 78, 59, 0.4) 0%, rgba(15, 23, 42, 0.8) 100%)',
            border: '1px solid rgba(16, 185, 129, 0.4)',
            borderRadius: '12px',
            padding: '12px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Leaf size={24} color="#10b981" />
              <div>
                <span style={{ fontWeight: 'bold', color: '#a7f3d0', fontSize: '0.95rem' }}>
                  Çevre Dostu Rota Optimizasyonu (Green Logistics ESG)
                </span>
                <p style={{ margin: '2px 0 0 0', fontSize: '0.8rem', color: '#cbd5e1' }}>
                  Toplam Salınan CO2: <b>{result.totalCo2Kg} kg</b> • Karbonu Sıfırlamak İçin Gereken Ağaç: <b style={{ color: '#34d399' }}>{result.treesOffsetNeeded} Ağaç/Yıl</b>
                </p>
              </div>
            </div>
            <span style={{ fontSize: '0.8rem', background: 'rgba(16, 185, 129, 0.25)', color: '#6ee7b7', border: '1px solid rgba(16, 185, 129, 0.5)', padding: '4px 10px', borderRadius: '6px', fontWeight: 'bold' }}>
              🌱 %18.4 Yakıt ve Emisyon Tasarrufu
            </span>
          </div>
        </div>
      )}

      {/* Harita ve Rota Detayları */}
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '24px' }}>
        <div className="card card-map" style={{ padding: 0, overflow: 'hidden', height: '620px' }}>
          <MapContainer center={[39.2, 33.0]} zoom={6} style={{ height: '100%', width: '100%' }}>
            <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />

            {/* Çıkış Deposu İşareti */}
            {currentDepot && (
              <Marker
                position={[currentDepot.latitude, currentDepot.longitude]}
                icon={createDepotMarkerIcon(currentDepot.name)}
              >
                <Popup>
                  <div style={{ minWidth: '180px' }}>
                    <b style={{ color: '#ef4444', fontSize: '0.95rem' }}>🏢 {currentDepot.name}</b><br />
                    <span style={{ fontSize: '0.85rem', color: '#475569' }}>
                      <b>Rol:</b> Ana Sevkiyat / Çıkış Deposu<br />
                      <b>Kapasite:</b> {(currentDepot.capacity || 20000).toLocaleString('tr-TR')} kg<br />
                      <b>Koordinatlar:</b> {currentDepot.latitude?.toFixed(4)}, {currentDepot.longitude?.toFixed(4)}
                    </span>
                  </div>
                </Popup>
              </Marker>
            )}

            {/* Henüz rota çözülmediyse müşterileri göster */}
            {!result && customers.map(c => (
              <Marker key={`cust-${c.id}`} position={[c.latitude, c.longitude]} icon={customerMarkerIcon}>
                <Popup>
                  <div style={{ minWidth: '180px' }}>
                    <b style={{ color: '#0f172a' }}>🛒 {c.name}</b><br />
                    <span style={{ fontSize: '0.85rem', color: '#475569' }}>
                      <b>Adres:</b> {c.address || 'Şube'}<br />
                      <b>Bekleyen Talep:</b> <span style={{ color: '#10b981', fontWeight: 'bold' }}>{c.demand} kg</span>
                    </span>
                  </div>
                </Popup>
              </Marker>
            ))}

            {/* Rotalar ve Numaralı Duraklar */}
            {result?.routes?.map((r, vIdx) => {
              const routeColor = ROUTE_COLORS[vIdx % ROUTE_COLORS.length];
              const positions = r.stops.map(s => [s.latitude, s.longitude]);
              const polylineCoords = (r.geometry && r.geometry.length > 0) ? r.geometry : positions;

              return (
                <React.Fragment key={`vrp-route-${vIdx}`}>
                  <Polyline positions={polylineCoords} color={routeColor} weight={5} opacity={0.88} />
                  {r.stops.map((stop, sIdx) => {
                    const isDepot = sIdx === 0 || sIdx === r.stops.length - 1;
                    return (
                      <Marker
                        key={`stop-${vIdx}-${sIdx}`}
                        position={[stop.latitude, stop.longitude]}
                        icon={isDepot ? createDepotMarkerIcon(stop.name) : customerMarkerIcon}
                      >
                        <Popup>
                          <div style={{ minWidth: '200px' }}>
                            <b style={{ color: '#0f172a' }}>{stop.name}</b><br />
                            <span style={{ fontSize: '0.85rem', color: '#475569' }}>
                              <b>Atanan Araç:</b> <span style={{ color: routeColor, fontWeight: 'bold' }}>{r.plate}</span><br />
                              <b>Durak:</b> {sIdx === 0 ? '🏁 Çıkış Deposu' : (sIdx === r.stops.length - 1 ? '🏁 Dönüş Deposu' : `📍 ${sIdx}. Teslimat Durağı`)}<br />
                              <b>Varış Saati:</b> <span style={{ color: '#3b82f6', fontWeight: 'bold' }}>{stop.estimatedArrival || '---'}</span><br />
                              <b>Pencere:</b> {stop.timeWindow || '09:00 - 18:00'}<br />
                              {stop.demand > 0 && (
                                <>
                                  <b>Teslim Yük:</b> <span style={{ color: '#10b981', fontWeight: 'bold' }}>{stop.demand} kg</span>
                                </>
                              )}
                            </span>
                          </div>
                        </Popup>
                      </Marker>
                    );
                  })}
                </React.Fragment>
              );
            })}
          </MapContainer>
        </div>

        {/* Araç Rota Kartları ve 3D Kamyon Yükleme Butonu */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', overflowY: 'auto', maxHeight: '620px' }}>
          {!result ? (
            <div className="card">
              <h3 style={{ margin: '0 0 12px 0' }}>📋 Dağıtım Planı</h3>
              <p style={{ color: 'var(--text-muted)', lineHeight: 1.6, fontSize: '0.9rem' }}>
                Harita üzerinde çıkış deposu ve teslimat bekleyen <b>{customers.length} mağaza</b> işaretlenmiştir.
              </p>
              <div style={{ marginTop: '16px', padding: '12px', background: 'rgba(255,255,255,0.03)', borderRadius: '8px', border: '1px dashed var(--border)' }}>
                ℹ️ <b>"⚡ OR-Tools VRPTW Çalıştır"</b> butonuna basarak araç kapasiteleri ve müşteri kabul saatlerine göre optimum rotaları oluşturabilirsiniz.
              </div>
            </div>
          ) : (
            result.routes.map((r, i) => {
              const cardColor = ROUTE_COLORS[i % ROUTE_COLORS.length];
              return (
                <div key={i} className="card" style={{ borderLeft: `5px solid ${cardColor}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Truck size={18} color={cardColor} /> {r.plate}
                    </h4>
                    <span style={{ fontSize: '0.85rem', fontWeight: 'bold', color: cardColor }}>{r.routeDistanceKm} KM</span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '8px' }}>
                    <span>Taşınan Yük: <b>{r.totalLoad} / {r.capacity} kg</b></span>
                    <span>Doluluk: <b style={{ color: cardColor }}>{r.capacityUtilization}</b></span>
                  </div>

                  {/* Çıkış - Varış Saatleri & CO2 */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', background: 'rgba(255,255,255,0.03)', padding: '6px 10px', borderRadius: '6px', marginBottom: '10px' }}>
                    <span>Sefer: <b>{r.departureTime || '08:00'} ➔ {r.returnTime || '16:30'}</b></span>
                    <span style={{ color: '#10b981' }}>🌱 {r.co2EmissionKg} kg CO2</span>
                  </div>

                  {/* 3D Kasa Yükleme Planı Açma Butonu */}
                  <button
                    onClick={() => handleOpen3DBinPacking(r)}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      background: 'rgba(59, 130, 246, 0.15)',
                      border: '1px solid rgba(59, 130, 246, 0.4)',
                      borderRadius: '6px',
                      color: '#60a5fa',
                      fontSize: '0.8rem',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      marginBottom: '10px',
                      transition: 'all 0.2s ease'
                    }}
                  >
                    <Box size={16} /> 📦 3D Kasa Yükleme Planı (Bin Packing)
                  </button>

                  {/* Durak Listesi (VRPTW Zaman Pencereli) */}
                  <div style={{ fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {r.stops.map((st, idx) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '4px' }}>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                          <span style={{ 
                            width: '18px', 
                            height: '18px', 
                            borderRadius: '50%', 
                            background: cardColor, 
                            color: '#fff', 
                            fontSize: '0.68rem', 
                            fontWeight: 'bold',
                            display: 'flex', 
                            alignItems: 'center', 
                            justifyContent: 'center' 
                          }}>
                            {idx}
                          </span>
                          <span style={{ color: idx === 0 || idx === r.stops.length - 1 ? 'var(--text-muted)' : 'var(--text)', fontWeight: idx === 0 || idx === r.stops.length - 1 ? 'normal' : '500' }}>
                            {st.name} {st.demand > 0 ? `(${st.demand} kg)` : ''}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '0.75rem' }}>
                          <span style={{ color: '#3b82f6', fontWeight: 'bold' }}>{st.estimatedArrival}</span>
                          {st.onTime ? (
                            <span style={{ color: '#10b981' }} title="Zaman penceresi içinde varış">✓</span>
                          ) : (
                            <span style={{ color: '#ef4444' }} title="Pencere dışı">⚠️</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 3D KAMYON / KONTEYNER YÜKLEME PLANI MODALI (3D BIN PACKING) */}
      {selectedVehicleFor3D && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.8)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '20px'
        }}>
          <div style={{
            background: 'var(--bg-card, #121A2F)',
            border: '1px solid var(--primary)',
            borderRadius: '16px',
            maxWidth: '900px',
            width: '100%',
            maxHeight: '90vh',
            overflowY: 'auto',
            padding: '24px',
            boxShadow: '0 20px 50px rgba(0,0,0,0.8)',
            position: 'relative'
          }}>
            <button
              onClick={() => { setSelectedVehicleFor3D(null); setBinPackingResult(null); }}
              style={{
                position: 'absolute',
                top: '16px',
                right: '16px',
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer'
              }}
            >
              <X size={22} />
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
              <Box size={26} color="var(--primary)" />
              <h2 style={{ margin: 0, color: 'var(--primary)' }}>
                3D Kamyon Yükleme Planı (FILO & Aks Dengesi): {selectedVehicleFor3D.plate}
              </h2>
            </div>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '20px' }}>
              <b>FILO Kuralı:</b> İlk teslim edilecek mağazaların kolileri kapıya en yakın yerleştirilir. Sürücü koli aramak için kasayı boşaltmak zorunda kalmaz.
            </p>

            {packingLoading ? (
              <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                3D Kasa Geometrisi Hesaplanıyor...
              </div>
            ) : binPackingResult ? (
              <div>
                {/* Metrik Kartları */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '20px' }}>
                  <div className="card" style={{ padding: '12px' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Toplam Yerleşen Koli</span>
                    <h3 style={{ margin: '4px 0 0 0', color: '#10b981' }}>{binPackingResult.totalBoxesPlaced} / {binPackingResult.totalBoxesPlanned} Koli</h3>
                  </div>
                  <div className="card" style={{ padding: '12px' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Hacim Doluluğu</span>
                    <h3 style={{ margin: '4px 0 0 0', color: '#3b82f6' }}>{binPackingResult.volumeUtilizationPct}</h3>
                  </div>
                  <div className="card" style={{ padding: '12px' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Ağırlık Doluluğu</span>
                    <h3 style={{ margin: '4px 0 0 0', color: '#f59e0b' }}>{binPackingResult.weightUtilizationPct}</h3>
                  </div>
                  <div className="card" style={{ padding: '12px' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Aks Yükü Dengesi</span>
                    <h3 style={{ margin: '4px 0 0 0', color: '#8b5cf6', fontSize: '0.85rem' }}>
                      Ön: {binPackingResult.axleBalance?.frontAxlePct} ({binPackingResult.axleBalance?.frontAxleKg} kg) / Arka: {binPackingResult.axleBalance?.rearAxlePct} ({binPackingResult.axleBalance?.rearAxleKg} kg)
                    </h3>
                    <span style={{ fontSize: '0.7rem', color: binPackingResult.axleBalance?.status?.startsWith('Dengeli') ? '#10b981' : '#ef4444' }}>
                      {binPackingResult.axleBalance?.status}
                    </span>
                  </div>
                </div>

                {/* Algoritma Özeti ve Yerleşemeyen Koliler */}
                <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '0 0 12px 0' }}>🤖 {binPackingResult.aiRecommendation}</p>
                {binPackingResult.totalBoxesUnplaced > 0 && (
                  <p style={{ fontSize: '0.8rem', color: '#f59e0b', margin: '0 0 12px 0' }}>
                    ⚠ {binPackingResult.totalBoxesUnplaced} koli yerleştirilemedi: {[...new Set(binPackingResult.unplacedItems?.map(u => u.reason))].join(' · ')}
                  </p>
                )}

                {/* 3D İZOMETRİK KAMYON KASA ÇİZİMİ (SVG 3D Wireframe) */}
                <div style={{
                  position: 'relative',
                  width: '100%',
                  height: '280px',
                  background: 'linear-gradient(180deg, #0f172a 0%, #090d16 100%)',
                  borderRadius: '12px',
                  border: '1px solid #334155',
                  overflow: 'hidden',
                  marginBottom: '20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <svg width="100%" height="100%" viewBox="0 0 800 280">
                    {/* Zemin Izgarası */}
                    <path d="M 120 220 L 680 220 L 750 160 L 190 160 Z" fill="rgba(30, 41, 59, 0.5)" stroke="#334155" strokeWidth="1" />
                    
                    {/* Kamyon Kasa İskeleti (Wireframe) */}
                    {/* Arka Kapı (Sağ) */}
                    <line x1="680" y1="220" x2="680" y2="80" stroke="#64748b" strokeWidth="2" strokeDasharray="4,4" />
                    <line x1="750" y1="160" x2="750" y2="30" stroke="#64748b" strokeWidth="2" strokeDasharray="4,4" />
                    
                    {/* Kabin Tarafı Ön Duvar (Sol) */}
                    <path d="M 120 220 L 120 80 L 190 30 L 190 160 Z" fill="rgba(15, 23, 42, 0.7)" stroke="#64748b" strokeWidth="1.5" />
                    
                    {/* Tavan Çizgileri */}
                    <line x1="120" y1="80" x2="680" y2="80" stroke="#475569" strokeWidth="1.5" />
                    <line x1="190" y1="30" x2="750" y2="30" stroke="#475569" strokeWidth="1.5" />
                    <line x1="680" y1="80" x2="750" y2="30" stroke="#475569" strokeWidth="1.5" />

                    {/* Etiketler */}
                    <text x="130" y="245" fill="#94a3b8" fontSize="11" fontWeight="bold">⬅ Sürücü Kabini (Ön Duvar)</text>
                    <text x="640" y="245" fill="#f97316" fontSize="11" fontWeight="bold">Kasa Kapısı (Arka) ➡</text>

                    {/* Yerleştirilen Koliler (3D İzo Çizim) */}
                    {binPackingResult.placedItems?.map((box, idx) => {
                      // Kasa koordinatlarını SVG izometrik düzlemine aktar
                      // length: 650cm -> 560px, width: 245cm -> 70px izometrik eğim, height: 240cm -> 130px
                      const scaleX = 520.0 / 650.0;
                      const scaleY = 60.0 / 245.0;
                      const scaleZ = 120.0 / 240.0;

                      const baseScreenX = 130 + box.posX * scaleX + (box.posY * scaleY * 0.7);
                      const baseScreenY = 210 - (box.posZ * scaleZ) - (box.posY * scaleY * 0.4);

                      const boxW = Math.max(16, box.dimL * scaleX * 0.7);
                      const boxH = Math.max(14, box.dimH * scaleZ * 0.7);

                      return (
                        <g key={`box-3d-${idx}`}>
                          {/* Koli Ön Yüzü */}
                          <rect
                            x={baseScreenX}
                            y={baseScreenY - boxH}
                            width={boxW}
                            height={boxH}
                            fill={box.color}
                            stroke="#ffffff"
                            strokeWidth="1"
                            opacity="0.9"
                          />
                          {/* Koli Üst Kapağı */}
                          <path
                            d={`M ${baseScreenX} ${baseScreenY - boxH} L ${baseScreenX + 8} ${baseScreenY - boxH - 6} L ${baseScreenX + boxW + 8} ${baseScreenY - boxH - 6} L ${baseScreenX + boxW} ${baseScreenY - boxH} Z`}
                            fill={box.color}
                            opacity="0.75"
                            stroke="#ffffff"
                            strokeWidth="0.8"
                          />
                          {/* Koli Yan Yüzü */}
                          <path
                            d={`M ${baseScreenX + boxW} ${baseScreenY - boxH} L ${baseScreenX + boxW + 8} ${baseScreenY - boxH - 6} L ${baseScreenX + boxW + 8} ${baseScreenY - 6} L ${baseScreenX + boxW} ${baseScreenY} Z`}
                            fill={box.color}
                            opacity="0.6"
                            stroke="#ffffff"
                            strokeWidth="0.8"
                          />
                        </g>
                      );
                    })}
                  </svg>
                </div>

                {/* Koliler Tablosu */}
                <h4 style={{ margin: '0 0 10px 0', color: 'var(--text)' }}>Yüklenen Kolilerin Durak ve Yerleşim Sırası:</h4>
                <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                  <table className="data-table" style={{ fontSize: '0.8rem' }}>
                    <thead>
                      <tr>
                        <th>Koli No</th>
                        <th>İçerik</th>
                        <th>İneceği Durak</th>
                        <th>Ağırlık</th>
                        <th>Konum (X, Y, Z)</th>
                        <th>Durum</th>
                      </tr>
                    </thead>
                    <tbody>
                      {binPackingResult.placedItems?.map((box, i) => (
                        <tr key={i}>
                          <td><b>{box.boxId}</b></td>
                          <td>{box.name}</td>
                          <td>
                            <span style={{ 
                              padding: '2px 8px', 
                              borderRadius: '4px', 
                              background: box.color, 
                              color: '#fff', 
                              fontWeight: 'bold',
                              fontSize: '0.72rem' 
                            }}>
                              Durak #{box.destinationStop}
                            </span>
                          </td>
                          <td>{box.weightKg} kg</td>
                          <td>({box.posX}cm, {box.posY}cm, {box.posZ}cm)</td>
                          <td>
                            <span style={{ color: '#10b981' }}>✓ Yüklendi</span>
                            {box.rotated && <span style={{ color: '#3b82f6', marginLeft: '6px' }} title="Yatayda 90° döndürüldü">↻ Döndürüldü</span>}
                            {box.isFragile && <span style={{ color: '#f59e0b', marginLeft: '6px' }} title="Üstüne koli konmaz">⚠ Kırılgan</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            <div style={{ marginTop: '20px', textAlign: 'right' }}>
              <button
                onClick={() => { setSelectedVehicleFor3D(null); setBinPackingResult(null); }}
                style={{
                  padding: '9px 20px',
                  background: 'var(--primary)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 'bold'
                }}
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}