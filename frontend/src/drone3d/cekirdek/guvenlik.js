// Guvenlik katmani: agdan bagimsiz duz hesap. Her kararda "bu komutu biraz uygulayip tam fren yapsam carpmadan durur muyum?"
// diye sorar; hayirsa agin istegine en yakin guvenli komutu secer. Yalniz sensorun gordugunu bilir.
import { YONLER, AZ, EL, VMAX } from './sensor.js';
import { YARICAP, KARAR_DT, ARAC } from './ucus.js';
import { kutuEnYakin } from './geometri.js';

const PAY = 0.4, KAYAR = 0.8, DT = 0.05, SURE = 4.5, HAFIZA = 0.5, UZAK = 30, ZMIN = 2, BAG = 6, TEMKIN = 0.8, BAK = 2, GOVDE = 0.6; // GOVDE: hareketlinin sayilan yaricapi; sensor yalniz one bakan yuzeyini verir, yanindan gecerken govdesi de yer kaplar (m). UZAK, SURE: yuklu drone 12 m/s'den ~27 m'de, 3.5 sn'de durur. BAK: daha uzaktaki engelin boslugu hesaplanmaz (m). KAYAR: GPS yokken drone durdum sanirken suruklenir; bu paydan yakinsa etkin uzaklasir
const ADAY = [[0, 0, 3], [0, 0, -3]];
for (let i = 0; i < 16; i++) { const x = Math.cos((i * Math.PI) / 8), y = Math.sin((i * Math.PI) / 8); for (const [h, z] of [[3, 0], [6, 0], [10, 0], [6, 2.5], [6, -2.5]]) ADAY.push([x * h, y * h, z]); }

// Yuklu drone, bos drone'un 12 m/s'deki fren mesafesini asmayacak hizda ucar: v*tau + v^2/(2a) = D
const fren = ({ tau, amax }, v) => v * tau + (v * v) / (2 * TEMKIN * amax);
export const hizSiniri = (arac) => { const a = TEMKIN * arac.amax, t = a * arac.tau; return arac.vmax ?? Math.min(VMAX, Math.sqrt(t * t + 2 * a * fren(ARAC, VMAX)) - t); };

export class Guvenlik {
  constructor() { this.sifirla(); }
  sifirla() { this.verilen = []; this.hafiza = []; this.saat = 0; this.binalar = []; }

