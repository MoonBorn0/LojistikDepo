// Kargo sahne ogeleri: merkez pedi, sundurma, paket, ip, birakilanlar ve teslimat halkasi. three = (x, z, -y)
import * as THREE from 'three';

const BOY = { kucuk: 0.22, orta: 0.3, buyuk: 0.4 }, Y = new THREE.Vector3(0, 1, 0), MAX_BIRAK = 20;
const v3 = (p, o = new THREE.Vector3()) => o.set(p[0], p[2], -p[1]);
const std = (o) => new THREE.MeshStandardMaterial(o);

function pedDokusu() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  x.fillStyle = '#20272c'; x.fillRect(0, 0, 256, 256);
  x.beginPath(); x.arc(128, 128, 110, 0, 7); x.strokeStyle = '#ff6b2c'; x.lineWidth = 14; x.stroke();
  x.fillStyle = '#e8ece6'; x.font = '600 132px "Barlow Semi Condensed", Barlow, system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('M', 128, 134);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function kutuDokusu() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  x.fillStyle = '#b4844e'; x.fillRect(0, 0, 128, 128);
  x.fillStyle = '#a27441'; for (let y = 6; y < 128; y += 12) x.fillRect(0, y, 128, 2);
  x.fillStyle = '#d7c39a'; x.fillRect(52, 0, 24, 128);
  x.fillStyle = '#6f4e2a'; x.fillRect(63, 0, 2, 128);
  x.fillStyle = '#ebe6dc'; x.fillRect(14, 18, 28, 18); x.fillStyle = '#403b35'; x.fillRect(17, 23, 20, 2); x.fillRect(17, 29, 14, 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function halkaDokusu() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 24, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,107,44,0)'); g.addColorStop(0.55, 'rgba(255,107,44,0.16)'); g.addColorStop(0.76, 'rgba(255,107,44,0.85)'); g.addColorStop(0.9, 'rgba(255,107,44,0.2)'); g.addColorStop(1, 'rgba(255,107,44,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class KargoSahne {
  constructor(scene) {
    this.scene = scene; this.grup = new THREE.Group(); this.grup.visible = false; scene.add(this.grup);
    this.kutuGeo = new THREE.BoxGeometry(1, 1, 1); this.kutuMat = std({ map: kutuDokusu(), roughness: 0.82 });
    this.merkezGrup = this.#merkezKur(); this.grup.add(this.merkezGrup);

    this.paket = new THREE.Mesh(this.kutuGeo, this.kutuMat); this.paket.castShadow = this.paket.receiveShadow = true; this.paket.visible = false; this.grup.add(this.paket);
    this.ip = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 6), std({ color: 0x1a1e22, roughness: 0.9 })); this.ip.visible = false; this.grup.add(this.ip);

    this.birakilan = new THREE.InstancedMesh(this.kutuGeo, this.kutuMat, MAX_BIRAK);
    this.birakilan.castShadow = this.birakilan.receiveShadow = true; this.birakilan.frustumCulled = false; this.birakilan.count = 0; this.grup.add(this.birakilan);

    this.halkaMat = new THREE.MeshBasicMaterial({ map: halkaDokusu(), transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.halka = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 3.8).rotateX(-Math.PI / 2), this.halkaMat);
    this.halka.visible = false; this.grup.add(this.halka);

    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._d = new THREE.Vector3();
    this._o = new THREE.Object3D(); this._birakSay = -1; this._birakSon = null;
  }

  #merkezKur() { // 4 m ped + 3 m yaricap disinda, 3 m altinda acik sundurma ve yedek paketler
    const g = new THREE.Group();
    const taban = new THREE.Mesh(new THREE.CylinderGeometry(2, 2.06, 0.06, 36), std({ color: 0x1d2328, roughness: 0.9 }));
    taban.position.y = 0.03; taban.receiveShadow = true; g.add(taban);
    const ust = new THREE.Mesh(new THREE.CircleGeometry(1.98, 36).rotateX(-Math.PI / 2), std({ map: pedDokusu(), roughness: 0.78 }));
    ust.position.y = 0.065; ust.receiveShadow = true; g.add(ust);

    const metal = std({ color: 0x2c343b, roughness: 0.55, metalness: 0.45 });
    const catiMat = std({ color: 0x3b454d, roughness: 0.7, metalness: 0.25 });
    const seritMat = std({ color: 0xff6b2c, roughness: 0.55 });
    const direkGeo = new THREE.BoxGeometry(0.08, 2.35, 0.08);
    for (const [x, z] of [[3.55, -1.2], [3.55, 1.2], [4.95, -1.2], [4.95, 1.2]]) {
      const d = new THREE.Mesh(direkGeo, metal); d.position.set(x, 1.175, z); d.castShadow = d.receiveShadow = true; g.add(d);
    }
    const cati = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.08, 2.7), catiMat);
    cati.position.set(4.25, 2.4, 0); cati.rotation.z = -0.07; cati.castShadow = cati.receiveShadow = true; g.add(cati);
    const serit = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 2.72), seritMat);
    serit.position.set(3.38, 2.45, 0); g.add(serit);
    const palet = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 2.0), std({ color: 0x7c5a37, roughness: 0.9 }));
    palet.position.set(4.25, 0.06, 0); palet.castShadow = palet.receiveShadow = true; g.add(palet);

    for (const [x, y, z, s, ry] of [[4.05, 0.32, -0.55, 0.4, 0.12], [4.45, 0.27, -0.1, 0.3, -0.2], [4.1, 0.27, 0.45, 0.3, 0.05], [4.48, 0.23, 0.52, 0.22, 0.3], [4.08, 0.63, -0.52, 0.22, -0.15]]) {
      const k = new THREE.Mesh(this.kutuGeo, this.kutuMat); k.position.set(x, y, z); k.scale.setScalar(s); k.rotation.y = ry; k.castShadow = k.receiveShadow = true; g.add(k);
    }
    return g;
  }

  guncelle(sim, kargo, t) {
    if (!kargo) { this.grup.visible = false; return; }
    this.grup.visible = true;
    const [mx, my] = kargo.merkez; this.merkezGrup.position.set(mx, 0, -my);

    if (kargo.paket) {
      const s = BOY[kargo.paket.boy] ?? 0.3, p = kargo.paket.p;
      this.paket.visible = true; this.paket.scale.setScalar(s);
      this.paket.position.set(p[0], Math.max(s / 2, p[2]), -p[1]);
      this.paket.rotation.y = sim.d.psi;
    } else this.paket.visible = false;

    if (kargo.ip > 0 && kargo.ipUcu) {
      const a = this._a.set(sim.d.p[0], sim.d.p[2] - 0.06, -sim.d.p[1]), b = v3(kargo.ipUcu, this._b), d = this._d.subVectors(b, a), L = d.length();
      if (L > 0.02) {
        this.ip.visible = true; this.ip.position.copy(a).add(b).multiplyScalar(0.5);
        this.ip.scale.set(1, L, 1); this.ip.quaternion.setFromUnitVectors(Y, d.divideScalar(L));
      } else this.ip.visible = false;
    } else this.ip.visible = false;

    const l = kargo.birakilan || [], son = l.at(-1) ?? null;
    if (l.length !== this._birakSay || son !== this._birakSon) {
      this._birakSay = l.length; this._birakSon = son;
      const n = Math.min(MAX_BIRAK, l.length), o = this._o;
      for (let i = 0; i < n; i++) {
        const q = l[i], s = BOY[q.boy] ?? 0.3;
        o.position.set(q.p[0], Math.max(s / 2, q.p[2]), -q.p[1]);
        o.rotation.set(0, q.p[0] * 1.7 + q.p[1] * 2.3, 0); o.scale.setScalar(s); o.updateMatrix();
        this.birakilan.setMatrixAt(i, o.matrix);
      }
      this.birakilan.count = n; this.birakilan.instanceMatrix.needsUpdate = true;
    }

    const nokta = kargo.aktif?.nokta;
    this.halka.visible = !!nokta;
    if (nokta) {
      this.halka.position.set(nokta[0], 0.08, -nokta[1]);
      const p = 0.5 + 0.5 * Math.sin(t * 3.5);
      this.halka.scale.setScalar(0.94 + 0.1 * p); this.halkaMat.opacity = 0.65 + 0.25 * p;
    }
  }

  birak() {
    const geolar = new Set(), matlar = new Set(), dokular = new Set();
    this.grup.traverse((o) => {
      if (o.geometry) geolar.add(o.geometry);
      if (o.isInstancedMesh) o.dispose();
      for (const m of [o.material].flat()) if (m) { matlar.add(m); if (m.map) dokular.add(m.map); }
    });
    dokular.forEach((d) => d.dispose()); matlar.forEach((m) => m.dispose()); geolar.forEach((g) => g.dispose());
    this.scene.remove(this.grup);
  }
}
