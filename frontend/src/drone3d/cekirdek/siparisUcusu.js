import { KOSULLAR, yukArac } from './ariza.js';
import { bolgeSehri } from './bolge.js';
import { Simulasyon } from './gorev.js';
import { Kargo } from './kargo.js';
import { rastgele } from './rastgele.js';
import { PED_Z } from './rota.js';
import { sehirUret } from './sehir.js';

export const ruzgarIvme = (kmh) => 4 * (Number.isFinite(Number(kmh)) ? Number(kmh) : 0) ** 2 / 35 ** 2;
export const ucusRuzgariUygun = (kg, ruzgarKmh) => ruzgarIvme(ruzgarKmh) <= 0.6 * yukArac((Number(kg) || 0) / 2).amax;
// Musteriyi iceren bolgelerden merkezi en yakin olani: komsu haritalar ust uste binebilir
export const bolgeBul = (bolgeler, konum) => {
  let en = null, eu = 440;
  for (const b of bolgeler) {
    const u = Math.max(Math.abs((konum.longitude - b.lon) * 111320 * Math.cos(b.lat * Math.PI / 180)), Math.abs((konum.latitude - b.lat) * 111132));
    if (u <= eu) { en = b; eu = u; }
  }
  return en;
};
const paketBoyu = (kg) => kg <= 0.5 ? 'kucuk' : kg <= 1 ? 'orta' : 'buyuk';
const finite = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
const xy = (point, bolge) => [(point.longitude - bolge.lon) * 111320 * Math.cos(bolge.lat * Math.PI / 180), (point.latitude - bolge.lat) * 111132];
// musteriye gore metre: depo hangi yonde
const fark = (a, b) => [(a.longitude - b.longitude) * 111320 * Math.cos(b.latitude * Math.PI / 180), (a.latitude - b.latitude) * 111132];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class SiparisUcusu {
  constructor({ ag, bolgeler, veri, gorev }) {
    this.gorev = gorev; this.bolge = bolgeBul(bolgeler, gorev.musteri);
    this.sehir = this.bolge ? bolgeSehri(veri[this.bolge.id]) : sehirUret(1 + (Number(gorev.customerId) || 0) % 40);
    const kg = Number.isFinite(Number(gorev.kg)) && Number(gorev.kg) > 0 ? Number(gorev.kg) : 0.1;
    const ruzgar = finite(gorev.ruzgarKmh), hamle = finite(gorev.hamleKmh);
    const ivme = Math.max(0, ruzgarIvme(hamle) - ruzgarIvme(ruzgar));
    const kosul = `siparis-${String(gorev.id)}`;
    if (ivme > 0) KOSULLAR[kosul] = { hamle: ivme };
    this.sim = new Simulasyon(this.sehir, ag, { trafik: 6, kus: 12, guvenlik: true, seed: gorev.id, ruzgar: ruzgarIvme(ruzgar), kosul: ivme > 0 ? kosul : 'yok' });
    if (ivme > 0) delete KOSULLAR[kosul];
    this.kargo = new Kargo(this.sim, { seed: gorev.id });
    const customer = this.bolge ? xy(gorev.musteri, this.bolge) : null;
    const houses = this.sehir.kutular.filter((q) => q.tur === 'bina');
    let order = null, gate = null;
    const random = rastgele(Number(gorev.customerId) || 1);
    const attempts = this.bolge
      ? [...houses].sort((a, b) => distance(a.k, customer) - distance(b.k, customer)).slice(0, 40)
      : Array.from({ length: Math.min(40, houses.length) }, () => houses[random.tam(0, houses.length - 1)]);
    const depot = this.bolge ? xy(gorev.depo, this.bolge) : null, [dx, dy] = fark(gorev.depo, gorev.musteri), yon = Math.atan2(dy, dx);
    const depotInside = !!this.bolge && Math.abs(depot[0]) <= this.sehir.X && Math.abs(depot[1]) <= this.sehir.Y;
    for (const house of attempts) {
      const target = this.bolge && house === attempts[0] ? customer : [house.k[0], house.k[1]];
      const base = depotInside ? depot : [house.k[0] + Math.cos(yon) * 250, house.k[1] + Math.sin(yon) * 250];
      const candidates = [base, ...Array.from({ length: 24 }, (_, i) => { const angle = Math.atan2(base[1] - house.k[1], base[0] - house.k[0]) + (i % 2 ? -1 : 1) * Math.ceil((i + 1) / 2) * Math.PI / 12; const d = 180 + (i % 5) * 35; return [house.k[0] + Math.cos(angle) * d, house.k[1] + Math.sin(angle) * d]; })];
      for (const p of candidates) {
        const [x, y] = p.map((v, i) => Math.max(-0.85 * (i ? this.sehir.Y : this.sehir.X), Math.min(0.85 * (i ? this.sehir.Y : this.sehir.X), v)));
        if (!this.kargo.merkezAyarla([x, y])) continue;
        const result = this.kargo.siparisVer(target, paketBoyu(kg));
        if (result.siparis) { order = result.siparis; gate = this.kargo.merkez; order.kg = kg; break; }
      }
      if (order) break;
    }
    this.siparis = order; this.saat = 0; this.bitti = false; this.sonuc = null; this.neden = ''; this.birakmaSn = null; this.bitisSn = null;
    if (!order) { this.#bitir('dondu', 'Uygun teslimat noktası bulunamadı'); return; }
    // Yukleme depoda bitti: ucus gecitte, havada baslar
    for (let i = 0; i < 400 && this.kargo.drone !== 'gidis' && order.durum !== 'edilemedi'; i++) this.kargo.ilerlet(0.05);
    if (this.kargo.drone !== 'gidis') { this.#bitir('dondu', order.neden || 'Rüzgâr bu paket için fazla'); return; }
    this.sim.d.p[2] = PED_Z - 1; this.bas = this.kargo.saat;
  }
  #bitir(sonuc, neden = '') { this.bitti = true; this.sonuc = sonuc; this.neden = neden; this.bitisSn = this.saat; }
  adim() {
    if (this.bitti) return;
    const { kargo, sim, siparis } = this;
    kargo.ilerlet(0.05); this.saat = kargo.saat - this.bas;
    if (siparis.durum === 'teslim' && this.birakmaSn === null) this.birakmaSn = this.saat;
    const birakti = this.birakmaSn !== null;
    if (kargo.drone === 'arizali' || this.saat > 3600) this.#bitir(birakti ? 'teslim_dustu' : 'dustu', siparis.neden || (kargo.drone === 'arizali' ? (sim.durum === 'carpti' ? 'Drone çarptı' : 'Drone geri dönemedi') : 'Uçuş bir saatte bitmedi'));
    else if (kargo.drone === 'bos' || kargo.drone === 'donus' && sim.durum === 'iniyor' && !sim.acil) this.#bitir(birakti ? 'teslim' : 'dondu', birakti ? '' : siparis.neden); // gecidin ustune dondu
  }
  git(saniye) { while (!this.bitti && this.saat < saniye) this.adim(); return this; }
}
