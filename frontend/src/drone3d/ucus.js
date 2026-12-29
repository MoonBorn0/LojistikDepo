// 3B teslimat uçuşu: sunucunun hesapladığı SiparisUcusu uçuşunu tek bir canvas'ta canlı izletir.
import * as THREE from 'three';
import { Ag } from './cekirdek/ag.js';
import { SiparisUcusu, bolgeBul } from './cekirdek/siparisUcusu.js';
import BOLGELER from './bolgeler.json' with { type: 'json' };
import { GercekSahne } from './sahne/gercek.js';
import { TeknikSahne } from './teknik/teknik.js';
import { Kamera } from './kamera.js';

const ADIM = 0.05;
const BUTCE_MS = 12;

const kaynak = async (yol) => {
  const r = await fetch(`${import.meta.env.BASE_URL}drone3d/${yol}`);
  if (!r.ok) throw new Error(`${yol} yüklenemedi`);
  return r.json();
};

export class DroneUcusu {
  #kare = 0; #son = 0; #bildirim = 0; #tahmin = 0; #kapandi = false;
  #hedefBaz = null; #senkronAn = 0; #simSpeed = 0; #sariyor = false;

  // gorev: { id, customerId, kg, depo, musteri, ruzgarKmh, hamleKmh }; onDurum saniyede ~5 kez çağrılır
  static async baslat(canvas, gorev, onDurum) {
    const bolge = gorev?.musteri ? bolgeBul(BOLGELER, gorev.musteri) : null;
    const [agVerisi, bolgeVerisi] = await Promise.all([
      kaynak('model/ag.json'),
      bolge ? kaynak(`sehir/${bolge.id}.json`) : null,
    ]);
    const veri = bolge ? { [bolge.id]: bolgeVerisi } : {};
    const ucus = new SiparisUcusu({ ag: new Ag(agVerisi), bolgeler: BOLGELER, veri, gorev });
    return new DroneUcusu(canvas, ucus, onDurum);
  }

  constructor(canvas, ucus, onDurum) {
    this.ucus = ucus;
    this.bolge = ucus.bolge;
    this.sehir = ucus.sehir;
    this.sim = ucus.sim;
    this.kargo = ucus.kargo;
    this.onDurum = onDurum;
    this.gorunum = 'gercek';
    this.duraklat = false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.kamera = new Kamera(canvas);
    this.gercek = new GercekSahne(this.renderer, this.sehir);
    this.gercek.saatAyarla(14);
    this.teknik = new TeknikSahne(this.sehir);
    this.#son = performance.now();
    this.#kare = requestAnimationFrame(this.#ciz);
  }

  #hedef(simdi) {
    if (this.#hedefBaz === null) return null;
    return this.#hedefBaz + Math.max(0, (simdi - this.#senkronAn) / 1000) * this.#simSpeed;
  }

  senkron({ gecenSn, simSpeed } = {}) {
    const hiz = Number.isFinite(Number(simSpeed)) ? Math.max(0, Number(simSpeed)) : 0;
    const simdi = performance.now();
    const oncekiHedef = this.#hedef(simdi);
    this.#simSpeed = hiz;
    if (gecenSn === null || gecenSn === undefined || !Number.isFinite(Number(gecenSn))) return;
    const g = Math.max(0, Number(gecenSn));
    if (hiz === 0) {
      // Saat durdu: hedef geriye alınmaz ve mevcut uçuş anının ötesine de yürümez
      this.#hedefBaz = Math.max(g, this.ucus.saat);
      this.#senkronAn = simdi;
      return;
    }
    // Küçük geri sıçrama yok sayılır; simülasyon hiçbir zaman geriye adımlanmaz
    if (oncekiHedef !== null && g < oncekiHedef && oncekiHedef - g <= 2) {
      this.#hedefBaz = oncekiHedef;
      this.#senkronAn = simdi;
      return;
    }
    this.#hedefBaz = g;
    this.#senkronAn = simdi;
  }

  kameraAyarla(kip) { this.kamera.ayarla(kip); }

  kapat() {
    if (this.#kapandi) return;
    this.#kapandi = true;
    cancelAnimationFrame(this.#kare);
    this.kamera.birak();
    this.gercek.birak();
    this.teknik.birak();
    this.renderer.dispose();
  }

  #durum() {
    const { ucus, sim, kargo } = this, d = sim.d, q = ucus.siparis;
    return {
      asama: kargo.drone,
      kalanSure: kargo.kalanSure,
      hizKmh: Math.hypot(...d.v) * 3.6,
      yukseklikM: d.p[2],
      saat: ucus.saat,
      paket: q?.durum ?? null,
      neden: ucus.neden || q?.neden || '',
      bitti: ucus.bitti,
      sonuc: ucus.sonuc,
      sariyor: this.#sariyor,
      bekliyor: this.#hedefBaz === null,
    };
  }

  #ciz = () => {
    if (this.#kapandi) return;
    this.#kare = requestAnimationFrame(this.#ciz);
    const simdi = performance.now();
    const { renderer, ucus, sim, kargo, gercek, teknik, kamera } = this;
    const dt = Math.max(0, Math.min(0.1, (simdi - this.#son) / 1000));
    this.#son = simdi;

    const hedef = this.#hedef(simdi);
    let yetisti = false;
    if (!this.duraklat && hedef !== null && !ucus.bitti) {
      const sinir = simdi + BUTCE_MS;
      while (!ucus.bitti && ucus.saat + ADIM <= hedef + 1e-6) {
        ucus.adim();
        if (performance.now() >= sinir) break;
      }
      yetisti = ucus.bitti || ucus.saat + ADIM > hedef + 1e-6;
    }
    const geride = hedef !== null && !ucus.bitti ? Math.max(0, hedef - ucus.saat) : 0;
    this.#sariyor = !this.duraklat && geride > 2;

    const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight;
    if (W && H) {
      if (this.W !== W || this.H !== H) { renderer.setSize(W, H, false); this.W = W; this.H = H; }
      const kalan = !this.duraklat && hedef !== null && !ucus.bitti && yetisti
        ? Math.max(0, Math.min(ADIM, hedef - ucus.saat))
        : 0;
      const p = sim.d.p, v = sim.d.v;
      const p0 = p[0], p1 = p[1], p2 = p[2];
      if (kalan > 0) {
        p[0] = p0 + v[0] * kalan;
        p[1] = p1 + v[1] * kalan;
        p[2] = p2 + v[2] * kalan;
      }
      try {
        const c = kamera.guncelle(sim, dt), dis = kamera.kip !== 'goz';
        c.aspect = W / H; c.updateProjectionMatrix(); c.updateMatrixWorld();
        if (this.gorunum === 'teknik') {
          if ((this.#tahmin -= dt) <= 0) { this.#tahmin = 0.12; teknik.yolAyarla(sim.tahmin(36)); teknik.secenekler = sim.secenekler(16); }
          teknik.droneGoster(dis); teknik.guncelle(sim, dt, c, kargo);
          renderer.setRenderTarget(null); renderer.toneMapping = THREE.NoToneMapping; renderer.setViewport(0, 0, W, H); renderer.render(teknik.scene, c);
        } else {
          gercek.droneGoster(dis); gercek.guncelle(sim, this.duraklat ? 0 : dt, c, kargo);
          renderer.setViewport(0, 0, W, H); gercek.ciz(c, W, H);
        }
      } finally {
        p[0] = p0; p[1] = p1; p[2] = p2;
      }
    }

    if (simdi - this.#bildirim > 200) {
      this.#bildirim = simdi;
      this.onDurum(this.#durum());
    }
  };
}
