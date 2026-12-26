import { rastgele } from './rastgele.js';
import { kutuEnYakin } from './geometri.js';

export const PAKETLER = { kucuk: { ad: 'Küçük', kg: 0.5 }, orta: { ad: 'Orta', kg: 1 }, buyuk: { ad: 'Büyük', kg: 2 } };
const BOY_Z = { kucuk: 0.11, orta: 0.15, buyuk: 0.20 };
const UZAK = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const YER = 0.35;

// Varsayilan merkez: ortaya en yakin, yoldan, agactan ve duvardan uzak acik yer (ped ve sundurma sigsin)
function merkezSec(sim) {
  const { sehir, harita } = sim, yollar = sehir.bolge?.yollar || [], aday = [];
  for (let x = harita.x0; x <= 200; x += 4) for (let y = harita.y0; y <= 200; y += 4) if (x >= -200 && y >= -200) aday.push([x, y]); // ped izgarasi
  aday.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const yolda = ([x, y]) => yollar.some(({ p, w }) => p.some((b, i) => {
    if (!i) return false;
    const a = p[i - 1], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y) < w / 2 + 6;
  }));
  const dar = ([x, y]) => (sehir.agaclar || []).some((a) => Math.hypot(a.x - x, a.y - y) < a.r + 5.5) || sehir.kutular.some(({ k }) => Math.abs(k[0] - x) < 90 && Math.abs(k[1] - y) < 90 && kutuEnYakin(k, x, y, 1.5, [0, 0, 0]) < 5.5);
  for (const a of aday) if (!yolda(a) && !dar(a)) { const p = harita.enYakinPed(...a); if (p && UZAK(p, a) < 0.5 && harita.rota(p, harita.enYakinPed(0, 0))) return a; }
  return [0, 0];
}

