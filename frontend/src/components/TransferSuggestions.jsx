import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { API_URL } from '../config';
import { socket } from '../socket';

const format = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
const days = value => value == null ? 'Talep yok' : `${format.format(value)} gün`;

async function requestTransfer(options, suffix = '') {
  const response = await fetch(`${API_URL}/api/forecast/transfers${suffix}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${localStorage.getItem('token')}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.detail || data.message || data.title || 'İşlem başarısız.');
  return data;
}

export default function TransferSuggestions() {
  const admin = localStorage.getItem('role') === 'ADMIN';
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState('');
  const [applying, setApplying] = useState(false);
  const current = useRef(null);

  const refresh = useCallback(async () => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    try {
      const data = await requestTransfer({ signal: controller.signal });
      if (!controller.signal.aborted) {
        setPlan(data);
        setError('');
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    }
  }, []);

  useEffect(() => {
    let timer;
    function scheduleRefresh() {
      clearTimeout(timer);
      timer = setTimeout(refresh, 2000);
    }
    refresh();
    socket.on('data_changed', scheduleRefresh);
    return () => {
      socket.off('data_changed', scheduleRefresh);
      clearTimeout(timer);
      current.current?.abort();
    };
  }, [refresh]);

  async function apply({ fromWarehouseId, toWarehouseId, productId, quantity }) {
    setApplying(true);
    try {
      const result = await requestTransfer({
        method: 'POST', body: JSON.stringify({ fromWarehouseId, toWarehouseId, productId, quantity })
      }, '/apply');
      toast.success(result.message || 'Transfer başlatıldı.');
      await refresh();
    } catch (failure) {
      toast.error(failure.message);
    } finally {
      setApplying(false);
    }
  }

  return (
    <section className="panel" style={{ marginBottom: '16px' }}>
      <div className="panel-header">
        <div>
          <h2>Transfer önerileri</h2>
          <p className="panel-sub">Önümüzdeki 7 günün talep tahminine göre</p>
        </div>
      </div>
      {error && <p role="alert">{error} <button className="btn btn-sm" onClick={refresh}>Tekrar dene</button></p>}
      {!plan && !error && <div className="empty-state" role="status">Tahminler yükleniyor…</div>}
      {plan && !plan.suggestions.length && <div className="empty-state">Önümüzdeki 7 gün için transfer gerekmiyor.</div>}
      {plan?.suggestions.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead><tr>
              <th>Ürün</th><th>Kaynak → Hedef</th><th className="num">Miktar</th>
              <th>Hedefte kaç günlük stok</th><th className="num">Mesafe</th>{admin && <th>İşlem</th>}
            </tr></thead>
            <tbody>{plan.suggestions.map(row => (
              <tr key={`${row.productId}:${row.targetProductId}`}>
                <td>{row.productName}<div className="panel-sub">{row.sku}</div></td>
                <td>{row.fromWarehouseName} → {row.toWarehouseName}</td>
                <td className="num">{format.format(row.quantity)}</td>
                <td><span title={row.reason} className={`badge ${row.targetDaysOfCover != null && row.targetDaysOfCover < 7 ? 'badge-crit' : 'badge-warn'}`}>
                  {days(row.targetDaysOfCover)}
                </span></td>
                <td className="num">{format.format(row.distanceKm)} km</td>
                {admin && <td><button type="button" className="btn btn-sm btn-primary" disabled={applying || !!error}
                  onClick={() => apply(row)}>Transferi başlat</button></td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {plan && (
        <details style={{ marginTop: 16 }}>
          <summary style={{ cursor: 'pointer' }}>Stok yeterliliği</summary>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead><tr>
                <th>Depo</th><th>Ürün</th><th className="num">Stok</th><th className="num">Asgari stok</th>
                <th className="num">7 günlük talep</th><th className="num">Yeterlilik</th>
              </tr></thead>
              <tbody>{plan.coverage.map((row, index) => (
                <tr key={`${row.warehouseName}:${row.sku}:${index}`}>
                  <td>{row.warehouseName}</td><td>{row.productName} · {row.sku}</td>
                  <td className="num">{format.format(row.quantity)}</td><td className="num">{format.format(row.minQuantity)}</td>
                  <td className="num">{format.format(row.forecast7d)}</td><td className="num">{days(row.daysOfCover)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
