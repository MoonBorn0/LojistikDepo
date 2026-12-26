// Egitilmis agin tarayicidaki hali: duz matris carpimi, kutuphane yok.
export class Ag {
  // json: { aktor:[{g,c,w,b}], kritik:[...] }  w,b: base64 float32, w satir=cikis
  constructor(json) { this.aktor = json.aktor.map(coz); this.kritik = json.kritik.map(coz); this.bilgi = json.bilgi || {}; }
  karar(g, katmanlar) { return calistir(this.aktor, g, katmanlar); }
  deger(g) { return calistir(this.kritik, g)[0]; }
}
function coz(k) {
  const f = (s) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new Float32Array(u.buffer); };
  return { g: k.g, c: k.c, w: f(k.w), b: f(k.b) };
}
function calistir(kat, x, katmanlar) {
  for (let n = 0; n < kat.length; n++) {
    const { g, c, w, b } = kat[n], y = new Float32Array(c);
    for (let i = 0; i < c; i++) {
      let t = b[i];
      for (let j = 0, o = i * g; j < g; j++) t += w[o + j] * x[j];
      y[i] = n < kat.length - 1 ? (t > 0 ? t : Math.exp(t) - 1) : t; // ELU
    }
    if (katmanlar && n < kat.length - 1) katmanlar.push(y);
    x = y;
  }
  return x;
}
