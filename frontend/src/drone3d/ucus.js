// 3B teslimat uçuşu: drone-sehir projesinin çekirdeğini tek bir canvas'a bağlar.
// Uçuş gerçek zamanlıdır ve yalnızca görüntüdür; sipariş kaydını değiştirmez.
import * as THREE from 'three';
import { bolgeSehri } from './cekirdek/bolge.js';
import { sehirUret } from './cekirdek/sehir.js';
import { Simulasyon } from './cekirdek/gorev.js';
import { Kargo } from './cekirdek/kargo.js';
import { Ag } from './cekirdek/ag.js';
import { rastgele } from './cekirdek/rastgele.js';
import { GercekSahne } from './sahne/gercek.js';
import { TeknikSahne } from './teknik/teknik.js';
import { Kamera } from './kamera.js';
import { bolgeSec, paketBoyu } from './eslestirme.js';

const kaynak = async (yol) => {
  const r = await fetch(`${import.meta.env.BASE_URL}drone3d/${yol}`);
  if (!r.ok) throw new Error(`${yol} yüklenemedi`);
  return r.json();
};

export class DroneUcusu {
  #kare = 0; #son = 0; #bildirim = 0; #tahmin = 0; #kapandi = false; #siparis = null;

  // konum: { latitude, longitude }; onDurum saniyede ~5 kez çağrılır
  static async baslat(canvas, konum, onDurum) {
    const bolge = bolgeSec(konum);
    const [agVerisi, sehir] = await Promise.all([
      kaynak('model/ag.json'),
      bolge ? kaynak(`sehir/${bolge.id}.json`).then(bolgeSehri) : sehirUret(7),
    ]);
    return new DroneUcusu(canvas, new Ag(agVerisi), sehir, bolge, onDurum);
  }

  constructor(canvas, ag, sehir, bolge, onDurum) {
    this.bolge = bolge; this.sehir = sehir; this.onDurum = onDurum; this.gorunum = 'gercek'; this.hiz = 1; this.duraklat = false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.kamera = new Kamera(canvas);
    this.sim = new Simulasyon(sehir, ag, { trafik: 6, kus: 12, seed: sehir.seed, guvenlik: true });
    this.kargo = new Kargo(this.sim, { seed: sehir.seed });
    this.gercek = new GercekSahne(this.renderer, sehir); this.gercek.saatAyarla(14);
    this.teknik = new TeknikSahne(sehir);
    this.#son = performance.now(); this.#kare = requestAnimationFrame(this.#ciz);
  }

  // Düşen drone da boşta sayılır: gonder() yerine yenisini koyar
  get bosta() { return this.kargo.drone === 'arizali' || this.kargo.drone === 'bos' && !this.kargo.siparisler.some((q) => q.durum === 'sirada'); }

  // Aynı müşteri her seferinde aynı eve düşer. Uygun ev bulunamazsa false döner.
  gonder({ customerId, weightKg }) {
    if (this.kargo.drone === 'arizali') this.kargo.yenidenBaslat();
    if (!this.bosta) return false;
    const r = rastgele(Number(customerId) || 1), evler = this.sehir.kutular.filter((q) => q.tur === 'bina');
    for (let i = 0; evler.length && i < 40; i++) {
      const { k } = evler[r.tam(0, evler.length - 1)], { siparis } = this.kargo.siparisVer([k[0], k[1]], paketBoyu(weightKg));
      if (siparis) { this.#siparis = siparis; this.teknik.izSil(); return true; }
    }
    return false;
  }

  kameraAyarla(kip) { this.kamera.ayarla(kip); }

  kapat() {
    if (this.#kapandi) return;
    this.#kapandi = true; cancelAnimationFrame(this.#kare);
    this.kamera.birak(); this.gercek.birak(); this.teknik.birak(); this.renderer.dispose();
  }

  #durum() {
    const { sim, kargo } = this, d = sim.d, q = this.#siparis;
    return {
      asama: kargo.drone, kalanSure: kargo.kalanSure, hizKmh: Math.hypot(...d.v) * 3.6, yukseklikM: d.p[2],
      saat: kargo.saat, paket: q ? q.durum : null, neden: q?.neden || '', bosta: this.bosta,
    };
  }

  #ciz = (t) => {
    if (this.#kapandi) return;
    this.#kare = requestAnimationFrame(this.#ciz);
    const { renderer, sim, kargo, gercek, teknik, kamera } = this, dt = Math.max(0, Math.min(0.1, (t - this.#son) / 1000)); this.#son = t;
    if (!this.duraklat) for (let i = 0; i < this.hiz; i++) kargo.ilerlet(dt);
    const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight;
    if (!W || !H) return;
    if (this.W !== W || this.H !== H) { renderer.setSize(W, H, false); this.W = W; this.H = H; }
    const c = kamera.guncelle(sim, dt), dis = kamera.kip !== 'goz';
    c.aspect = W / H; c.updateProjectionMatrix(); c.updateMatrixWorld();
    if (this.gorunum === 'teknik') {
      if ((this.#tahmin -= dt) <= 0) { this.#tahmin = 0.12; teknik.yolAyarla(sim.tahmin(36)); teknik.secenekler = sim.secenekler(16); }
      teknik.droneGoster(dis); teknik.guncelle(sim, dt, c, kargo);
      renderer.setRenderTarget(null); renderer.toneMapping = THREE.NoToneMapping; renderer.setViewport(0, 0, W, H); renderer.render(teknik.scene, c);
    } else {
      gercek.droneGoster(dis); gercek.guncelle(sim, this.duraklat ? 0 : dt * this.hiz, c, kargo);
      renderer.setViewport(0, 0, W, H); gercek.ciz(c, W, H);
    }
    if (t - this.#bildirim > 200) { this.#bildirim = t; this.onDurum(this.#durum()); }
  };
}
