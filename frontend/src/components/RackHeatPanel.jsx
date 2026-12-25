import React, { useEffect } from 'react';
import { BarChart3, CheckCircle2, RefreshCw } from 'lucide-react';
import { EmptyState, Skeleton } from './ui';

const DAY_OPTIONS = [
  { value: 1, label: '1 gün' },
  { value: 7, label: '7 gün' },
  { value: 30, label: '30 gün' }
];

function formatInt(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return '—';
  if (typeof value === 'string' && !value.trim()) return '—';
  const num = Number(value);
  return Number.isFinite(num) ? Math.round(num).toLocaleString('tr-TR') : '—';
}

export default function RackHeatPanel({
  days,
  onDaysChange,
  heatData,
  loading,
  error,
  onRetry,
  onMove,
  movingKey,
  onHighlightMove,
  isAdmin
}) {
  const suggestions = Array.isArray(heatData?.suggestions) ? heatData.suggestions : [];
  const orderCount = heatData?.orderCount;
  const hasOrders =
    orderCount !== null &&
    orderCount !== undefined &&
    orderCount !== '' &&
    typeof orderCount !== 'boolean' &&
    Number.isFinite(Number(orderCount)) &&
    Number(orderCount) > 0;
  const periodLabel = days === 7 ? 'haftada' : 'bu sürede';

  useEffect(() => {
    return () => {
      onHighlightMove?.(null);
    };
  }, [onHighlightMove]);

  return (
    <section className="panel toplama-list-panel toplama-heat-panel">
      <header className="panel-header toplama-heat-header">
        <div>
          <h2>Yer değiştirme önerileri</h2>
        </div>
        <div className="segmented" role="group" aria-label="Süre aralığı">
          {DAY_OPTIONS.map(option => (
            <button
              key={option.value}
              type="button"
              className={days === option.value ? 'is-active' : ''}
              aria-pressed={days === option.value}
              onClick={() => onDaysChange(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </header>

      {loading && !heatData ? (
        <Skeleton rows={4} height={48} />
      ) : error ? (
        <div className="toplama-heat-error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn-sm" onClick={onRetry}>
            <RefreshCw size={14} /> Tekrar dene
          </button>
        </div>
      ) : !hasOrders ? (
        <EmptyState icon={BarChart3} title="Henüz veri yok">
          Sipariş geldikçe rafların kullanımı burada görünür.
        </EmptyState>
      ) : suggestions.length === 0 ? (
        <EmptyState icon={CheckCircle2} title="Raflar iyi yerleşmiş">
          Çok toplanan ürünler zaten girişe yakın.
        </EmptyState>
      ) : (
        <ul className="toplama-heat-list">
          {suggestions.map(suggestion => {
            const key = `${suggestion.productId}-${suggestion.toRackId}`;
            const isMoving = movingKey === key;
            const swapNames = Array.isArray(suggestion.swapWith)
              ? suggestion.swapWith.map(item => item?.name).filter(Boolean)
              : [];
            const highlight = () =>
              onHighlightMove?.({
                fromRackId: suggestion.fromRackId,
                toRackId: suggestion.toRackId
              });
            const clearHighlight = () => onHighlightMove?.(null);

            return (
              <li
                key={key}
                className="toplama-heat-item"
                tabIndex={0}
                onMouseEnter={highlight}
                onMouseLeave={clearHighlight}
                onFocus={highlight}
                onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    clearHighlight();
                  }
                }}
              >
                <div className="toplama-heat-item-top">
                  <strong className="toplama-heat-name">{suggestion.name || '—'}</strong>
                  {isAdmin && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={Boolean(movingKey)}
                      onClick={() => onMove?.(suggestion)}
                    >
                      {isMoving ? 'Taşınıyor…' : 'Taşı'}
                    </button>
                  )}
                </div>
                <div className="toplama-heat-route mono">
                  {suggestion.fromCode || '—'} → {suggestion.toCode || '—'}
                </div>
                <p className="toplama-heat-meta">
                  {formatInt(suggestion.picks)} kez toplandı, {periodLabel} yaklaşık{' '}
                  {formatInt(suggestion.savedMeters)} m az yürünür
                </p>
                {swapNames.length > 0 && (
                  <p className="toplama-heat-swap">
                    Yerine: {swapNames.join(', ')} eski rafa geçer
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
