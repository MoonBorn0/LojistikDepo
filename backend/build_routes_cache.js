const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const fs = require('fs');
const path = require('path');

function slugify(name) {
  return name.toLowerCase()
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchRouteWithRetry(from, to, retries = 3) {
  const url = `http://router.project-osrm.org/route/v1/driving/${from.longitude},${from.latitude};${to.longitude},${to.latitude}?geometries=geojson&overview=full`;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'MoonBornLogistics/2.0 (Route Engine)' },
        signal: AbortSignal.timeout(12000)
      });
      if (res.ok) {
        const data = await res.json();
        if (data.routes && data.routes.length > 0) {
          const route = data.routes[0];
          return {
            coordinates: route.geometry.coordinates,
            distanceKm: (route.distance / 1000).toFixed(2),
            durationMin: Math.round(route.duration / 60)
          };
        }
      }
    } catch (err) {
      console.warn(`[Attempt ${attempt}/${retries}] OSRM error for ${from.name} -> ${to.name}: ${err.message}`);
    }
    await sleep(1000);
  }
  return null;
}

async function main() {
  const warehouses = await prisma.warehouse.findMany();
  console.log(`=== ${warehouses.length} DEPO İÇİN TÜM ROTALAR HESAPLANIYOR VE DOĞRULANIYOR ===`);

  // Mevcut önbellek varsa yükle
  let cache = {};
  const cachePath = path.join(__dirname, 'routes_cache.json');
  if (fs.existsSync(cachePath)) {
    try {
      cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    } catch {}
  }

  const results = [];
  let successCount = 0;
  let failCount = 0;

  for (let i = 0; i < warehouses.length; i++) {
    for (let j = 0; j < warehouses.length; j++) {
      if (i === j) continue;
      const from = warehouses[i];
      const to = warehouses[j];
      const idKey = `${from.id}-${to.id}`;
      const slugKey = `${slugify(from.name)}_${slugify(to.name)}`;
      const coordKey = `${from.latitude.toFixed(2)},${from.longitude.toFixed(2)}_${to.latitude.toFixed(2)},${to.longitude.toFixed(2)}`;

      console.log(`[${results.length + 1}/42] Rota sorgulanıyor: ${from.name} -> ${to.name}...`);
      
      let routeData = null;
      // Eğer önbellekte geçerli otoyol koordinatları varsa doğrudan kullan
      if (cache[idKey] && cache[idKey].coordinates && cache[idKey].coordinates.length > 100) {
        routeData = cache[idKey];
        console.log(`  -> Önbellekten alındı: ${routeData.distanceKm} km, ${routeData.coordinates.length} nokta`);
      } else {
        routeData = await fetchRouteWithRetry(from, to);
        if (routeData) {
          console.log(`  -> OSRM ile canlı hesaplandı: ${routeData.distanceKm} km, ${routeData.coordinates.length} nokta`);
        }
        await sleep(350); // OSRM sunucusuna nezaket beklemesi
      }

      if (routeData && routeData.coordinates && routeData.coordinates.length > 0) {
        // Doğrulama kontrolleri
        const firstCoord = routeData.coordinates[0];
        const lastCoord = routeData.coordinates[routeData.coordinates.length - 1];
        
        // Mesafe farkı kontrolü (başlangıç ve bitiş depoya yakın mı?)
        const startDiff = Math.hypot(firstCoord[0] - from.longitude, firstCoord[1] - from.latitude);
        const endDiff = Math.hypot(lastCoord[0] - to.longitude, lastCoord[1] - to.latitude);
        const isValid = startDiff < 0.25 && endDiff < 0.25;

        // Çoklu anahtar formatıyla önbelleğe kaydet
        cache[idKey] = routeData;
        cache[slugKey] = routeData;
        cache[coordKey] = routeData;

        results.push({
          from: from.name,
          to: to.name,
          distanceKm: routeData.distanceKm,
          points: routeData.coordinates.length,
          isValid: isValid,
          status: 'BAŞARILI'
        });
        successCount++;
      } else {
        console.error(`  ❌ HATA: ${from.name} -> ${to.name} rotası alınamadı!`);
        results.push({
          from: from.name,
          to: to.name,
          distanceKm: 0,
          points: 0,
          isValid: false,
          status: 'BAŞARISIZ'
        });
        failCount++;
      }
    }
  }

  // Önbelleği dosyaya yaz
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2), 'utf8');
  console.log(`\n=== TAMAMLANDI: ${successCount} Başarılı / ${failCount} Başarısız ===`);
  console.log(`routes_cache.json güncellendi (${Object.keys(cache).length} anahtar).`);

  // Sonuç tablosu
  console.table(results.map(r => ({
    'Kalkış Deposu': r.from,
    'Varış Deposu': r.to,
    'Mesafe (km)': r.distanceKm,
    'Koordinat Sayısı': r.points,
    'Geometri Sağlam': r.isValid ? 'EVET' : 'HAYIR'
  })));

  process.exit(failCount > 0 ? 1 : 0);
}

main().catch(err => {
  console.error("Beklenmeyen hata:", err);
  process.exit(1);
});
