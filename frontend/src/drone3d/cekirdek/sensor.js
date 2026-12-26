// Agin gordugu her sey burada uretilir. Teknik gorus de bu ciktiyi cizer.
import { kutuEnYakin, kutuIsin, kureIsin } from './geometri.js';
import { TAVAN } from './sehir.js';

export const MENZIL = 30, AZ = 36, EL = [-40, -15, 0, 15, 40], YAKIN = 6;
export const VMAX = 12, VZMAX = 5;
export const ISIN = AZ * EL.length + 2;
export const GOZLEM = 12 + ISIN + YAKIN * 7 + 1; // son girdi: yuk orani

// Isin yonleri (karar cercevesinde): once EL satirlari, sonra yukari, asagi
export const YONLER = (() => {
  const y = [];
  for (const e of EL) for (let a = 0; a < AZ; a++) {
    const er = (e * Math.PI) / 180, ar = (a * 2 * Math.PI) / AZ;
    y.push([Math.cos(er) * Math.cos(ar), Math.cos(er) * Math.sin(ar), Math.sin(er)]);
  }
  y.push([0, 0, 1], [0, 0, -1]);
  return y;
})();

/**
 * dunya: { kutular:[{k}], kureler:[{k}], hareketli:[{k:[x,y,z,r], v:[..]}] }
 * d: { p, v, onceki:[3], psi, yuk?: 0..1 }, havuc:[3], hedef:[3]
 */
export function gozlemle(dunya, d, havuc, hedef) {
  const [x, y, z] = d.p;
  const hx = havuc[0] - x, hy = havuc[1] - y;
  const psi = Math.hypot(hx, hy) > 1.5 ? Math.atan2(hy, hx) : d.psi;
  const co = Math.cos(psi), si = Math.sin(psi);
  const cev = (a, b) => [co * a + si * b, -si * a + co * b];

  const yakinlar = [];
  const c = [0, 0, 0];
  const kut = [], kur = [];
  for (const o of dunya.kutular) {
    if (Math.abs(o.k[0] - x) > MENZIL + o.k[3] + o.k[4] || Math.abs(o.k[1] - y) > MENZIL + o.k[3] + o.k[4]) continue;
    const u = kutuEnYakin(o.k, x, y, z, c);
    if (u < MENZIL) { kut.push(o); yakinlar.push({ o, u, n: [c[0], c[1], c[2]], v: SIFIR }); }
  }
  for (const liste of [dunya.kureler, dunya.hareketli]) for (const o of liste) {
    const k = o.k, dx = k[0] - x, dy = k[1] - y, dz = k[2] - z, m = Math.hypot(dx, dy, dz);
    const u = Math.max(0, m - k[3]);
    if (u < MENZIL) {
      const s = u / Math.max(m, 1e-6);
      kur.push(o); yakinlar.push({ o, u, n: [x + dx * s, y + dy * s, z + dz * s], v: o.v || SIFIR });
    }
  }
  yakinlar.sort((a, b) => a.u - b.u);

  const g = new Float32Array(GOZLEM), isin = new Float32Array(ISIN);
  let i = 0;
  const [cx, cy] = cev(hx, hy), cz = havuc[2] - z;
  const boy = Math.max(1, Math.hypot(cx, cy, cz) / 25);
  g[i++] = cx / 20 / boy; g[i++] = cy / 20 / boy; g[i++] = cz / 20 / boy;
  const [vx, vy] = cev(d.v[0], d.v[1]);
  g[i++] = vx / VMAX; g[i++] = vy / VMAX; g[i++] = d.v[2] / VZMAX;
  g[i++] = Math.min(40, Math.hypot(hedef[0] - x, hedef[1] - y, hedef[2] - z)) / 40;
  const [ox, oy] = cev(d.onceki[0], d.onceki[1]); // onceki komut dunya cercevesinde saklanir
  g[i++] = ox / VMAX; g[i++] = oy / VMAX; g[i++] = d.onceki[2] / VZMAX;
  g[i++] = Math.min(z, 40) / 40; g[i++] = (TAVAN - z) / 40;

  for (let n = 0; n < ISIN; n++) {
    const q = YONLER[n], dx = co * q[0] - si * q[1], dy = si * q[0] + co * q[1], dz = q[2];
    let t = MENZIL;
    if (dz < -1e-6) t = Math.min(t, -z / dz);
    for (const o of kut) t = Math.min(t, kutuIsin(o.k, x, y, z, dx, dy, dz, t));
    for (const o of kur) t = Math.min(t, kureIsin(o.k, x, y, z, dx, dy, dz, t));
    isin[n] = Math.max(0, t);
    g[i++] = 1 - isin[n] / MENZIL;
  }
  for (let n = 0; n < YAKIN; n++) {
    const q = yakinlar[n];
    if (!q) { i += 7; continue; }
    const [a, b] = cev(q.n[0] - x, q.n[1] - y), [e, f] = cev(q.v[0] - d.v[0], q.v[1] - d.v[1]);
    g[i++] = a / MENZIL; g[i++] = b / MENZIL; g[i++] = (q.n[2] - z) / MENZIL;
    g[i++] = 1 - q.u / MENZIL;
    g[i++] = e / VMAX; g[i++] = f / VMAX; g[i++] = (q.v[2] - d.v[2]) / VZMAX;
  }
  g[i] = d.yuk || 0; // eski 236 girdili ag bunu okumaz
  const secilen = yakinlar.slice(0, YAKIN), secilenNesneler = new Set(secilen.map((q) => q.o));
  const uzakHareketli = [];
  for (const o of dunya.hareketli) {
    if (secilenNesneler.has(o)) continue;
    const k = o.k, dx = k[0] - x, dy = k[1] - y, dz = k[2] - z, m = Math.hypot(dx, dy, dz), u = Math.max(0, m - k[3]);
    if (u >= MENZIL) continue;
    const s = u / Math.max(m, 1e-6), n = [x + dx * s, y + dy * s, z + dz * s];
    let blocked = false;
    for (const q of kut) if (kutuIsin(q.k, x, y, z, dx / Math.max(m, 1e-6), dy / Math.max(m, 1e-6), dz / Math.max(m, 1e-6), u - 1e-6) < u - 1e-6) { blocked = true; break; }
    if (!blocked) for (const q of dunya.kureler) if (kureIsin(q.k, x, y, z, dx / Math.max(m, 1e-6), dy / Math.max(m, 1e-6), dz / Math.max(m, 1e-6), u - 1e-6) < u - 1e-6) { blocked = true; break; }
    if (!blocked) uzakHareketli.push({ o, u, n, v: o.v || SIFIR });
  }
  return { g, isin, psi, yakinlar: secilen, uzakHareketli, enYakin: Math.min(z, yakinlar[0] ? yakinlar[0].u : MENZIL) };
}
const SIFIR = [0, 0, 0];
