import { ChartNoAxesCombined } from 'lucide-react';
import { EmptyState } from './ui';
import './profit.css';

const TRANSPORT_PARTS = [
  { key: 'fuel', label: 'Yakıt', color: 'var(--warn)' },
  { key: 'driver', label: 'Sürücü', color: 'var(--violet)' },
  { key: 'wear', label: 'Yıpranma', color: 'var(--text-3)' },
  { key: 'drone', label: 'Drone', color: 'var(--container-rust)' }
];

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export default function ProfitWaterfall({ totals, money, percent }) {
  const revenue = toFiniteNumber(totals?.revenue);
  if (revenue === null || revenue <= 0) {
    return <EmptyState icon={ChartNoAxesCombined} title="Gösterilecek satış yok" />;
  }

  const goods = toFiniteNumber(totals?.goods);
  const profit = toFiniteNumber(totals?.profit);
  const parts = TRANSPORT_PARTS.map(part => ({
    ...part,
    value: toFiniteNumber(totals?.[part.key])
  }));
  const knownTransport = parts.filter(part => part.value !== null);
  const transportTotal = knownTransport.reduce((sum, part) => sum + part.value, 0);
  const largestTransport = Math.max(0, ...knownTransport.map(part => part.value));
  const isLoss = profit !== null && profit < 0;
  const totalCost = (goods ?? 0) + transportTotal;
  const segments = [
    { key: 'goods', label: 'Mal bedeli', value: goods, color: 'var(--container-blue)' },
    { key: 'transport', label: 'Taşıma', value: transportTotal, color: 'var(--warn)' },
    { key: 'profit', label: 'Kalan kâr', value: profit, color: 'var(--ok)' }
  ];
  const barTotal = isLoss ? totalCost : revenue;
  const barSegments = isLoss
    ? segments.slice(0, 2).map(segment => ({ ...segment, value: segment.key === 'transport' ? transportTotal : goods }))
    : segments;
  const summaryAmount = profit === null
    ? null
    : Math.round(Math.abs((profit / revenue) * 100) * 10) / 10;
  const summaryText = summaryAmount === null
    ? 'Kalan kâr hesaplanamadı.'
    : `Her 100 liralık satıştan ₺${summaryAmount.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} ${isLoss ? 'zarar ediliyor' : 'kalıyor'}.`;

  const sortedParts = [...parts].sort((a, b) => {
    if (a.value === null) return b.value === null ? 0 : 1;
    if (b.value === null) return -1;
    return b.value - a.value;
  });
  const hasTransportCost = knownTransport.some(part => part.value > 0);

  return (
    <div className="profit-wf">
      <section className="profit-wf-section" aria-labelledby="profit-wf-sales-title">
        <h3 className="profit-wf-title" id="profit-wf-sales-title">100 liralık satış nereye gidiyor?</h3>
        <div className="profit-wf-sale-bar" aria-hidden="true">
          {barSegments.map(segment => {
            if (segment.value === null || barTotal <= 0 || segment.value <= 0) return null;
            const width = (segment.value / barTotal) * 100;
            return (
              <span
                className="profit-wf-sale-segment"
                key={segment.key}
                style={{ width: `${width}%`, minWidth: '4px', background: segment.color }}
              />
            );
          })}
        </div>
        <ul className="profit-wf-legend">
          {segments.map(segment => {
            const share = segment.value === null ? null : (segment.value / revenue) * 100;
            return (
              <li className="profit-wf-legend-item" key={segment.key}>
                <span className="profit-wf-swatch" style={{ background: segment.color }} aria-hidden="true" />
                <span className="profit-wf-legend-name">{segment.label}</span>
                <span className="profit-wf-val">{money(segment.value)}</span>
                <span className="profit-wf-legend-share">{percent(share)}</span>
              </li>
            );
          })}
        </ul>
        {isLoss && (
          <p className="profit-wf-loss">Giderler satıştan {money(Math.abs(profit))} fazla.</p>
        )}
      </section>

      <section className="profit-wf-section" aria-labelledby="profit-wf-transport-title">
        <div className="profit-wf-section-head">
          <h3 className="profit-wf-title" id="profit-wf-transport-title">Taşıma giderinin dağılımı</h3>
          <span className="profit-wf-total">{money(transportTotal)}</span>
        </div>
        {hasTransportCost ? (
          <ul className="profit-wf-transport-list">
            {sortedParts.map(part => {
              const share = part.value === null || transportTotal === 0
                ? null
                : (part.value / transportTotal) * 100;
              const width = part.value === null || largestTransport === 0
                ? 0
                : (part.value / largestTransport) * 100;
              return (
                <li className="profit-wf-transport-row" key={part.key}>
                  <span className="profit-wf-transport-name">{part.label}</span>
                  <span className="profit-wf-transport-bar" aria-hidden="true">
                    {part.value > 0 && (
                      <span style={{ width: `${width}%`, background: part.color }} />
                    )}
                  </span>
                  <span className="profit-wf-val">{part.value === null ? '—' : part.value === 0 ? '₺0' : money(part.value)}</span>
                  <span className="profit-wf-transport-share">{percent(share)}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="profit-wf-empty">Henüz taşıma gideri yok.</p>
        )}
      </section>

      <p className={`profit-wf-summary${isLoss ? ' is-crit' : ''}`}>{summaryText}</p>
    </div>
  );
}
