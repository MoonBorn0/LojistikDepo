import React, { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import {
  Layers, ArrowRight, RefreshCw, Download, Plus, CheckCircle, AlertTriangle,
  Truck, Warehouse, Users, Bell, Calendar, Edit3, Trash2, ShoppingCart, Package, ShieldAlert,
  Workflow, ArrowLeftRight, CalendarClock, Settings2, BarChart3, RotateCcw
} from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { PageHeader, Plate } from './ui';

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

function fmtDec(val, maxDigits = 1) {
  const n = Number(val);
  if (val === null || val === undefined || val === '' || !Number.isFinite(n)) return '—';
  return n.toLocaleString('tr-TR', { maximumFractionDigits: maxDigits });
}

function fmtInt(val) {
  const n = Number(val);
  if (val === null || val === undefined || val === '' || !Number.isFinite(n)) return '—';
  return Math.round(n).toLocaleString('tr-TR');
}

function fmtDateShort(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function EnterpriseERPView({ warehouses: initialWarehouses = [], vehicles: initialVehicles = [], role = 'ADMIN' }) {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('pipeline');
  const [warehouses, setWarehouses] = useState(initialWarehouses);
  const [vehicles, setVehicles] = useState(initialVehicles);

  // 1. Uçtan Uca Sipariş Akışı State
  const [orders, setOrders] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [newOrder, setNewOrder] = useState({ customerId: '', warehouseId: '', productId: '', quantity: 25 });

  // 2. Stok Hareket Defteri State
  const [movements, setMovements] = useState([]);
  const [movementCursor, setMovementCursor] = useState(null);
  const [movementFilter, setMovementFilter] = useState({ warehouseId: '', type: 'ALL', startDate: '', endDate: '' });
  const [adjustForm, setAdjustForm] = useState({ productId: '', type: 'IN', quantity: 50, notes: '', reference: '' });

  // 3. Tedarikçi & Satın Alma (PO) State
  const PRODUCT_CATEGORIES = ['Elektronik', 'Soğutma', 'Endüstriyel', 'Otomotiv', 'Medikal', 'Ambalaj', 'Genel'];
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

  // 4. FEFO & SKT State
  const [fefoProducts, setFefoProducts] = useState([]);

  // 5. CRUD & RBAC State
  const [users, setUsers] = useState([]);
  const [passwordUserId, setPasswordUserId] = useState(null);
  const [savingPassword, setSavingPassword] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [newVehicle, setNewVehicle] = useState({ plate: '', driverName: '', type: 'TRUCK', capacity: 5000 });
  const [newWarehouse, setNewWarehouse] = useState({ name: '', latitude: 40.76, longitude: 29.94, capacity: 12000, fixedCost: 35000 });
  const [newUser, setNewUser] = useState({ username: '', password: '', role: 'STAFF', warehouseId: '', vehicleId: '' });

  // 6. Raporlama & Bildirim State
  const [pagedLogs, setPagedLogs] = useState([]);
  const [logCursor, setLogCursor] = useState(null);
  const [logFilter, setLogFilter] = useState({ startDate: '', endDate: '', action: 'ALL', search: '' });
  const [notifications, setNotifications] = useState([]);
  const [notifForm, setNotifForm] = useState({
    channel: 'TELEGRAM',
    recipient: 'operasyon@moonborn.com',
    subject: 'Kritik Stok & FEFO SKT Uyarısı',
    message: 'Gebze ve Ankara depolarındaki kritik stok ve yaklaşan SKT ürünleri için otomatik satın alma önerisi hazırlandı.'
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
        const countPart = Number.isFinite(Number(payload.orderCount)) ? `${payload.orderCount} siparişle ` : '';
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

  // Excel (UTF-8 BOM CSV) Dışa Aktarma Yardımcısı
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
    toast.success('Excel (CSV) raporu başarıyla indirildi!');
  };

  // 1. Uçtan Uca Sipariş İşlemleri
  const handleCreateOrder = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/customer-orders`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(newOrder)
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error || 'Sipariş oluşturulamadı');
      toast.success(`Sipariş (${data.orderNumber}) oluşturuldu!`);
      loadPipelineData();
    } catch {
      toast.error('Sunucu hatası');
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
      if (!res.ok) return toast.error(data.error || 'Aşama ilerletilemedi');
      toast.success(data.stepSummary || 'Sipariş bir sonraki aşamaya geçti!');
      loadPipelineData();
      loadMovements(true);
    } catch {
      toast.error('Bağlantı hatası');
    }
  };

  // 2. Stok Hareketi Ekleme (IN / OUT / ADJUST)
  const handleStockAdjust = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/stock-movements/adjust`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(adjustForm)
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error || 'Stok hareketi kaydedilemedi');
      toast.success(`Stok hareketi (${adjustForm.type}) başarıyla işlendi!`);
      setAdjustForm({ ...adjustForm, notes: '', reference: '' });
      loadMovements(true);
      loadFefo();
    } catch {
      toast.error('Sunucu hatası');
    }
  };

  // 3. Tedarikçi & Satın Alma İşlemleri
  const handleCreateSupplier = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/suppliers`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(newSupplier)
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error || 'Tedarikçi eklenemedi');
      toast.success('Yeni tedarikçi eklendi!');
      setNewSupplier({ name: '', contactName: '', phone: '', email: '', leadTimeDays: 2, categories: [] });
      loadSupplyChain();
    } catch {
      toast.error('Sunucu hatası');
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
      if (!res.ok) return toast.error(data.error || 'Satın alma siparişi açılamadı');
      toast.success(`Satın alma siparişi (${data.poNumber}) oluşturuldu!`);
      loadSupplyChain();
      loadReplenishmentForecast();
    } catch {
      toast.error('Sunucu hatası');
    }
  };

  const handleReceivePo = async (poId) => {
    try {
      const res = await fetch(`${API_URL}/api/purchase-orders/${poId}/receive`, {
        method: 'POST',
        headers: authHeaders()
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error || 'Mal kabul yapılamadı');
      toast.success('Mal kabul tamamlandı, depo stoğu ve Lot/SKT güncellendi!');
      loadSupplyChain();
      loadReplenishmentForecast();
      loadMovements(true);
      loadFefo();
    } catch {
      toast.error('Sunucu hatası');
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

  // 5. CRUD İşlemleri (Ürün PUT, Araç, Depo, Kullanıcı)
  const handleUpdateProduct = async (e) => {
    e.preventDefault();
    if (!editingProduct) return;
    try {
      const res = await fetch(`${API_URL}/api/products/${editingProduct.id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(editingProduct)
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error || 'Ürün güncellenemedi');
      toast.success('Ürün bilgileri ve Lot/SKT kaydı güncellendi!');
      setEditingProduct(null);
      loadFefo();
    } catch {
      toast.error('Sunucu hatası');
    }
  };

  const VEHICLE_DEFAULT_CAPACITY = { TRUCK: 5000, VAN: 1200, PLANE: 15000, DRONE: 5 };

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
      if (!res.ok) return toast.error(data.error || 'Araç eklenemedi');
      toast.success(`${data.plate} plakalı araç filoya eklendi!`);
      setNewVehicle({ plate: '', driverName: '', type: 'TRUCK', capacity: 5000 });
    } catch {
      toast.error('Sunucu hatası');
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
      if (!res.ok) return toast.error(data.error || 'Depo eklenemedi');
      toast.success(`${data.name} sisteme eklendi!`);
      setNewWarehouse({ name: '', latitude: 40.76, longitude: 29.94, capacity: 12000, fixedCost: 35000 });
    } catch {
      toast.error('Sunucu hatası');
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
      toast.error('Sunucu hatası');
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
      if (!res.ok) return toast.error(data.error || 'Kullanıcı eklenemedi');
      toast.success(`${data.username} (${data.role}) kullanıcısı oluşturuldu!`);
      setNewUser({ username: '', password: '', role: 'STAFF', warehouseId: '', vehicleId: '' });
      loadUsers();
    } catch {
      toast.error('Sunucu hatası');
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
      if (!res.ok) return toast.error(data.error || 'Bildirim gönderilemedi');
      toast.success(`Bildirim (${data.notification.channel}) başarıyla iletildi ve kaydedildi!`);
      loadLogsAndNotifications(true);
    } catch {
      toast.error('Sunucu hatası');
    }
  };

  const WORKFLOW_STEPS = [
    { key: 'SIPARIS_ALINDI', label: 'Sipariş alındı', route: null },
    { key: 'TSP_TOPLAMA', label: 'Depoda toplama', route: '/warehouse-picking' },
    { key: 'BIN_PACKING_3D', label: 'Araca yükleme', route: '/cvrp' },
    { key: 'VRP_DAGITIM', label: 'Dağıtım', route: '/cvrp' },
    { key: 'POD_TESLIM_EDILDI', label: 'İmzalı teslim', route: '/driver' }
  ];

  return (
    <div>
      <PageHeader
        title="Sipariş ve tedarik"
        description="Müşteri siparişlerinin uçtan uca akışı, stok hareketleri, tedarikçi siparişleri ve son kullanma tarihi takibi."
      />

      <div className="tabs" role="tablist">
        {[
          { id: 'pipeline', label: 'Sipariş akışı', icon: Workflow },
          ...(Array.isArray(returns) ? [{ id: 'returns', label: 'İadeler', icon: RotateCcw }] : []),
          { id: 'movements', label: 'Stok hareketleri', icon: ArrowLeftRight },
          { id: 'supply', label: 'Tedarikçi siparişleri', icon: ShoppingCart },
          { id: 'fefo', label: 'Lot ve SKT', icon: CalendarClock },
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
            <tab.icon size={15} /> {tab.label}
          </button>
        ))}
      </div>

      {/* ========================================================= */}
      {/* SEKME 1: UÇTAN UCA SİPARİŞ AKIŞI (ORDER-TO-DELIVERY)       */}
      {/* ========================================================= */}
      {activeTab === 'pipeline' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div
            className="panel"
            style={{
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap'
            }}
          >
            <span className="muted" style={{ fontSize: '0.8125rem' }}>
              Ağır, menzil dışı ya da soğuk siparişler şehirler arası kamyonla dağıtım merkezine, şehir içinde transitle müşteriye ulaştırılır.
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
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

          <div className="panel">
            <div className="panel-header"><h2>Yeni müşteri siparişi</h2></div>
            <form onSubmit={handleCreateOrder} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', alignItems: 'end' }}>
              <div className="field">
                <label>Müşteri</label>
                <select required value={newOrder.customerId} onChange={e => setNewOrder({ ...newOrder, customerId: e.target.value })}>
                  <option value="">Seçin</option>
                  {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Çıkış deposu</label>
                <select value={newOrder.warehouseId} onChange={e => setNewOrder({ ...newOrder, warehouseId: e.target.value, productId: '' })}>
                  <option value="">En yakın stoklu depo (önerilen)</option>
                  {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Ürün</label>
                <select required value={newOrder.productId} onChange={e => setNewOrder({ ...newOrder, productId: e.target.value })}>
                  <option value="">Seçin</option>
                  {(newOrder.warehouseId
                    ? warehouses.find(w => w.id == newOrder.warehouseId)?.products || allProducts
                    : [...new Map(allProducts.map(p => [p.sku, p])).values()]).map(p => (
                    <option key={p.id} value={p.id}>{p.name} {newOrder.warehouseId ? `(Stok: ${p.quantity}, Lot: ${p.lotNumber || 'STD'})` : `(${p.sku})`}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Adet</label>
                <input type="number" min="1" required value={newOrder.quantity} onChange={e => setNewOrder({ ...newOrder, quantity: parseInt(e.target.value) || 1 })} />
              </div>
              <button type="submit" className="btn btn-primary">Siparişi oluştur</button>
            </form>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {orders.map(order => {
              const currentStage = order.workflowStage || (order.status === 'TESLIM_EDILDI' ? 'POD_TESLIM_EDILDI' : 'SIPARIS_ALINDI');
              const currentIdx = Math.max(0, WORKFLOW_STEPS.findIndex(s => s.key === currentStage));
              const isDelivered = order.status === 'TESLIM_EDILDI';
              const activeReturn = Array.isArray(returns)
                ? returns.find(r => r && r.orderNumber === order.orderNumber && r.status !== 'IPTAL')
                : null;
              const activeReturnMeta = activeReturn ? (RETURN_STATUS_META[activeReturn.status] || { label: activeReturn.status, badgeClass: 'badge' }) : null;
              const isReturnFormOpen = returnFormOrderId === order.id;

              return (
                <div key={order.id} className="panel" style={{ padding: '14px 16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}>
                      <span className="mono" style={{ fontWeight: 600 }}>{order.orderNumber || `ORD-2026-00${order.id}`}</span>
                      <span style={{ fontWeight: 500 }}>{order.customer?.name || 'Kurumsal müşteri'}</span>
                      <span className="muted" style={{ fontSize: '0.8125rem' }}>{order.totalWeight || 50} kg · {order.warehouseName || 'Merkez depo'}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {currentIdx === WORKFLOW_STEPS.length - 2 ? (
                        <span className="muted">Teslimat bekleniyor</span>
                      ) : currentIdx < WORKFLOW_STEPS.length - 1 ? (
                        <button type="button" className="btn btn-sm" onClick={() => handleAdvanceOrder(order.id)}>
                          {WORKFLOW_STEPS[currentIdx + 1].label} adımına geç <ArrowRight size={14} />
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
                          <RotateCcw size={13} /> İade talebi
                        </button>
                      )}
                    </div>
                  </div>

                  {isDelivered && isReturnFormOpen && (
                    <form
                      onSubmit={(e) => handleCreateReturn(e, order.id)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                        padding: '10px 12px',
                        marginBottom: '14px',
                        borderRadius: '6px',
                        background: 'var(--surface-2)',
                        border: '1px solid var(--line)'
                      }}
                    >
                      <label htmlFor={`ret-reason-${order.id}`} style={{ fontSize: '0.8125rem' }}>İade gerekçesi</label>
                      <select
                        id={`ret-reason-${order.id}`}
                        value={returnReason}
                        onChange={e => setReturnReason(e.target.value)}
                        style={{ minHeight: '28px', padding: '4px 8px', fontSize: '0.8125rem' }}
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

                  {/* 5 adımlı sipariş akışı */}
                  <ol style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', listStyle: 'none', gap: '0' }}>
                    {WORKFLOW_STEPS.map((step, idx) => {
                      const done = idx < currentIdx || currentIdx === WORKFLOW_STEPS.length - 1;
                      const active = idx === currentIdx && !done;
                      const color = done ? 'var(--ok)' : active ? 'var(--accent)' : 'var(--text-3)';
                      return (
                        <li key={step.key} style={{ position: 'relative', paddingTop: '4px' }}>
                          <div style={{ position: 'absolute', top: '15px', left: '26px', right: 0, height: '2px', background: idx < WORKFLOW_STEPS.length - 1 ? (idx < currentIdx ? 'var(--ok)' : 'var(--line)') : 'transparent' }} />
                          <button
                            type="button"
                            onClick={() => step.route && navigate(step.route)}
                            disabled={!step.route}
                            title={step.route ? 'İlgili ekranı aç' : undefined}
                            style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '8px', background: 'var(--surface)', border: 'none', padding: '0 10px 0 0', color: 'inherit', opacity: 1, cursor: step.route ? 'pointer' : 'default', textAlign: 'left' }}
                          >
                            <span style={{ width: '22px', height: '22px', borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: '0.7rem', fontWeight: 600, background: done ? 'var(--ok)' : active ? 'var(--accent)' : 'var(--surface-3)', color: done || active ? '#fff' : 'var(--text-2)', flexShrink: 0 }}>
                              {done ? <CheckCircle size={13} /> : idx + 1}
                            </span>
                            <span style={{ fontSize: '0.8125rem', fontWeight: active ? 600 : 500, color: active ? 'var(--text-1)' : color }}>{step.label}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME: İADELER                                            */}
      {/* ========================================================= */}
      {activeTab === 'returns' && Array.isArray(returns) && (
        <div className="panel" style={{ padding: 0 }}>
          <div className="panel-header" style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}>
            <h2>İadeler</h2>
            <span className="panel-sub">{returns.length} kayıt</span>
          </div>
          {returns.length === 0 ? (
            <div className="empty-state">Henüz iade kaydı yok.</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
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
                    {isAdmin && <th style={{ textAlign: 'right' }}></th>}
                  </tr>
                </thead>
                <tbody>
                  {returns.map(r => {
                    const meta = RETURN_STATUS_META[r.status] || { label: r.status || '—', badgeClass: 'badge' };
                    return (
                      <tr key={r.id ?? r.returnNumber}>
                        <td className="mono" style={{ fontWeight: 600 }}>{r.returnNumber || '—'}</td>
                        <td className="mono">{r.orderNumber || '—'}</td>
                        <td>
                          <div>{r.customerName || '—'}</div>
                          {(r.receivedWarehouseName || r.warehouseName) && (
                            <div className="muted" style={{ fontSize: '0.75rem' }}>{r.receivedWarehouseName || r.warehouseName}</div>
                          )}
                        </td>
                        <td>{r.reason || '—'}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <span className={meta.badgeClass}>{meta.label}</span>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {r.vehiclePlate ? <Plate value={r.vehiclePlate} /> : <span className="muted">—</span>}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <span className={`badge ${r.isAuto ? 'badge-ai' : ''}`}>
                            {r.isAuto ? 'Otomatik' : 'Elle'}
                          </span>
                        </td>
                        <td className="mono muted" style={{ whiteSpace: 'nowrap', fontSize: '0.75rem' }}>
                          {fmtDateShort(r.createdAt)}
                        </td>
                        {isAdmin && (
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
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
      {/* SEKME 2: STOK HAREKET DEFTERİ (StockMovement)             */}
      {/* ========================================================= */}
      {activeTab === 'movements' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div className="card" >
            <h3 style={{ marginTop: 0 }}> Stok Hareketi İşle (Giriş / Çıkış / Sayım Düzeltme - ADJUST)</h3>
            <form onSubmit={handleStockAdjust} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', alignItems: 'end' }}>
              <div>
                <label style={{ fontSize: '0.8rem' }}>Ürün Seçin</label>
                <select required value={adjustForm.productId} onChange={e => setAdjustForm({ ...adjustForm, productId: e.target.value })} style={{ width: '100%', padding: '8px', borderRadius: '6px' }}>
                  <option value="">Seçiniz...</option>
                  {allProducts.map(p => (
                    <option key={p.id} value={p.id}>[{p.warehouseName}] {p.name} (Stok: {p.quantity})</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize: '0.8rem' }}>Hareket Tipi</label>
                <select value={adjustForm.type} onChange={e => setAdjustForm({ ...adjustForm, type: e.target.value })} style={{ width: '100%', padding: '8px', borderRadius: '6px' }}>
                  <option value="IN">IN (Depoya Giriş / İade)</option>
                  <option value="OUT">OUT (Depodan Çıkış / Fire)</option>
                  <option value="ADJUST">ADJUST (Net Sayım Düzeltmesi)</option>
                </select>
              </div>
              <div>
                <label style={{ fontSize: '0.8rem' }}>Miktar</label>
                <input type="number" min="1" required value={adjustForm.quantity} onChange={e => setAdjustForm({ ...adjustForm, quantity: parseInt(e.target.value) || 1 })} style={{ width: '100%', padding: '8px', borderRadius: '6px' }} />
              </div>
              <div>
                <label style={{ fontSize: '0.8rem' }}>Açıklama / Not</label>
                <input type="text" placeholder="Örn: Periyodik envanter sayımı" value={adjustForm.notes} onChange={e => setAdjustForm({ ...adjustForm, notes: e.target.value })} style={{ width: '100%', padding: '8px', borderRadius: '6px' }} />
              </div>
              <button type="submit" className="btn btn-primary">
                Hareketi Kaydet
              </button>
            </form>
          </div>

          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
              <h3 style={{ margin: 0 }}> Stok Hareket Defteri (İzlenebilirlik & AI Veri Kaynağı)</h3>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <select value={movementFilter.type} onChange={e => setMovementFilter({ ...movementFilter, type: e.target.value })} style={{ padding: '6px 10px', borderRadius: '6px' }}>
                  <option value="ALL">Tüm Hareket Tipleri</option>
                  <option value="IN">IN (Mal Kabul / Giriş)</option>
                  <option value="OUT">OUT (Dağıtım Çıkışı)</option>
                  <option value="TRANSFER_OUT">TRANSFER_OUT (Transfer Çıkışı)</option>
                  <option value="TRANSFER_IN">TRANSFER_IN (Transfer Girişi)</option>
                  <option value="SALE">SALE (Satış)</option>
                  <option value="ADJUST">ADJUST (Sayım Düzeltme)</option>
                </select>
                <input type="date" value={movementFilter.startDate} onChange={e => setMovementFilter({ ...movementFilter, startDate: e.target.value })} style={{ padding: '6px', borderRadius: '6px' }} />
                <input type="date" value={movementFilter.endDate} onChange={e => setMovementFilter({ ...movementFilter, endDate: e.target.value })} style={{ padding: '6px', borderRadius: '6px' }} />
                <button
                  onClick={() => exportToExcelCsv(
                    'Stok_Hareket_Defteri',
                    ['ID', 'Tarih', 'Depo', 'Ürün', 'SKU', 'Lot No', 'Tip', 'Miktar', 'Tutar (TL)', 'Referans', 'Açıklama'],
                    movements.map(m => [
                      m.id,
                      new Date(m.createdAt).toLocaleString('tr-TR'),
                      m.warehouse?.name,
                      m.product?.name,
                      m.product?.sku,
                      m.lotNumber || '-',
                      m.type,
                      m.quantity,
                      m.totalAmount,
                      m.reference || '-',
                      m.notes || '-'
                    ])
                  )}
                  style={{ padding: '6px 12px', background: 'var(--accent)', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}
                > Excel (CSV) İndir </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', color: 'var(--text-muted)' }}>
                    <th style={{ padding: '10px' }}>#ID</th>
                    <th style={{ padding: '10px' }}>Tarih</th>
                    <th style={{ padding: '10px' }}>Depo</th>
                    <th style={{ padding: '10px' }}>Ürün / Lot</th>
                    <th style={{ padding: '10px' }}>Tip</th>
                    <th style={{ padding: '10px' }}>Miktar</th>
                    <th style={{ padding: '10px' }}>Tutar</th>
                    <th style={{ padding: '10px' }}>Referans & Açıklama</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map(m => (
                    <tr key={m.id} style={{ borderBottom: '1px solid var(--surface-2)' }}>
                      <td style={{ padding: '10px', fontFamily: 'monospace' }}>#{m.id}</td>
                      <td style={{ padding: '10px' }}>{new Date(m.createdAt).toLocaleString('tr-TR')}</td>
                      <td style={{ padding: '10px' }}>{m.warehouse?.name}</td>
                      <td style={{ padding: '10px' }}>
                        <b>{m.product?.name}</b> <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>({m.lotNumber || 'STD'})</span>
                      </td>
                      <td style={{ padding: '10px' }}>
                        <span style={{
                          padding: '3px 8px',
                          borderRadius: '4px',
                          fontSize: '0.75rem',
                          fontWeight: 'bold',
                          background: m.type.includes('IN') ? 'var(--ok-soft)' : (m.type === 'SALE' ? 'var(--accent-soft)' : 'var(--warn-soft)'),
                          color: m.type.includes('IN') ? 'var(--ok)' : (m.type === 'SALE' ? 'var(--accent)' : 'var(--warn)')
                        }}>
                          {m.type}
                        </span>
                      </td>
                      <td style={{ padding: '10px', fontWeight: 'bold' }}>{m.quantity} Adet</td>
                      <td style={{ padding: '10px', color: 'var(--ok)' }}>₺{Number(m.totalAmount || 0).toLocaleString('tr-TR')}</td>
                      <td style={{ padding: '10px', color: 'var(--text-muted)' }}>{m.reference} — {m.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {movementCursor && (
              <div style={{ textAlign: 'center', marginTop: '14px' }}>
                <button
                  onClick={() => loadMovements(false, movementCursor)}
                  style={{ padding: '8px 20px', background: 'var(--surface-2)', color: '#fff', border: '1px solid var(--border)', borderRadius: '8px', cursor: 'pointer' }}
                >
                  Daha Fazla Yükle (Keyset Cursor #{movementCursor})
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 3: TEDARİKÇİ & SATIN ALMA SİPARİŞİ (PO)             */}
      {/* ========================================================= */}
      {activeTab === 'supply' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            className="panel"
            style={{
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap'
            }}
          >
            <span className="muted" style={{ fontSize: '0.8125rem' }}>
              Stok, son 3 simülasyon günündeki talebe göre hesaplanan sipariş noktasına inince ve başka depoda yeterli fazla yoksa tedarikçiye otomatik sipariş açılır.
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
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
            <div className="panel" style={{ padding: 0 }}>
              <div className="panel-header" style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}>
                <h2>Talebe göre yenileme</h2>
                <span className="panel-sub">{forecast.length} ürün</span>
              </div>
              {forecast.length === 0 ? (
                <div className="empty-state">Yenileme tahmini verisi yok.</div>
              ) : (
                <div style={{ maxHeight: '340px', overflow: 'auto' }}>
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
                          const da = a?.daysOfCover != null && Number.isFinite(Number(a.daysOfCover)) ? Number(a.daysOfCover) : Infinity; // null (talep yok) sona
                          const db = b?.daysOfCover != null && Number.isFinite(Number(b.daysOfCover)) ? Number(b.daysOfCover) : Infinity; // null (talep yok) sona
                          return da - db;
                        })
                        .map(item => {
                          const meta = REPLENISHMENT_STATUS_META[item.status] || { label: item.status || '—', badgeClass: 'badge' };
                          const coverColor = item.status === 'TUKENIYOR'
                            ? 'var(--crit)'
                            : item.status === 'SIPARIS_NOKTASI'
                              ? 'var(--warn)'
                              : undefined;
                          return (
                            <tr key={`${item.productId ?? item.sku}-${item.warehouseName || ''}`}>
                              <td>
                                <span style={{ fontWeight: 500 }}>{item.name || '—'}</span>
                                {item.sku && <span className="mono muted" style={{ fontSize: '0.75rem', marginLeft: '6px' }}>{item.sku}</span>}
                              </td>
                              <td>{item.warehouseName || '—'}</td>
                              <td className="num">{fmtInt(item.quantity)}</td>
                              <td className="num">{fmtDec(item.dailyDemand)}</td>
                              <td className="num muted">{fmtInt(item.reorderPoint)}</td>
                              <td className="num" style={{ fontWeight: 600, color: coverColor }}>
                                {item.daysOfCover !== null && item.daysOfCover !== undefined && Number.isFinite(Number(item.daysOfCover))
                                  ? `${fmtDec(item.daysOfCover)} gün`
                                  : '—'}
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>
                                {item.openPo ? (
                                  <span>
                                    <span className="mono">{item.openPo.poNumber}</span>
                                    {item.openPo.quantity != null && (
                                      <span className="muted" style={{ fontSize: '0.75rem' }}> · {fmtInt(item.openPo.quantity)}</span>
                                    )}
                                  </span>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>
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

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '20px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div className="card">
              <h3 style={{ marginTop: 0 }}> Dış Tedarikçiden Satın Alma Siparişi (PO) Aç</h3>
              <form onSubmit={handleCreatePo} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <select required value={newPo.supplierId} onChange={e => setNewPo({ ...newPo, supplierId: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }}>
                  <option value="">Tedarikçi Seçin...</option>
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
                <select required value={newPo.warehouseId} onChange={e => setNewPo({ ...newPo, warehouseId: e.target.value, productId: '' })} style={{ padding: '8px', borderRadius: '6px' }}>
                  <option value="">Hedef Depo Seçin...</option>
                  {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
                <select required value={newPo.productId} onChange={e => setNewPo({ ...newPo, productId: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }}>
                  <option value="">Ürün Seçin...</option>
                  {(warehouses.find(w => w.id == newPo.warehouseId)?.products || allProducts).map(p => (
                    <option key={p.id} value={p.id}>{p.name} (Mevcut: {p.quantity})</option>
                  ))}
                </select>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input type="number" min="1" placeholder="Miktar" required value={newPo.quantity} onChange={e => setNewPo({ ...newPo, quantity: parseInt(e.target.value) || 1 })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                  <input type="number" min="1" placeholder="Birim Maliyet (₺)" required value={newPo.unitCost} onChange={e => setNewPo({ ...newPo, unitCost: parseFloat(e.target.value) || 100 })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input type="text" placeholder="Lot No (Örn: LOT-2026-B9)" value={newPo.lotNumber} onChange={e => setNewPo({ ...newPo, lotNumber: e.target.value })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                  <input type="date" value={newPo.expiryDate} onChange={e => setNewPo({ ...newPo, expiryDate: e.target.value })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} title="Son Kullanma Tarihi (SKT)" />
                </div>
                <button type="submit" className="btn btn-primary">
                  Satın Alma Siparişi Oluştur
                </button>
              </form>
            </div>

            {role === 'ADMIN' && (
              <div className="card">
                <h3 style={{ marginTop: 0 }}> Yeni Tedarikçi Firma Ekle</h3>
                <form onSubmit={handleCreateSupplier} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <input type="text" required placeholder="Firma Adı" value={newSupplier.name} onChange={e => setNewSupplier({ ...newSupplier, name: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input type="text" placeholder="İlgili Kişi" value={newSupplier.contactName} onChange={e => setNewSupplier({ ...newSupplier, contactName: e.target.value })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                    <input type="text" placeholder="Telefon" value={newSupplier.phone} onChange={e => setNewSupplier({ ...newSupplier, phone: e.target.value })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                  </div>
                  <div className="field">
                    <label>Sağladığı kategoriler</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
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
                  <button type="submit" className="btn btn-primary">
                    Tedarikçiyi Kaydet
                  </button>
                </form>
              </div>
            )}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}> Satın Alma Siparişleri (PO) ve Mal Kabul</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {purchaseOrders.map(po => (
                <div key={po.id} style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--surface-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <div style={{ fontWeight: 'bold', color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span>{po.poNumber} — {po.supplier?.name}</span>
                      {String(po.poNumber || '').startsWith('PO-AUTO-') && (
                        <span className="badge badge-info">Otomatik</span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.85rem', marginTop: '4px' }}>
                      Hedef: <b>{po.warehouse?.name}</b> • Ürün: <b>{po.product?.name}</b>
                      {po.product?.category ? <span className="muted" style={{ fontSize: '0.75rem' }}> · {po.product.category}</span> : null} ({po.quantity} Adet)
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                      Tutar: ₺{Number(po.totalCost).toLocaleString('tr-TR')} • Lot: {po.lotNumber || 'STD'} • SKT: {po.expiryDate ? new Date(po.expiryDate).toLocaleDateString('tr-TR') : '-'}
                    </div>
                  </div>
                  <div>
                    {po.status === 'TESLIM_ALINDI' ? (
                      <span style={{ padding: '6px 12px', borderRadius: '6px', background: 'var(--ok-soft)', color: 'var(--ok)', fontWeight: 'bold', fontSize: '0.8rem' }}>
                        ✓ Depoya Teslim Alındı
                      </span>
                    ) : (
                      <button
                        onClick={() => handleReceivePo(po.id)}
                        style={{ padding: '8px 14px', background: 'var(--ok)', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.82rem' }}
                      > Mal Kabul Yap (Stoğa Ekle) </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 4: LOT VE SON KULLANMA TARİHİ (SKT) İLE FEFO        */}
      {/* ========================================================= */}
      {activeTab === 'fefo' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0 }}> FEFO (First-Expired, First-Out) Lot & Son Kullanma Tarihi Sıralaması</h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                Soğuk zincir ve raf ömürlü ürünler SKT yakınlığına göre otomatik sıralanır; sevkiyatta en yakın SKT'li Lot önceliklendirilir.
              </p>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '10px' }}>FEFO Sırası</th>
                  <th style={{ padding: '10px' }}>Depo</th>
                  <th style={{ padding: '10px' }}>Ürün Adı & SKU</th>
                  <th style={{ padding: '10px' }}>Lot Numarası</th>
                  <th style={{ padding: '10px' }}>Son Kullanma Tarihi (SKT)</th>
                  <th style={{ padding: '10px' }}>Kalan Gün</th>
                  <th style={{ padding: '10px' }}>Stok</th>
                  <th style={{ padding: '10px' }}>FEFO Öncelik Durumu</th>
                </tr>
              </thead>
              <tbody>
                {fefoProducts.map(p => (
                  <tr key={p.id} style={{ borderBottom: '1px solid var(--surface-2)' }}>
                    <td style={{ padding: '10px', fontWeight: 'bold' }}>#{p.fefoRank}</td>
                    <td style={{ padding: '10px' }}>{p.warehouse?.name}</td>
                    <td style={{ padding: '10px' }}>
                      <b>{p.name}</b> <span style={{ color: 'var(--text-muted)' }}>({p.sku})</span>
                      {p.requiresCold && <span style={{ marginLeft: '6px', color: 'var(--accent)', fontSize: '0.75rem' }}> Soğuk Zincir</span>}
                    </td>
                    <td style={{ padding: '10px', fontFamily: 'monospace' }}>{p.lotNumber || 'LOT-STD'}</td>
                    <td style={{ padding: '10px' }}>{p.expiryDate ? new Date(p.expiryDate).toLocaleDateString('tr-TR') : '-'}</td>
                    <td style={{ padding: '10px', fontWeight: 'bold', color: p.daysRemaining <= 15 ? 'var(--crit)' : (p.daysRemaining <= 45 ? 'var(--warn)' : 'var(--ok)') }}>
                      {p.daysRemaining} Gün
                    </td>
                    <td style={{ padding: '10px' }}>{p.quantity} Adet</td>
                    <td style={{ padding: '10px' }}>
                      <span style={{
                        padding: '4px 8px',
                        borderRadius: '6px',
                        fontSize: '0.75rem',
                        fontWeight: 'bold',
                        background: p.daysRemaining <= 15 ? 'var(--crit-soft)' : (p.daysRemaining <= 45 ? 'var(--warn-soft)' : 'var(--ok-soft)'),
                        color: p.daysRemaining <= 15 ? 'var(--crit)' : (p.daysRemaining <= 45 ? 'var(--warn)' : 'var(--ok)')
                      }}>
                        {p.fefoStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 5: EKSİK CRUD İŞLEMLERİ & DEPO BAZLI YETKİ (IDOR)   */}
      {/* ========================================================= */}
      {activeTab === 'crud' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Ürün Düzenleme (PUT) */}
          <div className="card">
            <h3 style={{ marginTop: 0 }}> Ürün Düzenleme (PUT /api/products/:id)</h3>
            {editingProduct ? (
              <form onSubmit={handleUpdateProduct} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', alignItems: 'end', marginBottom: '16px', padding: '14px', background: 'var(--accent-soft)', borderRadius: '8px' }}>
                <div>
                  <label style={{ fontSize: '0.75rem' }}>Ürün Adı</label>
                  <input type="text" value={editingProduct.name} onChange={e => setEditingProduct({ ...editingProduct, name: e.target.value })} style={{ width: '100%', padding: '7px', borderRadius: '6px' }} />
                </div>
                <div>
                  <label style={{ fontSize: '0.75rem' }}>SKU</label>
                  <input type="text" value={editingProduct.sku} onChange={e => setEditingProduct({ ...editingProduct, sku: e.target.value })} style={{ width: '100%', padding: '7px', borderRadius: '6px' }} />
                </div>
                <div>
                  <label style={{ fontSize: '0.75rem' }}>Stok Miktarı</label>
                  <input type="number" min="0" value={editingProduct.quantity} onChange={e => setEditingProduct({ ...editingProduct, quantity: parseInt(e.target.value) || 0 })} style={{ width: '100%', padding: '7px', borderRadius: '6px' }} />
                </div>
                <div>
                  <label style={{ fontSize: '0.75rem' }}>Kritik Sınır</label>
                  <input type="number" min="0" value={editingProduct.minQuantity} onChange={e => setEditingProduct({ ...editingProduct, minQuantity: parseInt(e.target.value) || 0 })} style={{ width: '100%', padding: '7px', borderRadius: '6px' }} />
                </div>
                <div>
                  <label style={{ fontSize: '0.75rem' }}>Lot No</label>
                  <input type="text" value={editingProduct.lotNumber || ''} onChange={e => setEditingProduct({ ...editingProduct, lotNumber: e.target.value })} style={{ width: '100%', padding: '7px', borderRadius: '6px' }} />
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>Kaydet</button>
                  <button type="button" onClick={() => setEditingProduct(null)} style={{ padding: '8px', background: 'var(--crit)', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer' }}>İptal</button>
                </div>
              </form>
            ) : (
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>Düzenlemek istediğiniz ürünün sağındaki <b>Düzenle</b> butonuna tıklayın.</p>
            )}

            <div style={{ maxHeight: '260px', overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left' }}>
                    <th style={{ padding: '8px' }}>Depo</th>
                    <th style={{ padding: '8px' }}>Ürün</th>
                    <th style={{ padding: '8px' }}>SKU</th>
                    <th style={{ padding: '8px' }}>Lot No</th>
                    <th style={{ padding: '8px' }}>Stok / Kritik</th>
                    <th style={{ padding: '8px' }}>İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {allProducts.map(p => (
                    <tr key={p.id} style={{ borderBottom: '1px solid var(--surface-2)' }}>
                      <td style={{ padding: '8px' }}>{p.warehouseName}</td>
                      <td style={{ padding: '8px', fontWeight: 'bold' }}>{p.name}</td>
                      <td style={{ padding: '8px' }}>{p.sku}</td>
                      <td style={{ padding: '8px', fontFamily: 'monospace' }}>{p.lotNumber || '-'}</td>
                      <td style={{ padding: '8px' }}>{p.quantity} / {p.minQuantity}</td>
                      <td style={{ padding: '8px' }}>
                        <button onClick={() => setEditingProduct(p)} style={{ padding: '4px 10px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.78rem' }}> Düzenle </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {role === 'ADMIN' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px' }}>
              {/* Araç Ekleme */}
              <div className="card">
                <h3 style={{ marginTop: 0 }}> Yeni Filo Aracı Ekle</h3>
                <form onSubmit={handleCreateVehicle} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <select
                    aria-label="Araç türü"
                    value={newVehicle.type}
                    onChange={e => {
                      const nextType = e.target.value;
                      setNewVehicle(prev => ({
                        ...prev,
                        type: nextType,
                        capacity: VEHICLE_DEFAULT_CAPACITY[nextType] ?? 5000
                      }));
                    }}
                    style={{ padding: '8px', borderRadius: '6px' }}
                  >
                    <option value="TRUCK">Kamyon</option>
                    <option value="VAN">Transit</option>
                    <option value="PLANE">Uçak</option>
                    <option value="DRONE">Drone</option>
                  </select>
                  <input type="text" required placeholder="Plaka (Örn: 34 MNB 99)" value={newVehicle.plate} onChange={e => setNewVehicle({ ...newVehicle, plate: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <input type="text" required placeholder="Sürücü Adı" value={newVehicle.driverName} onChange={e => setNewVehicle({ ...newVehicle, driverName: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <input type="number" min="1" placeholder="Kapasite (kg)" value={newVehicle.capacity} onChange={e => setNewVehicle({ ...newVehicle, capacity: e.target.value === '' ? '' : parseInt(e.target.value, 10) })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <button type="submit" className="btn btn-primary">Aracı Filoya Ekle</button>
                </form>
              </div>

              {/* Depo Ekleme */}
              <div className="card">
                <h3 style={{ marginTop: 0 }}> Yeni Lojistik Depo Ekle</h3>
                <form onSubmit={handleCreateWarehouse} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <input type="text" required placeholder="Depo Adı (Örn: Kocaeli Lojistik Üssü)" value={newWarehouse.name} onChange={e => setNewWarehouse({ ...newWarehouse, name: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input type="number" step="0.0001" placeholder="Enlem (Lat)" value={newWarehouse.latitude} onChange={e => setNewWarehouse({ ...newWarehouse, latitude: parseFloat(e.target.value) })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                    <input type="number" step="0.0001" placeholder="Boylam (Lon)" value={newWarehouse.longitude} onChange={e => setNewWarehouse({ ...newWarehouse, longitude: parseFloat(e.target.value) })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                  </div>
                  <button type="submit" className="btn btn-primary">Depoyu Kaydet</button>
                </form>
              </div>

              {/* Kullanıcı & Depo/Araç Yetki Atama (IDOR Önlemi) */}
              <div className="card">
                <h3 style={{ marginTop: 0 }}> Kullanıcı & Depo/Araç Yetkilendirme (IDOR)</h3>
                <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input type="text" required placeholder="Kullanıcı Adı" value={newUser.username} onChange={e => setNewUser({ ...newUser, username: e.target.value })} style={{ flex: 1, padding: '7px', borderRadius: '6px' }} />
                    <input type="password" required minLength={8} placeholder="Şifre (en az 8 karakter)" value={newUser.password} onChange={e => setNewUser({ ...newUser, password: e.target.value })} style={{ flex: 1, padding: '7px', borderRadius: '6px' }} />
                  </div>
                  <select value={newUser.role} onChange={e => setNewUser({ ...newUser, role: e.target.value })} style={{ padding: '7px', borderRadius: '6px' }}>
                    <option value="STAFF">STAFF (Depo Personeli - Depo Kısıtlı)</option>
                    <option value="DRIVER">DRIVER (Saha Sürücüsü - Araç Bağlı)</option>
                    <option value="ADMIN">ADMIN (Tam Yetkili Yönetici)</option>
                  </select>
                  {newUser.role === 'STAFF' && (
                    <select value={newUser.warehouseId} onChange={e => setNewUser({ ...newUser, warehouseId: e.target.value })} style={{ padding: '7px', borderRadius: '6px' }}>
                      <option value="">Atanacak Depo Seçin (IDOR Sınırı)...</option>
                      {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  )}
                  {newUser.role === 'DRIVER' && (
                    <select value={newUser.vehicleId} onChange={e => setNewUser({ ...newUser, vehicleId: e.target.value })} style={{ padding: '7px', borderRadius: '6px' }}>
                      <option value="">Atanacak Araç Seçin...</option>
                      {vehicles.map(v => <option key={v.id} value={v.id}>{v.plate} ({v.driverName})</option>)}
                    </select>
                  )}
                  <button type="submit" className="btn">Kullanıcı Oluştur</button>
                </form>

                <div style={{ fontSize: '0.78rem', maxHeight: '240px', overflowY: 'auto' }}>
                  {users.map(u => (
                    <div key={u.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px', padding: '4px 0', borderBottom: '1px solid var(--surface-2)' }}>
                      <span><b>{u.username}</b> ({u.role})</span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        {u.warehouseId ? `Depo #${u.warehouseId}` : (u.vehicleId ? `Araç #${u.vehicleId}` : 'Tüm Depolar')}
                      </span>
                      {passwordUserId === u.id ? (
                        <form onSubmit={e => handleChangePassword(e, u)} style={{ display: 'flex', flexBasis: '100%', flexWrap: 'wrap', gap: '6px' }}>
                          <input type="password" name="password" required minLength={8} autoComplete="new-password"
                            placeholder="Şifre (en az 8 karakter)" aria-label="Yeni şifre" disabled={savingPassword} style={{ flex: 1, minWidth: 0 }} />
                          <button type="submit" className="btn btn-sm btn-primary" disabled={savingPassword}>Kaydet</button>
                          <button type="button" className="btn btn-sm" disabled={savingPassword} onClick={() => setPasswordUserId(null)}>Vazgeç</button>
                        </form>
                      ) : (
                        <button type="button" className="btn btn-sm" disabled={savingPassword} onClick={() => setPasswordUserId(u.id)}>Şifre değiştir</button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 6: RAPORLAMA (KEYSET PAGINATION) & BİLDİRİMLER      */}
      {/* ========================================================= */}
      {activeTab === 'reports' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '20px' }}>
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
              <h3 style={{ margin: 0 }}> Denetim Logları & Raporlama (Keyset Pagination)</h3>
              <button
                onClick={() => exportToExcelCsv(
                  'Denetim_Log_Raporu',
                  ['ID', 'Tarih', 'Kullanıcı', 'İşlem Türü', 'Detaylar'],
                  pagedLogs.map(l => [l.id, new Date(l.createdAt).toLocaleString('tr-TR'), l.username ?? 'Sistem', l.action, l.details])
                )}
                style={{ padding: '7px 14px', background: 'var(--ok)', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
              > Excel (CSV) İndir </button>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
              <input type="date" value={logFilter.startDate} onChange={e => setLogFilter({ ...logFilter, startDate: e.target.value })} style={{ padding: '6px', borderRadius: '6px' }} />
              <input type="date" value={logFilter.endDate} onChange={e => setLogFilter({ ...logFilter, endDate: e.target.value })} style={{ padding: '6px', borderRadius: '6px' }} />
              <input type="text" placeholder="Log içinde ara..." value={logFilter.search} onChange={e => setLogFilter({ ...logFilter, search: e.target.value })} style={{ flex: 1, padding: '6px 10px', borderRadius: '6px' }} />
            </div>

            <div style={{ maxHeight: '380px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {pagedLogs.map(log => (
                <div key={log.id} style={{ padding: '10px', borderRadius: '8px', background: 'var(--surface-2)', border: '1px solid var(--border)', fontSize: '0.82rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)', marginBottom: '4px' }}>
                    <span>#{log.id} • {new Date(log.createdAt).toLocaleString('tr-TR')}</span>
                    <span>{log.username ?? 'Sistem'}</span>
                    <span style={{ color: 'var(--primary)', fontWeight: 'bold' }}>{log.action}</span>
                  </div>
                  <div>{log.details}</div>
                </div>
              ))}
            </div>

            {logCursor && (
              <div style={{ textAlign: 'center', marginTop: '12px' }}>
                <button
                  onClick={() => loadLogsAndNotifications(false, logCursor)}
                  style={{ padding: '8px 18px', background: 'var(--surface-2)', color: '#fff', border: '1px solid var(--border)', borderRadius: '8px', cursor: 'pointer' }}
                >
                  Daha Fazla Log Yükle (Keyset Cursor #{logCursor})
                </button>
              </div>
            )}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0, color: 'var(--warn)' }}> Kritik Stok E-posta & Telegram Bildirim Merkezi</h3>
            <form onSubmit={handleTestNotification} style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
              <select value={notifForm.channel} onChange={e => setNotifForm({ ...notifForm, channel: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }}>
                <option value="TELEGRAM">Telegram Bot API Bildirimi</option>
                <option value="EMAIL">Kurumsal E-posta (SMTP) Bildirimi</option>
              </select>
              <input type="text" placeholder="Alıcı (Chat ID veya E-posta)" value={notifForm.recipient} onChange={e => setNotifForm({ ...notifForm, recipient: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
              <input type="text" placeholder="Başlık" value={notifForm.subject} onChange={e => setNotifForm({ ...notifForm, subject: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
              <textarea rows={3} placeholder="Bildirim mesajı" value={notifForm.message} onChange={e => setNotifForm({ ...notifForm, message: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
              <button type="submit" className="btn"> Anlık Bildirim Gönder </button>
            </form>

            <h4 style={{ marginBottom: '8px', fontSize: '0.85rem' }}>Son Gönderilen Uyarılar</h4>
            <div style={{ maxHeight: '200px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {notifications.map(n => (
                <div key={n.id} style={{ padding: '8px', borderRadius: '6px', background: 'var(--warn-soft)', border: '1px solid var(--warn-soft)', fontSize: '0.78rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
                    <span>[{n.channel}] {n.subject}</span>
                    <span style={{ color: 'var(--ok)' }}>{n.status}</span>
                  </div>
                  <div style={{ color: 'var(--text-muted)', marginTop: '2px' }}>{n.message}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
