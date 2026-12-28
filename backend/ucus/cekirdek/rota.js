// Navigasyon: bilinen haritada kaba rota (A*). Engelden kacma isi agin, bu yalnizca yol tarifi.
import { kutuEnYakin } from './geometri.js';
import { TAVAN } from './sehir.js';

const H = 4, PAY = 3.2, ALT = 14; // hucre, bosluk payi, tercih edilen en alcak seyir
export const ARALIK = 2;           // rota noktalari arasi (m)
const Z0 = 2;                      // en alttaki hucre katmani
export const PED_Z = 14;           // dikey kalkisin bittigi, dikey inisin basladigi yukseklik

export class Harita {
  constructor(sehir, ekKutular = []) {
    this.s = sehir;
    this.nx = Math.ceil((2 * sehir.X) / H); this.ny = Math.ceil((2 * sehir.Y) / H); this.nz = Math.floor((TAVAN - 2) / H);
    this.x0 = -sehir.X + H / 2; this.y0 = -sehir.Y + H / 2; this.z0 = Z0;
    this.dolu = new Uint8Array(this.nx * this.ny * this.nz);
    this.kutular = [...sehir.kutular.filter((o) => !o.bilinmeyen), ...ekKutular];
    this.kova = new Map(); // 40 m'lik hucrelerde engeller: gorus hatti sorgusu hizli olsun
    for (const [ad, l] of [['ks', this.kutular], ['kr', sehir.kureler]]) for (const o of l) { const R = (ad === 'ks' ? Math.hypot(o.k[3], o.k[4]) : o.k[3]) + 4; for (let a = Math.floor((o.k[0] - R) / 40); a <= (o.k[0] + R) / 40; a++) for (let b = Math.floor((o.k[1] - R) / 40); b <= (o.k[1] + R) / 40; b++) { const i = a * 1000 + b; if (!this.kova.has(i)) this.kova.set(i, { ks: [], kr: [] }); this.kova.get(i)[ad].push(o); } }
    const c = [0, 0, 0];
    for (const o of this.kutular) {
      const k = o.k, R = Math.hypot(k[3], k[4]) + PAY;
      this.#gez(k[0] - R, k[0] + R, k[1] - R, k[1] + R, k[2] - k[5] - PAY, k[2] + k[5] + PAY, (i, x, y, z) => {
        if (!this.dolu[i] && kutuEnYakin(k, x, y, z, c) < PAY) this.dolu[i] = 1;
      });
    }
    for (const o of sehir.kureler) {
      const k = o.k, R = k[3] + PAY;
      this.#gez(k[0] - R, k[0] + R, k[1] - R, k[1] + R, k[2] - R, k[2] + R, (i, x, y, z) => {
        if (Math.hypot(x - k[0], y - k[1], z - k[2]) < R) this.dolu[i] = 1;
      });
    }
  }
  #gez(xa, xb, ya, yb, za, zb, f) {
    const s = (v, o, n) => Math.max(0, Math.min(n, v)) | 0;
    for (let a = s(Math.ceil((xa - this.x0) / H), 0, this.nx); a < this.nx && this.x0 + a * H <= xb; a++)
      for (let b = s(Math.ceil((ya - this.y0) / H), 0, this.ny); b < this.ny && this.y0 + b * H <= yb; b++)
        for (let c = s(Math.ceil((za - this.z0) / H), 0, this.nz); c < this.nz && this.z0 + c * H <= zb; c++)
          f((c * this.ny + b) * this.nx + a, this.x0 + a * H, this.y0 + b * H, this.z0 + c * H);
  }
  // Yerden PED_Z'ye kadar sutunu bos olan en yakin kalkis/inis noktasi
  enYakinPed(x, y, R = Infinity, uygun) {
    let en = null, eu = R * R;
    for (let b = 1; b < this.ny - 1; b++) for (let a = 1; a < this.nx - 1; a++) {
      const px = this.x0 + a * H, py = this.y0 + b * H, u = (px - x) ** 2 + (py - y) ** 2;
      if (u >= eu || this.s.suda?.(px, py)) continue;
      let bos = true;
      for (let c = 0; c < 4 && bos; c++) bos = !this.dolu[(c * this.ny + b) * this.nx + a];
      if (bos && (!uygun || uygun(px, py))) { eu = u; en = [px, py, PED_Z]; }
    }
    return en;
  }
  // Yolun ya da kenarina park etmis arabalarin ustunde mi
  yolda(x, y, pay = 2) {
    const { bolge, yollar } = this.s;
    if (!bolge) return yollar.some((o) => Math.abs((o.dik ? x : y) - o.orta) < o.genislik / 2 + pay);
    return bolge.yollar.some(({ p, w }) => p.some((b, i) => {
      if (!i) return false;
      const a = p[i - 1], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y) < w / 2 + pay;
    }));
  }
  // Cevresindeki N hucre yaricapi da bos mu (savrulunca carpacak bir sey olmasin)
  #genis(x, y, N) {
    const a = Math.round((x - this.x0) / H), b = Math.round((y - this.y0) / H);
    for (let c = 0; c < 4; c++) for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) if (i * i + j * j <= N * N + 1 && this.dolu[(c * this.ny + b + j) * this.nx + a + i]) return false;
    return true;
  }
  // Acil inis: R m icinde yol disi en yakin nokta, yoksa en yakin nokta. duz: rota cizilmeyecek, arada engel olmamali
  // genis: once cevresi bu kadar hucre acik yeri arar, bulamazsa daralir; genis yer icin 20'ser m daha uzaga bakar
  acilPed(p, R, duz, genis = 0) {
    for (let N = genis; N > 0; N--) { const q = this.enYakinPed(p[0], p[1], R + 20 * (N - 1), (x, y) => !this.yolda(x, y) && this.#genis(x, y, N)); if (q) return q; }
    return this.enYakinPed(p[0], p[1], R, (x, y) => !this.yolda(x, y) && (!duz || (this.bosMu(p, [x, y, p[2]]) && this.bosMu(p, [x, y, 6])))) || this.enYakinPed(p[0], p[1]);
  }
  #hucre(p) {
    const s = (v, n) => Math.max(0, Math.min(n - 1, Math.round(v)));
    let i = [s((p[0] - this.x0) / H, this.nx), s((p[1] - this.y0) / H, this.ny), s((p[2] - this.z0) / H, this.nz)];
    const id = (q) => (q[2] * this.ny + q[1]) * this.nx + q[0];
    if (!this.dolu[id(i)]) return id(i);
    for (let R = 1; R < 6; R++) { // dolu hucredeyse en yakin bos hucre
      let en = -1, eu = Infinity;
      for (let c = -R; c <= R; c++) for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) {
        const q = [i[0] + a, i[1] + b, i[2] + c];
        if (q[0] < 0 || q[1] < 0 || q[2] < 0 || q[0] >= this.nx || q[1] >= this.ny || q[2] >= this.nz) continue;
        const u = a * a + b * b + c * c;
        if (u < eu && !this.dolu[id(q)]) { eu = u; en = id(q); }
      }
      if (en >= 0) return en;
    }
    return -1;
  }
  bosMu(a, b, pay = 2.4) {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 1.5)), c = [0, 0, 0];
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, z = a[2] + (b[2] - a[2]) * t, q = this.kova.get(Math.floor(x / 40) * 1000 + Math.floor(y / 40)); if (!q) continue;
      for (const o of q.ks) if (Math.abs(o.k[0] - x) < pay + o.k[3] + o.k[4] && kutuEnYakin(o.k, x, y, z, c) < pay) return false;
      for (const o of q.kr) if (Math.hypot(x - o.k[0], y - o.k[1], z - o.k[2]) < o.k[3] + pay) return false;
    }
    return true;
  }
  // -> ARALIK metrede bir ornekli nokta listesi, yol yoksa null
  rota(bas, son) {
    if (Math.hypot(bas[0] - son[0], bas[1] - son[1], bas[2] - son[2]) < ARALIK) return [[...bas], [...son]];
    const A = this.#hucre(bas), B = this.#hucre(son);
    if (A < 0 || B < 0) return null;
    const { nx, ny, nz, dolu } = this, N = dolu.length;
    const G = new Float32Array(N).fill(Infinity), ata = new Int32Array(N).fill(-1), bitti = new Uint8Array(N);
    const bx = B % nx, by = ((B / nx) | 0) % ny, bz = (B / (nx * ny)) | 0;
    const hz = (i) => Math.hypot((i % nx) - bx, (((i / nx) | 0) % ny) - by, ((i / (nx * ny)) | 0) - bz);
    const yigin = new Yigin();
    G[A] = 0; yigin.ekle(A, hz(A));
    while (yigin.n) {
      const i = yigin.al();
      if (i === B) break;
      if (bitti[i]) continue;
      bitti[i] = 1;
      const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / (nx * ny)) | 0;
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        if (!(a || b || c)) continue;
        const X = x + a, Y = y + b, Z = z + c;
        if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
        const j = (Z * ny + Y) * nx + X;
        if (dolu[j] || bitti[j]) continue;
        const alcak = this.z0 + Z * H < ALT && (a || b) ? 1.5 : this.s.seyir && this.z0 + Z * H > this.s.seyir && (a || b) ? 3 : 0; // gercek bolgede catilarin ustu yerine sokaklar yeglenir
        const g = G[i] + Math.sqrt(a * a + b * b + c * c) + alcak;
        if (g < G[j]) { G[j] = g; ata[j] = i; yigin.ekle(j, g + hz(j)); }
      }
    }
    if (A !== B && ata[B] < 0) return null;
    const nok = [[...son]];
    for (let i = B; i >= 0; i = ata[i]) nok.push([this.x0 + (i % nx) * H, this.y0 + (((i / nx) | 0) % ny) * H, this.z0 + ((i / (nx * ny)) | 0) * H]);
    nok.push([...bas]); nok.reverse();
    // ip cekme; dikey kalkis/inis kismini koru
    const duz = [nok[0]];
    let i = 0;
    while (i < nok.length - 1) {
      let j = i + 1;
      for (let q = Math.min(nok.length - 1, i + 30); q > i + 1; q--) {
        const yatay = Math.hypot(nok[q][0] - nok[i][0], nok[q][1] - nok[i][1]) > H * 1.5;
        if (yatay && Math.min(nok[i][2], nok[q][2]) < ALT - H) continue;
        if (this.bosMu(nok[i], nok[q])) { j = q; break; }
      }
      duz.push(nok[j]); i = j;
    }
    return ornekle(duz);
  }
}

