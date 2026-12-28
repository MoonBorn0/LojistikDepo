import { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import {
  Truck, Van, MapPin, CheckCircle2, Check, QrCode, PenTool, RotateCcw, Clock
} from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { Plate, Skeleton } from './ui';
import SlideToConfirm from './SlideToConfirm';
import './driver.css';

function isFiniteNum(value) {
  return value !== null && value !== undefined && value !== '' && typeof value !== 'boolean' && Number.isFinite(Number(value));
}

function formatHours(hours) {
  if (!isFiniteNum(hours)) return '—';
  const n = Number(hours);
  if (n <= 0) return '0 dk';
  const totalMin = Math.round(n * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} dk`;
  if (m === 0) return `${h} sa`;
  return `${h} sa ${m} dk`;
}

function formatWeightKg(value) {
  if (!isFiniteNum(value)) return '—';
  return `${Math.round(Number(value)).toLocaleString('tr-TR')} kg`;
}

function orderStatusInfo(ord) {
  if (!ord) return { tone: '', label: '—' };
  if (ord.signed) return { tone: 'badge-ok', label: 'İmzalandı' };
  if (ord.status === 'TESLIM_EDILDI') return { tone: 'badge-warn', label: 'İmza bekliyor' };
  if (ord.canSign) return { tone: 'badge-warn', label: 'Kapıda' };
  return { tone: '', label: 'Yolda' };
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
  const confirmPanelRef = useRef(null);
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

  const handleSelectStop = (ord) => {
    if (submitting) return;
    setSelectedOrder(ord);
    if (typeof window !== 'undefined' && window.innerWidth < 900 && confirmPanelRef.current) {
      const reduced =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      confirmPanelRef.current.scrollIntoView({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'start'
      });
    }
  };

  if (loading) {
    return (
      <div className="panel drv-loading">
        <div className="drv-loading-text">Sürücü ekranı yükleniyor…</div>
        <Skeleton rows={4} height={22} />
      </div>
    );
  }

  const targetVehicleId = selectedVehicleId || shipmentData?.selectedVehicleId || shipmentData?.activeDelivery?.vehicle?.id;
  const selectedFromList = shipmentData?.vehicles?.find(v => String(v.id) === String(targetVehicleId));
  const activeVehicle = selectedFromList || shipmentData?.activeDelivery?.vehicle;
  const targetPlate = activeVehicle?.plate;
  const driverHour =
    driverHours.find(h => targetVehicleId && String(h.vehicleId) === String(targetVehicleId)) ||
    driverHours.find(h => targetPlate && h.plate === targetPlate) ||
    null;

  const drivingH = isFiniteNum(driverHour?.drivingHours) ? Math.max(0, Number(driverHour.drivingHours)) : null;
  const continuousH = isFiniteNum(driverHour?.continuousHours) ? Math.max(0, Number(driverHour.continuousHours)) : null;
  const remainingDailyH = isFiniteNum(driverHour?.remainingDailyH)
    ? Math.max(0, Number(driverHour.remainingDailyH))
    : drivingH !== null
      ? Math.max(0, 9 - drivingH)
      : null;
  const remainingContinuousH = isFiniteNum(driverHour?.remainingContinuousH)
    ? Math.max(0, Number(driverHour.remainingContinuousH))
    : continuousH !== null
      ? Math.max(0, 4.5 - continuousH)
      : null;
  const dailyPct = drivingH !== null ? Math.min(100, Math.round((drivingH / 9) * 100)) : null;
  const restRemainingH = isFiniteNum(driverHour?.restRemainingH) ? Math.max(0, Number(driverHour.restRemainingH)) : null;
  const restType = driverHour?.restType || (driverHour?.status === 'Dinleniyor' ? ((restRemainingH ?? 0) > 1 ? 'GUNLUK' : 'MOLA') : null);
  const isResting = Boolean(restType);
  const dailyTone = (drivingH !== null && drivingH >= 9) || (remainingDailyH !== null && remainingDailyH <= 0) || (dailyPct !== null && dailyPct >= 100)
    ? 'is-crit'
    : (dailyPct !== null && dailyPct > 80)
      ? 'is-warn'
      : 'is-ok';
  const continuousTone = continuousH !== null && continuousH >= 4.5
    ? 'is-crit'
    : continuousH !== null && continuousH >= 3.6
      ? 'is-warn'
      : '';
  const driverStateBadge = restType === 'GUNLUK'
    ? { tone: 'badge-warn', label: 'Günlük dinlenme' }
    : restType === 'YAKIT'
      ? { tone: 'badge-info', label: 'Yakıt alıyor' }
      : restType === 'MOLA'
        ? { tone: 'badge-warn', label: 'Molada' }
        : (driverHour?.onTrip || driverHour?.status === 'Transferde' || driverHour?.status === 'Yolda')
          ? { tone: 'badge-info', label: 'Sürüyor' }
          : { tone: 'badge-ok', label: 'Hazır' };

  const step1Done = barcodeScanned;
  const step2Done = recipientName.trim().length > 0;
  const step3Done = hasSignature;
  const currentStep = !step1Done ? 1 : !step2Done ? 2 : !step3Done ? 3 : null;
  const firstMissingReason = !step1Done
    ? 'Önce koli barkodunu okut'
    : !step2Done
      ? 'Teslim alanın adını yaz'
      : !step3Done
        ? 'İmza al'
        : '';

  const selectedStatus = orderStatusInfo(selectedOrder);

  return (
    <div className="drv-page">
      {/* Üst Başlık ve Araç */}
      <header className="drv-header">
        <div className="drv-title-group">
          <h1>Sürücü ekranı</h1>
          <p className="drv-subtitle">
            Sürücünün durak listesi, koli barkodu okutma ve imzalı teslim adımları.
          </p>
        </div>

        <div className="drv-vehicle-card">
          <div className="drv-vehicle-main">
            <span
              className={`drv-vehicle-icon${activeVehicle?.type === 'VAN' ? ' is-van' : ''}`}
              aria-hidden="true"
            >
              {activeVehicle?.type === 'VAN' ? <Van size={20} /> : <Truck size={20} />}
            </span>
            <div className="drv-vehicle-meta">
              <div className="drv-vehicle-plate-row">
                {activeVehicle?.plate ? (
                  <Plate value={activeVehicle.plate} />
                ) : (
                  <span className="drv-vehicle-empty">Araç atanmadı</span>
                )}
                {activeVehicle && (
                  <span className="badge badge-ok">Görevde</span>
                )}
              </div>
              {activeVehicle?.driverName && (
                <div className="drv-vehicle-driver">
                  Sürücü: {activeVehicle.driverName}
                </div>
              )}
            </div>
          </div>

          {shipmentData?.vehicles?.length > 1 && (
            <select
              className="drv-vehicle-select"
              value={selectedVehicleId}
              disabled={submitting}
              onChange={(e) => loadDriverData(e.target.value)}
              aria-label="Araç seç"
            >
              {shipmentData.vehicles.map(v => (
                <option key={v.id} value={v.id}>{v.plate} - {v.driverName}</option>
              ))}
            </select>
          )}
        </div>
      </header>

      <div className="drv-grid">
        {/* Seçili teslimat ve onay adımları */}
        <section ref={confirmPanelRef} className="panel drv-confirm">
          <div className="panel-header">
            <h2 className="drv-panel-title">
              <PenTool size={18} className="drv-panel-icon" aria-hidden="true" />
              Teslimat onayı
            </h2>
            {selectedOrder && (
              <span className={`badge ${selectedStatus.tone}`}>{selectedStatus.label}</span>
            )}
          </div>

          {selectedOrder ? (
            <div>
              <div className="drv-selected-box">
                <div className="drv-selected-head">
                  <span className="drv-selected-kicker">Seçili teslimat</span>
                </div>
                <div className="drv-selected-name">{selectedOrder.customerName}</div>
                <div className="drv-selected-meta">
                  <span>{selectedOrder.barcode || '—'}</span>
                  <span>Yük: {formatWeightKg(selectedOrder.demandKg)}</span>
                  <span>Durum: {selectedStatus.label}</span>
                </div>
              </div>

              {selectedOrder.signed ? (
                <div className="drv-signed-box">
                  <CheckCircle2 size={40} aria-hidden="true" />
                  <h3>Bu teslimat tamamlandı ve imza kaydedildi.</h3>
                  <p>Sonraki durağı seçebilirsiniz.</p>
                </div>
              ) : !selectedOrder.canSign ? (
                <p className="drv-wait-note">Araç müşteriye varınca imza alınabilir.</p>
              ) : (
                <div>
                  <ol className="drv-steps">
                    {/* 1. Adım: Koli barkodu */}
                    <li
                      className={`drv-step${step1Done ? ' is-done' : ''}${currentStep === 1 ? ' is-current' : ''}`}
                    >
                      <div className="drv-step-head">
                        <div className="drv-step-title-row">
                          <span className="drv-step-num" aria-hidden="true">
                            {step1Done ? <Check size={16} strokeWidth={2.5} /> : '1'}
                          </span>
                          <span className="drv-step-title">Koli barkodu</span>
                        </div>
                        {step1Done && <span className="sr-only">Tamamlandı</span>}
                      </div>

                      <div className={`drv-scan-box${step1Done ? ' is-done' : ''}`}>
                        {step1Done ? (
                          <div className="drv-scan-done">
                            <CheckCircle2 size={20} aria-hidden="true" />
                            <span>Koli barkodu okundu ({scannedBarcodeValue})</span>
                          </div>
                        ) : isCameraOpen ? (
                          <div className="drv-camera-wrap">
                            <div className="drv-camera-frame">
                              <video
                                ref={videoRef}
                                className="drv-camera-video"
                                playsInline
                                muted
                              />
                              <div className="drv-camera-line" aria-hidden="true" />
                            </div>
                            <div className="drv-scan-actions">
                              <button
                                type="button"
                                onClick={handleSimulateBarcodeScan}
                                className="btn btn-primary drv-btn"
                              >
                                Barkodu elle doğrula
                              </button>
                              <button
                                type="button"
                                onClick={stopCameraScanner}
                                className="btn btn-danger drv-btn"
                              >
                                Kapat
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="drv-scan-hint">
                              Koli üzerindeki barkodu kamerayla okutun veya elle doğrulayın.
                            </p>
                            <div className="drv-scan-actions">
                              <button
                                type="button"
                                onClick={startCameraScanner}
                                className="btn btn-primary drv-btn"
                              >
                                <QrCode size={18} aria-hidden="true" />
                                Kamerayla okut
                              </button>
                              <button
                                type="button"
                                onClick={handleSimulateBarcodeScan}
                                className="btn drv-btn"
                              >
                                Barkodu elle doğrula
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </li>

                    {/* 2. Adım: Teslim alan */}
                    <li
                      className={`drv-step${step2Done ? ' is-done' : ''}${currentStep === 2 ? ' is-current' : ''}`}
                    >
                      <div className="drv-step-head">
                        <div className="drv-step-title-row">
                          <span className="drv-step-num" aria-hidden="true">
                            {step2Done ? <Check size={16} strokeWidth={2.5} /> : '2'}
                          </span>
                          <label htmlFor="drv-recipient-input" className="drv-step-title drv-step-label">
                            Teslim alan
                          </label>
                        </div>
                        {step2Done && <span className="sr-only">Tamamlandı</span>}
                      </div>

                      <input
                        id="drv-recipient-input"
                        type="text"
                        className="drv-input"
                        placeholder="Örn. Ahmet Demir"
                        value={recipientName}
                        onChange={(e) => setRecipientName(e.target.value)}
                        autoComplete="name"
                      />
                    </li>

                    {/* 3. Adım: İmza */}
                    <li
                      className={`drv-step${step3Done ? ' is-done' : ''}${currentStep === 3 ? ' is-current' : ''}`}
                    >
                      <div className="drv-step-head">
                        <div className="drv-step-title-row">
                          <span className="drv-step-num" aria-hidden="true">
                            {step3Done ? <Check size={16} strokeWidth={2.5} /> : '3'}
                          </span>
                          <span className="drv-step-title">İmza</span>
                        </div>
                        <button
                          type="button"
                          onClick={clearSignature}
                          className="drv-btn-clear"
                          disabled={!hasSignature || submitting}
                        >
                          <RotateCcw size={16} aria-hidden="true" />
                          Temizle
                        </button>
                      </div>

                      <div className="drv-sig-pad">
                        <canvas
                          ref={canvasRef}
                          width={400}
                          height={140}
                          className="drv-sig-canvas"
                          aria-label="İmza alanı"
                          onMouseDown={startDrawing}
                          onMouseMove={draw}
                          onMouseUp={stopDrawing}
                          onMouseLeave={stopDrawing}
                          onTouchStart={startDrawing}
                          onTouchMove={draw}
                          onTouchEnd={stopDrawing}
                        />
                        <div className="drv-sig-guide" aria-hidden="true">
                          <span className="drv-sig-baseline" />
                          {!hasSignature && (
                            <span className="drv-sig-hint">Buraya imzala</span>
                          )}
                        </div>
                      </div>
                    </li>
                  </ol>

                  <SlideToConfirm
                    label="Teslim etmek için kaydır"
                    busyLabel="Kaydediliyor…"
                    disabled={Boolean(firstMissingReason)}
                    disabledReason={firstMissingReason}
                    busy={submitting}
                    onConfirm={handleCompleteDelivery}
                  />
                </div>
              )}
            </div>
          ) : (
            <p className="drv-wait-note">Durak listesinden bir teslimat seçin.</p>
          )}
        </section>

        {/* Dağıtım durakları listesi */}
        <section className="panel drv-stops">
          <div className="panel-header">
            <h2 className="drv-panel-title">
              <MapPin size={18} className="drv-panel-icon" aria-hidden="true" />
              Dağıtım durakları
            </h2>
            {shipmentData?.orders?.length > 0 && (
              <span className="panel-sub">{shipmentData.orders.length} durak</span>
            )}
          </div>

          <div className="drv-stop-list">
            {!shipmentData?.orders?.length && (
              <p className="drv-hours-empty">Bu araçta teslimat yok.</p>
            )}
            {shipmentData?.orders?.map((ord, idx) => {
              const isSelected = selectedOrder?.id === ord.id;
              const isDelivered = ord.status === 'TESLIM_EDILDI';
              const status = orderStatusInfo(ord);

              return (
                <button
                  key={ord.id}
                  type="button"
                  className={`drv-stop-btn${isSelected ? ' is-selected' : ''}${isDelivered ? ' is-delivered' : ''}`}
                  aria-pressed={isSelected}
                  disabled={submitting}
                  onClick={() => handleSelectStop(ord)}
                >
                  <span
                    className={`drv-stop-index${isDelivered ? ' is-done' : ''}`}
                    aria-hidden="true"
                  >
                    {isDelivered ? <Check size={16} strokeWidth={2.5} /> : idx + 1}
                  </span>
                  <span className="drv-stop-body">
                    <span className="drv-stop-top">
                      <span className="drv-stop-name">{ord.customerName}</span>
                      <span className={`badge ${status.tone}`}>{status.label}</span>
                    </span>
                    <span className="drv-stop-meta">
                      {ord.customerAddress || '—'} · {formatWeightKg(ord.demandKg)}
                    </span>
                    <span className="drv-stop-code">{ord.barcode || '—'}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Çalışma süresi */}
        <section className="panel drv-hours">
          <div className="panel-header">
            <h2 className="drv-panel-title">
              <Clock size={18} className="drv-panel-icon" aria-hidden="true" />
              Çalışma süresi
            </h2>
            {driverHour && (
              <span className={`badge ${driverStateBadge.tone}`}>{driverStateBadge.label}</span>
            )}
          </div>

          {!driverHour ? (
            <p className="drv-hours-empty">
              {activeVehicle?.type === 'VAN'
                ? 'Çalışma süresi takibi yalnızca kamyonlar için geçerlidir.'
                : (hoursLoaded ? 'Bu araç için çalışma süresi kaydı bulunmuyor.' : 'Çalışma süresi yükleniyor…')}
            </p>
          ) : (
            <div>
              {isResting && (
                <div
                  role="alert"
                  className={`drv-rest-alert${restType === 'YAKIT' ? ' is-fuel' : ''}`}
                >
                  <div className="drv-rest-title">
                    {restType === 'GUNLUK'
                      ? (restRemainingH !== null
                        ? `Günlük dinlenme · ${formatHours(restRemainingH)} kaldı`
                        : 'Günlük dinlenme')
                      : restType === 'YAKIT'
                        ? (restRemainingH !== null && restRemainingH > 0
                          ? `Yakıt alıyor · ${formatHours(restRemainingH)} kaldı`
                          : 'Yakıt alıyor')
                        : (restRemainingH !== null
                          ? `Mola · ${formatHours(restRemainingH)} kaldı`
                          : 'Mola')}
                  </div>
                  <div className="drv-rest-desc">
                    {restType === 'GUNLUK'
                      ? 'Günlük 9 saat sürüş doldu; 11 saat günlük dinlenme.'
                      : restType === 'YAKIT'
                        ? 'Araç istasyonda yakıt alıyor.'
                        : 'Kesintisiz 4,5 saat doldu; 45 dk mola.'}
                  </div>
                </div>
              )}

              <div className="drv-hours-grid">
                <div className="drv-hours-card">
                  <div className="drv-hours-label">Bugünkü sürüş</div>
                  <div className="drv-hours-val">{formatHours(drivingH)}</div>
                  <div className="drv-hours-note">9 sa günlük sınır</div>
                </div>

                <div className="drv-hours-card">
                  <div className="drv-hours-label">Bugün kalan</div>
                  <div className={`drv-hours-val ${dailyTone}`}>
                    {formatHours(remainingDailyH)}
                  </div>
                  <div className="drv-hours-note">
                    {dailyPct !== null ? `%${dailyPct} kullanıldı` : '—'}
                  </div>
                </div>

                <div className="drv-hours-card">
                  <div className="drv-hours-label">Kesintisiz sürüş</div>
                  <div className={`drv-hours-val${continuousTone ? ` ${continuousTone}` : ''}`}>
                    {continuousH !== null ? `${formatHours(continuousH)} / 4,5 sa` : '—'}
                  </div>
                  <div className="drv-hours-note">
                    {isResting
                      ? (restType === 'GUNLUK'
                        ? 'Günlük dinlenme sürüyor'
                        : restType === 'YAKIT'
                          ? 'Araç istasyonda yakıt alıyor'
                          : 'Zorunlu mola sürüyor')
                      : remainingContinuousH !== null
                        ? `Sonraki zorunlu molaya ${formatHours(remainingContinuousH)} kaldı`
                        : '—'}
                  </div>
                </div>
              </div>

              <div className="drv-hours-track">
                <div
                  className={`drv-hours-bar${dailyTone !== 'is-ok' ? ` ${dailyTone}` : ''}`}
                  style={{ width: `${dailyPct ?? 0}%` }}
                />
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
