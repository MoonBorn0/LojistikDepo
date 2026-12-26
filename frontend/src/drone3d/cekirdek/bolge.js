// Gercek bolge (public/sehir/<id>.json) -> sehirUret ile ayni bicim. Zemin duz kabul edilir.
import { rastgele } from './rastgele.js';
import { sokakUret } from './sokak.js';

const icinde = (x, y, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };

export function bolgeSehri(veri) {
  const seed = [...veri.id].reduce((t, c) => t * 31 + c.charCodeAt(0), 7) % 1e6, r = rastgele(seed), kutular = [], cati = [];
  veri.binalar.forEach((b, i) => {
    const [, , hx, hy] = b.kutular[0], c = b.kutular.length === 1 && b.t === 4 && b.h < 26 && r() < 0.5 ? Math.min(2.4, Math.min(hx, hy) * 0.5) : 0; // kirma cati payi carpisma kutusuna da girer
    cati.push(c); const H = (b.h + (c || 0.5)) / 2;
    for (const [x, y, a, d, yaw] of b.kutular) kutular.push({ k: [x, y, H, a, d, H, yaw], tur: 'bina', bina: i });
  });
  const su = veri.su.map((p) => { const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]); return [p, Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]; });
  const iskelede = (x, y) => veri.iskeleler.some(({ p, w }) => p.some((b, i) => { if (!i) return false; const a = p[i - 1], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) < w / 2; }));
  const suda = (x, y) => su.some(([p, a, b, c, d]) => x >= a && x <= b && y >= c && y <= d && icinde(x, y, p)) && !iskelede(x, y);
  const kara = (x, y) => { for (let R = 0; R < 900; R += 15) for (let n = 0; n < 24; n++) { const u = x + R * Math.cos(n * 0.2618), v = y + R * Math.sin(n * 0.2618); if (Math.abs(u) < veri.X && Math.abs(v) < veri.Y && !suda(u, v)) return [u, v]; } return [x, y]; }; // en yakin kara
  const sk = sokakUret(veri, cati, suda, rastgele(seed + 5)); kutular.push(...sk.kutular);
  return { ...sk, seed, ad: veri.ad, X: veri.X, Y: veri.Y, kutular, bloklar: [], yollar: [], binalar: [], cati, bolge: veri, seyir: 16, suda, baslangic: [kara(-veri.X * 0.7, -veri.Y * 0.6), kara(veri.X * 0.7, veri.Y * 0.65)] };
}
