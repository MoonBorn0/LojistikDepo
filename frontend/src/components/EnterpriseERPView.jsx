import React, { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import {
  Layers, ArrowRight, RefreshCw, Download, Plus, CheckCircle, AlertTriangle,
  Truck, Warehouse, Users, Bell, Calendar, Edit3, Trash2, ShoppingCart, Package, ShieldAlert
} from 'lucide-react';
import { API_URL } from '../config';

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
  const [suppliers, setSuppliers] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [newSupplier, setNewSupplier] = useState({ name: '', contactName: '', phone: '', email: '', leadTimeDays: 2 });
  const [newPo, setNewPo] = useState({ supplierId: '', warehouseId: '', productId: '', quantity: 250, unitCost: 110, lotNumber: '', expiryDate: '' });

  // 4. FEFO & SKT State
  const [fefoProducts, setFefoProducts] = useState([]);

  // 5. CRUD & RBAC State
  const [users, setUsers] = useState([]);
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
    loadFefo();
    loadUsers();
    loadLogsAndNotifications(true);
  }, [loadPipelineData, loadMovements, loadSupplyChain, loadFefo, loadUsers, loadLogsAndNotifications]);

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
      setNewSupplier({ name: '', contactName: '', phone: '', email: '', leadTimeDays: 2 });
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
      toast.success('📥 Mal kabul tamamlandı, depo stoğu ve Lot/SKT güncellendi!');
      loadSupplyChain();
      loadMovements(true);
      loadFefo();
    } catch {
      toast.error('Sunucu hatası');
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

  const handleCreateVehicle = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/vehicles`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(newVehicle)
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
    { key: 'SIPARIS_ALINDI', label: '1. Sipariş Alındı', route: null },
    { key: 'TSP_TOPLAMA', label: '2. TSP Toplama (FEFO)', route: '/warehouse-picking' },
    { key: 'BIN_PACKING_3D', label: '3. 3D Kamyon Yükleme', route: '/bin-packing' },
    { key: 'VRP_DAGITIM', label: '4. VRP Rota Dağıtım', route: '/cvrp' },
    { key: 'POD_TESLIM_EDILDI', label: '5. İmzalı Teslimat (PoD)', route: '/driver' }
  ];

  return (
    <div style={{ maxWidth: '1450px', margin: '0 auto', paddingBottom: '40px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ margin: 0, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '1.6rem' }}>
            <Layers size={28} /> Kurumsal ERP, Tedarik Zinciri & Uçtan Uca Operasyon Merkezi
          </h1>
          <p style={{ margin: '4px 0 0 0', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
            Uçtan uca sipariş akışı, stok hareket defteri, dış tedarikçi satın alma (PO), FEFO/SKT yönetimi, RBAC/IDOR yetkilendirme ve raporlama.
          </p>
        </div>
      </div>

      {/* Sekme Menüsü */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '24px', borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
        {[
          { id: 'pipeline', label: '🔄 1. Uçtan Uca Sipariş Akışı' },
          { id: 'movements', label: '📒 2. Stok Hareket Defteri' },
          { id: 'supply', label: '🛒 3. Tedarikçi & Satın Alma (PO)' },
          { id: 'fefo', label: '⏳ 4. Lot & SKT (FEFO) Takibi' },
          { id: 'crud', label: '🛠️ 5. CRUD & Depo/Rol Yetkileri' },
          { id: 'reports', label: '📊 6. Raporlama & Bildirimler' }
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              padding: '10px 16px',
              borderRadius: '10px',
              border: activeTab === tab.id ? '1px solid var(--primary)' : '1px solid var(--border)',
              background: activeTab === tab.id ? 'var(--primary)' : 'rgba(255,255,255,0.03)',
              color: activeTab === tab.id ? '#fff' : 'var(--text-main)',
              fontWeight: 'bold',
              cursor: 'pointer',
              fontSize: '0.85rem'
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ========================================================= */}
      {/* SEKME 1: UÇTAN UCA SİPARİŞ AKIŞI (ORDER-TO-DELIVERY)       */}
      {/* ========================================================= */}
      {activeTab === 'pipeline' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div className="card" style={{ borderLeft: '4px solid var(--primary)' }}>
            <h3 style={{ marginTop: 0, color: 'var(--primary)' }}>➕ Yeni Uçtan Uca Müşteri Siparişi Başlat</h3>
            <form onSubmit={handleCreateOrder} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', alignItems: 'end' }}>
              <div>
                <label style={{ fontSize: '0.8rem' }}>Müşteri Noktası</label>
                <select required value={newOrder.customerId} onChange={e => setNewOrder({ ...newOrder, customerId: e.target.value })} style={{ width: '100%', padding: '8px', borderRadius: '6px' }}>
                  <option value="">Müşteri Seçin...</option>
                  {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: '0.8rem' }}>Çıkış Deposu</label>
                <select required value={newOrder.warehouseId} onChange={e => setNewOrder({ ...newOrder, warehouseId: e.target.value, productId: '' })} style={{ width: '100%', padding: '8px', borderRadius: '6px' }}>
                  <option value="">Depo Seçin...</option>
                  {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: '0.8rem' }}>Sipariş Ürünü</label>
                <select required value={newOrder.productId} onChange={e => setNewOrder({ ...newOrder, productId: e.target.value })} style={{ width: '100%', padding: '8px', borderRadius: '6px' }}>
                  <option value="">Ürün Seçin...</option>
                  {(warehouses.find(w => w.id == newOrder.warehouseId)?.products || allProducts).map(p => (
                    <option key={p.id} value={p.id}>{p.name} (Stok: {p.quantity}, Lot: {p.lotNumber || 'STD'})</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize: '0.8rem' }}>Adet</label>
                <input type="number" min="1" required value={newOrder.quantity} onChange={e => setNewOrder({ ...newOrder, quantity: parseInt(e.target.value) || 1 })} style={{ width: '100%', padding: '8px', borderRadius: '6px' }} />
              </div>
              <button type="submit" style={{ padding: '10px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>
                🚀 Sipariş Akışını Başlat
              </button>
            </form>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {orders.map(order => {
              const currentStage = order.workflowStage || (order.status === 'TESLIM_EDILDI' ? 'POD_TESLIM_EDILDI' : 'SIPARIS_ALINDI');
              const currentIdx = Math.max(0, WORKFLOW_STEPS.findIndex(s => s.key === currentStage));

              return (
                <div key={order.id} className="card" style={{ padding: '18px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
                    <div>
                      <span style={{ fontWeight: 'bold', color: 'var(--primary)', fontSize: '1.05rem' }}>
                        {order.orderNumber || `ORD-2026-00${order.id}`}
                      </span>
                      <span style={{ marginLeft: '10px', fontWeight: 600 }}>{order.customer?.name || 'Kurumsal Müşteri'}</span>
                      <span style={{ marginLeft: '10px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        ({order.totalWeight || 50} kg • Depo: {order.warehouseName || 'Merkez Depo'})
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      {currentIdx < WORKFLOW_STEPS.length - 1 ? (
                        <button
                          onClick={() => handleAdvanceOrder(order.id)}
                          style={{ padding: '7px 14px', background: '#10b981', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.82rem' }}
                        >
                          Sonraki Aşamaya İlerlet ➔
                        </button>
                      ) : (
                        <span style={{ padding: '5px 12px', background: 'rgba(16,185,129,0.15)', color: '#10b981', borderRadius: '6px', fontWeight: 'bold', fontSize: '0.8rem' }}>
                          ✓ Uçtan Uca Tamamlandı ({order.recipientName || 'İmzalı PoD'})
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 5 Aşamalı Pipeline Çubuğu */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '8px' }}>
                    {WORKFLOW_STEPS.map((step, idx) => {
                      const done = idx <= currentIdx;
                      const active = idx === currentIdx;
                      return (
                        <div
                          key={step.key}
                          onClick={() => step.route && navigate(step.route)}
                          style={{
                            padding: '10px',
                            borderRadius: '8px',
                            border: active ? '2px solid #00e5ff' : (done ? '1px solid #10b981' : '1px solid var(--border)'),
                            background: done ? 'rgba(16, 185, 129, 0.1)' : 'rgba(255,255,255,0.02)',
                            cursor: step.route ? 'pointer' : 'default',
                            textAlign: 'center'
                          }}
                          title={step.route ? 'İlgili modülü açmak için tıklayın' : ''}
                        >
                          <div style={{ fontSize: '0.78rem', fontWeight: 'bold', color: done ? '#10b981' : 'var(--text-muted)' }}>
                            {done ? '✓ ' : ''}{step.label}
                          </div>
                          {step.route && (
                            <div style={{ fontSize: '0.7rem', color: 'var(--primary)', marginTop: '4px' }}>
                              Modülü Aç ↗
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* SEKME 2: STOK HAREKET DEFTERİ (StockMovement)             */}
      {/* ========================================================= */}
      {activeTab === 'movements' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div className="card" style={{ borderLeft: '4px solid #10b981' }}>
            <h3 style={{ marginTop: 0, color: '#10b981' }}>📝 Stok Hareketi İşle (Giriş / Çıkış / Sayım Düzeltme - ADJUST)</h3>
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
              <button type="submit" style={{ padding: '10px 16px', background: '#10b981', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>
                Hareketi Kaydet
              </button>
            </form>
          </div>

          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
              <h3 style={{ margin: 0 }}>📒 Stok Hareket Defteri (İzlenebilirlik & AI Veri Kaynağı)</h3>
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
                  style={{ padding: '6px 12px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}
                >
                  📥 Excel (CSV) İndir
                </button>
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
                    <tr key={m.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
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
                          background: m.type.includes('IN') ? 'rgba(16,185,129,0.15)' : (m.type === 'SALE' ? 'rgba(59,130,246,0.15)' : 'rgba(245,158,11,0.15)'),
                          color: m.type.includes('IN') ? '#10b981' : (m.type === 'SALE' ? '#60a5fa' : '#fbbf24')
                        }}>
                          {m.type}
                        </span>
                      </td>
                      <td style={{ padding: '10px', fontWeight: 'bold' }}>{m.quantity} Adet</td>
                      <td style={{ padding: '10px', color: '#10b981' }}>₺{Number(m.totalAmount || 0).toLocaleString('tr-TR')}</td>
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
                  style={{ padding: '8px 20px', background: 'rgba(255,255,255,0.08)', color: '#fff', border: '1px solid var(--border)', borderRadius: '8px', cursor: 'pointer' }}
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
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '20px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div className="card">
              <h3 style={{ marginTop: 0, color: 'var(--primary)' }}>🛒 Dış Tedarikçiden Satın Alma Siparişi (PO) Aç</h3>
              <form onSubmit={handleCreatePo} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <select required value={newPo.supplierId} onChange={e => setNewPo({ ...newPo, supplierId: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }}>
                  <option value="">Tedarikçi Seçin...</option>
                  {suppliers.map(s => <option key={s.id} value={s.id}>{s.name} (Teslim: {s.leadTimeDays} Gün)</option>)}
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
                <button type="submit" style={{ padding: '10px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>
                  Satın Alma Siparişi Oluştur
                </button>
              </form>
            </div>

            {role === 'ADMIN' && (
              <div className="card">
                <h3 style={{ marginTop: 0 }}>🏢 Yeni Tedarikçi Firma Ekle</h3>
                <form onSubmit={handleCreateSupplier} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <input type="text" required placeholder="Firma Adı" value={newSupplier.name} onChange={e => setNewSupplier({ ...newSupplier, name: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input type="text" placeholder="İlgili Kişi" value={newSupplier.contactName} onChange={e => setNewSupplier({ ...newSupplier, contactName: e.target.value })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                    <input type="text" placeholder="Telefon" value={newSupplier.phone} onChange={e => setNewSupplier({ ...newSupplier, phone: e.target.value })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                  </div>
                  <button type="submit" style={{ padding: '9px', background: '#10b981', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>
                    Tedarikçiyi Kaydet
                  </button>
                </form>
              </div>
            )}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>📦 Satın Alma Siparişleri (PO) ve Mal Kabul</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {purchaseOrders.map(po => (
                <div key={po.id} style={{ padding: '14px', borderRadius: '10px', border: '1px solid var(--border)', background: 'rgba(255,255,255,0.02)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <div style={{ fontWeight: 'bold', color: 'var(--primary)' }}>
                      {po.poNumber} — {po.supplier?.name}
                    </div>
                    <div style={{ fontSize: '0.85rem', marginTop: '4px' }}>
                      Hedef: <b>{po.warehouse?.name}</b> • Ürün: <b>{po.product?.name}</b> ({po.quantity} Adet)
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                      Tutar: ₺{Number(po.totalCost).toLocaleString('tr-TR')} • Lot: {po.lotNumber || 'STD'} • SKT: {po.expiryDate ? new Date(po.expiryDate).toLocaleDateString('tr-TR') : '-'}
                    </div>
                  </div>
                  <div>
                    {po.status === 'TESLIM_ALINDI' ? (
                      <span style={{ padding: '6px 12px', borderRadius: '6px', background: 'rgba(16,185,129,0.15)', color: '#10b981', fontWeight: 'bold', fontSize: '0.8rem' }}>
                        ✓ Depoya Teslim Alındı
                      </span>
                    ) : (
                      <button
                        onClick={() => handleReceivePo(po.id)}
                        style={{ padding: '8px 14px', background: '#10b981', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.82rem' }}
                      >
                        📥 Mal Kabul Yap (Stoğa Ekle)
                      </button>
                    )}
                  </div>
                </div>
              ))}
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
              <h3 style={{ margin: 0 }}>⏳ FEFO (First-Expired, First-Out) Lot & Son Kullanma Tarihi Sıralaması</h3>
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
                  <tr key={p.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                    <td style={{ padding: '10px', fontWeight: 'bold' }}>#{p.fefoRank}</td>
                    <td style={{ padding: '10px' }}>{p.warehouse?.name}</td>
                    <td style={{ padding: '10px' }}>
                      <b>{p.name}</b> <span style={{ color: 'var(--text-muted)' }}>({p.sku})</span>
                      {p.requiresCold && <span style={{ marginLeft: '6px', color: '#38bdf8', fontSize: '0.75rem' }}>❄️ Soğuk Zincir</span>}
                    </td>
                    <td style={{ padding: '10px', fontFamily: 'monospace' }}>{p.lotNumber || 'LOT-STD'}</td>
                    <td style={{ padding: '10px' }}>{p.expiryDate ? new Date(p.expiryDate).toLocaleDateString('tr-TR') : '-'}</td>
                    <td style={{ padding: '10px', fontWeight: 'bold', color: p.daysRemaining <= 15 ? '#ef4444' : (p.daysRemaining <= 45 ? '#f59e0b' : '#10b981') }}>
                      {p.daysRemaining} Gün
                    </td>
                    <td style={{ padding: '10px' }}>{p.quantity} Adet</td>
                    <td style={{ padding: '10px' }}>
                      <span style={{
                        padding: '4px 8px',
                        borderRadius: '6px',
                        fontSize: '0.75rem',
                        fontWeight: 'bold',
                        background: p.daysRemaining <= 15 ? 'rgba(239,68,68,0.15)' : (p.daysRemaining <= 45 ? 'rgba(245,158,11,0.15)' : 'rgba(16,185,129,0.15)'),
                        color: p.daysRemaining <= 15 ? '#ef4444' : (p.daysRemaining <= 45 ? '#fbbf24' : '#10b981')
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
            <h3 style={{ marginTop: 0, color: 'var(--primary)' }}>✏️ Ürün Düzenleme (PUT /api/products/:id)</h3>
            {editingProduct ? (
              <form onSubmit={handleUpdateProduct} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', alignItems: 'end', marginBottom: '16px', padding: '14px', background: 'rgba(59,130,246,0.08)', borderRadius: '10px' }}>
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
                  <button type="submit" style={{ flex: 1, padding: '8px', background: '#10b981', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>Kaydet</button>
                  <button type="button" onClick={() => setEditingProduct(null)} style={{ padding: '8px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer' }}>İptal</button>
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
                    <tr key={p.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '8px' }}>{p.warehouseName}</td>
                      <td style={{ padding: '8px', fontWeight: 'bold' }}>{p.name}</td>
                      <td style={{ padding: '8px' }}>{p.sku}</td>
                      <td style={{ padding: '8px', fontFamily: 'monospace' }}>{p.lotNumber || '-'}</td>
                      <td style={{ padding: '8px' }}>{p.quantity} / {p.minQuantity}</td>
                      <td style={{ padding: '8px' }}>
                        <button onClick={() => setEditingProduct(p)} style={{ padding: '4px 10px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.78rem' }}>
                          ✏️ Düzenle
                        </button>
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
                <h3 style={{ marginTop: 0 }}>🚚 Yeni Filo Aracı Ekle</h3>
                <form onSubmit={handleCreateVehicle} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <input type="text" required placeholder="Plaka (Örn: 34 MNB 99)" value={newVehicle.plate} onChange={e => setNewVehicle({ ...newVehicle, plate: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <input type="text" required placeholder="Sürücü Adı" value={newVehicle.driverName} onChange={e => setNewVehicle({ ...newVehicle, driverName: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <input type="number" placeholder="Kapasite (kg)" value={newVehicle.capacity} onChange={e => setNewVehicle({ ...newVehicle, capacity: parseInt(e.target.value) || 5000 })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <button type="submit" style={{ padding: '9px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>Aracı Filoya Ekle</button>
                </form>
              </div>

              {/* Depo Ekleme */}
              <div className="card">
                <h3 style={{ marginTop: 0 }}>🏭 Yeni Lojistik Depo Ekle</h3>
                <form onSubmit={handleCreateWarehouse} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <input type="text" required placeholder="Depo Adı (Örn: Kocaeli Lojistik Üssü)" value={newWarehouse.name} onChange={e => setNewWarehouse({ ...newWarehouse, name: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input type="number" step="0.0001" placeholder="Enlem (Lat)" value={newWarehouse.latitude} onChange={e => setNewWarehouse({ ...newWarehouse, latitude: parseFloat(e.target.value) })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                    <input type="number" step="0.0001" placeholder="Boylam (Lon)" value={newWarehouse.longitude} onChange={e => setNewWarehouse({ ...newWarehouse, longitude: parseFloat(e.target.value) })} style={{ flex: 1, padding: '8px', borderRadius: '6px' }} />
                  </div>
                  <button type="submit" style={{ padding: '9px', background: '#10b981', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>Depoyu Kaydet</button>
                </form>
              </div>

              {/* Kullanıcı & Depo/Araç Yetki Atama (IDOR Önlemi) */}
              <div className="card">
                <h3 style={{ marginTop: 0 }}>🔐 Kullanıcı & Depo/Araç Yetkilendirme (IDOR)</h3>
                <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input type="text" required placeholder="Kullanıcı Adı" value={newUser.username} onChange={e => setNewUser({ ...newUser, username: e.target.value })} style={{ flex: 1, padding: '7px', borderRadius: '6px' }} />
                    <input type="password" required placeholder="Şifre" value={newUser.password} onChange={e => setNewUser({ ...newUser, password: e.target.value })} style={{ flex: 1, padding: '7px', borderRadius: '6px' }} />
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
                  <button type="submit" style={{ padding: '8px', background: '#8b5cf6', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>Kullanıcı Oluştur</button>
                </form>

                <div style={{ fontSize: '0.78rem', maxHeight: '130px', overflowY: 'auto' }}>
                  {users.map(u => (
                    <div key={u.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <span><b>{u.username}</b> ({u.role})</span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        {u.warehouseId ? `Depo #${u.warehouseId}` : (u.vehicleId ? `Araç #${u.vehicleId}` : 'Tüm Depolar')}
                      </span>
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
              <h3 style={{ margin: 0 }}>📊 Denetim Logları & Raporlama (Keyset Pagination)</h3>
              <button
                onClick={() => exportToExcelCsv(
                  'Denetim_Log_Raporu',
                  ['ID', 'Tarih', 'İşlem Türü', 'Detaylar'],
                  pagedLogs.map(l => [l.id, new Date(l.createdAt).toLocaleString('tr-TR'), l.action, l.details])
                )}
                style={{ padding: '7px 14px', background: '#10b981', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
              >
                📥 Excel (CSV) İndir
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
              <input type="date" value={logFilter.startDate} onChange={e => setLogFilter({ ...logFilter, startDate: e.target.value })} style={{ padding: '6px', borderRadius: '6px' }} />
              <input type="date" value={logFilter.endDate} onChange={e => setLogFilter({ ...logFilter, endDate: e.target.value })} style={{ padding: '6px', borderRadius: '6px' }} />
              <input type="text" placeholder="Log içinde ara..." value={logFilter.search} onChange={e => setLogFilter({ ...logFilter, search: e.target.value })} style={{ flex: 1, padding: '6px 10px', borderRadius: '6px' }} />
            </div>

            <div style={{ maxHeight: '380px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {pagedLogs.map(log => (
                <div key={log.id} style={{ padding: '10px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)', fontSize: '0.82rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)', marginBottom: '4px' }}>
                    <span>#{log.id} • {new Date(log.createdAt).toLocaleString('tr-TR')}</span>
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
                  style={{ padding: '8px 18px', background: 'rgba(255,255,255,0.08)', color: '#fff', border: '1px solid var(--border)', borderRadius: '8px', cursor: 'pointer' }}
                >
                  Daha Fazla Log Yükle (Keyset Cursor #{logCursor})
                </button>
              </div>
            )}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0, color: '#f59e0b' }}>🚨 Kritik Stok E-posta & Telegram Bildirim Merkezi</h3>
            <form onSubmit={handleTestNotification} style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
              <select value={notifForm.channel} onChange={e => setNotifForm({ ...notifForm, channel: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }}>
                <option value="TELEGRAM">Telegram Bot API Bildirimi</option>
                <option value="EMAIL">Kurumsal E-posta (SMTP) Bildirimi</option>
              </select>
              <input type="text" placeholder="Alıcı (Chat ID veya E-posta)" value={notifForm.recipient} onChange={e => setNotifForm({ ...notifForm, recipient: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
              <input type="text" placeholder="Başlık" value={notifForm.subject} onChange={e => setNotifForm({ ...notifForm, subject: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
              <textarea rows={3} placeholder="Bildirim mesajı" value={notifForm.message} onChange={e => setNotifForm({ ...notifForm, message: e.target.value })} style={{ padding: '8px', borderRadius: '6px' }} />
              <button type="submit" style={{ padding: '10px', background: '#f59e0b', color: '#000', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>
                🔔 Anlık Bildirim Gönder
              </button>
            </form>

            <h4 style={{ marginBottom: '8px', fontSize: '0.85rem' }}>Son Gönderilen Uyarılar</h4>
            <div style={{ maxHeight: '200px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {notifications.map(n => (
                <div key={n.id} style={{ padding: '8px', borderRadius: '6px', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)', fontSize: '0.78rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
                    <span>[{n.channel}] {n.subject}</span>
                    <span style={{ color: '#10b981' }}>{n.status}</span>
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
