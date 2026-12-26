// Algilama arizalari, GPS kaymasi, ani ruzgar hamlesi ve agir yuk modeli.
import { kutuEnYakin } from './geometri.js';
import { gozlemle, MENZIL, YONLER, ISIN, YAKIN, VMAX, VZMAX } from './sensor.js';
import { rastgele } from './rastgele.js';

export const AKIS_MENZIL = 30;

export function yukArac(oran = 0) { const y = Math.max(0, Math.min(1, oran)); return { tau: 0.35 + 0.25 * y, amax: 8 - 3.5 * y, azmax: 5 - 2 * y }; }

export const KOSULLAR = {
  yok: {},
  gurultu: { ad: 'Gürültülü sensör', gurultu: 0.05, kayip: 0.15, gecikme: 2 },
  kor: { ad: 'Kör sektör', kor: 50 },
  tel: { ad: 'Teller geç görünüyor', telMenzil: 5 },
  gps: { ad: 'GPS kayması', gps: 3 },
  gpsyok: { ad: 'GPS kesilmesi', gpsKes: true, hamle: 3 },
  gpszor: { ad: 'GPS kesilmesi + gürültü', gpsKes: true, hamle: 3, gurultu: 0.05, kayip: 0.15, gecikme: 2 },
  hamle: { ad: 'Ani rüzgâr', hamle: 5 },
  yuk: { ad: 'Ağır yük', yuk: 1 },
  ani: { ad: 'Aniden çıkan engel', ani: 16 },
  pil: { ad: 'Zayıf pil', pil: 0.4 },
  hepsi: { ad: 'Hepsi birden (hafif)', gurultu: 0.03, kayip: 0.1, gecikme: 1, telMenzil: 8, gps: 1.5, hamle: 3, yuk: 0.5, ani: 20 },
};

