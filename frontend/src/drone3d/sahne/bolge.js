// Gercek bolge (OpenStreetMap) icin zemin, su, bina ve arac agi. Cephe ve arac modelleri uretilmis sehirle ortak.
import * as THREE from 'three';
const PAY = 60, GUR = `float h1(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
      float gur(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }`;

// Isaretli uzaklik dokusu: kanal basina +-M metre, 0.5 = kenar, icerisi < 0.5
class Uzaklik {
  constructor(n, S, M) { this.n = n; this.S = S; this.M = M; this.k = n / (2 * S); this.v = [0, 1, 2].map(() => new Float32Array(n * n).fill(M)); }
  cizgi(c, p, w) { const { n, S, M, k } = this, v = this.v[c], R = w + M; // seridin kenarina uzaklik
    for (let i = 0; i < p.length - 1; i++) { const [ax, ay] = p[i], dx = p[i + 1][0] - ax, dy = p[i + 1][1] - ay, L2 = dx * dx + dy * dy || 1e-9;
      const x0 = Math.max(0, Math.floor((Math.min(ax, ax + dx) - R + S) * k)), x1 = Math.min(n - 1, Math.ceil((Math.max(ax, ax + dx) + R + S) * k)), y0 = Math.max(0, Math.floor((Math.min(ay, ay + dy) - R + S) * k)), y1 = Math.min(n - 1, Math.ceil((Math.max(ay, ay + dy) + R + S) * k));
      for (let b = y0; b <= y1; b++) { const y = (b + 0.5) / k - S - ay; for (let a = x0; a <= x1; a++) { const x = (a + 0.5) / k - S - ax, t = Math.max(0, Math.min(1, (x * dx + y * dy) / L2)), u = Math.hypot(x - t * dx, y - t * dy) - w, q = b * n + a; if (u < v[q]) v[q] = u; } } } }
  alan(c, polis) { const { n, S, k, M } = this, ic = new Uint8Array(n * n), v = this.v[c], sinir = (p, q) => [0, 1].some((e) => Math.abs(p[e]) > S - 0.5 && Math.abs(q[e]) > S - 0.5);
    for (const p of polis) { for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; if (!sinir(p[i], q)) this.cizgi(c, [p[i], q], 0); }
      const ys = p.map((q) => q[1]), y0 = Math.max(0, Math.ceil((Math.min(...ys) + S) * k - 0.5)), y1 = Math.min(n - 1, Math.floor((Math.max(...ys) + S) * k - 0.5));
      for (let b = y0; b <= y1; b++) { const y = (b + 0.5) / k - S, xs = []; for (let i = 0; i < p.length; i++) { const [x1, a] = p[i], [x2, d] = p[(i + 1) % p.length]; if (a > y !== d > y) xs.push(x1 + ((y - a) * (x2 - x1)) / (d - a)); } xs.sort((a, d) => a - d);
        for (let i = 0; i + 1 < xs.length; i += 2) ic.fill(1, b * n + Math.max(0, Math.ceil((xs[i] + S) * k - 0.5)), b * n + Math.max(0, Math.min(n, Math.floor((xs[i + 1] + S) * k - 0.5) + 1))); } }
    for (let i = 0; i < ic.length; i++) if (ic[i]) v[i] = -Math.min(M, Math.abs(v[i])); }
  doku() { const { n, M } = this, d = new Uint8Array(n * n * 4).fill(255); this.v.forEach((v, c) => { for (let i = 0; i < v.length; i++) d[i * 4 + c] = Math.round((Math.max(-1, Math.min(1, v[i] / M)) * 0.5 + 0.5) * 255); }); const t = new THREE.DataTexture(d, n, n); t.magFilter = t.minFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true; return t; }
}

