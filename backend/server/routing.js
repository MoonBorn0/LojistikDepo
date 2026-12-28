// Kara ve drone rotaları, yol kapatma, uçuşa yasak bölgeler

const fs = require('fs');
const path = require('path');
const { sendProblem } = require('../enterpriseRoutes');

function register(ctx) {
  const {
    app, prisma, io, calculateHaversineDistance, interpolateCoordinates, segmentHitsCircle, pointInNoFlyZone,
    routeLengthKm, authenticateToken, authorizeAdmin
  } = ctx;

  Object.assign(ctx, { computeDroneRoute, getRoadRouteAvoiding });

  let precomputedRoutes = {};
  const preloadedKeys = new Set();
  const runtimeCacheKeys = [];
  try {
    const routesPath = path.join(__dirname, '..', 'routes_cache.json');
    if (fs.existsSync(routesPath)) {
      precomputedRoutes = JSON.parse(fs.readFileSync(routesPath, 'utf8'));
      Object.keys(precomputedRoutes).forEach(k => preloadedKeys.add(k));
      console.log(`[ROUTING] ${Object.keys(precomputedRoutes).length} adet otoyol rota önbelleği başarıyla yüklendi.`);
    }
  } catch (err) {
    console.warn('[ROUTING] routes_cache.json okunamadı:', err.message);
  }

  function setRuntimeRouteCache(key, value) {
    if (preloadedKeys.has(key)) return;
    if (!precomputedRoutes[key]) {
      while (Object.keys(precomputedRoutes).length >= 300 && runtimeCacheKeys.length > 0) {
        const oldest = runtimeCacheKeys.shift();
        if (oldest && !preloadedKeys.has(oldest)) delete precomputedRoutes[oldest];
      }
      runtimeCacheKeys.push(key);
    }
    precomputedRoutes[key] = value;
  }

  function findApproximatePreloadedRoute(source, target) {
    for (const [k, r] of Object.entries(precomputedRoutes)) {
      if (!preloadedKeys.has(k)) continue;
      if (r.coordinates && r.coordinates.length > 50) {
        const start = r.coordinates[0];
        const end = r.coordinates[r.coordinates.length - 1];
        const dStart = Math.hypot(start[0] - source.longitude, start[1] - source.latitude);
        const dEnd = Math.hypot(end[0] - target.longitude, end[1] - target.latitude);
        if (dStart < 0.25 && dEnd < 0.25) {
          return {
            coordinates: r.coordinates,
            distanceKm: r.distanceKm
          };
        }
      }
    }
    return null;
  }

  // Gerçek Karayolu Rotalama Motoru (Önbellek + OSRM + Akıllı Koridor Yedek)
  async function getRoadRoute(source, target) {
    const hasCoords = source?.latitude != null && source?.longitude != null && target?.latitude != null && target?.longitude != null;
    const directKm = hasCoords
      ? calculateHaversineDistance(source.latitude, source.longitude, target.latitude, target.longitude)
      : Infinity;
    const hasHubEnd = Boolean(source?.isHub || target?.isHub);
    const insideCity = directKm < 40;
    const useExact = hasHubEnd || insideCity;
    const exactKey = hasCoords
      ? `${Number(source.latitude).toFixed(4)},${Number(source.longitude).toFixed(4)}_${Number(target.latitude).toFixed(4)},${Number(target.longitude).toFixed(4)}`
      : null;

    if (useExact) {
      if (exactKey && precomputedRoutes[exactKey]) {
        return {
          coordinates: precomputedRoutes[exactKey].coordinates,
          distanceKm: precomputedRoutes[exactKey].distanceKm
        };
      }
    } else {
      // 1. Doğrudan ID bazlı önbellek
      if (source.id && target.id) {
        const idKey = `${source.id}-${target.id}`;
        if (precomputedRoutes[idKey]) {
          return {
            coordinates: precomputedRoutes[idKey].coordinates,
            distanceKm: precomputedRoutes[idKey].distanceKm
          };
        }
      }

      // 2. İsim / Slug bazlı önbellek (Veritabanı yeniden tohumlansa bile kalıcı çalışır)
      if (source.name && target.name) {
        const slug = (str) => str.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
        const slugKey = `${slug(source.name)}_${slug(target.name)}`;
        if (precomputedRoutes[slugKey]) {
          return {
            coordinates: precomputedRoutes[slugKey].coordinates,
            distanceKm: precomputedRoutes[slugKey].distanceKm
          };
        }
      }

      // 3. Yakın Koordinat bazlı önbellek
      if (hasCoords) {
        const coordKey = `${Number(source.latitude).toFixed(2)},${Number(source.longitude).toFixed(2)}_${Number(target.latitude).toFixed(2)},${Number(target.longitude).toFixed(2)}`;
        if (precomputedRoutes[coordKey]) {
          return {
            coordinates: precomputedRoutes[coordKey].coordinates,
            distanceKm: precomputedRoutes[coordKey].distanceKm
          };
        }

        // 4. Koordinat Yakınlık Araması (Mevcut 42 otoyol rotasından başlangıç ve bitişi eşleşen)
        const approx = findApproximatePreloadedRoute(source, target);
        if (approx) return approx;
      }
    }

    const crossesGeorgia = hasCoords && ((Number(source.longitude) > 44.5 && Number(target.longitude) < 44.5) ||
      (Number(source.longitude) < 44.5 && Number(target.longitude) > 44.5));
    const via = { latitude: 41.6938, longitude: 44.8015 };
    const routePoints = crossesGeorgia ? [source, via, target] : [source, target];

    // 2. Canlı OSRM sorgusu (12 saniye timeout, User-Agent header ile)
    try {
      const pointPath = routePoints.map(point => `${point.longitude},${point.latitude}`).join(';');
      const osrmUrl = `http://router.project-osrm.org/route/v1/driving/${pointPath}?geometries=geojson&overview=full`;
      const osrmRes = await fetch(osrmUrl, {
        signal: AbortSignal.timeout(12000),
        headers: { 'User-Agent': 'LojistikDepo/2.0 (Logistics System)' }
      });
      if (osrmRes.ok) {
        const osrmData = await osrmRes.json();
        if (osrmData.routes && osrmData.routes.length > 0) {
          const routeData = osrmData.routes[0];
          const dist = (routeData.distance / 1000).toFixed(2);
          const entry = {
            coordinates: routeData.geometry.coordinates,
            distanceKm: dist
          };
          if (useExact && exactKey) {
            setRuntimeRouteCache(exactKey, entry);
          } else if (source.id && target.id) {
            setRuntimeRouteCache(`${source.id}-${target.id}`, entry);
          }
          return entry;
        }
      }

    } catch (err) {
      console.warn("[ROUTING] Canlı OSRM servisi zaman aşımına uğradı veya ulaşılamadı:", err.message);
    }

    // Şehirler arası hub etabı için OSRM ulaşılamıyorsa ana depoya kadar olan yaklaşık otoyol rotasını kullan
    if (hasHubEnd && !insideCity && hasCoords) {
      const approx = findApproximatePreloadedRoute(source, target);
      if (approx) return approx;
    }

    // 3. Yedek Çözüm
    const fallbackKm = Number.isFinite(directKm) ? directKm : calculateHaversineDistance(source.latitude, source.longitude, target.latitude, target.longitude);
    const distanceKm = (crossesGeorgia
      ? (calculateHaversineDistance(source.latitude, source.longitude, via.latitude, via.longitude) +
        calculateHaversineDistance(via.latitude, via.longitude, target.latitude, target.longitude)) * 1.25
      : fallbackKm * 1.25).toFixed(2);
    const coordinates = crossesGeorgia
      ? [...interpolateCoordinates(source, via, 75), ...interpolateCoordinates(via, target, 75).slice(1)]
      : interpolateCoordinates(source, target, 150);
    return { coordinates, distanceKm };
  }

  // ==========================================
  // DİNAMİK YENİDEN ROTALAMA: Yol kapanmaları ve dolaşma rotaları
  // ==========================================
  let roadClosures = []; // { id, latitude, longitude, radiusKm, createdAt }
  let nextClosureId = 1;
  let noFlyZones = [
    { id: 1, name: 'İstanbul Havalimanı', latitude: 41.275, longitude: 28.752, radiusKm: 4, createdAt: new Date().toISOString() },
    { id: 2, name: 'Sabiha Gökçen', latitude: 40.898, longitude: 29.309, radiusKm: 4, createdAt: new Date().toISOString() },
    { id: 3, name: 'Esenboğa', latitude: 40.128, longitude: 32.995, radiusKm: 4, createdAt: new Date().toISOString() },
    { id: 4, name: 'Adnan Menderes', latitude: 38.292, longitude: 27.157, radiusKm: 4, createdAt: new Date().toISOString() },
    { id: 5, name: 'Antalya Havalimanı', latitude: 36.898, longitude: 30.800, radiusKm: 4, createdAt: new Date().toISOString() },
    { id: 6, name: 'Haydar Aliyev Havalimanı', latitude: 40.467, longitude: 50.047, radiusKm: 4, createdAt: new Date().toISOString() }
  ];
  let nextNoFlyZoneId = 7;

  function computeDroneRoute(from, to) {
    const blocked = noFlyZones.find(zone => pointInNoFlyZone(from, zone) || pointInNoFlyZone(to, zone) || segmentHitsCircle(from, to, zone));
    if (!blocked) return { coordinates: [...interpolateCoordinates(from, to, 60)], distanceKm: calculateHaversineDistance(from.latitude, from.longitude, to.latitude, to.longitude), zone: null };
    if (pointInNoFlyZone(from, blocked) || pointInNoFlyZone(to, blocked)) return { coordinates: null, distanceKm: 0, zone: blocked };
    const kmLat = 111;
    const kmLng = 111 * Math.cos(blocked.latitude * Math.PI / 180);
    const dx = (to.longitude - from.longitude) * kmLng, dy = (to.latitude - from.latitude) * kmLat;
    const len = Math.hypot(dx, dy) || 1;
    const perp = { x: -dy / len, y: dx / len };
    const along = { x: dx / len, y: dy / len };
    const offset = blocked.radiusKm * 1.25;
    const candidates = [1, -1].map(side => {
      const p1 = { latitude: blocked.latitude + (perp.y * offset + along.y * blocked.radiusKm) / kmLat, longitude: blocked.longitude + (perp.x * offset + along.x * blocked.radiusKm) / kmLng };
      const p2 = { latitude: blocked.latitude + (perp.y * offset - along.y * blocked.radiusKm) / kmLat, longitude: blocked.longitude + (perp.x * offset - along.x * blocked.radiusKm) / kmLng };
      return side === 1 ? [p1, p2] : [
        { latitude: blocked.latitude - (perp.y * offset + along.y * blocked.radiusKm) / kmLat, longitude: blocked.longitude - (perp.x * offset + along.x * blocked.radiusKm) / kmLng },
        { latitude: blocked.latitude - (perp.y * offset - along.y * blocked.radiusKm) / kmLat, longitude: blocked.longitude - (perp.x * offset - along.x * blocked.radiusKm) / kmLng }
      ];
    }).filter(points => points.every(p => !noFlyZones.some(z => pointInNoFlyZone(p, z))));
    const routes = candidates.map(points => {
      const routePoints = [from, ...points, to];
      const coordinates = [];
      for (let i = 1; i < routePoints.length; i++) coordinates.push(...(i === 1 ? interpolateCoordinates(routePoints[i - 1], routePoints[i], 20) : interpolateCoordinates(routePoints[i - 1], routePoints[i], 20).slice(1)));
      return { coordinates, distanceKm: routeLengthKm(coordinates), zone: blocked };
    }).filter(r => !r.coordinates.some((c, i) => i && noFlyZones.some(z => segmentHitsCircle({ longitude: r.coordinates[i - 1][0], latitude: r.coordinates[i - 1][1] }, { longitude: c[0], latitude: c[1] }, z))));
    return routes.sort((a, b) => a.distanceKm - b.distanceKm)[0] || { coordinates: null, distanceKm: 0, zone: blocked };
  }

  // Rota (koordinatlar [lng, lat]) aktif bir kapalı bölgeden geçiyor mu?
  function routeHitsClosure(coordinates, closures = roadClosures) {
    return closures.some(c => coordinates.some(([lng, lat]) =>
      calculateHaversineDistance(lat, lng, c.latitude, c.longitude) <= c.radiusKm));
  }

  // OSRM'den ara noktalı (via) karayolu rotası; ulaşılamazsa düz çizgi parçalarıyla yedek rota
  async function fetchViaRoute(points) {
    try {
      const coords = points.map(p => `${p.longitude},${p.latitude}`).join(';');
      const osrmRes = await fetch(`http://router.project-osrm.org/route/v1/driving/${coords}?geometries=geojson&overview=full`, {
        signal: AbortSignal.timeout(12000),
        headers: { 'User-Agent': 'LojistikDepo/2.0 (Logistics System)' }
      });
      if (osrmRes.ok) {
        const data = await osrmRes.json();
        if (data.routes && data.routes.length > 0) {
          return { coordinates: data.routes[0].geometry.coordinates, distanceKm: Number((data.routes[0].distance / 1000).toFixed(2)), source: 'osrm' };
        }
      }
    } catch (err) {
      console.warn('[YENİDEN ROTALAMA] OSRM ara noktalı rota alınamadı:', err.message);
    }
    const coordinates = [];
    for (let i = 1; i < points.length; i++) {
      const segment = interpolateCoordinates(points[i - 1], points[i], 60);
      coordinates.push(...(i === 1 ? segment : segment.slice(1)));
    }
    return { coordinates, distanceKm: Number((routeLengthKm(coordinates) * 1.25).toFixed(2)), source: 'yedek' };
  }

  // Kapalı bölgeyi dolaşan rota: bölgenin iki yanında, giderek uzaklaşan ara noktalar denenir; en kısası seçilir
  async function computeDetourRoute(from, to, closure) {
    const kmPerDegLat = 111.0;
    const kmPerDegLng = 111.0 * Math.cos(closure.latitude * Math.PI / 180);
    const dx = (to.longitude - from.longitude) * kmPerDegLng;
    const dy = (to.latitude - from.latitude) * kmPerDegLat;
    const len = Math.hypot(dx, dy) || 1;
    const perp = { x: -dy / len, y: dx / len };

    let best = null;
    for (const offsetKm of [closure.radiusKm * 2 + 15, closure.radiusKm * 4 + 30]) {
      for (const side of [1, -1]) {
        const waypoint = {
          latitude: closure.latitude + (perp.y * offsetKm * side) / kmPerDegLat,
          longitude: closure.longitude + (perp.x * offsetKm * side) / kmPerDegLng
        };
        const candidate = await fetchViaRoute([from, waypoint, to]);
        if (!routeHitsClosure(candidate.coordinates) && (!best || candidate.distanceKm < best.distanceKm)) {
          best = candidate;
        }
      }
      if (best) break; // yakın ara noktayla çözüldüyse daha uzağını deneme
    }
    return best;
  }

  // Tüm yeni seferler için: rota kapalı bölgeden geçiyorsa dolaşma rotası kullanılır
  async function getRoadRouteAvoiding(source, target) {
    const route = await getRoadRoute(source, target);
    const hit = roadClosures.find(c => routeHitsClosure(route.coordinates, [c]));
    if (!hit) return route;
    const detour = await computeDetourRoute(source, target, hit);
    return detour || route;
  }

  // Kapalı bölgeden geçen yoldaki ve sıradaki kamyon etaplarını, aracın bulunduğu noktadan itibaren yeniden rotalar
  async function rerouteAffectedDeliveries(closure) {
    const deliveries = await prisma.delivery.findMany({
      where: { status: { in: ['Yolda', 'Sırada'] }, isFlight: false },
      include: { vehicle: true, warehouse: true }
    });
    const plans = [];
    for (const d of deliveries) {
      if (d.vehicle.type === 'DRONE' || !d.routeJson) continue;
      const coords = JSON.parse(d.routeJson);
      const remaining = coords.slice(d.status === 'Yolda' ? d.currentStep : 0);
      if (remaining.length < 2 || !routeHitsClosure(remaining, [closure])) continue;
      const from = { latitude: remaining[0][1], longitude: remaining[0][0] };
      const detour = await computeDetourRoute(from, d.warehouse, closure);
      plans.push({ d, remaining, detour });
    }

    const results = [];
    await ctx.withWorkerPaused(async () => {
      for (const { d, remaining, detour } of plans) {
        if (!detour) {
          await prisma.auditLog.create({ data: { action: 'YENIDEN_ROTA_BULUNAMADI', details: `🚧 ${d.vehicle.plate} için kapalı bölgeyi dolaşan alternatif rota bulunamadı; araç mevcut rotada kalıyor.` } });
          results.push({ plate: d.vehicle.plate, rerouted: false });
          continue;
        }
        const oldKm = routeLengthKm(remaining) || 1;
        const newKm = routeLengthKm(detour.coordinates);
        const extraKm = newKm - oldKm;
        const newDistance = Math.max(0, Number(d.distanceKm) + extraKm);
        const fuelPerKm = d.distanceKm > 0 ? d.fuelCost / d.distanceKm : 0;
        // Araç hızını korumak için adım boyu, yeni yolun uzunluğuna göre ayarlanır
        const oldTicks = remaining.length / d.pointsPerStep;
        const newTicks = Math.max(1, oldTicks * (newKm / oldKm));
        await prisma.delivery.update({
          where: { id: d.id },
          data: {
            routeJson: JSON.stringify(detour.coordinates),
            currentStep: 0,
            totalSteps: detour.coordinates.length - 1,
            pointsPerStep: Math.max(1, Math.round(detour.coordinates.length / newTicks)),
            distanceKm: Number(newDistance.toFixed(2)),
            fuelCost: Math.round(fuelPerKm * newDistance)
          }
        });
        await prisma.auditLog.create({
          data: { action: 'YENIDEN_ROTALAMA', details: `🚧 ${d.vehicle.plate} kapalı yolu dolaşacak şekilde yeniden rotalandı (${extraKm >= 0 ? '+' : ''}${extraKm.toFixed(1)} km, hedef: ${d.warehouse.name}).` }
        });
        if (d.status === 'Yolda') {
          io.emit('route_rerouted', {
            vehicleId: d.vehicleId,
            route: detour.coordinates.map(c => [c[1], c[0]]),
            oldRoute: remaining.map(c => [c[1], c[0]]),
            isFlight: false
          });
        }
        results.push({ plate: d.vehicle.plate, rerouted: true, extraKm: Number(extraKm.toFixed(1)), queuedLeg: d.status === 'Sırada' });
      }
    });
    return results;
  }

  app.get('/api/no-fly-zones', (req, res) => res.json(noFlyZones));
  app.post('/api/no-fly-zones', authenticateToken, authorizeAdmin, async (req, res) => {
    const latitude = Number(req.body.latitude), longitude = Number(req.body.longitude);
    const radiusKm = req.body.radiusKm === undefined ? 3 : Number(req.body.radiusKm);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(radiusKm) || radiusKm <= 0 || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return sendProblem(res, 400, 'Geçersiz uçuşa yasak bölge', 'Konum ve yarıçap geçerli olmalıdır.', req);
    const zone = { id: nextNoFlyZoneId++, name: req.body.name || `Uçuşa yasak bölge ${nextNoFlyZoneId - 1}`, latitude, longitude, radiusKm, createdAt: new Date().toISOString() };
    noFlyZones.push(zone); io.emit('no_fly_zones', noFlyZones); io.emit('data_changed'); res.json(zone);
  });
  app.delete('/api/no-fly-zones/:id', authenticateToken, authorizeAdmin, async (req, res) => {
    const id = Number(req.params.id), before = noFlyZones.length;
    noFlyZones = noFlyZones.filter(z => z.id !== id);
    if (noFlyZones.length === before) return sendProblem(res, 404, 'Bölge bulunamadı', 'Uçuşa yasak bölge bulunamadı.', req);
    io.emit('no_fly_zones', noFlyZones); io.emit('data_changed'); res.json({ success: true });
  });

  app.get('/api/road-closures', (req, res) => {
    res.json(roadClosures);
  });

  app.post('/api/road-closures', authenticateToken, authorizeAdmin, async (req, res) => {
    try {
      const latitude = Number(req.body.latitude);
      const longitude = Number(req.body.longitude);
      const radiusKm = req.body.radiusKm === undefined ? 10 : Number(req.body.radiusKm);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        return sendProblem(res, 400, 'Geçersiz Konum', 'Enlem ve boylam geçerli sayılar olmalıdır.', req);
      }
      if (!Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 50) {
        return sendProblem(res, 400, 'Geçersiz Yarıçap', 'Kapalı bölge yarıçapı 1-50 km arasında olmalıdır.', req);
      }
      const closure = { id: nextClosureId++, latitude, longitude, radiusKm, createdAt: new Date().toISOString() };
      roadClosures.push(closure);
      io.emit('road_closures', roadClosures);
      await prisma.auditLog.create({ data: { action: 'YOL_KAPANDI', details: `🚧 (${latitude.toFixed(3)}, ${longitude.toFixed(3)}) çevresinde ${radiusKm} km yarıçaplı yol kapanması bildirildi.` } });

      const rerouted = await rerouteAffectedDeliveries(closure);
      io.emit('data_changed');
      res.json({ closure, rerouted, message: `Yol kapatıldı. Etkilenen ${rerouted.length} sefer: ${rerouted.filter(r => r.rerouted).length} tanesi yeniden rotalandı.` });
    } catch (error) {
      return sendProblem(res, 500, 'Yol Kapatılamadı', error.message, req);
    }
  });

  app.delete('/api/road-closures/:id', authenticateToken, authorizeAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const before = roadClosures.length;
    roadClosures = roadClosures.filter(c => c.id !== id);
    if (roadClosures.length === before) {
      return sendProblem(res, 404, 'Kapanma Bulunamadı', 'Bu kimlikte aktif bir yol kapanması yok.', req);
    }
    io.emit('road_closures', roadClosures);
    await prisma.auditLog.create({ data: { action: 'YOL_ACILDI', details: `✅ #${id} numaralı yol kapanması kaldırıldı.` } });
    res.json({ message: 'Yol yeniden açıldı. Dolaşma rotasındaki araçlar mevcut rotalarına devam eder.' });
  });
}

module.exports = { register };
