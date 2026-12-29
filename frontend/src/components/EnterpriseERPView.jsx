import React, { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight, Download, Plus, CheckCircle, ShoppingCart,
  Workflow, ArrowLeftRight, CalendarClock, Settings2, BarChart3, RotateCcw
} from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { PageHeader, Plate, Mode, ROLE_LABEL, stripEmoji } from './ui';
import SidePanel from './SidePanel';
import './erp.css';

const RETURN_REASONS = [
  'Hasarlı ürün',
  'Yanlış ürün',
  'Eksik parça',
  'Müşteri vazgeçti'
];

const RETURN_STATUS_META = {
  TALEP: { label: 'Talep alındı', badgeClass: 'badge badge-warn' },
  PLANLANDI: { label: 'Alım planlandı', badgeClass: 'badge badge-info' },
  ARACTA: { label: 'Araçta', badgeClass: 'badge badge-info' },
  DEPODA: { label: 'Depoya ulaştı', badgeClass: 'badge badge-ok' },
  IPTAL: { label: 'İptal', badgeClass: 'badge' }
};

const REPLENISHMENT_ORDER = { TUKENIYOR: 0, SIPARIS_NOKTASI: 1, YETERLI: 2 };

const REPLENISHMENT_STATUS_META = {
  TUKENIYOR: { label: 'Tükeniyor', badgeClass: 'badge badge-crit' },
  SIPARIS_NOKTASI: { label: 'Sipariş noktası', badgeClass: 'badge badge-warn' },
  YETERLI: { label: 'Yeterli', badgeClass: 'badge badge-ok' }
};

const MOVEMENT_TYPE_META = {
  IN: { label: 'Giriş', badgeClass: 'badge badge-ok' },
  OUT: { label: 'Çıkış', badgeClass: 'badge badge-warn' },
  TRANSFER_OUT: { label: 'Transfer çıkışı', badgeClass: 'badge badge-warn' },
  TRANSFER_IN: { label: 'Transfer girişi', badgeClass: 'badge badge-ok' },
  SALE: { label: 'Satış', badgeClass: 'badge badge-info' },
  ADJUST: { label: 'Sayım düzeltme', badgeClass: 'badge' }
};

const PO_STATUS_META = {
  TESLIM_ALINDI: { label: 'Teslim alındı', badgeClass: 'badge badge-ok' },
  ONAYLANDI: { label: 'Onaylandı', badgeClass: 'badge badge-info' },
  BEKLIYOR: { label: 'Bekliyor', badgeClass: 'badge badge-warn' }
};

const EXPIRY_STATUS_META = {
  'SKT_GEÇMİŞ': { label: 'Süresi geçmiş', badgeClass: 'badge badge-crit' },
  'KRİTİK_ÖNCELİK': { label: 'Kritik öncelik', badgeClass: 'badge badge-crit' },
  'YAKLAŞAN_SKT': { label: 'Yaklaşan tarih', badgeClass: 'badge badge-warn' },
  'GÜVENLİ': { label: 'Uygun', badgeClass: 'badge badge-ok' }
};

const CHANNEL_LABEL = {
  TELEGRAM: 'Telegram',
  EMAIL: 'E-posta',
  SMS: 'SMS'
};

const NOTIFICATION_STATUS_META = {
  SENT: { label: 'Gönderildi', badgeClass: 'badge badge-ok' },
  SIMULATED: { label: 'Kaydedildi', badgeClass: 'badge badge-info' },
  FAILED: { label: 'Gönderilemedi', badgeClass: 'badge badge-crit' }
};

const STATUS_CODE_LABEL = {
  SIPARIS_ALINDI: 'Sipariş alındı',
  TSP_TOPLAMA: 'Depoda toplama',
  BIN_PACKING_3D: 'Araca yükleme',
  VRP_DAGITIM: 'Dağıtım',
  POD_TESLIM_EDILDI: 'İmzalı teslim',
  YOLA_CIKTI: 'Yola çıktı',
  TESLIM_EDILDI: 'Teslim edildi',
  IADE_TALEBI: 'İade talebi',
  GECIKME: 'Gecikme uyarısı',
  STOK_IN: 'Stok girişi',
  STOK_OUT: 'Stok çıkışı',
  STOK_ADJUST: 'Sayım düzeltme',
  SATINALMA_SIPARISI_ACILDI: 'Satın alma açıldı',
  MAL_KABUL_TAMAMLANDI: 'Mal kabul yapıldı',
  YENI_MUSTERI_SIPARISI: 'Yeni müşteri siparişi',
  SIPARIS_AKISI_SIPARIS_ALINDI: 'Sipariş alındı',
  SIPARIS_AKISI_TSP_TOPLAMA: 'Depoda toplama',
  SIPARIS_AKISI_BIN_PACKING_3D: 'Araca yükleme',
  SIPARIS_AKISI_VRP_DAGITIM: 'Dağıtıma çıkarıldı',
  SIPARIS_AKISI_POD_TESLIM_EDILDI: 'İmzalı teslim',
  URUN_GUNCELLENDI: 'Ürün güncellendi',
  SIFRE_DEGISTI: 'Şifre değiştirildi',
  IADE_IPTAL: 'İade iptal edildi',
  IADE_TESLIM_ALINDI: 'İade depoya ulaştı'
};

const PRODUCT_CATEGORIES = ['Elektronik', 'Soğutma', 'Endüstriyel', 'Otomotiv', 'Medikal', 'Ambalaj', 'Genel'];

const VEHICLE_DEFAULT_CAPACITY = { TRUCK: 5000, VAN: 1200, PLANE: 15000, DRONE: 5 };

const WORKFLOW_STEPS = [
  { key: 'SIPARIS_ALINDI', label: 'Sipariş alındı', route: null },
  { key: 'TSP_TOPLAMA', label: 'Depoda toplama', route: '/warehouse-picking' },
  { key: 'BIN_PACKING_3D', label: 'Araca yükleme', route: '/cvrp' },
  { key: 'VRP_DAGITIM', label: 'Dağıtım', route: '/cvrp' },
  { key: 'POD_TESLIM_EDILDI', label: 'İmzalı teslim', route: '/driver' }
];

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function fmtDec(val, maxDigits = 1) {
  const n = toFiniteNumber(val);
  if (n === null) return '—';
  return n.toLocaleString('tr-TR', { maximumFractionDigits: maxDigits });
}

function fmtInt(val) {
  const n = toFiniteNumber(val);
  if (n === null) return '—';
  return Math.round(n).toLocaleString('tr-TR');
}

function fmtCurrency(val) {
  const n = toFiniteNumber(val);
  if (n === null) return '—';
  return `₺${Math.round(n).toLocaleString('tr-TR')}`;
}

