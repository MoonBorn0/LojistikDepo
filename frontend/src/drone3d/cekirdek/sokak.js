// Gercek bolgenin sokak ayrintilari: agac, balkon, cati ustu, elektrik diregi ve tel. Haritada yoklar; tohumlu rastgelelikle uretilir.
// Ekranda gorunen ve 4 m'den yuksek her sey carpisma verisine de girer.
export const KAT = 3.2, ZEMIN_KAT = 3.7;                    // cephe.js'deki siva binanin kat yukseklikleri
export const hucreSay = (L) => Math.max(1, Math.floor(L / 3.4)); // ayni cephenin pencere sutunlari

const icinde = (x, y, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const yakinNokta = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return [a[0] + t * dx, a[1] + t * dy]; };
// Yol cizgisi boyunca her `ara` metrede bir nokta: [x, y, yon]
export function* boyunca(p, ara, bas = ara / 2) { let s = bas; for (let i = 0; i < p.length - 1; i++) { const dx = p[i + 1][0] - p[i][0], dy = p[i + 1][1] - p[i][1], L = Math.hypot(dx, dy); for (; s < L; s += ara) yield [p[i][0] + (dx * s) / L, p[i][1] + (dy * s) / L, Math.atan2(dy, dx)]; s -= L; } }

const PARK = { İstanbul: ['cinar', 'cinar', 'ihlamur', 'cam', 'selvi', 'akasya'], Ankara: ['cam', 'akasya', 'kavak', 'ihlamur', 'cinar'], İzmir: ['palmiye', 'cam', 'cinar', 'selvi', 'akasya'], Antalya: ['palmiye', 'palmiye', 'cam', 'selvi', 'akasya'], Eskişehir: ['kavak', 'ihlamur', 'cinar', 'cam', 'akasya'] };
const YOL = { İstanbul: ['cinar', 'ihlamur', 'akasya'], Ankara: ['akasya', 'akasya', 'ihlamur', 'cinar'], İzmir: ['palmiye', 'akasya', 'cinar'], Antalya: ['palmiye', 'akasya', 'ihlamur'], Eskişehir: ['ihlamur', 'akasya', 'kavak'] };