export function bolgeZemin(b, scene, ortak) {
  const S = b.X + PAY, yol = new Uzaklik(2048, S, 4), alan = new Uzaklik(1024, S, 8);
  for (const y of b.yollar) { yol.cizgi(0, y.p, y.w / 2); if (y.w >= 7.5) yol.cizgi(2, y.p, 0); } for (const y of b.patikalar) yol.cizgi(1, y.p, y.w / 2);
  alan.alan(0, b.su); alan.alan(1, b.parklar);
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95 }), T = [yol.doku(), alan.doku()];
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uYol: { value: T[0] }, uAlan: { value: T[1] }, uS: { value: S } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vP = vec2(position.x, -position.z);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n varying vec2 vP; uniform sampler2D uYol, uAlan; uniform float uS; float gP;\n ${GUR}`)
      .replace('#include <color_fragment>', `
      vec2 uv = vP/(2.*uS)+.5; vec3 y = (texture2D(uYol, uv).rgb-.5)*8.; vec2 al = (texture2D(uAlan, uv).rg-.5)*16.;
      bool kopru = min(y.x, y.y) < .5; if (al.x < 0. && !kopru) discard; // yol ve patika suyu kopruyle gecer
      if (max(abs(vP.x),abs(vP.y)) > uS-1.) { y = vec3(4.); al.y = 8.; }
      float n = gur(vP*.12)*.5+gur(vP*.9)*.3+gur(vP*7.)*.2; vec3 c; gP = .93; float w = fwidth(vP.x)+fwidth(vP.y);
      vec3 cim = vec3(.115,.17,.06)*(.55+.6*n+.35*gur(vP*3.)); vec2 t = vP/.9; vec2 f = abs(fract(t)-.5); float der = mix(max(f.x,f.y) > .48 ? .8 : 1., 1., clamp(w*1.2,0.,1.));
      vec3 tas = vec3(.27,.26,.245)*(.8+.35*n)*der*(.93+.14*h1(floor(t))*(1.-clamp(w,0.,1.)));
      vec3 avlu = mix(vec3(.30,.275,.235)*(.72+.5*n)*(.9+.2*gur(vP*2.3)), cim*1.05, smoothstep(.56,.7,gur(vP*.11+3.)*.7+gur(vP*.6)*.3));
      c = mix(avlu, tas, 1.-smoothstep(3.3,3.9,y.x+gur(vP*.4)*.8)); c = mix(c, cim, (1.-smoothstep(-w,w+.05,al.y))*smoothstep(1.4,1.6+w,y.x));
      c = mix(c, vec3(.33,.30,.25)*(.8+.35*n), 1.-smoothstep(-w*.5,w*.5+.05,y.y)); // patika
      c = mix(c, vec3(.36,.35,.33), (1.-smoothstep(.2,.26+w*.5,y.x)));             // bordur
      float as = 1.-smoothstep(-w*.5,w*.5+.04,y.x); vec3 asf = vec3(.085,.087,.092)*(.75+n*.55)*(1.-.25*smoothstep(.55,.8,gur(vP*.05+9.))); { float yk = 1.-clamp(w*4.,0.,1.); vec2 ym = floor(vP/vec2(7.,5.)); vec2 yi = abs(fract(vP/vec2(7.,5.))-.5); if (h1(ym+3.) > .86 && yi.x < .1+.25*h1(ym) && yi.y < .12+.2*h1(ym+9.)) asf *= .72; asf *= 1.-.4*yk*(1.-smoothstep(.0,.012,abs(gur(vP*.55)-.5)))*step(.5,gur(vP*.09+20.)); vec2 rg = vP/23.; float kp = length((fract(rg)-.5)*23.); if (h1(floor(rg)) > .5) asf = mix(asf, vec3(.05)+.035*step(.5,fract(kp*9.)), 1.-smoothstep(.32,.34+w*.5,kp)); }
      asf = mix(asf, vec3(.6,.6,.56), (1.-smoothstep(.07,.09+w*.5,y.z))*.7*step(.35,gur(vP*2.))*step(w,.6)); c = mix(c, asf, as); gP = mix(.93,.84,as);
      c = mix(c, vec3(.42,.40,.36)*(.8+.3*n), (1.-smoothstep(.5,.6+w,al.x))*(kopru ? 0. : 1.)); diffuseColor.rgb = c;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gP;');
  };
  const yer = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), m); yer.receiveShadow = true; scene.add(yer);
  const zaman = { value: 0 };
  if (b.su.length) {
    const s = new THREE.MeshStandardMaterial({ color: 0x2a5f6b, roughness: 0.14, metalness: 0.1 });
    s.onBeforeCompile = (q) => { q.uniforms.uT = zaman; q.vertexShader = q.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vP = position.xz;');
      q.fragmentShader = q.fragmentShader.replace('#include <common>', `#include <common>\n varying vec2 vP; uniform float uT;\n ${GUR}\n float dal(vec2 p){ return gur(p*.09+uT*.10)*1.6+gur(p*.31-uT*vec2(.22,.13))*.6+gur(p*1.1+uT*vec2(.3,-.4))*.16; }`)
        .replace('#include <normal_fragment_maps>', `float uz = length(vViewPosition), et = 1./(1.+uz*.012); vec2 e = vec2(.25,0.); float h0 = dal(vP); vec3 dn = normalize(vec3((h0-dal(vP+e.xy))*et, .9, (h0-dal(vP+e.yx))*et)); normal = normalize((viewMatrix*vec4(dn,0.)).xyz);`)
        .replace('#include <color_fragment>', 'diffuseColor.rgb *= .75+.5*gur(vP*.012);'); };
    const su = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), s); su.position.y = -1.3; su.receiveShadow = true; scene.add(su);
    const P = [], N = [], sinir = (p, q) => [0, 1].some((e) => Math.abs(p[e]) > S - 0.5 && Math.abs(q[e]) > S - 0.5); // rihtim duvari
    for (const p of b.su) for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; if (sinir(a, c)) continue; const L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, nx = (c[1] - a[1]) / L, ny = -(c[0] - a[0]) / L; for (const [q, z] of [[a, 0], [c, 0], [c, -2], [a, 0], [c, -2], [a, -2]]) { P.push(q[0], z, -q[1]); N.push(nx, 0, -ny); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x6f6a60, roughness: 1, side: THREE.DoubleSide })));
  }
  return { zaman, birak: () => T.forEach((t) => t.dispose()) };
}

