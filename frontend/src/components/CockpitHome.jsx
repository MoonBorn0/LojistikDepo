import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Truck, MapPin, Gauge, Radio, Video, 
  Warehouse, ArrowRight, ShieldCheck, Download, Sparkles,
  CheckCircle, Activity, Fuel, DollarSign, Layers,
  Volume2, VolumeX, Sliders, BatteryCharging, Disc,
  Mic, Send, Minus, X, ChevronUp, ChevronDown, Signal, Power
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend } from 'recharts';
import jsPDF from 'jspdf';
import 'jspdf-autotable';
import toast from 'react-hot-toast';
import { io } from 'socket.io-client';
import { API_URL } from '../config';

export default function CockpitHome({ role: _role }) {
  const navigate = useNavigate();
  const [activeDrawer, setActiveDrawer] = useState(null); // 'gps' | 'depot' | 'telemetry' | 'fleet' | 'cameras' | null
  
  // Real database states
  const [warehouses, setWarehouses] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [otifStats, setOtifStats] = useState(null);
  const [stats, setStats] = useState({ 
    chartData: [], 
    logs: [], 
    fleetStatus: [], 
    totalFuelCost: '0', 
    aiPredictions: [], 
    totalRevenue: '0' 
  });

  // Açılır / Kapanır Telsiz Modeli Durumları
  const [isRadioOpen, setIsRadioOpen] = useState(false);
  const [radioChannel, setRadioChannel] = useState(16);
  const [isPttActive, setIsPttActive] = useState(false);
  const [customDispatchText, setCustomDispatchText] = useState('');
  const [radioTransmitting, setRadioTransmitting] = useState(false);
  const [radioLogs, setRadioLogs] = useState([
    { id: 1, sender: 'MERKEZ DİSPEÇER', time: '17:40', text: 'Kaptan, Bolu Tüneli geçişi için hızınızı 80 km/s olarak koruyunuz. Rampa #04 hazır.' },
    { id: 2, sender: 'ARAÇ SESLİ YANIT (34 ABC 123)', time: '17:42', text: 'Anlaşıldı merkez, Bolu çıkışındayız. Hızımız 88 km/s, 19:45 gibi bölgedeyiz.' }
  ]);

  const RADIO_CHANNELS = {
    16: { name: 'ANA FİLO & DİSPEÇER', freq: '446.00625 MHz', desc: 'Genel operasyon ve sevkiyat emirleri' },
    19: { name: 'OTOYOL & KAPTANLAR', freq: '446.04375 MHz', desc: 'Güzergah trafik ve yol durumu' },
    9:  { name: 'ACİL DURUM & YARDIM', freq: '446.09375 MHz', desc: 'Arıza, kaza ve acil yardım kanalı' },
    4:  { name: 'RAMPA & DEPO KONTROL', freq: '446.03125 MHz', desc: 'Gebze & Bolu depo yükleme kapıları' }
  };

  // Telsiz Sesli Asistanı (Web Speech API + Squelch Beep)
  const [radioVoiceEnabled, setRadioVoiceEnabled] = useState(false);
  const radioVoiceRef = useRef(false);
  useEffect(() => {
    radioVoiceRef.current = radioVoiceEnabled;
  }, [radioVoiceEnabled]);

  // CanBus OBD-II Canlı Dinamik Telemetri Değerleri
  const [telemetry, setTelemetry] = useState({
    rpm: 1420,
    gear: 'D11',
    instantFuel: 28.4,
    oilTemp: 91,
    batteryVoltage: 24.3,
    brakeTemp: 138,
    tirePressures: [8.6, 8.6, 8.4, 8.4, 8.5, 8.5]
  });

  // Gerçekçi CanBus Değişim Simülatörü
  useEffect(() => {
    const tInterval = setInterval(() => {
      setTelemetry(prev => {
        const deltaRpm = Math.floor(Math.random() * 60) - 30;
        const newRpm = Math.max(1280, Math.min(1620, prev.rpm + deltaRpm));
        const newFuel = +(27.8 + (newRpm - 1280) * 0.008).toFixed(1);
        return {
          ...prev,
          rpm: newRpm,
          gear: newRpm > 1500 ? 'D12' : (newRpm < 1350 ? 'D10' : 'D11'),
          instantFuel: newFuel,
          batteryVoltage: +(24.2 + Math.random() * 0.2).toFixed(1)
        };
      });
    }, 2000);
    return () => clearInterval(tInterval);
  }, []);

  // Telsiz Bip & Mandal Ses Tonu (AudioContext)
  const playRadioBeep = (type = 'roger') => {
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      if (type === 'roger') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1150, audioCtx.currentTime);
        osc.frequency.setValueAtTime(850, audioCtx.currentTime + 0.07);
        gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.16);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.16);
      } else if (type === 'ptt_on') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(650, audioCtx.currentTime);
        osc.frequency.setValueAtTime(1300, audioCtx.currentTime + 0.04);
        gain.gain.setValueAtTime(0.14, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.08);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.08);
      }
    } catch {}
  };

  // Telsiz Sesli Anons Fonksiyonu (Web Speech API)
  const speakDispatch = (text, sender = 'MERKEZ DİSPEÇER') => {
    const timeNow = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    setRadioLogs(prev => [
      { id: Date.now(), sender, time: timeNow, text },
      ...prev.slice(0, 15)
    ]);
    if (!radioVoiceRef.current) return;
    playRadioBeep('roger');
    setRadioTransmitting(true);
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'tr-TR';
      utterance.rate = 1.05;
      utterance.pitch = 0.95;
      utterance.onend = () => setRadioTransmitting(false);
      utterance.onerror = () => setRadioTransmitting(false);
      window.speechSynthesis.speak(utterance);
    } else {
      setTimeout(() => setRadioTransmitting(false), 2000);
    }
  };

  const handlePttDown = () => {
    setIsPttActive(true);
    setRadioVoiceEnabled(true);
    playRadioBeep('ptt_on');
  };

  const handlePttUp = (announcementText) => {
    setIsPttActive(false);
    playRadioBeep('roger');
    const msg = announcementText || customDispatchText || 'MoonBorn Filo Dispeçer: Rampa hazırlığı ve güzergah kontrolü sağlandı.';
    speakDispatch(msg, 'KOKPİT TELSİZİ (PTT)');
    if (customDispatchText) setCustomDispatchText('');
  };

  useEffect(() => {
    const socket = io(API_URL);

    socket.on('proximity_alert', (data) => {
      speakDispatch(`MoonBorn Filo Kontrol: ${data.vehiclePlate} plakalı araç, hedef ${data.targetWarehouse} deposuna yaklaştı. Rampa hazırlığı yapınız.`);
    });

    socket.on('new_sale', (data) => {
      speakDispatch(`Yeni satış kaydedildi: ${data.message}`);
    });

    socket.on('transfer_completed', (data) => {
      if (data.message) speakDispatch(data.message);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    const loadData = () => {
      fetch(`${API_URL}/api/warehouses`)
        .then(res => res.json())
        .then(data => setWarehouses(data))
        .catch(() => {});
      fetch(`${API_URL}/api/vehicles`)
        .then(res => res.json())
        .then(data => setVehicles(data))
        .catch(() => {});
      fetch(`${API_URL}/api/dashboard-stats`)
        .then(res => res.json())
        .then(data => setStats(data))
        .catch(() => {});
      fetch(`${API_URL}/api/stats/otif`)
        .then(res => res.json())
        .then(data => setOtifStats(data))
        .catch(() => {});
    };

    loadData();
    const interval = setInterval(loadData, 10000);
    return () => clearInterval(interval);
  }, []);

  // Warehouse distribution chart data (handles both API formats and falls back to warehouses state)
  const warehouseChartData = (stats.chartData && stats.chartData.length > 0)
    ? stats.chartData.map(item => ({
        name: item.name || 'Depo',
        fullName: item.fullName || item.name || 'Depo',
        toplamUrun: Number(item.toplamUrun ?? item.MevcutStok ?? 0)
      }))
    : warehouses.map(w => ({
        name: (w.name || '').split(' ')[0] || 'Depo',
        fullName: w.name || 'Depo',
        toplamUrun: (w.products || []).reduce((acc, p) => acc + (p.quantity || 0), 0)
      }));

  // Primary active vehicle to showcase in cockpit
  const activeVehicle = vehicles.find(v => v.status === 'Transferde' || v.status === 'Yolda') || vehicles[0] || {
    plate: 'TR-34-LOG-992',
    driverName: 'S. Yılmaz',
    status: 'Yolda'
  };

  const handleExportPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text("MoonBorn Logistics - Sistem Loglari Raporu", 14, 22);
    const tableColumn = ["Tarih", "Islem Turu", "Detaylar"];
    const tableRows = [];
    (stats.logs || []).forEach(log => {
      tableRows.push([new Date(log.createdAt).toLocaleString(), log.action, log.details]);
    });
    doc.autoTable({ 
      head: [tableColumn], 
      body: tableRows, 
      startY: 30, 
      styles: { fontSize: 9 }, 
      headStyles: { fillColor: [0, 229, 255] } 
    });
    doc.save(`MoonBorn_Log_${new Date().toLocaleDateString()}.pdf`);
    toast.success("PDF Raporu başarıyla indirildi!");
  };

  return (
    <div className="w-full text-slate-100 font-sans pb-16">
      
      {/* Interactive Cockpit Frame */}
      <div className="relative w-full rounded-2xl overflow-hidden border border-cyan-500/30 shadow-[0_0_60px_rgba(0,0,0,0.8)] bg-slate-950 mb-6 max-w-[1920px] mx-auto">
        
        {/* 1920x1080 FHD Indicator Badge */}
        <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
          <span className="text-[11px] font-mono font-bold text-cyan-300 bg-slate-900/90 backdrop-blur-md px-3 py-1.5 rounded-lg border border-cyan-400/50 shadow-[0_0_15px_rgba(0,229,255,0.25)] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse"></span>
            1920×1080 FHD CANLI KOKPİT
          </span>
        </div>

        {/* Primary Cockpit Background Video (1920x1080) — public/intro.mp4 yoksa poster görseli görünür */}
        <video
          poster="/truck_cockpit_1920x1080.jpg"
          autoPlay
          muted
          loop
          playsInline
          width="1920"
          height="1080"
          className="w-full h-auto object-cover select-none pointer-events-none block aspect-[16/9]"
        >
          <source src="/intro.mp4" type="video/mp4" />
        </video>

        {/* Cockpit Subtle Overlay */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/30 pointer-events-none"></div>

        {/* ======================================================== */}
        {/* ENTEGRE KOKPİT EKRANLARI VE GÖSTERGELERİ (EMBEDDED HUD)  */}
        {/* ======================================================== */}

        {/* 1. SOL DİJİTAL AYNA MONİTÖRÜ (A-Sütunu LCD Ekranı) */}
        <div 
          style={{ top: '21.5%', left: '10.7%', width: '9.9%', height: '27.6%' }}
          className="cockpit-embedded-screen absolute rounded-xl border border-white/25 bg-transparent hover:border-white/80 hover:bg-white/[0.08] hover:shadow-[0_0_25px_rgba(255,255,255,0.25)] transition-all cursor-pointer group flex flex-col justify-between p-1.5 z-10"
          onClick={() => setActiveDrawer('cameras')}
          title="Sol Dijital Ayna & 360° Kamera (Açmak için tıklayın)"
        >
          {/* Header Status */}
          <div className="flex items-center justify-between px-1.5 py-0.5 bg-black/40 backdrop-blur-sm rounded-t-lg border-b border-white/10 text-[9px] font-mono font-medium text-slate-200">
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-white/70 animate-pulse"></span>
              AYNA (SOL)
            </span>
            <span className="text-[8px] text-slate-300 font-semibold flex items-center gap-0.5">
              <span className="w-1 h-1 rounded-full bg-white/80 animate-ping"></span>REC
            </span>
          </div>

          {/* Center Interactive Hover Prompt */}
          <div className="opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex flex-col items-center justify-center my-auto px-1 text-center pointer-events-none">
            <Video className="w-5 h-5 text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.6)] mb-1 animate-bounce" />
            <span className="text-[9px] font-mono font-bold text-white bg-black/80 border border-white/30 px-2 py-0.5 rounded shadow backdrop-blur-md">
              KAMERA AÇ
            </span>
          </div>

          {/* Footer Action Bar */}
          <div className="px-1.5 py-0.5 bg-black/40 backdrop-blur-sm rounded-b-lg border-t border-white/10 text-center">
            <span className="text-[8.5px] font-mono text-slate-300 group-hover:text-white flex items-center justify-center gap-1 font-semibold">
              <Video className="w-3 h-3 text-slate-300" /> 360° Görüş
            </span>
          </div>
        </div>

        {/* 2. DİJİTAL GÖSTERGE PANELİ / HIZ & MOTOR TELEMETRİSİ */}
        <div 
          style={{ top: '52.8%', left: '26.3%', width: '16.9%', height: '11.6%' }}
          className="cockpit-embedded-screen absolute rounded-2xl border border-white/25 bg-transparent hover:border-white/80 hover:bg-white/[0.08] hover:shadow-[0_0_25px_rgba(255,255,255,0.25)] transition-all cursor-pointer group flex flex-col justify-between p-1 z-10"
          onClick={() => setActiveDrawer('telemetry')}
          title="Dijital Gösterge Paneli & Telemetri Analizi (Açmak için tıklayın)"
        >
          {/* Header Status */}
          <div className="flex items-center justify-between px-2 py-0.5 bg-black/40 backdrop-blur-sm rounded-t-xl border-b border-white/10 text-[8.5px] font-mono font-medium text-slate-200">
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-white/70 animate-pulse"></span>
              GÖSTERGE & TELEMETRİ
            </span>
            <span className="text-[8.5px] bg-white/10 text-white border border-white/15 px-1.5 py-0.2 rounded font-semibold">
              88 KM/S • D7
            </span>
          </div>

          {/* Center Interactive Hover Prompt */}
          <div className="opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center gap-1 my-auto text-center pointer-events-none">
            <Gauge className="w-4 h-4 text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.6)]" />
            <span className="text-[8.5px] font-mono font-bold text-white bg-black/80 border border-white/30 px-2 py-0.5 rounded shadow backdrop-blur-md">
              TELEMETRİ AÇ ➔
            </span>
          </div>

          {/* Footer Action Bar */}
          <div className="px-2 py-0.5 bg-black/40 backdrop-blur-sm rounded-b-xl border-t border-white/10 flex items-center justify-between text-[8px] font-mono">
            <span className="text-slate-300">Motor: 89°C • Aks: Normal</span>
            <span className="text-white font-bold group-hover:underline flex items-center gap-0.5">
              Detay <ArrowRight className="w-2.5 h-2.5" />
            </span>
          </div>
        </div>

        {/* 3. DİREKSİYON MERKEZİ & FİLO TELSİZİ KONTROL HUB'I */}
        <div 
          style={{ top: '68.5%', left: '27.5%', width: '6.5%', height: '8.5%' }}
          className="cockpit-embedded-screen absolute rounded-full border border-white/25 bg-black/25 backdrop-blur-sm hover:border-white/80 hover:bg-white/[0.1] hover:shadow-[0_0_20px_rgba(255,255,255,0.3)] cursor-pointer group flex flex-col items-center justify-center p-1 z-10 transition-all hover:scale-110"
          onClick={() => setIsRadioOpen(prev => !prev)}
          title="Direksiyon Telsiz Modeli (Açmak / Kapatmak için tıklayın)"
        >
          <Radio className="w-3.5 h-3.5 text-slate-200 group-hover:scale-110 group-hover:text-white transition-all" />
          <span className="text-[7.5px] font-mono font-semibold text-slate-300 group-hover:text-white leading-tight mt-0.5">
            {isRadioOpen ? 'TELSİZİ KAPAT' : 'FİLO TELSİZ'}
          </span>
        </div>

        {/* 4. ORTA KONSOL MULTİMEDYA & DOKUNMATİK GPS EKRANI */}
        <div 
          style={{ top: '51.4%', left: '51.0%', width: '13.3%', height: '14.8%' }}
          className="cockpit-embedded-screen absolute rounded-xl border border-white/25 bg-transparent hover:border-white/80 hover:bg-white/[0.08] hover:shadow-[0_0_25px_rgba(255,255,255,0.25)] transition-all cursor-pointer group flex flex-col justify-between p-1 z-10"
          onClick={() => setActiveDrawer('gps')}
          title="Merkezi Dokunmatik Konsol & GPS Canlı Harita (Açmak için tıklayın)"
        >
          {/* Header Status */}
          <div className="flex items-center justify-between px-2 py-0.5 bg-black/40 backdrop-blur-sm rounded-t-lg border-b border-white/10 text-[8.5px] font-mono font-medium text-slate-200">
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-white/70 animate-ping"></span>
              GPS & CANLI HARİTA
            </span>
            <span className="text-[7.5px] bg-white/10 text-white border border-white/15 px-1 py-0.2 rounded font-semibold">
              CANLI ROTA
            </span>
          </div>

          {/* Center Interactive Hover Prompt */}
          <div className="opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center gap-1 my-auto text-center pointer-events-none">
            <MapPin className="w-4 h-4 text-white drop-shadow-[0_0_10px_rgba(255,255,255,0.6)] animate-pulse" />
            <span className="text-[8.5px] font-mono font-bold text-white bg-black/80 border border-white/30 px-2 py-0.5 rounded shadow backdrop-blur-md">
              CANLI HARİTAYI AÇ ➔
            </span>
          </div>

          {/* Footer Action Bar */}
          <div className="px-2 py-0.5 bg-black/40 backdrop-blur-sm rounded-b-lg border-t border-white/10 flex items-center justify-between text-[8px] font-mono">
            <span className="text-slate-300">O-4 Anadolu Otoyolu</span>
            <span className="text-white font-bold group-hover:underline flex items-center gap-0.5">
              Harita <ArrowRight className="w-2.5 h-2.5" />
            </span>
          </div>
        </div>

        {/* 5. TORPİDO ÜSTÜ TELSİZ VE LOJİSTİK/DEPO KONSOLU */}
        <div 
          style={{ top: '44.0%', left: '61.5%', width: '8.6%', height: '6.5%' }}
          className="cockpit-embedded-screen absolute rounded-lg border border-white/25 bg-transparent hover:border-white/80 hover:bg-white/[0.08] hover:shadow-[0_0_20px_rgba(255,255,255,0.25)] transition-all cursor-pointer group flex flex-col justify-between p-0.5 z-10"
          onClick={() => setActiveDrawer('depot')}
          title="Lojistik İrsaliye & Depo Rampa Rezervasyonu (Açmak için tıklayın)"
        >
          {/* Header Status */}
          <div className="flex items-center justify-between px-1 py-0.2 bg-black/40 backdrop-blur-sm rounded-t text-[8px] font-mono font-medium text-slate-200">
            <span className="flex items-center gap-0.5">
              <Warehouse className="w-2.5 h-2.5 text-slate-300" />
              DEPO & YÜK
            </span>
            <span className="text-[7.5px] text-slate-300 font-semibold">18 PALET</span>
          </div>

          {/* Footer Bar */}
          <div className="px-1 py-0.2 bg-black/40 backdrop-blur-sm rounded-b border-t border-white/10 flex items-center justify-between text-[7.5px] font-mono">
            <span className="text-slate-300">Rampa #04</span>
            <span className="text-white font-bold group-hover:underline flex items-center gap-0.5">
              Depo <ArrowRight className="w-2 h-2" />
            </span>
          </div>
        </div>

        {/* 6. SAĞ DİJİTAL AYNA MONİTÖRÜ (A-Sütunu LCD Ekranı) */}
        <div 
          style={{ top: '22.7%', left: '84.9%', width: '7.8%', height: '17.6%' }}
          className="cockpit-embedded-screen absolute rounded-xl border border-white/25 bg-transparent hover:border-white/80 hover:bg-white/[0.08] hover:shadow-[0_0_25px_rgba(255,255,255,0.25)] transition-all cursor-pointer group flex flex-col justify-between p-1 z-10"
          onClick={() => setActiveDrawer('cameras')}
          title="Sağ Dijital Ayna & Kör Nokta Kamerası (Açmak için tıklayın)"
        >
          {/* Header Status */}
          <div className="flex items-center justify-between px-1 py-0.5 bg-black/40 backdrop-blur-sm rounded-t-lg border-b border-white/10 text-[8.5px] font-mono font-medium text-slate-200">
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-white/70 animate-pulse"></span>
              AYNA (SAĞ)
            </span>
            <span className="text-[7.5px] text-slate-300 font-semibold">RADAR</span>
          </div>

          {/* Center Interactive Hover Prompt */}
          <div className="opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex flex-col items-center justify-center my-auto px-1 text-center pointer-events-none">
            <Video className="w-4 h-4 text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.6)] mb-0.5 animate-bounce" />
            <span className="text-[8.5px] font-mono font-bold text-white bg-black/80 border border-white/30 px-1.5 py-0.5 rounded shadow backdrop-blur-md">
              KÖR NOKTA
            </span>
          </div>

          {/* Footer Action Bar */}
          <div className="px-1 py-0.5 bg-black/40 backdrop-blur-sm rounded-b-lg border-t border-white/10 text-center">
            <span className="text-[8px] font-mono text-slate-300 group-hover:text-white flex items-center justify-center gap-1 font-semibold">
              <Video className="w-2.5 h-2.5 text-slate-300" /> Sağ Şerit
            </span>
          </div>
        </div>

        {/* Bottom In-Image Status HUD Overlay Ribbon */}
        <div className="absolute bottom-3 left-4 right-4 bg-black/40 backdrop-blur-md rounded-xl p-3 border border-white/15 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
          <div className="flex items-center space-x-4">
            <div className="flex items-center gap-2">
              <span className="text-slate-400">Hedef Rampa:</span>
              <span className="text-white font-semibold flex items-center gap-1.5">
                <Warehouse className="w-4 h-4 text-slate-300" /> Gebze Lojistik Köyü (Depo #04)
              </span>
            </div>
            <div className="hidden md:flex items-center gap-2 border-l border-white/10 pl-4">
              <span className="text-slate-400">Kalan Mesafe:</span>
              <span className="text-slate-200 font-bold">142 km (~1 sa 45 dk)</span>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <span className="text-slate-400 hidden sm:inline">Kokpit Modülü:</span>
            <button 
              onClick={() => setActiveDrawer('gps')} 
              className="px-3 py-1 bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white rounded-lg border border-white/20 text-xs font-medium transition-all"
            >
              GPS Harita
            </button>
            <button 
              onClick={() => setActiveDrawer('depot')} 
              className="px-3 py-1 bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white rounded-lg border border-white/20 text-xs font-medium transition-all"
            >
              Depo / Yük
            </button>
            <button 
              onClick={() => setActiveDrawer('telemetry')} 
              className="px-3 py-1 bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white rounded-lg border border-white/20 text-xs font-medium transition-all"
            >
              Telemetri
            </button>
          </div>
        </div>

      </div>

      {/* MoonBorn Control Suite HUD Banner - Tırın Altında */}
      <div className="w-full bg-[#090d16]/90 backdrop-blur-md border border-cyan-500/20 rounded-2xl p-4 mb-4 flex flex-wrap items-center justify-between gap-4 shadow-[0_4px_25px_rgba(0,229,255,0.08)]">
        <div className="flex items-center space-x-4">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-700 flex items-center justify-center shadow-[0_0_20px_rgba(0,229,255,0.4)]">
            <Truck className="text-white w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="font-bold tracking-wider text-lg text-white">MoonBorn Logistics</span>
              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/30">Cockpit OS v4.2</span>
            </div>
            <p className="text-xs text-slate-400 font-mono">
              FİLO & DEPO KONTROL SUITE • AKTİF ARAÇ: <span className="text-cyan-300 font-semibold">{activeVehicle.plate}</span>
            </p>
          </div>
        </div>

        {/* Navigation Shortcuts & Telsiz Sesli Asistanı */}
        <div className="flex flex-wrap items-center gap-2 bg-slate-900/80 px-3 py-1.5 rounded-full border border-slate-700/60 font-mono text-xs">
          <span className="text-slate-400 px-2 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-cyan-400" /> Kısayollar:
          </span>
          <button 
            onClick={() => setActiveDrawer('gps')} 
            className="px-3 py-1 rounded-full hover:bg-cyan-500/20 text-slate-300 hover:text-cyan-300 transition-all flex items-center gap-1.5 border border-transparent hover:border-cyan-500/30"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse"></span> GPS & Harita
          </button>
          <button 
            onClick={() => setActiveDrawer('depot')} 
            className="px-3 py-1 rounded-full hover:bg-emerald-500/20 text-slate-300 hover:text-emerald-300 transition-all flex items-center gap-1.5 border border-transparent hover:border-emerald-500/30"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span> Depo & İrsaliye
          </button>
          <button 
            onClick={() => setActiveDrawer('telemetry')} 
            className="px-3 py-1 rounded-full hover:bg-amber-500/20 text-slate-300 hover:text-amber-300 transition-all flex items-center gap-1.5 border border-transparent hover:border-amber-500/30"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span> CanBus & Hız
          </button>
          <button 
            onClick={() => setIsRadioOpen(prev => !prev)} 
            className={`px-3 py-1 rounded-full transition-all flex items-center gap-1.5 border ${isRadioOpen ? 'bg-purple-500/30 text-purple-200 border-purple-400 shadow-[0_0_12px_rgba(168,85,247,0.4)]' : 'hover:bg-purple-500/20 text-slate-300 hover:text-purple-300 border-transparent hover:border-purple-500/30'}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${isRadioOpen ? 'bg-purple-300 animate-ping' : 'bg-purple-400'}`}></span> 📻 Telsiz: {isRadioOpen ? 'KAPAT' : 'AÇ'}
          </button>

          {/* SESLİ TELSİZ AÇ/KAPAT DÜĞMESİ */}
          <div className="h-4 w-px bg-slate-700/80 mx-1"></div>
          <button
            onClick={() => {
              const next = !radioVoiceEnabled;
              setRadioVoiceEnabled(next);
              if (next) {
                speakDispatch("MoonBorn Telsiz Sesli Asistanı aktif edildi.");
                toast.success("Telsiz sesli anonsları aktif!");
              } else {
                toast("Telsiz sesli anonsları kapatıldı.");
              }
            }}
            className={`px-3 py-1 rounded-full flex items-center gap-1.5 transition-all text-xs border ${radioVoiceEnabled ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400 shadow-[0_0_10px_rgba(0,229,255,0.3)]' : 'bg-slate-800/80 text-slate-400 border-slate-700'}`}
            title="Kabin İçi Sesli Telsiz Anonslarını Aç/Kapat"
          >
            {radioVoiceEnabled ? <Volume2 className="w-3.5 h-3.5 text-cyan-400" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
            <span>Telsiz: <b>{radioVoiceEnabled ? 'AÇIK' : 'KAPALI'}</b></span>
          </button>

          <button
            onClick={() => {
              setRadioVoiceEnabled(true);
              speakDispatch("MoonBorn Filo Kontrol: Kaptan, Bolu Tüneli geçişi için hızınızı 80 km/s olarak koruyunuz. Rampa #04 hazır.");
              toast.success("Telsiz anonsu çalınıyor...");
            }}
            className="px-2.5 py-1 rounded-full bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 text-xs transition-all flex items-center gap-1"
            title="Telsiz Sesini Test Et"
          >
            🎙️ Anons Testi
          </button>
        </div>

        {/* Telemetry Status Badge */}
        <div className="flex items-center space-x-4 font-mono text-xs">
          <div className="text-right hidden sm:block">
            <div className="text-slate-400 text-[10px]">SİSTEM DURUMU</div>
            <div className="text-emerald-400 flex items-center justify-end gap-1.5 font-semibold">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span> ÇEVRİMİÇİ • 5G SA
            </div>
          </div>
          <div className="h-8 w-px bg-slate-700/60 hidden sm:block"></div>
          <div className="flex items-center space-x-3 bg-slate-800/80 p-2 rounded-xl border border-slate-700/50">
            <div className="w-8 h-8 rounded-lg bg-cyan-900/60 text-cyan-400 flex items-center justify-center font-bold">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="text-left text-xs pr-1">
              <p className="font-medium text-slate-200">Kaptan: {activeVehicle.driverName}</p>
              <p className="text-[10px] text-slate-400">Durum: {activeVehicle.status || 'Aktif'}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Bilgilendirici Rehber Bandı - Tırın Altında */}
      <div className="w-full mb-8 flex flex-wrap items-center justify-between text-xs font-mono gap-3">
        <div className="flex items-center space-x-2 text-cyan-400 bg-cyan-950/40 border border-cyan-800/60 px-4 py-2.5 rounded-xl shadow-[0_0_15px_rgba(0,229,255,0.06)] backdrop-blur-sm">
          <Sparkles className="w-4 h-4 text-cyan-300 animate-spin shrink-0" />
          <span>KABİN İÇİ İNTERAKTİF KOKPİT: Tırın ekranlarına ve göstergelerine (Navigasyon, Aynalar, Gösterge Paneli, Telsiz) doğrudan tıklayarak modülleri açabilirsiniz.</span>
        </div>
        <div className="flex items-center space-x-4 text-slate-400 bg-slate-900/60 border border-slate-800/80 px-4 py-2.5 rounded-xl backdrop-blur-sm">
          <span><MapPin className="w-3.5 h-3.5 inline text-cyan-400 mr-1" /> Mevki: O-4 Anadolu Otoyolu (Gerede - Bolu)</span>
          <span className="text-amber-300 font-semibold">🌤️ 14°C Açık</span>
        </div>
      </div>

      {/* ======================================================== */}
      {/* REAL-TIME KPI METRICS (Depo, Filo, Yakıt, Ciro, OTIF SLA) */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-8">
        <div className="card p-5 border-l-4 border-l-orange-500">
          <div className="flex justify-between items-center mb-2">
            <span className="text-slate-400 text-sm font-semibold">Aktif Depo Sayısı</span>
            <Warehouse className="text-orange-400 w-5 h-5" />
          </div>
          <div className="text-3xl font-extrabold text-white">{warehouses.length}</div>
          <div className="text-xs text-slate-400 mt-2">Tüm depolar çevrimiçi</div>
        </div>

        <div className="card p-5 border-l-4 border-l-blue-500">
          <div className="flex justify-between items-center mb-2">
            <span className="text-slate-400 text-sm font-semibold">Toplam Filo Araçları</span>
            <Truck className="text-blue-400 w-5 h-5" />
          </div>
          <div className="text-3xl font-extrabold text-white">{vehicles.length}</div>
          <div className="text-xs text-blue-300 mt-2">
            {vehicles.filter(v => v.status === 'Transferde' || v.status === 'Yolda').length} araç yolda / transferde
          </div>
        </div>

        <div className="card p-5 border-l-4 border-l-amber-500">
          <div className="flex justify-between items-center mb-2">
            <span className="text-slate-400 text-sm font-semibold">Toplam Yakıt Tüketimi</span>
            <Fuel className="text-amber-400 w-5 h-5" />
          </div>
          <div className="text-3xl font-extrabold text-amber-400">₺{stats.totalFuelCost || '0'}</div>
          <div className="text-xs text-slate-400 mt-2">Dinamik rota ve yük ağırlığı hesabı</div>
        </div>

        <div className="card p-5 border-l-4 border-l-emerald-500">
          <div className="flex justify-between items-center mb-2">
            <span className="text-slate-400 text-sm font-semibold">Toplam Satış Cirosu</span>
            <DollarSign className="text-emerald-400 w-5 h-5" />
          </div>
          <div className="text-3xl font-extrabold text-emerald-400">₺{stats.totalRevenue || '0'}</div>
          <div className="text-xs text-emerald-300 mt-2">Canlı simülasyon kazancı</div>
        </div>

        {/* YENİ: OTIF (ON-TIME IN-FULL) LOJİSTİK SLA ROZETİ */}
        <div className="card p-5 border-l-4 border-l-purple-500 bg-purple-950/15">
          <div className="flex justify-between items-center mb-2">
            <span className="text-purple-300 text-sm font-semibold">OTIF SLA Performansı</span>
            <ShieldCheck className="text-purple-400 w-5 h-5" />
          </div>
          <div className="text-3xl font-extrabold text-purple-400">{otifStats?.otifScore || '%94.7'}</div>
          <div className="text-xs text-slate-300 mt-2 flex items-center justify-between">
            <span>Zamanında: <b>{otifStats?.onTimeRate || '%96.4'}</b></span>
            <span className="text-emerald-400 font-bold">✓ SLA Karşılandı</span>
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* DETAILED ANALYTICS CHARTS & AUDIT TRAIL                 */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
        
        {/* Warehouse Stock Bar Chart */}
        <div className="card lg:col-span-2">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Layers className="w-5 h-5 text-orange-400" /> Depo Bazında Toplam Ürün Dağılımı
            </h3>
            <span className="text-xs font-mono text-slate-400">Canlı Envanter</span>
          </div>
          <div style={{ height: '300px' }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={warehouseChartData} margin={{ top: 10, right: 10, left: 0, bottom: 5 }}>
                <XAxis dataKey="name" stroke="#94a3b8" tick={{ fontSize: 12, fill: '#94a3b8' }} />
                <YAxis stroke="#94a3b8" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <Tooltip 
                  contentStyle={{ backgroundColor: '#0b1329', borderColor: 'rgba(0, 229, 255, 0.3)', borderRadius: '10px', boxShadow: '0 10px 25px rgba(0,0,0,0.6)' }} 
                  formatter={(value) => [`${Number(value).toLocaleString('tr-TR')} Adet`, 'Toplam Stok']}
                />
                <Bar dataKey="toplamUrun" radius={[6, 6, 0, 0]} name="Stok Adedi">
                  {warehouseChartData.map((entry, index) => {
                    const barColors = ['#00e5ff', '#38bdf8', '#818cf8', '#a78bfa', '#f59e0b', '#10b981', '#f97316'];
                    return <Cell key={`bar-${index}`} fill={barColors[index % barColors.length]} />;
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Fleet Status Pie Chart */}
        <div className="card">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Truck className="w-5 h-5 text-cyan-400" /> Filo Araç Durumu
            </h3>
          </div>
          <div style={{ height: '300px' }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie 
                  data={stats.fleetStatus || []} 
                  cx="50%" 
                  cy="50%" 
                  innerRadius={60} 
                  outerRadius={85} 
                  dataKey="value"
                  label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                >
                  {(stats.fleetStatus || []).map((entry, index) => {
                    const colors = { 'Boşta': '#10b981', 'Transferde': '#00e5ff', 'Yolda': '#f97316', 'Müsait': '#10b981' };
                    return <Cell key={`cell-${index}`} fill={colors[entry.name] || '#8b5cf6'} />;
                  })}
                </Pie>
                <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '10px' }} />
                <Legend verticalAlign="bottom" height={36} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

      </div>

      {/* System Logs & AI Assistant */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* System Logs (Audit Trail) */}
        <div className="card" style={{ maxHeight: '420px', overflowY: 'auto' }}>
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Activity className="w-5 h-5 text-cyan-400" /> Sistem Logları (Audit Trail)
            </h3>
            <button 
              onClick={handleExportPDF} 
              className="flex items-center gap-2 px-3 py-1.5 text-xs bg-cyan-600 hover:bg-cyan-500 text-black font-semibold rounded-lg transition-all"
            >
              <Download className="w-4 h-4" /> PDF İndir
            </button>
          </div>
          <ul className="space-y-3 font-mono text-xs">
            {(stats.logs || []).map(log => (
              <li key={log.id} className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800">
                <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                  <span>{new Date(log.createdAt).toLocaleString()}</span>
                  <span className={`font-bold ${log.action.includes('DB_TRIGGER') ? 'text-amber-400' : log.action === 'YENI_URUN' ? 'text-emerald-400' : 'text-cyan-400'}`}>
                    {log.action}
                  </span>
                </div>
                <div className="text-slate-200">{log.details}</div>
              </li>
            ))}
            {(!stats.logs || stats.logs.length === 0) && (
              <li className="text-slate-500 text-center py-4">Henüz kayıt yok.</li>
            )}
          </ul>
        </div>

        {/* AI Predictive Analytics */}
        <div className="card border-l-4 border-l-purple-500 bg-purple-950/10">
          <h3 className="text-base font-bold text-purple-300 flex items-center gap-2 mb-4">
            <Sparkles className="w-5 h-5 text-purple-400" /> Yapay Zeka Stok & İkmal Asistanı
          </h3>
          {stats.aiPredictions && stats.aiPredictions.length > 0 ? (
            <ul className="space-y-3 text-xs">
              {stats.aiPredictions.map((pred, i) => (
                <li key={i} className="p-3 rounded-lg bg-slate-900/80 border border-purple-500/20 text-slate-200 font-mono">
                  {pred}
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-4 rounded-xl bg-slate-900/60 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-3">
              <CheckCircle className="w-6 h-6 shrink-0" />
              <div>
                <p className="font-bold">Optimum Stok Seviyesi</p>
                <p className="text-slate-300 mt-1">Sistem genelindeki depolarınızın stokları dengelidir. Yakın zamanda bir tedarik krizi öngörülmemektedir.</p>
              </div>
            </div>
          )}
        </div>

      </div>

      {/* ======================================================== */}
      {/* MODAL / DRAWER PANELS (Stitch AI Interactive Features)  */}
      {/* ======================================================== */}

      {/* ======================================================== */}
      {/* MODAL / DRAWER PANELS (Şeffaf Glassmorphism AR HUD)      */}
      {/* ======================================================== */}

      {/* 1. GPS & LIVE MAP DRAWER */}
      {activeDrawer === 'gps' && (
        <div 
          onClick={(e) => { if (e.target === e.currentTarget) setActiveDrawer(null); }}
          className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        >
          <div className="bg-black/60 backdrop-blur-2xl border border-white/20 w-full max-w-4xl rounded-2xl overflow-hidden shadow-[0_0_60px_rgba(0,0,0,0.8)] animate-fadeIn">
            <div className="p-4 bg-white/[0.04] backdrop-blur-md border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-lg bg-cyan-500/20 border border-cyan-400/60 flex items-center justify-center text-cyan-400">
                  <MapPin className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    CANLI GPS & HARİTA SİSTEMİ
                    <span className="text-xs font-mono font-normal px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">UYDU AKTİF</span>
                  </h3>
                  <p className="text-xs text-slate-300">Tır kokpitindeki navigasyon ekranı telemetrisi.</p>
                </div>
              </div>
              <button onClick={() => setActiveDrawer(null)} className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-all">
                ✕
              </button>
            </div>

            <div className="p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-slate-950/45 backdrop-blur-md border border-cyan-500/20 rounded-xl p-4 relative min-h-[300px] flex flex-col justify-between overflow-hidden">
                <div className="absolute inset-0 opacity-20" style={{ backgroundImage: 'radial-gradient(#00e5ff 1px, transparent 1px)', backgroundSize: '20px 20px' }}></div>
                
                <div className="relative z-10 flex items-center justify-between text-xs font-mono text-cyan-300">
                  <span>🛰️ GNSS: 18 UYDU</span>
                  <span>HASSASİYET: 0.4 m</span>
                </div>

                <div className="relative z-10 my-auto py-8">
                  <div className="relative flex items-center justify-between px-6">
                    <div className="absolute left-8 right-8 top-1/2 -translate-y-1/2 h-1.5 bg-slate-800/80 rounded-full">
                      <div className="h-full bg-gradient-to-r from-emerald-500 via-cyan-400 to-amber-500 w-[65%] rounded-full shadow-[0_0_10px_#00e5ff]"></div>
                    </div>

                    <div className="relative z-10 text-center">
                      <div className="w-9 h-9 rounded-full bg-slate-900/90 border-2 border-emerald-400 flex items-center justify-center text-emerald-400 font-bold mx-auto mb-1">A</div>
                      <div className="text-[11px] font-bold text-slate-200">İstanbul Merkez</div>
                      <div className="text-[10px] text-slate-400 font-mono">Çıkış: 14:30</div>
                    </div>

                    <div className="relative z-10 text-center">
                      <div className="w-11 h-11 rounded-full bg-cyan-950/90 border-2 border-cyan-400 flex items-center justify-center text-cyan-300 font-bold mx-auto mb-1 shadow-[0_0_15px_#00e5ff] animate-bounce">
                        <Truck className="w-5 h-5" />
                      </div>
                      <div className="text-[11px] font-bold text-cyan-300">{activeVehicle.plate}</div>
                      <div className="text-[10px] text-emerald-400 font-mono">88 km/s Akıcı</div>
                    </div>

                    <div className="relative z-10 text-center">
                      <div className="w-9 h-9 rounded-full bg-slate-900/90 border-2 border-slate-600 flex items-center justify-center text-slate-400 font-bold mx-auto mb-1">B</div>
                      <div className="text-[11px] font-bold text-slate-300">Ankara Üssü</div>
                      <div className="text-[10px] text-slate-400 font-mono">Tahmini: 19:45</div>
                    </div>
                  </div>
                </div>

                <div className="relative z-10 bg-slate-900/70 backdrop-blur-md p-3 rounded-lg border border-cyan-500/20 flex items-center justify-between text-xs font-mono">
                  <div>
                    <span className="text-slate-400">Sonraki Manevra:</span>
                    <span className="text-white font-semibold ml-1">3.4 km sonra Düzce Bağlantı Yolu (Sağa Dön)</span>
                  </div>
                  <span className="text-cyan-400 font-bold">142 KM KALDI</span>
                </div>
              </div>

              <div className="space-y-4">
                <div className="bg-slate-900/50 backdrop-blur-md border border-white/10 rounded-xl p-4 text-xs font-mono">
                  <h4 className="text-cyan-400 uppercase tracking-wider mb-2 font-semibold">Trafik & Rota Bilgisi</h4>
                  <div className="space-y-2">
                    <div className="flex justify-between py-1 border-b border-white/10">
                      <span className="text-slate-400">Rota Durumu:</span>
                      <span className="text-emerald-400 font-medium">Temiz / Akıcı</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-white/10">
                      <span className="text-slate-400">Hız Sınırı:</span>
                      <span className="text-amber-400 font-medium">Bolu Tüneli: 70 km/s</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-white/10">
                      <span className="text-slate-400">Sonraki Tesis:</span>
                      <span className="text-slate-200">Highway Dinlenme (18 km)</span>
                    </div>
                    <div className="flex justify-between py-1">
                      <span className="text-slate-400">Yol Eğimi / Rakım:</span>
                      <span className="text-slate-200">%2.8 / 870m</span>
                    </div>
                  </div>
                </div>

                <div className="bg-slate-900/50 backdrop-blur-md border border-white/10 rounded-xl p-4 space-y-2">
                  <button 
                    onClick={() => { setActiveDrawer(null); navigate('/map'); }} 
                    className="w-full p-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-[0_0_15px_rgba(0,229,255,0.4)]"
                  >
                    🗺️ Canlı Haritayı Aç (Tam Ekran)
                  </button>
                  <button 
                    onClick={() => { setActiveDrawer(null); navigate('/cvrp'); }}
                    className="w-full p-2.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-xs text-center transition-all font-mono"
                  >
                    ⚡ Filo Rota Optimizasyonu (CVRP)
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. DEPOT & CARGO DRAWER */}
      {activeDrawer === 'depot' && (
        <div 
          onClick={(e) => { if (e.target === e.currentTarget) setActiveDrawer(null); }}
          className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        >
          <div className="bg-black/60 backdrop-blur-2xl border border-white/20 w-full max-w-4xl rounded-2xl overflow-hidden shadow-[0_0_60px_rgba(0,0,0,0.8)] animate-fadeIn">
            <div className="p-4 bg-white/[0.04] backdrop-blur-md border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-lg bg-emerald-500/20 border border-emerald-400/60 flex items-center justify-center text-emerald-400">
                  <Warehouse className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    DEPO & YÜK YÖNETİM MODÜLÜ
                    <span className="text-xs font-mono font-normal px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">RAMPA NO: R-12</span>
                  </h3>
                  <p className="text-xs text-slate-300">Dorse yük durumu, irsaliye evrakları ve soğuk zincir kontrolü.</p>
                </div>
              </div>
              <button onClick={() => setActiveDrawer(null)} className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-all">
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono">
                <div className="p-3 bg-slate-950/45 backdrop-blur-md border border-emerald-500/20 rounded-xl">
                  <div className="text-[11px] text-slate-400">TOPLAM YÜK AĞIRLIĞI</div>
                  <div className="text-lg font-bold text-emerald-400">18.420 kg</div>
                  <div className="text-[10px] text-slate-400">Kapasite: %76 Dolu</div>
                </div>
                <div className="p-3 bg-slate-950/45 backdrop-blur-md border border-emerald-500/20 rounded-xl">
                  <div className="text-[11px] text-slate-400">PALET ADEDİ</div>
                  <div className="text-lg font-bold text-white">24 / 32 Palet</div>
                  <div className="text-[10px] text-emerald-400">Tümü RFID Eşleşti</div>
                </div>
                <div className="p-3 bg-slate-950/45 backdrop-blur-md border border-emerald-500/20 rounded-xl">
                  <div className="text-[11px] text-slate-400">DORSE SICAKLIĞI</div>
                  <div className="text-lg font-bold text-cyan-400">+4.2 °C</div>
                  <div className="text-[10px] text-cyan-300">Soğuk Zincir: Stabil</div>
                </div>
                <div className="p-3 bg-slate-950/45 backdrop-blur-md border border-emerald-500/20 rounded-xl">
                  <div className="text-[11px] text-slate-400">TESLİMAT RAMPA SAATİ</div>
                  <div className="text-lg font-bold text-amber-300">20:15</div>
                  <div className="text-[10px] text-slate-400">Kapı #04 Hazır</div>
                </div>
              </div>

              <div className="bg-slate-950/45 backdrop-blur-md border border-white/10 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-emerald-950/20 backdrop-blur-sm text-xs font-mono font-semibold text-slate-300 flex justify-between">
                  <span>Dorse Sevkiyat Listesi (Manifesto #MNF-2024-883)</span>
                  <span className="text-emerald-400">e-İrsaliye Onaylı</span>
                </div>
                <div className="divide-y divide-white/5 text-xs">
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-white">Palet #01-08: Otomotiv Yedek Parçaları & Ekipman</span>
                      <p className="text-[11px] text-slate-400">Barkod: TR-PARTS-482019 • Alıcı: Lojistik Hub</p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-mono text-[11px]">Kabul Edildi</span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-white">Palet #09-18: Tıbbi & İlaç Gereçleri (+4°C)</span>
                      <p className="text-[11px] text-slate-400">Barkod: TR-MED-994102 • Alıcı: Soğuk Zincir Dağıtım</p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 font-mono text-[11px]">Sensör Takipte</span>
                  </div>
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button 
                  onClick={() => { setActiveDrawer(null); navigate('/inventory'); }} 
                  className="flex-1 p-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-[0_0_15px_rgba(16,185,129,0.4)]"
                >
                  📦 Stok & Transfer Yönetim Paneline Git
                </button>
                <button 
                  onClick={() => { setActiveDrawer(null); navigate('/warehouse-picking'); }} 
                  className="flex-1 p-3 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-xs font-semibold text-center transition-all"
                >
                  ⚡ Depo İçi Rota Optimizasyonu (TSP)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. TELEMETRY & CAN-BUS OBD-II DRAWER */}
      {activeDrawer === 'telemetry' && (
        <div 
          onClick={(e) => { if (e.target === e.currentTarget) setActiveDrawer(null); }}
          className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        >
          <div className="bg-black/75 backdrop-blur-2xl border border-white/20 w-full max-w-4xl rounded-2xl overflow-hidden shadow-[0_0_60px_rgba(0,0,0,0.8)] animate-fadeIn">
            <div className="p-4 bg-white/[0.04] backdrop-blur-md border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-lg bg-amber-500/20 border border-amber-400/60 flex items-center justify-center text-amber-400">
                  <Gauge className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    OBD-II CAN-BUS TELEMETRİSİ & ARAÇ TANI (DIAGNOSTICS)
                    <span className="text-xs font-mono font-normal px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">CAN-BUS SA-J1939</span>
                  </h3>
                  <p className="text-xs text-slate-300">Motor devri, 12 ileri otomatik şanzıman, TPMS lastik basınçları ve akü telemetrisi.</p>
                </div>
              </div>
              <button onClick={() => setActiveDrawer(null)} className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-all">
                ✕
              </button>
            </div>

            <div className="p-6 space-y-5 font-mono">
              {/* CanBus Ana Göstergeler */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
                {/* Motor Devri (RPM) */}
                <div className="bg-slate-950/60 border border-amber-500/30 p-3 rounded-xl">
                  <div className="text-[11px] text-slate-400">MOTOR DEVRİ (RPM)</div>
                  <div className="text-2xl font-bold text-amber-400 my-1">{telemetry.rpm} <span className="text-xs text-slate-400">d/dk</span></div>
                  <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                    <div className="bg-amber-400 h-full transition-all duration-500" style={{ width: `${(telemetry.rpm / 2200) * 100}%` }}></div>
                  </div>
                  <div className="text-[9px] text-emerald-400 mt-1">Yeşil Eko Bandı: 1100-1600</div>
                </div>

                {/* Şanzıman Vites */}
                <div className="bg-slate-950/60 border border-cyan-500/30 p-3 rounded-xl">
                  <div className="text-[11px] text-slate-400">OTOMATİK VİTES</div>
                  <div className="text-2xl font-bold text-cyan-300 my-1">{telemetry.gear} <span className="text-xs text-slate-400">12 İleri</span></div>
                  <div className="text-[9px] text-slate-400">Hız: 88 km/s • Hız Sabitleyici</div>
                </div>

                {/* Anlık Yakıt */}
                <div className="bg-slate-950/60 border border-emerald-500/30 p-3 rounded-xl">
                  <div className="text-[11px] text-slate-400">ANLIK YAKIT TÜKETİMİ</div>
                  <div className="text-2xl font-bold text-emerald-400 my-1">{telemetry.instantFuel} <span className="text-xs text-slate-400">L/100km</span></div>
                  <div className="text-[9px] text-slate-400">Depo: %68 (420 L Menzil)</div>
                </div>

                {/* Çift Akü Voltajı */}
                <div className="bg-slate-950/60 border border-purple-500/30 p-3 rounded-xl">
                  <div className="text-[11px] text-slate-400">24V ÇİFT AKÜ VOLTAJI</div>
                  <div className="text-2xl font-bold text-purple-400 my-1">{telemetry.batteryVoltage} <span className="text-xs text-slate-400">V</span></div>
                  <div className="text-[9px] text-emerald-400">Alternatör Şarjı: Stabil</div>
                </div>
              </div>

              {/* 6-TEKERLEK TPMS LASTİK BASINÇ VE SICAKLIK ŞEMASI */}
              <div className="bg-slate-950/60 border border-white/10 rounded-xl p-4">
                <div className="flex justify-between items-center mb-3">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" /> TPMS Lastik Basınç ve Sıcaklık Monitörü (6 Teker)
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    TÜMÜ NOMİNAL
                  </span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-700/60 flex justify-between items-center">
                    <div>
                      <span className="font-bold text-white">Ön Aks (Sol)</span>
                      <div className="text-slate-400 text-[10px]">38°C Sıcaklık</div>
                    </div>
                    <span className="text-cyan-400 font-bold">{telemetry.tirePressures[0]} Bar</span>
                  </div>

                  <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-700/60 flex justify-between items-center">
                    <div>
                      <span className="font-bold text-white">Ön Aks (Sağ)</span>
                      <div className="text-slate-400 text-[10px]">39°C Sıcaklık</div>
                    </div>
                    <span className="text-cyan-400 font-bold">{telemetry.tirePressures[1]} Bar</span>
                  </div>

                  <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-700/60 flex justify-between items-center">
                    <div>
                      <span className="font-bold text-white">Çeker Aks (Sol Çift)</span>
                      <div className="text-slate-400 text-[10px]">42°C Sıcaklık</div>
                    </div>
                    <span className="text-cyan-400 font-bold">{telemetry.tirePressures[2]} Bar</span>
                  </div>

                  <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-700/60 flex justify-between items-center">
                    <div>
                      <span className="font-bold text-white">Çeker Aks (Sağ Çift)</span>
                      <div className="text-slate-400 text-[10px]">41°C Sıcaklık</div>
                    </div>
                    <span className="text-cyan-400 font-bold">{telemetry.tirePressures[3]} Bar</span>
                  </div>

                  <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-700/60 flex justify-between items-center">
                    <div>
                      <span className="font-bold text-white">Dorse Dingil (Sol)</span>
                      <div className="text-slate-400 text-[10px]">36°C Sıcaklık</div>
                    </div>
                    <span className="text-cyan-400 font-bold">{telemetry.tirePressures[4]} Bar</span>
                  </div>

                  <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-700/60 flex justify-between items-center">
                    <div>
                      <span className="font-bold text-white">Dorse Dingil (Sağ)</span>
                      <div className="text-slate-400 text-[10px]">37°C Sıcaklık</div>
                    </div>
                    <span className="text-cyan-400 font-bold">{telemetry.tirePressures[5]} Bar</span>
                  </div>
                </div>
              </div>

              {/* Hızlı Eylemler */}
              <div className="flex gap-3 pt-1">
                <button 
                  onClick={() => { setActiveDrawer(null); navigate('/digital-twin'); }} 
                  className="flex-1 p-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-[0_0_15px_rgba(245,158,11,0.4)]"
                >
                  🔬 Dijital İkiz (What-If Stres Testini Aç)
                </button>
                <button 
                  onClick={() => { setActiveDrawer(null); navigate('/driver'); }} 
                  className="flex-1 p-3 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-black font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-[0_0_15px_rgba(0,229,255,0.4)]"
                >
                  📱 Sürücü Mobil Paneli (PoD)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* AÇILIR / KAPANIR PROFESYONEL CB TELSİZ MODELİ (DISPATCHER) */}
      {/* ======================================================== */}

      {/* 1. KAPALI DURUM: SAĞ ALT KÖŞE KOMPAKT AÇILIR BUTON */}
      {!isRadioOpen && activeDrawer !== 'fleet' && (
        <div className="fixed bottom-6 right-6 z-40 animate-fadeIn">
          <button
            onClick={() => setIsRadioOpen(true)}
            className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-gradient-to-r from-slate-950/95 via-purple-950/80 to-slate-900/95 text-white border border-purple-500/50 hover:border-purple-300 shadow-[0_0_30px_rgba(168,85,247,0.4)] backdrop-blur-xl transition-all hover:scale-105 group font-mono"
            title="Kabin İçi Telsiz Modelini Aç (Kanal 16)"
          >
            <div className="relative">
              <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-400/60 flex items-center justify-center text-purple-300 group-hover:scale-110 transition-transform">
                <Radio className="w-5 h-5 text-purple-300 animate-pulse" />
              </div>
              <span className={`absolute -top-1 -right-1 w-3 h-3 rounded-full border-2 border-slate-950 ${radioVoiceEnabled ? 'bg-emerald-400 animate-ping' : 'bg-slate-500'}`}></span>
            </div>
            <div className="text-left">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <span>FİLO DİSPEÇER TELSİZİ</span>
                <span className="text-[10px] px-1.5 py-0.2 rounded bg-purple-500/30 text-purple-200 border border-purple-400/40">CH {radioChannel}</span>
              </div>
              <div className="text-[10px] text-slate-300 flex items-center gap-1.5 mt-0.5">
                <span className={`w-1.5 h-1.5 rounded-full ${radioVoiceEnabled ? 'bg-emerald-400' : 'bg-slate-500'}`}></span>
                {radioVoiceEnabled ? 'Sesli Anons AÇIK' : 'Sessiz Mod'} • <span className="text-purple-300 font-bold group-hover:underline">AÇMAK İÇİN TIKLAYIN ▴</span>
              </div>
            </div>
            <ChevronUp className="w-5 h-5 text-purple-300 group-hover:-translate-y-1 transition-transform ml-1" />
          </button>
        </div>
      )}

      {/* 2. AÇIK DURUM: TAM DONANIMLI GERÇEKÇİ KABİN CB TELSİZİ */}
      {(isRadioOpen || activeDrawer === 'fleet') && (
        <div className="fixed bottom-6 right-6 z-50 w-[430px] max-w-[calc(100vw-32px)] bg-gradient-to-b from-[#121622] via-[#0d111a] to-[#080b12] border-2 border-purple-500/50 rounded-3xl shadow-[0_10px_60px_rgba(0,0,0,0.9),0_0_40px_rgba(168,85,247,0.35)] backdrop-blur-2xl overflow-hidden font-mono animate-fadeIn flex flex-col max-h-[85vh]">
          
          {/* Telsiz Üst Metal Gövde & Anten Çubuğu */}
          <div className="p-3.5 bg-gradient-to-r from-purple-950/60 via-slate-900/80 to-purple-950/60 border-b border-purple-500/30 flex items-center justify-between select-none">
            <div className="flex items-center space-x-2.5">
              <div className="w-8 h-8 rounded-lg bg-purple-500/20 border border-purple-400/60 flex items-center justify-center text-purple-300">
                <Radio className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <span>MOONBORN CB-9000 PRO</span>
                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 font-semibold">VHF / FM</span>
                </div>
                <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                  <Signal className="w-3 h-3 text-emerald-400" />
                  <span>S-METER: S9+20dB • 5G D-STAR</span>
                </div>
              </div>
            </div>

            {/* Açılır / Kapanır Kontrol Butonları */}
            <div className="flex items-center space-x-1.5">
              <button
                onClick={() => { setIsRadioOpen(false); setActiveDrawer(null); }}
                className="w-7 h-7 rounded-lg bg-slate-800/80 hover:bg-purple-600 text-slate-300 hover:text-white flex items-center justify-center transition-all border border-slate-700 hover:border-purple-400"
                title="Telsizi Küçült / Kapat (Simge Durumuna Getir)"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => { setIsRadioOpen(false); setActiveDrawer(null); }}
                className="w-7 h-7 rounded-lg bg-slate-800/80 hover:bg-rose-600 text-slate-300 hover:text-white flex items-center justify-center transition-all border border-slate-700 hover:border-rose-400"
                title="Telsizi Kapat"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Kaydırılabilir Telsiz Gövde İçeriği */}
          <div className="p-4 overflow-y-auto space-y-3.5 text-xs flex-1 custom-scrollbar">

            {/* RETRO DİJİTAL LCD MATRIX EKRAN */}
            <div className={`p-3.5 rounded-2xl border transition-all ${radioTransmitting || isPttActive ? 'bg-gradient-to-br from-rose-950/80 via-black to-slate-950 border-rose-500 shadow-[0_0_25px_rgba(244,63,94,0.4)]' : 'bg-gradient-to-br from-[#0c231a] via-[#05130e] to-black border-emerald-500/40 shadow-[inset_0_0_20px_rgba(16,185,129,0.15)]'}`}>
              <div className="flex justify-between items-start mb-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className={`text-2xl font-black tracking-wider ${radioTransmitting || isPttActive ? 'text-rose-400' : 'text-emerald-400'}`}>
                      CH {radioChannel.toString().padStart(2, '0')}
                    </span>
                    <span className={`text-[10px] px-2 py-0.5 rounded font-bold uppercase border ${radioTransmitting || isPttActive ? 'bg-rose-500/20 text-rose-300 border-rose-500 animate-pulse' : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'}`}>
                      {radioTransmitting || isPttActive ? '🔴 TX (YAYINDA)' : '🟢 RX (DİNLEMEDE)'}
                    </span>
                  </div>
                  <div className={`text-xs font-bold mt-0.5 ${radioTransmitting || isPttActive ? 'text-rose-200' : 'text-emerald-200'}`}>
                    {RADIO_CHANNELS[radioChannel]?.name || 'DİSPEÇER KANALI'}
                  </div>
                  <div className={`text-[10px] ${radioTransmitting || isPttActive ? 'text-rose-300/80' : 'text-emerald-400/80'}`}>
                    {RADIO_CHANNELS[radioChannel]?.freq || '446.00625 MHz'} • {RADIO_CHANNELS[radioChannel]?.desc}
                  </div>
                </div>

                {/* Ses Aç / Kapat Düğmesi */}
                <button
                  onClick={() => {
                    const next = !radioVoiceEnabled;
                    setRadioVoiceEnabled(next);
                    if (next) {
                      speakDispatch("Telsiz sesli yayını aktif edildi.");
                      toast.success("Sesli anonslar açıldı!");
                    } else {
                      toast("Telsiz sessize alındı.");
                    }
                  }}
                  className={`p-2 rounded-xl flex items-center gap-1.5 transition-all border ${radioVoiceEnabled ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400 shadow-[0_0_15px_rgba(16,185,129,0.3)]' : 'bg-slate-800/80 text-slate-400 border-slate-700'}`}
                  title="Sesli Anonsu Aç / Kapat"
                >
                  {radioVoiceEnabled ? <Volume2 className="w-4 h-4 text-emerald-400" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
                  <span className="text-[10px] font-bold">{radioVoiceEnabled ? 'SES AÇIK' : 'SESSİZ'}</span>
                </button>
              </div>

              {/* S-Meter & Ses Spektrum Çubukları */}
              <div className="flex items-center justify-between pt-2 border-t border-white/10 text-[9px]">
                <div className="flex items-center gap-1 font-mono">
                  <span className="text-slate-400">S-METER:</span>
                  <div className="flex gap-0.5">
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => (
                      <span 
                        key={n} 
                        className={`w-1.5 h-3 rounded-sm ${n <= (radioTransmitting || isPttActive ? 9 : 6) ? (n > 7 ? 'bg-rose-500' : (n > 5 ? 'bg-amber-400' : 'bg-emerald-400')) : 'bg-slate-800'}`}
                      />
                    ))}
                  </div>
                  <span className="text-slate-300 ml-1">+20dB</span>
                </div>
                <div className="text-[10px] text-slate-400 font-bold">
                  SQUELCH: AUTO-ON
                </div>
              </div>
            </div>

            {/* KANAL SEÇİM DÜĞMELERİ */}
            <div className="flex gap-1.5 bg-slate-900/90 p-1.5 rounded-xl border border-slate-800 text-[10px]">
              {Object.entries(RADIO_CHANNELS).map(([chNum, chData]) => {
                const num = parseInt(chNum);
                const isSelected = radioChannel === num;
                return (
                  <button
                    key={num}
                    onClick={() => {
                      setRadioChannel(num);
                      playRadioBeep('roger');
                      toast(`Kanal ${num} (${chData.name}) seçildi.`);
                    }}
                    className={`flex-1 py-1.5 px-1 rounded-lg text-center font-bold transition-all border ${isSelected ? 'bg-purple-600 text-white border-purple-400 shadow-[0_0_10px_rgba(168,85,247,0.4)]' : 'bg-slate-800/60 text-slate-400 border-transparent hover:text-white hover:bg-slate-700/60'}`}
                  >
                    CH {num}
                  </button>
                );
              })}
            </div>

            {/* BÜYÜK KIRMIZI BAS-KONUŞ (PTT) MANDAL BUTONU */}
            <div className="text-center pt-1">
              <button
                onMouseDown={handlePttDown}
                onMouseUp={() => handlePttUp()}
                onTouchStart={handlePttDown}
                onTouchEnd={() => handlePttUp()}
                className={`w-full py-4 px-4 rounded-2xl font-black text-sm flex items-center justify-center gap-3 transition-all select-none shadow-xl border-2 ${isPttActive ? 'bg-rose-600 text-white border-rose-300 scale-[0.98] shadow-[0_0_30px_rgba(244,63,94,0.6)]' : 'bg-gradient-to-r from-purple-700 via-purple-600 to-indigo-700 hover:from-purple-600 hover:to-indigo-600 text-white border-purple-400/60 hover:scale-[1.01] shadow-[0_0_20px_rgba(168,85,247,0.3)]'}`}
              >
                <Mic className={`w-5 h-5 ${isPttActive ? 'animate-bounce text-white' : 'text-purple-200'}`} />
                <span>{isPttActive ? '🔴 YAYIN YAPILIYOR (KONUŞUN...)' : '🎙️ BAS-KONUŞ (PTT MANDALI)'}</span>
              </button>
              <div className="text-[10px] text-slate-400 mt-1">
                {isPttActive ? 'Konuşmanız bittiğinde parmağınızı çekin (Mandal kapanır).' : 'Mandalı basılı tutarak konuşun, bırakınca telsiz kapanış sesi çalar.'}
              </div>
            </div>

            {/* HIZLI HAZIR ANONS PRESETLERİ */}
            <div className="space-y-1.5 pt-1">
              <span className="text-[10px] text-slate-400 font-bold flex items-center gap-1">
                ⚡ HIZLI DİSPEÇER ANONSLARI:
              </span>
              <div className="grid grid-cols-1 gap-1.5 text-[11px]">
                <button
                  onClick={() => {
                    setRadioVoiceEnabled(true);
                    speakDispatch(`MoonBorn Filo Kontrol: Kaptan ${activeVehicle.driverName}, Gebze Depo #04 rampasında Rampa 12 hazırlandı, yanaşabilirsiniz.`);
                    toast.success("Rampa anonsu gönderildi!");
                  }}
                  className="p-2 rounded-xl bg-slate-900/90 hover:bg-purple-950/60 border border-slate-700/80 hover:border-purple-500/60 text-slate-200 hover:text-purple-200 text-left transition-all flex items-center justify-between"
                >
                  <span>📢 <b>Rampa Hazırlığı:</b> Kapı 12 tahsisi yapıldı</span>
                  <ArrowRight className="w-3.5 h-3.5 text-purple-400" />
                </button>

                <button
                  onClick={() => {
                    setRadioVoiceEnabled(true);
                    speakDispatch(`MoonBorn Güvenlik: Bolu Tüneli geçişi ve viyadüklerde hızınızı 80 km/s olarak sabitleyiniz. Takip mesafesini koruyunuz.`);
                    toast.success("Hız uyarısı anons edildi!");
                  }}
                  className="p-2 rounded-xl bg-slate-900/90 hover:bg-amber-950/60 border border-slate-700/80 hover:border-amber-500/60 text-slate-200 hover:text-amber-200 text-left transition-all flex items-center justify-between"
                >
                  <span>⚠️ <b>Hız & Güvenlik:</b> Bolu Tüneli 80 km/s uyarısı</span>
                  <ArrowRight className="w-3.5 h-3.5 text-amber-400" />
                </button>

                <button
                  onClick={() => {
                    setRadioVoiceEnabled(true);
                    speakDispatch(`MoonBorn Operasyon: Araç filosu CanBus telemetri ve TPMS lastik verileri nominal. İyi yolculuklar.`);
                    toast.success("Sistem durumu anons edildi!");
                  }}
                  className="p-2 rounded-xl bg-slate-900/90 hover:bg-emerald-950/60 border border-slate-700/80 hover:border-emerald-500/60 text-slate-200 hover:text-emerald-200 text-left transition-all flex items-center justify-between"
                >
                  <span>✅ <b>Telemetri Onayı:</b> Tüm sistemler nominal</span>
                  <ArrowRight className="w-3.5 h-3.5 text-emerald-400" />
                </button>
              </div>
            </div>

            {/* ÖZEL METİN ANONS GİRİŞİ */}
            <div className="pt-1">
              <span className="text-[10px] text-slate-400 font-bold flex items-center gap-1 mb-1">
                ✍️ ÖZEL METİN SESLENDİR:
              </span>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customDispatchText}
                  onChange={(e) => setCustomDispatchText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && customDispatchText.trim()) {
                      setRadioVoiceEnabled(true);
                      speakDispatch(customDispatchText.trim(), 'MERKEZ DİSPEÇER');
                      setCustomDispatchText('');
                    }
                  }}
                  placeholder="Kaptana veya filoya sesli anons metni yazın..."
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-900/90 border border-slate-700 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-purple-400"
                />
                <button
                  onClick={() => {
                    if (!customDispatchText.trim()) {
                      toast.error("Lütfen seslendirilecek bir anons metni yazın.");
                      return;
                    }
                    setRadioVoiceEnabled(true);
                    speakDispatch(customDispatchText.trim(), 'MERKEZ DİSPEÇER');
                    setCustomDispatchText('');
                    toast.success("Anons seslendiriliyor...");
                  }}
                  className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold flex items-center gap-1 transition-all shadow-[0_0_12px_rgba(168,85,247,0.4)]"
                  title="Sesli Anons Gönder"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* CANLI TELSİZ ANONS AKIŞI / GEÇMİŞİ */}
            <div className="pt-1 border-t border-slate-800">
              <span className="text-[10px] text-slate-400 font-bold flex items-center justify-between mb-1.5">
                <span>📻 TELSİZ ANONS AKIŞI:</span>
                <span className="text-[9px] text-purple-300">{radioLogs.length} Mesaj</span>
              </span>
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {radioLogs.map((log) => (
                  <div key={log.id} className="p-2 rounded-xl bg-slate-900/70 border border-slate-800 text-[10px]">
                    <div className="flex justify-between items-center text-purple-400 font-bold mb-0.5">
                      <span>{log.sender}</span>
                      <span className="text-slate-500 font-normal">{log.time}</span>
                    </div>
                    <div className="text-slate-300 leading-snug">{log.text}</div>
                  </div>
                ))}
              </div>
            </div>

          </div>

          {/* Alt Kapatma Çubuğu */}
          <div className="p-2.5 bg-slate-950/80 border-t border-purple-500/20 flex justify-between items-center text-[10px] text-slate-400 px-4">
            <span>MoonBorn Telsiz Modülü • v4.2</span>
            <button
              onClick={() => { setIsRadioOpen(false); setActiveDrawer(null); }}
              className="text-purple-300 hover:text-white font-bold hover:underline flex items-center gap-1"
            >
              Telsizi Kapat ✕
            </button>
          </div>

        </div>
      )}

      {/* 5. 360 CAMERAS & DIGITAL MIRROR DRAWER */}
      {activeDrawer === 'cameras' && (
        <div 
          onClick={(e) => { if (e.target === e.currentTarget) setActiveDrawer(null); }}
          className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        >
          <div className="bg-black/60 backdrop-blur-2xl border border-white/20 w-full max-w-3xl rounded-2xl overflow-hidden shadow-[0_0_60px_rgba(0,0,0,0.8)] animate-fadeIn">
            <div className="p-4 bg-white/[0.04] backdrop-blur-md border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-lg bg-sky-500/20 border border-sky-400/60 flex items-center justify-center text-sky-300">
                  <Video className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    DİJİTAL AYNA & 360° ÇEVRE GÖRÜŞ SİSTEMİ
                    <span className="text-xs font-mono font-normal px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40">HD CANLI AKIŞ</span>
                  </h3>
                  <p className="text-xs text-slate-300">Sol/Sağ kameralar ve kör nokta algılama sensörleri.</p>
                </div>
              </div>
              <button onClick={() => setActiveDrawer(null)} className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-all">
                ✕
              </button>
            </div>

            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-slate-950/45 backdrop-blur-md border border-sky-500/30 rounded-xl p-3 relative aspect-video flex flex-col justify-between overflow-hidden">
                <div className="scanline absolute inset-0 pointer-events-none"></div>
                <div className="flex justify-between text-[11px] font-mono text-sky-300 z-10">
                  <span>CAM-01 • SOL AYNA (KÖR NOKTA)</span>
                  <span className="text-emerald-400">TEMİZ</span>
                </div>
                <div className="my-auto text-center text-slate-400 text-xs font-mono">
                  [ O-4 OTOYOLU SOL ŞERİT GÖRÜNTÜSÜ ]
                </div>
                <div className="text-[10px] font-mono text-slate-400 z-10">MESAFE: &gt; 25m • RADAR AKTİF</div>
              </div>

              <div className="bg-slate-950/45 backdrop-blur-md border border-sky-500/30 rounded-xl p-3 relative aspect-video flex flex-col justify-between overflow-hidden">
                <div className="scanline absolute inset-0 pointer-events-none"></div>
                <div className="flex justify-between text-[11px] font-mono text-sky-300 z-10">
                  <span>CAM-02 • DORSE ARKA GERİ GÖRÜŞ</span>
                  <span className="text-cyan-300">HİZALANDI</span>
                </div>
                <div className="my-auto text-center text-slate-400 text-xs font-mono">
                  [ RAMPA YAKLAŞMA KILAVUZ ÇİZGİSİ ]
                </div>
                <div className="text-[10px] font-mono text-slate-400 z-10">RAMPA MESAFESİ: N/A (SEYİR HALİNDE)</div>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