  // gozlem: { isin, psi, yakinlar, p?, harita?, kay?, dikey?, kayar? }, dikey: kalkis/inis, zemin engel sayilmaz, p: olcumun alindigi konum, harita: bilinen kutular, kay: GPS'in sandigi yer - gercek. arac: { tau, amax, azmax, vmax?, tauz? (dikey tau), gecikme? (olu zaman, sn), inis? (en cok alcalma, m/s) }
  // mudahale: 0 dokunmadi, 1 guvenli bir komut secti, 2 hicbiri guvenli degil, boslugu en buyuk olani secti
  denetle(gozlem, d, vk, arac) {
    const r = this.#sec(gozlem, d, vk, arac); this.verilen = [...this.verilen, r.vk].slice(-10); return r;
  }
  // Olu zaman: verilmis ama henuz etki etmemis komutlari uygula; yeni komut ancak o andan sonra ise yarar
  #ilerle(d, { tau, tauz = tau, amax, azmax, gecikme = 0, inis = 9 }) {
    const n = Math.round(gecikme / KARAR_DT), p = [...d.p], v = [...d.v]; this.t0 = n * KARAR_DT; if (!n) return d;
    for (const u of [...Array(n).fill([0, 0, 0]), ...this.verilen].slice(-n)) {
      let ax = (u[0] - v[0]) / tau, ay = (u[1] - v[1]) / tau; const h = Math.hypot(ax, ay); if (h > amax) { ax *= amax / h; ay *= amax / h; }
      v[0] += ax * KARAR_DT; v[1] += ay * KARAR_DT; v[2] += Math.max(-azmax, Math.min(azmax, (Math.max(-inis, u[2]) - v[2]) / tauz)) * KARAR_DT;
      for (let i = 0; i < 3; i++) p[i] += v[i] * KARAR_DT;
    }
    this.simdi = Math.min(this.simdi, this.#bosluk(p, this.t0, this.sabit)); return { p, v };
  }
  #sec(gozlem, d, vk, arac) {
    this.#engeller(gozlem, d.p); const h = Math.hypot(vk[0], vk[1]), m = hizSiniri({ ...arac, amax: Math.max(0.3 * arac.amax, arac.amax - Math.hypot(...(this.w || [0, 0])) / TEMKIN) }); if (h > m + 1e-6) vk = [(vk[0] * m) / h, (vk[1] * m) / h, vk[2]];
    d = this.#ilerle(d, arac); const ilk = this.#dene(d, vk, arac); if (ilk.ok) return { vk, mudahale: 0, bosluk: ilk.bosluk };
    const fark = (a) => Math.hypot(a[0] - vk[0], a[1] - vk[1], a[2] - vk[2]); let enIyi = null, en = -Infinity;
    for (const a of [...[0.75, 0.5, 0.25, 0].map((s) => vk.map((v) => v * s)), ...ADAY].sort((a, b) => fark(a) - fark(b))) { // agin istegine en yakindan basla
      const { ok, bosluk } = this.#dene(d, a, arac, en); if (ok) return { vk: [...a], mudahale: 1, bosluk };
      if (bosluk > en) { en = bosluk; enIyi = a; }
    }
    return { vk: [...enIyi], mudahale: 2, bosluk: en };
  }

  // sabit: isin uclari (yarim sn hatirlanir: kayip isina karsi), duzlem: en yakin yuzeyler, hareket: sabit hizla ilerleyenler
  #engeller({ isin, psi, yakinlar, uzakHareketli = [], p: b, harita, kay = [0, 0, 0], dikey = false, kayar = false }, p) {
    b ??= p; this.kay = kay; this.dikey = dikey; this.kayar = kayar;
    // binalar haritadan da bilinir: isinlar arasi 25 derece, yakindan gecilen catinin ilerisi ve kor yon gorunmez
    this.binalar = harita ? harita.filter(({ k, tur }) => tur === 'bina' && Math.hypot(k[0] - p[0], k[1] - p[1]) < UZAK + Math.hypot(k[3], k[4]) && kutuEnYakin(k, p[0] + kay[0], p[1] + kay[1], p[2] + kay[2], [0, 0, 0]) < UZAK) : [];
    this.saat += KARAR_DT; const co = Math.cos(psi), si = Math.sin(psi), yakin = (q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < UZAK;
    this.hareket = []; this.duzlem = [];
    for (const { n, v } of [...yakinlar, ...uzakHareketli]) if (yakin(n)) {
      if (Math.hypot(...v) > 0.3) { const y = n.map((q, i) => q - b[i]), m = Math.hypot(...y) || 1; this.hareket.push({ n, v, c: n.map((q, i) => q + (y[i] / m) * GOVDE) }); continue; }
      const y = [0, 1, 2].map((i) => p[i] - n[i]), u = Math.hypot(...y); this.duzlem.push({ n, y: u > 0.05 ? y.map((q) => q / u) : null });
    }
    this.hafiza = this.hafiza.filter((l) => this.saat - l.t < HAFIZA);
    const uc = YONLER.map(([x, y, z], i) => { const t = isin[i]; if (t >= 29.9) return null; const q = [b[0] + t * (co * x - si * y), b[1] + t * (si * x + co * y), b[2] + t * z];
      return yakin(q) && !(dikey && q[2] < 1) && !this.hareket.some(({ n }) => Math.hypot(n[0] - q[0], n[1] - q[1], n[2] - q[2]) < 2) ? q : null; }); // hareketlinin izi kalmasin
    const l = uc.filter(Boolean), bagla = (q, w) => { // komsu iki isinin ucu arasi yuzey sayilir: arkasi zaten gorulmuyor
      if (!q || !w) return; const u = Math.hypot(w[0] - q[0], w[1] - q[1], w[2] - q[2]); if (u > BAG) return;
      for (let k = 1, m = Math.ceil(u / 0.7); k < m; k++) l.push(q.map((v, i) => v + ((w[i] - v) * k) / m));
    };
    for (let e = 0; e < EL.length; e++) for (let a = 0; a < AZ; a++) { bagla(uc[e * AZ + a], uc[e * AZ + ((a + 1) % AZ)]); if (e) bagla(uc[e * AZ + a], uc[(e - 1) * AZ + a]); }
    this.hafiza.push({ t: this.saat, l }); const m = new Map(); for (const h of this.hafiza) for (const q of h.l) m.set(`${Math.round(q[0] * 2)},${Math.round(q[1] * 2)},${Math.round(q[2] * 2)}`, q); this.sabit = [...m.values()]; // yarim metrelik gozde tek nokta
    this.simdi = this.#bosluk(p, 0, this.sabit);
  }
  // p noktasinda, t sn sonra drone yuzeyinden en yakin engele uzaklik
  #bosluk(p, t, sabit) {
    let u = BAK;
    for (const q of sabit) u = Math.min(u, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) - YARICAP);
    for (const { n, y } of this.duzlem) { // yuzeyi noktanin 1.5 m cevresinde duzlem say: isinlarin arasina sizilmasin
      const x = p[0] - n[0], w = p[1] - n[1], z = p[2] - n[2], m = Math.hypot(x, w, z), dik = y ? x * y[0] + w * y[1] + z * y[2] : m;
      u = Math.min(u, (m * m - dik * dik < 2.25 ? dik : m) - YARICAP);
    }
    for (const { k } of this.binalar) u = Math.min(u, kutuEnYakin(k, p[0] + this.kay[0], p[1] + this.kay[1], p[2] + this.kay[2], [0, 0, 0]) - YARICAP);
    for (const { c, v } of this.hareket) u = Math.min(u, Math.hypot(c[0] + v[0] * t - p[0], c[1] + v[1] * t - p[1], c[2] + v[2] * t - p[2]) - GOVDE - YARICAP);
    return u;
  }
  #dene(d, vk, arac, en = -1) { const a = this.#ucur(d, vk, arac, 0.1, en); if (a.ok) return a; const b = this.#ucur(d, vk, arac, 0.8, Math.max(en, a.bosluk)); return b.ok || b.bosluk > a.bosluk ? b : a; }
  // Komutu `uygula` sn surdur (hizlanirken tam guc say), sonra tam fren (yavaslarken gucun %80'i). fizik() ile ayni model.
  #ucur(d, vk, { tau, tauz = tau, amax, azmax, inis = 9 }, uygula, en0) { // en0: bundan kotu cikan planin gerisi hesaplanmaz
    const [wx, wy] = this.w || [0, 0], p = [...d.p], v = [...d.v], iz = []; let en = [...p], ek = [...p];
    for (let t = DT; t < SURE; t += DT) {
      const it = t <= uygula + 1e-6, g = it ? 1 : TEMKIN; let ax = ((it ? vk[0] : 0) - v[0]) / tau - wx, ay = ((it ? vk[1] : 0) - v[1]) / tau - wy; const az = ((it ? Math.max(-inis, vk[2]) : 0) - v[2]) / tauz, h = Math.hypot(ax, ay);
      if (h > amax * g) { ax *= (amax * g) / h; ay *= (amax * g) / h; }
      v[0] += (ax + wx) * DT; v[1] += (ay + wy) * DT; v[2] += Math.max(-azmax * g, Math.min(azmax * g, az)) * DT;
      for (let i = 0; i < 3; i++) { p[i] += v[i] * DT; en[i] = Math.min(en[i], p[i]); ek[i] = Math.max(ek[i], p[i]); }
      iz.push([p[0], p[1], p[2], t + this.t0]); if (!it && !this.hareket.length && Math.hypot(...v) < 0.1) break;
    }
    const M = BAK + YARICAP, sabit = this.sabit.filter((q) => q[0] > en[0] - M && q[0] < ek[0] + M && q[1] > en[1] - M && q[1] < ek[1] + M && q[2] > en[2] - M && q[2] < ek[2] + M);
    const sinir = this.kayar ? KAYAR : Math.min(PAY, this.simdi); let bosluk = BAK; // zaten payin icindeyse daha da yaklasmamak yeter
    for (const q of iz) { bosluk = Math.min(bosluk, this.#bosluk(q, q[3], sabit)); const taban = this.dikey ? 0 : ZMIN; if (q[2] < taban && vk[2] < 0) bosluk = Math.min(bosluk, q[2] - taban); if (bosluk < sinir && bosluk <= en0) break; }
    return { ok: bosluk >= sinir, bosluk };
  }
}
