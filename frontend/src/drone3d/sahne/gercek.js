import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { rastgele } from '../cekirdek/rastgele.js';
import { cepheMalzemesi, zeminMalzemesi } from './cephe.js';
import { droneModeli } from './drone.js';
import { bolgeZemin, bolgeBinalar, SokakTrafigi } from './bolge.js';
import { boyunca } from '../cekirdek/sokak.js';
import { agacDemeti } from './agac.js';
import { sokakCiz } from './sokak.js';
import { KusSurusu } from './kus.js';
import { KargoSahne } from './kargo.js';

const STIL = { cam: 0, serit: 1, tugla: 2, beton: 3 }, Y = new THREE.Vector3(0, 1, 0);
const v3 = (p) => new THREE.Vector3(p[0], p[2], -p[1]), kis = THREE.MathUtils.clamp, ara = THREE.MathUtils.smoothstep;
const mat = (k, kucult = 1) => new THREE.Matrix4().compose(v3(k), new THREE.Quaternion().setFromAxisAngle(Y, k[6] || 0), new THREE.Vector3(k[3] * kucult, k[5] * kucult, k[4] * kucult));
const std = (o) => new THREE.MeshStandardMaterial(o);

export class GercekSahne {
  constructor(renderer, sehir) {
    this.r = renderer; this.sehir = sehir; this.scene = new THREE.Scene(); this.uGece = { value: 0 }; this.rnd = rastgele(sehir.seed + 99); this.t = 0; this.saat = 12;
    this.#gokyuzu(); this.#zemin(); this.#binalar(); this.#yapilar(); this.#agaclar(); this.#sokak(); this.#arabalar(); this.#ufuk();
    this.drone = droneModeli({ ana: true }); this.scene.add(this.drone); this.trafik = []; this.engeller = new Map(); this.kuslar = new KusSurusu(this.scene, 60); this.kargo = new KargoSahne(this.scene);
    this.farIsik = new THREE.SpotLight(0xfff2dc, 0, 45, 0.55, 0.6, 1.6); this.scene.add(this.farIsik, this.farIsik.target);
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }
  #gokyuzu() {
    const s = this.scene; this.sky = new Sky(); this.sky.scale.setScalar(2500); const u = this.sky.material.uniforms; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.006; u.mieDirectionalG.value = 0.82;
    if (u.cloudCoverage) { u.cloudCoverage.value = 0.38; u.cloudDensity.value = 0.45; }
    s.add(this.sky); this.gunes = new THREE.DirectionalLight(0xffffff, 3); const g = this.gunes; g.castShadow = true; g.shadow.mapSize.set(4096, 4096); const c = g.shadow.camera; c.left = c.bottom = -110; c.right = c.top = 110; c.near = 10; c.far = 700; g.shadow.bias = -0.0003; g.shadow.normalBias = 0.25; s.add(g, g.target);
    this.dolgu = new THREE.HemisphereLight(0xbcd2e8, 0x57524a, 0.4); s.add(this.dolgu); s.fog = new THREE.FogExp2(0xbfcad3, 0.0016);
    const y = new Float32Array(1500 * 3); for (let i = 0; i < 1500; i++) { const a = this.rnd.aralik(0, 6.28), h = this.rnd.aralik(0.04, 1), r = Math.sqrt(1 - h * h); y.set([Math.cos(a) * r * 2000, h * 2000, Math.sin(a) * r * 2000], i * 3); }
    this.yildiz = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(y, 3)), new THREE.PointsMaterial({ color: 0xcfd8ff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false })); s.add(this.yildiz);
  }
  #zemin() {
    if (this.sehir.bolge) { this.yer = bolgeZemin(this.sehir.bolge, this.scene, this); return; }
    const g = new THREE.PlaneGeometry(5000, 5000).rotateX(-Math.PI / 2), m = new THREE.Mesh(g, zeminMalzemesi(this.sehir, this)); m.receiveShadow = true; this.scene.add(m);
    const cim = std({ color: 0x4d6a35, roughness: 1 }), yol = std({ color: 0xa89b83, roughness: 1 });
    cim.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vQ;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvQ=(modelMatrix*vec4(position,1.)).xz;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vQ; float hh(vec2 p){p=fract(p*vec2(123.3,456.2));p+=dot(p,p+45.3);return fract(p.x*p.y);} float gg(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hh(i),hh(i+vec2(1,0)),f.x),mix(hh(i+vec2(0,1)),hh(i+vec2(1,1)),f.x),f.y);}').replace('#include <color_fragment>', 'diffuseColor.rgb *= .6+.5*gg(vQ*.16)+.35*gg(vQ*3.);'); };
    for (const b of this.sehir.bloklar) if (b.tur === 'park') {
      const w = b.x1 - b.x0, d = b.y1 - b.y0, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; const yap = (gx, gz, y, ma, ry = 0) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(gx, gz).rotateX(-Math.PI / 2).rotateY(ry), ma); p.position.set(cx, y, -cy); p.receiveShadow = true; this.scene.add(p); };
      yap(w - 7, d - 7, 0.05, cim); const a = Math.atan2(d - 7, w - 7), L = Math.hypot(w - 7, d - 7) - 5; yap(L, 2.6, 0.08, yol, a); yap(L, 2.6, 0.09, yol, -a);
      const h = new THREE.Mesh(new THREE.CircleGeometry(6, 40).rotateX(-Math.PI / 2), yol); h.position.set(cx, 0.1, -cy); h.receiveShadow = true; this.scene.add(h);
      const su = new THREE.Mesh(new THREE.CircleGeometry(2.8, 40).rotateX(-Math.PI / 2), std({ color: 0x24424a, roughness: 0.06, metalness: 0.4 })); su.position.set(cx, 0.45, -cy); const kn = new THREE.Mesh(new THREE.TorusGeometry(2.9, 0.22, 10, 40).rotateX(Math.PI / 2), std({ color: 0xbab3a4, roughness: 0.9 })); kn.position.set(cx, 0.4, -cy); kn.castShadow = true; this.scene.add(su, kn);
    }
  }
  #kutuDemeti(liste, malzeme, golge = true) { // liste: Matrix4[]; birim 2x2x2 kutu
    if (!liste.length) return null; const m = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), malzeme, liste.length); liste.forEach((x, i) => m.setMatrixAt(i, x)); m.castShadow = golge; m.receiveShadow = true; m.frustumCulled = false; this.scene.add(m); return m;
  }
  #bolgeBinalari() {
    const { duvar, bilgi, cati } = bolgeBinalar(this.sehir, this.rnd), m = this.#kutuDemeti(duvar.map((k) => mat(k)), cepheMalzemesi(this));
    m.geometry.setAttribute('aBilgi', new THREE.InstancedBufferAttribute(new Float32Array(bilgi), 4)); m.geometry.setAttribute('aYari', new THREE.InstancedBufferAttribute(new Float32Array(duvar.flatMap((k) => [k[3], k[5], k[4]])), 3));
    const c = new THREE.Mesh(cati, std({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide })); c.castShadow = c.receiveShadow = true; this.scene.add(c); 
    this.#kutuDemeti(this.sehir.bolge.iskeleler.flatMap(({ p, w }) => p.slice(1).map((q, i) => mat([(q[0] + p[i][0]) / 2, (q[1] + p[i][1]) / 2, -0.35, Math.hypot(q[0] - p[i][0], q[1] - p[i][1]) / 2 + w / 4, w / 2, 0.35, Math.atan2(q[1] - p[i][1], q[0] - p[i][0])]))), std({ color: 0x8a8073, roughness: 0.95 }));
  }
  #binalar() {
    if (this.sehir.bolge) return this.#bolgeBinalari();
    const { binalar, kutular } = this.sehir, r = this.rnd, M = [], B = [], H = [], cati = [], koyu = [], parapet = [];
    for (const b of binalar) b.parcalar.forEach((pi, n) => {
      const k = kutular[pi].k; M.push(mat(k)); B.push(STIL[b.stil], b.ton, k[2] - k[5], k[2] + k[5]); H.push(k[3], k[5], k[4]);
      const ust = k[2] + k[5], co = Math.cos(k[6]), si = Math.sin(k[6]), yer = (x, y, z, hx, hy, hz) => [k[0] + co * x - si * y, k[1] + si * x + co * y, z, hx, hy, hz, k[6]];
      for (const [x, y, hx, hy] of [[0, k[4] - 0.15, k[3], 0.15], [0, -k[4] + 0.15, k[3], 0.15], [k[3] - 0.15, 0, 0.15, k[4]], [-k[3] + 0.15, 0, 0.15, k[4]]]) parapet.push(mat(yer(x, y, ust + 0.3, hx, hy, 0.35)));
      if (n === b.parcalar.length - 1) {
        const buyuk = ust > 50, a = Math.max(0.5, k[3] - 2.4), c = Math.max(0.5, k[4] - 2.4);
        cati.push(mat(yer(r.aralik(-a, a) * 0.4, r.aralik(-c, c) * 0.4, ust + (buyuk ? 1.7 : 0.7), Math.min(3.2, a * 0.5), Math.min(2.4, c * 0.5), buyuk ? 1.7 : 0.7)));
        for (let i = 0, s = r.tam(3, 8); i < s; i++) koyu.push(mat(yer(r.aralik(-a, a), r.aralik(-c, c), ust + 0.45, r.aralik(0.4, 1.3), r.aralik(0.4, 0.9), r.aralik(0.3, 0.65))));
        if (ust > 85) koyu.push(mat(yer(0, 0, ust + 3, 0.09, 0.09, 3)));
      }
    });
    const m = this.#kutuDemeti(M, cepheMalzemesi(this)); m.geometry.setAttribute('aBilgi', new THREE.InstancedBufferAttribute(new Float32Array(B), 4)); m.geometry.setAttribute('aYari', new THREE.InstancedBufferAttribute(new Float32Array(H), 3));
    this.#kutuDemeti(parapet, std({ color: 0x8d8a82, roughness: 0.9 })); this.#kutuDemeti(cati, std({ color: 0x7b7a76, roughness: 0.85 })); this.#kutuDemeti(koyu, std({ color: 0x9ea3a4, roughness: 0.55, metalness: 0.5 }));
  }
  #yapilar() {
    const celik = [], cam = [], beton = [], sari = [], kir = [];
    const cubuk = (a, b, k, h) => { const d = b.map((v, i) => v - a[i]), L = Math.hypot(...d), m = new THREE.Matrix4().compose(v3(a.map((v, i) => (v + b[i]) / 2)), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), v3(d).divideScalar(L)), new THREE.Vector3(L / 2, k, k)); h.push(m); };
    for (const o of this.sehir.kutular) {
      const k = o.k, [cx, cy, cz, hx, hy, hz, yaw] = k, co = Math.cos(yaw), si = Math.sin(yaw), P = (x, y, z) => [cx + co * x - si * y, cy + si * x + co * y, cz + z];
      if (o.tur === 'kopru') {
        const u = hx > hy, L = u ? hx : hy, g = u ? hy : hx, Q = (l, y, z) => (u ? P(l, y, z) : P(y, l, z)); for (const z of [-1, 1]) celik.push(mat([cx, cy, cz + z * (hz - 0.15), hx, hy, 0.15, 0]));
        cam.push(mat([cx, cy, cz, hx - (u ? 0 : 0.08), hy - (u ? 0.08 : 0), hz - 0.25, 0])); const n = Math.max(2, Math.round(L / 1.6)); for (let i = 0; i < n; i++) for (const s of [-1, 1]) { const l0 = -L + (2 * L * i) / n, l1 = -L + (2 * L * (i + 1)) / n; cubuk(Q(l0, s * (g - 0.06), -hz + 0.2), Q(l0, s * (g - 0.06), hz - 0.2), 0.055, celik); cubuk(Q(l0, s * (g - 0.06), i % 2 ? -hz + 0.2 : hz - 0.2), Q(l1, s * (g - 0.06), i % 2 ? hz - 0.2 : -hz + 0.2), 0.045, celik); }
      } else if (o.tur === 'iskelet') {
        const kat = Math.max(2, Math.floor((2 * hz) / 3.6)), a = (2 * hz) / kat; for (let i = 0; i <= kat; i++) beton.push(mat([cx, cy, Math.max(0.12, i * a - 0.14), hx, hy, 0.13, 0]));
        const nx = Math.round(hx / 2.6), ny = Math.round(hy / 2.6); for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) beton.push(mat([cx - hx + 0.3 + ((2 * hx - 0.6) * i) / nx, cy - hy + 0.3 + ((2 * hy - 0.6) * j) / ny, hz, 0.24, 0.24, hz, 0])); beton.push(mat([cx, cy, hz, 2.6, 2, hz, 0]));
      } else if (o.tur === 'vinc-direk' || o.tur === 'vinc-kol') {
        const dik = o.tur === 'vinc-direk', L = dik ? hz : hx, A = dik ? hx : hy, C = dik ? hy : hz, Q = dik ? (l, a, c) => P(a, c, l) : (l, a, c) => P(l, a, c), n = Math.round(L / A), e = 0.88; for (const [a, c] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) cubuk(Q(-L, a * A * e, c * C * e), Q(L, a * A * e, c * C * e), 0.1, sari);
        for (let i = 0; i < n; i++) { const l0 = -L + (2 * L * i) / n, l1 = -L + (2 * L * (i + 1)) / n, s = i % 2 ? 1 : -1; for (const c of [-1, 1]) { cubuk(Q(l0, -s * A * e, c * C * e), Q(l1, s * A * e, c * C * e), 0.045, sari); cubuk(Q(l0, c * A * e, -s * C * e), Q(l1, c * A * e, s * C * e), 0.045, sari); } }
        if (!dik) { beton.push(mat([...P(-L + 1.8, 0, 0), 1.6, A * 0.8, C * 0.95, yaw])); const u = P(-L + 7, 0, 0); kir.push(mat([u[0], u[1], u[2], 0.95, 0.85, 0.95, yaw])); }
      }
    }
    this.#kutuDemeti(celik, std({ color: 0x3c444a, roughness: 0.5, metalness: 0.7 })); const c = this.#kutuDemeti(cam, new THREE.MeshPhysicalMaterial({ color: 0x9fb8bd, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.38, depthWrite: false }), false); if (c) c.renderOrder = 3;
    this.#kutuDemeti(beton, std({ color: 0x9c978d, roughness: 0.95 })); this.#kutuDemeti(sari, std({ color: 0xe0a21a, roughness: 0.55, metalness: 0.2 })); this.#kutuDemeti(kir, std({ color: 0xdedbd2, roughness: 0.6 }));
  }
  #agaclar() {
    const s = this.sehir, r = this.rnd; // uretilmis sehirde tac kuresi bellidir; cins ona gore secilir
    const l = s.agaclar ?? s.kureler.map(({ k }) => ({ x: k[0], y: k[1], r: k[3], g: k[2] - k[3], h: k[2] + k[3], cins: r.sec(['cinar', 'ihlamur', 'akasya']) }));
    this.agac = agacDemeti(l, r); this.scene.add(this.agac.grup); if (s.bolge) sokakCiz(s, this.scene, this.uGece, r);
  }
  #sokak() { // alcak direkler: carpisma verisinde olmadiklari icin 4 m altinda
    const direk = [], bas = [], s = this.sehir;
    for (const y of s.yollar) for (let l = -y.yari + 14; l < y.yari - 10; l += 26) for (const t of [-1, 1]) { const u = y.orta + t * (y.genislik / 2 - 2.5), i = y.orta + t * (y.genislik / 2 - 3.6), P = (a) => (y.dik ? [a, l] : [l, a]); direk.push(mat([...P(u), 1.9, 0.05, 0.05, 1.9, 0])); direk.push(mat([...P((u + i) / 2), 3.8, y.dik ? 0.6 : 0.04, y.dik ? 0.04 : 0.6, 0.04, 0])); bas.push(mat([...P(i), 3.74, 0.22, 0.13, 0.04, y.dik ? 0 : Math.PI / 2])); }
    if (s.bolge) for (const y of s.bolge.yollar) { let t = 1; if (y.w >= 5) for (const [x0, y0, a] of boyunca(y.p, 27)) { t = -t; const nx = -Math.sin(a) * t, ny = Math.cos(a) * t, u = y.w / 2 + 0.45, P = (d) => [x0 + nx * d, y0 + ny * d], yaw = Math.atan2(ny, nx); if (s.suda(...P(u)) || direk.length > 1400) continue; direk.push(mat([...P(u), 1.9, 0.05, 0.05, 1.9, 0]), mat([...P(u - 0.55), 3.8, 0.6, 0.04, 0.04, yaw])); bas.push(mat([...P(u - 1.1), 3.74, 0.22, 0.13, 0.04, yaw])); } }
    this.#kutuDemeti(direk, std({ color: 0x2d3336, roughness: 0.6, metalness: 0.5 })); this.lamba = std({ color: 0xd9d4c5, emissive: 0xffb765, emissiveIntensity: 0 }); this.#kutuDemeti(bas, this.lamba, false);
    // lambalarin yere dusen isigi (ucuz: toplamali lekeler)
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 2, 32, 32, 32); g.addColorStop(0, 'rgba(255,176,96,1)'); g.addColorStop(0.4, 'rgba(255,160,80,.35)'); g.addColorStop(1, 'rgba(255,150,70,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    this.leke = new THREE.InstancedMesh(new THREE.PlaneGeometry(15, 15).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }), bas.length); const p = new THREE.Vector3(), m4 = new THREE.Matrix4(); bas.forEach((m, i) => { p.setFromMatrixPosition(m); this.leke.setMatrixAt(i, m4.makeTranslation(p.x, 0.13, p.z)); }); this.leke.frustumCulled = false; this.scene.add(this.leke);
  }
  #arabalar() {
    const r = this.rnd, s = new THREE.Shape([[-2.15, 0.35], [-2.15, 0.85], [-1.5, 0.98], [-1.0, 1.42], [0.45, 1.45], [1.15, 0.98], [2.05, 0.82], [2.18, 0.6], [2.18, 0.35]].map((p) => new THREE.Vector2(...p))), gv = new THREE.ExtrudeGeometry(s, { depth: 1.5, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.12, bevelSegments: 2 }).translate(0, 0, -0.75);
    const camS = new THREE.Shape([[-1.38, 0.98], [-0.95, 1.37], [0.4, 1.4], [1.0, 0.98]].map((p) => new THREE.Vector2(...p))), yan = new THREE.ExtrudeGeometry(camS, { depth: 1.76, bevelEnabled: false }).translate(0, 0, -0.88), on = new THREE.PlaneGeometry(1.42, 0.68).rotateY(Math.PI / 2).rotateZ(0.98).translate(0.925, 1.28, 0), ark = new THREE.PlaneGeometry(1.42, 0.55).rotateY(-Math.PI / 2).rotateZ(-0.86).translate(-1.385, 1.245, 0);
    const tk = [[-1.35, 0.8], [1.35, 0.8], [-1.35, -0.8], [1.35, -0.8]].map(([x, z]) => new THREE.CylinderGeometry(0.34, 0.34, 0.24, 16).rotateX(Math.PI / 2).translate(x, 0.34, z)); const f = (x) => mergeGeometries([0.58, -0.58].map((z) => new THREE.BoxGeometry(0.05, 0.13, 0.32).translate(x, 0.7, z)));
    const birlestir = (l) => mergeGeometries(l.map((g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; }));
    this.arac = []; const renkler = [0xe6e6e2, 0xe6e6e2, 0x16181a, 0x16181a, 0x8d9296, 0x8d9296, 0x5d6468, 0x7c1c1a, 0x1f3652, 0x2f4a3b, 0xd9b233];
    for (const y of this.sehir.yollar) { const yb = y.genislik / 2 - 3.2; for (const t of [-1, 1]) { let l = -y.yari; while ((l += r.aralik(9, 48)) < y.yari) this.arac.push({ y, t, l, e: yb * r.sec([0.25, 0.72]), v: r.aralik(8, 13) }); } }
    this.park = []; if (this.sehir.bolge) { // hareketli araclar basta, park edenler sonda ve sabit
      const b = this.sehir.bolge; this.sokak = new SokakTrafigi(b, r); this.arac = this.sokak.arac;
      const kavsak = [...this.sokak.dugum.values()].filter((d) => d.cik.length > 2).map((d) => d.p);
      for (const y of b.yollar) if (y.tur === 'residential' && y.w >= 5) for (const [x, z, a] of boyunca(y.p, 5.6)) { const u = y.w / 2 + 0.55, q = [x - Math.sin(a) * u, z + Math.cos(a) * u]; if (r() < 0.5 && this.park.length < 700 && !kavsak.some((k) => Math.hypot(k[0] - q[0], k[1] - q[1]) < 9) && !this.sehir.suda(...q)) this.park.push([...q, r() < 0.5 ? a : a + Math.PI]); }
    }
    const n = this.arac.length + this.park.length; this.farOn = new THREE.MeshStandardMaterial({ color: 0xf4f1e6, emissive: 0xfff0d2, emissiveIntensity: 0.1 }); this.farArka = new THREE.MeshStandardMaterial({ color: 0x5a0d0a, emissive: 0xff1a08, emissiveIntensity: 0.1 });
    this.aracAg = [[gv, std({ color: 0xffffff, roughness: 0.28, metalness: 0.45 })], [birlestir([yan, on, ark]), std({ color: 0x0b0f12, roughness: 0.06, metalness: 0.6, side: THREE.DoubleSide })], [birlestir(tk), std({ color: 0x121314, roughness: 0.9 })], [f(2.24), this.farOn], [f(-2.22), this.farArka]].map(([g, m], i) => { const a = new THREE.InstancedMesh(g, m, n); a.castShadow = i < 1; a.receiveShadow = true; a.frustumCulled = false; this.scene.add(a); return a; }); const c = new THREE.Color(); for (let i = 0; i < n; i++) this.aracAg[0].setColorAt(i, c.set(r.sec(renkler)));
    { const D = new THREE.Object3D(); this.park.forEach((q, i) => { D.position.set(q[0], 0, -q[1]); D.rotation.y = q[2]; D.updateMatrix(); this.aracAg.forEach((m, j) => { if (j > 2) D.scale.setScalar(0); D.updateMatrix(); m.setMatrixAt(this.arac.length + i, D.matrix); }); D.scale.setScalar(1); }); if (this.sokak) return; }
    // Kesisen yollar isikla nobetlesir; ayni seritteki araclar birbirine girmez
    this.kavsak = { dik: this.sehir.yollar.filter((y) => y.dik), yat: this.sehir.yollar.filter((y) => !y.dik) };
    this.serit = new Map(); for (const a of this.arac) { const k = `${a.y.dik}|${a.y.orta}|${a.t}|${a.e}`; if (!this.serit.has(k)) this.serit.set(k, []); this.serit.get(k).push(a); }
  }
  #arabaIlerlet(dt) {
    if (this.sokak) { const D = new THREE.Object3D(); this.sokak.ilerlet(dt); this.arac.forEach((o, i) => { if (!o.x) return; D.position.set(o.x[0], 0, -o.x[1]); D.rotation.y = o.x[2]; D.updateMatrix(); for (const m of this.aracAg) m.setMatrixAt(i, D.matrix); }); for (const m of this.aracAg) m.instanceMatrix.needsUpdate = true; this.yer.zaman.value = this.t; return; }
    const faz = (this.t % 24) / 24, D = new THREE.Object3D(); let i = 0;
    for (const l of this.serit.values()) { // t: ilerleme yonu isareti
      const y = l[0].y, obur = y.dik ? this.kavsak.yat : this.kavsak.dik, yesil = y.dik ? faz < 0.43 : faz > 0.5 && faz < 0.93; l.sort((a, b) => (a.l - b.l) * a.t);
      l.forEach((a, n) => { const on = l[(n + 1) % l.length]; let bos = l.length > 1 ? (on.l - a.l) * a.t : 99; if (bos <= 0) bos += 2 * y.yari; bos -= 6.5;
        if (!yesil) for (const o of obur) { const d = (o.orta - a.l) * a.t - o.genislik / 2 - 3.4; if (d > -1.5) bos = Math.min(bos, Math.max(0, d)); }
        const h = Math.min(a.v, Math.max(0, bos) * 0.9); a.h = (a.h ?? h) + kis(h - (a.h ?? h), -9 * dt, 3 * dt); a.l += a.h * a.t * dt; if (a.l * a.t > y.yari) a.l -= 2 * y.yari * a.t; });
    }
    for (const a of this.arac) { const y = a.y; if (y.dik) { D.position.set(y.orta + a.t * a.e, 0, -a.l); D.rotation.y = (a.t * Math.PI) / 2; } else { D.position.set(a.l, 0, -(y.orta - a.t * a.e)); D.rotation.y = a.t > 0 ? 0 : Math.PI; } D.updateMatrix(); for (const m of this.aracAg) m.setMatrixAt(i, D.matrix); i++; }
    for (const m of this.aracAg) m.instanceMatrix.needsUpdate = true;
  }
  #ufuk() { // sehrin disinda sise karisan siluet
    const r = this.rnd, M = [], B = [], H = [], b = this.sehir.bolge; for (let i = 0; i < (b ? 3200 : 900); i++) { const a = r.aralik(0, 6.283), u = b ? 0.72 + 2.7 * r() ** 1.7 : r.aralik(1.0, 3.4), x = Math.cos(a) * this.sehir.X * 1.45 * u, y = Math.sin(a) * this.sehir.Y * 1.45 * u; if (Math.abs(x) < this.sehir.X + 34 && Math.abs(y) < this.sehir.Y + 34) continue; if (this.sehir.suda?.(kis(x, -this.sehir.X - 50, this.sehir.X + 50), kis(y, -this.sehir.Y - 50, this.sehir.Y + 50))) continue; const h = r.aralik(9, this.sehir.bolge && this.sehir.bolge.id !== 'levent' ? 22 : 30) + (r() < 0.12 && (!this.sehir.bolge || this.sehir.bolge.id === 'levent') ? r.aralik(20, 80) : 0), hx = r.aralik(8, 18), hy = r.aralik(8, 18); M.push(mat([x, y, h / 2, hx, hy, h / 2, 0])); B.push(r.tam(1, 3), r(), 0, h); H.push(hx, h / 2, hy); }
    const m = this.#kutuDemeti(M, cepheMalzemesi(this), false); m.geometry.setAttribute('aBilgi', new THREE.InstancedBufferAttribute(new Float32Array(B), 4)); m.geometry.setAttribute('aYari', new THREE.InstancedBufferAttribute(new Float32Array(H), 3));
  }
  saatAyarla(saat) {
    this.saat = saat; const a = ((saat - 6) / 12) * Math.PI, h = Math.sin(a), yon = new THREE.Vector3(Math.cos(a) * 0.86, h, 0.42 + 0.2 * Math.cos(a)).normalize(), e = yon.y, gun = ara(e, -0.06, 0.16), alt = ara(e, -0.02, 0.42); this.yon = e > 0.02 ? yon : new THREE.Vector3(0.45, 0.75, 0.35).normalize();
    this.uGece.value = 1 - ara(e, 0.0, 0.2); this.sky.material.uniforms.sunPosition.value.copy(yon).multiplyScalar(1000); this.sky.visible = e > -0.12;
    const s = this.scene, G = this.uGece.value; this.gunes.color.setRGB(1, 0.62 + 0.34 * alt, 0.36 + 0.54 * alt); this.gunes.intensity = 0.05 + gun * (2.2 + 2.0 * alt); if (e <= 0.02) { this.gunes.color.set(0x8fa8d8); this.gunes.intensity = 0.7; }
    this.dolgu.color.set(0x9db4d6).lerp(new THREE.Color(0xc6d8ea), gun); this.dolgu.intensity = 0.75 - 0.47 * gun; const sis = new THREE.Color(0x131c30).lerp(new THREE.Color(0xd59a72).lerp(new THREE.Color(0xb4c4d2), alt), gun); if (this.sehir.bolge) sis.lerp(new THREE.Color(0xe9eef2), 0.55 * gun * alt); s.fog.color.copy(sis); s.background = sis.clone(); s.fog.density = 0.0018 - 0.0009 * alt;
    this.yildiz.material.opacity = ara(-e, 0.02, 0.25); this.lamba.emissiveIntensity = 9 * G; this.leke.material.opacity = 0.34 * G; this.farOn.emissiveIntensity = 0.1 + 7 * G; this.farArka.emissiveIntensity = 0.15 + 3 * G; this.ogle = ara(e, 0.3, 0.85); this.pozlama = (0.5 + 0.35 * G) * (1 - 0.3 * this.ogle); this.ortamKirli = true;
  }
  #ortam() { // gokyuzunden yansima ve ortam isigi
    this.ortamKirli = false; const s = new THREE.Scene(); s.background = this.scene.background; const y = this.sky.visible ? this.sky : null; if (y) s.add(y); const yer = new THREE.Mesh(new THREE.CircleGeometry(900, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: this.scene.fog.color.clone().multiplyScalar(0.35) })); yer.position.y = -30; s.add(yer);
    const eski = this.ortamHedef; this.ortamHedef = this.pmrem.fromScene(s, 0, 1, 4000); this.scene.environment = this.ortamHedef.texture; this.scene.environmentIntensity = this.sky.visible ? 0.34 * (1 - 0.72 * this.ogle) + 0.5 * this.uGece.value : 2.2; if (y) this.scene.add(y); yer.geometry.dispose(); yer.material.dispose(); eski?.dispose();
  }
  droneGoster(a) { this.drone.visible = a; }
  #yerlestir(m, p, ivme, yaw, dt) {
    const g = 1 - Math.exp(-dt * 9), u = m.userData; u.up ??= new THREE.Vector3(0, 1, 0); u.yaw ??= yaw; u.up.lerp(new THREE.Vector3(ivme[0], 9.8 + ivme[2] * 0.3, -ivme[1]).normalize(), g).normalize(); u.yaw += Math.atan2(Math.sin(yaw - u.yaw), Math.cos(yaw - u.yaw)) * (1 - Math.exp(-dt * 3.5)); m.position.copy(v3(p)); m.quaternion.setFromUnitVectors(Y, u.up).multiply(new THREE.Quaternion().setFromAxisAngle(Y, u.yaw));
  }
  guncelle(sim, dt, camera, kargo = null) {
    this.t += dt; const d = sim.d; this.#yerlestir(this.drone, d.p, sim.ivme, d.psi, dt); this.drone.userData.guncelle(dt, ['bekliyor', 'vardi', 'carpti'].includes(sim.durum) ? 0 : 1); if (sim.durum === 'carpti') this.drone.rotateX(0.7);
    this.kargo.guncelle(sim, kargo, this.t);
    this.agac.guncelle(this.t); this.kuslar.guncelle(sim.kuslar, this.t, dt); const h = sim.trafik; while (this.trafik.length < h.length) { const m = droneModeli(); m.scale.setScalar(1.15); this.scene.add(m); this.trafik.push(m); } this.trafik.forEach((m, i) => { m.visible = i < h.length; if (!m.visible) return; const o = h[i], n = Math.hypot(...o.v) || 1; this.#yerlestir(m, o.k, [o.v[0] / n * 1.2, o.v[1] / n * 1.2, 0], Math.hypot(o.v[0], o.v[1]) > 0.5 ? Math.atan2(o.v[1], o.v[0]) : m.userData.yaw ?? 0, dt); m.userData.guncelle(dt); });
    for (const o of sim.ekler) if (!this.engeller.has(o)) { const m = engelKutusu(o.k); this.scene.add(m); this.engeller.set(o, m); } for (const [o, m] of this.engeller) if (!sim.ekler.includes(o)) { this.scene.remove(m); m.geometry.dispose(); m.material.map.dispose(); m.material.dispose(); this.engeller.delete(o); }
    this.#arabaIlerlet(dt); const b = 220 / 4096, m = v3(d.p); m.x = Math.round(m.x / b / 8) * b * 8; m.z = Math.round(m.z / b / 8) * b * 8; m.y = 0; this.gunes.target.position.copy(m); this.gunes.position.copy(m).addScaledVector(this.yon, 330); this.sky.position.copy(camera.position); this.yildiz.position.copy(camera.position);
    const f = this.farIsik, y = this.drone.userData.yaw ?? 0; f.intensity = 90 * this.uGece.value; f.position.copy(this.drone.position); f.target.position.set(d.p[0] + Math.cos(y) * 10, d.p[2] - 4, -(d.p[1] + Math.sin(y) * 10));
  }
  ciz(camera, w, h) {
    const r = this.r; if (this.ortamKirli) { const vp = r.getViewport(new THREE.Vector4()), sc = r.getScissorTest(); r.setScissorTest(false); this.#ortam(); r.setRenderTarget(null); r.setViewport(vp); r.setScissorTest(sc); }
    const pr = r.getPixelRatio(), W = Math.floor(w * pr), H = Math.floor(h * pr);
    if (!this.kompozit) { const hedef = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }), k = (this.kompozit = new EffectComposer(r, hedef)); k.setPixelRatio(1); this.gecis = new RenderPass(this.scene, camera); k.addPass(this.gecis); this.parilti = new UnrealBloomPass(new THREE.Vector2(W / 2, H / 2), 0.2, 0.5, 1); k.addPass(this.parilti); k.addPass(new OutputPass()); }
    if (this.W !== W || this.H !== H) { this.kompozit.setSize(W, H); this.W = W; this.H = H; }
    this.gecis.camera = camera; this.parilti.strength = 0.04 + 0.34 * this.uGece.value; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = this.pozlama * 1.15;
    // kompozit ekrana tam boy cizer; pencere/scissor renderer'da kalir
    this.kompozit.render();
  }
  birak() { this.kargo.birak(); this.yer?.birak(); this.scene.traverse((o) => { o.geometry?.dispose(); o.userData.doku?.dispose(); if (o.isInstancedMesh) o.dispose(); for (const m of [o.material].flat()) if (m) { m.map?.dispose(); m.dispose(); } }); this.gunes.shadow.map?.dispose(); this.ortamHedef?.dispose(); this.pmrem.dispose(); this.kompozit?.passes.forEach((p) => p.dispose?.()); this.kompozit?.dispose(); }
}
function engelKutusu(k) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); x.fillStyle = '#efece4'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#ff6b2c'; for (let i = -128; i < 256; i += 64) { x.beginPath(); x.moveTo(i, 128); x.lineTo(i + 32, 128); x.lineTo(i + 160, 0); x.lineTo(i + 128, 0); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), std({ map: t, roughness: 0.55 })); m.applyMatrix4(mat(k)); m.castShadow = m.receiveShadow = true; return m;
}