export class Kargo {
  constructor(sim, { merkez = merkezSec(sim), seed = 1 } = {}) {
    this.sim = sim; this.r = rastgele(seed); this.saat = 0; this.siparisler = []; this.birakilan = [];
    this.aktif = null; this.drone = 'bos'; this.pil = 1; this.kalanSure = null; this.ip = 0; this.ipUcu = null; this.paket = null;
    this.merkezAyarla(merkez);
    this.sim.ev = [...this.merkez];
    this.#parkEt();
    this.sim.durum = 'bekliyor'; this.sim.yukAyarla(0);
  }
  #parkEt() { this.sim.d = { p: [...this.merkez, YER], v: [0, 0, 0], onceki: [0, 0, 0], psi: 0, yuk: 0 }; }
  merkezAyarla(p) {
    if (this.drone && (this.drone !== 'bos' || this.siparisler.some((q) => q.durum === 'sirada'))) return false;
    const pad = this.sim.harita.enYakinPed(p[0], p[1]); if (!pad) return false;
    this.merkez = [pad[0], pad[1]];
    this.sim.ev = [...this.merkez];
    if (this.sim.d) this.sim.d.p = [...this.merkez, YER];
    return true;
  }
  siparisVer(p, boy = 'orta') {
    if (this.siparisler.filter((q) => q.durum === 'sirada').length >= 20) return { hata: 'Sırada çok sipariş var.' };
    const tip = PAKETLER[boy]; if (!tip) return { hata: 'Paket boyutu geçersiz.' };
    const bina = this.#bina(p); if (!bina) return { hata: 'Bu eve yakın açık bir bırakma noktası yok.' };
    const nokta = this.sim.harita.enYakinPed(bina.x, bina.y);
    if (!nokta || this.#duvarUzaklik(bina, nokta) > 25) return { hata: 'Bu eve yakın açık bir bırakma noktası yok.' };
    if (UZAK(nokta, this.merkez) < 12) return { hata: 'Bu ev kargo merkezinin yanında.' };
    const rota = this.sim.harita.rota(this.sim.harita.enYakinPed(...this.merkez), nokta);
    if (!rota) return { hata: 'Bu eve uçuş yolu yok.' };
    const siparis = { id: this.siparisler.length + 1, ev: [bina.x, bina.y], nokta: [...nokta], boy, kg: tip.kg, durum: 'sirada', verildi: this.saat, basladi: null, bitti: null, neden: '' };
    this.siparisler.push(siparis); return { siparis };
  }
  rastgeleSiparis() {
    const kutular = this.sim.sehir.kutular.filter((q) => q.tur === 'bina');
    if (!kutular.length) return { hata: 'Bu eve yakın açık bir bırakma noktası yok.' };
    for (let i = 0; i < 30; i++) {
      const q = kutular[this.r.tam(0, kutular.length - 1)];
      const sonuc = this.siparisVer([q.k[0], q.k[1]], this.r.sec(Object.keys(PAKETLER)));
      if (sonuc.siparis) return sonuc;
    }
    return { hata: 'Uygun teslimat noktası bulunamadı.' };
  }
  iptal(id) { const q = this.siparisler.find((v) => v.id === id); if (!q || q.durum !== 'sirada') return false; q.durum = 'edilemedi'; q.neden = 'İptal edildi'; q.bitti = this.saat; return true; }
  yenidenBaslat() {
    if (this.drone !== 'arizali') return false;
    this.drone = 'bos'; this.pil = 1; this.aktif = null; this.paket = this.ipUcu = null; this.ip = 0; this.birakildi = false;
    this.sim.acil = null; this.sim.durum = 'bekliyor'; this.#parkEt(); this.sim.yukAyarla(0); return true;
  }
  ilerlet(dt) { const n = Math.max(0, Math.ceil(dt / 0.05)), h = n ? dt / n : 0; for (let i = 0; i < n; i++) { this.saat += h; this.#adim(h); } }
  #adim(dt) {
    this.sim.ilerlet(dt);
    if (this.paket) this.paket.p = [this.sim.d.p[0], this.sim.d.p[1], Math.max(BOY_Z[this.paket.boy], this.sim.d.p[2] - 0.25 - this.ip)];
    if (this.drone === 'arizali') return;
    if (this.drone === 'bos') {
      this.aktif = this.siparisler.find((q) => q.durum === 'sirada') || null; this.kalanSure = null; if (!this.aktif) return;
      this.donusBoy = this.#rotaBoy(this.merkez, this.aktif.nokta);
      const rate = this.#pilOrani(this.aktif.kg), estimate = 2 * this.donusBoy / 8 + 45;
      if (rate * estimate + 0.2 > 1) { this.#bitir('edilemedi', 'Menzil dışında'); return; }
      if (this.pil < rate * estimate + 0.2) { this.drone = 'pil'; this.bekle = 0; return; }
      this.drone = 'yukluyor'; this.bekle = 0; this.aktif.durum = 'yolda'; this.aktif.basladi = this.saat; this.sim.yukAyarla(this.aktif.kg / 2); return;
    }
    if (this.drone === 'pil') { this.bekle += dt; if (this.bekle >= 30) { this.pil = 1; this.drone = 'bos'; } return; }
    if (this.drone === 'yukluyor') { this.bekle += dt; if (this.bekle >= 3) { this.paket = { p: [...this.sim.d.p], boy: this.aktif.boy }; if (this.sim.gorevBaslat(this.merkez, this.aktif.nokta, { teslim: true })) this.drone = 'gidis'; else this.#teslimBloke(); } return; }
    if (this.drone === 'gidis') {
      if (this.sim.gpsiz) { this.#bitir('edilemedi', 'GPS kesildi, paket merkeze döndü'); this.#don(); return; }
      this.kalanSure = this.#kalanRota(this.sim.rota, this.sim.idx) / 8 + 10;
      this.#pilTuket(dt);
      if (this.sim.durum === 'birakiyor') { this.drone = 'birakma'; this.aktif.durum = 'birakiliyor'; this.bekle = 0; this.dropSure = 0; this.ip = 0; }
      else if (this.sim.durum === 'yolYok') this.#teslimBloke();
      else if (this.sim.durum === 'carpti') this.#yardim('Drone çarptı');
      else if (this.sim.acil && this.sim.durum === 'vardi') this.#yardim(this.#acilNedeni());
      else if ((this.returnCheck = (this.returnCheck || 0) + dt) >= 1 && (this.returnCheck = 0, this.pil < this.#donusEnerji() + 0.1)) { this.#bitir('edilemedi', 'Pil dönüşe yetmeyecekti'); this.#don(); }
      return;
    }
    if (this.drone === 'birakma') {
      this.kalanSure = null;
      if (this.sim.gpsiz && this.paket) { this.ip = Math.max(0, this.ip - 2 * dt); this.paket.p = [this.sim.d.p[0], this.sim.d.p[1], Math.max(BOY_Z[this.paket.boy], this.sim.d.p[2] - 0.25 - this.ip)]; this.ipUcu = this.ip ? [this.sim.d.p[0], this.sim.d.p[1], this.paket.p[2] + BOY_Z[this.paket.boy]] : null; if (!this.ip) { this.#bitir('edilemedi', 'GPS kesildi, paket merkeze döndü'); this.#don(); } }
      else if (this.sim.acil) { this.ip = Math.max(0, this.ip - 2 * dt); this.ipUcu = this.ip ? [this.sim.d.p[0], this.sim.d.p[1], Math.max(0, this.sim.d.p[2] - 0.25 - this.ip)] : null; }
      else this.#vinc(dt);
      this.#pilTuket(dt);
      if (this.sim.durum === 'carpti') this.#yardim('Drone çarptı');
      else if (this.sim.durum === 'vardi' && this.sim.acil) { if (this.paket) this.paket.p = [this.sim.d.p[0], this.sim.d.p[1], BOY_Z[this.paket.boy]]; this.#yardim(this.#acilNedeni()); }
      return;
    }
    if (this.drone === 'donus') {
      this.kalanSure = this.#kalanRota(this.sim.rota, this.sim.idx) / 8 + 8;
      if (this.donusBasarisiz) { this.#pilTuket(dt); this.bekle += dt; if (this.bekle >= 10) { this.bekle = 0; if (++this.deneme >= 6) this.#arizali(); else this.donusBasarisiz = !this.sim.donus(this.merkez); } return; }
      if (this.sim.durum === 'yolYok') { this.#pilTuket(dt); this.bekle += dt; if (this.bekle >= 10) { this.bekle = 0; if (++this.deneme >= 6) this.#arizali(); else this.sim.donus(this.merkez); } return; }
      this.#pilTuket(dt);
      if (this.sim.durum === 'vardi') {
        if (this.sim.acil || UZAK(this.sim.d.p, this.merkez) > 2) { if (this.aktif && this.aktif.durum !== 'teslim') this.#yardim(this.#acilNedeni()); else this.#arizali(); return; }
        this.sim.yukAyarla(0); this.paket = null; this.aktif = null; this.drone = 'bos'; this.sim.acil = null;
      } else if (this.sim.durum === 'carpti') this.#yardim('Drone çarptı');
    }
  }
  #vinc(dt) {
    const d = this.sim.d;
    if (this.birakildi) {
      this.ip = Math.max(0, this.ip - 2 * dt); this.ipUcu = this.ip ? [d.p[0], d.p[1], Math.max(0, d.p[2] - 0.25 - this.ip)] : null;
      if (!this.ip) { this.birakildi = false; this.#don(); }
      return;
    }
    this.dropSure += dt;
    const yatay = UZAK(d.p, this.aktif.nokta), hiz = Math.hypot(d.v[0], d.v[1]), guvenli = yatay <= 1 && hiz <= 0.7;
    const boyYarim = BOY_Z[this.paket.boy], maxIp = Math.max(0, d.p[2] - 0.25 - boyYarim);
    this.paket.p = [d.p[0], d.p[1], Math.max(boyYarim, d.p[2] - 0.25 - this.ip)];
    if (guvenli && this.ip < maxIp) this.ip = Math.min(maxIp, this.ip + dt);
    if (this.ip >= maxIp - 1e-4 && guvenli) {
      this.bekle += dt;
      if (this.bekle >= 0.7) {
        this.paket.p = [d.p[0], d.p[1], boyYarim]; this.birakilan.push({ p: [...this.paket.p], boy: this.paket.boy });
        if (this.birakilan.length > 20) this.birakilan.shift();
        this.aktif.durum = 'teslim'; this.aktif.bitti = this.saat; this.aktif.neden = ''; this.aktif = null; this.paket = null; this.sim.yukAyarla(0); this.bekle = 0; this.birakildi = true;
      }
    }
    if (!this.birakildi && this.dropSure > 40) { this.birakildi = true; this.aktif.durum = 'edilemedi'; this.aktif.neden = 'Teslimat tamamlanamadı'; this.aktif.bitti = this.saat; }
    if (this.drone === 'birakma' && this.paket) this.ipUcu = [d.p[0], d.p[1], this.paket.p[2] + boyYarim];
  }
  #don() { this.sim.yukAyarla(this.aktif?.durum === 'teslim' ? 0 : (this.aktif?.kg || 0) / 2); this.deneme = 0; this.donusBasarisiz = !this.sim.donus(this.merkez); this.drone = 'donus'; this.bekle = 0; }
  #teslimBloke() { this.#bitir('edilemedi', 'Teslimat noktası kapalı'); this.ip = 0; this.ipUcu = null; if (this.sim.d.p[2] <= YER + 0.1 && UZAK(this.sim.d.p, this.merkez) < 2) { this.sim.yukAyarla(0); this.sim.durum = 'bekliyor'; this.paket = null; this.aktif = null; this.drone = 'bos'; } else this.#don(); }
  #bitir(durum, neden) { this.kalanSure = null; if (!this.aktif) return; this.aktif.durum = durum; this.aktif.neden = neden; this.aktif.bitti = this.saat; }
  #yardim(neden) { if (this.aktif && this.aktif.durum !== 'teslim') this.#bitir('yardim', neden); this.#arizali(); }
  #arizali() { this.drone = 'arizali'; this.ipUcu = null; }
  #acilNedeni() { return this.sim.acil === 'gps' ? 'GPS kesildi, drone güvenli bir noktaya indi' : 'Pil bitti, drone güvenli bir noktaya indi'; }
  #pilOrani(kg) { return ((3.7 + kg) / 3.2) ** 1.5 / 1800; }
  #pilTuket(dt) { const kg = (this.sim.d.yuk || 0) * 2; this.pil = Math.max(0, this.pil - this.#pilOrani(kg) * dt); }
  #donusEnerji() { return this.#pilOrani(this.aktif?.kg || 0) * (this.donusBoy / 8 + 20); }
  #kalanRota(rota, idx) { return rota ? Math.max(0, rota.length - 1 - idx) * 2 : 0; }
  #rotaBoy(a, b) { const r = this.sim.harita.rota(this.sim.harita.enYakinPed(a[0], a[1]), this.sim.harita.enYakinPed(b[0], b[1])); return r ? r.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - r[i][0], p[1] - r[i][1], p[2] - r[i][2]), 0) : Infinity; }
  #bina(p) {
    const gruplar = new Map();
    for (const q of this.sim.sehir.kutular) if (q.tur === 'bina') { const id = q.bina ?? q; if (!gruplar.has(id)) gruplar.set(id, []); gruplar.get(id).push(q); }
    let best = null, uzak = Infinity;
    for (const qs of gruplar.values()) {
      const bina = { x: qs.reduce((s, q) => s + q.k[0], 0) / qs.length, y: qs.reduce((s, q) => s + q.k[1], 0) / qs.length, qs };
      const u = this.#duvarUzaklik(bina, p); if (u < uzak) { uzak = u; best = bina; }
    }
    return best;
  }
  #duvarUzaklik(b, p) { return Math.min(...b.qs.map((q) => { const yaw = q.k[6] || 0, dx = p[0] - q.k[0], dy = p[1] - q.k[1], x = Math.cos(yaw) * dx + Math.sin(yaw) * dy, y = -Math.sin(yaw) * dx + Math.cos(yaw) * dy; return Math.hypot(Math.max(0, Math.abs(x) - q.k[3]), Math.max(0, Math.abs(y) - q.k[4])); })); }
}
