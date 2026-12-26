// Kuslar: iki eklemli kanat, cirpma vertex shader'da. Cekirdek (x, y, z yukari) -> three (x, z, -y)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const CINS = { // aciklik (m), cirpma (Hz), govde / sirt / kanat ucu / gaga renkleri, kanat genisligi
  marti: { a: 1.3, hz: 2.5, suz: 0.55, govde: 0xf2f2ee, sirt: 0x9aa3aa, uc: 0x17191b, gaga: 0xe0a62a, bas: 0xf4f4f0, en: 0.17 },
  guvercin: { a: 0.68, hz: 6, suz: 0.15, govde: 0x7d8894, sirt: 0x97a1aa, uc: 0x353c44, gaga: 0x3b3836, bas: 0x3d5a5a, en: 0.13 },
  karga: { a: 0.95, hz: 3.5, suz: 0.25, govde: 0x3a3c3f, sirt: 0x222427, uc: 0x121315, gaga: 0x141414, bas: 0x18191b, en: 0.2 },
};
function geometri(c) { // burun +x, kanat acikligi z
  const Y = c.a / 2, boy = c.a * 0.36, L = [], renk = (g, f) => { const P = g.attributes.position, R = new Float32Array(P.count * 3), W = new Float32Array(P.count * 2); for (let i = 0; i < P.count; i++) { const k = new THREE.Color(f(P.getX(i), P.getY(i), P.getZ(i))); R.set([k.r, k.g, k.b], i * 3); } g.setAttribute('color', new THREE.BufferAttribute(R, 3)); g.setAttribute('aKanat', new THREE.BufferAttribute(W, 2)); g.deleteAttribute('uv'); return g; };
  const profil = [[0.001, -0.5], [0.05, -0.42], [0.1, -0.2], [0.125, 0.02], [0.105, 0.2], [0.07, 0.31], [0.075, 0.38], [0.062, 0.45], [0.001, 0.5]].map(([y, x]) => new THREE.Vector2(y * boy, x * boy));
  L.push(renk(new THREE.LatheGeometry(profil, 10).rotateZ(-Math.PI / 2), (x, y) => (x > boy * 0.27 ? c.bas : y > boy * 0.03 ? c.sirt : c.govde)));
  L.push(renk(new THREE.ConeGeometry(boy * 0.028, boy * 0.13, 6).rotateZ(-Math.PI / 2).translate(boy * 0.54, -boy * 0.01, 0), () => c.gaga));
  const kuyruk = new THREE.CircleGeometry(boy * 0.36, 7, Math.PI - 0.38, 0.76).rotateX(-Math.PI / 2).translate(-boy * 0.36, boy * 0.01, 0); L.push(renk(kuyruk, (x) => (x < -boy * 0.62 ? c.uc : c.govde)));
  for (const t of [-1, 1]) { // kanat: omuzdan uca kesitler; on kenar bilekte one, ucta geriye
    const kes = [[0, 0.32, 0], [0.22, 0.42, 0.05], [0.45, 0.47, 0.06], [0.62, 0.38, 0], [0.8, 0.17, -0.18], [0.93, -0.03, -0.3], [1, -0.2, -0.34]].map(([s, on, arka], i) => [s, on * c.en * 1.5, (i < 3 ? -0.62 + arka : -0.55 + arka * 0.6) * c.en * 1.5]), P = [], R = [], W = [], I = [];
    kes.forEach(([s, on, arka], i) => { for (const [n, x] of [on, on * 0.55 + arka * 0.45, arka].entries()) { P.push(x, boy * 0.035 + (n === 1 ? 0.012 * (1 - s) : 0), t * (boy * 0.07 + s * Y)); const k = new THREE.Color(s > 0.85 || (n === 2 && s > 0.1) ? c.uc : c.sirt); if (n === 2 && s <= 0.85) k.lerp(new THREE.Color(c.sirt), 0.55); R.push(k.r, k.g, k.b); W.push(t * s, Math.max(0, s - 0.45)); } if (i) { const a = (i - 1) * 3; for (const j of [0, 1]) I.push(a + j, a + j + 1, a + j + 3, a + j + 1, a + j + 4, a + j + 3); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(R, 3)); g.setAttribute('aKanat', new THREE.Float32BufferAttribute(W, 2)); g.setIndex(I); g.computeVertexNormals(); if (g.attributes.normal.getY(4) < 0) { g.setIndex(I.reverse()); g.computeVertexNormals(); } L.push(g); // iki kanadin da ustu yukari baksin
  }
  return mergeGeometries(L);
}
export class KusSurusu {
  constructor(scene, enCok) {
    this.scene = scene; this.t = { value: 0 }; this.D = new THREE.Object3D(); this.D.rotation.order = 'YZX'; this.yat = new WeakMap(); this.ag = {};
    for (const [ad, c] of Object.entries(CINS)) {
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }); m.onBeforeCompile = (s) => { s.uniforms.uT = this.t;
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aKanat; attribute vec2 aFaz; uniform float uT;').replace('#include <begin_vertex>', `#include <begin_vertex>
          float suz = smoothstep(${(1 - c.suz * 2).toFixed(2)}, ${(1.3 - c.suz * 2).toFixed(2)}, sin(uT*.7 + aFaz.x*37.)); suz *= 1.-aFaz.y; // aFaz.y: tirmaniyor, hep cirpar
          float w = (uT*${c.hz.toFixed(1)} + aFaz.x*9.)*6.2832, o = mix(sin(w)*.75+.12, .13, suz), b = mix(sin(w-1.1)*.7-.1, -.12, suz), s = abs(aKanat.x), z = ${(c.a / 2).toFixed(3)};
          if (s > 0.) { float ic = min(s,.45), dis = aKanat.y; transformed.y += z*(ic*sin(o) + dis*sin(o+b)); transformed.z -= sign(aKanat.x)*z*(ic*(1.-cos(o)) + dis*(1.-cos(o+b))); }`); };
      const a = new THREE.InstancedMesh(geometri(c), m, enCok); a.geometry.setAttribute('aFaz', new THREE.InstancedBufferAttribute(new Float32Array(enCok * 2), 2)); a.castShadow = true; a.frustumCulled = false; a.count = 0; scene.add(a); this.ag[ad] = a;
    }
  }
  guncelle(kuslar, t, dt) {
    this.t.value = t; const { D } = this; for (const a of Object.values(this.ag)) a.count = 0;
    for (const o of kuslar) {
      const a = this.ag[o.cins], i = a.count, [x, y, z] = o.v, yaw = Math.atan2(y, x), e = this.yat.get(o) ?? { yaw, b: 0 }; if (i >= a.instanceMatrix.count) continue; a.count++;
      const f = Math.atan2(Math.sin(yaw - e.yaw), Math.cos(yaw - e.yaw)), g = 1 - Math.exp(-dt * 4); e.yaw += f * g; e.b += (Math.max(-0.8, Math.min(0.8, f * 1.6)) - e.b) * g; this.yat.set(o, e);
      D.position.set(o.k[0], o.k[2], -o.k[1]); D.rotation.set(-e.b, e.yaw, Math.max(-0.5, Math.min(0.6, Math.atan2(z, Math.hypot(x, y) + 0.1) * 0.8))); D.updateMatrix(); a.setMatrixAt(i, D.matrix); a.geometry.attributes.aFaz.setXY(i, o.faz, z > 1 ? 1 : 0);
    }
    for (const a of Object.values(this.ag)) { a.instanceMatrix.needsUpdate = true; a.geometry.attributes.aFaz.needsUpdate = true; }
  }
}