export function sokakUret(veri, cati, suda, r) {
  const HB = 20, bina = new Map(), kutular = [], kureler = [], agaclar = [], balkonlar = [], direkler = [], teller = [], catiUstu = [];
  veri.binalar.forEach((b, i) => { const xs = b.p.map((q) => q[0]), ys = b.p.map((q) => q[1]); for (let x = Math.floor((Math.min(...xs) - 6) / HB); x <= (Math.max(...xs) + 6) / HB; x++) for (let y = Math.floor((Math.min(...ys) - 6) / HB); y <= (Math.max(...ys) + 6) / HB; y++) { const k = `${x},${y}`; if (!bina.has(k)) bina.set(k, []); bina.get(k).push(i); } });
  // en yakin bina duvari (en cok ~6 m guvenilir): { u, n, i }; icerideyse u = 0
  const duvar = (x, y, haric = -1) => { let en = { u: 6, n: null, i: -1 }; for (const i of bina.get(`${Math.floor(x / HB)},${Math.floor(y / HB)}`) || []) { if (i === haric) continue; const p = veri.binalar[i].p; if (icinde(x, y, p)) return { u: 0, n: [x, y], i }; for (let j = 0; j < p.length; j++) { const n = yakinNokta(x, y, p[j], p[(j + 1) % p.length]), u = Math.hypot(n[0] - x, n[1] - y); if (u < en.u) en = { u, n, i }; } } return en; };

  // agaclar: cins bolgenin iklimine ve yerine gore; tac binaya girmez
  for (const [x, y] of veri.agaclar) {
    const park = veri.parklar.some((p) => icinde(x, y, p)), cins = r.sec((park ? PARK : YOL)[veri.il] ?? YOL.İstanbul), yas = r() ** 1.4, d = duvar(x, y).u - 0.4, m = (a, b) => a + (b - a) * yas * r.aralik(0.85, 1.1);
    let R, h, g; if (cins === 'cinar') { R = m(2, park ? 5 : 3.6); g = r.aralik(2.4, 3.4); h = g + 2 * R; } else if (cins === 'ihlamur') { R = m(1.6, 3.4); g = r.aralik(2, 2.8); h = g + 2.2 * R; } else if (cins === 'akasya') { R = m(1.5, 3.2); g = r.aralik(2.2, 3); h = g + 1.9 * R; }
    else if (cins === 'cam') { R = m(2, 4.4); h = m(7, 13); g = h - R; } else if (cins === 'selvi') { R = m(0.6, 1.2); h = m(5, 13); g = 0.5; } else if (cins === 'kavak') { R = m(1, 1.9); h = m(8, 17); g = 2.2; } else { R = r.aralik(1.8, 2.5); h = m(5, 12); g = h - 1.7; }
    if (R > d) { if (d < 0.8) continue; if (cins !== 'cam' && cins !== 'selvi' && cins !== 'kavak' && cins !== 'palmiye') h = g + (h - g) * (d / R); R = d; }
    agaclar.push({ x, y, h, g, r: R, cins }); const hz = (h - g) / 2, zo = (h + g) / 2;
    if (hz > R * 1.25 || hz < R * 0.8) kutular.push({ k: [x, y, zo, R * 0.85, R * 0.85, hz, 0], tur: 'agac' }); else kureler.push({ k: [x, y, zo, Math.max(R, hz * 0.95)], tur: 'agac' });
    if (g > 3.5) kutular.push({ k: [x, y, g / 2, 0.25, 0.25, g / 2, 0], tur: 'agac' });
  }
  for (const p of veri.parklar) { const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]); for (let n = 0; n < 14; n++) { const x = r.aralik(Math.min(...xs), Math.max(...xs)), y = r.aralik(Math.min(...ys), Math.max(...ys)), R = r.aralik(0.5, 1.1); if (icinde(x, y, p) && !suda(x, y) && duvar(x, y).u > 1.4 && agaclar.length < 1900) agaclar.push({ x, y, h: R * r.aralik(1, 1.5), g: 0, r: R, cins: 'cali' }); } }

  // balkonlar: apartmanin acik en uzun iki kenarinda, pencere sutunlarina hizali
  veri.binalar.forEach((b, i) => {
    const kat = Math.floor((b.h + 0.3 - ZEMIN_KAT) / KAT); if (b.t !== 4 || kat < 1 || r() < 0.12) return;
    const derin = r.aralik(0.95, 1.4), tip = r() < 0.42 ? 0 : 1, adim = r() < 0.6 ? 2 : 3, kay = r.tam(0, adim - 1), kapaliOran = r() < 0.5 ? 0 : r.aralik(0.1, 0.5), renk = r();
    const kenar = b.p.map((a, j) => { const c = b.p[(j + 1) % b.p.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); return { a, L, ux: (c[0] - a[0]) / L, uy: (c[1] - a[1]) / L }; }).filter((e) => e.L > 5.5).sort((e, f) => f.L - e.L); let say = 0;
    for (const e of kenar) { if (say >= 2) break; const n = hucreSay(e.L), gen = e.L / n, nx = e.uy, ny = -e.ux, sut = [];
      for (let s = 0; s < n; s++) { if (s % adim !== kay && n > 1) continue; const o = (s + 0.5) * gen, x = e.a[0] + e.ux * o, y = e.a[1] + e.uy * o; if ([[-0.4, 1.3], [0.4, 1.3], [0, 3]].every(([l, d]) => { const X = x + nx * d + e.ux * l * gen, Y = y + ny * d + e.uy * l * gen, q = duvar(X, Y, i); return q.u > (d > 2 ? 0.4 : 0.9) && !icinde(X, Y, b.p) && !suda(X, Y); })) sut.push(o); }
      if (!sut.length) continue; say++; const yaw = Math.atan2(e.uy, e.ux), hw = Math.min(gen * 0.43, 2.4);
      for (const o of sut) balkonlar.push({ x: e.a[0] + e.ux * o, y: e.a[1] + e.uy * o, yaw, w: hw, d: derin, kat, tip, renk, kapali: Array.from({ length: kat }, () => r() < kapaliOran) });
      const o0 = sut[0] - hw, o1 = sut.at(-1) + hw, om = (o0 + o1) / 2, z0 = ZEMIN_KAT - 0.2, z1 = ZEMIN_KAT + KAT * (kat - 1) + 2.7; kutular.push({ k: [e.a[0] + e.ux * om + (nx * derin) / 2, e.a[1] + e.uy * om + (ny * derin) / 2, (z0 + z1) / 2, (o1 - o0) / 2, derin / 2, (z1 - z0) / 2, yaw], tur: 'balkon' }); }
  });

  // cati ustu: duz catida gunes enerjisi + depo, kiremitte baca
  const gunes = { Antalya: 0.6, İzmir: 0.5 }[veri.il] ?? 0.15;
  veri.binalar.forEach((b, i) => { if (b.h > 40 || r() < 0.35) return; const [cx, cy, hx, hy, yaw] = b.kutular[0], c = cati[i], co = Math.cos(yaw), si = Math.sin(yaw), P = (x, y) => [cx + co * x - si * y, cy + si * x + co * y];
    if (c) { const l = r.aralik(-0.4, 0.4) * Math.abs(hx - hy), [x, y] = P(hx > hy ? l : 0.5, hx > hy ? 0.5 : l), hz = (c + 0.8) / 2; catiUstu.push({ tip: 'baca', x, y, z: b.h, yaw, h: 2 * hz }); kutular.push({ k: [x, y, b.h + hz, 0.35, 0.35, hz, yaw], tur: 'cati' }); return; }
    if (Math.min(hx, hy) < 3) return; const [x, y] = P(r.aralik(-0.35, 0.35) * hx, r.aralik(-0.35, 0.35) * hy); if (!icinde(x, y, b.p)) return; const t = r() < gunes ? 'gunes' : r() < 0.6 ? 'kulube' : 'canak', o = { gunes: [1.1, 1.1, 0.95], kulube: [1.6, 1.3, 1.15], canak: [0.5, 0.5, 0.6] }[t]; catiUstu.push({ tip: t, x, y, z: b.h, yaw }); kutular.push({ k: [x, y, b.h + o[2], ...o, yaw], tur: 'cati' }); });

  // elektrik direkleri: dar sokaklarin tek yaninda, aralarinda tel; iki direkten biri yakin binaya hat verir
  for (const y of veri.yollar) {
    if (!/^(residential|living_street|unclassified)$/.test(y.tur) || r() < 0.25) continue; const t = r() < 0.5 ? 1 : -1; let onceki = null, s = 0;
    for (const [x0, y0, a] of boyunca(y.p, 29, 8)) {
      const u = t * (y.w / 2 + 0.5), x = x0 - Math.sin(a) * u, Y = y0 + Math.cos(a) * u, q = duvar(x, Y); if (direkler.length >= 420 || q.u < 0.35 || suda(x, Y) || Math.abs(x) > veri.X || Math.abs(Y) > veri.Y || direkler.some((d) => Math.hypot(d.x - x, d.y - Y) < 12) || veri.yollar.some((z) => z !== y && z.p.some((n, i) => i && Math.hypot(...yakinNokta(x, Y, z.p[i - 1], n).map((v, j) => v - [x, Y][j])) < z.w / 2 + 0.2))) { onceki = null; continue; }
      const d = { x, y: Y, yaw: a, h: 8.6 }; direkler.push(d); kutular.push({ k: [x, Y, 4.4, 0.17, 0.17, 4.4, 0], tur: 'direk' });
      if (onceki) { const L = Math.hypot(x - onceki.x, Y - onceki.y); let bos = L < 40; for (let i = 1; bos && i < 12; i++) bos = duvar(onceki.x + ((x - onceki.x) * i) / 12, onceki.y + ((Y - onceki.y) * i) / 12).u > 0.6; if (bos) { teller.push({ a: [onceki.x, onceki.y, 8.3], b: [x, Y, 8.3], sark: 0.018 * L, kat: 3 }); kutular.push({ k: [(x + onceki.x) / 2, (Y + onceki.y) / 2, 8.3 - 0.009 * L, L / 2, 0.5, 0.009 * L + 0.1, Math.atan2(Y - onceki.y, x - onceki.x)], tur: 'tel' }); } }
      if (s++ % 2 === 0) { let en = null; for (let n = 0; n < 12; n++) { const c = duvar(x + 5 * Math.cos(n * 0.5236), Y + 5 * Math.sin(n * 0.5236)); if (!c.n || !c.u) continue; const L = Math.hypot(c.n[0] - x, c.n[1] - Y); if (L > 2 && L < 12 && (!en || L < en.L) && veri.binalar[c.i].h > 5) en = { ...c, L }; } if (en) { const z = Math.min(6.6, veri.binalar[en.i].h - 0.6), [bx, by] = en.n; teller.push({ a: [x, Y, 7.7], b: [bx, by, z], sark: 0.25, kat: 1 }); kutular.push({ k: [(x + bx) / 2, (Y + by) / 2, (7.7 + z) / 2 - 0.1, en.L / 2, 0.06, Math.abs(7.7 - z) / 2 + 0.15, Math.atan2(by - Y, bx - x)], tur: 'tel' }); } }
      onceki = d;
    }
  }
  return { kutular, kureler, agaclar, balkonlar, direkler, teller, catiUstu };
}
