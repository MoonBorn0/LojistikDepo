// Kutu/kure uzaklik ve isin kesisimi. egitim/ortam.py ile birebir ayni matematik.
export function kutuEnYakin(k, x, y, z, c) {
  const co = Math.cos(k[6]), si = Math.sin(k[6]);
  const dx = x - k[0], dy = y - k[1];
  const lx = co * dx + si * dy, ly = -si * dx + co * dy, lz = z - k[2];
  const qx = Math.min(k[3], Math.max(-k[3], lx)), qy = Math.min(k[4], Math.max(-k[4], ly)), qz = Math.min(k[5], Math.max(-k[5], lz));
  c[0] = k[0] + co * qx - si * qy; c[1] = k[1] + si * qx + co * qy; c[2] = k[2] + qz;
  return Math.hypot(lx - qx, ly - qy, lz - qz); // icerideyse 0
}

export function kutuIsin(k, x, y, z, dx, dy, dz, enUzak) {
  const co = Math.cos(k[6]), si = Math.sin(k[6]);
  const rx = x - k[0], ry = y - k[1];
  const o = [co * rx + si * ry, -si * rx + co * ry, z - k[2]];
  const d = [co * dx + si * dy, -si * dx + co * dy, dz];
  let t0 = 0, t1 = enUzak;
  for (let i = 0; i < 3; i++) {
    const inv = 1 / (Math.abs(d[i]) < 1e-6 ? 1e-6 : d[i]);
    const a = (-k[3 + i] - o[i]) * inv, b = (k[3 + i] - o[i]) * inv;
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 <= t1 ? t0 : enUzak;
}

export function kureIsin(k, x, y, z, dx, dy, dz, enUzak) {
  const ox = x - k[0], oy = y - k[1], oz = z - k[2];
  const b = ox * dx + oy * dy + oz * dz, c = ox * ox + oy * oy + oz * oz - k[3] * k[3];
  const D = b * b - c;
  if (D < 0) return enUzak;
  const t = -b - Math.sqrt(D);
  if (c < 0) return 0;
  return t >= 0 && t < enUzak ? t : enUzak;
}
