import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Box, Check, Navigation, Package, Pause, Play, RotateCcw, Zap } from 'lucide-react';
import { API_URL } from '../config';
import { socket } from '../socket';
import { EmptyState, PageHeader, Skeleton } from './ui';
import RackHeatPanel from './RackHeatPanel';
import { distanceAtStep, getFloorPlan, getRoutePoints, pointAtDistance } from './toplamaGeometri';
import './toplama.css';

// Durum kodlarında Türkçe harf yok; ekranda düzgün yazılışı gösterilir
const ORDER_STATUS = {
  BEKLIYOR: 'Bekliyor',
  TOPLANIYOR: 'Toplanıyor',
  YUKLENDI: 'Yüklendi',
  DAGITIMDA: 'Dağıtımda',
  TESLIM_EDILDI: 'Teslim edildi',
  POD_TESLIM_EDILDI: 'İmzalı teslim edildi',
  IPTAL: 'İptal'
};

const numberOrDash = value => {
  if (value === null || value === undefined || typeof value === 'boolean') return '—';
  if (typeof value === 'string' && !value.trim()) return '—';
  const num = Number(value);
  return Number.isFinite(num)
    ? num.toLocaleString('tr-TR', { maximumFractionDigits: 1 })
    : '—';
};

const sentenceCase = value => {
  const text = String(value ?? '').trim().replace(/I/g, 'İ').toLocaleLowerCase('tr-TR');
  return text ? text.charAt(0).toLocaleUpperCase('tr-TR') + text.slice(1) : '—';
};

const zoneLabel = type =>
  type === 'FAST_MOVING' ? 'Hızlı dönen' : type === 'COLD_STORAGE' ? 'Soğuk zincir' : 'Kuru';

const zoneTone = type =>
  type === 'FAST_MOVING' ? 'fast' : type === 'COLD_STORAGE' ? 'cold' : 'dry';

const safeSteps = result => (Array.isArray(result?.steps) ? result.steps : []);

