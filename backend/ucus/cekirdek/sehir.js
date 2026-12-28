// Sehir = veri. Metre, z yukari. Gercek harita (B asamasi) ayni bicimi uretirse gerisi degismez.
//   kutular: { k:[cx,cy,cz,hx,hy,hz,yaw], tur, bilinmeyen? }   bilinmeyen: navigasyon haritasinda yok
//   kureler: { k:[x,y,z,r], tur }
import { rastgele } from './rastgele.js';

export const TAVAN = 48; // m, ucus tavani
const BLOK = 7;

export function sehirUret(seed) {
  const r = rastgele(seed * 7919 + 13);
  const kutular = [], kureler = [], bloklar = [], yollar = [], binalar = [];

  const eksen = () => {
    const parca = [];
    let p = 0;
    for (let i = 0; i < BLOK; i++) {
      const yol = r.aralik(18, 28), blok = r.aralik(44, 66);
      parca.push({ yol: [p, p + yol], blok: [p + yol, p + yol + blok] });
      p += yol + blok;
    }
    const son = r.aralik(18, 28);
    parca.son = [p, p + son];
    parca.uzunluk = p + son;
    return parca;
  };
  const ex = eksen(), ey = eksen();
  const X = ex.uzunluk / 2, Y = ey.uzunluk / 2;
  const yolEkle = (e, L, dik) => {
    for (const y of [...e.map((q) => q.yol), e.son]) {
      const orta = (y[0] + y[1]) / 2 - e.uzunluk / 2;
      yollar.push({ dik, orta, genislik: y[1] - y[0], yari: L });
    }
  };
  yolEkle(ex, Y, true);   // x sabit, y boyunca
  yolEkle(ey, X, false);  // y sabit, x boyunca

  let vinc = 0;
  for (let i = 0; i < BLOK; i++) for (let j = 0; j < BLOK; j++) {
    const x0 = ex[i].blok[0] - X, x1 = ex[i].blok[1] - X;
    const y0 = ey[j].blok[0] - Y, y1 = ey[j].blok[1] - Y;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const merkez = Math.exp(-(cx * cx + cy * cy) / (2 * 130 * 130));
    const zar = r();
    const tur = zar < 0.12 ? 'park' : zar < 0.2 && vinc < 5 ? 'insaat' : 'yapi';
    const blok = { x0, y0, x1, y1, tur };
    bloklar.push(blok);

    // kaldirim agaclari
    const agac = (x, y, buyuk) => {
      const yc = buyuk ? r.aralik(2.2, 3.8) : r.aralik(1.6, 2.4);
      kureler.push({ k: [x, y, yc + r.aralik(2.2, 3.4), yc], tur: 'agac' });
    };
    for (let s = x0 + 6; s < x1 - 4; s += r.aralik(11, 19)) {
      if (r() < 0.6) agac(s, y0 + 1.5);
      if (r() < 0.6) agac(s, y1 - 1.5);
    }

    if (tur === 'park') {
      const n = r.tam(10, 18);
      for (let n0 = 0; n0 < n; n0++) agac(r.aralik(x0 + 6, x1 - 6), r.aralik(y0 + 6, y1 - 6), true);
      continue;
    }
    if (tur === 'insaat') {
      vinc++;
      const h = r.aralik(10, 22), dh = r.aralik(34, 46), yaw = r.aralik(0, Math.PI * 2);
      kutular.push({ k: [cx, cy, h / 2, (x1 - x0) * 0.27, (y1 - y0) * 0.27, h / 2, 0], tur: 'iskelet' });
      const mx = x0 + 7, my = y0 + 7, kol = r.aralik(17, 24);
      kutular.push({ k: [mx, my, dh / 2, 1, 1, dh / 2, 0], tur: 'vinc-direk', bilinmeyen: true });
      kutular.push({ k: [mx + Math.cos(yaw) * (kol - 7), my + Math.sin(yaw) * (kol - 7), dh + 1, kol, 0.9, 1, yaw], tur: 'vinc-kol', bilinmeyen: true });
      continue;
    }

    // blogu parsellere bol
    const nx = r() < 0.6 ? 2 : 1, ny = r() < 0.6 ? 2 : 1;
    for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) {
      const w = (x1 - x0 - 8) / nx, d = (y1 - y0 - 8) / ny;
      const px = x0 + 4 + w * (a + 0.5), py = y0 + 4 + d * (b + 0.5);
      const bosluk = nx * ny > 1 ? r.aralik(1, 5) : r.aralik(3, 8);
      const hx = w / 2 - bosluk, hy = d / 2 - bosluk;
      const h = r.aralik(11, 30) + merkez * r.aralik(10, 125) + (r() < 0.12 ? r.aralik(20, 50) : 0);
      const stil = h > 60 ? r.sec(['cam', 'cam', 'serit']) : r.sec(['tugla', 'beton', 'serit', 'beton']);
      const bina = { x: px, y: py, h, stil, ton: r(), parcalar: [] };
      const ekle = (k) => { bina.parcalar.push(kutular.length); kutular.push({ k, tur: 'bina', bina: binalar.length }); };
      if (h > 45 && r() < 0.7) {
        const podyum = r.aralik(8, 16), dar = r.aralik(0.6, 0.82);
        const yaw = r() < 0.25 ? r.aralik(-0.35, 0.35) : 0;
        const kes = yaw ? 0.86 : 1;
        ekle([px, py, podyum / 2, hx, hy, podyum / 2, 0]);
        const orta = r() < 0.5 ? h : h * r.aralik(0.55, 0.8);
        ekle([px, py, (podyum + orta) / 2, hx * dar * kes, hy * dar * kes, (orta - podyum) / 2, yaw]);
        if (orta < h) ekle([px, py, (orta + h) / 2, hx * dar * kes * 0.68, hy * dar * kes * 0.68, (h - orta) / 2, yaw]);
      } else ekle([px, py, h / 2, hx, hy, h / 2, 0]);
      binalar.push(bina);
    }
  }

  // sokak ustu gecitler: yolun iki yanindaki binalari baglar
  const kopru = r.tam(9, 15);
  for (let n = 0; n < kopru; n++) {
    const dik = r() < 0.5, e = dik ? ex : ey, d = dik ? ey : ex;
    const q = e[r.tam(1, BLOK - 1)].yol, s = d[r.tam(0, BLOK - 1)].blok;
    const orta = (q[0] + q[1]) / 2 - e.uzunluk / 2, yari = (q[1] - q[0]) / 2 + 9;
    const boy = r.aralik(s[0] + 14, s[1] - 14) - d.uzunluk / 2, z = r.aralik(13, 34);
    kutular.push({ k: dik ? [orta, boy, z, yari, 2.2, 1.9, 0] : [boy, orta, z, 2.2, yari, 1.9, 0], tur: 'kopru' });
  }
  return { seed, X, Y, kutular, kureler, bloklar, yollar, binalar };
}