function ornekle(p) {
  const c = [[...p[0]]];
  let kalan = ARALIK;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i], b = p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    let s = kalan;
    for (; s < L; s += ARALIK) c.push([0, 1, 2].map((q) => a[q] + ((b[q] - a[q]) * s) / L));
    kalan = s - L;
  }
  const son = p[p.length - 1], q = c[c.length - 1];
  if (Math.hypot(son[0] - q[0], son[1] - q[1], son[2] - q[2]) > 0.2 || c.length < 2) c.push([...son]);
  return c;
}

class Yigin {
  constructor() { this.i = []; this.f = []; this.n = 0; }
  ekle(i, f) {
    let k = this.n++;
    while (k > 0) { const a = (k - 1) >> 1; if (this.f[a] <= f) break; this.f[k] = this.f[a]; this.i[k] = this.i[a]; k = a; }
    this.f[k] = f; this.i[k] = i;
  }
  al() {
    const c = this.i[0], n = --this.n, f = this.f[n], i = this.i[n];
    let k = 0;
    for (;;) { let a = 2 * k + 1; if (a >= n) break; if (a + 1 < n && this.f[a + 1] < this.f[a]) a++; if (this.f[a] >= f) break; this.f[k] = this.f[a]; this.i[k] = this.i[a]; k = a; }
    this.f[k] = f; this.i[k] = i;
    return c;
  }
}

// Rota izleme: en yakin nokta yalnizca ileri gider, havuc 14 m onde
export const HAVUC = 7;
const INDIR = 3;                    // ag hep birkac metre yukaridan ucuyor; izledigi nokta bu kadar asagi alinir (olculdu: 19 -> 16 m)
export function rotaIlerle(rota, idx, p) {
  let en = idx, eu = Infinity;
  for (let i = idx; i < Math.min(rota.length, idx + 11); i++) {
    const q = rota[i], u = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (u < eu) { eu = u; en = i; }
  }
  const h = Math.min(rota.length - 1, en + HAVUC), q = rota[h];
  return { idx: en, sapma: eu, havuc: h < rota.length - 1 ? [q[0], q[1], q[2] - INDIR] : q };
}
