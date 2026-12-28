// Bir ucusun tamami: rota -> sensor -> ag -> fizik. Ekrandan bagimsiz; site ve olcum araci ayni sinifi kullanir.
import { Harita, rotaIlerle, PED_Z, HAVUC } from './rota.js';
import { kutuEnYakin } from './geometri.js';
import { gozlemle, MENZIL, VMAX } from './sensor.js';
import { komut, fizik, ARAC, YARICAP, KARAR_DT, FIZIK_DT, ALT_ADIM } from './ucus.js';
import { TAVAN } from './sehir.js';
import { rastgele } from './rastgele.js';
import { Algi, KOSULLAR, yukArac, AKIS_MENZIL } from './ariza.js';
import { Guvenlik } from './guvenlik.js';
import { Esleme } from './esleme.js';

const YER = 0.35, PIL_KALAN = 20;
const ACIL_R = 40, ACIL_R_GPS = 15; // acil iniste yol disi yer bu uzakliga kadar aranir (m); GPS'siz drone duz ve kisa gider
export const BIRAK_Z = 6;

// Isaret 18 m'den 9 m yaricapta gorunur: 14 ve 28 m'lik halkalar arada bosluk birakmaz
const ARAMA = [[14, 8], [28, 12]].flatMap(([R, n]) => Array.from({ length: n }, (_, i) => [R * Math.cos((2 * Math.PI * i) / n), R * Math.sin((2 * Math.PI * i) / n)])), ARAMA_Z = 18, ARAMA_SURE = 100;

export class Simulasyon {
  // durum: 'bekliyor' | 'kalkiyor' | 'ucuyor' | 'iniyor' | 'vardi' | 'carpti' | 'yolYok'
  constructor(sehir, ag, { trafik = 10, ruzgar = 0, seed = 1, kus = 0, kosul = 'yok', guvenlik = false, akis = true, gpsDonus = true } = {}) {
    this.sehir = sehir; this.ag = ag; this.akis = akis; this.gpsDonus = gpsDonus; this.ev = null; this.bilinen = null; this.gpsiz = null; this.eslemeSay = 0; this.r = rastgele(seed * 31 + 7);
    this.harita = new Harita(sehir);
    this.ekler = [];                 // kullanicinin koydugu engeller (haritada yok)
    this.gorulen = new Set();        // ucarken sensorun gordugu haritasiz engeller
    this.dunya = { kutular: [...sehir.kutular], kureler: sehir.kureler, hareketli: [] };
    this.trafik = []; this.kuslar = [];
    this.durum = 'bekliyor'; this.rota = null; this.idx = 0; this.sure = 0; this.birikim = 0; this.saat = 0;
    this.d = { p: [0, 0, YER], v: [0, 0, 0], onceki: [0, 0, 0], psi: 0 }; this.dis = null;
    this.ivme = [0, 0, 0]; this.enYakinGecis = MENZIL; this.yol = 0; this.yenidenRota = 0;
    this.son = null;                 // son karar: { gozlem, cikti, komut, katmanlar, havuc, ms }
    this.dikeyAlt = 0; this.kargoYuk = 0; this.teslim = false; this.tohum = seed; this.kosulAyarla(kosul); this.guvenlikAyarla(guvenlik);
    this.ruzgarAyarla(ruzgar); this.trafikAyarla(trafik); this.kusAyarla(kus);
  }

