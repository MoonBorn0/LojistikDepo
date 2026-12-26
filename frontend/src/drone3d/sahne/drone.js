import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
// Dort pervaneli drone, ~0.9 m. Burun +x.
const yerlestir = (g, x, y, z, ry = 0, rz = 0) => { if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry); g.translate(x, y, z); return g.index ? g.toNonIndexed() : g; };
let ortak;
function parcalar() {
  if (ortak) return ortak;
  const kaps = (r, l) => new THREE.CapsuleGeometry(r, l, 6, 14), sil = (a, b, h, n = 18) => new THREE.CylinderGeometry(a, b, h, n);
  const koyu = [], acik = [], cam = [];
  const govde = kaps(0.085, 0.24); govde.rotateZ(Math.PI / 2); govde.scale(1, 0.72, 1.15); acik.push(yerlestir(govde, 0, 0.02, 0));
  const kapak = kaps(0.06, 0.16); kapak.rotateZ(Math.PI / 2); kapak.scale(1, 0.5, 1.1); koyu.push(yerlestir(kapak, -0.03, 0.075, 0));
  const uc = [];
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const x = sx * 0.3, z = sz * 0.31, L = Math.hypot(x, z) - 0.06, a = Math.atan2(-z, x);
    const kol = new THREE.BoxGeometry(L, 0.028, 0.04); acik.push(yerlestir(kol, x / 2 + 0.01, 0.035, z / 2, a));
    koyu.push(yerlestir(sil(0.034, 0.04, 0.07), x, 0.06, z)); acik.push(yerlestir(sil(0.022, 0.022, 0.015), x, 0.103, z));
    koyu.push(yerlestir(sil(0.009, 0.007, 0.16, 8), x * 0.82, -0.07, z * 0.82));
    uc.push([x, 0.108, z, sx * sz]);
  }
  koyu.push(yerlestir(new THREE.BoxGeometry(0.07, 0.055, 0.075), 0.17, -0.06, 0)); // gimbal
  cam.push(yerlestir(sil(0.024, 0.026, 0.03), 0.215, -0.06, 0, 0, Math.PI / 2)); cam.push(yerlestir(new THREE.SphereGeometry(0.016, 10, 8), 0.205, 0.03, 0.05)); cam.push(yerlestir(new THREE.SphereGeometry(0.016, 10, 8), 0.205, 0.03, -0.05));
  const s = new THREE.Shape(); s.moveTo(0, -0.008); s.quadraticCurveTo(0.09, -0.026, 0.185, -0.004); s.lineTo(0.185, 0.006); s.quadraticCurveTo(0.08, 0.014, 0, 0.008);
  const p1 = new THREE.ExtrudeGeometry(s, { depth: 0.003, bevelEnabled: false }).rotateX(-Math.PI / 2), p2 = p1.clone().rotateY(Math.PI);
  return (ortak = { acik: mergeGeometries(acik), koyu: mergeGeometries(koyu), cam: mergeGeometries(cam), pervane: mergeGeometries([p1, p2]), disk: new THREE.CircleGeometry(0.185, 32).rotateX(-Math.PI / 2), uc });
}
export function droneModeli({ ana = false } = {}) {
  const p = parcalar(), g = new THREE.Group(), donen = [];
  const M = (o) => new THREE.MeshStandardMaterial(o);
  const ekle = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; g.add(m); return m; };
  ekle(p.acik, M({ color: ana ? 0xe9ebe8 : 0x30363b, roughness: 0.42, metalness: 0.05 })); ekle(p.koyu, M({ color: ana ? 0x23272a : 0x15181a, roughness: 0.5, metalness: 0.35 })); ekle(p.cam, M({ color: 0x0a0d12, roughness: 0.05, metalness: 0.7 }));
  if (ana) { const b = ekle(new THREE.BoxGeometry(0.1, 0.006, 0.19), M({ color: 0xff6b2c, roughness: 0.5 })); b.position.set(-0.1, 0.108, 0); }
  const pm = M({ color: 0x14171a, roughness: 0.6 }), dm = new THREE.MeshBasicMaterial({ color: 0x20262a, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
  for (const [x, y, z, yon] of p.uc) { const a = new THREE.Mesh(p.pervane, pm); a.position.set(x, y, z); const d = new THREE.Mesh(p.disk, dm); d.position.set(x, y + 0.004, z); g.add(a, d); donen.push([a, yon]); }
  const isik = [0xff2010, 0x18ff50].map((c, i) => { const l = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(6) })); l.position.set(0.3, 0.015, i ? 0.31 : -0.31); g.add(l); return l; });
  let t = Math.random() * 9;
  g.userData.guncelle = (dt, itki = 1) => { t += dt; for (const [a, y] of donen) a.rotation.y += y * dt * 46 * itki; const yan = t % 1.2 < 0.12; isik.forEach((l) => l.scale.setScalar(yan ? 2 : 1)); dm.opacity = 0.16 * Math.min(1, itki); };
  return g;
}
