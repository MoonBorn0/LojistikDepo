// GPS yokken yer bulma: isinlarin gordugunu bilinen bina haritasiyla karsilastirir. Olasi konumlarin izgarasi denenir;
// her konumda beklenen uzakliklar olculenlere ne kadar uyuyor? Uyum + onceki tahmin -> yeni tahmin ve belirsizligi.
import { kutuIsin } from './geometri.js';
import { MENZIL, YONLER } from './sensor.js';

const BAG = 0.25, YANLIS = 0.05; // komsu isinlar bagimsiz degil: 4 isin ~ 1 bilgi; YANLIS: agac, balkon, trafik payi

export class Esleme {
  constructor(kutular = []) { this.kutular = kutular.filter((q) => q.tur === 'bina'); this.yer = [0, 0]; this.P = [[0.25, 0], [0, 0.25]]; this.uyusma = 1; this.hiz = [0, 0]; this.C = [[0, 0], [0, 0]]; this.V = [[0.1, 0], [0, 0.1]]; } // C: hiz-konum, V: hiz belirsizligi
  get belirsiz() { const [[a, b], [, c]] = this.P; return Math.sqrt((a + c + Math.hypot(a - c, 2 * b)) / 2); }
  // Akis hizindaki hata yavas degisir (~5 sn hatirlar, yuksekligin %2'si): konum hatasi sicramaz, bu hizla birikir. hiz: ogrenilen hata hizi
  ilerle(dt, yukseklik) {
    const { P, C, V, hiz } = this, a = Math.exp(-dt / 5), akis = yukseklik !== undefined && yukseklik <= 30, s2 = (0.02 * Math.max(akis ? yukseklik : 30, 5)) ** 2;
    for (let i = 0; i < 2; i++) { this.yer[i] += hiz[i] * dt; hiz[i] *= a; }
    const Y = P.map((l, i) => l.map((v, j) => v + dt * (C[i][j] + C[j][i]) + dt * dt * V[i][j] + (i === j && !akis ? 4 * dt : 0)));
    this.C = C.map((l, i) => l.map((v, j) => a * (v + dt * V[i][j]))); this.V = V.map((l, i) => l.map((v, j) => a * a * v + (i === j ? (1 - a * a) * s2 : 0))); this.P = Y;
  }
  // Merkezdeki isaret goruldu: hata dogrudan olculur
  isaret(yer) { this.yer = yer; this.P = [[0.02, 0], [0, 0.02]]; this.C = [[0, 0], [0, 0]]; this.goruldu = true; }
  // ham: olcum anindaki duzeltilmemis konum. Duzeltirse true
  duzelt({ isin, psi = 0 }, ham) {
    const co = Math.cos(psi), si = Math.sin(psi), [x0, y0] = [ham[0] - this.yer[0], ham[1] - this.yer[1]], z = ham[2], pay = MENZIL + 3 * this.belirsiz;
    const yakin = this.kutular.filter(({ k }) => Math.hypot(k[0] - x0, k[1] - y0) < pay + Math.hypot(k[3], k[4])); if (!yakin.length) return false;
    const isinlar = [];
    for (let i = 0; i < YONLER.length - 2; i++) { const [a, b, c] = YONLER[i], yer = c < 0 ? Math.min(MENZIL, -z / c) : MENZIL; // yer: zemine uzaklik
      if (yer < 3) continue;
      const dx = co * a - si * b, dy = si * a + co * b; isinlar.push({ dx, dy, c, yer, m: isin[i], kut: yakin.filter(({ k }) => { const x = k[0] - x0, y = k[1] - y0, r = Math.hypot(k[3], k[4]) + 3 * this.belirsiz; return Math.abs(x * dy - y * dx) < r && x * dx + y * dy > -r; }) }); }
    const uyum = (x, y) => { let t = 0; for (const { dx, dy, c, yer, m, kut } of isinlar) {
      if (!kut.length) continue; let r = yer; for (const { k } of kut) r = kutuIsin(k, x, y, z, dx, dy, c, r);
      const s = 0.3 + 0.05 * r, dolu = m < 29.9, bek = r < 29.9; // kayip isin da "bos" gorunur: hafif ceza
      t += Math.log(dolu && bek ? YANLIS + Math.exp(-0.5 * ((m - r) / s) ** 2) : dolu === bek ? 1 : bek ? 0.2 : YANLIS * 2); }
      return t * BAG; };
    const [[a, b], [, c]] = this.P, det = a * c - b * b; let ort = [0, 0], sx = Math.sqrt(a), sy = Math.sqrt(c), P = null;
    for (let tur = 0; tur < 2; tur++) { // izgara (2N+1)^2 nokta: once genis, sonra bulunan yerin cevresinde ince izgara
      const l = [], N = Math.max(6, Math.min(12, Math.ceil((3 * Math.max(sx, sy)) / 0.8))); let en = -Infinity;
      for (let i = -N; i <= N; i++) for (let j = -N; j <= N; j++) { const u = ort[0] + (i * 3 * sx) / N, v = ort[1] + (j * 3 * sy) / N, w = uyum(x0 - u, y0 - v) - (c * u * u - 2 * b * u * v + a * v * v) / (2 * det); l.push([u, v, w]); en = Math.max(en, w); }
      let t = 0, mu = 0, mv = 0, uu = 0, vv = 0, uv = 0; for (const [u, v, w] of l) { const e = Math.exp(w - en); t += e; mu += e * u; mv += e * v; uu += e * u * u; vv += e * v * v; uv += e * u * v; }
      mu /= t; mv /= t; ort = [mu, mv]; P = [[Math.max(0.01, uu / t - mu * mu), uv / t - mu * mv], [uv / t - mu * mv, Math.max(0.01, vv / t - mv * mv)]]; sx = Math.max(0.15, Math.sqrt(P[0][0])); sy = Math.max(0.15, Math.sqrt(P[1][1]));
    }
    if (P[0][0] * P[1][1] - P[0][1] ** 2 < 1e-5) P[0][1] = P[1][0] = 0;
    let n = 0, tutan = 0; // gorulen duvarlarin kaci haritadakiyle uyusuyor? Az ise tahmin yanlis yere kilitlenmistir
    for (const { dx, dy, c, yer, m, kut } of isinlar) { let r = yer; for (const { k } of kut) r = kutuIsin(k, x0 - ort[0], y0 - ort[1], z, dx, dy, c, r);
      if (m > 29.9 || (r > yer - 1.5 && m > yer - 1.5)) continue; n++; if (Math.abs(m - r) < 3 * (0.3 + 0.05 * r)) tutan++; }
    if (n >= 8) this.uyusma += 0.1 * (tutan / n - this.uyusma);
    // konum duzeltmesi hiz hatasini da ogretir: K = C * P^-1
    const K = this.C.map(([u, v]) => [(u * c - v * b) / det, (v * a - u * b) / det]), D = [[a - P[0][0], b - P[0][1]], [b - P[1][0], c - P[1][1]]], carp = (A, B) => A.map((l) => [0, 1].map((j) => l[0] * B[0][j] + l[1] * B[1][j])), KD = carp(K, D);
    this.hiz = this.hiz.map((v, i) => v + K[i][0] * ort[0] + K[i][1] * ort[1]); this.V = this.V.map((l, i) => l.map((v, j) => v - KD[i][0] * K[j][0] - KD[i][1] * K[j][1])); this.C = carp(K, P);
    this.yer = [this.yer[0] + ort[0], this.yer[1] + ort[1]]; this.P = P; return true;
  }
}