  // kosul: ariza.js'deki bir ariza; algi bozulur, carpisma ise hep gercek dunyaya gore olculur
  kosulAyarla(ad) { this.kosul = KOSULLAR[ad]; this.algi = ad === 'yok' ? null : new Algi(this.kosul, rastgele(this.tohum * 17 + 5), rastgele(this.tohum * 43 + 3)); this.#yukUygula(); }
  yukAyarla(oran) { this.kargoYuk = Math.max(0, Math.min(1, Number(oran) || 0)); this.#yukUygula(); }
  #yukUygula() { const y = Math.max(this.kosul?.yuk || 0, this.kargoYuk); this.d.yuk = y; this.yukArac = yukArac(y); }
  get arac() {
    const base = this.algi?.arac || ARAC;
    if (!this.kargoYuk) return base;
    return { ...this.yukArac, vmax: base.vmax };
  }
  guvenlikAyarla(acik) { this.guvenlik = acik ? new Guvenlik() : null; }
  #ucur(vk) {
    if (this.dis) { this.dis.vk = [...vk]; return; }
    const { ruzgar: w, algi } = this, ruz = algi ? w.map((v, i) => v + algi.hamle[i]) : w;
    if (algi?.gpsYok) {
      if (algi.korYasi > 10) { this.ivme = fizik(this.d.p, this.d.v, [0, 0, -0.7], [ruz[0] + algi.sapma[0], ruz[1] + algi.sapma[1], ruz[2]], FIZIK_DT, { ...this.arac, amax: 0 }); return; }
      vk = vk.map((v, i) => v - algi.hizHata[i]);
    }
    // Bozucu gozlemcisi: olculen ivme - motorun verdigi ivme = ruzgar (0.5 sn suzgec); komut o kadar karsiya kaydirilir
    const a = this.arac, wt = ((this.guvenlik || this).w ??= [0, 0]), v0 = [...this.d.v];
    this.ivme = fizik(this.d.p, this.d.v, vk.map((v, i) => (i < 2 ? v - wt[i] * a.tau : v)), ruz, FIZIK_DT, a);
    for (let i = 0; i < 2; i++) wt[i] += (((this.d.v[i] - v0[i]) / FIZIK_DT - this.ivme[i] - wt[i]) * FIZIK_DT) / 0.5;
  }
  #kalanRuzgar() { const w = (this.guvenlik || this).w || [0, 0]; return this.ruzgar.map((v, i) => v - (w[i] || 0)); } // gozlemcinin karsilayamadigi kisim
  #sanilan() { return this.algi ? this.d.p.map((v, i) => v + this.algi.gpsHata[i] - (i < 2 ? this.gpsiz?.yer[i] || 0 : 0)) : this.d.p; } // drone'un kendini sandigi yer
  #sanilanD() { return this.algi?.gpsYok ? { ...this.d, v: this.d.v.map((v, i) => v + this.algi.hizHata[i] - (this.kayma?.hiz[i] || 0)) } : this.d; }
  #enYakinEngel() { // gercek dunyada
    const { p } = this.d; let u = p[2], o = null; const bak = (m, q) => { if (m < u) { u = m; o = q; } };
    for (const q of this.dunya.kutular) if (Math.abs(q.k[0] - p[0]) < 60 && Math.abs(q.k[1] - p[1]) < 60) bak(kutuEnYakin(q.k, ...p, [0, 0, 0]), q);
    for (const l of [this.dunya.kureler, this.dunya.hareketli]) for (const q of l) bak(Math.hypot(q.k[0] - p[0], q.k[1] - p[1], q.k[2] - p[2]) - q.k[3], q);
    return { u, o };
  }
  // Drone'un altindaki en yuksek yuzey: zemin (0) ya da cati
  yuzeyZ() {
    const [x, y, z] = this.d.p; let yuzey = 0;
    for (const { k } of this.dunya.kutular) {
      if (Math.abs(k[0] - x) >= 60 || Math.abs(k[1] - y) >= 60) continue;
      const ust = k[2] + k[5]; if (ust > z || ust <= yuzey) continue;
      const co = Math.cos(k[6]), si = Math.sin(k[6]), dx = x - k[0], dy = y - k[1];
      if (Math.abs(co * dx + si * dy) <= k[3] && Math.abs(-si * dx + co * dy) <= k[4]) yuzey = ust;
    }
    return yuzey;
  }
  // Pil arizasi: yolun ortasinda PIL_KALAN sn'lik enerji kalir. Guvenlik katmani hedefe yetmeyecekse en yakin inis noktasina doner.
  #pilTuket() {
    if (!this.kosul.pil || this.pilBitis === undefined) return;
    if (this.sure > this.pilBitis) { this.durum = 'carpti'; this.carpilan = 'pil'; }
    else if (this.guvenlik && !this.acil && this.teslim && ['iniyor', 'birakiyor'].includes(this.durum) && this.sure > this.pilBitis - PIL_KALAN) { this.acil = 'pil'; this.durum = 'iniyor'; }
    else if (this.guvenlik && !this.acil && this.durum === 'ucuyor' && this.sure > this.pilBitis - PIL_KALAN && (this.rota.length - this.idx) / 4 + 8 > this.pilBitis - this.sure) { this.acil = 'pil'; this.#rotala(this.harita.acilPed(this.d.p, ACIL_R), this.d.p); }
  }
  // Drone'un elindeki harita gercekten farkli olabilir: rota, guvenlik ve esleme bunu kullanir, carpisma gercek sehirle hesaplanir
  bilinenAyarla(kutular) { this.bilinen = kutular; this.harita = new Harita(this.#planSehri(), [...this.gorulen]); }
  #planSehri() { return this.bilinen ? Object.assign(Object.create(this.sehir), { kutular: this.bilinen }) : this.sehir; }
  // GPS kesilmesi: guvenlik aciksa ~10 sn icinde en yakin acik noktaya iner, GPS havada donerse goreve devam eder.
  #gpsKontrol() {
    const { d, algi } = this;
    if (this.gpsBitis !== undefined && !this.dis && this.sure > this.gpsBitis) { if (algi) algi.gpsYok = true; this.gpsBitis = undefined; }
    if (this.gpsiz && !algi?.gpsYok) { this.gpsiz = null; this.eslemeSay = 0; }
    if (algi?.gpsYok && this.gpsDonus && this.ev && this.akis && this.guvenlik && ['kalkiyor', 'ucuyor', 'iniyor', 'birakiyor'].includes(this.durum) && !this.gpsiz && this.acil !== 'gps') { this.gpsiz = new Esleme(this.bilinen || this.sehir.kutular); this.eslemeSay = 0; this.arama = null; this.isaretSon = -Infinity; }
    if (this.gpsiz && (this.gpsiz.belirsiz > 5 || this.gpsiz.uyusma < 0.2 || algi.korYasi > 3 || this.durum === 'yolYok' && d.p[2] > YER + 0.1)) return this.#gpsAcil();
    if (this.gpsiz) return;
    if (algi?.gpsYok && this.guvenlik && this.acil !== 'gps' && (['kalkiyor', 'ucuyor', 'iniyor', 'birakiyor'].includes(this.durum) || (this.durum === 'yolYok' && d.p[2] > YER + 0.1))) {
      return this.#gpsAcil();
    } else if (this.acil === 'gps' && !algi?.gpsYok && this.durum === 'iniyor' && d.p[2] > 3) {
      this.acil = this.kayma = null; this.durum = 'ucuyor'; this.alt = 0; this.dikeyAlt = 0; this.#rotala(this.asil, this.#sanilan());
    }
  }
  // Merkezde sanip isareti gormuyorsa yeri yanlistir: cevrede genisleyen halkalarla arar. Nokta ya da sure biterse acil iner
  #ara(pe) {
    this.arama ??= { ev: this.hedef, n: 0, basla: this.sure };
    while (this.arama.n < ARAMA.length && this.sure - this.arama.basla < ARAMA_SURE) {
      const [x, y] = ARAMA[this.arama.n++], rota = this.harita.rota(pe, [this.arama.ev[0] + x, this.arama.ev[1] + y, ARAMA_Z]); if (!rota) continue;
      this.hedef = rota.at(-1); this.rota = rota; this.idx = 0; this.deneme = 0; this.kontrol = { sure: this.sure, kalan: Infinity }; return true;
    }
    this.#gpsAcil(); return false;
  }
  #gpsAcil() {
    this.arama = null;
    const { d } = this, yer = [...(this.gpsiz?.yer || [0, 0])], pe = this.#sanilan();
    const p = this.durum === 'kalkiyor' ? this.bas : ['iniyor', 'birakiyor'].includes(this.durum) ? this.hedef : this.harita.acilPed([pe[0] + d.v[0] * 0.9, pe[1] + d.v[1] * 0.9, pe[2]], ACIL_R_GPS, true) || pe;
    this.asil = this.hedef; this.acil = 'gps'; this.kayma = { hiz: [0, 0], yer, uzak: new Map(), hizlar: [] }; this.gpsiz = null; this.hedef = p; this.rota = [pe, p, [p[0], p[1], YER]];
    this.idx = 0; this.durum = 'iniyor'; this.bekleme = 0; this.dikeyAlt = 0;
  }
  #esle(g) {
    if (!this.gpsiz || ++this.eslemeSay % 4) return; const p = g.p || this.d.p, gh = this.algi?.gpsHata || [0, 0, 0], z = this.d.p[2];
    // asagi bakan kamera merkezdeki desenli isareti gorur: 20 m'ye kadar, +-27 derece, hata yuksekligin %2'si. Haritadan guvenilirdir: gorulduyse 5 sn haritaya bakilmaz
    if (this.ev && z < 20 && Math.hypot(this.d.p[0] - this.ev[0], this.d.p[1] - this.ev[1]) < z / 2) { this.isaretSon = this.sure; this.gpsiz.isaret([0, 1].map((i) => gh[i] + (this.algi.akisR() - 0.5) * 0.04 * z)); }
    else if (!(this.sure - this.isaretSon < 5)) this.gpsiz.duzelt({ isin: g.isin, psi: g.olcumPsi ?? g.psi }, p.map((v, i) => v + gh[i]));
  }

  ruzgarAyarla(siddet) { // m/s^2
    const a = this.r.aralik(0, 2 * Math.PI);
    this.ruzgar = [Math.cos(a) * siddet, Math.sin(a) * siddet, 0];
  }

  trafikAyarla(n) {
    const h = this.trafik;
    h.length = Math.min(h.length, n);
    for (let dene = 0; h.length < n && dene < n * 8; dene++) {
      const nokta = () => { const p = this.harita.enYakinPed(this.r.aralik(-0.85, 0.85) * this.sehir.X, this.r.aralik(-0.85, 0.85) * this.sehir.Y); p[2] = 14 + 4 * this.r.tam(0, 5); return p; };
      const rota = this.harita.rota(nokta(), nokta());
      if (!rota || rota.length < 25) continue;
      const o = { rota, s: this.r.aralik(0, rota.length - 2), yon: 1, hiz: this.r.aralik(3, 8), k: [0, 0, 0, 0.6], v: [0, 0, 0] };
      this.#trafikYeri(o, 0); h.push(o);
    }
    this.dunya.hareketli = [...this.trafik, ...this.kuslar];
  }
  // 3-6'lik suruler bir rota boyunca gidip gelir; drone yaklasinca ondan uzaga, yukari ya da asagi kacarlar
  kusAyarla(n) {
    const l = this.kuslar, r = this.r, cinsler = this.sehir.bolge?.su.length ? ['marti', 'guvercin', 'karga'] : ['guvercin', 'karga'];
    l.length = Math.min(l.length, n);
    for (let dene = 0; l.length < n && dene < n * 4; dene++) {
      const nokta = () => { const p = this.harita.enYakinPed(r.aralik(-0.85, 0.85) * this.sehir.X, r.aralik(-0.85, 0.85) * this.sehir.Y); p[2] = 14 + 4 * r.tam(0, 4); return p; };
      const rota = this.harita.rota(nokta(), nokta()); if (!rota || rota.length < 25) continue;
      const cins = r.sec(cinsler), hiz = r.aralik(6, 9), s0 = r.aralik(0, rota.length - 2), yon = r() < 0.5 ? 1 : -1;
      for (let i = Math.min(n - l.length, r.tam(3, 6)); i > 0; i--) { const o = { rota, s: Math.max(0, s0 - i * r.aralik(0.5, 1.2)), yon, hiz, tur: 'kus', cins, faz: r(), kay: [r.aralik(-1.3, 1.3), r.aralik(-1.3, 1.3), r.aralik(-0.8, 1.2)], kac: 0, k: [0, 0, 0, 0.35], v: [0, 0, 0] }; this.#trafikYeri(o, 0); l.push(o); }
    }
    this.dunya.hareketli = [...this.trafik, ...this.kuslar];
  }
  #trafikYeri(o, dt) {
    o.s += (o.yon * o.hiz * dt) / 2;
    if (o.s >= o.rota.length - 1.01) { o.s = o.rota.length - 1.01; o.yon = -1; }
    if (o.s <= 0) { o.s = 0; o.yon = 1; }
    const i = Math.floor(o.s), t = o.s - i, a = o.rota[i], b = o.rota[i + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
    for (let q = 0; q < 3; q++) { o.k[q] = a[q] + (b[q] - a[q]) * t; o.v[q] = ((b[q] - a[q]) / L) * o.hiz * o.yon; }
    if (o.tur === 'kus') {
      const d = this.d.p, z = o.k[2] + o.kay[2] + o.kac, uz = Math.hypot(o.k[0] + o.kay[0] - d[0], o.k[1] + o.kay[1] - d[1], z - d[2]), hedef = uz < 9 && this.durum !== 'bekliyor' ? (d[2] > z + 0.5 ? -2.5 : 4) : 0, once = o.kac;
      o.kac += Math.max(-(hedef < 0 ? 4 : 1) * dt, Math.min(hedef > 0 ? 4 * dt : dt, hedef - o.kac)); const w = Math.sin(this.saat * 1.3 + o.faz * 6.28) * 0.3;
      o.k[0] += o.kay[0]; o.k[1] += o.kay[1]; o.k[2] += o.kay[2] + w + o.kac; if (dt) o.v[2] += (o.kac - once) / dt;
    }
  }

  // a, b: [x, y]; en yakin uygun kalkis/inis noktasina tasinir
  gorevBaslat(a, b, { teslim = false } = {}) {
    this.gpsiz = this.arama = null; this.eslemeSay = 0;
    this.gorulen.clear(); this.harita = new Harita(this.#planSehri());
    const A = this.harita.enYakinPed(a[0], a[1]);
    this.d = { p: [A[0], A[1], YER], v: [0, 0, 0], onceki: [0, 0, 0], psi: 0, yuk: Math.max(this.kosul.yuk || 0, this.kargoYuk) }; this.teslim = !!teslim; this.#yukUygula();
    this.bas = A; this.sure = 0; this.yol = 0; this.enYakinGecis = MENZIL; this.birikim = 0; this.yenidenRota = 0; this.deneme = 0; this.son = null; this.ivme = [0, 0, 0];
    this.durum = 'kalkiyor'; this.bekleme = this.dikeyAlt = 0; this.acil = this.asil = this.kayma = null; this.mudahaleSay = this.kararSay = 0; this.guvenlik?.sifirla();
    if (this.algi) { this.algi.gpsYok = false; this.algi.gpsYasi = this.algi.korYasi = 0; this.algi.akisVar = false; this.algi.hizHata = [0, 0, 0]; if (!this.kosul.gps) this.algi.gpsHata = [0, 0, 0]; }
    const oldu = this.#rotala(b, A); this.pilBitis = oldu && this.kosul.pil ? this.kosul.pil * (10 + this.rota.length / 4) + PIL_KALAN : undefined; // yol 8 m/s, nokta arasi 2 m
    this.gpsBitis = oldu && this.kosul.gpsKes ? rastgele(this.tohum * 41 + 9)() * (12 + this.rota.length / 4) : undefined;
    return oldu;
  }
  hedefDegistir(b) {
    if (this.durum === 'birakiyor') return false;
    if (this.acil === 'gps') { this.asil = this.harita.enYakinPed(b[0], b[1]); return true; }
    if (this.durum === 'iniyor') { this.bas = this.hedef; this.durum = 'kalkiyor'; this.bekleme = 0; }
    if (!['kalkiyor', 'ucuyor', 'yolYok'].includes(this.durum)) return this.gorevBaslat(this.d.p, b);
    return this.#rotala(b, this.#baslangic());
  }
  donus(b) {
    if (!['birakiyor', 'yolYok', 'ucuyor', 'kalkiyor', 'iniyor'].includes(this.durum)) return false;
    const hedef = this.harita.enYakinPed(b[0], b[1]); if (!hedef) return false;
    const pe = this.#sanilan();
    if (this.durum === 'ucuyor') {
      const rota = this.harita.rota(pe, hedef); if (!rota) return false;
      this.teslim = false; this.hedef = hedef; this.rota = rota; this.idx = 0; this.kontrol = { sure: this.sure, kalan: Infinity }; this.deneme = 0; return true;
    }
    const yakinda = Math.hypot(this.d.p[0] - this.hedef[0], this.d.p[1] - this.hedef[1]) < 2 && this.d.p[2] < PED_Z;
    if (!yakinda && !this.#dikeyde()) {
      this.deneme = 0;
      this.kontrol = { sure: this.sure, kalan: Infinity };
      const rota = this.harita.rota(pe, hedef); if (!rota) return false;
      this.teslim = false; this.hedef = hedef; this.rota = rota; this.idx = 0; this.durum = 'ucuyor'; this.alt = 0; this.bekleme = 0; return true;
    }
    if (yakinda) this.bas = this.hedef; // yoksa kalkis noktasindan yukseliyor: bas ayni kalir
    const bas = [this.bas[0], this.bas[1], PED_Z];
      const rota = this.harita.rota(pe, hedef); if (!rota) return false;
    this.deneme = 0; this.kontrol = { sure: this.sure, kalan: Infinity };
    this.teslim = false; this.hedef = hedef; this.rota = rota; this.idx = 0; this.durum = 'kalkiyor'; this.bekleme = 0; this.dikeyAlt = 0; return true;
  }
  // Acil indigi yerden kalkip b'ye gider
  devam(b, teslim) {
    if (this.durum !== 'vardi') return false;
    const bas = this.hedef, hedef = this.harita.enYakinPed(b[0], b[1]); if (!bas || !hedef) return false;
    const rota = this.harita.rota([bas[0], bas[1], PED_Z], hedef); if (!rota) return false;
    this.acil = null; this.teslim = !!teslim; this.bas = bas; this.hedef = hedef; this.rota = rota; this.idx = 0; this.durum = 'kalkiyor'; this.bekleme = 0; this.dikeyAlt = 0; this.deneme = 0; this.kontrol = { sure: this.sure, kalan: Infinity }; return true;
  }
  #dikeyde() { const { p } = this.d; return p[2] < PED_Z - 1 && Math.hypot(p[0] - this.bas[0], p[1] - this.bas[1]) < 2; }
  #baslangic() { return this.durum === 'kalkiyor' || this.#dikeyde() ? this.bas : this.d.p; }
  acilIn(neden) { // neden: 'ruzgar' ya da 'pil'
    if (this.acil) return;
    if (this.gpsiz) { this.#gpsAcil(); return; }
    if (this.durum === 'ucuyor') { this.acil = neden; const pe = this.#sanilan(); this.#rotala(this.harita.acilPed(pe, ACIL_R, false, neden === 'ruzgar' ? 3 : 0), pe); }
    else if (this.teslim && ['iniyor', 'birakiyor'].includes(this.durum)) { this.acil = neden; this.durum = 'iniyor'; }
  }
  #rotala(b, bas) {
    const B = this.harita.enYakinPed(b[0], b[1]);
    const rota = this.harita.rota(bas, B);
    if (!this.hedef || B.some((v, i) => v !== this.hedef[i])) this.deneme = 0;
    this.hedef = B;
    this.kontrol = { sure: this.sure, kalan: Infinity };
    if (!rota) { this.durum = 'yolYok'; this.rota = null; return false; }
    this.rota = rota; this.idx = 0;
    if (this.durum === 'yolYok') { this.durum = this.#dikeyde() ? 'kalkiyor' : 'ucuyor'; this.bekleme = 0; this.alt = 0; }
    return true;
  }

  engelEkle(x, y, z, [hx, hy, hz] = [3, 3, 3]) {
    const o = { k: [x, y, z, hx, hy, hz, this.r.aralik(0, 1.5)], tur: 'engel', bilinmeyen: true };
    this.ekler.push(o); this.dunya.kutular.push(o);
    return o;
  }
  engelleriSil() {
    this.ekler = []; this.deneme = 0;
    this.dunya.kutular = [...this.sehir.kutular];
    this.gorulen = new Set([...this.gorulen].filter((o) => o.tur !== 'engel'));
    this.harita = new Harita(this.#planSehri(), [...this.gorulen]);
    if (this.durum === 'yolYok') this.#rotala(this.hedef, this.#baslangic());
  }

  // gecen gercek sure (sn). Sekme arkaplandan donerse en fazla 0.1 sn ilerler.
  ilerlet(dt) {
    this.birikim += Math.min(dt, 0.1);
    while (this.birikim >= FIZIK_DT) { this.birikim -= FIZIK_DT; this.#adim(); }
  }
  #adim() {
    this.saat += FIZIK_DT;
    for (const o of this.dunya.hareketli) this.#trafikYeri(o, FIZIK_DT);
    this.algi?.ilerlet(FIZIK_DT, this.akis && !this.dis && this.algi.gpsYok ? this.d.p[2] - this.yuzeyZ() : undefined); if (this.gpsiz) this.gpsiz.ilerle(FIZIK_DT, this.d.p[2] - this.yuzeyZ()); this.#pilTuket(); this.#gpsKontrol();
    const { d } = this;
    if (this.durum === 'carpti' || this.durum === 'vardi') this.gpsiz = null;
    if (this.durum === 'kalkiyor' || this.durum === 'iniyor') return this.#dikey(this.durum === 'kalkiyor' ? 1 : -1);
    if (this.durum === 'birakiyor') return this.#dikey(0);
    if (this.durum === 'carpti') {
      if (d.p[2] > 0.2) { d.v[2] -= 9.8 * FIZIK_DT; d.p[2] = Math.max(0.2, d.p[2] + d.v[2] * FIZIK_DT); }
      return;
    }
    if (this.durum === 'yolYok') { this.vk = [0, 0, 0]; if (d.p[2] > YER + 0.1) this.#ucur(this.vk); return; }
    if (this.durum !== 'ucuyor') return;

    if (this.alt % ALT_ADIM === 0) { this.#karar(); if (this.durum !== 'ucuyor') return; }
    this.alt++;
    this.sure += FIZIK_DT;
    const x = [...d.p];
    this.#ucur(this.son.komut);
    this.yol += Math.hypot(d.p[0] - x[0], d.p[1] - x[1], d.p[2] - x[2]);
  }
  // Harita ya da yer yanlissa inis/kalkis sutunu gercekte bir duvarin dibinde kalir: guvenlik katmani noktaya yaklastirmaz, otopilot ortalanamadigi icin havada asili kalir.
  // 8 sn'de yarim metre yol alinmadiysa nokta, gorulen duvardan uzaga (duvar yoksa genisleyen halkada) kaydirilir. Acil inis iptal edilmez:
  // yakinda duvar yoksa (sert ruzgar ortalatmiyor) oldugu yere, gevsek ortalamayla iner; 4 denemede bir 8 m oteyi dener
  #takildi(yon) {
    const { d } = this;
    if (this.dik?.yon !== yon || Math.abs(this.sure - this.dik.son) > 0.1) this.dik = { yon, z: d.p[2], t: this.sure, n: 0 }; // yeni kalkis/inis
    const k = this.dik; k.son = this.sure;
    if ((d.p[2] - k.z) * yon > 0.5) { k.z = d.p[2]; k.t = this.sure; }
    if (this.sure - k.t < 8) return false;
    if (++k.n > 8 && !this.acil) { this.durum = 'yolYok'; this.rota = null; this.dikeyAlt = 0; return true; }
    let x = 0, y = 0; const { yakinlar = [], p = d.p } = this.gorus || {};
    for (const { u, n } of yakinlar) if (u < 3 && u > 0.05) { x += (p[0] - n[0]) / u ** 3; y += (p[1] - n[1]) / u ** 3; }
    const acil = this.acil && this.acil !== 'gps', halka = acil ? k.n % 4 === 0 : k.n > 3 || Math.hypot(x, y) < 0.1; let h = Math.hypot(x, y), R = 1.5;
    if (halka || h < 0.1) { const a = 2.4 * k.n; x = Math.cos(a); y = Math.sin(a); h = 1; R = !halka ? 0 : acil ? 8 : 4 + 2 * k.n; }
    const pe = this.#sanilan(), yer = this.kayma?.yer || [0, 0], q = [pe[0] - yer[0] + (R * x) / h, pe[1] - yer[1] + (R * y) / h, PED_Z];
    if (yon > 0) this.bas = q; else this.hedef = q;
    k.z = d.p[2]; k.t = this.sure; this.bekleme = 0; return false;
  }
  // Dikey kalkis/inis: ag degil, basit otomatik pilot. Yolu kapaliysa bekler, 10 sn acilmazsa vazgecer.
  #dikey(yon) {
    if (yon && this.#takildi(yon)) return;
    const { d } = this, q = yon > 0 ? this.bas : this.hedef, pe = this.#sanilan(), dx = q[0] - pe[0], dy = q[1] - pe[1], son = yon > 0 ? PED_Z : yon < 0 && (!this.teslim || this.acil) ? YER : BIRAK_Z, kalan = Math.abs(son - d.p[2]);
    this.sure += FIZIK_DT;
    let vk;
    if (yon < 0 && this.acil === 'gps') {
      const [ex, ey] = [dx + this.kayma.yer[0], dy + this.kayma.yer[1]], u = Math.hypot(ex, ey), s = Math.min(0.8, 6 / u), uzakta = u > 3 && d.p[2] < 6 && this.bekleme < 8; // 8 sn'de yaklasamadiysa oldugu yere iner
      if (uzakta) this.bekleme += FIZIK_DT;
      vk = [ex * s, ey * s, uzakta ? 0 : -Math.min(this.algi?.akisVar ? 3 : 4, 0.5 + kalan * 1.2)];
    } else {
      const yerde = yon > 0 && d.p[2] < YER + 0.05 && !this.dik.n; // yerdeki drone zaten kalkis noktasinda: GPS kaymissa ortalanmayi bekleme, dik kalk
      const pay = this.acil && this.dik.n ? 3 : 1, ortali = yerde || Math.hypot(dx, dy) < 0.6 * pay && Math.hypot(d.v[0], d.v[1]) < pay;
      const sutun = (k, r) => { // engel gidis yonunde ve yatayda drone'a yakin mi
        const z = (k[2] - d.p[2]) * yon - (r ? r : k[5]), u = r ? Math.hypot(k[0] - d.p[0], k[1] - d.p[1]) - r : kutuEnYakin(k, d.p[0], d.p[1], k[2], [0, 0, 0]);
        return u < 1.5 && z < 4 && (k[2] - d.p[2]) * yon > 0;
      };
      const kapali = this.dunya.kutular.some((o) => o.bilinmeyen && Math.abs(o.k[0] - d.p[0]) < 60 && Math.abs(o.k[1] - d.p[1]) < 60 && sutun(o.k)) || this.dunya.hareketli.some((o) => sutun(o.k, o.k[3]));
      this.bekleme = kapali ? this.bekleme + FIZIK_DT : 0; if (kapali) this.dik.t = this.sure;
      if (this.bekleme > 10) { this.durum = 'yolYok'; this.rota = null; this.dikeyAlt = 0; return; }
      const hiz = kapali || !ortali ? 0 : Math.min(4, 0.5 + kalan * 1.2), sin = (v) => Math.max(-3, Math.min(3, v * 1.5));
      const hold = Math.max(-2, Math.min(2, 1.2 * (son - d.p[2]) - 0.8 * d.v[2]));
      vk = [yerde ? 0 : sin(dx), yerde ? 0 : sin(dy), yon === 0 ? hold : yon * hiz];
    }
    if (this.guvenlik) vk = this.#dikeyDenetle(vk, q);
    d.onceki = [0, 0, 0]; this.#ucur(this.kayma ? [vk[0] + this.kayma.hiz[0], vk[1] + this.kayma.hiz[1], vk[2]] : vk);
    for (const o of this.dunya.hareketli) if (Math.hypot(...[0, 1, 2].map((a) => o.k[a] - d.p[a])) < o.k[3] + YARICAP) { this.durum = 'carpti'; this.carpilan = o.tur || 'drone'; return; }
    const v = this.dunya.kutular.find((o) => Math.abs(o.k[0] - d.p[0]) < 60 && Math.abs(o.k[1] - d.p[1]) < 60 && kutuEnYakin(o.k, ...d.p, [0, 0, 0]) < YARICAP) || this.dunya.kureler.find((o) => Math.hypot(o.k[0] - d.p[0], o.k[1] - d.p[1], o.k[2] - d.p[2]) < o.k[3] + YARICAP);
    if (v) { this.durum = 'carpti'; this.gpsiz = null; this.carpilan = v.tur; return; }
    if (yon > 0 && d.p[2] >= PED_Z - 0.3) { this.durum = 'ucuyor'; this.alt = this.dikeyAlt = 0; this.kontrol = { sure: this.sure, kalan: Infinity }; }
    if (yon < 0 && this.teslim && !this.acil && d.p[2] <= BIRAK_Z + 0.3) this.durum = 'birakiyor';
    if (yon < 0 && d.p[2] <= YER + 0.03) { d.p[2] = YER; d.v = [0, 0, 0]; this.ivme = [0, 0, 0]; this.durum = 'vardi'; this.gpsiz = null; }
  }
  // Kalkis/iniste de saniyede 20 kez: yandan gelen drone, kus ya da engelden kacar, sonra kendiliginden noktanin ustune doner
  #dikeyDenetle(vk, q) {
    if (this.dikeyAlt++ % ALT_ADIM) return this.dikeyVk;
    const { d } = this, yer = this.gpsiz?.yer || [0, 0], qq = q.map((v, i) => v + (i < 2 ? yer[i] : 0)), g = this.algi ? this.algi.gor(this.dunya, d, qq, qq) : gozlemle(this.dunya, d, qq, qq);
    this.gorus = g; this.#esle(g);
    if (this.kayma) this.#kaymaOlc(g);
    return (this.dikeyVk = this.guvenlik.denetle({ ...g, psi: g.olcumPsi ?? g.psi, harita: this.bilinen || this.sehir.kutular, kay: this.gpsiz ? this.algi.gpsHata.map((v, i) => v - (i < 2 ? this.gpsiz.yer[i] : 0)) : this.kayma ? this.algi.gpsHata.map((v, i) => v - (this.kayma.yer[i] || 0)) : this.algi?.gpsHata, dikey: true, kayar: this.algi?.gpsYok }, this.#sanilanD(), vk, this.arac).vk);
  }
  // GPS'siz hiz tahmini saniyede ~0.3 m/s bozulur. Duran yuzeylere uzakligin degisim hizi gercek hizi verir: aradaki fark kaymadir. Olcum gurultulu: her yuzeyin uzakligi suzulerek izlenir (alfa-beta suzgeci), yakin yuzey daha cok sayilir
  // Olcum gecikmeliyse (yas: kac karar eski) alindigi andaki hiz ve konumla karsilastirilir: yoksa fren sahte kayma gibi gorunur
  #kaymaOlc({ yakinlar, p = this.d.p, yas = 0 }) {
    const { d, kayma: k } = this, uzak = new Map();
    k.hizlar = [...k.hizlar, d.v.map((q, i) => q + this.algi.hizHata[i])].slice(-10); const h = k.hizlar.at(-1 - yas) ?? k.hizlar[0];
    for (const { o, u, n, v } of yakinlar) {
      if (u < 0.05 || Math.hypot(...v) > 0.3) continue;
      const y = [0, 1, 2].map((i) => (p[i] - n[i]) / u), once = k.uzak.get(o); if (once === undefined) { uzak.set(o, u); continue; }
      const bek = once + KARAR_DT * y.reduce((t, a, i) => t + a * (h[i] - (k.hiz[i] || 0)), 0), fark = bek - u, a = Math.max(0.03, Math.min(0.5, 1 / u)); uzak.set(o, bek - a * fark);
      for (let i = 0; i < 2; i++) k.hiz[i] += (((a * a) / (2 - a)) * y[i] * fark) / KARAR_DT;
    }
    k.uzak = uzak; for (let i = 0; i < 2; i++) k.yer[i] += k.hiz[i] * KARAR_DT;
  }
  #karar() {
    const { d } = this, pe = this.#sanilan();
    const gorunur = this.sure - this.isaretSon < 2;
    if (this.arama && (gorunur || !this.gpsiz)) { const { ev } = this.arama; this.arama = null; if (!this.#rotala(ev, pe)) return; }
    let iz = rotaIlerle(this.rota, this.idx, pe);
    this.idx = iz.idx;
    const kalan = (this.rota.length - 1 - this.idx) * 2;
    // rotadan koptu veya 7 sn ilerleyemedi: gordugu engelleri haritaya ekleyip yeniden rota cikar
    if (kalan < this.kontrol.kalan - 3) this.kontrol = { sure: this.sure, kalan };
    if (iz.sapma > 25 || this.sure - this.kontrol.sure > 7) {
      this.harita = new Harita(this.#planSehri(), [...this.gorulen]);
      this.yenidenRota++;
      if (this.arama) { if (!this.#ara(pe)) return; }
      else if (++this.deneme > 6) { this.durum = 'yolYok'; this.rota = null; return; } // ayni hedefe 6 yeni rota da ise yaramadi
      else if (!this.#rotala(this.hedef, pe)) return;
      iz = rotaIlerle(this.rota, 0, pe);
    }
    const t0 = performance.now();
    const yer = this.gpsiz?.yer || [0, 0], havuc = iz.havuc.map((v, i) => v + (i < 2 ? yer[i] : 0)), hedef = this.hedef.map((v, i) => v + (i < 2 ? yer[i] : 0));
    const gozlem = this.algi ? this.algi.gor(this.dunya, d, havuc, hedef) : gozlemle(this.dunya, d, havuc, hedef);
    this.#esle(gozlem);
    const katmanlar = [];
    const cikti = this.ag.karar(gozlem.g, katmanlar);
    const ms = performance.now() - t0;
    for (const q of gozlem.yakinlar) if (q.o.bilinmeyen) this.gorulen.add(q.o);
    d.psi = gozlem.psi;
    let vk = komut(cikti, d.psi); const agKomut = vk; let mudahale = 0; this.kararSay++;
    if (this.guvenlik) { ({ vk, mudahale } = this.guvenlik.denetle({ ...gozlem, psi: gozlem.olcumPsi ?? gozlem.psi, harita: this.bilinen || this.sehir.kutular, kay: this.gpsiz ? this.algi.gpsHata.map((v, i) => v - (i < 2 ? this.gpsiz.yer[i] : 0)) : this.algi?.gpsHata }, this.#sanilanD(), vk, this.arac)); if (mudahale) this.mudahaleSay++; }
    d.onceki = vk;
    this.son = { gozlem, cikti, komut: vk, agKomut, mudahale, katmanlar, havuc: iz.havuc, ms };
    const yakin = this.#enYakinEngel();
    this.enYakinGecis = Math.min(this.enYakinGecis, yakin.u - YARICAP);
    if (yakin.u < YARICAP) { this.durum = 'carpti'; this.carpilan = yakin.o ? yakin.o.tur || 'drone' : 'yer'; return; }
    const u = Math.hypot(...pe.map((v, i) => v - this.hedef[i])), evde = this.gpsiz && Math.hypot(this.hedef[0] - this.ev[0], this.hedef[1] - this.ev[1]) < 4;
    if (this.arama ? u < 5 : evde && !gorunur && u < 2.5) { this.#ara(pe); return; }
    if (u < 2.5 && Math.hypot(...d.v) < 4) { this.durum = 'iniyor'; this.bekleme = 0; }
  }

  // Agin kendi kararlariyla onumuzdeki n karar adimini hayalde ucurur (gercek ucusu etkilemez)
  tahmin(n = 40) {
    if (this.durum !== 'ucuyor' || !this.son) return [];
    const d = { p: [...this.d.p], v: [...this.d.v], onceki: [...this.d.onceki], psi: this.d.psi, yuk: this.d.yuk };
    const har = this.#yakindakiTrafik();
    const dunya = this.#yakinDunya(har);
    let idx = this.idx;
    const iz = [[...d.p]];
    for (let i = 0; i < n; i++) {
      const q = rotaIlerle(this.rota, idx, d.p); idx = q.idx;
      const g = gozlemle(dunya, d, q.havuc, this.hedef);
      d.psi = g.psi;
      const vk = komut(this.ag.karar(g.g), d.psi);
      d.onceki = vk;
      for (let a = 0; a < ALT_ADIM; a++) fizik(d.p, d.v, vk, this.#kalanRuzgar(), FIZIK_DT, this.arac);
      for (const o of har) for (let a = 0; a < 3; a++) o.k[a] += o.v[a] * KARAR_DT;
      iz.push([...d.p]);
      if (g.enYakin < YARICAP) break;
    }
    return iz;
  }
  // Her yone 0.6 sn gitseydi: yolda kazanilan odul + agin oradan sonrasi icin deger tahmini (yatay yelpaze + yukari/asagi).
  // Odul terimleri egitim/ortam.py ile ayni: ilerleme 0.3/m, engele yakinlik cezasi.
  secenekler(n = 16) {
    if (this.durum !== 'ucuyor' || !this.son) return [];
    const har = this.#yakindakiTrafik(), dunya = this.#yakinDunya(har), sonuc = [];
    const kalan = (iz, p) => Math.hypot(...iz.havuc.map((v, q) => v - p[q])) + Math.max(0, this.rota.length - 1 - iz.idx - HAVUC) * 2;
    const bas = kalan(rotaIlerle(this.rota, this.idx, this.d.p), this.d.p);
    const hiz = Math.max(5, Math.min(VMAX, Math.hypot(...this.d.v)));
    for (let i = 0; i < n + 2; i++) {
      const a = this.d.psi + (i * 2 * Math.PI) / n;
      const yon = i < n ? [Math.cos(a), Math.sin(a), 0] : [0, 0, i === n ? 1 : -1];
      const vk = yon.map((v, q) => v * (q === 2 ? 5 : hiz));
      const d = { p: [...this.d.p], v: [...this.d.v], onceki: vk, psi: this.d.psi, yuk: this.d.yuk };
      let enYakin = MENZIL, g, iz, ceza = 0;
      for (let s = 0; s < 3; s++) {
        for (let q = 0; q < 12; q++) fizik(d.p, d.v, vk, this.#kalanRuzgar(), FIZIK_DT, this.arac);
        g = gozlemle({ ...dunya, hareketli: har.map((o) => ({ ...o, k: [0, 1, 2].map((c) => o.k[c] + o.v[c] * 0.2 * (s + 1)).concat(o.k[3]) })) }, d, (iz = rotaIlerle(this.rota, this.idx, d.p)).havuc, this.hedef);
        enYakin = Math.min(enYakin, g.enYakin); ceza += 1.6 * Math.max(0, 2 - (g.enYakin - YARICAP)) ** 2; // adim basi 0.4 x 4 karar
      }
      sonuc.push({ yon, deger: 0.3 * (bas - kalan(iz, d.p)) - ceza + 0.99 ** 12 * this.ag.deger(g.g), carpar: enYakin < YARICAP });
    }
    return sonuc;
  }
  #yakindakiTrafik() { return this.dunya.hareketli.filter((o) => Math.hypot(o.k[0] - this.d.p[0], o.k[1] - this.d.p[1]) < 60).map((o) => ({ k: [...o.k], v: [...o.v] })); }
  #yakinDunya(hareketli) {
    const [x, y] = this.d.p, R = 60;
    return {
      kutular: this.dunya.kutular.filter((o) => Math.hypot(o.k[0] - x, o.k[1] - y) < R + Math.hypot(o.k[3], o.k[4])),
      kureler: this.dunya.kureler.filter((o) => Math.hypot(o.k[0] - x, o.k[1] - y) < R), hareketli,
    };
  }
  // Su anki hizla devam ederse carpismaya kalan sure (sn), yoksa null
  carpismayaKalan() {
    const q = this.son?.gozlem; if (!q || this.durum !== 'ucuyor') return null;
    let en = Infinity;
    for (const o of q.yakinlar) {
      const r = [0, 1, 2].map((i) => o.n[i] - this.d.p[i]), v = [0, 1, 2].map((i) => this.d.v[i] - o.v[i]);
      const hiz2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2; if (hiz2 < 0.25) continue;
      const t = (r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) / hiz2; if (t <= 0) continue;
      if (Math.hypot(...r.map((c, i) => c - v[i] * t)) < YARICAP + 0.6) en = Math.min(en, t);
    }
    return en < 10 ? en : null;
  }
}
