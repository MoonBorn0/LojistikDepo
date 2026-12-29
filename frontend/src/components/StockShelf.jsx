import { useMemo } from 'react';
import { QrCode, Trash2, Truck } from 'lucide-react';
import './shelf.css';

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function urgencyRank(p) {
  const qty = toFiniteNumber(p?.quantity);
  const minQty = toFiniteNumber(p?.minQuantity);
  if (qty === null || minQty === null || minQty <= 0) return null;
  return qty / minQty;
}

function compareBins(a, b) {
  const ra = urgencyRank(a.p);
  const rb = urgencyRank(b.p);
  if (ra !== null && rb !== null) {
    if (ra !== rb) return ra - rb;
  } else if (ra !== null) {
    return -1;
  } else if (rb !== null) {
    return 1;
  }
  const nameCmp = String(a.p?.name ?? '').localeCompare(String(b.p?.name ?? ''), 'tr', { sensitivity: 'base' });
  if (nameCmp !== 0) return nameCmp;
  return String(a.p?.sku ?? '').localeCompare(String(b.p?.sku ?? ''), 'tr', { sensitivity: 'base' });
}

function isCriticalProduct(p) {
  const qty = toFiniteNumber(p?.quantity);
  const minQty = toFiniteNumber(p?.minQuantity);
  if (qty === null || minQty === null) return false;
  return minQty > 0 ? qty <= minQty : qty <= 0;
}

function computeBinMetrics(p) {
  const qty = toFiniteNumber(p?.quantity);
  const minQty = toFiniteNumber(p?.minQuantity);
  const hasLimit = minQty !== null && minQty > 0;

  let fillPct = 0;
  let limitPct = 0;
  let tone = 'normal';

  if (hasLimit) {
    const safeQty = qty !== null ? Math.max(0, qty) : 0;
    const full = Math.max(safeQty, minQty * 3);
    limitPct = Math.max(0, Math.min(100, (minQty / full) * 100));
    if (qty !== null) {
      const rawPct = Math.max(0, Math.min(100, (safeQty / full) * 100));
      fillPct = safeQty > 0 ? Math.max(2.5, rawPct) : 0;
      if (qty <= minQty / 2) {
        tone = 'crit';
      } else if (qty <= minQty) {
        tone = 'warn';
      } else if (p?.requiresCold) {
        tone = 'cold';
      }
    }
  } else {
    if (qty !== null && qty > 0) {
      fillPct = 100;
      tone = p?.requiresCold ? 'cold' : 'normal';
    } else if (qty !== null && minQty === 0 && qty <= 0) {
      fillPct = 0;
      tone = 'crit';
    }
  }

  return {
    qtyText: qty !== null ? Math.round(qty).toLocaleString('tr-TR') : '—',
    minText: minQty !== null ? `sınır ${Math.round(minQty).toLocaleString('tr-TR')}` : 'sınır —',
    fillPct,
    limitPct,
    showLimitLine: hasLimit,
    tone
  };
}

export default function StockShelf({ rows = [], role, onLabel, onDelete, onPick }) {
  const isAdmin = role === 'ADMIN';

  const groups = useMemo(() => {
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const byWh = new Map();
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (!row || !row.p || !row.wh) continue;
      const key = row.wh.id !== undefined && row.wh.id !== null ? String(row.wh.id) : String(row.wh.name || 'depo');
      let entry = byWh.get(key);
      if (!entry) {
        entry = {
          key,
          name: row.wh.name || 'Depo',
          items: [],
          criticalCount: 0
        };
        byWh.set(key, entry);
      }
      entry.items.push(row);
      if (isCriticalProduct(row.p)) {
        entry.criticalCount += 1;
      }
    }
    const list = Array.from(byWh.values());
    for (let i = 0; i < list.length; i += 1) {
      list[i].items.sort(compareBins);
    }
    return list;
  }, [rows]);

  if (groups.length === 0) {
    return <div className="shelf-empty">Filtreye uyan ürün yok.</div>;
  }

  return (
    <div className="shelf-root">
      {groups.map((group, groupIdx) => {
        const headingId = `shelf-wh-${groupIdx}`;
        return (
          <section key={group.key} className="shelf-group" aria-labelledby={headingId}>
            <div className="shelf-group-head">
              <div className="shelf-group-left">
                <h3 id={headingId} className="shelf-group-title">{group.name}</h3>
                <span className="shelf-group-count">{group.items.length.toLocaleString('tr-TR')} ürün</span>
              </div>
              {group.criticalCount > 0 && (
                <span className="badge badge-crit">{group.criticalCount.toLocaleString('tr-TR')} kritik</span>
              )}
            </div>

            <div className="shelf-grid">
              {group.items.map(({ wh, p }, idx) => {
                const { qtyText, minText, fillPct, limitPct, showLimitLine, tone } = computeBinMetrics(p);
                const nameText = p.name || '—';
                const skuText = p.sku || '—';
                const stateSrText = tone === 'crit' ? 'Kritik stok' : tone === 'warn' ? 'Sınırda stok' : '';
                const binKey = p.id !== undefined && p.id !== null ? p.id : `${group.key}-${p.sku || idx}`;

                return (
                  <article
                    key={binKey}
                    className={`shelf-bin${isAdmin ? ' is-draggable' : ''}`}
                    draggable={isAdmin}
                    onDragStart={isAdmin ? (e) => {
                      e.dataTransfer.setData('productId', String(p.id));
                      e.dataTransfer.setData('fromWarehouseId', String(wh.id));
                      e.dataTransfer.effectAllowed = 'copyMove';
                    } : undefined}
                  >
                    <div className="shelf-stage">
                      <div className={`shelf-box${tone === 'warn' || tone === 'crit' ? ` is-${tone}` : ''}`}>
                        <div
                          className={`shelf-fill${tone !== 'normal' ? ` is-${tone}` : ''}`}
                          style={{ height: `${fillPct}%` }}
                          aria-hidden="true"
                        />
                        {showLimitLine && (
                          <div
                            className="shelf-limit"
                            style={{ bottom: `${limitPct}%` }}
                            aria-hidden="true"
                          >
                            <span className="shelf-limit-line" />
                            <span className="shelf-limit-label">sınır</span>
                          </div>
                        )}
                        {p.requiresCold && (
                          <span className="shelf-cold-tag">Soğuk</span>
                        )}
                      </div>
                    </div>

                    <div className="shelf-meta">
                      <div className="shelf-name" title={nameText}>{nameText}</div>
                      <div className="shelf-nums">
                        <span className={`shelf-qty${tone === 'crit' ? ' is-crit' : tone === 'warn' ? ' is-warn' : ''}`}>
                          {qtyText}
                        </span>
                        <span className="shelf-min">{minText}</span>
                      </div>
                      {stateSrText && <span className="sr-only">{stateSrText}</span>}
                      <div className="shelf-sku" title={skuText}>{skuText}</div>
                      <div className="shelf-actions">
                        <button
                          type="button"
                          className="shelf-act"
                          onClick={() => onLabel?.(p, wh)}
                          title="Koli etiketi (QR)"
                        >
                          <QrCode size={12} aria-hidden="true" />
                          <span>Etiket</span>
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            className="shelf-act is-danger"
                            onClick={() => onDelete?.(p)}
                            title="Ürünü sil"
                            aria-label={`${p.name || 'Ürün'} ürününü sil`}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            className="shelf-act"
                            onClick={() => onPick?.({ wh, p })}
                            title="Transfer formuna ekle"
                          >
                            <Truck size={12} aria-hidden="true" />
                            <span>Transfere ekle</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
