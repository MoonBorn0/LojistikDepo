import * as THREE from 'three';
import { kutuIsin } from './cekirdek/geometri.js';
// Kamera kipleri. Takip kamerasi binalarin icine girmez.
export class Kamera {
  constructor(eleman) {
    this.k = new THREE.PerspectiveCamera(58, 1, 0.1, 3000); this.kip = 'takip'; this.yaw = null; this.poz = null;
    this.don = 0; this.egim = 0.28; this.uzak = 6.5; this.yukseklik = 110;
    let tut = null;
    eleman.addEventListener('pointerdown', (e) => { tut = [e.clientX, e.clientY]; });
    this.iptal = new AbortController(); const { signal } = this.iptal; // sayfadan çıkınca dinleyiciler kalkar
    addEventListener('pointerup', () => { tut = null; }, { signal });
    addEventListener('pointermove', (e) => { if (!tut) return; this.don -= (e.clientX - tut[0]) * 0.006; this.egim = THREE.MathUtils.clamp(this.egim + (e.clientY - tut[1]) * 0.004, -0.4, 1.3); tut = [e.clientX, e.clientY]; }, { signal });
    eleman.addEventListener('wheel', (e) => { e.preventDefault(); const c = Math.exp(e.deltaY * 0.001); this.uzak = THREE.MathUtils.clamp(this.uzak * c, 3, 40); this.yukseklik = THREE.MathUtils.clamp(this.yukseklik * c, 60, 420); }, { passive: false });
    eleman.addEventListener('dblclick', () => { this.don = 0; this.egim = 0.28; });
  }
  birak() { this.iptal.abort(); }
  ayarla(kip) { this.kip = kip; this.poz = null; this.don = 0; this.egim = kip === 'goz' ? 0 : 0.28; }
  guncelle(sim, dt) {
    const d = sim.d, k = this.k, p = new THREE.Vector3(d.p[0], d.p[2], -d.p[1]);
    const hiz = Math.hypot(d.v[0], d.v[1]), yon = hiz > 1.2 ? Math.atan2(d.v[1], d.v[0]) : (this.yaw ?? d.psi);
    this.yaw ??= yon; const f = Math.atan2(Math.sin(yon - this.yaw), Math.cos(yon - this.yaw)); this.yaw += f * (1 - Math.exp(-dt * 2));
    const a = this.yaw + this.don;
    if (this.kip === 'goz') {
      k.fov = 78; k.position.copy(p).add(new THREE.Vector3(Math.cos(a) * 0.3, 0.02, -Math.sin(a) * 0.3));
      k.up.set(0, 1, 0); k.lookAt(p.x + Math.cos(a) * 20, p.y - 1.5 - this.egim * 20, p.z - Math.sin(a) * 20);
    } else if (this.kip === 'kusbakisi') {
      k.fov = 50; k.up.set(0, 0, -1); k.position.set(p.x, p.y + this.yukseklik, p.z + 0.01); k.lookAt(p);
    } else {
      k.fov = 58; k.up.set(0, 1, 0);
      const ce = Math.cos(this.egim), y = [-Math.cos(a) * ce, -Math.sin(a) * ce, Math.sin(this.egim)];
      let u = this.uzak; for (const o of sim.dunya.kutular) if (Math.hypot(o.k[0] - d.p[0], o.k[1] - d.p[1]) < 60 + o.k[3] + o.k[4]) u = Math.min(u, Math.max(1.6, kutuIsin(o.k, ...d.p, ...y, u + 0.6) - 0.6));
      this.u = this.u === undefined ? u : u < this.u ? u : this.u + (u - this.u) * (1 - Math.exp(-dt * 3));
      k.position.set(d.p[0] + y[0] * this.u, Math.max(0.4, d.p[2] + y[2] * this.u), -(d.p[1] + y[1] * this.u)); k.lookAt(p.x, p.y + 0.6, p.z);
    }
    return k;
  }
}
