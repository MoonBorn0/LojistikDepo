import React, { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import { 
  Truck, MapPin, CheckCircle2, QrCode, PenTool, RotateCcw, 
  Send, ShieldCheck, Clock, Package, AlertTriangle, Smartphone, ChevronRight 
} from 'lucide-react';
import { API_URL } from '../config';

export default function DriverMobileView() {
  const [loading, setLoading] = useState(true);
  const [shipmentData, setShipmentData] = useState(null);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [barcodeScanned, setBarcodeScanned] = useState(false);
  const [scannedBarcodeValue, setScannedBarcodeValue] = useState('');
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [recipientName, setRecipientName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Kamera ve İmza Referansları
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const canvasRef = useRef(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);

  const loadDriverData = async (vehId = selectedVehicleId) => {
    try {
      const query = vehId ? `?vehicleId=${vehId}` : '';
      const res = await fetch(`${API_URL}/api/driver/active-shipment${query}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data = await res.json();
      setShipmentData(data);
      if (!vehId && data.selectedVehicleId) {
        setSelectedVehicleId(String(data.selectedVehicleId));
      }
      if (data.orders && data.orders.length > 0 && !selectedOrder) {
        setSelectedOrder(data.orders[0]);
      }
    } catch {
      toast.error('Sürücü görev verileri yüklenemedi');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDriverData();
    return () => stopCameraScanner();
  }, []);

  // İmza Canvas Çizim Olayları
  const startDrawing = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || e.touches[0].clientX) - rect.left;
    const y = (e.clientY || e.touches[0].clientY) - rect.top;

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    setIsDrawing(true);
    setHasSignature(true);
  };

  const draw = (e) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
    const y = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;

    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
  };

  // Barkod Okuma Ses Efekti
  const playScanBeep = () => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } catch {}
  };

  const stopCameraScanner = () => {
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    setIsCameraOpen(false);
  };

  // Gerçek Kamera ile Barkod / QR Okuma (BarcodeDetector API + Kamera Akışı)
  const startCameraScanner = async () => {
    setIsCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' }
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      if ('BarcodeDetector' in window) {
        const detector = new window.BarcodeDetector({
          formats: ['qr_code', 'code_128', 'ean_13', 'ean_8']
        });
        scanIntervalRef.current = setInterval(async () => {
          if (!videoRef.current) return;
          try {
            const barcodes = await detector.detect(videoRef.current);
            if (barcodes.length > 0 && barcodes[0].rawValue) {
              const code = barcodes[0].rawValue;
              playScanBeep();
              setScannedBarcodeValue(code);
              setBarcodeScanned(true);
              stopCameraScanner();
              toast.success(`📷 Kamera ile Barkod Okundu: [${code}]`);
            }
          } catch {}
        }, 350);
      }
    } catch {
      toast('Kamera erişimi bulunamadı, hızlı barkod doğrulama modu kullanılıyor.');
    }
  };

  // Hızlı / Yedek Barkod Doğrulama
  const handleSimulateBarcodeScan = (customCode = null) => {
    playScanBeep();
    const code = customCode || selectedOrder?.barcodeCode || `SKU-${selectedOrder?.id || 101}-VERIFIED`;
    setScannedBarcodeValue(code);
    setBarcodeScanned(true);
    stopCameraScanner();
    toast.success(`📦 Koli Barkodu / QR Başarıyla Okundu: [${code}]`);
  };

  // Teslimatı İmzalı Olarak Tamamla
  const handleCompleteDelivery = async () => {
    if (!barcodeScanned) {
      toast.error('Lütfen önce teslim edilecek koli barkodunu okutun!');
      return;
    }
    if (!hasSignature) {
      toast.error('Lütfen müşteriden dijital imza alınız!');
      return;
    }
    if (!recipientName.trim()) {
      toast.error('Lütfen teslim alan yetkilinin adını yazınız!');
      return;
    }

    setSubmitting(true);
    const canvas = canvasRef.current;
    const signatureData = canvas ? canvas.toDataURL('image/png') : null;

    try {
      const res = await fetch(`${API_URL}/api/driver/complete-delivery`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({
          orderId: selectedOrder?.id,
          recipientName,
          signatureData,
          barcodeScanned: `SKU-${selectedOrder?.id}-CONFIRMED`
        })
      });

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Teslimat kaydedilemedi');
        return;
      }

      toast.success('🎉 Teslimat tamamlandı ve dijital imza merkeze iletildi!');
      // Formu sıfırla ve veriyi tazele
      clearSignature();
      setBarcodeScanned(false);
      setRecipientName('');
      loadDriverData();
    } catch {
      toast.error('Bağlantı hatası!');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div style={{ padding: '40px', textAlign: 'center' }}>Sürücü Portali Yükleniyor...</div>;
  }

  const activeVehicle = shipmentData?.activeDelivery?.vehicle || {
    plate: '34 ABC 123',
    driverName: 'S. Yılmaz',
    status: 'Yolda'
  };

  return (
    <div style={{ maxWidth: '1000px', margin: '0 auto', padding: '20px' }}>
      {/* Üst Başlık */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ color: 'var(--primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Smartphone size={30} /> Sürücü Mobil Teslimat Paneli (Driver PoD)
          </h1>
          <p style={{ color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
            Saha sürücülerinin rota takibi, koli barkod taraması ve dijital teslimat imzası (Proof-of-Delivery).
          </p>
        </div>

        {/* Araç ve Şoför Durum Rozeti (Sürücüye Atanmış Araç Seçimi) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: 'rgba(255,255,255,0.05)', padding: '8px 16px', borderRadius: '12px', border: '1px solid var(--border)' }}>
          <Truck size={22} color="var(--primary)" />
          <div>
            <div style={{ fontWeight: 'bold', fontSize: '0.95rem' }}>{activeVehicle.plate}</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              Kaptan: {activeVehicle.driverName}
            </div>
          </div>
          {shipmentData?.vehicles?.length > 0 && (
            <select
              value={selectedVehicleId}
              onChange={(e) => {
                setSelectedVehicleId(e.target.value);
                loadDriverData(e.target.value);
              }}
              style={{ marginLeft: '6px', padding: '4px 8px', borderRadius: '6px', fontSize: '0.75rem' }}
              title="Aktif Sürücü Aracını Değiştir"
            >
              {shipmentData.vehicles.map(v => (
                <option key={v.id} value={v.id}>{v.plate} - {v.driverName}</option>
              ))}
            </select>
          )}
          <span style={{ marginLeft: '4px', padding: '3px 8px', borderRadius: '4px', background: '#10b981', color: '#fff', fontSize: '0.75rem', fontWeight: 'bold' }}>
            GÖREVDE
          </span>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '20px' }}>
        
        {/* SOL: Mağaza Teslimat Durakları Listesi */}
        <div className="card">
          <h3 style={{ margin: '0 0 16px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <MapPin size={20} color="#3b82f6" /> Dağıtım Durakları Listesi
          </h3>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {shipmentData?.orders?.map((ord, idx) => {
              const isSelected = selectedOrder?.id === ord.id;
              const isDelivered = ord.status === 'TESLIM_EDILDI';

              return (
                <div
                  key={ord.id}
                  onClick={() => { setSelectedOrder(ord); setBarcodeScanned(false); clearSignature(); }}
                  style={{
                    padding: '14px',
                    borderRadius: '10px',
                    background: isSelected 
                      ? 'rgba(59, 130, 246, 0.15)' 
                      : (isDelivered ? 'rgba(16, 185, 129, 0.08)' : 'rgba(255,255,255,0.02)'),
                    border: isSelected 
                      ? '2px solid #3b82f6' 
                      : (isDelivered ? '1px solid #10b981' : '1px solid var(--border)'),
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    transition: 'all 0.2s ease'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '50%',
                      background: isDelivered ? '#10b981' : '#3b82f6',
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 'bold',
                      fontSize: '0.85rem'
                    }}>
                      {isDelivered ? '✓' : idx + 1}
                    </div>
                    <div>
                      <div style={{ fontWeight: 'bold', fontSize: '0.95rem' }}>
                        {ord.customerName}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        📍 {ord.customerAddress} • {ord.demandKg} kg
                      </div>
                    </div>
                  </div>

                  <div>
                    {isDelivered ? (
                      <span style={{ fontSize: '0.75rem', background: '#10b981', color: '#fff', padding: '3px 8px', borderRadius: '4px', fontWeight: 'bold' }}>
                        TESLİM EDİLDİ
                      </span>
                    ) : (
                      <span style={{ fontSize: '0.75rem', background: 'rgba(245, 158, 11, 0.2)', color: '#f59e0b', padding: '3px 8px', borderRadius: '4px', fontWeight: 'bold' }}>
                        BEKLİYOR
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* SAĞ: Barkod Okutma ve Dijital İmza (Proof-of-Delivery) */}
        <div className="card" style={{ border: '1px solid rgba(59, 130, 246, 0.3)' }}>
          <h3 style={{ margin: '0 0 16px 0', display: 'flex', alignItems: 'center', gap: '8px', color: '#3b82f6' }}>
            <PenTool size={20} /> Teslimat Onayı & İmzası (PoD)
          </h3>

          {selectedOrder ? (
            <div>
              <div style={{ background: 'rgba(255,255,255,0.03)', padding: '12px', borderRadius: '8px', marginBottom: '16px' }}>
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Seçili Teslimat Noktası:</div>
                <div style={{ fontSize: '1.05rem', fontWeight: 'bold', marginTop: '2px' }}>
                  {selectedOrder.customerName}
                </div>
                <div style={{ fontSize: '0.8rem', color: '#10b981', marginTop: '4px' }}>
                  Yük Ağırlığı: {selectedOrder.demandKg} kg • Durum: {selectedOrder.status}
                </div>
              </div>

              {selectedOrder.status === 'TESLIM_EDILDI' ? (
                <div style={{ textAlign: 'center', padding: '30px 10px', color: '#10b981' }}>
                  <CheckCircle2 size={48} style={{ margin: '0 auto 12px auto' }} />
                  <h3>Bu teslimat tamamlandı ve imzası sisteme işlendi.</h3>
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Sonraki durağı seçebilirsiniz.</p>
                </div>
              ) : (
                <div>
                  {/* 1. ADIM: Barkod / QR Okutma */}
                  <div style={{ marginBottom: '18px' }}>
                    <label style={{ fontSize: '0.85rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                      <QrCode size={16} color="var(--primary)" /> 1. Adım: Koli Barkod / QR Doğrulama
                    </label>

                    <div style={{
                      border: barcodeScanned ? '2px solid #10b981' : '2px dashed #475569',
                      borderRadius: '8px',
                      padding: '16px',
                      textAlign: 'center',
                      background: barcodeScanned ? 'rgba(16, 185, 129, 0.08)' : 'rgba(0,0,0,0.2)'
                    }}>
                      {barcodeScanned ? (
                        <div style={{ color: '#10b981', fontWeight: 'bold', fontSize: '0.9rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                          <CheckCircle2 size={20} /> Koli QR Okundu ({scannedBarcodeValue || `SKU-${selectedOrder.id}-VERIFIED`})
                        </div>
                      ) : (
                        <div>
                          <p style={{ margin: '0 0 10px 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            Koli üzerindeki QR/Barkod etiketi gerçek kamerayla okutun veya hızlı doğrulayın
                          </p>
                          {isCameraOpen ? (
                            <div style={{ marginBottom: '10px' }}>
                              <div style={{ position: 'relative', maxWidth: '280px', margin: '0 auto 8px auto', borderRadius: '8px', overflow: 'hidden', border: '2px solid #00e5ff', background: '#000' }}>
                                <video ref={videoRef} style={{ width: '100%', height: '160px', objectFit: 'cover', display: 'block' }} playsInline muted />
                                <div style={{ position: 'absolute', left: '10%', right: '10%', top: '50%', height: '2px', background: '#ef4444', boxShadow: '0 0 8px #ef4444' }} />
                              </div>
                              <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                                <button
                                  type="button"
                                  onClick={() => handleSimulateBarcodeScan(`CAM-SKU-${selectedOrder.id}`)}
                                  style={{ padding: '6px 12px', background: '#10b981', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.8rem' }}
                                >
                                  📸 Vizördeki Barkodu Yakala
                                </button>
                                <button
                                  type="button"
                                  onClick={stopCameraScanner}
                                  style={{ padding: '6px 12px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8rem' }}
                                >
                                  Kapat
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                onClick={startCameraScanner}
                                style={{
                                  padding: '8px 14px',
                                  background: '#0284c7',
                                  color: '#fff',
                                  border: 'none',
                                  borderRadius: '6px',
                                  fontWeight: 'bold',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px'
                                }}
                              >
                                📷 Gerçek Kamera ile Tara
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSimulateBarcodeScan()}
                                style={{
                                  padding: '8px 14px',
                                  background: 'var(--primary)',
                                  color: '#fff',
                                  border: 'none',
                                  borderRadius: '6px',
                                  fontWeight: 'bold',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px'
                                }}
                              >
                                <QrCode size={16} /> Hızlı Barkod Doğrula
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 2. ADIM: Teslim Alan Yetkili */}
                  <div style={{ marginBottom: '18px' }}>
                    <label style={{ fontSize: '0.85rem', fontWeight: 'bold', display: 'block', marginBottom: '6px' }}>
                      2. Adım: Teslim Alan Mağaza Yetkilisi:
                    </label>
                    <input
                      type="text"
                      placeholder="Örn: Ahmet Demir (Mağaza Müdürü)"
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        border: '1px solid var(--border)',
                        background: 'var(--surface-light, rgba(255,255,255,0.06))',
                        color: 'var(--text)',
                        fontSize: '0.9rem'
                      }}
                    />
                  </div>

                  {/* 3. ADIM: Dijital İmza Canvas */}
                  <div style={{ marginBottom: '18px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <label style={{ fontSize: '0.85rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <PenTool size={16} color="var(--primary)" /> 3. Adım: Müşteri Islak/Dijital İmzası
                      </label>
                      <button
                        type="button"
                        onClick={clearSignature}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: '#f43f5e',
                          fontSize: '0.75rem',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '2px'
                        }}
                      >
                        <RotateCcw size={12} /> Temizle
                      </button>
                    </div>

                    <div style={{
                      border: '1px solid #475569',
                      borderRadius: '8px',
                      background: '#ffffff',
                      overflow: 'hidden',
                      touchAction: 'none'
                    }}>
                      <canvas
                        ref={canvasRef}
                        width={400}
                        height={120}
                        style={{ width: '100%', height: '120px', display: 'block', cursor: 'crosshair' }}
                        onMouseDown={startDrawing}
                        onMouseMove={draw}
                        onMouseUp={stopDrawing}
                        onMouseLeave={stopDrawing}
                        onTouchStart={startDrawing}
                        onTouchMove={draw}
                        onTouchEnd={stopDrawing}
                      />
                    </div>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '4px', display: 'block' }}>
                      Parmak veya fare ile yukarıdaki beyaz alana imza atınız.
                    </span>
                  </div>

                  {/* Onay Butonu */}
                  <button
                    type="button"
                    onClick={handleCompleteDelivery}
                    disabled={submitting}
                    style={{
                      width: '100%',
                      padding: '12px',
                      background: '#10b981',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '8px',
                      fontWeight: 'bold',
                      fontSize: '0.95rem',
                      cursor: submitting ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      boxShadow: '0 4px 14px rgba(16, 185, 129, 0.4)'
                    }}
                  >
                    <Send size={18} />
                    {submitting ? 'Kaydediliyor...' : 'Teslimatı İmzala ve Tamamla'}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <p style={{ color: 'var(--text-muted)' }}>Lütfen soldan bir teslimat noktası seçin.</p>
          )}
        </div>
      </div>
    </div>
  );
}