function fmtDateShort(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function fmtDateOnly(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString('tr-TR');
}

function formatCodeLabel(code) {
  if (!code) return '—';
  return STATUS_CODE_LABEL[code] || code;
}

export default function EnterpriseERPView({ warehouses: initialWarehouses = [], vehicles: initialVehicles = [], role = 'ADMIN' }) {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('pipeline');
  const [drawer, setDrawer] = useState(null);
  const [visibleOrders, setVisibleOrders] = useState(50);
  const [warehouses, setWarehouses] = useState(initialWarehouses);
  const [vehicles, setVehicles] = useState(initialVehicles);

  // 1. Sipariş akışı
  const [orders, setOrders] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [newOrder, setNewOrder] = useState({ customerId: '', warehouseId: '', productId: '', quantity: 25 });

  // 2. Stok hareketleri
  const [movements, setMovements] = useState([]);
  const [movementCursor, setMovementCursor] = useState(null);
  const [movementFilter, setMovementFilter] = useState({ warehouseId: '', type: 'ALL', startDate: '', endDate: '' });
  const [adjustForm, setAdjustForm] = useState({ productId: '', type: 'IN', quantity: 50, notes: '', reference: '' });

  // 3. Tedarikçi ve satın alma
  const [suppliers, setSuppliers] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [autoProcurement, setAutoProcurement] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoTruckDispatch, setAutoTruckDispatch] = useState(false);
  const [autoTruckBusy, setAutoTruckBusy] = useState(false);
  const [newSupplier, setNewSupplier] = useState({ name: '', contactName: '', phone: '', email: '', leadTimeDays: 2, categories: [] });
  const [newPo, setNewPo] = useState({ supplierId: '', warehouseId: '', productId: '', quantity: 250, unitCost: 110, lotNumber: '', expiryDate: '' });
  const [forecast, setForecast] = useState(null);
  const [returns, setReturns] = useState(null);
  const [returnFormOrderId, setReturnFormOrderId] = useState(null);
  const [returnReason, setReturnReason] = useState(RETURN_REASONS[0]);
  const [returnBusy, setReturnBusy] = useState(false);
  const [cancellingReturnId, setCancellingReturnId] = useState(null);
  const isAdmin = localStorage.getItem('role') === 'ADMIN';

  // 4. Son kullanma tarihi sırası
  const [fefoProducts, setFefoProducts] = useState([]);

  // 5. Depo, ürün ve kullanıcılar
  const [users, setUsers] = useState([]);
  const [passwordUserId, setPasswordUserId] = useState(null);
  const [savingPassword, setSavingPassword] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [newVehicle, setNewVehicle] = useState({ plate: '', driverName: '', type: 'TRUCK', capacity: 5000 });
  const [newWarehouse, setNewWarehouse] = useState({ name: '', latitude: 40.76, longitude: 29.94, capacity: 12000, fixedCost: 35000 });
  const [newUser, setNewUser] = useState({ username: '', password: '', role: 'STAFF', warehouseId: '', vehicleId: '' });

  // 6. İşlem kayıtları ve bildirimler
  const [pagedLogs, setPagedLogs] = useState([]);
  const [logCursor, setLogCursor] = useState(null);
  const [logFilter, setLogFilter] = useState({ startDate: '', endDate: '', action: 'ALL', search: '' });
  const [notifications, setNotifications] = useState([]);
  const [notifForm, setNotifForm] = useState({
    channel: 'TELEGRAM',
    recipient: 'operasyon@moonborn.com',
    subject: 'Kritik stok ve son kullanma tarihi uyarısı',
    message: 'Gebze ve Ankara depolarındaki kritik stok ve yaklaşan son kullanma tarihli ürünler için satın alma önerisi hazırlandı.'
  });

  const authHeaders = useCallback(() => ({
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${localStorage.getItem('token')}`
  }), []);

  const allProducts = warehouses.flatMap(w => (w.products || []).map(p => ({ ...p, warehouseName: w.name })));

  // Veri yükleyiciler
  const loadPipelineData = useCallback(async () => {
    try {
      const [ordRes, custRes, whRes, vehRes] = await Promise.all([
        fetch(`${API_URL}/api/customer-orders`, { headers: authHeaders() }),
        fetch(`${API_URL}/api/customers`, { headers: authHeaders() }),
        fetch(`${API_URL}/api/warehouses`, { headers: authHeaders() }),
        fetch(`${API_URL}/api/vehicles`, { headers: authHeaders() })
      ]);
      if (ordRes.ok) setOrders(await ordRes.json());
      if (custRes.ok) setCustomers(await custRes.json());
      if (whRes.ok) setWarehouses(await whRes.json());
      if (vehRes.ok) setVehicles(await vehRes.json());
    } catch {}
  }, [authHeaders]);

  const loadMovements = useCallback(async (reset = true, customCursor = null) => {
    try {
      const params = new URLSearchParams({ limit: '30' });
      if (movementFilter.warehouseId) params.set('warehouseId', movementFilter.warehouseId);
      if (movementFilter.type && movementFilter.type !== 'ALL') params.set('type', movementFilter.type);
      if (movementFilter.startDate) params.set('startDate', movementFilter.startDate);
      if (movementFilter.endDate) params.set('endDate', movementFilter.endDate);
      if (!reset && customCursor) params.set('cursor', String(customCursor));

      const res = await fetch(`${API_URL}/api/stock-movements?${params.toString()}`, { headers: authHeaders() });
      if (res.ok) {
        const data = await res.json();
        setMovements(prev => reset ? (data.items || []) : [...prev, ...(data.items || [])]);
        setMovementCursor(data.nextCursor);
      }
    } catch {}
  }, [authHeaders, movementFilter]);

  const loadSupplyChain = useCallback(async () => {
    try {
      const [supRes, poRes] = await Promise.all([
        fetch(`${API_URL}/api/suppliers`, { headers: authHeaders() }),
        fetch(`${API_URL}/api/purchase-orders`, { headers: authHeaders() })
      ]);
      if (supRes.ok) setSuppliers(await supRes.json());
      if (poRes.ok) setPurchaseOrders(await poRes.json());
    } catch {}
  }, [authHeaders]);

  const loadReplenishmentForecast = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/replenishment/forecast`, { headers: authHeaders() });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setForecast(data);
      }
    } catch {}
  }, [authHeaders]);

  const loadReturns = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/returns`, { headers: authHeaders() });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setReturns(data);
      }
    } catch {}
  }, [authHeaders]);

  const loadAutomation = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/automation`, { headers: authHeaders() });
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data.autoProcurement === 'boolean') {
          setAutoProcurement(data.autoProcurement);
        }
        if (data && typeof data.autoTruckDispatch === 'boolean') {
          setAutoTruckDispatch(data.autoTruckDispatch);
        }
      }
    } catch {}
  }, [authHeaders]);

  const loadFefo = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/products/fefo`, { headers: authHeaders() });
      if (res.ok) setFefoProducts(await res.json());
    } catch {}
  }, [authHeaders]);

  const loadUsers = useCallback(async () => {
    if (role !== 'ADMIN') return;
    try {
      const res = await fetch(`${API_URL}/api/users`, { headers: authHeaders() });
      if (res.ok) setUsers(await res.json());
    } catch {}
  }, [authHeaders, role]);

  const loadLogsAndNotifications = useCallback(async (reset = true, customCursor = null) => {
    try {
      const params = new URLSearchParams({ limit: '25' });
      if (logFilter.startDate) params.set('startDate', logFilter.startDate);
      if (logFilter.endDate) params.set('endDate', logFilter.endDate);
      if (logFilter.action && logFilter.action !== 'ALL') params.set('action', logFilter.action);
      if (logFilter.search) params.set('search', logFilter.search);
      if (!reset && customCursor) params.set('cursor', String(customCursor));

      const [lRes, nRes] = await Promise.all([
        fetch(`${API_URL}/api/logs/paginated?${params.toString()}`, { headers: authHeaders() }),
        fetch(`${API_URL}/api/notifications`, { headers: authHeaders() })
      ]);
      if (lRes.ok) {
        const lData = await lRes.json();
        setPagedLogs(prev => reset ? (lData.items || []) : [...prev, ...(lData.items || [])]);
        setLogCursor(lData.nextCursor);
      }
      if (nRes.ok) setNotifications(await nRes.json());
    } catch {}
  }, [authHeaders, logFilter]);

  useEffect(() => {
    loadPipelineData();
    loadMovements(true);
    loadSupplyChain();
    loadReplenishmentForecast();
    loadReturns();
    loadAutomation();
    loadFefo();
    loadUsers();
    loadLogsAndNotifications(true);
  }, [loadPipelineData, loadMovements, loadSupplyChain, loadReplenishmentForecast, loadReturns, loadAutomation, loadFefo, loadUsers, loadLogsAndNotifications]);

  useEffect(() => {
    const handleAutoPurchase = () => {
      loadSupplyChain();
      loadReplenishmentForecast();
    };
    const handleReturnChanged = () => {
      loadReturns();
      loadPipelineData();
    };
    const handleCustomerNotification = () => {
      loadLogsAndNotifications(true);
      loadPipelineData();
    };
    const handleTruckDispatch = (payload) => {
      loadPipelineData();
      if (payload) {
        const plate = payload.plate || 'Kamyon';
        const warehousePart = payload.warehouseName ? `${payload.warehouseName}'dan ` : '';
        const countPart = toFiniteNumber(payload.orderCount) !== null ? `${Math.round(Number(payload.orderCount))} siparişle ` : '';
        toast.success(`${plate} · ${warehousePart}${countPart}dağıtıma çıktı`);
      }
    };
    const handleTruckDelivered = () => {
      loadPipelineData();
      loadReplenishmentForecast();
    };
    socket.on('auto_purchase', handleAutoPurchase);
    socket.on('return_changed', handleReturnChanged);
    socket.on('customer_notification', handleCustomerNotification);
    socket.on('truck_dispatch', handleTruckDispatch);
    socket.on('truck_delivered', handleTruckDelivered);
    socket.on('van_dispatch', loadPipelineData);
    socket.on('hub_arrival', loadPipelineData);
    return () => {
      socket.off('auto_purchase', handleAutoPurchase);
      socket.off('return_changed', handleReturnChanged);
      socket.off('customer_notification', handleCustomerNotification);
      socket.off('truck_dispatch', handleTruckDispatch);
      socket.off('truck_delivered', handleTruckDelivered);
      socket.off('van_dispatch', loadPipelineData);
      socket.off('hub_arrival', loadPipelineData);
    };
  }, [loadSupplyChain, loadReplenishmentForecast, loadReturns, loadLogsAndNotifications, loadPipelineData]);

  // Excel (UTF-8 BOM CSV) dışa aktarma yardımcısı
  const exportToExcelCsv = (filename, headers, rows) => {
    const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const csvContent = '\uFEFF' + [
      headers.map(escapeCsv).join(';'),
      ...rows.map(r => r.map(escapeCsv).join(';'))
    ].join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filename}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Excel (CSV) raporu indirildi.');
  };

  // 1. Sipariş akışı işlemleri
  const handleCreateOrder = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/customer-orders`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(newOrder)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Sipariş oluşturulamadı.');
        return false;
      }
      toast.success(`Sipariş (${data.orderNumber}) oluşturuldu.`);
      setDrawer(null);
      loadPipelineData();
      return true;
    } catch {
      toast.error('Sunucu hatası.');
      return false;
    }
  };

  const handleAdvanceOrder = async (orderId, targetStage = null) => {
    try {
      const res = await fetch(`${API_URL}/api/customer-orders/${orderId}/advance-workflow`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ targetStage })
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error || 'Aşama ilerletilemedi.');
      toast.success(stripEmoji(data.stepSummary) || 'Sipariş bir sonraki aşamaya geçti.');
      loadPipelineData();
      loadMovements(true);
    } catch {
      toast.error('Bağlantı hatası.');
    }
  };

  // 2. Stok hareketi ekleme (IN / OUT / ADJUST)
  const handleStockAdjust = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/stock-movements/adjust`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(adjustForm)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Stok hareketi kaydedilemedi.');
        return false;
      }
      const typeLabel = MOVEMENT_TYPE_META[adjustForm.type]?.label || adjustForm.type;
      toast.success(`Stok hareketi (${typeLabel}) kaydedildi.`);
      setAdjustForm({ ...adjustForm, notes: '', reference: '' });
      setDrawer(null);
      loadMovements(true);
      loadFefo();
      loadPipelineData();
      return true;
    } catch {
      toast.error('Sunucu hatası.');
      return false;
    }
  };

  // 3. Tedarikçi ve satın alma işlemleri
  const handleCreateSupplier = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/suppliers`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(newSupplier)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Tedarikçi eklenemedi.');
        return false;
      }
      toast.success('Yeni tedarikçi eklendi.');
      setNewSupplier({ name: '', contactName: '', phone: '', email: '', leadTimeDays: 2, categories: [] });
      setDrawer(null);
      loadSupplyChain();
      return true;
    } catch {
      toast.error('Sunucu hatası.');
      return false;
    }
  };

  const handleCreatePo = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/purchase-orders`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(newPo)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Satın alma siparişi açılamadı.');
        return false;
      }
      toast.success(`Satın alma siparişi (${data.poNumber}) oluşturuldu.`);
      setDrawer(null);
      loadSupplyChain();
      loadReplenishmentForecast();
      return true;
    } catch {
      toast.error('Sunucu hatası.');
      return false;
    }
  };

  const handleReceivePo = async (poId) => {
    try {
      const res = await fetch(`${API_URL}/api/purchase-orders/${poId}/receive`, {
        method: 'POST',
        headers: authHeaders()
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error || 'Mal kabul yapılamadı.');
      toast.success('Mal kabul tamamlandı, depo stoğu güncellendi.');
      loadSupplyChain();
      loadReplenishmentForecast();
      loadMovements(true);
      loadFefo();
      loadPipelineData();
    } catch {
      toast.error('Sunucu hatası.');
    }
  };

  const handleCreateReturn = async (e, orderId) => {
    e.preventDefault();
    if (returnBusy) return;
    setReturnBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/returns`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ orderId, reason: returnReason })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || data.title || data.error || 'İade talebi oluşturulamadı.');
      } else {
        toast.success(data.message || (data.returnNumber ? `İade talebi oluşturuldu (${data.returnNumber}).` : 'İade talebi oluşturuldu.'));
        setReturnFormOrderId(null);
        setReturnReason(RETURN_REASONS[0]);
        loadReturns();
      }
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setReturnBusy(false);
    }
  };

  const handleCancelReturn = async (returnId) => {
    if (!isAdmin || cancellingReturnId === returnId) return;
    setCancellingReturnId(returnId);
    try {
      const res = await fetch(`${API_URL}/api/returns/${returnId}/cancel`, {
        method: 'POST',
        headers: authHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || data.title || data.error || 'İade iptal edilemedi.');
      } else {
        toast.success(data.message || 'İade talebi iptal edildi.');
        loadReturns();
      }
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setCancellingReturnId(null);
    }
  };

  const toggleAutoProcurement = async () => {
    if (!isAdmin || autoBusy) return;
    setAutoBusy(true);
    try {
      const nextVal = !autoProcurement;
      const res = await fetch(`${API_URL}/api/automation`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ autoProcurement: nextVal })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Otomatik tedarik güncellenemedi.');
      } else {
        setAutoProcurement(typeof data.autoProcurement === 'boolean' ? data.autoProcurement : nextVal);
        toast.success(nextVal ? 'Otomatik tedarik açıldı.' : 'Otomatik tedarik kapatıldı.');
      }
    } catch {
      toast.error('Sunucu hatası.');
    } finally {
      setAutoBusy(false);
    }
  };

  const toggleAutoTruckDispatch = async () => {
    if (!isAdmin || autoTruckBusy) return;
    setAutoTruckBusy(true);
    try {
      const nextVal = !autoTruckDispatch;
      const res = await fetch(`${API_URL}/api/automation`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ autoTruckDispatch: nextVal })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Otomatik kamyon dağıtımı güncellenemedi.');
      } else {
        setAutoTruckDispatch(typeof data.autoTruckDispatch === 'boolean' ? data.autoTruckDispatch : nextVal);
        toast.success(nextVal ? 'Otomatik kamyon dağıtımı açıldı.' : 'Otomatik kamyon dağıtımı kapatıldı.');
      }
    } catch {
      toast.error('Sunucu hatası.');
    } finally {
      setAutoTruckBusy(false);
    }
  };

  // 5. Depo, ürün, araç ve kullanıcı işlemleri
  const handleUpdateProduct = async (e) => {
    e.preventDefault();
    if (!editingProduct) return false;
    try {
      const res = await fetch(`${API_URL}/api/products/${editingProduct.id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(editingProduct)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Ürün güncellenemedi.');
        return false;
      }
      toast.success('Ürün bilgileri güncellendi.');
      setEditingProduct(null);
      setDrawer(null);
      loadFefo();
      loadPipelineData();
      return true;
    } catch {
      toast.error('Sunucu hatası.');
      return false;
    }
  };

  const handleCreateVehicle = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...newVehicle,
        capacity: Number(newVehicle.capacity) || VEHICLE_DEFAULT_CAPACITY[newVehicle.type] || 5000
      };
      const res = await fetch(`${API_URL}/api/vehicles`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Araç eklenemedi.');
        return false;
      }
      toast.success(`${data.plate} plakalı araç filoya eklendi.`);
      setNewVehicle({ plate: '', driverName: '', type: 'TRUCK', capacity: 5000 });
      setDrawer(null);
      loadPipelineData();
      return true;
    } catch {
      toast.error('Sunucu hatası.');
      return false;
    }
  };

  const handleCreateWarehouse = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/warehouses`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(newWarehouse)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Depo eklenemedi.');
        return false;
      }
      toast.success(`${data.name} sisteme eklendi.`);
      setNewWarehouse({ name: '', latitude: 40.76, longitude: 29.94, capacity: 12000, fixedCost: 35000 });
      setDrawer(null);
      loadPipelineData();
      return true;
    } catch {
      toast.error('Sunucu hatası.');
      return false;
    }
  };

  const handleChangePassword = async (e, user) => {
    e.preventDefault();
    const password = e.currentTarget.elements.password.value;
    setSavingPassword(true);
    try {
      const res = await fetch(`${API_URL}/api/users/${user.id}/password`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ password })
      });
      if (!res.ok) {
        const data = await res.json();
        toast.error(data.error || 'Şifre değiştirilemedi.');
        return;
      }
      toast.success(`${user.username} kullanıcısının şifresi değişti.`);
      setPasswordUserId(null);
    } catch {
      toast.error('Sunucu hatası.');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/users`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(newUser)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Kullanıcı eklenemedi.');
        return false;
      }
      const roleText = ROLE_LABEL[data.role] || data.role;
      toast.success(`${data.username} (${roleText}) kullanıcısı oluşturuldu.`);
      setNewUser({ username: '', password: '', role: 'STAFF', warehouseId: '', vehicleId: '' });
      setDrawer(null);
      loadUsers();
      return true;
    } catch {
      toast.error('Sunucu hatası.');
      return false;
    }
  };

  const handleTestNotification = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/notifications/test`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(notifForm)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Bildirim gönderilemedi.');
        return false;
      }
      const channelText = CHANNEL_LABEL[data.notification?.channel] || data.notification?.channel || 'deneme';
      toast.success(`Bildirim (${channelText}) gönderildi ve kaydedildi.`);
      setDrawer(null);
      loadLogsAndNotifications(true);
      return true;
    } catch {
      toast.error('Sunucu hatası.');
      return false;
    }
  };

  const closeDrawer = useCallback(() => {
    setDrawer(null);
    setEditingProduct(null);
  }, []);

  const warehouseNameById = new Map(warehouses.map(w => [w.id, w.name]));
  const vehiclePlateById = new Map(vehicles.map(v => [v.id, v.plate]));

  return (
    <div>
      <PageHeader
        title="Sipariş ve tedarik"
        description="Müşteri siparişlerinin akışı, stok hareketleri, tedarikçi siparişleri ve son kullanma tarihi takibi."
      />

      <div className="tabs" role="tablist">
        {[
          { id: 'pipeline', label: 'Sipariş akışı', icon: Workflow },
          ...(Array.isArray(returns) ? [{ id: 'returns', label: 'İadeler', icon: RotateCcw }] : []),
          { id: 'movements', label: 'Stok hareketleri', icon: ArrowLeftRight },
          { id: 'supply', label: 'Tedarikçi siparişleri', icon: ShoppingCart },
          { id: 'fefo', label: 'Son kullanma tarihi', icon: CalendarClock },
          { id: 'crud', label: 'Depo, ürün ve kullanıcılar', icon: Settings2 },
          { id: 'reports', label: 'Raporlar', icon: BarChart3 }
        ].map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={activeTab === tab.id ? 'is-active' : ''}
            onClick={() => setActiveTab(tab.id)}
          >
            <tab.icon size={15} aria-hidden="true" /> {tab.label}
          </button>
        ))}
      </div>

      {/* ========================================================= */}
      {/* SEKME 1: SİPARİŞ AKIŞI                                    */}
      {/* ========================================================= */}
      {activeTab === 'pipeline' && (
        <div className="erp-stack">
          <div className="panel erp-bar">
            <span className="erp-bar-text">
              Ağır, menzil dışı ya da soğuk siparişler şehirler arası kamyonla dağıtım merkezine, şehir içinde transitle müşteriye ulaştırılır.
            </span>
            <div className="erp-bar-actions">
              <span className={`badge ${autoTruckDispatch ? 'badge-ok' : ''}`}>
                Otomatik kamyon dağıtımı: {autoTruckDispatch ? 'Açık' : 'Kapalı'}
              </span>
              <button
                type="button"
                className={`btn btn-sm ${autoTruckDispatch ? 'is-active' : ''}`}
                disabled={!isAdmin || autoTruckBusy}
                onClick={toggleAutoTruckDispatch}
              >
                {autoTruckDispatch ? 'Kapat' : 'Aç'}
              </button>
            </div>
          </div>

          <div className="panel erp-panel">
            <div className="erp-panel-head">
              <div className="erp-panel-title-group">
                <h2>Sipariş akışı</h2>
                <span className="panel-sub">{orders.length} sipariş</span>
              </div>
              <div className="erp-panel-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => setDrawer('order')}
                >
                  <Plus size={14} aria-hidden="true" /> Yeni sipariş
                </button>
              </div>
            </div>

            {orders.length === 0 ? (
              <div className="empty-state">Henüz müşteri siparişi yok.</div>
            ) : (
              <div className="erp-order-list">
                {orders.slice(0, visibleOrders).map(order => {
                  const currentStage = order.workflowStage || (order.status === 'TESLIM_EDILDI' ? 'POD_TESLIM_EDILDI' : 'SIPARIS_ALINDI');
                  const currentIdx = Math.max(0, WORKFLOW_STEPS.findIndex(s => s.key === currentStage));
                  const isDelivered = order.status === 'TESLIM_EDILDI';
                  const activeReturn = Array.isArray(returns)
                    ? returns.find(r => r && r.orderNumber === order.orderNumber && r.status !== 'IPTAL')
                    : null;
                  const activeReturnMeta = activeReturn ? (RETURN_STATUS_META[activeReturn.status] || { label: formatCodeLabel(activeReturn.status), badgeClass: 'badge' }) : null;
                  const isReturnFormOpen = returnFormOrderId === order.id;
                  const weightNum = toFiniteNumber(order.totalWeight);

                  return (
                    <div key={order.id} className="erp-order-item">
                      <div className="erp-order-head">
                        <div className="erp-order-meta">
                          <span className="mono erp-order-num">{order.orderNumber || `ORD-2026-00${order.id}`}</span>
                          <span className="erp-order-customer">{order.customer?.name || '—'}</span>
                          <span className="erp-order-info">
                            {weightNum !== null ? `${fmtDec(weightNum)} kg` : '—'} · {order.warehouseName || '—'}
                          </span>
                        </div>
                        <div className="erp-order-actions">
                          {currentIdx === WORKFLOW_STEPS.length - 2 ? (
                            <span className="muted">Teslimat bekleniyor</span>
                          ) : currentIdx < WORKFLOW_STEPS.length - 1 ? (
                            <button type="button" className="btn btn-sm" onClick={() => handleAdvanceOrder(order.id)}>
                              {WORKFLOW_STEPS[currentIdx + 1].label} adımına geç <ArrowRight size={14} aria-hidden="true" />
                            </button>
                          ) : (
                            <span className="badge badge-ok">Teslim edildi · {order.recipientName || 'imzalı'}</span>
                          )}
                          {isDelivered && activeReturnMeta && (
                            <span className={activeReturnMeta.badgeClass}>İade · {activeReturnMeta.label}</span>
                          )}
                          {isDelivered && Array.isArray(returns) && !activeReturn && !isReturnFormOpen && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setReturnFormOrderId(order.id);
                                setReturnReason(RETURN_REASONS[0]);
                              }}
                            >
                              <RotateCcw size={13} aria-hidden="true" /> İade talebi
                            </button>
                          )}
                        </div>
                      </div>

                      {isDelivered && isReturnFormOpen && (
                        <form
                          onSubmit={(e) => handleCreateReturn(e, order.id)}
                          className="erp-inline-form"
                        >
                          <label htmlFor={`ret-reason-${order.id}`}>İade gerekçesi</label>
                          <select
                            id={`ret-reason-${order.id}`}
                            value={returnReason}
                            onChange={e => setReturnReason(e.target.value)}
                            className="erp-inline-select"
                          >
                            {RETURN_REASONS.map(reason => (
                              <option key={reason} value={reason}>{reason}</option>
                            ))}
                          </select>
                          <button type="submit" className="btn btn-sm btn-primary" disabled={returnBusy}>
                            {returnBusy ? 'Gönderiliyor...' : 'Talebi aç'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            disabled={returnBusy}
                            onClick={() => setReturnFormOrderId(null)}
                          >
                            Vazgeç
                          </button>
                        </form>
                      )}

                      <ol className="erp-steps">
                        {WORKFLOW_STEPS.map((step, idx) => {
                          const done = idx < currentIdx || currentIdx === WORKFLOW_STEPS.length - 1;
                          const active = idx === currentIdx && !done;
                          const isLast = idx === WORKFLOW_STEPS.length - 1;
                          const stepClass = done ? 'is-done' : active ? 'is-active' : '';
                          return (
                            <li key={step.key} className={`erp-step${stepClass ? ` ${stepClass}` : ''}`}>
                              <div
                                className={`erp-step-line${isLast ? ' is-last' : idx < currentIdx ? ' is-done' : ''}`}
                                aria-hidden="true"
                              />
                              <button
                                type="button"
                                className="erp-step-btn"
                                onClick={() => step.route && navigate(step.route)}
                                disabled={!step.route}
                                title={step.route ? 'İlgili ekranı aç' : undefined}
                              >
                                <span className="erp-step-dot" aria-hidden="true">
                                  {done ? <CheckCircle size={13} /> : idx + 1}
                                </span>
                                <span className="erp-step-label">{step.label}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  );
                })}
                {orders.length > visibleOrders && (
                  <button type="button" className="btn btn-sm erp-more" onClick={() => setVisibleOrders(n => n + 50)}>
                    50 sipariş daha göster ({(orders.length - visibleOrders).toLocaleString('tr-TR')} kaldı)
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME: İADELER                                            */}
      {/* ========================================================= */}
      {activeTab === 'returns' && Array.isArray(returns) && (
        <div className="panel erp-panel">
          <div className="erp-panel-head">
            <div className="erp-panel-title-group">
              <h2>İadeler</h2>
              <span className="panel-sub">{returns.length} kayıt</span>
            </div>
          </div>
          {returns.length === 0 ? (
            <div className="empty-state">Henüz iade kaydı yok.</div>
          ) : (
            <div className="erp-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>İade no</th>
                    <th>Sipariş</th>
                    <th>Müşteri</th>
                    <th>Gerekçe</th>
                    <th>Durum</th>
                    <th>Araç</th>
                    <th>Kaynak</th>
                    <th>Tarih</th>
                    {isAdmin && <th className="erp-cell-actions">İşlem</th>}
                  </tr>
                </thead>
                <tbody>
                  {returns.map(r => {
                    const meta = RETURN_STATUS_META[r.status] || { label: formatCodeLabel(r.status), badgeClass: 'badge' };
                    return (
                      <tr key={r.id ?? r.returnNumber}>
                        <td className="mono erp-cell-code">{r.returnNumber || '—'}</td>
                        <td className="mono erp-cell-nowrap">{r.orderNumber || '—'}</td>
                        <td>
                          <div>{r.customerName || '—'}</div>
                          {(r.receivedWarehouseName || r.warehouseName) && (
                            <div className="erp-sub-text">{r.receivedWarehouseName || r.warehouseName}</div>
                          )}
                        </td>
                        <td>{r.reason || '—'}</td>
                        <td className="erp-cell-nowrap">
                          <span className={meta.badgeClass}>{meta.label}</span>
                        </td>
                        <td className="erp-cell-nowrap">
                          {r.vehiclePlate ? <Plate value={r.vehiclePlate} /> : <span className="muted">—</span>}
                        </td>
                        <td className="erp-cell-nowrap">
                          <span className={`badge ${r.isAuto ? 'badge-ai' : ''}`}>
                            {r.isAuto ? 'Otomatik' : 'Elle'}
                          </span>
                        </td>
                        <td className="erp-cell-date">
                          {fmtDateShort(r.createdAt)}
                        </td>
                        {isAdmin && (
                          <td className="erp-cell-actions">
                            {r.status === 'TALEP' && (
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                disabled={cancellingReturnId === r.id}
                                onClick={() => handleCancelReturn(r.id)}
                              >
                                {cancellingReturnId === r.id ? 'İptal ediliyor...' : 'İptal et'}
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 2: STOK HAREKETLERİ                                 */}
      {/* ========================================================= */}
      {activeTab === 'movements' && (
        <div className="panel erp-panel">
          <div className="erp-panel-head">
            <div className="erp-panel-title-group">
              <h2>Stok hareketleri</h2>
              <span className="panel-sub">{movements.length} kayıt</span>
            </div>
            <div className="erp-panel-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => exportToExcelCsv(
                  'Stok_Hareketleri',
                  ['Kayıt no', 'Tarih', 'Depo', 'Ürün', 'Ürün kodu', 'Parti no', 'Tür', 'Miktar', 'Tutar (TL)', 'Referans', 'Açıklama'],
                  movements.map(m => [
                    m.id,
                    fmtDateShort(m.createdAt),
                    m.warehouse?.name || '',
                    m.product?.name || '',
                    m.product?.sku || '',
                    m.lotNumber || '',
                    MOVEMENT_TYPE_META[m.type]?.label || m.type || '',
                    m.quantity ?? '',
                    m.totalAmount ?? '',
                    m.reference || '',
                    m.notes || ''
                  ])
                )}
              >
                <Download size={14} aria-hidden="true" /> Excel (CSV) indir
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setDrawer('movement')}
              >
                <Plus size={14} aria-hidden="true" /> Hareket ekle
              </button>
            </div>
          </div>

          <div className="erp-toolbar">
            <select
              aria-label="Hareket türü filtresi"
              value={movementFilter.type}
              onChange={e => setMovementFilter({ ...movementFilter, type: e.target.value })}
            >
              <option value="ALL">Tüm hareket türleri</option>
              <option value="IN">Giriş</option>
              <option value="OUT">Çıkış</option>
              <option value="TRANSFER_OUT">Transfer çıkışı</option>
              <option value="TRANSFER_IN">Transfer girişi</option>
              <option value="SALE">Satış</option>
              <option value="ADJUST">Sayım düzeltme</option>
            </select>
            <input
              type="date"
              aria-label="Başlangıç tarihi"
              value={movementFilter.startDate}
              onChange={e => setMovementFilter({ ...movementFilter, startDate: e.target.value })}
            />
            <input
              type="date"
              aria-label="Bitiş tarihi"
              value={movementFilter.endDate}
              onChange={e => setMovementFilter({ ...movementFilter, endDate: e.target.value })}
            />
          </div>

          {movements.length === 0 ? (
            <div className="empty-state">Seçilen filtrelere uygun stok hareketi yok.</div>
          ) : (
            <div className="erp-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Kayıt</th>
                    <th>Tarih</th>
                    <th>Depo</th>
                    <th>Ürün ve parti</th>
                    <th>Tür</th>
                    <th className="num">Miktar</th>
                    <th className="num">Tutar</th>
                    <th>Referans ve açıklama</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map(m => {
                    const typeMeta = MOVEMENT_TYPE_META[m.type] || { label: formatCodeLabel(m.type), badgeClass: 'badge' };
                    const noteText = [m.reference, stripEmoji(m.notes)].filter(Boolean).join(' — ');
                    return (
                      <tr key={m.id}>
                        <td className="mono erp-cell-nowrap">#{m.id}</td>
                        <td className="erp-cell-date">{fmtDateShort(m.createdAt)}</td>
                        <td>{m.warehouse?.name || '—'}</td>
                        <td>
                          <span className="erp-cell-strong">{m.product?.name || '—'}</span>
                          <div className="erp-sub-text mono">{m.lotNumber || '—'}</div>
                        </td>
                        <td className="erp-cell-nowrap">
                          <span className={typeMeta.badgeClass}>{typeMeta.label}</span>
                        </td>
                        <td className="num erp-cell-nowrap erp-cell-strong">
                          {toFiniteNumber(m.quantity) !== null ? `${fmtInt(m.quantity)} adet` : '—'}
                        </td>
                        <td className="num erp-cell-nowrap">{fmtCurrency(m.totalAmount)}</td>
                        <td className="erp-cell-wrap muted">{noteText || '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {movementCursor && (
            <div className="erp-panel-foot">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => loadMovements(false, movementCursor)}
              >
                Daha fazla yükle
              </button>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 3: TEDARİKÇİ SİPARİŞLERİ                            */}
      {/* ========================================================= */}
      {activeTab === 'supply' && (
        <div className="erp-stack">
          <div className="panel erp-bar">
            <span className="erp-bar-text">
              Stok, son 3 simülasyon günündeki talebe göre hesaplanan sipariş noktasına inince ve başka depoda yeterli fazla yoksa tedarikçiye otomatik sipariş açılır.
            </span>
            <div className="erp-bar-actions">
              <span className={`badge ${autoProcurement ? 'badge-ok' : ''}`}>
                Otomatik tedarik: {autoProcurement ? 'Açık' : 'Kapalı'}
              </span>
              <button
                type="button"
                className={`btn btn-sm ${autoProcurement ? 'is-active' : ''}`}
                disabled={!isAdmin || autoBusy}
                onClick={toggleAutoProcurement}
              >
                {autoProcurement ? 'Kapat' : 'Aç'}
              </button>
            </div>
          </div>

          {Array.isArray(forecast) && (
            <div className="panel erp-panel">
              <div className="erp-panel-head">
                <div className="erp-panel-title-group">
                  <h2>Talebe göre yenileme</h2>
                  <span className="panel-sub">{forecast.length} ürün</span>
                </div>
              </div>
              {forecast.length === 0 ? (
                <div className="empty-state">Yenileme tahmini verisi yok.</div>
              ) : (
                <div className="erp-table-wrap erp-table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Ürün</th>
                        <th>Depo</th>
                        <th className="num">Stok</th>
                        <th className="num">Günlük talep</th>
                        <th className="num">Sipariş noktası</th>
                        <th className="num">Kaç gün yeter</th>
                        <th>Açık sipariş</th>
                        <th>Durum</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...forecast]
                        .sort((a, b) => {
                          const pa = REPLENISHMENT_ORDER[a?.status] ?? 3;
                          const pb = REPLENISHMENT_ORDER[b?.status] ?? 3;
                          if (pa !== pb) return pa - pb;
                          const da = toFiniteNumber(a?.daysOfCover) ?? Infinity;
                          const db = toFiniteNumber(b?.daysOfCover) ?? Infinity;
                          return da - db;
                        })
                        .map(item => {
                          const meta = REPLENISHMENT_STATUS_META[item.status] || { label: formatCodeLabel(item.status), badgeClass: 'badge' };
                          const coverTone = item.status === 'TUKENIYOR'
                            ? 'erp-tone-crit'
                            : item.status === 'SIPARIS_NOKTASI'
                              ? 'erp-tone-warn'
                              : '';
                          const coverNum = toFiniteNumber(item.daysOfCover);
                          return (
                            <tr key={`${item.productId ?? item.sku}-${item.warehouseName || ''}`}>
                              <td>
                                <span className="erp-cell-strong">{item.name || '—'}</span>
                                {item.sku && <span className="mono muted erp-cell-sku">{item.sku}</span>}
                              </td>
                              <td>{item.warehouseName || '—'}</td>
                              <td className="num">{fmtInt(item.quantity)}</td>
                              <td className="num">{fmtDec(item.dailyDemand)}</td>
                              <td className="num muted">{fmtInt(item.reorderPoint)}</td>
                              <td className={`num ${coverTone}`}>
                                {coverNum !== null ? `${fmtDec(coverNum)} gün` : '—'}
                              </td>
                              <td className="erp-cell-nowrap">
                                {item.openPo ? (
                                  <span>
                                    <span className="mono">{item.openPo.poNumber}</span>
                                    {toFiniteNumber(item.openPo.quantity) !== null && (
                                      <span className="muted erp-cell-sku">· {fmtInt(item.openPo.quantity)}</span>
                                    )}
                                  </span>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td className="erp-cell-nowrap">
                                <span className={meta.badgeClass}>{meta.label}</span>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="panel erp-panel">
            <div className="erp-panel-head">
              <div className="erp-panel-title-group">
                <h2>Satın alma ve mal kabul</h2>
                <span className="panel-sub">{purchaseOrders.length} sipariş · {suppliers.length} tedarikçi</span>
              </div>
              <div className="erp-panel-actions">
                {role === 'ADMIN' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setDrawer('supplier')}
                  >
                    Yeni tedarikçi
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => setDrawer('po')}
                >
                  <Plus size={14} aria-hidden="true" /> Yeni satın alma
                </button>
              </div>
            </div>

            {purchaseOrders.length === 0 ? (
              <div className="empty-state">Henüz satın alma siparişi yok.</div>
            ) : (
              <div className="erp-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Sipariş no</th>
                      <th>Tedarikçi</th>
                      <th>Hedef depo</th>
                      <th>Ürün</th>
                      <th className="num">Miktar</th>
                      <th className="num">Tutar</th>
                      <th>Parti ve tarih</th>
                      <th>Durum</th>
                      <th className="erp-cell-actions">İşlem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchaseOrders.map(po => {
                      const statusMeta = PO_STATUS_META[po.status] || { label: formatCodeLabel(po.status), badgeClass: 'badge' };
                      const isAutoPo = String(po.poNumber || '').startsWith('PO-AUTO-');
                      return (
                        <tr key={po.id}>
                          <td className="erp-cell-nowrap">
                            <span className="mono erp-cell-code">{po.poNumber || '—'}</span>
                            {isAutoPo && (
                              <div className="erp-sub-text">
                                <span className="badge badge-info">Otomatik</span>
                              </div>
                            )}
                          </td>
                          <td>{po.supplier?.name || '—'}</td>
                          <td>{po.warehouse?.name || '—'}</td>
                          <td>
                            <span className="erp-cell-strong">{po.product?.name || '—'}</span>
                            {po.product?.category && <div className="erp-sub-text">{po.product.category}</div>}
                          </td>
                          <td className="num erp-cell-nowrap">
                            {toFiniteNumber(po.quantity) !== null ? `${fmtInt(po.quantity)} adet` : '—'}
                          </td>
                          <td className="num erp-cell-nowrap">{fmtCurrency(po.totalCost)}</td>
                          <td className="erp-cell-nowrap">
                            <div className="mono">{po.lotNumber || '—'}</div>
                            <div className="erp-sub-text">{fmtDateOnly(po.expiryDate)}</div>
                          </td>
                          <td className="erp-cell-nowrap">
                            <span className={statusMeta.badgeClass}>{statusMeta.label}</span>
                          </td>
                          <td className="erp-cell-actions">
                            {po.status !== 'TESLIM_ALINDI' ? (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => handleReceivePo(po.id)}
                              >
                                Mal kabul yap
                              </button>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 4: SON KULLANMA TARİHİ                              */}
      {/* ========================================================= */}
      {activeTab === 'fefo' && (
        <div className="panel erp-panel">
          <div className="erp-panel-head">
            <div className="erp-panel-title-group">
              <h2>Son kullanma tarihi sırası</h2>
              <span className="panel-sub">{fefoProducts.length} ürün · en yakın tarihli partiler önce sevk edilir</span>
            </div>
          </div>

          {fefoProducts.length === 0 ? (
            <div className="empty-state">Listelenecek ürün yok.</div>
          ) : (
            <div className="erp-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Çıkış sırası</th>
                    <th>Depo</th>
                    <th>Ürün</th>
                    <th>Parti no</th>
                    <th>Son kullanma tarihi</th>
                    <th className="num">Kalan gün</th>
                    <th className="num">Stok</th>
                    <th>Öncelik</th>
                  </tr>
                </thead>
                <tbody>
                  {fefoProducts.map(p => {
                    const days = toFiniteNumber(p.daysRemaining);
                    const daysTone = days === null
                      ? ''
                      : days <= 15
                        ? 'erp-tone-crit'
                        : days <= 45
                          ? 'erp-tone-warn'
                          : 'erp-tone-ok';
                    const statusMeta = EXPIRY_STATUS_META[p.fefoStatus] || {
                      label: formatCodeLabel(p.fefoStatus),
                      badgeClass: days === null ? 'badge' : days <= 15 ? 'badge badge-crit' : days <= 45 ? 'badge badge-warn' : 'badge badge-ok'
                    };
                    return (
                      <tr key={p.id}>
                        <td className="mono erp-cell-code">{toFiniteNumber(p.fefoRank) !== null ? `#${fmtInt(p.fefoRank)}` : '—'}</td>
                        <td>{p.warehouse?.name || '—'}</td>
                        <td>
                          <span className="erp-cell-strong">{p.name || '—'}</span>
                          {p.sku && <span className="mono muted erp-cell-sku">{p.sku}</span>}
                          {p.requiresCold && <span className="erp-cold-tag">Soğuk zincir</span>}
                        </td>
                        <td className="mono erp-cell-nowrap">{p.lotNumber || '—'}</td>
                        <td className="erp-cell-nowrap">{fmtDateOnly(p.expiryDate)}</td>
                        <td className={`num erp-cell-nowrap ${daysTone}`}>
                          {days !== null ? `${fmtInt(days)} gün` : '—'}
                        </td>
                        <td className="num erp-cell-nowrap">
                          {toFiniteNumber(p.quantity) !== null ? `${fmtInt(p.quantity)} adet` : '—'}
                        </td>
                        <td className="erp-cell-nowrap">
                          <span className={statusMeta.badgeClass}>{statusMeta.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 5: DEPO, ÜRÜN VE KULLANICILAR                       */}
      {/* ========================================================= */}
      {activeTab === 'crud' && (
        <div className="erp-stack">
          {/* Ürünler */}
          <div className="panel erp-panel">
            <div className="erp-panel-head">
              <div className="erp-panel-title-group">
                <h2>Ürünler</h2>
                <span className="panel-sub">{allProducts.length} ürün</span>
              </div>
            </div>

            {allProducts.length === 0 ? (
              <div className="empty-state">Kayıtlı ürün yok.</div>
            ) : (
              <div className="erp-table-wrap erp-table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Depo</th>
                      <th>Ürün</th>
                      <th>Ürün kodu</th>
                      <th>Parti no</th>
                      <th className="num">Stok / kritik</th>
                      <th className="erp-cell-actions">İşlem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allProducts.map(p => (
                      <tr key={p.id}>
                        <td>{p.warehouseName || '—'}</td>
                        <td className="erp-cell-strong">{p.name || '—'}</td>
                        <td className="mono">{p.sku || '—'}</td>
                        <td className="mono">{p.lotNumber || '—'}</td>
                        <td className="num erp-cell-nowrap">
                          {fmtInt(p.quantity)} / {fmtInt(p.minQuantity)}
                        </td>
                        <td className="erp-cell-actions">
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setEditingProduct({ ...p });
                              setDrawer('product');
                            }}
                          >
                            Düzenle
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {role === 'ADMIN' && (
            <>
              {/* Depolar */}
              <div className="panel erp-panel">
                <div className="erp-panel-head">
                  <div className="erp-panel-title-group">
                    <h2>Depolar</h2>
                    <span className="panel-sub">{warehouses.length} depo</span>
                  </div>
                  <div className="erp-panel-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => setDrawer('warehouse')}
                    >
                      <Plus size={14} aria-hidden="true" /> Depo ekle
                    </button>
                  </div>
                </div>

                {warehouses.length === 0 ? (
                  <div className="empty-state">Kayıtlı depo yok.</div>
                ) : (
                  <div className="erp-table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Depo adı</th>
                          <th className="num">Ürün çeşidi</th>
                          <th className="num">Kapasite</th>
                          <th>Konum</th>
                        </tr>
                      </thead>
                      <tbody>
                        {warehouses.map(w => {
                          const lat = toFiniteNumber(w.latitude);
                          const lon = toFiniteNumber(w.longitude);
                          return (
                            <tr key={w.id}>
                              <td className="erp-cell-strong">{w.name || '—'}</td>
                              <td className="num">{Array.isArray(w.products) ? fmtInt(w.products.length) : '—'}</td>
                              <td className="num">{fmtInt(w.capacity)}</td>
                              <td className="mono muted erp-cell-nowrap">
                                {lat !== null && lon !== null ? `${fmtDec(lat, 2)}, ${fmtDec(lon, 2)}` : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Araçlar */}
              <div className="panel erp-panel">
                <div className="erp-panel-head">
                  <div className="erp-panel-title-group">
                    <h2>Araçlar</h2>
                    <span className="panel-sub">{vehicles.length} araç</span>
                  </div>
                  <div className="erp-panel-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => setDrawer('vehicle')}
                    >
                      <Plus size={14} aria-hidden="true" /> Araç ekle
                    </button>
                  </div>
                </div>

                {vehicles.length === 0 ? (
                  <div className="empty-state">Kayıtlı araç yok.</div>
                ) : (
                  <div className="erp-table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Plaka</th>
                          <th>Sürücü</th>
                          <th>Tür</th>
                          <th className="num">Kapasite</th>
                          <th>Durum</th>
                        </tr>
                      </thead>
                      <tbody>
                        {vehicles.map(v => (
                          <tr key={v.id}>
                            <td className="erp-cell-nowrap">
                              {v.plate ? <Plate value={v.plate} /> : <span className="muted">—</span>}
                            </td>
                            <td>{v.driverName || '—'}</td>
                            <td className="erp-cell-nowrap"><Mode type={v.type} /></td>
                            <td className="num erp-cell-nowrap">
                              {toFiniteNumber(v.capacity) !== null ? `${fmtInt(v.capacity)} kg` : '—'}
                            </td>
                            <td className="erp-cell-nowrap">{v.status || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Kullanıcılar ve yetkileri */}
              <div className="panel erp-panel">
                <div className="erp-panel-head">
                  <div className="erp-panel-title-group">
                    <h2>Kullanıcılar ve yetkileri</h2>
                    <span className="panel-sub">{users.length} kullanıcı</span>
                  </div>
                  <div className="erp-panel-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => setDrawer('user')}
                    >
                      <Plus size={14} aria-hidden="true" /> Kullanıcı ekle
                    </button>
                  </div>
                </div>

                {users.length === 0 ? (
                  <div className="empty-state">Kayıtlı kullanıcı yok.</div>
                ) : (
                  <div className="erp-table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Kullanıcı adı</th>
                          <th>Rol</th>
                          <th>Yetki kapsamı</th>
                          <th className="erp-cell-actions">İşlem</th>
                        </tr>
                      </thead>
                      <tbody>
                        {users.map(u => {
                          const scopeText = u.warehouseId
                            ? (warehouseNameById.get(u.warehouseId) || `Depo #${u.warehouseId}`)
                            : u.vehicleId
                              ? (vehiclePlateById.get(u.vehicleId) || `Araç #${u.vehicleId}`)
                              : 'Tüm depolar';
                          return (
                            <tr key={u.id}>
                              <td className="erp-cell-strong">{u.username}</td>
                              <td className="erp-cell-nowrap">{ROLE_LABEL[u.role] || u.role || '—'}</td>
                              <td className="muted">{scopeText}</td>
                              <td className="erp-cell-actions">
                                {passwordUserId === u.id ? (
                                  <form onSubmit={e => handleChangePassword(e, u)} className="erp-inline-pw">
                                    <input
                                      type="password"
                                      name="password"
                                      required
                                      minLength={8}
                                      autoComplete="new-password"
                                      placeholder="Şifre (en az 8 karakter)"
                                      aria-label="Yeni şifre"
                                      disabled={savingPassword}
                                    />
                                    <button type="submit" className="btn btn-sm btn-primary" disabled={savingPassword}>Kaydet</button>
                                    <button type="button" className="btn btn-sm" disabled={savingPassword} onClick={() => setPasswordUserId(null)}>Vazgeç</button>
                                  </form>
                                ) : (
                                  <button type="button" className="btn btn-sm" disabled={savingPassword} onClick={() => setPasswordUserId(u.id)}>
                                    Şifre değiştir
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 6: RAPORLAR                                         */}
      {/* ========================================================= */}
      {activeTab === 'reports' && (
        <div className="erp-stack">
          {/* İşlem kayıtları */}
          <div className="panel erp-panel">
            <div className="erp-panel-head">
              <div className="erp-panel-title-group">
                <h2>İşlem kayıtları</h2>
                <span className="panel-sub">{pagedLogs.length} kayıt</span>
              </div>
              <div className="erp-panel-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => exportToExcelCsv(
                    'Islem_Kayitlari',
                    ['Kayıt no', 'Tarih', 'Kullanıcı', 'İşlem türü', 'Açıklama'],
                    pagedLogs.map(l => [
                      l.id,
                      fmtDateShort(l.createdAt),
                      l.username ?? 'Sistem',
                      formatCodeLabel(l.action),
                      stripEmoji(l.details)
                    ])
                  )}
                >
                  <Download size={14} aria-hidden="true" /> Excel (CSV) indir
                </button>
              </div>
            </div>

            <div className="erp-toolbar">
              <input
                type="date"
                aria-label="Başlangıç tarihi"
                value={logFilter.startDate}
                onChange={e => setLogFilter({ ...logFilter, startDate: e.target.value })}
              />
              <input
                type="date"
                aria-label="Bitiş tarihi"
                value={logFilter.endDate}
                onChange={e => setLogFilter({ ...logFilter, endDate: e.target.value })}
              />
              <input
                type="text"
                className="erp-toolbar-search"
                aria-label="Kayıtlarda ara"
                placeholder="Kayıtlarda ara..."
                value={logFilter.search}
                onChange={e => setLogFilter({ ...logFilter, search: e.target.value })}
              />
            </div>

            {pagedLogs.length === 0 ? (
              <div className="empty-state">Gösterilecek işlem kaydı yok.</div>
            ) : (
              <div className="erp-table-wrap erp-table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Kayıt</th>
                      <th>Tarih</th>
                      <th>Kullanıcı</th>
                      <th>İşlem</th>
                      <th>Açıklama</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedLogs.map(log => (
                      <tr key={log.id}>
                        <td className="mono erp-cell-nowrap">#{log.id}</td>
                        <td className="erp-cell-date">{fmtDateShort(log.createdAt)}</td>
                        <td className="erp-cell-nowrap">{log.username ?? 'Sistem'}</td>
                        <td className="erp-cell-nowrap">
                          <span className="badge">{formatCodeLabel(log.action)}</span>
                        </td>
                        <td className="erp-cell-wrap">{stripEmoji(log.details) || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {logCursor && (
              <div className="erp-panel-foot">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => loadLogsAndNotifications(false, logCursor)}
                >
                  Daha fazla yükle
                </button>
              </div>
            )}
          </div>

          {/* Bildirimler */}
          <div className="panel erp-panel">
            <div className="erp-panel-head">
              <div className="erp-panel-title-group">
                <h2>Bildirimler</h2>
                <span className="panel-sub">{notifications.length} kayıt</span>
              </div>
              <div className="erp-panel-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => setDrawer('notification')}
                >
                  Deneme bildirimi gönder
                </button>
              </div>
            </div>

            {notifications.length === 0 ? (
              <div className="empty-state">Henüz gönderilmiş bildirim yok.</div>
            ) : (
              <div className="erp-table-wrap erp-table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Kanal</th>
                      <th>Konu</th>
                      <th>Alıcı</th>
                      <th>Mesaj</th>
                      <th>Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {notifications.map(n => {
                      const statusMeta = NOTIFICATION_STATUS_META[n.status] || { label: formatCodeLabel(n.status), badgeClass: 'badge' };
                      return (
                        <tr key={n.id}>
                          <td className="erp-cell-nowrap">{CHANNEL_LABEL[n.channel] || n.channel || '—'}</td>
                          <td className="erp-cell-strong">{formatCodeLabel(n.subject)}</td>
                          <td className="muted erp-cell-nowrap">{n.recipient || '—'}</td>
                          <td className="erp-cell-wrap muted">{stripEmoji(n.message) || '—'}</td>
                          <td className="erp-cell-nowrap">
                            <span className={statusMeta.badgeClass}>{statusMeta.label}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* YAN PANELLER (SidePanel)                                  */}
      {/* ========================================================= */}

      {/* Yeni müşteri siparişi */}
      <SidePanel open={drawer === 'order'} title="Yeni müşteri siparişi" onClose={closeDrawer}>
        <form onSubmit={handleCreateOrder} className="erp-form">
          <div className="field">
            <label htmlFor="erp-order-customer">Müşteri</label>
            <select
              id="erp-order-customer"
              required
              value={newOrder.customerId}
              onChange={e => setNewOrder({ ...newOrder, customerId: e.target.value })}
            >
              <option value="">Seçin</option>
              {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="erp-order-warehouse">Çıkış deposu</label>
            <select
              id="erp-order-warehouse"
              value={newOrder.warehouseId}
              onChange={e => setNewOrder({ ...newOrder, warehouseId: e.target.value, productId: '' })}
            >
              <option value="">En yakın stoklu depo (önerilen)</option>
              {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="erp-order-product">Ürün</label>
            <select
              id="erp-order-product"
              required
              value={newOrder.productId}
              onChange={e => setNewOrder({ ...newOrder, productId: e.target.value })}
            >
              <option value="">Seçin</option>
              {(newOrder.warehouseId
                ? warehouses.find(w => w.id == newOrder.warehouseId)?.products || allProducts
                : [...new Map(allProducts.map(p => [p.sku, p])).values()]).map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} {newOrder.warehouseId ? `(Stok: ${fmtInt(p.quantity)}, Parti: ${p.lotNumber || 'Standart'})` : `(${p.sku})`}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="erp-order-qty">Adet</label>
            <input
              id="erp-order-qty"
              type="number"
              min="1"
              required
              value={newOrder.quantity}
              onChange={e => setNewOrder({ ...newOrder, quantity: parseInt(e.target.value, 10) || 1 })}
            />
          </div>
          <div className="erp-form-actions">
            <button type="button" className="btn" onClick={closeDrawer}>Vazgeç</button>
            <button type="submit" className="btn btn-primary">Siparişi oluştur</button>
          </div>
        </form>
      </SidePanel>

      {/* Stok hareketi ekle */}
      <SidePanel open={drawer === 'movement'} title="Stok hareketi ekle" onClose={closeDrawer}>
        <form onSubmit={handleStockAdjust} className="erp-form">
          <div className="field">
            <label htmlFor="erp-mov-product">Ürün</label>
            <select
              id="erp-mov-product"
              required
              value={adjustForm.productId}
              onChange={e => setAdjustForm({ ...adjustForm, productId: e.target.value })}
            >
              <option value="">Seçin</option>
              {allProducts.map(p => (
                <option key={p.id} value={p.id}>[{p.warehouseName}] {p.name} (Stok: {fmtInt(p.quantity)})</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="erp-mov-type">Hareket türü</label>
            <select
              id="erp-mov-type"
              value={adjustForm.type}
              onChange={e => setAdjustForm({ ...adjustForm, type: e.target.value })}
            >
              <option value="IN">Giriş</option>
              <option value="OUT">Çıkış</option>
              <option value="ADJUST">Sayım düzeltme</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="erp-mov-qty">Miktar</label>
            <input
              id="erp-mov-qty"
              type="number"
              min="1"
              required
              value={adjustForm.quantity}
              onChange={e => setAdjustForm({ ...adjustForm, quantity: parseInt(e.target.value, 10) || 1 })}
            />
          </div>
          <div className="field">
            <label htmlFor="erp-mov-notes">Açıklama</label>
            <input
              id="erp-mov-notes"
              type="text"
              placeholder="Örn: Periyodik envanter sayımı"
              value={adjustForm.notes}
              onChange={e => setAdjustForm({ ...adjustForm, notes: e.target.value })}
            />
          </div>
          <div className="erp-form-actions">
            <button type="button" className="btn" onClick={closeDrawer}>Vazgeç</button>
            <button type="submit" className="btn btn-primary">Hareketi kaydet</button>
          </div>
        </form>
      </SidePanel>

      {/* Tedarikçiden satın alma */}
      <SidePanel open={drawer === 'po'} title="Tedarikçiden satın alma" onClose={closeDrawer}>
        <form onSubmit={handleCreatePo} className="erp-form">
          <div className="field">
            <label htmlFor="erp-po-supplier">Tedarikçi</label>
            <select
              id="erp-po-supplier"
              required
              value={newPo.supplierId}
              onChange={e => setNewPo({ ...newPo, supplierId: e.target.value })}
            >
              <option value="">Tedarikçi seçin</option>
              {suppliers.map(s => {
                const catList = Array.isArray(s.categories)
                  ? s.categories.map(c => String(c).trim()).filter(Boolean)
                  : String(s.categories || '').split(',').map(c => c.trim()).filter(Boolean);
                const catText = catList.join(', ');
                return (
                  <option key={s.id} value={s.id}>
                    {s.name} ({catText ? `${catText} · ` : ''}Teslim: {s.leadTimeDays} gün)
                  </option>
                );
              })}
            </select>
          </div>
          <div className="field">
            <label htmlFor="erp-po-warehouse">Hedef depo</label>
            <select
              id="erp-po-warehouse"
              required
              value={newPo.warehouseId}
              onChange={e => setNewPo({ ...newPo, warehouseId: e.target.value, productId: '' })}
            >
              <option value="">Hedef depo seçin</option>
              {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="erp-po-product">Ürün</label>
            <select
              id="erp-po-product"
              required
              value={newPo.productId}
              onChange={e => setNewPo({ ...newPo, productId: e.target.value })}
            >
              <option value="">Ürün seçin</option>
              {(warehouses.find(w => w.id == newPo.warehouseId)?.products || allProducts).map(p => (
                <option key={p.id} value={p.id}>{p.name} (Mevcut: {fmtInt(p.quantity)})</option>
              ))}
            </select>
          </div>
          <div className="erp-form-row">
            <div className="field">
              <label htmlFor="erp-po-qty">Miktar</label>
              <input
                id="erp-po-qty"
                type="number"
                min="1"
                required
                value={newPo.quantity}
                onChange={e => setNewPo({ ...newPo, quantity: parseInt(e.target.value, 10) || 1 })}
              />
            </div>
            <div className="field">
              <label htmlFor="erp-po-cost">Birim maliyet (₺)</label>
              <input
                id="erp-po-cost"
                type="number"
                min="1"
                required
                value={newPo.unitCost}
                onChange={e => setNewPo({ ...newPo, unitCost: parseFloat(e.target.value) || 100 })}
              />
            </div>
          </div>
          <div className="erp-form-row">
            <div className="field">
              <label htmlFor="erp-po-lot">Parti no</label>
              <input
                id="erp-po-lot"
                type="text"
                placeholder="Örn: LOT-2026-B9"
                value={newPo.lotNumber}
                onChange={e => setNewPo({ ...newPo, lotNumber: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="erp-po-expiry">Son kullanma tarihi</label>
              <input
                id="erp-po-expiry"
                type="date"
                value={newPo.expiryDate}
                onChange={e => setNewPo({ ...newPo, expiryDate: e.target.value })}
              />
            </div>
          </div>
          <div className="erp-form-actions">
            <button type="button" className="btn" onClick={closeDrawer}>Vazgeç</button>
            <button type="submit" className="btn btn-primary">Satın alma siparişi oluştur</button>
          </div>
        </form>
      </SidePanel>

      {/* Yeni tedarikçi */}
      <SidePanel open={drawer === 'supplier'} title="Yeni tedarikçi" onClose={closeDrawer}>
        <form onSubmit={handleCreateSupplier} className="erp-form">
          <div className="field">
            <label htmlFor="erp-sup-name">Firma adı</label>
            <input
              id="erp-sup-name"
              type="text"
              required
              placeholder="Firma adı"
              value={newSupplier.name}
              onChange={e => setNewSupplier({ ...newSupplier, name: e.target.value })}
            />
          </div>
          <div className="erp-form-row">
            <div className="field">
              <label htmlFor="erp-sup-contact">İlgili kişi</label>
              <input
                id="erp-sup-contact"
                type="text"
                placeholder="İlgili kişi"
                value={newSupplier.contactName}
                onChange={e => setNewSupplier({ ...newSupplier, contactName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="erp-sup-phone">Telefon</label>
              <input
                id="erp-sup-phone"
                type="text"
                placeholder="Telefon"
                value={newSupplier.phone}
                onChange={e => setNewSupplier({ ...newSupplier, phone: e.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label>Sağladığı kategoriler</label>
            <div className="erp-form-chips">
              {PRODUCT_CATEGORIES.map(cat => {
                const active = newSupplier.categories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={active}
                    className={`btn btn-sm${active ? ' is-active' : ''}`}
                    onClick={() => setNewSupplier(prev => ({
                      ...prev,
                      categories: prev.categories.includes(cat)
                        ? prev.categories.filter(c => c !== cat)
                        : [...prev.categories, cat]
                    }))}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="erp-form-actions">
            <button type="button" className="btn" onClick={closeDrawer}>Vazgeç</button>
            <button type="submit" className="btn btn-primary">Tedarikçiyi kaydet</button>
          </div>
        </form>
      </SidePanel>

      {/* Ürünü düzenle */}
      <SidePanel open={drawer === 'product' && Boolean(editingProduct)} title="Ürünü düzenle" onClose={closeDrawer}>
        {editingProduct && (
          <form onSubmit={handleUpdateProduct} className="erp-form">
            <div className="field">
              <label htmlFor="erp-prod-name">Ürün adı</label>
              <input
                id="erp-prod-name"
                type="text"
                value={editingProduct.name}
                onChange={e => setEditingProduct({ ...editingProduct, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="erp-prod-sku">Ürün kodu</label>
              <input
                id="erp-prod-sku"
                type="text"
                value={editingProduct.sku}
                onChange={e => setEditingProduct({ ...editingProduct, sku: e.target.value })}
              />
            </div>
            <div className="erp-form-row">
              <div className="field">
                <label htmlFor="erp-prod-qty">Stok miktarı</label>
                <input
                  id="erp-prod-qty"
                  type="number"
                  min="0"
                  value={editingProduct.quantity}
                  onChange={e => setEditingProduct({ ...editingProduct, quantity: parseInt(e.target.value, 10) || 0 })}
                />
              </div>
              <div className="field">
                <label htmlFor="erp-prod-min">Kritik sınır</label>
                <input
                  id="erp-prod-min"
                  type="number"
                  min="0"
                  value={editingProduct.minQuantity}
                  onChange={e => setEditingProduct({ ...editingProduct, minQuantity: parseInt(e.target.value, 10) || 0 })}
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="erp-prod-lot">Parti no</label>
              <input
                id="erp-prod-lot"
                type="text"
                value={editingProduct.lotNumber || ''}
                onChange={e => setEditingProduct({ ...editingProduct, lotNumber: e.target.value })}
              />
            </div>
            <div className="erp-form-actions">
              <button type="button" className="btn" onClick={closeDrawer}>İptal</button>
              <button type="submit" className="btn btn-primary">Kaydet</button>
            </div>
          </form>
        )}
      </SidePanel>

      {/* Yeni araç */}
      <SidePanel open={drawer === 'vehicle'} title="Yeni araç" onClose={closeDrawer}>
        <form onSubmit={handleCreateVehicle} className="erp-form">
          <div className="field">
            <label htmlFor="erp-veh-type">Araç türü</label>
            <select
              id="erp-veh-type"
              value={newVehicle.type}
              onChange={e => {
                const nextType = e.target.value;
                setNewVehicle(prev => ({
                  ...prev,
                  type: nextType,
                  capacity: VEHICLE_DEFAULT_CAPACITY[nextType] ?? 5000
                }));
              }}
            >
              <option value="TRUCK">Kamyon</option>
              <option value="VAN">Transit</option>
              <option value="PLANE">Uçak</option>
              <option value="DRONE">Drone</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="erp-veh-plate">Plaka</label>
            <input
              id="erp-veh-plate"
              type="text"
              required
              placeholder="Örn: 34 MNB 99"
              value={newVehicle.plate}
              onChange={e => setNewVehicle({ ...newVehicle, plate: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="erp-veh-driver">Sürücü adı</label>
            <input
              id="erp-veh-driver"
              type="text"
              required
              placeholder="Sürücü adı"
              value={newVehicle.driverName}
              onChange={e => setNewVehicle({ ...newVehicle, driverName: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="erp-veh-cap">Kapasite (kg)</label>
            <input
              id="erp-veh-cap"
              type="number"
              min="1"
              placeholder="Kapasite (kg)"
              value={newVehicle.capacity}
              onChange={e => setNewVehicle({ ...newVehicle, capacity: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
            />
          </div>
          <div className="erp-form-actions">
            <button type="button" className="btn" onClick={closeDrawer}>Vazgeç</button>
            <button type="submit" className="btn btn-primary">Aracı filoya ekle</button>
          </div>
        </form>
      </SidePanel>

      {/* Yeni depo */}
      <SidePanel open={drawer === 'warehouse'} title="Yeni depo" onClose={closeDrawer}>
        <form onSubmit={handleCreateWarehouse} className="erp-form">
          <div className="field">
            <label htmlFor="erp-wh-name">Depo adı</label>
            <input
              id="erp-wh-name"
              type="text"
              required
              placeholder="Örn: Kocaeli Lojistik Üssü"
              value={newWarehouse.name}
              onChange={e => setNewWarehouse({ ...newWarehouse, name: e.target.value })}
            />
          </div>
          <div className="erp-form-row">
            <div className="field">
              <label htmlFor="erp-wh-lat">Enlem</label>
              <input
                id="erp-wh-lat"
                type="number"
                step="0.0001"
                value={newWarehouse.latitude}
                onChange={e => setNewWarehouse({ ...newWarehouse, latitude: e.target.value === '' ? '' : parseFloat(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="erp-wh-lon">Boylam</label>
              <input
                id="erp-wh-lon"
                type="number"
                step="0.0001"
                value={newWarehouse.longitude}
                onChange={e => setNewWarehouse({ ...newWarehouse, longitude: e.target.value === '' ? '' : parseFloat(e.target.value) })}
              />
            </div>
          </div>
          <div className="erp-form-actions">
            <button type="button" className="btn" onClick={closeDrawer}>Vazgeç</button>
            <button type="submit" className="btn btn-primary">Depoyu kaydet</button>
          </div>
        </form>
      </SidePanel>

      {/* Yeni kullanıcı */}
      <SidePanel open={drawer === 'user'} title="Yeni kullanıcı" onClose={closeDrawer}>
        <form onSubmit={handleCreateUser} className="erp-form">
          <div className="erp-form-row">
            <div className="field">
              <label htmlFor="erp-user-name">Kullanıcı adı</label>
              <input
                id="erp-user-name"
                type="text"
                required
                placeholder="Kullanıcı adı"
                value={newUser.username}
                onChange={e => setNewUser({ ...newUser, username: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="erp-user-pw">Şifre</label>
              <input
                id="erp-user-pw"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="En az 8 karakter"
                value={newUser.password}
                onChange={e => setNewUser({ ...newUser, password: e.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="erp-user-role">Rol</label>
            <select
              id="erp-user-role"
              value={newUser.role}
              onChange={e => setNewUser({ ...newUser, role: e.target.value })}
            >
              <option value="STAFF">Depo personeli (tek depo)</option>
              <option value="DRIVER">Sürücü (tek araç)</option>
              <option value="ADMIN">Yönetici (tam yetki)</option>
            </select>
          </div>
          {newUser.role === 'STAFF' && (
            <div className="field">
              <label htmlFor="erp-user-wh">Atanacak depo</label>
              <select
                id="erp-user-wh"
                value={newUser.warehouseId}
                onChange={e => setNewUser({ ...newUser, warehouseId: e.target.value })}
              >
                <option value="">Atanacak depo seçin</option>
                {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          )}
          {newUser.role === 'DRIVER' && (
            <div className="field">
              <label htmlFor="erp-user-veh">Atanacak araç</label>
              <select
                id="erp-user-veh"
                value={newUser.vehicleId}
                onChange={e => setNewUser({ ...newUser, vehicleId: e.target.value })}
              >
                <option value="">Atanacak araç seçin</option>
                {vehicles.map(v => <option key={v.id} value={v.id}>{v.plate} ({v.driverName})</option>)}
              </select>
            </div>
          )}
          <div className="erp-form-actions">
            <button type="button" className="btn" onClick={closeDrawer}>Vazgeç</button>
            <button type="submit" className="btn btn-primary">Kullanıcı oluştur</button>
          </div>
        </form>
      </SidePanel>

      {/* Deneme bildirimi gönder */}
      <SidePanel open={drawer === 'notification'} title="Deneme bildirimi gönder" onClose={closeDrawer}>
        <form onSubmit={handleTestNotification} className="erp-form">
          <div className="field">
            <label htmlFor="erp-notif-channel">Bildirim kanalı</label>
            <select
              id="erp-notif-channel"
              value={notifForm.channel}
              onChange={e => setNotifForm({ ...notifForm, channel: e.target.value })}
            >
              <option value="TELEGRAM">Telegram</option>
              <option value="EMAIL">Kurumsal e-posta</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="erp-notif-recipient">Alıcı</label>
            <input
              id="erp-notif-recipient"
              type="text"
              placeholder="E-posta veya sohbet kimliği"
              value={notifForm.recipient}
              onChange={e => setNotifForm({ ...notifForm, recipient: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="erp-notif-subject">Başlık</label>
            <input
              id="erp-notif-subject"
              type="text"
              placeholder="Başlık"
              value={notifForm.subject}
              onChange={e => setNotifForm({ ...notifForm, subject: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="erp-notif-msg">Mesaj</label>
            <textarea
              id="erp-notif-msg"
              rows={3}
              placeholder="Bildirim mesajı"
              value={notifForm.message}
              onChange={e => setNotifForm({ ...notifForm, message: e.target.value })}
            />
          </div>
          <div className="erp-form-actions">
            <button type="button" className="btn" onClick={closeDrawer}>Vazgeç</button>
            <button type="submit" className="btn btn-primary">Bildirimi gönder</button>
          </div>
        </form>
      </SidePanel>
    </div>
  );
}
