import React, { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import { 
  Layers, Navigation, Zap, Building2, Store, CheckCircle, Package, 
  Play, Pause, RotateCcw, FastForward, Eye, X, Box, Info 
} from 'lucide-react';
import { API_URL } from '../config';

export default function WarehousePicker() {
  const [warehouses, setWarehouses] = useState([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState(null);
  const [orders, setOrders] = useState([]);
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [layout, setLayout] = useState(null);
  const [pickingResult, setPickingResult] = useState(null);
  const [loading, setLoading] = useState(false);

  // Canlı Simülasyon Playback Durumları
  const [isSimRunning, setIsSimRunning] = useState(false);
  const [simStepIndex, setSimStepIndex] = useState(0);
  const [simSpeed, setSimSpeed] = useState(1); // 1x, 2x, 4x
  const simTimerRef = useRef(null);

  // 3D Dikey Raf Katmanı Modalı
  const [selectedRackForModal, setSelectedRackForModal] = useState(null);

  // 1. Depoları ve Müşteri Siparişlerini Çek
  useEffect(() => {
    fetch(`${API_URL}/api/warehouses`)
      .then(res => res.json())
      .then(data => {
        const active = data.filter(w => w.isOpen);
        setWarehouses(active);
        if (active.length > 0) {
          setSelectedWarehouseId(active[0].id);
        }
      })
      .catch(err => console.error('Depolar çekilemedi:', err));

    fetch(`${API_URL}/api/customer-orders`)
      .then(res => res.json())
      .then(data => {
        setOrders(data);
        if (data.length > 0) {
          setSelectedOrderId(data[0].id);
        }
      })
      .catch(err => console.error('Siparişler çekilemedi:', err));
  }, []);

  // 2. Seçili Deponun 2D Raf ve Zonlama Planını Çek
  useEffect(() => {
    if (!selectedWarehouseId) return;
    fetch(`${API_URL}/api/warehouses/${selectedWarehouseId}/layout`)
      .then(res => res.json())
      .then(data => {
        setLayout(data);
        setPickingResult(null);
        resetSimulation();
      })
      .catch(err => console.error('Depo planı çekilemedi:', err));
  }, [selectedWarehouseId]);

  // Depo değiştiğinde o depoya ait sipariş varsa seç
  const handleWarehouseChange = (whId) => {
    setSelectedWarehouseId(whId);
    setPickingResult(null);
    resetSimulation();
    const matchingOrder = orders.find(o => o.warehouseId === whId);
    if (matchingOrder) {
      setSelectedOrderId(matchingOrder.id);
    }
  };

  const handleOrderChange = (orderId) => {
    setSelectedOrderId(orderId);
    setPickingResult(null);
    resetSimulation();
    const foundOrder = orders.find(o => o.id === orderId);
    if (foundOrder && foundOrder.warehouseId && foundOrder.warehouseId !== selectedWarehouseId) {
      setSelectedWarehouseId(foundOrder.warehouseId);
    }
  };

  const runPickerTsp = async () => {
    if (!selectedOrderId) {
      toast.error('Lütfen optimize edilecek bir mağaza siparişi seçin.');
      return;
    }
    setLoading(true);
    resetSimulation();
    try {
      const res = await fetch(`${API_URL}/api/optimization/picking-tsp/${selectedOrderId}`);
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Toplama rotası optimize edilemedi');
        return;
      }
      setPickingResult(data.result);
      if (data.warehouseId && data.warehouseId !== selectedWarehouseId) {
        setSelectedWarehouseId(data.warehouseId);
      }
      toast.success(`2-Opt TSP Toplama Rotası Çıkarıldı! (${data.result.savingPercentage || '%0'} Tasarruf)`);
    } catch {
      toast.error('Sunucu hatası!');
    } finally {
      setLoading(false);
    }
  };

  // Simülasyon Oynatıcı Kontrolleri
  const startSimulation = () => {
    if (!pickingResult || !pickingResult.steps) return;
    setIsSimRunning(true);
  };

  const pauseSimulation = () => {
    setIsSimRunning(false);
  };

  const resetSimulation = () => {
    setIsSimRunning(false);
    setSimStepIndex(0);
    if (simTimerRef.current) clearInterval(simTimerRef.current);
  };

  useEffect(() => {
    if (!isSimRunning || !pickingResult || !pickingResult.steps) return;

    const delay = Math.max(250, Math.floor(1100 / simSpeed));
    simTimerRef.current = setInterval(() => {
      setSimStepIndex(prev => {
        if (prev < pickingResult.steps.length - 1) {
          return prev + 1;
        } else {
          setIsSimRunning(false);
          toast.success('Toplama rotası tamamlandı! Ürünler paketleme masasında hazır.');
          return prev;
        }
      });
    }, delay);

    return () => clearInterval(simTimerRef.current);
  }, [isSimRunning, pickingResult, simSpeed]);

  const getZoneColor = (type) => {
    switch (type) {
      case 'FAST_MOVING': return 'var(--warn)'; // Sarı/Turuncu (A Blok)
      case 'COLD_STORAGE': return 'var(--mode-plane)'; // Camgöbeği (C Blok)
      default: return 'var(--accent)'; // Mavi (B Blok Kuru)
    }
  };

  const selectedOrder = orders.find(o => o.id === selectedOrderId);
  const totalRacks = layout?.zones?.reduce((acc, z) => acc + (z.racks?.length || 0), 0) || 0;

  // Anlık simülasyondaki toplayıcı konumu
  const currentSimStep = pickingResult?.steps?.[simStepIndex] || null;
  const avatarX = currentSimStep 
    ? (currentSimStep.step === 0 || currentSimStep.step === pickingResult.steps.length - 1 ? 95 : (currentSimStep.posX * 32 + 119))
    : 95;
  const avatarY = currentSimStep
    ? (currentSimStep.step === 0 || currentSimStep.step === pickingResult.steps.length - 1 ? 40 : (currentSimStep.posY * 30 + 83))
    : 40;

  return (
    <div>
      {/* Üst Başlık ve Seçim Çubuğu */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '20px', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1>Depo içi toplama</h1>
          <p className="muted" style={{ marginTop: '4px', maxWidth: '72ch' }}>Raf bölgeleri (ABC) üzerinde sipariş için en kısa toplama yolu ve adım adım toplayıcı simülasyonu.</p>
        </div>

        {/* Seçici Kontroller */}
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
          {/* Depo Seçici */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Building2 size={18} color="var(--primary)" />
            <select
              value={selectedWarehouseId || ''}
              onChange={(e) => handleWarehouseChange(Number(e.target.value))}
              style={{
                padding: '9px 14px',
                borderRadius: '8px',
                border: '1px solid var(--border)',
                background: 'var(--surface-light, var(--surface-2))',
                color: 'var(--text)',
                fontWeight: 600,
                fontSize: '0.88rem'
              }}
              title="Aktif Depo Seçimi"
            >
              {warehouses.map(w => (
                <option key={w.id} value={w.id} style={{ background: 'var(--surface-2)', color: '#fff' }}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          {/* Mağaza Sipariş Seçici */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Store size={18} color="var(--primary)" />
            <select
              value={selectedOrderId || ''}
              onChange={(e) => handleOrderChange(Number(e.target.value))}
              style={{
                padding: '9px 14px',
                borderRadius: '8px',
                border: '1px solid var(--border)',
                background: 'var(--surface-light, var(--surface-2))',
                color: 'var(--text)',
                fontWeight: 600,
                fontSize: '0.88rem'
              }}
              title="Müşteri Siparişi Seçimi"
            >
              {orders.map(o => (
                <option key={o.id} value={o.id} style={{ background: 'var(--surface-2)', color: '#fff' }}>
                  Sipariş #{o.id} - {o.customer?.name} ({o.totalWeight} kg)
                </option>
              ))}
            </select>
          </div>

          {/* Optimizasyon Butonu */}
          <button
            onClick={runPickerTsp}
            disabled={loading}
            className="btn btn-primary"
          >
            <Zap size={18} />
            {loading ? 'Hesaplanıyor...' : '2-Opt TSP Rotası Çiz'}
          </button>
        </div>
      </div>

      {/* Seçili Sipariş Detay Şeridi */}
      {selectedOrder && (
        <div style={{
          marginBottom: '20px',
          padding: '12px 18px',
          borderRadius: '8px',
          background: 'var(--surface-light, var(--surface-2))',
          border: '1px solid var(--border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Package size={20} color="var(--primary)" />
            <div>
              <span style={{ fontWeight: 'bold', fontSize: '0.95rem' }}>
                {selectedOrder.customer?.name}
              </span>
              <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginLeft: '8px' }}>
                {selectedOrder.customer?.address || 'Şube'}
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '16px', fontSize: '0.85rem' }}>
            <span>Toplam Ağırlık: <b style={{ color: 'var(--ok)' }}>{selectedOrder.totalWeight} kg</b></span>
            <span>Beslenen Depo: <b style={{ color: 'var(--primary)' }}>{selectedOrder.warehouseName || layout?.name}</b></span>
            <span>Durum: <b style={{ color: 'var(--warn)' }}>{selectedOrder.status}</b></span>
          </div>
        </div>
      )}

      {/* KPI Kartları ve Simülasyon Oynatıcı Kontrol Paneli */}
      {pickingResult && (
        <div style={{ marginBottom: '20px' }}>
          {/* KPI Kartları */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px', marginBottom: '16px' }}>
            <div className="card" >
              <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Optimize Yürüme Mesafesi</span>
              <h2 style={{ margin: '6px 0 0 0' }}>{pickingResult.optimizedDistanceMeters} Metre</h2>
            </div>
            <div className="card" >
              <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>İlk Rastgele Rota Mesafesi</span>
              <h2 style={{ margin: '6px 0 0 0', color: 'var(--crit)' }}>{pickingResult.initialDistanceMeters} Metre</h2>
            </div>
            <div className="card" >
              <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Yürüme Tasarrufu</span>
              <h2 style={{ margin: '6px 0 0 0' }}>{pickingResult.savingPercentage}</h2>
            </div>
            <div className="card" >
              <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Toplanacak Ürün Sayısı</span>
              <h2 style={{ margin: '6px 0 0 0', color: 'var(--warn)' }}>{pickingResult.totalItems} Kalem</h2>
            </div>
          </div>

          {/* İNTERAKTİF SİMÜLASYON OYNATICI (PLAYBACK CONTROLS) */}
          <div style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--ok-soft)',
            borderRadius: '8px',
            padding: '14px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '14px',
            boxShadow: 'none'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={{ fontSize: '1.2rem' }}></span>
              <div>
                <h4 style={{ margin: 0, fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  Depo İçi Forklift / Toplayıcı Canlı Simülasyonu
                  <span style={{ fontSize: '0.72rem', background: isSimRunning ? 'var(--ok)' : 'var(--text-2)', color: '#fff', padding: '2px 6px', borderRadius: '4px' }}>
                    {isSimRunning ? 'HAREKET HALİNDE' : (simStepIndex === 0 ? 'HAZIR' : 'DURAKLATILDI')}
                  </span>
                </h4>
                <p style={{ margin: '2px 0 0 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Mevcut Adım: <b>{simStepIndex} / {pickingResult.steps.length - 1}</b> • {currentSimStep?.item ? `Toplanan: ${currentSimStep.item.name} (${currentSimStep.rackCode})` : (currentSimStep?.action || 'Paketleme Masası')}
                </p>
              </div>
            </div>

            {/* Oynatıcı Düğmeleri */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {!isSimRunning ? (
                <button
                  onClick={startSimulation}
                  className="btn btn-primary"
                >
                  <Play size={16} /> Başlat
                </button>
              ) : (
                <button
                  onClick={pauseSimulation}
                  className="btn"
                >
                  <Pause size={16} /> Duraklat
                </button>
              )}

              <button
                onClick={resetSimulation}
                className="btn"
                title="Simülasyonu Başa Al"
              >
                <RotateCcw size={16} /> Başa Al
              </button>

              {/* Hız Seçici */}
              <div style={{ display: 'flex', gap: '4px', marginLeft: '6px' }}>
                {[1, 2, 4].map(s => (
                  <button
                    key={s}
                    onClick={() => setSimSpeed(s)}
                    style={{
                      padding: '6px 10px',
                      background: simSpeed === s ? 'var(--primary)' : 'var(--surface-2)',
                      color: '#fff',
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      fontSize: '0.75rem',
                      fontWeight: simSpeed === s ? 'bold' : 'normal'
                    }}
                  >
                    {s}x
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2D Depo Grid Planı & Adım Adım Toplama Listesi */}
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '24px' }}>
        {/* 2D Plan Görünümü */}
        <div className="card" style={{ padding: '24px', background: 'var(--surface-light)' }}>
          <h3 style={{ margin: '0 0 16px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {layout?.name || 'Depo'} - 2D Raf ve Zonlama Planı
              <span style={{ fontSize: '0.78rem', background: 'var(--violet-soft)', color: 'var(--violet)', padding: '2px 8px', borderRadius: '4px' }}>
                {totalRacks} Raf Hücresi • Raflara tıklayarak 3D dikey katmanları inceleyebilirsiniz
              </span>
            </span>
            <div style={{ display: 'flex', gap: '12px', fontSize: '0.8rem', fontWeight: 'normal' }}>
              <span style={{ color: 'var(--warn)' }}>● A Blok (Hızlı Dönen)</span>
              <span style={{ color: 'var(--accent)' }}>● B Blok (Kuru)</span>
              <span style={{ color: 'var(--mode-plane)' }}>● C Blok (Soğuk Zincir)</span>
            </div>
          </h3>

          <div style={{ position: 'relative', width: '100%', height: '520px', background: 'var(--surface)', borderRadius: '8px', border: '2px solid var(--line-strong)', overflow: 'hidden' }}>
            {/* Koridor Kılavuz Çizgileri ve Izgara */}
            <div style={{ position: 'absolute', inset: 0, backgroundImage: 'radial-gradient(circle, var(--surface-2) 1px, transparent 1px)', backgroundSize: '24px 24px', pointerEvents: 'none' }} />

            {/* Başlangıç Masası */}
            <div style={{ position: 'absolute', left: '24px', top: '24px', padding: '8px 12px', background: 'var(--ok)', color: '#fff', borderRadius: '6px', fontSize: '0.75rem', fontWeight: 'bold', zIndex: 10, boxShadow: 'none' }}> GİRİŞ / PAKETLEME (0, 0) </div>

            {/* Koridor İsimleri */}
            {[1, 2, 3, 4].map(c => (
              <div key={`corridor-label-${c}`} style={{ position: 'absolute', left: `${c * 32 + 96}px`, top: '26px', color: 'var(--text-2)', fontSize: '0.72rem', fontWeight: 600 }}>
                Koridor {c}
              </div>
            ))}

            {/* Raflar */}
            {layout?.zones?.map(zone => (
              zone.racks.map(rack => {
                const isTarget = pickingResult?.steps?.some(s => s.rackCode === rack.code && s.item);
                const isCurrentAvatarAtRack = currentSimStep && currentSimStep.rackCode === rack.code;

                return (
                  <div
                    key={rack.id}
                    onClick={() => setSelectedRackForModal({ rack, zone })}
                    style={{
                      position: 'absolute',
                      left: `${rack.posX * 32 + 80}px`,
                      top: `${rack.posY * 30 + 60}px`,
                      width: '78px',
                      height: '46px',
                      backgroundColor: isCurrentAvatarAtRack ? 'var(--violet)' : (isTarget ? 'var(--ok)' : getZoneColor(zone.type)),
                      border: isCurrentAvatarAtRack ? '2px solid #fff' : (isTarget ? '2px solid #ffffff' : '1px solid rgba(255,255,255,0.25)'),
                      borderRadius: '6px',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#fff',
                      fontSize: '0.72rem',
                      fontWeight: 'bold',
                      boxShadow: isCurrentAvatarAtRack ? '0 0 20px var(--violet)' : (isTarget ? '0 0 16px var(--ok)' : '0 2px 6px rgba(0,0,0,0.3)'),
                      cursor: 'pointer',
                      transition: 'all 0.3s ease',
                      zIndex: isCurrentAvatarAtRack ? 12 : (isTarget ? 5 : 2)
                    }}
                    title={`${rack.code} - ${zone.name} (${rack.posX}m, ${rack.posY}m) - 3D Katmanları görmek için tıklayın`}
                  >
                    <span>{rack.code}</span>
                    <span style={{ fontSize: '0.62rem', opacity: 0.85 }}>({rack.posX}m, {rack.posY}m)</span>
                  </div>
                );
              })
            ))}

            {/* SVG Yol Çizgisi (Toplama Rotası) */}
            {pickingResult && (
              <svg style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 6 }}>
                <polyline
                  points={pickingResult.steps.map(s => {
                    const x = s.step === 0 || s.step === pickingResult.steps.length - 1 ? 95 : (s.posX * 32 + 119);
                    const y = s.step === 0 || s.step === pickingResult.steps.length - 1 ? 40 : (s.posY * 30 + 83);
                    return `${x},${y}`;
                  }).join(' ')}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="3.5"
                  strokeDasharray="6, 6"
                />
              </svg>
            )}

            {/* CANLI HAREKET EDEN FORKLİFT / TOPLAYICI AVATARI */}
            {pickingResult && currentSimStep && (
              <div
                style={{
                  position: 'absolute',
                  left: `${avatarX - 18}px`,
                  top: `${avatarY - 18}px`,
                  width: '36px',
                  height: '36px',
                  borderRadius: '50%',
                  background: 'var(--surface-2)',
                  border: '2px solid #ffffff',
                  boxShadow: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '18px',
                  zIndex: 20,
                  transition: 'all 0.35s cubic-bezier(0.4, 0, 0.2, 1)',
                  pointerEvents: 'none'
                }}
              > </div>
            )}
          </div>
        </div>

        {/* Adım Adım Toplama Sıralaması */}
        <div className="card" style={{ overflowY: 'auto', maxHeight: '600px' }}>
          <h3 style={{ margin: '0 0 16px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Navigation size={20} color="var(--primary)" /> Toplama Listesi
            </span>
            {pickingResult && (
              <span style={{ fontSize: '0.75rem', color: 'var(--ok)', fontWeight: 'bold' }}>
                {simStepIndex} / {pickingResult.steps.length - 1} Tamamlandı
              </span>
            )}
          </h3>

          {!pickingResult ? (
            <div style={{ color: 'var(--text-muted)', lineHeight: 1.6, fontSize: '0.9rem' }}>
              <p>Toplama rotasını hesaplamak için yukarıdan bir mağaza siparişi seçip <b>"2-Opt TSP Rotası Çiz"</b> butonuna basınız.</p>
              <div style={{ marginTop: '16px', padding: '12px', background: 'var(--surface-2)', borderRadius: '8px', border: '1px dashed var(--border)' }}> Sistem toplayıcının depo içindeki yürüme rotasını Manhattan koridor mesafelerine göre 2-Opt yerel arama algoritmasıyla optimize eder. </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {pickingResult.steps.map((st, i) => {
                const isCompleted = i <= simStepIndex;
                const isCurrent = i === simStepIndex;

                return (
                  <div
                    key={i}
                    style={{
                      padding: '12px',
                      borderRadius: '8px',
                      background: isCurrent 
                        ? 'var(--accent-soft)' 
                        : (isCompleted ? 'var(--ok-soft)' : 'var(--surface-light)'),
                      border: isCurrent 
                        ? '2px solid var(--primary)' 
                        : (isCompleted ? '1px solid var(--ok)' : '1px solid var(--border)'),
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      transition: 'all 0.2s ease'
                    }}
                  >
                    <div style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '50%',
                      background: isCompleted ? 'var(--ok)' : 'var(--primary)',
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '0.85rem',
                      fontWeight: 'bold'
                    }}>
                      {isCompleted ? '✓' : st.step}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 'bold', fontSize: '0.9rem', color: isCompleted ? 'var(--ok)' : 'var(--text)' }}>
                        {st.item ? st.item.name : st.action}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        Raf: <b>{st.rackCode}</b> {st.item ? `• ${st.item.qty} Adet` : ''}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 3D DİKEY RAF KATMANLARI (Z-LAYERS) İNCELEME MODALI */}
      {selectedRackForModal && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.75)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '20px'
        }}>
          <div style={{
            background: 'var(--bg-card, var(--surface))',
            border: '1px solid var(--primary)',
            borderRadius: '8px',
            maxWidth: '650px',
            width: '100%',
            padding: '24px',
            boxShadow: 'none',
            position: 'relative'
          }}>
            <button
              onClick={() => setSelectedRackForModal(null)}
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
              <Box size={24} color="var(--primary)" />
              <h2 style={{ margin: 0 }}>
                Raf 3D Katmanları: {selectedRackForModal.rack.code}
              </h2>
            </div>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '20px' }}>
              Bölüm: <b>{selectedRackForModal.zone.name}</b> • Koordinat: ({selectedRackForModal.rack.posX}m, {selectedRackForModal.rack.posY}m)
            </p>

            {/* 3 Dikey Katman Görseli (Z1, Z2, Z3) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '24px' }}>
              {/* Kat 3 - Üst Kat */}
              <div style={{
                background: 'var(--surface-2)',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: '8px',
                padding: '12px 16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--violet)', fontWeight: 'bold' }}>KAT 3 (Z = 2.4 Metre)</span>
                  <h4 style={{ margin: '4px 0 0 0' }}>Üst Raf Seviyesi - Güvenlik & Rezerv Stok</h4>
                </div>
                <span style={{ fontSize: '0.8rem', background: 'var(--ok-soft)', color: 'var(--ok)', padding: '3px 8px', borderRadius: '4px' }}>
                  Hafif Koliler & Paletsiz
                </span>
              </div>

              {/* Kat 2 - Orta Kat (Birincil Toplama) */}
              <div style={{
                background: 'var(--accent-soft)',
                border: '1px solid var(--primary)',
                borderRadius: '8px',
                padding: '12px 16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--primary)', fontWeight: 'bold' }}>KAT 2 (Z = 1.2 Metre) - ALTIN ZON</span>
                  <h4 style={{ margin: '4px 0 0 0' }}>Ergonomik Toplama Katı (Hızlı Dönüş)</h4>
                </div>
                <span style={{ fontSize: '0.8rem', background: 'var(--accent-soft)', color: 'var(--primary)', padding: '3px 8px', borderRadius: '4px' }}>
                  2-Opt TSP Odak Katı
                </span>
              </div>

              {/* Kat 1 - Zemin Kat */}
              <div style={{
                background: 'var(--surface-2)',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: '8px',
                padding: '12px 16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-2)', fontWeight: 'bold' }}>KAT 1 (Z = 0.0 Metre - Zemin)</span>
                  <h4 style={{ margin: '4px 0 0 0' }}>Ağır Palet ve Taban Yükü</h4>
                </div>
                <span style={{ fontSize: '0.8rem', background: 'var(--surface-2)', color: 'var(--text-1)', padding: '3px 8px', borderRadius: '4px' }}>
                  Transpalet / Forklift
                </span>
              </div>
            </div>

            {/* Raftaki Ürünler */}
            <h4 style={{ margin: '0 0 10px 0', color: 'var(--text)' }}>Bu Rafta Depolanan Ürünler:</h4>
            {selectedRackForModal.rack.products && selectedRackForModal.rack.products.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {selectedRackForModal.rack.products.map(p => (
                  <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'var(--surface-2)', borderRadius: '6px' }}>
                    <div>
                      <span style={{ fontWeight: 'bold' }}>{p.name}</span>
                      <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginLeft: '8px' }}>SKU: {p.sku}</span>
                    </div>
                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.8rem', color: 'var(--ok)' }}>Stok: {p.quantity} Adet</span>
                      <span style={{ fontSize: '0.75rem', background: 'var(--accent-soft)', color: 'var(--accent)', padding: '2px 6px', borderRadius: '4px' }}>
                        ABC: {p.abcClass || 'B'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Bu raf hücresine henüz atanmış ürün bulunmamaktadır.</p>
            )}

            <div style={{ marginTop: '20px', textAlign: 'right' }}>
              <button
                onClick={() => setSelectedRackForModal(null)}
                style={{
                  padding: '8px 18px',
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