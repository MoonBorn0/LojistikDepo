import BOLGELER from './bolgeler.json' with { type: 'json' };

const EN_UZAK_KM = 32; // Tuzla Moda'ya düşer, Kocaeli düşmez; uzaktakilere üretilmiş mahalle gösterilir

const km = (a, b) => Math.hypot((a.lat - b.latitude) * 111.2, (a.lon - b.longitude) * 111.2 * Math.cos((a.lat * Math.PI) / 180));

export function bolgeSec(konum) {
  const [yakin] = BOLGELER.map((b) => ({ b, uzak: km(b, konum) })).sort((x, y) => x.uzak - y.uzak);
  return yakin.uzak <= EN_UZAK_KM ? yakin.b : null;
}

// Modelde üç kutu boyu var (en ağırı 2 kg)
export const paketBoyu = (kg) => (kg <= 0.5 ? 'kucuk' : kg <= 1 ? 'orta' : 'buyuk');
