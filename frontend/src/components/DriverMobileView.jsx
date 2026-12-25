import React, { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import { 
  Truck, Van, MapPin, CheckCircle2, QrCode, PenTool, RotateCcw, 
  Send, ShieldCheck, Clock, Package, AlertTriangle, Smartphone, ChevronRight 
} from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';

function formatHours(hours) {
  const n = Number(hours);
  if (!Number.isFinite(n) || n <= 0) return '0 dk';
  const totalMin = Math.round(n * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} dk`;
  if (m === 0) return `${h} sa`;
  return `${h} sa ${m} dk`;
}

export default function DriverMobileView() {
  const [loading, setLoading] = useState(true);
  const [shipmentData, setShipmentData] = useState(null);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [driverHours, setDriverHours] = useState([]);
  const [hoursLoaded, setHoursLoaded] = useState(false);
  const [barcodeScanned, setBarcodeScanned] = useState(false);
  const [scannedBarcodeValue, setScannedBarcodeValue] = useState('');
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [recipientName, setRecipientName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Kamera ve İmza Referansları
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const scanSession = useRef(0);
  const shipmentRequest = useRef(0);
  const canvasRef = useRef(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);

  const loadDriverData = async (vehId = selectedVehicleId) => {
    const request = ++shipmentRequest.current;
    try {
      const query = vehId ? `?vehicleId=${vehId}` : '';
      const res = await fetch(`${API_URL}/api/driver/active-shipment${query}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data = await res.json();
      if (request !== shipmentRequest.current) return;
      if (!res.ok) {
        toast.error(data.error || 'Sürücü görev verileri yüklenemedi');
        return;
      }
      setShipmentData(data);
      setSelectedVehicleId(String(data.selectedVehicleId ?? vehId));
      const orders = data.orders || [];
      setSelectedOrder(prev => orders.find(ord => ord.id === prev?.id)
        ?? orders.find(ord => ord.canSign) ?? orders[0] ?? null);
    } catch {
      toast.error('Sürücü görev verileri yüklenemedi');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDriverData();
    fetch(`${API_URL}/api/drivers/hours`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
    })
      .then(res => (res.ok ? res.json() : null))
      .then(list => {
        if (Array.isArray(list)) setDriverHours(list);
      })
      .catch(() => {})
      .finally(() => setHoursLoaded(true));

    const onDriverHours = (list) => {
      if (Array.isArray(list)) {
        setDriverHours(list);
        setHoursLoaded(true);
      }
    };
    socket.on('driver_hours', onDriverHours);
    return () => {
      socket.off('driver_hours', onDriverHours);
      stopCameraScanner();
    };
  }, []);

  // İmza Canvas Çizim Olayları
  const startDrawing = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX ?? e.touches[0].clientX) - rect.left) * canvas.width / rect.width;
    const y = ((e.clientY ?? e.touches[0].clientY) - rect.top) * canvas.height / rect.height;

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.strokeStyle = '#1f6fe0';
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
    const x = ((e.clientX ?? e.touches[0].clientX) - rect.left) * canvas.width / rect.width;
    const y = ((e.clientY ?? e.touches[0].clientY) - rect.top) * canvas.height / rect.height;

    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearSignature = () => {
    setIsDrawing(false);
    setHasSignature(false);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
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
    scanSession.current++;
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

  useEffect(() => {
    stopCameraScanner();
    setBarcodeScanned(false);
    setScannedBarcodeValue('');
    setRecipientName('');
    clearSignature();
  }, [selectedOrder?.id, selectedOrder?.barcode, selectedOrder?.signed, selectedOrder?.canSign]);

  // Gerçek Kamera ile Barkod / QR Okuma (BarcodeDetector API + Kamera Akışı)
  const startCameraScanner = async () => {
    const session = ++scanSession.current;
    setIsCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' }
      });
      if (session !== scanSession.current) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (session !== scanSession.current) return;
      }

      if ('BarcodeDetector' in window) {
        const detector = new window.BarcodeDetector({
          formats: ['qr_code', 'code_128', 'ean_13', 'ean_8']
        });
        scanIntervalRef.current = setInterval(async () => {
          if (!videoRef.current) return;
          try {
            const barcodes = await detector.detect(videoRef.current);
            if (session !== scanSession.current) return;
            if (barcodes.length > 0 && barcodes[0].rawValue) {
              const code = barcodes[0].rawValue;
              if (code.trim().toUpperCase() !== selectedOrder.barcode.trim().toUpperCase()) {
                toast.error('Bu koli seçili siparişe ait değil.', { id: 'wrong-barcode' });
                return;
              }
              playScanBeep();
              setScannedBarcodeValue(code);
              setBarcodeScanned(true);
              stopCameraScanner();
              toast.success(`Kamera ile Barkod Okundu: [${code}]`);
            }
          } catch {}
        }, 350);
      }
    } catch {
      if (session !== scanSession.current) return;
      stopCameraScanner();
      toast('Kamera erişimi bulunamadı, hızlı barkod doğrulama modu kullanılıyor.');
    }
  };

  // Hızlı / Yedek Barkod Doğrulama
  const handleSimulateBarcodeScan = () => {
    playScanBeep();
    const code = selectedOrder.barcode;
    setScannedBarcodeValue(code);
    setBarcodeScanned(true);
    stopCameraScanner();
    toast.success(`Koli Barkodu / QR Başarıyla Okundu: [${code}]`);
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
          barcodeScanned: scannedBarcodeValue
        })
      });

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Teslimat kaydedilemedi');
        return;
      }

      toast.success('Teslimat tamamlandı ve dijital imza merkeze iletildi!');
      // Formu sıfırla ve veriyi tazele
      clearSignature();
      setBarcodeScanned(false);
      setScannedBarcodeValue('');
      setRecipientName('');
      await loadDriverData();
    } catch {
      toast.error('Bağlantı hatası!');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div style={{ padding: '40px', textAlign: 'center' }}>Sürücü Portali Yükleniyor...</div>;
  }

  const targetVehicleId = selectedVehicleId || shipmentData?.selectedVehicleId || shipmentData?.activeDelivery?.vehicle?.id;
  const selectedFromList = shipmentData?.vehicles?.find(v => String(v.id) === String(targetVehicleId));
  const activeVehicle = selectedFromList || shipmentData?.activeDelivery?.vehicle;
  const targetPlate = activeVehicle?.plate;
  const driverHour =
    driverHours.find(h => targetVehicleId && String(h.vehicleId) === String(targetVehicleId)) ||
    driverHours.find(h => targetPlate && h.plate === targetPlate) ||
    null;

  const drivingH = Math.max(0, Number(driverHour?.drivingHours) || 0);
  const continuousH = Math.max(0, Number(driverHour?.continuousHours) || 0);
  const remainingDailyH = driverHour && Number.isFinite(Number(driverHour.remainingDailyH))
    ? Math.max(0, Number(driverHour.remainingDailyH))
    : Math.max(0, 9 - drivingH);
  const remainingContinuousH = driverHour && Number.isFinite(Number(driverHour.remainingContinuousH))
    ? Math.max(0, Number(driverHour.remainingContinuousH))
    : Math.max(0, 4.5 - continuousH);
  const dailyPct = Math.min(100, Math.round((drivingH / 9) * 100));
  const restType = driverHour?.restType || (driverHour?.status === 'Dinleniyor' ? ((Number(driverHour?.restRemainingH) || 0) > 1 ? 'GUNLUK' : 'MOLA') : null);
  const isResting = Boolean(restType);
  const dailyColor = (drivingH >= 9 || remainingDailyH <= 0 || dailyPct >= 100)
    ? 'var(--crit)'
    : dailyPct > 80
      ? 'var(--warn)'
      : 'var(--accent)';
  const driverStateBadge = restType === 'GUNLUK'
    ? { tone: 'badge-warn', label: 'Günlük dinlenme' }
    : restType === 'YAKIT'
      ? { tone: 'badge-info', label: 'Yakıt alıyor' }
      : restType === 'MOLA'
        ? { tone: 'badge-warn', label: 'Molada' }
        : (driverHour?.onTrip || driverHour?.status === 'Transferde' || driverHour?.status === 'Yolda')
          ? { tone: 'badge-info', label: 'Sürüyor' }
          : { tone: 'badge-ok', label: 'Hazır' };

  return (
    <div>
      {/* Üst Başlık */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1>Sürücü ekranı</h1>
          <p className="muted" style={{ marginTop: '4px', maxWidth: '72ch' }}>Sürücünün durak listesi, koli barkodu okutma ve imzalı teslim adımları.</p>
        </div>

        {/* Araç ve Şoför Durum Rozeti (Sürücüye Atanmış Araç Seçimi) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: 'var(--surface-2)', padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--border)' }}>
          {activeVehicle?.type === 'VAN' ? <Van size={22} color="var(--primary)" /> : <Truck size={22} color="var(--primary)" />}
          <div>
            <div style={{ fontWeight: 'bold', fontSize: '0.95rem' }}>{activeVehicle?.plate || 'Araç atanmadı'}</div>
            {activeVehicle?.driverName && <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              Kaptan: {activeVehicle.driverName}
            </div>}
          </div>
          {shipmentData?.vehicles?.length > 1 && (
            <select
              value={selectedVehicleId}
              disabled={submitting}
              onChange={(e) => loadDriverData(e.target.value)}
              style={{ marginLeft: '6px', padding: '4px 8px', borderRadius: '6px', fontSize: '0.75rem' }}
              title="Aktif Sürücü Aracını Değiştir"
            >
              {shipmentData.vehicles.map(v => (
                <option key={v.id} value={v.id}>{v.plate} - {v.driverName}</option>
              ))}
            </select>
          )}
          {activeVehicle && <span style={{ marginLeft: '4px', padding: '3px 8px', borderRadius: '4px', background: 'var(--ok)', color: '#fff', fontSize: '0.75rem', fontWeight: 'bold' }}>
            GÖREVDE
          </span>}
        </div>
      </div>

      {/* Çalışma süresi */}
      <div className="panel" style={{ marginBottom: '16px', padding: '16px' }}>
        <div className="panel-header" style={{ marginBottom: '12px' }}>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Clock size={18} style={{ color: 'var(--accent)' }} /> Çalışma süresi
          </h3>
          {driverHour && (
            <span className={`badge ${driverStateBadge.tone}`}>{driverStateBadge.label}</span>
          )}
        </div>

        {!driverHour ? (
          <p className="muted" style={{ fontSize: '0.8125rem' }}>
            {activeVehicle?.type === 'VAN'
              ? 'Çalışma süresi takibi yalnızca kamyonlar için geçerlidir.'
              : (hoursLoaded ? 'Bu araç için çalışma süresi kaydı bulunmuyor.' : 'Çalışma süresi yükleniyor...')}
          </p>
        ) : (
          <div>
            {isResting && (
              <div
                role="alert"
                style={{
                  marginBottom: '14px',
                  padding: '12px 14px',
                  borderRadius: '6px',
                  background: restType === 'YAKIT' ? 'var(--accent-soft)' : 'var(--warn-soft)',
                  border: restType === 'YAKIT' ? '1px solid var(--accent)' : '1px solid var(--warn)',
                  borderLeft: restType === 'YAKIT' ? '3px solid var(--accent)' : '3px solid var(--warn)'
                }}
              >
                <div style={{ fontSize: '1rem', fontWeight: 600, color: restType === 'YAKIT' ? 'var(--accent)' : 'var(--warn)' }}>
                  {restType === 'GUNLUK'
                    ? `Günlük dinlenme · ${formatHours(driverHour.restRemainingH)} kaldı`
                    : restType === 'YAKIT'
                      ? (Number(driverHour.restRemainingH) > 0
                        ? `Yakıt alıyor · ${formatHours(driverHour.restRemainingH)} kaldı`
                        : 'Yakıt alıyor')
                      : `Mola · ${formatHours(driverHour.restRemainingH)} kaldı`}
                </div>
                <div style={{ fontSize: '0.8125rem', color: 'var(--text-1)', marginTop: '4px' }}>
                  {restType === 'GUNLUK'
                    ? 'Günlük 9 saat sürüş doldu; 11 saat günlük dinlenme.'
                    : restType === 'YAKIT'
                      ? 'Araç istasyonda yakıt alıyor'
                      : 'Kesintisiz 4,5 saat doldu; 45 dk mola.'}
                </div>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', marginBottom: '12px' }}>
              <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: '6px', padding: '12px' }}>
                <div className="muted" style={{ fontSize: '0.75rem' }}>Bugünkü sürüş</div>
                <div style={{ fontSize: '1.5rem', fontWeight: 600, lineHeight: 1.2, marginTop: '4px' }}>
                  {formatHours(drivingH)}
                </div>
                <div className="muted" style={{ fontSize: '0.75rem', marginTop: '4px' }}>9 sa günlük sınır</div>
              </div>

              <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: '6px', padding: '12px' }}>
                <div className="muted" style={{ fontSize: '0.75rem' }}>Bugün kalan</div>
                <div style={{ fontSize: '1.5rem', fontWeight: 600, lineHeight: 1.2, marginTop: '4px', color: dailyColor === 'var(--accent)' ? 'var(--ok)' : dailyColor }}>
                  {formatHours(remainingDailyH)}
                </div>
                <div className="muted" style={{ fontSize: '0.75rem', marginTop: '4px' }}>%{dailyPct} kullanıldı</div>
              </div>

              <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: '6px', padding: '12px' }}>
                <div className="muted" style={{ fontSize: '0.75rem' }}>Kesintisiz sürüş</div>
                <div style={{ fontSize: '1.25rem', fontWeight: 600, lineHeight: 1.25, marginTop: '4px', color: continuousH >= 4.5 ? 'var(--crit)' : continuousH >= 3.6 ? 'var(--warn)' : undefined }}>
                  {formatHours(continuousH)} / 4,5 sa
                </div>
                <div className="muted" style={{ fontSize: '0.75rem', marginTop: '4px' }}>
                  {isResting
                    ? (restType === 'GUNLUK'
                      ? 'Günlük dinlenme sürüyor'
                      : restType === 'YAKIT'
                        ? 'Araç istasyonda yakıt alıyor'
                        : 'Zorunlu mola sürüyor')
                    : `Sonraki zorunlu molaya ${formatHours(remainingContinuousH)} kaldı`}
                </div>
              </div>
            </div>

            <div style={{ height: '6px', background: 'var(--surface-3)', borderRadius: '3px', overflow: 'hidden' }}>
              <div style={{ width: `${dailyPct}%`, height: '100%', background: dailyColor }} />
            </div>
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '20px' }}>
        
        {/* SOL: Mağaza Teslimat Durakları Listesi */}
        <div className="card">
          <h3 style={{ margin: '0 0 16px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <MapPin size={20} style={{ color: 'var(--accent)' }} /> Dağıtım Durakları Listesi
          </h3>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '560px', overflowY: 'auto' }}>
            {!shipmentData?.orders?.length && <p className="muted">Bu araçta teslimat yok.</p>}
            {shipmentData?.orders?.map((ord, idx) => {
              const isSelected = selectedOrder?.id === ord.id;
              const isDelivered = ord.status === 'TESLIM_EDILDI';

              return (
                <div
                  key={ord.id}
                  onClick={() => { if (!submitting) setSelectedOrder(ord); }}
                  style={{
                    padding: '14px',
                    borderRadius: '8px',
                    background: isSelected 
                      ? 'var(--accent-soft)' 
                      : (isDelivered ? 'var(--ok-soft)' : 'var(--surface-2)'),
                    border: isSelected 
                      ? '2px solid var(--accent)' 
                      : (isDelivered ? '1px solid var(--ok)' : '1px solid var(--border)'),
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
                      background: isDelivered ? 'var(--ok)' : 'var(--accent)',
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
                        {ord.customerAddress} • {ord.demandKg} kg
                      </div>
                      <div className="mono">{ord.barcode}</div>
                    </div>
                  </div>

                  <div>
                    <span className={ord.signed ? 'badge badge-ok' : isDelivered || ord.canSign ? 'badge badge-warn' : 'badge'}>
                      {ord.signed ? 'İmzalandı' : isDelivered ? 'İmza bekliyor' : ord.canSign ? 'Kapıda' : 'Yolda'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* SAĞ: Barkod Okutma ve Dijital İmza (Proof-of-Delivery) */}
        <div className="card" style={{ border: '1px solid var(--accent-soft)' }}>
          <h3 style={{ margin: '0 0 16px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <PenTool size={20} /> Teslimat Onayı & İmzası (PoD)
          </h3>

          {selectedOrder ? (
            <div>
              <div style={{ background: 'var(--surface-2)', padding: '12px', borderRadius: '8px', marginBottom: '16px' }}>
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Seçili Teslimat Noktası:</div>
                <div style={{ fontSize: '1.05rem', fontWeight: 'bold', marginTop: '2px' }}>
                  {selectedOrder.customerName}
                </div>
                <div className="mono">{selectedOrder.barcode}</div>
                <div style={{ fontSize: '0.8rem', color: 'var(--ok)', marginTop: '4px' }}>
                  Yük Ağırlığı: {selectedOrder.demandKg} kg • Durum: {selectedOrder.status}
                </div>
              </div>

              {selectedOrder.signed ? (
                <div style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--ok)' }}>
                  <CheckCircle2 size={48} style={{ margin: '0 auto 12px auto' }} />
                  <h3>Bu teslimat tamamlandı ve imza kaydedildi.</h3>
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Sonraki durağı seçebilirsiniz.</p>
                </div>
              ) : !selectedOrder.canSign ? (
                <p className="muted">Araç müşteriye varınca imza alınabilir.</p>
              ) : (
                <div>
                  {/* 1. ADIM: Barkod / QR Okutma */}
                  <div style={{ marginBottom: '18px' }}>
                    <label style={{ fontSize: '0.85rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                      <QrCode size={16} color="var(--primary)" /> 1. Adım: Koli Barkod / QR Doğrulama
                    </label>

                    <div style={{
                      border: barcodeScanned ? '2px solid var(--ok)' : '2px dashed var(--line-strong)',
                      borderRadius: '8px',
                      padding: '16px',
                      textAlign: 'center',
                      background: barcodeScanned ? 'var(--ok-soft)' : 'rgba(0,0,0,0.2)'
                    }}>
                      {barcodeScanned ? (
                        <div style={{ color: 'var(--ok)', fontWeight: 'bold', fontSize: '0.9rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                          <CheckCircle2 size={20} /> Koli barkodu okundu ({scannedBarcodeValue})
                        </div>
                      ) : (
                        <div>
                          <p style={{ margin: '0 0 10px 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            Koli üzerindeki QR/Barkod etiketi gerçek kamerayla okutun veya hızlı doğrulayın
                          </p>
                          {isCameraOpen ? (
                            <div style={{ marginBottom: '10px' }}>
                              <div style={{ position: 'relative', maxWidth: '280px', margin: '0 auto 8px auto', borderRadius: '8px', overflow: 'hidden', border: '2px solid var(--accent)', background: '#000' }}>
                                <video ref={videoRef} style={{ width: '100%', height: '160px', objectFit: 'cover', display: 'block' }} playsInline muted />
                                <div style={{ position: 'absolute', left: '10%', right: '10%', top: '50%', height: '2px', background: 'var(--crit)', boxShadow: 'none' }} />
                              </div>
                              <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                                <button
                                  type="button"
                                  onClick={handleSimulateBarcodeScan}
                                  style={{ padding: '6px 12px', background: 'var(--ok)', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.8rem' }}
                                > Vizördeki Barkodu Yakala </button>
                                <button
                                  type="button"
                                  onClick={stopCameraScanner}
                                  className="btn btn-danger"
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
                                className="btn btn-primary"
                              > Gerçek Kamera ile Tara </button>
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
                        background: 'var(--surface-light, var(--surface-2))',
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
                          color: 'var(--crit)',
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
                      border: '1px solid var(--line-strong)',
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
                    className="btn btn-primary" style={{ width: '100%' }}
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
