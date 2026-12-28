// Hiz komutunu izleyen basit ucus modeli (motor seviyesi degil). 60 Hz.
import { VMAX, VZMAX } from './sensor.js';
export const YARICAP = 0.5, KARAR_DT = 1 / 20, FIZIK_DT = 1 / 60, ALT_ADIM = 3;
export const ARAC = { tau: 0.35, amax: 8, azmax: 5 }; // yuksuz drone

// Agin ciktisi [-1,1]^3 (karar cercevesi) -> dunya cercevesinde hiz komutu
export function komut(a, psi) {
  let x = kis(a[0]) * VMAX, y = kis(a[1]) * VMAX;
  const n = Math.hypot(x, y);
  if (n > VMAX) { x *= VMAX / n; y *= VMAX / n; }
  const co = Math.cos(psi), si = Math.sin(psi);
  return [co * x - si * y, si * x + co * y, kis(a[2]) * VZMAX];
}
const kis = (v) => Math.max(-1, Math.min(1, v));

export function fizik(p, v, vk, ruzgar, dt = FIZIK_DT, { tau: TAU, amax: AMAX, azmax: AZMAX } = ARAC) {
  let ax = (vk[0] - v[0]) / TAU, ay = (vk[1] - v[1]) / TAU, az = (vk[2] - v[2]) / TAU;
  const n = Math.hypot(ax, ay);
  if (n > AMAX) { ax *= AMAX / n; ay *= AMAX / n; }
  az = Math.max(-AZMAX, Math.min(AZMAX, az));
  v[0] += (ax + ruzgar[0]) * dt; v[1] += (ay + ruzgar[1]) * dt; v[2] += (az + ruzgar[2]) * dt;
  p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
  return [ax, ay, az];
}