// Duvarlar: poligonun her kenari ince bir kutu -> cephe malzemesi pencereleri kenara gore dizer
export function bolgeBinalar(sehir, r) {
  const duvar = [], bilgi = [], P = [], N = [], C = [], cat = new THREE.Color(), it = (q, z, n) => { P.push(q[0], z, -q[1]); N.push(n[0], n[2], -n[1]); C.push(cat.r, cat.g, cat.b); };
  const KIREMIT = [0x8f5d48, 0x9c6b52, 0x7d5344], DUZ = [0x8b8880, 0x77756f, 0x9b968c, 0x6d6f70];
  sehir.bolge.binalar.forEach((b, i) => {
    const h = b.h, rn = r(), p = b.p, kir = sehir.cati[i], ust = kir ? h : h + 0.5;
    for (let j = 0; j < p.length; j++) { const a = p[j], c = p[(j + 1) % p.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 0.2) continue; duvar.push([(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, ust / 2, L / 2, 0.09, ust / 2, Math.atan2(c[1] - a[1], c[0] - a[0])]); bilgi.push(b.t, rn, 0, ust); }
    cat.setHex(r.sec(kir || (b.t === 4 && r() < 0.25) ? KIREMIT : DUZ)).multiplyScalar(r.aralik(0.75, 1.1));
    const v = p.map((q) => new THREE.Vector2(...q)); for (const u of THREE.ShapeUtils.triangulateShape(v, [])) for (const j of u) it(p[j], h, [0, 0, 1]);
    const [cx, cy, hx, hy, yaw] = b.kutular[0], co = Math.cos(yaw), si = Math.sin(yaw), D = (x, y) => [cx + co * x - si * y, cy + si * x + co * y];
    if (kir) { // kirma cati: sirt uzun eksende
      const uz = hx >= hy, A = (uz ? hx : hy) + 0.3, B = (uz ? hy : hx) + 0.3, s = Math.max(0, A - B), Q = (l, w) => (uz ? D(l, w) : D(-w, l)), e = [Q(-A, -B), Q(A, -B), Q(A, B), Q(-A, B)], t = [Q(-s, 0), Q(s, 0)], z = h + 0.02, Z = h + kir;
      const yuz = (...l) => { const [a, c, d] = l.map((q) => new THREE.Vector3(q[0][0], q[0][1], q[1])), n = c.sub(a).cross(d.sub(a)).normalize(); for (const q of l) it(q[0], q[1], [n.x, n.y, n.z]); };
      yuz([e[0], z], [e[1], z], [t[1], Z]); if (s > 0) yuz([e[0], z], [t[1], Z], [t[0], Z]); yuz([e[1], z], [e[2], z], [t[1], Z]); yuz([e[2], z], [e[3], z], [t[0], Z]); if (s > 0) yuz([e[2], z], [t[0], Z], [t[1], Z]); yuz([e[3], z], [e[0], z], [t[0], Z]);
    }
  });
  const g = new THREE.BufferGeometry(); for (const [ad, l] of [['position', P], ['normal', N], ['color', C]]) g.setAttribute(ad, new THREE.Float32BufferAttribute(l, 3));
  return { duvar, bilgi, cati: g };
}

// Sokak aginda dolasan araclar: kavsakta rastgele doner, ayni anda kavsaga tek arac girer
export class SokakTrafigi {
  constructor(b, r) {
    this.r = r; this.dugum = new Map(); this.kenar = []; const D = (p) => { const k = p.join(); if (!this.dugum.has(k)) this.dugum.set(k, { p, cik: [], sahip: null }); return this.dugum.get(k); };
    for (const y of b.yollar) if (y.w >= 5) for (let i = 0; i < y.p.length - 1; i++) { const a = D(y.p[i]), c = D(y.p[i + 1]), L = Math.hypot(c.p[0] - a.p[0], c.p[1] - a.p[1]); if (a === c || L < 0.3) continue; const e = { a, c, L, w: y.w, arac: [] }, f = { a: c, c: a, L, w: y.w, arac: [] }; e.ters = f; f.ters = e; a.cik.push(e); c.cik.push(f); this.kenar.push(e, f); }
    this.arac = []; const uzun = this.kenar.filter((e) => e.L > 12), n = Math.min(130, uzun.length); for (let i = 0; i < n; i++) { const e = r.sec(uzun); if (e.arac.length) continue; const o = { e, s: r.aralik(2, e.L - 2), v: 0, h: r.aralik(6, 10), x: null }; e.arac.push(o); this.arac.push(o); }
    for (const o of this.arac) this.#sec(o);
  }
  #sec(o) { const l = o.e.c.cik.filter((e) => e !== o.e.ters); o.son = l.length ? this.r.sec(l) : o.e.ters; }
  ilerlet(dt) {
    for (const o of this.arac) {
      const e = o.e, K = e.c; let bos = 99; for (const q of e.arac) if (q !== o && q.s > o.s) bos = Math.min(bos, q.s - o.s - 6); for (const q of o.son.arac) if (q !== o) bos = Math.min(bos, e.L - o.s + q.s - 6);
      const kav = K.cik.length > 2, kalan = e.L - o.s; if (kav && kalan < 9) { if (!K.sahip) K.sahip = o; if (K.sahip !== o) bos = Math.min(bos, kalan - 4.5); }
      const don = Math.cos(Math.atan2(e.c.p[1] - e.a.p[1], e.c.p[0] - e.a.p[0]) - Math.atan2(o.son.c.p[1] - o.son.a.p[1], o.son.c.p[0] - o.son.a.p[0])), h = Math.min(kalan < 12 ? 3 + 5 * Math.max(0, don) : o.h, Math.max(0, bos) * 0.9); o.v += Math.max(-9 * dt, Math.min(3 * dt, h - o.v)); o.s += o.v * dt;
      o.bekle = o.v < 0.1 ? (o.bekle || 0) + dt : 0; if (o.bekle > 12) { o.bekle = 0; this.#sec(o); if (K.sahip !== o) K.sahip = null; } // kilitlenmeyi coz
      if (o.birak && Math.hypot(o.birak.p[0] - (o.x?.[0] ?? 0), o.birak.p[1] - (o.x?.[1] ?? 0)) > 7) { if (o.birak.sahip === o) o.birak.sahip = null; o.birak = null; }
      while (o.s >= o.e.L) { o.s -= o.e.L; const eski = o.e; eski.arac.splice(eski.arac.indexOf(o), 1); if (eski.c.sahip === o) { if (o.birak?.sahip === o) o.birak.sahip = null; o.birak = eski.c; } o.e = o.son; o.e.arac.push(o); this.#sec(o); }
      const q = o.e, t = o.s / q.L, a = Math.atan2(q.c.p[1] - q.a.p[1], q.c.p[0] - q.a.p[0]), sag = q.w > 7 ? q.w * 0.22 : 1.1, x = q.a.p[0] + (q.c.p[0] - q.a.p[0]) * t + Math.sin(a) * sag, y = q.a.p[1] + (q.c.p[1] - q.a.p[1]) * t - Math.cos(a) * sag;
      if (!o.x) o.x = [x, y, a]; const g = 1 - Math.exp(-dt * 5); o.x[0] += (x - o.x[0]) * g; o.x[1] += (y - o.x[1]) * g; o.x[2] += Math.atan2(Math.sin(a - o.x[2]), Math.cos(a - o.x[2])) * g;
    }
  }
}
