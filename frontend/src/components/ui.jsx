// Ortak arayüz parçaları: sayfa başlığı, plaka, taşıma türü ve harita işaretleri
import L from 'leaflet';

export function PageHeader({ title, description, actions }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, action, children, className = '' }) {
  return (
    <div className={`empty-state${className ? ` ${className}` : ''}`}>
      {Icon && (
        <div className="empty-sign" aria-hidden="true">
          <Icon size={24} strokeWidth={2} />
        </div>
      )}
      {title && <div className="empty-state-title">{title}</div>}
      {children && <p className="empty-state-text">{children}</p>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  );
}

export function Skeleton({ rows = 3, height = 18, className = '' }) {
  const count = Math.max(1, Number.isFinite(Number(rows)) ? Math.round(Number(rows)) : 3);
  const blockHeight = Number.isFinite(Number(height)) ? Number(height) : 18;
  return (
    <div className={`skeleton-group${className ? ` ${className}` : ''}`} role="status">
      <span className="sr-only">Yükleniyor</span>
      {Array.from({ length: count }, (_, i) => {
        const isLast = count > 1 && i === count - 1;
        return (
          <span
            key={i}
            className={`skeleton-block${isLast ? ' is-short' : ''}`}
            style={{ height: `${blockHeight}px` }}
            aria-hidden="true"
          />
        );
      })}
    </div>
  );
}

export function Plate({ value }) {
  return <span className="plate"><span>{value}</span></span>;
}

export const MODE_LABEL = { TRUCK: 'Kamyon', VAN: 'Transit', PLANE: 'Uçak', DRONE: 'Drone' };

export function Mode({ type }) {
  const key = type === 'PLANE' ? 'plane' : type === 'DRONE' ? 'drone' : type === 'VAN' ? 'van' : 'truck';
  return <span className={`mode mode-${key}`}>{MODE_LABEL[type] || 'Kamyon'}</span>;
}

export const ROLE_LABEL = { ADMIN: 'Yönetici', STAFF: 'Depo personeli', DRIVER: 'Sürücü' };

// Leaflet çizgileri SVG özniteliği kullandığı için CSS değişkeninin o anki değeri okunur
export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

const GLYPHS = {
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  van: '<path d="M13 6v5a1 1 0 0 0 1 1h6.102a1 1 0 0 1 .712.298l.898.91a1 1 0 0 1 .288.702V17a1 1 0 0 1-1 1h-3"/><path d="M5 18H3a1 1 0 0 1-1-1V8a2 2 0 0 1 2-2h12c1.1 0 2.1.8 2.4 1.8l1.176 4.2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  drone: '<circle cx="12" cy="12" r="2"/><circle cx="5" cy="5" r="2.5"/><circle cx="19" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M7 7l3 3M17 7l-3 3M7 17l3-3M17 17l-3-3"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  warehouse: '<path d="M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35Z"/><path d="M6 18h12"/><path d="M6 14h12"/><rect width="12" height="12" x="6" y="10"/>',
  parcel: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><polyline points="3.29 7 12 12 20.71 7"/><path d="m7.5 4.27 9 5.15"/>'
};

const svg = (glyph, size) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[glyph]}</svg>`;

const markerCache = {};

// Depoda bekleyen drone: depo simgesinin sağ üst köşesinde küçük rozet (depo adını kapatmasın diye)
let idleDroneCache;
export function idleDroneIcon() {
  if (!idleDroneCache) idleDroneCache = L.divIcon({
    html: `<div class="map-marker" style="width:18px;height:18px;background:var(--mode-drone)">${svg('drone', 11)}</div>`,
    className: 'custom-icon',
    iconSize: [18, 18],
    iconAnchor: [-6, 24],
    popupAnchor: [15, -24]
  });
  return idleDroneCache;
}

// Araç işareti: taşıma türü rengiyle dolu daire, arızalı araç amber
export function vehicleIcon(vehicle) {
  const broken = vehicle.status === 'Bakımda';
  const glyph = broken
    ? 'wrench'
    : vehicle.type === 'PLANE'
      ? 'plane'
      : vehicle.type === 'DRONE'
        ? 'drone'
        : vehicle.type === 'VAN'
          ? 'van'
          : 'truck';
  if (!markerCache[glyph]) {
    const color = broken ? 'var(--warn)' : `var(--mode-${glyph})`;
    const size = glyph === 'drone' ? 24 : glyph === 'van' ? 26 : 28;
    markerCache[glyph] = L.divIcon({
      html: `<div class="map-marker" style="width:${size}px;height:${size}px;background:${color}">${svg(glyph, size - 12)}</div>`,
      className: 'custom-icon',
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      popupAnchor: [0, -size / 2]
    });
  }
  return markerCache[glyph];
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Depo işareti: kare simge + kısa ad etiketi.
// Aynı simge önbellekten döner; her veri güncellemesinde yeni nesne üretmek Leaflet'in
// işaretleri söküp yeniden takmasına, yani haritanın "göz kırpmasına" yol açıyordu.
const warehouseIconCache = {};
export function warehouseIcon(name, { showLabel = true, tone = 'var(--text-2)' } = {}) {
  const key = `${name}|${showLabel}|${tone}`;
  if (!warehouseIconCache[key]) warehouseIconCache[key] = buildWarehouseIcon(name, showLabel, tone);
  return warehouseIconCache[key];
}

function buildWarehouseIcon(name, showLabel, tone) {
  const short = (name || 'Depo').split(' ')[0];
  return L.divIcon({
    html: `<div style="display:flex;flex-direction:column;align-items:center;gap:3px">
      <div style="width:26px;height:26px;border-radius:5px;display:grid;place-items:center;background:var(--surface);color:${tone};border:1.5px solid ${tone};box-shadow:0 1px 4px rgba(0,0,0,.35)">${svg('warehouse', 15)}</div>
      ${showLabel ? `<div style="font:600 11px/1 'Overpass',sans-serif;color:var(--text-1);background:var(--surface);border:1px solid var(--line);border-radius:3px;padding:2px 5px;white-space:nowrap">${escapeHtml(short)}</div>` : ''}
    </div>`,
    className: 'custom-warehouse-marker',
    iconSize: [60, 46],
    iconAnchor: [30, 13],
    popupAnchor: [0, -14]
  });
}

// Dağıtım merkezi işareti: tabela yeşili baklava + paket simgesi + isteğe bağlı bekleyen transit sayacı
const hubIconCache = {};
export function hubIcon(name, { showLabel = true, idleCount = 0 } = {}) {
  const count = Number.isFinite(Number(idleCount)) && Number(idleCount) > 0 ? Math.round(Number(idleCount)) : 0;
  const key = `${name}|${showLabel}|${count}`;
  if (!hubIconCache[key]) hubIconCache[key] = buildHubIcon(name, showLabel, count);
  return hubIconCache[key];
}

function buildHubIcon(name, showLabel, count) {
  const short = (name || 'Merkez').split(' ')[0];
  const badge = count > 0
    ? `<span style="position:absolute;top:-6px;right:-8px;min-width:16px;height:16px;padding:0 4px;border-radius:999px;display:grid;place-items:center;background:var(--surface);color:var(--mode-van);border:1.5px solid var(--mode-van);font:700 10px/1 'Overpass Mono',monospace;box-shadow:0 1px 3px rgba(0,0,0,.35)">${count}</span>`
    : '';
  return L.divIcon({
    html: `<div style="display:flex;flex-direction:column;align-items:center;gap:4px">
      <div style="position:relative;width:26px;height:26px;display:grid;place-items:center">
        <div style="width:22px;height:22px;border-radius:4px;transform:rotate(45deg);display:grid;place-items:center;background:var(--sign);color:var(--sign-ink);border:1.5px solid var(--sign-ink);box-shadow:0 1px 4px rgba(0,0,0,.4)">
          <span style="transform:rotate(-45deg);display:grid;place-items:center">${svg('parcel', 12)}</span>
        </div>
        ${badge}
      </div>
      ${showLabel ? `<div style="font:600 11px/1 'Overpass',sans-serif;color:var(--text-1);background:var(--surface);border:1px solid var(--sign);border-radius:3px;padding:2px 5px;white-space:nowrap">${escapeHtml(short)}</div>` : ''}
    </div>`,
    className: 'custom-warehouse-marker',
    iconSize: [60, 48],
    iconAnchor: [30, 14],
    popupAnchor: [0, -16]
  });
}

// Rota çizgisi renkleri taşıma türüne göre (Leaflet SVG özniteliği kullandığı için değer okunur)
export function routeStyle(route) {
  if (route.isDrone) return { color: cssVar('--mode-drone'), weight: 2, dashArray: '2, 6' };
  if (route.isFlight) return { color: cssVar('--mode-plane'), weight: 2.5, dashArray: '10, 8' };
  if (route.isVan) return { color: cssVar('--mode-van'), weight: 3, dashArray: undefined };
  return { color: cssVar('--mode-truck'), weight: 4, dashArray: undefined };
}

// Aynı başlangıç/bitişe sahip rotaları bir kez çizer
export function uniqueRoutes(routes) {
  const seen = new Set();
  return Object.entries(routes).filter(([, route]) => {
    if (!route.positions || route.positions.length === 0) return false;
    const start = route.positions[0];
    const end = route.positions[route.positions.length - 1];
    const prefix = route.isFlight ? 'F' : route.isDrone ? 'R' : route.isVan ? 'V' : 'D';
    const key = `${prefix}_${start[0]},${start[1]}_${end[0]},${end[1]}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Tüm depoları (İzmir'den Bakü'ye) kapsayan ilk harita görünümü
export const NETWORK_BOUNDS = [[36.5, 26.8], [41.3, 50.2]];
export const MAP_TILES = 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';

// Sunucudan gelen günlük metinlerindeki emojileri ayıklar (arayüzde ikon dili tutarlı kalsın)
export const stripEmoji = (s) => String(s ?? '').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').replace(/\s{2,}/g, ' ').trim();
