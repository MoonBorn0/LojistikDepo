// Teknik gorus: drone'un bildigi ve hesapladigi dunya. Cizilen her sey sim.son'daki gercek girdi/ciktidan gelir.
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { MENZIL, YONLER, ISIN, YAKIN, VMAX } from '../cekirdek/sensor.js';

const v3 = (p) => new THREE.Vector3(p[0], p[2], -p[1]);
const ZEMIN = 0x0c1216, NOKTA = 60000, BOY = { kucuk: 0.22, orta: 0.3, buyuk: 0.4 };
const guvenli = new THREE.Color(0x3fd17a), dikkat = new THREE.Color(0xf2c230), tehlike = new THREE.Color(0xff4530);
function riskRengi(m, c = new THREE.Color()) { // metre -> yesil/sari/kirmizi
  const t = THREE.MathUtils.clamp((m - 1.5) / 14, 0, 1);
  return t < 0.4 ? c.lerpColors(tehlike, dikkat, t / 0.4) : c.lerpColors(dikkat, guvenli, (t - 0.4) / 0.6);
}

// Her kare yeniden doldurulan, piksel kalinliginda cizgi demeti
class Cizgiler {
  constructor(sahne, enCok, kalinlik, { opaklik = 1, derinlik = true, sira = 0 } = {}) {
    this.poz = new Float32Array(enCok * 6); this.renk = new Float32Array(enCok * 6); this.n = 0; this.enCok = enCok;
    this.geo = new LineSegmentsGeometry(); this.geo.setPositions(this.poz); this.geo.setColors(this.renk);
    this.mat = new LineMaterial({ linewidth: kalinlik, vertexColors: true, transparent: true, opacity: opaklik, depthTest: derinlik, depthWrite: false });
    this.ag = new LineSegments2(this.geo, this.mat); this.ag.frustumCulled = false; this.ag.renderOrder = sira; sahne.add(this.ag);
  }
  bosalt() { this.n = 0; }
  ekle(a, b, ra, rb = ra) {
    if (this.n >= this.enCok) return;
    const i = this.n++ * 6;
    this.poz.set([a[0], a[2], -a[1], b[0], b[2], -b[1]], i); this.renk.set([ra.r, ra.g, ra.b, rb.r, rb.g, rb.b], i);
  }
  bitir() {
    const g = this.geo.attributes;
    g.instanceStart.data.array.set(this.poz); g.instanceStart.data.needsUpdate = true;
    g.instanceColorStart.data.array.set(this.renk); g.instanceColorStart.data.needsUpdate = true;
    this.geo.instanceCount = this.n; this.ag.visible = this.n > 0;
  }
}

function koseler(k) {
  const co = Math.cos(k[6]), si = Math.sin(k[6]), c = [];
  for (const z of [-1, 1]) for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const a = x * k[3], b = y * k[4]; c.push([k[0] + co * a - si * b, k[1] + si * a + co * b, k[2] + z * k[5]]);
  }
  return c;
}
const KENAR = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

class Etiket {
  constructor(sahne) {
    this.c = document.createElement('canvas'); this.c.width = 320; this.c.height = 80;
    this.t = new THREE.CanvasTexture(this.c); this.t.colorSpace = THREE.SRGBColorSpace;
    this.s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.t, depthTest: false, transparent: true, sizeAttenuation: false }));
    this.s.scale.set(0.16, 0.04, 1); this.s.center.set(0.5, -0.2); this.s.renderOrder = 20; sahne.add(this.s);
  }
  yaz(metin, renk, p) {
    this.s.visible = true; this.s.position.copy(v3(p));
    const css = '#' + renk.getHexString();
    if (this.son === metin + css) return; this.son = metin + css;
    const x = this.c.getContext('2d'); x.clearRect(0, 0, 320, 80);
    x.font = '600 38px Barlow, system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle';
    const w = x.measureText(metin).width + 28;
    x.fillStyle = 'rgba(12,18,22,.88)'; x.fillRect(160 - w / 2, 10, w, 60);
    x.fillStyle = css; x.fillRect(160 - w / 2, 66, w, 4); x.fillText(metin, 160, 38); this.t.needsUpdate = true;
  }
}