const parseSafeItems = itemsJson => {
  if (!itemsJson) return [];
  try {
    const parsed = typeof itemsJson === 'string' ? JSON.parse(itemsJson) : itemsJson;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const parseItemQty = raw => {
  const candidate = raw?.quantity ?? raw?.qty;
  if (
    candidate === null ||
    candidate === undefined ||
    candidate === '' ||
    typeof candidate === 'boolean'
  ) {
    return 1;
  }
  const num = Number(candidate);
  return Number.isFinite(num) && num > 0 ? num : 1;
};

export default function WarehousePicker() {
  const [warehouses, setWarehouses] = useState([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
  const [orders, setOrders] = useState([]);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [layout, setLayout] = useState(null);
  const [routeState, setRouteState] = useState(null);
  const [loading, setLoading] = useState(false);
  const [isSimRunning, setIsSimRunning] = useState(false);
  const [simStepIndex, setSimStepIndex] = useState(0);
  const [simSpeed, setSimSpeed] = useState(1);
  const [selectedRackForModal, setSelectedRackForModal] = useState(null);
  const [planMode, setPlanMode] = useState('route');
  const [heatDays, setHeatDays] = useState(7);
  const [heatData, setHeatData] = useState(null);
  const [heatLoading, setHeatLoading] = useState(false);
  const [heatError, setHeatError] = useState('');
  const [movingKey, setMovingKey] = useState(null);
  const [highlightedMove, setHighlightedMove] = useState(null);

  const simTimerRef = useRef(null);
  const reloadTimerRef = useRef(null);
  const layoutSeqRef = useRef(0);
  const layoutAbortRef = useRef(null);
  const routeSeqRef = useRef(0);
  const heatSeqRef = useRef(0);
  const heatAbortRef = useRef(null);
  const dialogRef = useRef(null);
  const rackTriggerRef = useRef(null);
  const listRef = useRef(null);
  const forkliftRef = useRef(null);
  const animationRef = useRef(null);
  const previousStepRef = useRef(0);

  const hasRouteRef = useRef(false);
  const selectedWarehouseIdRef = useRef(selectedWarehouseId);
  const selectedOrderIdRef = useRef(selectedOrderId);
  const planModeRef = useRef(planMode);
  const heatDaysRef = useRef(heatDays);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isAdmin = localStorage.getItem('role') === 'ADMIN';
  const isHeatMode = planMode === 'heat';

  const activeRoute =
    routeState && String(routeState.warehouseId) === String(selectedWarehouseId)
      ? routeState
      : null;
  const pickingResult = activeRoute?.result || null;
  const missingItems = activeRoute?.missing || [];
  const ordersBySku = activeRoute?.ordersBySku || {};

  hasRouteRef.current = Boolean(pickingResult);
  selectedWarehouseIdRef.current = selectedWarehouseId;
  selectedOrderIdRef.current = selectedOrderId;
  planModeRef.current = planMode;
  heatDaysRef.current = heatDays;

  const stepIntervalMs = Math.max(250, Math.floor(1100 / simSpeed));
  const stepIntervalRef = useRef(stepIntervalMs);
  stepIntervalRef.current = stepIntervalMs;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    Promise.all([
      fetch(`${API_URL}/api/warehouses`, { signal: controller.signal })
        .then(res => (res.ok ? res.json() : Promise.reject(new Error('warehouses'))))
        .catch(err => {
          if (err?.name !== 'AbortError') toast.error('Depolar yüklenemedi.');
          return null;
        }),
      fetch(`${API_URL}/api/customer-orders`, { signal: controller.signal })
        .then(res => (res.ok ? res.json() : Promise.reject(new Error('orders'))))
        .catch(err => {
          if (err?.name !== 'AbortError') toast.error('Siparişler yüklenemedi.');
          return null;
        })
    ]).then(([whData, orderData]) => {
      if (cancelled) return;
      const active = Array.isArray(whData) ? whData.filter(w => w.isOpen) : [];
      const list = Array.isArray(orderData) ? orderData : [];
      setWarehouses(active);
      setOrders(list);

      if (active.length) {
        let bestWarehouse = active[0];
        let bestCount = -1;
        for (const wh of active) {
          const count = list.filter(
            order => order.status === 'BEKLIYOR' && String(order.warehouseId) === String(wh.id)
          ).length;
          if (count > bestCount) {
            bestCount = count;
            bestWarehouse = wh;
          }
        }
        setSelectedWarehouseId(String(bestWarehouse.id));
        setSelectedOrderId(bestCount > 0 ? 'wave' : '');
      }
      setInitialLoaded(true);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  const loadLayout = useCallback(warehouseId => {
    if (!warehouseId) return Promise.resolve();
    if (layoutAbortRef.current) layoutAbortRef.current.abort();
    const controller = new AbortController();
    layoutAbortRef.current = controller;
    layoutSeqRef.current += 1;
    const seq = layoutSeqRef.current;

    return fetch(`${API_URL}/api/warehouses/${warehouseId}/layout`, {
      signal: controller.signal
    })
      .then(res => (res.ok ? res.json() : Promise.reject(new Error('layout'))))
      .then(data => {
        if (seq !== layoutSeqRef.current) return;
        setLayout(data);
      })
      .catch(err => {
        if (err?.name === 'AbortError') return;
        if (seq === layoutSeqRef.current) toast.error('Depo planı yüklenemedi.');
      });
  }, []);

  const loadHeat = useCallback((warehouseId, days, { preserveData = false } = {}) => {
    if (!warehouseId) return Promise.resolve();
    if (heatAbortRef.current) heatAbortRef.current.abort();
    const controller = new AbortController();
    heatAbortRef.current = controller;
    heatSeqRef.current += 1;
    const seq = heatSeqRef.current;

    setHeatLoading(true);
    setHeatError('');
    if (!preserveData) setHeatData(null);

    return fetch(`${API_URL}/api/warehouses/${warehouseId}/rack-heat?days=${days}`, {
      signal: controller.signal
    })
      .then(async res => {
        const data = await res.json().catch(() => null);
        if (seq !== heatSeqRef.current) return;
        if (!res.ok) {
          if (!preserveData) setHeatData(null);
          setHeatError(data?.detail || data?.error || 'Raf ısı haritası yüklenemedi.');
          return;
        }
        setHeatData(data);
      })
      .catch(err => {
        if (err?.name === 'AbortError') return;
        if (seq === heatSeqRef.current) {
          if (!preserveData) setHeatData(null);
          setHeatError('Raf ısı haritası yüklenemedi.');
        }
      })
      .finally(() => {
        if (seq === heatSeqRef.current) setHeatLoading(false);
      });
  }, []);

  useEffect(() => {
    const onDataChanged = () => {
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = setTimeout(() => {
        reloadTimerRef.current = null;
        fetch(`${API_URL}/api/customer-orders`)
          .then(res => (res.ok ? res.json() : null))
          .then(data => {
            if (!Array.isArray(data)) return;
            setOrders(data);
            if (hasRouteRef.current) return;
            const whId = selectedWarehouseIdRef.current;
            const waiting = data.filter(
              order => order.status === 'BEKLIYOR' && String(order.warehouseId) === String(whId)
            );
            const currentOrder = selectedOrderIdRef.current;
            if (!waiting.length) {
              setSelectedOrderId('');
            } else if (
              currentOrder !== 'wave' &&
              !waiting.some(order => String(order.id) === String(currentOrder))
            ) {
              setSelectedOrderId('wave');
            }
          })
          .catch(() => {});

        if (planModeRef.current === 'heat' && selectedWarehouseIdRef.current) {
          loadHeat(selectedWarehouseIdRef.current, heatDaysRef.current, { preserveData: true });
        }
      }, 1000);
    };

    socket.on('data_changed', onDataChanged);
    return () => {
      socket.off('data_changed', onDataChanged);
      if (reloadTimerRef.current) {
        clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
    };
  }, [loadHeat]);

  const resetSimulation = () => {
    setIsSimRunning(false);
    setSimStepIndex(0);
    previousStepRef.current = 0;
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
  };

  useEffect(() => {
    if (!selectedWarehouseId) return undefined;
    loadLayout(selectedWarehouseId);
    return () => {
      if (layoutAbortRef.current) {
        layoutAbortRef.current.abort();
        layoutAbortRef.current = null;
      }
    };
  }, [selectedWarehouseId, loadLayout]);

  useEffect(() => {
    setHighlightedMove(null);
    if (planMode !== 'heat' || !selectedWarehouseId) {
      if (heatAbortRef.current) {
        heatAbortRef.current.abort();
        heatAbortRef.current = null;
      }
      return undefined;
    }
    setIsSimRunning(false);
    loadHeat(selectedWarehouseId, heatDays);
    return () => {
      if (heatAbortRef.current) {
        heatAbortRef.current.abort();
        heatAbortRef.current = null;
      }
    };
  }, [planMode, selectedWarehouseId, heatDays, loadHeat]);

  const depotWaitingOrders = useMemo(
    () =>
      orders.filter(
        order =>
          order.status === 'BEKLIYOR' && String(order.warehouseId) === String(selectedWarehouseId)
      ),
    [orders, selectedWarehouseId]
  );

  const selectedOrder =
    selectedOrderId && selectedOrderId !== 'wave'
      ? depotWaitingOrders.find(order => String(order.id) === String(selectedOrderId)) || null
      : null;

  const waveSummary = useMemo(() => {
    if (selectedOrderId !== 'wave' || !depotWaitingOrders.length) return null;
    const customerKeys = new Set();
    const productKeys = new Set();
    let totalQty = 0;
    let fallbackItems = 0;

    for (const order of depotWaitingOrders) {
      const custKey = order.customerId ?? order.customer?.id ?? order.customer?.name;
      if (custKey !== null && custKey !== undefined && custKey !== '') {
        customerKeys.add(String(custKey));
      }
      const parsed = parseSafeItems(order.itemsJson);
      if (!parsed.length && order.itemsCount !== null && order.itemsCount !== undefined) {
        const count = Number(order.itemsCount);
        if (Number.isFinite(count) && count > 0) fallbackItems += count;
      }
      parsed.forEach((raw, idx) => {
        if (!raw || typeof raw !== 'object') return;
        const pKey = raw.productId ?? raw.sku ?? `${order.id}-${idx}`;
        productKeys.add(String(pKey));
        totalQty += parseItemQty(raw);
      });
    }

    const warehouseName =
      layout?.name ||
      warehouses.find(w => String(w.id) === String(selectedWarehouseId))?.name ||
      depotWaitingOrders[0]?.warehouseName ||
      '—';

    return {
      orderCount: depotWaitingOrders.length,
      customerCount: customerKeys.size,
      itemCount: productKeys.size || fallbackItems,
      totalQty,
      warehouseName
    };
  }, [selectedOrderId, depotWaitingOrders, layout, warehouses, selectedWarehouseId]);

  const handleWarehouseChange = value => {
    routeSeqRef.current += 1;
    heatSeqRef.current += 1;
    if (heatAbortRef.current) {
      heatAbortRef.current.abort();
      heatAbortRef.current = null;
    }
    setLoading(false);
    setSelectedWarehouseId(value);
    setRouteState(null);
    setHeatData(null);
    setHeatError('');
    setHighlightedMove(null);
    resetSimulation();
    const waiting = orders.filter(
      order => order.status === 'BEKLIYOR' && String(order.warehouseId) === String(value)
    );
    setSelectedOrderId(waiting.length > 0 ? 'wave' : '');
  };

  const handleMoveRack = async suggestion => {
    if (!selectedWarehouseId || !suggestion || movingKey) return;
    const whId = selectedWarehouseId;
    const days = heatDays;
    const key = `${suggestion.productId}-${suggestion.toRackId}`;
    setMovingKey(key);
    try {
      const res = await fetch(`${API_URL}/api/warehouses/${whId}/rack-moves`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: suggestion.productId,
          toRackId: suggestion.toRackId,
          days
        })
      });
      const data = await res.json().catch(() => null);
      if (!mountedRef.current || String(selectedWarehouseIdRef.current) !== String(whId)) return;
      const activeDays = heatDaysRef.current;
      if (!res.ok) {
        toast.error(data?.detail || data?.error || 'Ürün taşınamadı.');
        if (res.status === 409) {
          await Promise.all([
            planModeRef.current === 'heat'
              ? loadHeat(whId, activeDays, { preserveData: true })
              : Promise.resolve(),
            loadLayout(whId)
          ]);
        }
        return;
      }
      setHighlightedMove(null);
      toast.success('Ürün taşındı');
      await Promise.all([
        planModeRef.current === 'heat'
          ? loadHeat(whId, activeDays, { preserveData: true })
          : Promise.resolve(),
        loadLayout(whId)
      ]);
    } catch {
      if (mountedRef.current && String(selectedWarehouseIdRef.current) === String(whId)) {
        toast.error('Sunucuya ulaşılamadı.');
      }
    } finally {
      if (mountedRef.current) setMovingKey(null);
    }
  };

  const handleOrderChange = value => {
    routeSeqRef.current += 1;
    setLoading(false);
    setSelectedOrderId(value);
    setRouteState(null);
    resetSimulation();
  };

  const runPickerTsp = async () => {
    if (!selectedWarehouseId || !selectedOrderId) {
      toast.error('Önce bir sipariş seçin.');
      return;
    }
    routeSeqRef.current += 1;
    const seq = routeSeqRef.current;
    const mode = selectedOrderId === 'wave' ? 'wave' : 'single';
    const endpoint =
      mode === 'wave'
        ? `${API_URL}/api/optimization/picking-wave/${selectedWarehouseId}`
        : `${API_URL}/api/optimization/picking-tsp/${selectedOrderId}`;

    setLoading(true);
    resetSimulation();
    try {
      const res = await fetch(endpoint);
      const data = await res.json();
      if (seq !== routeSeqRef.current) return;
      if (!res.ok) {
        toast.error(data.error || 'Toplama rotası oluşturulamadı.');
        return;
      }
      const routeWarehouseId = data.warehouseId
        ? String(data.warehouseId)
        : String(selectedWarehouseId);
      setRouteState({
        warehouseId: routeWarehouseId,
        mode,
        result: data.result,
        missing: Array.isArray(data.missing) ? data.missing : [],
        ordersBySku:
          data.ordersBySku && typeof data.ordersBySku === 'object' ? data.ordersBySku : {},
        orders: Array.isArray(data.orders) ? data.orders : []
      });
      if (routeWarehouseId && routeWarehouseId !== String(selectedWarehouseId)) {
        setSelectedWarehouseId(routeWarehouseId);
      }
      toast.success('Rota hazır');
    } catch {
      if (seq === routeSeqRef.current) toast.error('Sunucuya ulaşılamadı.');
    } finally {
      if (seq === routeSeqRef.current) setLoading(false);
    }
  };

  const steps = safeSteps(pickingResult);

  const handleTogglePlay = () => {
    if (isSimRunning) {
      setIsSimRunning(false);
      return;
    }
    if (steps.length > 1 && simStepIndex >= steps.length - 1) {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
      previousStepRef.current = 0;
      setSimStepIndex(0);
    }
    setIsSimRunning(true);
  };

  useEffect(() => {
    if (!isSimRunning || !steps.length) return undefined;
    simTimerRef.current = setInterval(() => {
      setSimStepIndex(current => {
        if (current < steps.length - 1) return current + 1;
        setIsSimRunning(false);
        toast.success('Toplama tamamlandı');
        return current;
      });
    }, stepIntervalMs);
    return () => {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    };
  }, [isSimRunning, stepIntervalMs, pickingResult, steps.length]);

  useEffect(() => {
    const container = listRef.current;
    const current = container?.querySelector(`[data-step="${simStepIndex}"]`);
    if (current && container) {
      const itemTop = current.offsetTop;
      if (itemTop < container.scrollTop) {
        container.scrollTop = itemTop;
      } else if (itemTop + current.offsetHeight > container.scrollTop + container.clientHeight) {
        container.scrollTop = itemTop + current.offsetHeight - container.clientHeight;
      }
    }
  }, [simStepIndex]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (selectedRackForModal && dialog && !dialog.open) dialog.showModal();
    if (!selectedRackForModal && dialog?.open) dialog.close();
  }, [selectedRackForModal]);

  useEffect(() => {
    if (selectedRackForModal) rackTriggerRef.current?.focus();
  }, [selectedRackForModal]);

  const floor = useMemo(() => getFloorPlan(layout?.zones || []), [layout]);
  const routePoints = useMemo(() => getRoutePoints(steps, floor), [steps, floor]);
  const routePath = routePoints
    .map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`)
    .join(' ');
  const pathLength = routePoints.reduce(
    (sum, point, index) =>
      index
        ? sum +
          Math.abs(point.x - routePoints[index - 1].x) +
          Math.abs(point.y - routePoints[index - 1].y)
        : 0,
    0
  );
  const travelProgress = distanceAtStep(routePoints, simStepIndex);

  useEffect(() => {
    const node = forkliftRef.current;
    if (!node || !routePoints.length) return undefined;
    const from = previousStepRef.current;
    const to = simStepIndex;
    previousStepRef.current = to;
    if (animationRef.current) cancelAnimationFrame(animationRef.current);
    const startDistance = distanceAtStep(routePoints, from);
    const endDistance = distanceAtStep(routePoints, to);
    const move = distance => {
      const point = pointAtDistance(routePoints, distance);
      node.setAttribute('transform', `translate(${point.x} ${point.y})`);
    };
    if (to <= from) {
      move(endDistance);
      return undefined;
    }
    const duration = Math.max(100, Math.round(stepIntervalRef.current * 0.8));
    const started = performance.now();
    const frame = now => {
      const progress = Math.min(1, (now - started) / duration);
      move(startDistance + (endDistance - startDistance) * progress);
      if (progress < 1) {
        animationRef.current = requestAnimationFrame(frame);
      } else {
        animationRef.current = null;
      }
    };
    animationRef.current = requestAnimationFrame(frame);
    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
    };
  }, [simStepIndex, routePoints]);

  const openRack = (rack, zone, trigger) => {
    rackTriggerRef.current = trigger;
    setSelectedRackForModal({ rack, zone });
  };

  const activeZones = [
    ...new Map(
      (layout?.zones || [])
        .filter(zone => zone.racks?.length)
        .map(zone => [zone.type || 'OTHER', zone])
    ).values()
  ];

  const savings =
    typeof pickingResult?.savingPercentage === 'string'
      ? pickingResult.savingPercentage.replace('.', ',')
      : pickingResult?.savingPercentage == null
        ? '—'
        : `${numberOrDash(pickingResult.savingPercentage)}%`;

  const rackVisits = useMemo(() => {
    const byCode = new Map();
    let order = 0;
    steps.forEach((step, index) => {
      if (!step?.item || !step.rackCode) return;
      const existing = byCode.get(step.rackCode);
      if (existing) {
        existing.lastStep = index;
      } else {
        order += 1;
        byCode.set(step.rackCode, {
          order,
          firstStep: index,
          lastStep: index
        });
      }
    });
    return byCode;
  }, [steps]);

  const reachedRackCount = useMemo(() => {
    let count = 0;
    for (const info of rackVisits.values()) {
      if (info.firstStep <= simStepIndex) count += 1;
    }
    return count;
  }, [rackVisits, simStepIndex]);

  const currentTargetRackCode = steps[simStepIndex]?.item ? steps[simStepIndex].rackCode : null;
  const totalPickSteps = steps.filter(step => Boolean(step?.item)).length;
  const donePickSteps = steps.filter((step, idx) => Boolean(step?.item) && idx < simStepIndex).length;

  const { heatByRackId, heatByCode, maxHeatPicks } = useMemo(() => {
    const byId = new Map();
    const byCode = new Map();
    let maxPicks = 0;
    const rows = Array.isArray(heatData?.racks) ? heatData.racks : [];
    for (const row of rows) {
      const picks =
        row?.picks !== null && row?.picks !== undefined && Number.isFinite(Number(row.picks))
          ? Number(row.picks)
          : null;
      if (row?.rackId != null) byId.set(Number(row.rackId), { ...row, picks });
      if (row?.code) byCode.set(String(row.code), { ...row, picks });
      if (picks !== null && picks > maxPicks) maxPicks = picks;
    }
    return { heatByRackId: byId, heatByCode: byCode, maxHeatPicks: maxPicks };
  }, [heatData]);

  const heatOrderCountLabel =
    heatData?.orderCount !== null &&
    heatData?.orderCount !== undefined &&
    Number.isFinite(Number(heatData.orderCount))
      ? Math.round(Number(heatData.orderCount)).toLocaleString('tr-TR')
      : '—';

  return (
    <main className="toplama-page">
      <PageHeader
        title="Depo içi toplama"
        description="Depo planında rafları ve sipariş toplama rotasını görüntüleyin."
        actions={
          <div className="toplama-controls">
            <label className="field">
              Depo
              <select
                value={selectedWarehouseId}
                onChange={event => handleWarehouseChange(event.target.value)}
              >
                <option value="">Depo seçin</option>
                {warehouses.map((warehouse, index) => (
                  <option key={`${warehouse.id}-${index}`} value={warehouse.id}>
                    {warehouse.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Sipariş
              <select
                value={depotWaitingOrders.length ? selectedOrderId : ''}
                onChange={event => handleOrderChange(event.target.value)}
                disabled={!depotWaitingOrders.length}
              >
                {!depotWaitingOrders.length ? (
                  <option value="">Bekleyen sipariş yok</option>
                ) : (
                  <>
                    <option value="wave">
                      Bekleyen tüm siparişler ({depotWaitingOrders.length})
                    </option>
                    {depotWaitingOrders.map((order, index) => (
                      <option key={`${order.id}-${index}`} value={order.id}>
                        {order.orderNumber || `Sipariş #${order.id}`} ·{' '}
                        {order.customer?.name || 'Müşteri'} · {numberOrDash(order.itemsCount)} kalem
                      </option>
                    ))}
                  </>
                )}
              </select>
            </label>
            <button
              className="btn btn-primary"
              onClick={runPickerTsp}
              disabled={loading || !selectedWarehouseId || !depotWaitingOrders.length || !selectedOrderId}
            >
              <Zap size={16} />
              {loading ? 'Hesaplanıyor…' : 'Rotayı çiz'}
            </button>
          </div>
        }
      />

      {initialLoaded && selectedWarehouseId && !depotWaitingOrders.length ? (
        <section className="panel">
          <EmptyState icon={Package} title="Bu depoda bekleyen sipariş yok">
            Başka bir depo seçin ya da yeni sipariş gelmesini bekleyin.
          </EmptyState>
        </section>
      ) : null}

      {waveSummary && (
        <section className="panel toplama-order">
          <div>
            <span className="panel-sub">Sipariş</span>
            <strong>{numberOrDash(waveSummary.orderCount)}</strong>
          </div>
          <div>
            <span className="panel-sub">Müşteri</span>
            <strong>{numberOrDash(waveSummary.customerCount)}</strong>
          </div>
          <div>
            <span className="panel-sub">Kalem</span>
            <strong>{numberOrDash(waveSummary.itemCount)}</strong>
          </div>
          <div>
            <span className="panel-sub">Toplam adet</span>
            <strong>{numberOrDash(waveSummary.totalQty)}</strong>
          </div>
          <div>
            <span className="panel-sub">Depo</span>
            <strong>{waveSummary.warehouseName}</strong>
          </div>
        </section>
      )}

      {selectedOrder && (
        <section className="panel toplama-order">
          <div>
            <span className="panel-sub">Müşteri</span>
            <strong>{selectedOrder.customer?.name || '—'}</strong>
          </div>
          <div>
            <span className="panel-sub">Adres</span>
            <strong>{selectedOrder.customer?.address || '—'}</strong>
          </div>
          <div>
            <span className="panel-sub">Ağırlık</span>
            <strong>{numberOrDash(selectedOrder.totalWeight)} kg</strong>
          </div>
          <div>
            <span className="panel-sub">Depo</span>
            <strong>{selectedOrder.warehouseName || layout?.name || '—'}</strong>
          </div>
          <div>
            <span className="panel-sub">Durum</span>
            <strong>
              {ORDER_STATUS[selectedOrder.status] ||
                sentenceCase(String(selectedOrder.status || 'Bekliyor').replaceAll('_', ' '))}
            </strong>
          </div>
        </section>
      )}

      {pickingResult && (
        <section className="kpi-strip toplama-kpis">
          <div className="kpi">
            <div className="kpi-label">Yürüme yolu</div>
            <div className="kpi-value">{numberOrDash(pickingResult.optimizedDistanceMeters)} m</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Sipariş sırasıyla gidilseydi</div>
            <div className="kpi-value">{numberOrDash(pickingResult.initialDistanceMeters)} m</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Tasarruf</div>
            <div className="kpi-value">{savings}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Toplanacak</div>
            <div className="kpi-value">{numberOrDash(pickingResult.totalItems)} kalem</div>
          </div>
        </section>
      )}

      <div className="toplama-layout">
        <section className="panel toplama-plan-panel">
          <header className="panel-header toplama-plan-header">
            <div>
              <h2>{layout?.name || 'Depo planı'}</h2>
              <p className="panel-sub">{floor.racks.length} raf · üstten görünüm</p>
            </div>
            <div className="toplama-plan-actions">
              <div className="segmented" role="group" aria-label="Plan görünümü">
                <button
                  type="button"
                  className={!isHeatMode ? 'is-active' : ''}
                  aria-pressed={!isHeatMode}
                  onClick={() => setPlanMode('route')}
                >
                  Rota
                </button>
                <button
                  type="button"
                  className={isHeatMode ? 'is-active' : ''}
                  aria-pressed={isHeatMode}
                  onClick={() => setPlanMode('heat')}
                >
                  Isı haritası
                </button>
              </div>
              {!isHeatMode && pickingResult && (
                <div className="toplama-playback">
                  <button
                    className="btn btn-sm"
                    onClick={handleTogglePlay}
                    aria-label={isSimRunning ? 'Duraklat' : 'Oynat'}
                  >
                    {isSimRunning ? <Pause size={15} /> : <Play size={15} />}
                  </button>
                  <button className="btn btn-sm" onClick={resetSimulation}>
                    <RotateCcw size={14} /> Başa al
                  </button>
                  <div className="segmented">
                    {[1, 2, 4].map(speed => (
                      <button
                        key={speed}
                        className={simSpeed === speed ? 'is-active' : ''}
                        onClick={() => setSimSpeed(speed)}
                      >
                        {speed}x
                      </button>
                    ))}
                  </div>
                  <span className="toplama-step-count">
                    {reachedRackCount} / {rackVisits.size} raf
                  </span>
                </div>
              )}
            </div>
          </header>

          {!isHeatMode && missingItems.length > 0 && (
            <p className="toplama-missing-note" role="status">
              Rafı tanımlı olmayan {numberOrDash(missingItems.length)} ürün rotada yok:{' '}
              {missingItems.map(item => item.name || item.sku || 'Ürün').join(', ')}
            </p>
          )}

          {!layout ? (
            <Skeleton rows={5} height={32} />
          ) : (
            <div className="toplama-svg-scroll">
              <svg
                className="toplama-floor"
                viewBox={`0 0 ${floor.width} ${floor.height}`}
                role="img"
                aria-label="Depo raf planı"
              >
                <defs>
                  <pattern
                    id="toplama-grid"
                    width={floor.scale}
                    height={floor.scale}
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d={`M ${floor.scale} 0 L 0 0 0 ${floor.scale}`}
                      fill="none"
                      stroke="var(--line)"
                      strokeWidth="1"
                    />
                  </pattern>
                </defs>
                <rect
                  className="toplama-wall"
                  x="1"
                  y="1"
                  width={floor.width - 2}
                  height={floor.height - 2}
                  rx="5"
                />
                <rect
                  x="2"
                  y="2"
                  width={floor.width - 4}
                  height={floor.height - 4}
                  fill="url(#toplama-grid)"
                />
                {floor.columns.map((column, index) => (
                  <text
                    key={column}
                    className="toplama-aisle-label"
                    x={floor.toX(column)}
                    y={floor.padding - 8}
                    textAnchor="middle"
                  >
                    Koridor {index + 1}
                  </text>
                ))}
                {floor.racks.map(({ rack, zone, key, x, y, width, height }) => {
                  const visit = !isHeatMode && pickingResult ? rackVisits.get(rack.code) : undefined;
                  const isDimmed = Boolean(!isHeatMode && pickingResult && !visit);
                  const isTarget = Boolean(!isHeatMode && visit && currentTargetRackCode === rack.code);
                  const done = Boolean(visit && visit.lastStep < simStepIndex);

                  const heatEntry = isHeatMode
                    ? (rack.id != null ? heatByRackId.get(Number(rack.id)) : null) ||
                      heatByCode.get(String(rack.code))
                    : null;
                  const heatPicks = heatEntry?.picks ?? null;
                  const heatRatio =
                    heatPicks !== null && maxHeatPicks > 0
                      ? Math.min(1, Math.max(0, heatPicks / maxHeatPicks))
                      : 0;
                  const heatPct = Math.round((8 + 72 * heatRatio) * 10) / 10;
                  const heatToneClass =
                    heatPct >= 78
                      ? 'toplama-rack-heat-high'
                      : heatPct >= 50
                        ? 'toplama-rack-heat-mid'
                        : 'toplama-rack-heat-low';
                  const isMoveFrom = Boolean(
                    isHeatMode &&
                      rack.id != null &&
                      highlightedMove?.fromRackId != null &&
                      Number(rack.id) === Number(highlightedMove.fromRackId)
                  );
                  const isMoveTo = Boolean(
                    isHeatMode &&
                      rack.id != null &&
                      highlightedMove?.toRackId != null &&
                      Number(rack.id) === Number(highlightedMove.toRackId)
                  );

                  const rackClass = [
                    'toplama-rack',
                    isHeatMode ? `toplama-rack-heat ${heatToneClass}` : `toplama-rack-${zoneTone(zone.type)}`,
                    isDimmed ? 'is-dimmed' : '',
                    isTarget ? 'is-target' : '',
                    isMoveFrom ? 'is-move-from' : '',
                    isMoveTo ? 'is-move-to' : ''
                  ]
                    .filter(Boolean)
                    .join(' ');
                  const heatFill = isHeatMode
                    ? `color-mix(in srgb, var(--container-rust) ${heatPct}%, var(--surface))`
                    : undefined;
                  const rackAriaLabel = isHeatMode
                    ? `Raf ${rack.code}, ${zoneLabel(zone.type)}, ${
                        heatPicks !== null
                          ? `${Math.round(heatPicks).toLocaleString('tr-TR')} kez toplandı`
                          : 'veri yok'
                      }`
                    : `Raf ${rack.code}, ${zoneLabel(zone.type)}, ${(rack.products || []).length} ürün`;

                  return (
                    <g
                      key={key}
                      className={rackClass}
                      role="button"
                      tabIndex="0"
                      aria-label={rackAriaLabel}
                      onClick={event => openRack(rack, zone, event.currentTarget)}
                      onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          openRack(rack, zone, event.currentTarget);
                        }
                      }}
                    >
                      {isTarget && (
                        <rect
                          className="toplama-rack-target-ring"
                          x={x - 4}
                          y={y - 4}
                          width={width + 8}
                          height={height + 8}
                          rx="5"
                        />
                      )}
                      {(isMoveFrom || isMoveTo) && (
                        <rect
                          className={`toplama-rack-move-ring ${isMoveFrom ? 'is-from' : 'is-to'}`}
                          x={x - 4}
                          y={y - 4}
                          width={width + 8}
                          height={height + 8}
                          rx="5"
                        />
                      )}
                      <rect
                        className="toplama-rack-body"
                        x={x}
                        y={y}
                        width={width}
                        height={height}
                        rx="3"
                        style={heatFill ? { fill: heatFill } : undefined}
                      />
                      {!isHeatMode && (
                        <path
                          className="toplama-shelf-line"
                          d={`M ${x + 5} ${y + height / 3} H ${x + width - 5} M ${x + 5} ${y + (height * 2) / 3} H ${x + width - 5}`}
                        />
                      )}
                      <text
                        className="toplama-rack-code"
                        x={x + width / 2}
                        y={isHeatMode ? y + height / 2 - 3 : y + height / 2 + 4}
                        textAnchor="middle"
                      >
                        {rack.code}
                      </text>
                      {isHeatMode && (
                        <text
                          className="toplama-rack-picks"
                          x={x + width / 2}
                          y={y + height / 2 + 12}
                          textAnchor="middle"
                        >
                          {heatPicks !== null
                            ? `${Math.round(heatPicks).toLocaleString('tr-TR')} kez`
                            : '—'}
                        </text>
                      )}
                      {visit && (
                        <g
                          className="toplama-rack-badge"
                          transform={`translate(${x + width - 5} ${y + 5})`}
                        >
                          <circle r="10" />
                          <text textAnchor="middle" y="4">
                            {done ? '✓' : visit.order}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
                <g className="toplama-desk" transform={`translate(${floor.desk.x} ${floor.desk.y})`}>
                  <rect x="-39" y="-13" width="78" height="26" rx="4" />
                  <text textAnchor="middle" y="4">
                    Paketleme
                  </text>
                </g>
                {!isHeatMode && routePoints.length > 1 && (
                  <>
                    <path d={routePath} className="toplama-route-rest" />
                    <path
                      d={routePath}
                      className="toplama-route-done"
                      strokeDasharray={`${travelProgress} ${pathLength}`}
                    />
                    <g
                      ref={forkliftRef}
                      className="toplama-forklift"
                      transform={`translate(${routePoints[0].x} ${routePoints[0].y})`}
                      aria-label="Toplayıcı konumu"
                    >
                      <circle r="12" />
                      <path d="M-5 -5h7v7h-7z M2 -3h4v5H2 M6 -5v12 M-7 7h14" />
                    </g>
                  </>
                )}
              </svg>
            </div>
          )}

          {isHeatMode ? (
            <div className="toplama-legend toplama-heat-legend">
              <span className="toplama-heat-scale" aria-label="Toplama yoğunluğu ölçeği, azdan çoğa">
                <span>az</span>
                <span className="toplama-heat-swatches" aria-hidden="true">
                  {[8, 26, 44, 62, 80].map(pct => (
                    <i
                      key={pct}
                      style={{
                        background: `color-mix(in srgb, var(--container-rust) ${pct}%, var(--surface))`
                      }}
                    />
                  ))}
                </span>
                <span>çok</span>
              </span>
              <span className="toplama-heat-summary">
                son {heatDays} günde {heatOrderCountLabel} sipariş
              </span>
            </div>
          ) : (
            <div className="toplama-legend">
              {activeZones.map(zone => (
                <span
                  key={zone.type || 'OTHER'}
                  className={`toplama-legend-item toplama-rack-${zoneTone(zone.type)}`}
                >
                  <i />
                  {zoneLabel(zone.type)}
                </span>
              ))}
            </div>
          )}
        </section>

        {isHeatMode ? (
          <RackHeatPanel
            days={heatDays}
            onDaysChange={setHeatDays}
            heatData={heatData}
            loading={heatLoading}
            error={heatError}
            onRetry={() => selectedWarehouseId && loadHeat(selectedWarehouseId, heatDays)}
            onMove={handleMoveRack}
            movingKey={movingKey}
            onHighlightMove={setHighlightedMove}
            isAdmin={isAdmin}
          />
        ) : (
        <section className="panel toplama-list-panel">
          <header className="panel-header">
            <div>
              <h2>
                <Navigation size={17} /> Toplama listesi
              </h2>
              {pickingResult && (
                <p className="panel-sub">
                  {donePickSteps} / {totalPickSteps} tamamlandı
                </p>
              )}
            </div>
          </header>
          {!pickingResult ? (
            <EmptyState icon={Navigation} title="Henüz rota yok">
              Bir sipariş seçip Rotayı çiz&apos;e basın.
            </EmptyState>
          ) : (
            <div className="toplama-step-list" ref={listRef}>
              {steps.map((step, index) => {
                const isTerminal = !step.item;
                const visitOrder =
                  !isTerminal && step.rackCode ? rackVisits.get(step.rackCode)?.order : null;
                const stepOrderNumbers = step.item?.sku ? ordersBySku[step.item.sku] : null;
                const multiOrderCount =
                  activeRoute?.mode === 'wave' &&
                  Array.isArray(stepOrderNumbers) &&
                  stepOrderNumbers.length > 1
                    ? stepOrderNumbers.length
                    : 0;
                return (
                  <div
                    className={`toplama-step ${index === simStepIndex ? 'is-current' : ''} ${
                      index < simStepIndex ? 'is-done' : ''
                    }`}
                    key={index}
                    data-step={index}
                  >
                    {isTerminal ? (
                      <span className="toplama-step-dot is-terminal" aria-hidden="true" />
                    ) : (
                      <span className="toplama-step-dot">
                        {index < simStepIndex ? <Check size={13} /> : visitOrder}
                      </span>
                    )}
                    <div>
                      <strong>
                        {step.item?.name || (index === 0 ? 'Başlangıç' : 'Paketlemeye dönüş')}
                      </strong>
                      <span>
                        {step.item && step.rackCode ? `Raf ${step.rackCode}` : 'Paketleme masası'}
                        {step.item?.qty != null ? ` · ${numberOrDash(step.item.qty)} adet` : ''}
                        {multiOrderCount > 1 ? ` · ${numberOrDash(multiOrderCount)} sipariş için` : ''}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
        )}
      </div>

      <dialog
        className="toplama-dialog"
        ref={dialogRef}
        onCancel={event => {
          event.preventDefault();
          setSelectedRackForModal(null);
        }}
        onClick={event => {
          if (event.target === dialogRef.current) setSelectedRackForModal(null);
        }}
      >
        {selectedRackForModal && (
          <>
            <header className="panel-header">
              <div>
                <h2>
                  <Box size={18} /> Raf {selectedRackForModal.rack.code}
                </h2>
                <p className="panel-sub">{zoneLabel(selectedRackForModal.zone.type)}</p>
              </div>
              <button
                className="btn btn-sm"
                aria-label="Kapat"
                onClick={() => setSelectedRackForModal(null)}
              >
                ×
              </button>
            </header>
            <div className="toplama-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ürün</th>
                    <th>SKU</th>
                    <th>Stok</th>
                    <th>ABC</th>
                  </tr>
                </thead>
                <tbody>
                  {(selectedRackForModal.rack.products || []).map((product, index) => (
                    <tr key={`${product.id ?? product.sku ?? product.name ?? 'product'}-${index}`}>
                      <td>{product.name || '—'}</td>
                      <td>{product.sku || '—'}</td>
                      <td>{numberOrDash(product.quantity)}</td>
                      <td>{product.abcClass || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </dialog>
    </main>
  );
}