const aciFark = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const kis = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class Algi {
  #hamleKalan = 0;
  #gecmis = [];

  constructor(kosul, r, akisR = rastgele(0x4f1bbcdc)) {
    this.k = typeof kosul === 'string' ? (KOSULLAR[kosul] || {}) : (kosul || {});
    this.r = r || rastgele(1);
    this.gpsHata = [0, 0, 0];
    this.gpsYok = false;
    this.gpsYasi = 0;
    this.korYasi = 0;
    this.akisVar = false;
    this.akisR = akisR;
    this.hizHata = [0, 0, 0];
    this.hamle = [0, 0, 0];
    const y = this.k.yuk || 0;
    this.arac = yukArac(y);
    this.korAci = this.k.kor ? this.r.aralik(-Math.PI, Math.PI) : 0;
    this.korYari = ((this.k.kor || 0) * Math.PI) / 360;
    if (this.k.gpsKes) {
      const a = this.r.aralik(0, 2 * Math.PI), m = this.r.aralik(0.1, 0.2);
      this.sapma = [Math.cos(a) * m, Math.sin(a) * m];
    } else this.sapma = [0, 0];
  }

  #normal() {
    const u1 = Math.max(1e-12, this.r());
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * this.r());
  }

  // GPS kaymasini (OU, tau=20 sn), GPS kesilme sapmasini ve ani ruzgar hamlesini dt kadar yurutur.
  ilerlet(dt, yukseklik) {
    if (dt <= 0) return;
    this.akisVar = !!(this.gpsYok && yukseklik !== undefined && yukseklik <= AKIS_MENZIL);
    this.korYasi = this.gpsYok && !this.akisVar ? this.korYasi + dt : 0; // GPS'siz ve akis sensorsuz gecen sure
    if (this.gpsYok) {
      this.gpsYasi += dt;
      if (this.akisVar) {
        const e = Math.exp(-dt / 5), sigma = 0.02 * yukseklik, s = sigma * Math.sqrt(1 - e * e);
        for (let i = 0; i < 2; i++) { const u1 = Math.max(1e-12, this.akisR()), n = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * this.akisR()); this.hizHata[i] = this.hizHata[i] * e + s * n; this.gpsHata[i] += this.hizHata[i] * dt; }
      } else for (let i = 0; i < 2; i++) { this.hizHata[i] += this.sapma[i] * dt; this.gpsHata[i] += this.hizHata[i] * dt; }
    } else {
      if (this.gpsYasi > 0) { this.gpsYasi = 0; this.hizHata = [0, 0, 0]; if (!this.k.gps) this.gpsHata = [0, 0, 0]; }
      const g = this.k.gps;
      if (g) {
        const e = Math.exp(-dt / 20), s = g * 0.7 * Math.sqrt(1 - e * e);
        this.gpsHata[0] = this.gpsHata[0] * e + s * this.#normal();
        this.gpsHata[1] = this.gpsHata[1] * e + s * this.#normal();
        this.gpsHata[2] = this.gpsHata[2] * e + s * 0.3 * this.#normal();
        const xy = Math.hypot(this.gpsHata[0], this.gpsHata[1]);
        if (xy > g) { const q = (g * (1 - 1e-12)) / xy; this.gpsHata[0] *= q; this.gpsHata[1] *= q; }
        const gz = g * 0.3;
        this.gpsHata[2] = kis(this.gpsHata[2], -gz, gz);
      }
    }
    const h = this.k.hamle;
    if (h) {
      if (this.#hamleKalan > 0) {
        this.#hamleKalan -= dt;
        if (this.#hamleKalan <= 0) { this.#hamleKalan = 0; this.hamle = [0, 0, 0]; }
      } else if (this.r() < 1 - Math.exp(-dt / 4)) {
        this.#hamleKalan = this.r.aralik(0.5, 1.5);
        const a = this.r.aralik(0, 2 * Math.PI), m = this.r.aralik(0.5, 1) * h;
        this.hamle = [Math.cos(a) * m, Math.sin(a) * m, 0];
      }
    }
  }

  // Bozulmus gozlem: gozlemle ile ayni bicim + p (olcum konumu, kopya) ve olcumPsi.
  gor(dunya, d, havuc, hedef) {
    const [x, y, z] = d.p, k = this.k;

    // 1. Tel menzil filtresi (dunya degistirilmez)
    let gorulen = dunya;
    if (k.telMenzil != null) {
      const c = [0, 0, 0], m = k.telMenzil;
      gorulen = { ...dunya, kutular: dunya.kutular.filter((o) => o.tur !== 'tel' || kutuEnYakin(o.k, x, y, z, c) <= m) };
    }

    // 2. GPS kaymasi havuc ve hedefe goreli olarak girer
    const gh = this.gpsHata;
    const hav = [havuc[0] - gh[0], havuc[1] - gh[1], havuc[2] - gh[2]];
    const hed = [hedef[0] - gh[0], hedef[1] - gh[1], hedef[2] - gh[2]];
    const ham = gozlemle(gorulen, d, hav, hed);
    const { g, isin, psi } = ham;
    let yakinlar = ham.yakinlar, uzakHareketli = ham.uzakHareketli, enYakin = ham.enYakin;
    const co = Math.cos(psi), si = Math.sin(psi);
    const bozuldu = !!(k.kor || k.gurultu || k.kayip);

    // 3. Kor sektor (dunya cercevesinde yatay dilim; dikey isinlar etkilenmez)
    if (k.kor) {
      for (let n = 0; n < ISIN - 2; n++) {
        const q = YONLER[n], dx = co * q[0] - si * q[1], dy = si * q[0] + co * q[1];
        if (aciFark(Math.atan2(dy, dx), this.korAci) <= this.korYari) isin[n] = MENZIL;
      }
      yakinlar = yakinlar.filter((q) => {
        const dx = q.n[0] - x, dy = q.n[1] - y;
        return Math.hypot(dx, dy) < 1e-6 || aciFark(Math.atan2(dy, dx), this.korAci) > this.korYari;
      });
      uzakHareketli = uzakHareketli.filter((q) => {
        const dx = q.n[0] - x, dy = q.n[1] - y;
        return Math.hypot(dx, dy) < 1e-6 || aciFark(Math.atan2(dy, dx), this.korAci) > this.korYari;
      });
    }

    // 4. Olcum gurultusu ve isin kaybi
    if (k.gurultu || k.kayip) {
      const gur = k.gurultu || 0, kayip = k.kayip || 0;
      for (let n = 0; n < ISIN; n++) {
        if (isin[n] >= MENZIL) continue;
        if (gur) isin[n] = kis(isin[n] * (1 + gur * this.#normal()), 0, MENZIL);
        if (kayip && this.r() < kayip) isin[n] = MENZIL;
      }
      if (gur) {
        yakinlar = yakinlar.map((q) => {
          const u = kis(q.u * (1 + gur * this.#normal()), 0, MENZIL);
          const s = q.u > 1e-6 ? u / q.u : 1;
          return { o: q.o, u, n: [x + (q.n[0] - x) * s, y + (q.n[1] - y) * s, z + (q.n[2] - z) * s], v: q.v };
        });
        // Extra-object random draws follow every draw made for the original six.
        uzakHareketli = uzakHareketli.map((q) => {
          const u = kis(q.u * (1 + gur * this.#normal()), 0, MENZIL), s = q.u > 1e-6 ? u / q.u : 1;
          return { o: q.o, u, n: [x + (q.n[0] - x) * s, y + (q.n[1] - y) * s, z + (q.n[2] - z) * s], v: q.v };
        });
      }
      const movers = [...yakinlar.filter((q) => Math.hypot(...q.v) > 0.3), ...uzakHareketli];
      const all = [...yakinlar.filter((q) => Math.hypot(...q.v) <= 0.3), ...movers].sort((a, b) => a.u - b.u);
      yakinlar = all.slice(0, YAKIN);
      uzakHareketli = all.slice(YAKIN).filter((q) => Math.hypot(...q.v) > 0.3);
    }

    // 5. g[12..235], yakinlar sirasi ve enYakin bozulmus degerlerden yeniden yazilir
    if (bozuldu) {
      yakinlar.sort((a, b) => a.u - b.u);
      if (yakinlar.length > YAKIN) yakinlar.length = YAKIN;
      let i = 12;
      for (let n = 0; n < ISIN; n++) g[i++] = 1 - isin[n] / MENZIL;
      const cev = (a, b) => [co * a + si * b, -si * a + co * b];
      for (let n = 0; n < YAKIN; n++) {
        const q = yakinlar[n];
        if (!q) { g.fill(0, i, i + 7); i += 7; continue; }
        const [a, b] = cev(q.n[0] - x, q.n[1] - y), [e, f] = cev(q.v[0] - d.v[0], q.v[1] - d.v[1]);
        g[i++] = a / MENZIL; g[i++] = b / MENZIL; g[i++] = (q.n[2] - z) / MENZIL;
        g[i++] = 1 - q.u / MENZIL;
        g[i++] = e / VMAX; g[i++] = f / VMAX; g[i++] = (q.v[2] - d.v[2]) / VZMAX;
      }
      enYakin = Math.min(z, yakinlar[0] ? yakinlar[0].u : MENZIL);
    }

    // 6. Gecikme: isin, yakinlar, g[12..], p ve olcumPsi eski karardan; g[0..11] ve psi guncel
    const p = [x, y, z];
    if (k.gecikme) {
      this.#gecmis.push({ gArka: g.slice(12), isin, yakinlar, uzakHareketli, enYakin, p, psi });
      if (this.#gecmis.length > k.gecikme + 1) this.#gecmis.shift();
      const eski = this.#gecmis[0];
      g.set(eski.gArka, 12);
      return { g, isin: eski.isin, psi, olcumPsi: eski.psi, yakinlar: eski.yakinlar, uzakHareketli: eski.uzakHareketli, enYakin: eski.enYakin, p: [...eski.p], yas: this.#gecmis.length - 1 };
    }
    return { g, isin, psi, olcumPsi: psi, yakinlar, uzakHareketli, enYakin, p };
  }
}
