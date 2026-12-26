// Agac turleri. Her cins tipik olcusunde kurulur, sonra ornegin g..h ve r sinirlarina olceklenir (carpisma hacmi ayni sayilardan gelir).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), ALTIN = 2.39996;
const kure = (r, n, a = 1) => { const l = [[0, 0, 0, a]]; for (let i = 0; i < n; i++) { const t = (i * 6.283) / n + r.aralik(-0.4, 0.4); l.push([Math.cos(t), r.aralik(-0.5, 0.5), Math.sin(t), 1]); } return l; };
// R, H: tipik tac yaricapi ve boyu; loblar: [x, y, z, rx, ry] metre (y tacin ortasindan); yap: yaprak kumesi yari boyu; n: kume sayisi
const CINS = {
  cinar: { R: 3.6, H: 7.2, n: 250, yap: 0.62, renk: [0.23, 0.29, 0.36, 0.5, 0.15, 0.21], govde: 0x8a7d69, kalin: 0.26, dal: 4, loblar: (r) => [[0, 0.5, 0, 2.3, 2.5], ...kure(r, 6).slice(1).map(([x, y, z]) => { const s = r.aralik(1.25, 1.75); return [x * (3.5 - s), y * 3.6 - 0.5, z * (3.5 - s), s, s * 1.05]; }), [r.aralik(-0.7, 0.7), 2.3, r.aralik(-0.7, 0.7), 1.4, 1.25]] },
  ihlamur: { R: 2.6, H: 5.7, n: 200, yap: 0.42, renk: [0.27, 0.32, 0.42, 0.55, 0.11, 0.16], govde: 0x4f4335, kalin: 0.16, dal: 0, loblar: (r) => [[0, -0.2, 0, 2.3, 2.5], [r.aralik(-0.6, 0.6), 1.4, r.aralik(-0.6, 0.6), 1.5, 1.35], [0.9, -0.9, 0.5, 1.6, 1.5], [-0.8, -0.6, -0.8, 1.6, 1.6]] },
  akasya: { R: 2.6, H: 4.9, n: 170, yap: 0.4, renk: [0.19, 0.235, 0.48, 0.62, 0.21, 0.28], govde: 0x5b4a39, kalin: 0.11, dal: 3, loblar: (r) => kure(r, 6, 1).map(([x, y, z], i) => { const s = i ? r.aralik(1.15, 1.5) : 1.7; return [x * (2.5 - s), y * 2 + (i ? 0 : 0.6), z * (2.5 - s), s, s * 0.95]; }) },
  cam: { R: 3.4, H: 3.2, n: 230, yap: 0.42, igne: 1, renk: [0.3, 0.36, 0.3, 0.42, 0.1, 0.15], govde: 0x7a4a34, kalin: 0.19, dal: 5, loblar: (r) => [[0, 0.5, 0, 2, 0.95], ...kure(r, 7).slice(1).map(([x, y, z]) => { const s = r.aralik(1, 1.4); return [x * (3.35 - s), y * 0.8 - 0.2, z * (3.35 - s), s, 0.75]; })] },
  selvi: { R: 0.9, H: 9, n: 190, yap: 0.34, igne: 1, sutun: (t) => Math.min(1, 0.45 + t * 5) * (1 - t) ** 0.62, renk: [0.3, 0.35, 0.32, 0.42, 0.075, 0.115], govde: 0x54432f, kalin: 0.1 },
  kavak: { R: 1.5, H: 11, n: 200, yap: 0.42, sutun: (t) => (0.55 + 0.45 * Math.sin(Math.min(1, t * 1.5) * 1.57)) * (1 - t * t * t) ** 0.7 * (0.85 + 0.15 * Math.sin(t * 23)), renk: [0.21, 0.26, 0.42, 0.55, 0.19, 0.26], govde: 0x8b877a, kalin: 0.13 },
  cali: { R: 1, H: 1.3, n: 60, yap: 0.24, renk: [0.2, 0.3, 0.35, 0.55, 0.12, 0.2], loblar: (r) => [[0, -0.1, 0, 0.8, 0.5], [0.35, 0.1, 0.2, 0.5, 0.42], [-0.35, 0.05, -0.2, 0.52, 0.45]] },
};
function kume(P, N, U, I, m, n0, yon, b, r) { // m merkezli, n0'a bakan bir yaprak dortgeni; isik normali yon
  const e = V(r.aralik(-1, 1), r.aralik(-1, 1), r.aralik(-1, 1)).cross(n0).normalize(), f = n0.clone().cross(e).addScaledVector(n0, r.aralik(-0.7, 0.7)).normalize(), s = P.length / 3; b *= r.aralik(0.8, 1.2);
  for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { P.push(...m.clone().addScaledVector(e, u * b).addScaledVector(f, w * b).toArray()); N.push(...yon.toArray()); U.push((u + 1) / 2, (w + 1) / 2); } I.push(s, s + 1, s + 2, s, s + 2, s + 3);
}
const geo = (P, N, U, I) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); return g; };
function tac(c, r) { // -> [yaprak, koyu ic hacim]; x,z tac yaricapi, y [0,1]
  const P = [], N = [], U = [], I = [], ic = [], merkez = V(0, -c.H * 0.15, 0);
  if (c.sutun) { for (let i = 0; i < c.n; i++) { const t = (i + 0.5) / c.n, a = i * ALTIN, R = c.R * c.sutun(t) * r.aralik(0.68, 0.92), d = V(Math.cos(a), 0.25, Math.sin(a)).normalize(); kume(P, N, U, I, V(Math.cos(a) * R, (t - 0.5) * c.H * 0.97, Math.sin(a) * R), d, d, c.yap, r); } const pr = Array.from({ length: 9 }, (_, i) => new THREE.Vector2(Math.max(0.001, c.R * c.sutun(i / 8.01) * 0.66), (i / 8 - 0.5) * c.H * 0.94)); ic.push(new THREE.LatheGeometry(pr, 7)); }
  else { const L = c.loblar(r), top = L.reduce((s, l) => s + l[3] * l[3], 0); for (const [x, y, z, rx, ry] of L) { const n = Math.round((c.n * rx * rx) / top), kay = r() * 6; for (let i = 0; i < n; i++) { const h = 1 - (2 * (i + 0.5)) / n, a = i * ALTIN + kay, q = Math.sqrt(1 - h * h), d = V(Math.cos(a) * q, h, Math.sin(a) * q), k = r.aralik(0.68, 0.92), m = V(x + d.x * rx * k, y + d.y * ry * k, z + d.z * rx * k); kume(P, N, U, I, m, d, d.clone().multiplyScalar(0.65).add(m.clone().sub(merkez).normalize()).normalize(), c.yap, r); } ic.push(new THREE.IcosahedronGeometry(1, 1).scale(rx * 0.66, ry * 0.66, rx * 0.66).translate(x, y, z)); } }
  const son = (g) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i) / c.R, z = p.getZ(i) / c.R, k = Math.min(1, 1.05 / Math.max(1e-6, Math.hypot(x, z))); p.setXYZ(i, x * k, Math.max(0, Math.min(1.04, p.getY(i) / c.H + 0.5)), z * k); } return g; };
  return [son(geo(P, N, U, I)), son(mergeGeometries(ic.map((g) => (g.index ? g.toNonIndexed() : g))))];
}
function govdeGeo(c, r) { // y: 0 yer, 1 tacin ortasi; kalinlik metre
  const k = c.kalin, L = [new THREE.CylinderGeometry(k * 0.55, k, 1, 8, 4).translate(0, 0.5, 0)], p = L[0].attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + Math.sin(y * 3) * k * 0.7); if (y < 0.02) { p.setX(i, p.getX(i) * 1.35); p.setZ(i, p.getZ(i) * 1.35); } }
  for (let i = 0; i < (c.dal ?? 0); i++) { const a = (i * 6.283) / c.dal + r.aralik(-0.3, 0.3); L.push(new THREE.CylinderGeometry(k * 0.18, k * 0.42, 1, 5).translate(0, 0.5, 0).scale(1, c.igne ? 0.26 : 0.42, 1).applyMatrix4(new THREE.Matrix4().makeShear(0, 0, Math.cos(a) * 3.2, 0, Math.sin(a) * 3.2, 0)).translate(Math.sin(1.7) * k * 0.7, c.igne ? 0.74 : 0.55, 0)); }
  return mergeGeometries(L);
}
function palmiyeTac(r) { // sarkan yapraklar; x,z yaricap, y [0,1]
  const P = [], N = [], U = [], I = [], n = 17; for (let i = 0; i < n; i++) { const a = i * ALTIN, kalk = 0.15 + (0.75 * (i % 6)) / 5, b = r.aralik(0.85, 1), cx = Math.cos(a), sz = Math.sin(a), s0 = P.length / 3; for (let j = 0; j <= 6; j++) { const t = j / 6, R = b * Math.sin(t * 1.5) * (1 - kalk * 0.25), y = 0.45 + kalk * 0.62 * Math.sin(t * 2.2) - (0.75 - kalk * 0.45) * t * t, w = 0.17 * Math.sin(0.35 + t * 2.7); for (const [u, h] of [[-1, -0.09], [0, 0], [1, -0.09]]) { P.push(cx * R - sz * u * w, Math.max(0, y + h * Math.abs(u)), sz * R + cx * u * w); N.push(cx * 0.35 - sz * u * 0.3, 0.9, sz * 0.35 + cx * u * 0.3); U.push((u + 1) / 2, t); } if (j) for (const q of [0, 1]) { const o = s0 + (j - 1) * 3 + q; I.push(o, o + 1, o + 4, o, o + 4, o + 3); } } } return geo(P, N, U, I);
}
function doku(tur) { // 0 genis yaprak, 1 igne, 2 palmiye dali
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), rs = (i, a) => { const v = Math.sin(i * 127.1 + a * 311.7) * 43758.5; return v - Math.floor(v); };
  if (tur === 2) { x.strokeStyle = '#b9b48a'; x.lineWidth = 5; x.beginPath(); x.moveTo(64, 0); x.lineTo(64, 128); x.stroke(); for (let y = 2; y < 128; y += 5) for (const s of [-1, 1]) { const g = 165 + 80 * rs(y, s); x.strokeStyle = `rgb(${g},${g},${g})`; x.lineWidth = 3.4; x.beginPath(); x.moveTo(64, y); x.lineTo(64 + s * 62, y - 14); x.stroke(); } }
  else for (let i = 0; i < (tur ? 95 : 46); i++) { x.save(); const a = rs(i, 1) * 6.283, d = Math.sqrt(rs(i, 2)) * (tur ? 50 : 47); x.translate(64 + Math.cos(a) * d, 64 + Math.sin(a) * d); x.rotate(rs(i, 3) * 6.283); const g = 150 + 105 * rs(i, 4); x.fillStyle = `rgb(${g},${g},${g})`; x.beginPath(); x.ellipse(0, 0, tur ? 15 : 15, tur ? 2.6 : 6.5, 0, 0, 6.3); x.fill(); x.restore(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
// agaclar: [{ x, y, h, g, r, cins }]
export function agacDemeti(agaclar, r) {
  const grup = new THREE.Group(), zaman = { value: 0 }, D = new THREE.Object3D(), renk = new THREE.Color(), std = (o) => new THREE.MeshStandardMaterial(o), ekle = (g, m, l, yer, boya) => { const a = new THREE.InstancedMesh(g, m, l.length); l.forEach((q, i) => { yer(q, i); D.updateMatrix(); a.setMatrixAt(i, D.matrix); if (boya) a.setColorAt(i, boya(q)); }); a.castShadow = a.receiveShadow = true; a.frustumCulled = false; grup.add(a); return a; };
  const yaprak = [0, 1, 2].map((t) => { const m = std({ map: doku(t), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85 }); m.onBeforeCompile = (s) => { s.uniforms.uT = zaman; s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);'); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;').replace('#include <project_vertex>', 'transformed.xz += vec2(sin(uT*1.4+instanceMatrix[3].x*.3+position.x*4.), cos(uT*1.1+instanceMatrix[3].z*.3+position.z*4.))*position.y*.05/length(instanceMatrix[0].xyz);\n#include <project_vertex>'); }; return m; }), koyu = std({ color: 0x23331a, roughness: 1 });
  for (const [ad, c] of Object.entries(CINS)) for (const v of [0, 1, 2]) {
    const l = agaclar.filter((a) => a.cins === ad).filter((_, i) => i % 3 === v); if (!l.length) continue; const [y, ic] = tac(c, r), don = l.map(() => r() * 6.283), [h0, h1, s0, s1, l0, l1] = c.renk, yer = (a, i) => { D.position.set(a.x, a.g, -a.y); D.rotation.set(0, don[i], 0); D.scale.set(a.r, a.h - a.g, a.r); };
    ekle(y, yaprak[c.igne ? 1 : 0], l, yer, () => renk.setHSL(r.aralik(h0, h1), r.aralik(s0, s1), r.aralik(l0, l1))); ekle(ic, koyu, l, yer).castShadow = false;
    if (c.kalin) ekle(govdeGeo(c, r), std({ color: c.govde, roughness: 1 }), l, (a, i) => { D.position.set(a.x, 0, -a.y); D.rotation.set(0, don[i], 0); const k = 0.45 + (0.55 * a.r) / c.R; D.scale.set(k, a.g + (a.h - a.g) * 0.5, k); });
  }
  const p = agaclar.filter((a) => a.cins === 'palmiye'); if (p.length) { ekle(palmiyeTac(r), yaprak[2], p, (a) => { D.position.set(a.x, a.g, -a.y); D.rotation.set(0, r() * 6.283, 0); D.scale.set(a.r, a.h - a.g, a.r); }, () => renk.setHSL(r.aralik(0.21, 0.27), r.aralik(0.38, 0.5), r.aralik(0.19, 0.26))); const pr = Array.from({ length: 41 }, (_, i) => new THREE.Vector2(0.17 + (i % 2) * 0.025 + (i < 3 ? 0.07 : 0) + (i > 37 ? 0.06 : 0), i / 40)); ekle(new THREE.LatheGeometry(pr, 9), std({ color: 0x7d6a52, roughness: 1 }), p, (a) => { D.position.set(a.x, 0, -a.y); D.rotation.set(0, 0, 0); D.scale.set(1, a.g + (a.h - a.g) * 0.47, 1); }); }
  return { grup, guncelle(t) { zaman.value = t; } };
}
