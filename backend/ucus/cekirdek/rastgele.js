// Seed'li rastgelelik: ayni seed her zaman ayni sehri verir.
export function rastgele(seed) {
  let a = (seed >>> 0) || 1;
  const r = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.aralik = (lo, hi) => lo + (hi - lo) * r();
  r.tam = (lo, hi) => Math.floor(r.aralik(lo, hi + 1));
  r.sec = (dizi) => dizi[Math.floor(r() * dizi.length)];
  return r;
}