export class TeknikSahne {
  constructor(sehir) {
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(ZEMIN); this.scene.fog = new THREE.Fog(ZEMIN, 90, 380);
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0xb9cdd6, 0x20282d, 1.5));
    const isik = new THREE.DirectionalLight(0xffffff, 0.9); isik.position.set(60, 120, 40); s.add(isik);

    const yer = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x0f171c })); yer.position.y = -0.05; s.add(yer);
    const izgara = new THREE.GridHelper(1200, 120, 0x26343c, 0x182229); s.add(izgara);

    // haritadaki (bilinen) yapilar
    const bilinen = sehir.kutular.filter((o) => !o.bilinmeyen);
    const kut = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshLambertMaterial({ color: 0x24323a, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }), bilinen.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), kenar = [];
    bilinen.forEach((o, i) => {
      const k = o.k; q.setFromAxisAngle(Y, k[6]); kut.setMatrixAt(i, m.compose(v3(k), q, new THREE.Vector3(k[3], k[5], k[4])));
      const c = koseler(k).map(v3); for (const [a, b] of KENAR) kenar.push(c[a], c[b]);
    });
    kut.frustumCulled = false; s.add(kut);
    s.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(kenar), new THREE.LineBasicMaterial({ color: 0x55707d })));
    const agac = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({ color: 0x22382f, flatShading: true }), sehir.kureler.length);
    sehir.kureler.forEach((o, i) => agac.setMatrixAt(i, m.compose(v3(o.k), q.identity(), new THREE.Vector3(1, 1, 1).multiplyScalar(o.k[3])))); s.add(agac);

    // sensorun degdigi noktalarin birikmis bulutu
    this.np = new Float32Array(NOKTA * 3).fill(-999); this.nr = new Float32Array(NOKTA * 3); this.ni = 0;
    const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.BufferAttribute(this.np, 3)); ng.setAttribute('color', new THREE.BufferAttribute(this.nr, 3));
    this.bulut = new THREE.Points(ng, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.85 })); this.bulut.frustumCulled = false; s.add(this.bulut);

    this.isin = new Cizgiler(s, ISIN, 1.3, { opaklik: 0.5, sira: 2 });
    this.kutu = new Cizgiler(s, 600, 2.4, { sira: 5 });
    this.bag = new Cizgiler(s, 40, 1.6, { derinlik: false, sira: 6 });
    this.rota = new Cizgiler(s, 460, 2, { opaklik: 0.55, sira: 1 });
    this.fan = new Cizgiler(s, 90, 3.2, { derinlik: false, sira: 8 });
    this.ok = new Cizgiler(s, 12, 6, { derinlik: false, sira: 12 });
    this.kargoCiz = new Cizgiler(s, 96, 2.4, { sira: 7 });
    this.etiket = Array.from({ length: YAKIN + 1 }, () => new Etiket(s));

    // tahmini yol seridi
    this.serit = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false, opacity: 0.9 }));
    this.serit.frustumCulled = false; this.serit.renderOrder = 9; s.add(this.serit);
    this.serit.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(64 * 6), 3)); this.serit.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(64 * 8), 4));
    this.serit.geometry.setIndex(Array.from({ length: 63 }, (_, i) => [2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2]).flat());

    const turuncu = new THREE.MeshLambertMaterial({ color: 0xff6b2c });
    this.drone = new THREE.Group(); // sade govde: burun yonu belli
    this.drone.add(new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.9, 4).rotateZ(-Math.PI / 2), turuncu));
    for (const a of [1, 3, 5, 7]) { const h = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.03, 6, 20).rotateX(Math.PI / 2), turuncu); h.position.set(Math.cos(a * Math.PI / 4) * 0.42, 0.05, Math.sin(a * Math.PI / 4) * 0.42); this.drone.add(h); }
    s.add(this.drone);
    this.halka = new THREE.Mesh(new THREE.TorusGeometry(MENZIL, 0.06, 6, 120).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3b4f59 })); s.add(this.halka);
    this.hedef = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 60, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xff6b2c, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })); this.hedef.position.y = 30; s.add(this.hedef);
    this.havuc = new THREE.Mesh(new THREE.OctahedronGeometry(0.6), new THREE.MeshBasicMaterial({ color: 0xe8ece6, wireframe: true })); s.add(this.havuc);
    this.sonKarar = null; this.secenekler = []; this.zaman = 0;
  }
  droneGoster(a) { this.gorunur = a; }

  guncelle(sim, dt, camera, kargo = null) {
    this.zaman += dt;
    const p = sim.d.p, son = sim.son, ucus = sim.durum === 'ucuyor' && son, beyaz = new THREE.Color(0xe8ece6), tur = new THREE.Color(0xff6b2c);
    this.drone.visible = this.gorunur !== false; this.drone.position.copy(v3(p)); this.drone.rotation.y = sim.d.psi;
    this.halka.visible = !!ucus; this.halka.position.copy(v3(p));
    this.hedef.visible = !!sim.hedef; if (sim.hedef) { this.hedef.position.x = sim.hedef[0]; this.hedef.position.z = -sim.hedef[1]; }
    this.havuc.visible = !!ucus; if (ucus) { this.havuc.position.copy(v3(son.havuc)); this.havuc.rotation.y = this.zaman * 2; }

    // rota (navigasyonun kaba tarifi)
    this.rota.bosalt(); if (sim.rota) { const r = sim.rota; for (let i = Math.max(0, sim.idx); i < r.length - 1; i += 2) this.rota.ekle(r[i], r[i + 1], beyaz); } this.rota.bitir();

    const yeni = son && son !== this.sonKarar;
    this.isin.bosalt(); this.bag.bosalt(); this.kutu.bosalt(); this.ok.bosalt(); this.fan.bosalt();
    this.etiket.forEach((e) => { e.s.visible = false; });

    // haritada olmayip sensorle gorulenler + diger drone'lar
    for (const o of sim.gorulen) { const c = koseler(o.k); for (const [a, b] of KENAR) this.kutu.ekle(c[a], c[b], tur); }
    if (ucus) {
      const co = Math.cos(sim.d.psi), si = Math.sin(sim.d.psi), c = new THREE.Color(), sonuk = new THREE.Color(0x24323a);
      for (let i = 0; i < ISIN; i++) {
        const y = YONLER[i], d = son.gozlem.isin[i], x = [p[0] + (co * y[0] - si * y[1]) * d, p[1] + (si * y[0] + co * y[1]) * d, p[2] + y[2] * d];
        if (d >= MENZIL) { if (i >= 72 && i < 108) this.isin.ekle(p, x, sonuk); continue; }
        riskRengi(d, c); this.isin.ekle(p, x, sonuk, c);
        if (yeni) { const n = this.ni * 3; this.np.set([x[0], x[2], -x[1]], n); c.setHSL(0.52 - Math.min(x[2], 45) / 110, 0.55, 0.55); this.nr.set([c.r, c.g, c.b], n); this.ni = (this.ni + 1) % NOKTA; }
      }
      if (yeni) { this.bulut.geometry.attributes.position.needsUpdate = true; this.bulut.geometry.attributes.color.needsUpdate = true; }

      son.gozlem.yakinlar.forEach((q, i) => {
        const r = riskRengi(q.u, new THREE.Color());
        const k = q.o.k.length === 7 ? q.o.k : [q.o.k[0], q.o.k[1], q.o.k[2], q.o.k[3], q.o.k[3], q.o.k[3], 0];
        const ko = koseler(k); for (const [a, b] of KENAR) this.kutu.ekle(ko[a], ko[b], r);
        this.bag.ekle(p, q.n, r);
        if (i < 4) this.etiket[i].yaz(`${AD[q.o.tur] || (q.o.v && 'Drone') || 'Engel'}  ${q.u.toFixed(1)} m`, r, q.n);
        if (q.o.v) this.bag.ekle(q.o.k, [0, 1, 2].map((a) => q.o.k[a] + q.o.v[a] * 2), r); // 2 sn sonraki yeri
      });

      // secenek yelpazesi: agin deger tahmini (uzun ve yesil = daha iyi)
      const g = this.secenekler, gec = g.filter((x) => !x.carpar).map((x) => x.deger), lo = Math.min(...gec), hi = Math.max(...gec);
      for (const x of g) {
        const t = x.carpar || hi - lo < 1e-6 ? 0 : (x.deger - lo) / (hi - lo);
        const c2 = x.carpar ? tehlike : t < 0.5 ? new THREE.Color().lerpColors(tehlike, dikkat, t * 2) : new THREE.Color().lerpColors(dikkat, guvenli, t * 2 - 1);
        this.#ok(this.fan, [0, 1, 2].map((a) => p[a] + x.yon[a] * 1.4), x.yon, 0.5 + t * 1.5, c2, 0.3, camera);
      }
      // karar oku: agin su an verdigi hiz komutu (mudahale varsa agin kendi istegi gri)
      if (son.mudahale > 0 && son.agKomut) { const na = Math.hypot(...son.agKomut); if (na > 0.3) this.#ok(this.fan, p, son.agKomut.map((a) => a / na), 2 + (na / VMAX) * 6, new THREE.Color(0x3b4f59), 1, camera); }
      const n = Math.hypot(...son.komut);
      if (n > 0.3) this.#ok(this.ok, p, son.komut.map((a) => a / n), 2 + (n / VMAX) * 6, tur, 1, camera);
    }
    for (const b of [this.isin, this.bag, this.kutu, this.ok, this.fan]) b.bitir();
    this.kargoCiz.bosalt();
    if (kargo) {
      if (kargo.paket) {
        const s = (BOY[kargo.paket.boy] ?? 0.3) / 2, q = kargo.paket.p;
        const ko = koseler([q[0], q[1], Math.max(s, q[2]), s, s, s, sim.d.psi]);
        for (const [a, b] of KENAR) this.kargoCiz.ekle(ko[a], ko[b], tur);
      }
      if (kargo.ip > 0 && kargo.ipUcu) this.kargoCiz.ekle([p[0], p[1], p[2] - 0.06], kargo.ipUcu, tur);
      if (kargo.aktif?.nokta) {
        const [nx, ny] = kargo.aktif.nokta, N = 24, R = 1.6;
        for (let i = 0; i < N; i++) {
          const a0 = (i * 2 * Math.PI) / N, a1 = ((i + 1) * 2 * Math.PI) / N;
          this.kargoCiz.ekle([nx + Math.cos(a0) * R, ny + Math.sin(a0) * R, 0.12], [nx + Math.cos(a1) * R, ny + Math.sin(a1) * R, 0.12], tur);
        }
      }
    }
    this.kargoCiz.bitir();
    this.sonKarar = son;
  }
  #ok(demet, p, yon, boy, renk, uc, camera) {
    const son = p.map((a, i) => a + yon[i] * boy); demet.ekle(p, son, renk);
    const f = v3(yon), yan = f.clone().cross(camera.getWorldDirection(new THREE.Vector3())).normalize(); if (!yan.lengthSq()) return;
    const y = [yan.x, -yan.z, yan.y];
    for (const s of [-1, 1]) demet.ekle(son, son.map((a, i) => a - yon[i] * uc + s * y[i] * uc * 0.6), renk);
  }
  // sim.tahmin() ciktisi: agin kendi kararlariyla onundeki ~2 sn
  yolAyarla(iz) {
    const alt = this.gorunur === false ? 0.9 : 0; // drone gozunde serit goz hizasini kapatmasin
    this.serit.visible = iz.length > 2; if (!this.serit.visible) return;
    const g = this.serit.geometry, P = g.attributes.position, C = g.attributes.color, n = Math.min(64, iz.length);
    for (let i = 0; i < n; i++) {
      const a = iz[Math.max(0, i - 1)], b = iz[Math.min(n - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const x = (-(b[1] - a[1]) / L) * 0.45, y = ((b[0] - a[0]) / L) * 0.45, q = iz[i];
      P.setXYZ(2 * i, q[0] + x, q[2] - alt, -(q[1] + y)); P.setXYZ(2 * i + 1, q[0] - x, q[2] - alt, -(q[1] - y));
      for (const j of [0, 1]) C.setXYZW(2 * i + j, 1, 0.42, 0.17, (alt ? 0.35 : 0.75) * (1 - i / n));
    }
    g.setDrawRange(0, (n - 1) * 6); P.needsUpdate = C.needsUpdate = true;
  }
  izSil() { this.np.fill(-999); this.bulut.geometry.attributes.position.needsUpdate = true; }
  birak() { this.scene.traverse((o) => { o.geometry?.dispose(); const m = o.material; if (m) { m.map?.dispose(); m.dispose(); } }); }
}
const AD = { bina: 'Bina', kopru: 'Geçit', agac: 'Ağaç', iskelet: 'İnşaat', 'vinc-direk': 'Vinç', 'vinc-kol': 'Vinç kolu', engel: 'Engel', balkon: 'Balkon', cati: 'Çatı', direk: 'Direk', tel: 'Tel', kus: 'Kuş' };
