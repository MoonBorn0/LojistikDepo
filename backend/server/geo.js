// Mesafe, geometri ve küçük yardımcılar

function register(ctx) {
  Object.assign(ctx, {
    calculateHaversineDistance, locativeName, nearestCityName, interpolateCoordinates, segmentHitsCircle,
    pointInNoFlyZone, routeLengthKm, isTruck, isVan, isRoadVehicle, fixedHours, hoursText, toPositiveInt
  });

  function calculateHaversineDistance(lat1, lon1, lat2, lon2) {
    const R = 6371; 
    const dLat = (lat2 - lat1) * (Math.PI / 180);
    const dLon = (lon2 - lon1) * (Math.PI / 180);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + 
              Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * 
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }
  // İstasyon konumunu adlandırmak için ana güzergâhlardaki iller
  const ROUTE_CITIES = [
    ['İstanbul', 41.01, 28.98], ['Kocaeli', 40.77, 29.92], ['Sakarya', 40.69, 30.44], ['Düzce', 40.84, 31.16], ['Bolu', 40.73, 31.61],
    ['Ankara', 39.93, 32.86], ['Eskişehir', 39.78, 30.52], ['Bilecik', 40.14, 29.98], ['Bursa', 40.19, 29.06], ['Balıkesir', 39.65, 27.89],
    ['Çanakkale', 40.15, 26.41], ['Tekirdağ', 40.98, 27.51], ['Edirne', 41.68, 26.56], ['İzmir', 38.42, 27.14], ['Manisa', 38.61, 27.43],
    ['Aydın', 37.85, 27.85], ['Denizli', 37.78, 29.09], ['Uşak', 38.68, 29.41], ['Afyonkarahisar', 38.76, 30.54], ['Kütahya', 39.42, 29.98],
    ['Isparta', 37.76, 30.55], ['Burdur', 37.72, 30.29], ['Antalya', 36.9, 30.7], ['Konya', 37.87, 32.48], ['Aksaray', 38.37, 34.03],
    ['Kırşehir', 39.15, 34.17], ['Kırıkkale', 39.85, 33.51], ['Çorum', 40.55, 34.95], ['Yozgat', 39.82, 34.81], ['Kayseri', 38.73, 35.49],
    ['Niğde', 37.97, 34.68], ['Adana', 37.0, 35.32], ['Mersin', 36.81, 34.64], ['Samsun', 41.29, 36.33], ['Kastamonu', 41.38, 33.78],
    ['Karabük', 41.2, 32.62], ['Zonguldak', 41.45, 31.79], ['Sivas', 39.75, 37.02], ['Gaziantep', 37.07, 37.38], ['Muğla', 37.22, 28.36],
    ['Tokat', 40.3167, 36.55], ['Erzincan', 39.75, 39.5], ['Erzurum', 39.9, 41.27], ['Kars', 40.6, 43.1], ['Ardahan', 41.11, 42.7],
    ['Artvin', 41.18, 41.82], ['Trabzon', 41.0, 39.72], ['Rize', 41.02, 40.52], ['Ordu', 40.98, 37.88], ['Giresun', 40.91, 38.39],
    ['Batum', 41.64, 41.64], ['Tiflis', 41.6938, 44.8015], ['Rustavi', 41.55, 44.99], ['Gence', 40.68, 46.36], ['Yevlah', 40.62, 47.15],
    ['Bakü', 40.4093, 49.8671], ['Sumqayıt', 40.56358, 49.71247]
  ];
  // "Bilecik'te", "İzmir'de", "Bolu'da": ünlü uyumu ve sert ünsüz benzeşmesi
  function locativeName(name) {
    const vowels = [...name.toLocaleLowerCase('tr-TR')].filter(ch => 'aeıioöuü'.includes(ch));
    const front = 'eiöü'.includes(vowels[vowels.length - 1] || 'a');
    const hard = 'fstkçşhp'.includes(name.slice(-1).toLocaleLowerCase('tr-TR'));
    return `${name}'${hard ? 't' : 'd'}${front ? 'e' : 'a'}`;
  }
  function nearestCityName(latitude, longitude) {
    let best = ROUTE_CITIES[0]; let bestKm = Infinity;
    for (const city of ROUTE_CITIES) {
      const km = calculateHaversineDistance(latitude, longitude, city[1], city[2]);
      if (km < bestKm) { bestKm = km; best = city; }
    }
    return best[0];
  }

  function interpolateCoordinates(source, target, numPoints = 150) {
    const coordinates = [];
    for (let i = 0; i <= numPoints; i++) {
      const fraction = i / numPoints;
      const lng = source.longitude + (target.longitude - source.longitude) * fraction;
      const lat = source.latitude + (target.latitude - source.latitude) * fraction;
      coordinates.push([lng, lat]);
    }
    return coordinates;
  }

  function segmentHitsCircle(from, to, zone) {
    const latScale = 111;
    const lngScale = 111 * Math.cos(zone.latitude * Math.PI / 180);
    const x1 = (from.longitude - zone.longitude) * lngScale;
    const y1 = (from.latitude - zone.latitude) * latScale;
    const x2 = (to.longitude - zone.longitude) * lngScale;
    const y2 = (to.latitude - zone.latitude) * latScale;
    const dx = x2 - x1, dy = y2 - y1;
    const t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x1 + t * dx, y1 + t * dy) <= zone.radiusKm;
  }

  function pointInNoFlyZone(point, zone) {
    return calculateHaversineDistance(point.latitude, point.longitude, zone.latitude, zone.longitude) <= zone.radiusKm;
  }

  function routeLengthKm(coordinates) {
    let km = 0;
    for (let i = 1; i < coordinates.length; i++) {
      km += calculateHaversineDistance(coordinates[i - 1][1], coordinates[i - 1][0], coordinates[i][1], coordinates[i][0]);
    }
    return km;
  }
  function isTruck(vehicle) { return vehicle?.type === 'TRUCK'; }
  function isVan(vehicle) { return vehicle?.type === 'VAN'; }
  function isRoadVehicle(vehicle) { return vehicle?.type === 'TRUCK' || vehicle?.type === 'VAN'; }
  function fixedHours(value) { return Number(Number(value || 0).toFixed(2)); }
  // Kullanıcıya gösterilen süre metni: "9,7" (tek ondalık, virgül)
  function hoursText(value) { return Number(value || 0).toLocaleString('tr-TR', { maximumFractionDigits: 1 }); }

  // Girdi doğrulama yardımcısı: yalnızca pozitif tam sayıları kabul eder
  function toPositiveInt(value, fieldName) {
    const num = Number(value);
    if (!Number.isInteger(num) || num <= 0) {
      throw new Error(`Geçersiz ${fieldName}: pozitif bir tam sayı olmalıdır.`);
    }
    return num;
  }

  function nearestNeighbour2Opt(depot, customers) {
    const remaining = [...customers];
    const route = [];
    let current = depot;
    while (remaining.length) {
      let bestIndex = 0;
      let bestDistance = Infinity;
      remaining.forEach((customer, index) => {
        const distance = calculateHaversineDistance(current.latitude, current.longitude, customer.latitude, customer.longitude);
        if (distance < bestDistance) { bestDistance = distance; bestIndex = index; }
      });
      current = remaining.splice(bestIndex, 1)[0];
      route.push(current);
    }
    const distance = (a, b) => calculateHaversineDistance(a.latitude, a.longitude, b.latitude, b.longitude);
    const points = [depot, ...route];
    const length = list => list.slice(1).reduce((sum, point, index) => sum + distance(list[index], point), 0);
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 1; i < points.length - 1; i++) for (let k = i + 1; k < points.length; k++) {
        const candidate = [...points.slice(0, i), ...points.slice(i, k + 1).reverse(), ...points.slice(k + 1)];
        if (length(candidate) + 1e-9 < length(points)) { points.splice(0, points.length, ...candidate); improved = true; }
      }
    }
    return points.slice(1);
  }
}

module.exports = { register };
