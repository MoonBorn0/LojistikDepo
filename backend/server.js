require('dotenv').config();
const { AsyncLocalStorage } = require('async_hooks');
const { roleAllows, orderBarcode, canSign, proofProblem } = require('./accessRules');
const { pickNearestSource, clusterByRegion, selectTruckOrders, evaluateOtif } = require('./orderRules');
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const { PrismaClient, Prisma } = require('@prisma/client');
const http = require('http');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const {
  sendProblem,
  checkWarehouseAccess,
  sendCriticalNotification,
  ensureEnterpriseSeed,
  registerEnterpriseRoutes,
  receivePurchaseOrder
} = require('./enterpriseRoutes');

let precomputedRoutes = {};
try {
  const routesPath = path.join(__dirname, 'routes_cache.json');
  if (fs.existsSync(routesPath)) {
    precomputedRoutes = JSON.parse(fs.readFileSync(routesPath, 'utf8'));
    console.log(`[ROUTING] ${Object.keys(precomputedRoutes).length} adet otoyol rota önbelleği başarıyla yüklendi.`);
  }
} catch (err) {
  console.warn('[ROUTING] routes_cache.json okunamadı:', err.message);
}

const SECRET_KEY = process.env.JWT_SECRET;
if (!SECRET_KEY) {
  console.error('JWT_SECRET tanımlı değil. backend/.env dosyasına ekleyin (bkz. backend/.env.example).');
  process.exit(1);
}

// Kullanıcı her istekte veritabanından okunur: silinen hesap ya da değişen rol hemen geçerli olur.
async function userFromToken(token) {
  let payload;
  try { payload = jwt.verify(token, SECRET_KEY); } catch { return null; }
  const user = await prisma.user.findUnique({ where: { id: Number(payload.id) || 0 }, select: { id: true, username: true, role: true, warehouseId: true, vehicleId: true } });
  return user && { ...user, exp: payload.exp };
}

// İstek boyunca oturum sahibini taşır; işlem kayıtlarına kullanıcı adı buradan yazılır.
const requestUser = new AsyncLocalStorage();

const authenticateToken = async (req, res, next) => {
  if (req.user) return next();
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return res.status(401).json({ error: "Erişim reddedildi: Token eksik!" });
  try {
    const user = await userFromToken(token);
    if (!user) return res.status(401).json({ error: "Oturum süresi dolmuş veya geçersiz token!" });
    req.user = user;
  } catch (error) {
    console.error('Oturum doğrulanamadı:', error.message);
    return res.status(503).json({ error: 'Oturum şu anda doğrulanamıyor.' });
  }
  requestUser.run(req.user, next);
};

// /api altındaki her uç oturum ister (giriş hariç). Yeni eklenen uçlar da kendiliğinden korunur.
const requireSession = (req, res, next) => {
  if (req.method === 'POST' && req.path === '/login') return next();
  authenticateToken(req, res, () => {
    if (!roleAllows(req.user.role, req.method, req.path)) {
      return sendProblem(res, 403, 'Yetkisiz İşlem', 'Sürücü hesabı bu işlemi yapamaz.', req);
    }
    next();
  });
};

const authorizeAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'ADMIN') {
    return res.status(403).json({ error: "Yetkisiz Erişim! Bu işlem için YÖNETİCİ yetkisi gereklidir." });
  }
  next();
};

const weatherCache = {};
const droneWeatherCache = {};
const weatherOverrides = new Map();
async function getDroneWeather(lat, lng, warehouseId = null) {
  if (warehouseId && weatherOverrides.get(Number(warehouseId)) === 'storm') {
    return { windKmh: 55, gustKmh: 55, precipitationMm: 0, weatherCode: 95, flyable: false, reason: 'Fırtına', overridden: true };
  }
  const key = `${Number(lat).toFixed(3)},${Number(lng).toFixed(3)}`;
  const cached = droneWeatherCache[key];
  if (cached && Date.now() - cached.time < 600000) return cached.value;
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=wind_speed_10m,wind_gusts_10m,precipitation,weather_code`, { signal: AbortSignal.timeout(2000) });
    const data = await res.json();
    const current = data.current || {};
    const windKmh = Number(current.wind_speed_10m || 0);
    const gustKmh = Number(current.wind_gusts_10m || 0);
    const precipitationMm = Number(current.precipitation || 0);
    const weatherCode = Number(current.weather_code);
    const reason = weatherCode === 95 || weatherCode === 96 || weatherCode === 99 ? 'Fırtına' : windKmh > 35 ? `Rüzgâr ${windKmh.toFixed(0)} km/s` : gustKmh > 45 ? `Hamle ${gustKmh.toFixed(0)} km/s` : precipitationMm > 0.5 ? `Yağış ${precipitationMm.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} mm` : 'Uygun';
    const value = { windKmh, gustKmh, precipitationMm, weatherCode, flyable: !(windKmh > 35 || gustKmh > 45 || precipitationMm > 0.5 || [95, 96, 99].includes(weatherCode)), reason, overridden: false };
    droneWeatherCache[key] = { value, time: Date.now() };
    return value;
  } catch {
    return cached?.value || { windKmh: null, gustKmh: null, precipitationMm: null, weatherCode: null, flyable: true, reason: 'Bilinmiyor', overridden: false };
  }
}
async function getWeather(lat, lng) {
  const key = `${Math.round(lat)},${Math.round(lng)}`;
  if (weatherCache[key] && Date.now() - weatherCache[key].time < 600000) {
    return weatherCache[key].temp;
  }
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current_weather=true`, {
      signal: AbortSignal.timeout(2000)
    });
    const data = await res.json();
    const weather = `${data.current_weather.temperature}°C, Rüzgar: ${data.current_weather.windspeed}km/s`;
    weatherCache[key] = { temp: weather, time: Date.now() };
    return weather;
  } catch {
    return weatherCache[key]?.temp || "Bilinmiyor";
  }
}

function calculateHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; 
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + 
            Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * 
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

// Şehir içi drone sınırları
const DRONE_MAX_PAYLOAD_KG = 5;
const DRONE_MAX_RANGE_KM = 15; // depodan müşteriye tek yön, kuş uçuşu
const DRONE_HOME_RADIUS_KM = 1; // drone bu mesafedeki depoya bağlı sayılır
const PLANE_MIN_DISTANCE_KM = 400; // aktarma merkezine bu mesafenin üstünde uçak tercih edilir
const DRONE_BATTERY_RESERVE_PCT = 20;
// AETR sürücü çalışma süresi (yalnızca TRUCK için)
const DRIVER_MAX_CONTINUOUS_H = 4.5;
const DRIVER_BREAK_H = 0.75;
const DRIVER_MAX_DAILY_H = 9;
const DRIVER_DAILY_REST_H = 11;
const TRUCK_AVG_SPEED_KMH = 70;
// Kamyon yakıtı: ortalama tüketim, yolda yakıt alma eşiği ve süresi
const TRUCK_FUEL_L_PER_KM = 0.38;
const TRUCK_REFUEL_THRESHOLD = 0.15; // depo %15'in altına inince istasyonda durur
const TRUCK_REFUEL_AT_REST_BELOW = 0.4; // mola başlarken depo %40'ın altındaysa molada doldurulur
const TRUCK_REFUEL_H = 20 / 60;
// İstasyon konumunu adlandırmak için ana güzergâhlardaki iller
const ROUTE_CITIES = [
  ['İstanbul', 41.01, 28.98], ['Kocaeli', 40.77, 29.92], ['Sakarya', 40.69, 30.44], ['Düzce', 40.84, 31.16], ['Bolu', 40.73, 31.61],
  ['Ankara', 39.93, 32.86], ['Eskişehir', 39.78, 30.52], ['Bilecik', 40.14, 29.98], ['Bursa', 40.19, 29.06], ['Balıkesir', 39.65, 27.89],
  ['Çanakkale', 40.15, 26.41], ['Tekirdağ', 40.98, 27.51], ['Edirne', 41.68, 26.56], ['İzmir', 38.42, 27.14], ['Manisa', 38.61, 27.43],
  ['Aydın', 37.85, 27.85], ['Denizli', 37.78, 29.09], ['Uşak', 38.68, 29.41], ['Afyonkarahisar', 38.76, 30.54], ['Kütahya', 39.42, 29.98],
  ['Isparta', 37.76, 30.55], ['Burdur', 37.72, 30.29], ['Antalya', 36.9, 30.7], ['Konya', 37.87, 32.48], ['Aksaray', 38.37, 34.03],
  ['Kırşehir', 39.15, 34.17], ['Kırıkkale', 39.85, 33.51], ['Çorum', 40.55, 34.95], ['Yozgat', 39.82, 34.81], ['Kayseri', 38.73, 35.49],
  ['Niğde', 37.97, 34.68], ['Adana', 37.0, 35.32], ['Mersin', 36.81, 34.64], ['Samsun', 41.29, 36.33], ['Kastamonu', 41.38, 33.78],
  ['Karabük', 41.2, 32.62], ['Zonguldak', 41.45, 31.79], ['Sivas', 39.75, 37.02], ['Gaziantep', 37.07, 37.38], ['Muğla', 37.22, 28.36]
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
const DRONE_BATTERY_PER_KM = 70 / (DRONE_MAX_RANGE_KM * 2); // 15 km gidiş-dönüşte yaklaşık %70
// Daily report estimation constants. Delivery has no fuel-liter column, so cost is converted at 45 TL/L.
const DAILY_REPORT_FUEL_PRICE_PER_LITER = 45;
const DAILY_REPORT_TRUCK_CO2_KG_PER_LITER = 2.68;
const DAILY_REPORT_PLANE_CO2_KG_PER_KM = 0.90;
const DAILY_REPORT_DRONE_CO2_KG_PER_KM = 0.02;
const droneBatteryState = new Map();
const droneBatteryReservations = new Map();
const droneLaunchReasons = new Map();
const lastPersistedDroneBattery = new Map();
let lastDroneBatteryEventAt = 0;

// Soğuk zincir yalnızca simülasyon belleğinde tutulur.
const coldChainState = new Map();
const coldChainActiveVehicles = new Set();
let lastColdChainEventAt = 0;
function coldProductError(productName) {
  const error = new Error(`${productName} soğuk zincir ürünü; yalnızca frigorifik araçla taşınabilir.`);
  error.title = 'Frigorifik araç gerekli';
  return error;
}
function orderRequiresCold(order) {
  let items = [];
  try { items = JSON.parse(order?.itemsJson || '[]'); } catch {}
  return items.some(item => item.requiresCold === true);
}
function coldChainPayload() {
  return [...coldChainState.entries()].filter(([vehicleId]) => coldChainActiveVehicles.has(vehicleId)).map(([vehicleId, state]) => ({
    vehicleId, plate: state.plate, tempC: Number(state.tempC.toFixed(1)), setpoint: state.setpointC,
    min: state.minC, max: state.maxC, fault: state.fault, alarm: state.alarm,
    history: state.history.map(point => ({ ...point, tempC: Number(point.tempC.toFixed(1)) }))
  }));
}
function emitColdChain(force = false) {
  if (!force && Date.now() - lastColdChainEventAt < 1000) return;
  lastColdChainEventAt = Date.now();
  io.emit('cold_chain', coldChainPayload());
}
async function updateColdChain(activeDeliveries) {
  const loaded = new Map();
  const orderIds = [...new Set(activeDeliveries.map(delivery => delivery.orderId).filter(Boolean))];
  const coldOrderIds = new Set();
  if (orderIds.length) {
    const orders = await prisma.customerOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, itemsJson: true } });
    for (const order of orders) if (orderRequiresCold(order)) coldOrderIds.add(order.id);
  }
  for (const delivery of activeDeliveries) {
    if (delivery.vehicle?.refrigerated && (delivery.product?.requiresCold || coldOrderIds.has(delivery.orderId))) {
      if (!loaded.has(delivery.vehicleId)) loaded.set(delivery.vehicleId, []);
      loaded.get(delivery.vehicleId).push(delivery);
    }
  }
  for (const [vehicleId, deliveries] of loaded) {
    if (!deliveries.some(d => d.status === 'Yolda')) continue;
    const vehicle = deliveries[0].vehicle;
    const state = coldChainState.get(vehicleId) || {
      plate: vehicle.plate, tempC: 4, setpointC: 4, minC: 2, maxC: 8, fault: false, alarm: false, history: []
    };
    const wasAlarm = state.alarm;
    coldChainActiveVehicles.add(vehicleId);
    state.tempC = state.fault
      ? Math.min(25, state.tempC + 0.4)
      : state.tempC > state.setpointC
        ? Math.max(state.setpointC, state.tempC - 0.5)
        : Math.max(state.minC, Math.min(state.maxC, state.tempC + (Math.random() * 0.6 - 0.3)));
    state.history.push({ t: new Date().toISOString(), tempC: state.tempC });
    if (state.history.length > 60) state.history.shift();
    state.alarm = state.tempC > state.maxC || state.tempC < state.minC;
    const alarmStarted = state.alarm && !wasAlarm;
    coldChainState.set(vehicleId, state);

    if (state.alarm && !wasAlarm) {
      await prisma.auditLog.create({ data: { action: 'SOGUK_ZINCIR_ALARM', details: `${vehicle.plate} dorse sıcaklığı ${state.tempC.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} °C — sınır ${state.minC}–${state.maxC} °C.` } });
      io.emit('cold_chain_alarm', { vehicleId, plate: vehicle.plate, tempC: state.tempC });
    } else if (!state.alarm && wasAlarm) {
      await prisma.auditLog.create({ data: { action: 'SOGUK_ZINCIR_NORMAL', details: `${vehicle.plate} dorse sıcaklığı normal aralığa döndü.` } });
    }

    for (const delivery of deliveries) {
      const oldMax = Number(delivery.maxTempC ?? -Infinity);
      if (alarmStarted || state.tempC >= oldMax + 0.5) {
        await prisma.delivery.update({ where: { id: delivery.id }, data: { maxTempC: Math.max(oldMax, state.tempC) } });
      }
    }
  }
  for (const vehicleId of coldChainState.keys()) {
    if (!loaded.has(vehicleId) || !loaded.get(vehicleId).some(d => d.status === 'Yolda')) {
      coldChainState.delete(vehicleId);
      coldChainActiveVehicles.delete(vehicleId);
    }
  }
  emitColdChain();
}

function getDroneBattery(droneId) {
  if (!droneBatteryState.has(droneId)) {
    droneBatteryState.set(droneId, { batteryPct: 100, charging: false });
  }
  return droneBatteryState.get(droneId);
}

async function loadDroneBatteryState() {
  const drones = await prisma.vehicle.findMany({
    where: { type: 'DRONE' },
    select: { id: true, batteryPct: true }
  });
  for (const drone of drones) {
    const batteryPct = Math.max(0, Math.min(100, Number(drone.batteryPct ?? 100)));
    droneBatteryState.set(drone.id, { batteryPct, charging: false });
    lastPersistedDroneBattery.set(drone.id, batteryPct);
  }
}

async function persistDroneBatteries(forceIds = [], forceAll = false) {
  const forced = new Set(forceIds);
  const updates = [];
  for (const [id, state] of droneBatteryState) {
    const batteryPct = Math.max(0, Math.min(100, Number(state.batteryPct)));
    const lastPersisted = lastPersistedDroneBattery.get(id);
    const shouldWrite = forceAll || forced.has(id) || lastPersisted === undefined || Math.abs(batteryPct - lastPersisted) >= 1;
    if (shouldWrite) updates.push({ id, batteryPct });
  }
  if (!updates.length) return;

  try {
    await prisma.$transaction(updates.map(({ id, batteryPct }) => prisma.vehicle.update({
      where: { id },
      data: { batteryPct }
    })));
    for (const { id, batteryPct } of updates) lastPersistedDroneBattery.set(id, batteryPct);
  } catch (err) {
    console.error('[DRONE BATTERY] DB yazma hatasi:', err.message);
  }
}

const droneBatteryPersistenceTimer = setInterval(() => {
  persistDroneBatteries().catch(err => console.error('[DRONE BATTERY] Kalicilik hatasi:', err.message));
}, 10000);

function droneMissionConsumption(oneWayKm) {
  return Math.max(1, Math.min(100, Math.round(Number(oneWayKm || 0) * 2 * DRONE_BATTERY_PER_KM)));
}

function emitDroneBattery(force = false) {
  if (!force && Date.now() - lastDroneBatteryEventAt < 2000) return;
  lastDroneBatteryEventAt = Date.now();
  io.emit('drone_battery', Array.from(droneBatteryState.entries()).map(([id, state]) => ({
    id, batteryPct: Math.round(state.batteryPct), charging: Boolean(state.charging)
  })));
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

// Gerçek Karayolu Rotalama Motoru (Önbellek + OSRM + Akıllı Koridor Yedek)
async function getRoadRoute(source, target) {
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
  if (source.latitude && source.longitude && target.latitude && target.longitude) {
    const coordKey = `${Number(source.latitude).toFixed(2)},${Number(source.longitude).toFixed(2)}_${Number(target.latitude).toFixed(2)},${Number(target.longitude).toFixed(2)}`;
    if (precomputedRoutes[coordKey]) {
      return {
        coordinates: precomputedRoutes[coordKey].coordinates,
        distanceKm: precomputedRoutes[coordKey].distanceKm
      };
    }

    // 4. Koordinat Yakınlık Araması (Mevcut 42 otoyol rotasından başlangıç ve bitişi eşleşen)
    for (const [k, r] of Object.entries(precomputedRoutes)) {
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
  }

  // 2. Canlı OSRM sorgusu (12 saniye timeout, User-Agent header ile)
  try {
    const osrmUrl = `http://router.project-osrm.org/route/v1/driving/${source.longitude},${source.latitude};${target.longitude},${target.latitude}?geometries=geojson&overview=full`;
    const osrmRes = await fetch(osrmUrl, {
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': 'LojistikDepo/2.0 (Logistics System)' }
    });
    if (osrmRes.ok) {
      const osrmData = await osrmRes.json();
      if (osrmData.routes && osrmData.routes.length > 0) {
        const routeData = osrmData.routes[0];
        const dist = (routeData.distance / 1000).toFixed(2);
        if (source.id && target.id) {
          // Bellek sızıntısını önlemek için önbellek boyutunu en fazla 300 rota ile sınırla
          const cacheKeys = Object.keys(precomputedRoutes);
          if (cacheKeys.length >= 300) {
            delete precomputedRoutes[cacheKeys[0]];
          }
          precomputedRoutes[`${source.id}-${target.id}`] = {
            coordinates: routeData.geometry.coordinates,
            distanceKm: dist
          };
        }
        return {
          coordinates: routeData.geometry.coordinates,
          distanceKm: dist
        };
      }
    }

  } catch (err) {
    console.warn("[ROUTING] Canlı OSRM servisi zaman aşımına uğradı veya ulaşılamadı:", err.message);
  }

  // 3. Yedek Çözüm
  const directKm = calculateHaversineDistance(source.latitude, source.longitude, target.latitude, target.longitude);
  const distanceKm = (directKm * 1.25).toFixed(2);
  const coordinates = interpolateCoordinates(source, target, 150);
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
  { id: 5, name: 'Antalya Havalimanı', latitude: 36.898, longitude: 30.800, radiusKm: 4, createdAt: new Date().toISOString() }
];
let nextNoFlyZoneId = 6;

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

function routeLengthKm(coordinates) {
  let km = 0;
  for (let i = 1; i < coordinates.length; i++) {
    km += calculateHaversineDistance(coordinates[i - 1][1], coordinates[i - 1][0], coordinates[i][1], coordinates[i][0]);
  }
  return km;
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

const app = express();
let simClockMs = null;
const prisma = new PrismaClient();
// Sipariş takibi simülasyon saatini gösterir: etap açılış/yola çıkış ve sipariş teslim anlarının
// simülasyon zamanı her yazma noktasında ayrı ayrı değil, burada tek yerden doldurulur.
prisma.$use(async (params, next) => {
  // Aynı istemcinin etkileşimli transaction sorguları da bu middleware'den geçer.
  const { model, action, args } = params;
  if (model === 'AuditLog' || model === 'NotificationLog' || model === 'PurchaseOrder') {
    const creating = action === 'upsert' ? args.create : ['create', 'createMany'].includes(action) ? args.data : null;
    const field = model === 'PurchaseOrder' ? 'createdSimAt' : 'simAt';
    for (const row of Array.isArray(creating) ? creating : [creating]) {
      if (row) row[field] ??= simNow();
      if (row && model === 'AuditLog') row.username ??= requestUser.getStore()?.username ?? null;
    }
    // Kabul işlemleri receivedAt'e gerçek zamanı yazar. Geçmiş kayıtların saatini değiştirme.
    if (model === 'PurchaseOrder') {
      const update = action === 'upsert' ? args.update : ['update', 'updateMany'].includes(action) ? args.data : null;
      if (update?.receivedAt !== undefined && update.receivedSimAt === undefined) {
        const value = update.receivedAt;
        update.receivedSimAt = (value && typeof value === 'object' && 'set' in value ? value.set : value) == null ? null : simNow();
      }
    }
  }
  if (simClockMs != null) {
    const stamp = (data) => {
      if (!data || typeof data !== 'object') return;
      if (params.model === 'Delivery') {
        if (params.action === 'create' && data.createdSimAt === undefined) data.createdSimAt = simNow();
        if (data.status === 'Yolda' && data.departedSimAt === undefined) data.departedSimAt = simNow();
      }
      if (params.model === 'CustomerOrder') {
        if (params.action === 'create' && data.simAt === undefined) data.simAt = simNow();
        if (data.deliveredAt && data.deliveredSimAt === undefined) data.deliveredSimAt = simNow();
      }
    };
    if (['create', 'update', 'updateMany'].includes(params.action)) stamp(params.args?.data);
  }
  return next(params);
});

app.use(cors());
app.use(express.json());
app.use('/api', requireSession);

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

const driverRuntime = new Map();
const driverLastPersistAt = new Map();
const windowWaitAudits = new Set();
function isTruck(vehicle) { return vehicle?.type === 'TRUCK'; }
function fixedHours(value) { return Number(Number(value || 0).toFixed(2)); }
// Kullanıcıya gösterilen süre metni: "9,7" (tek ondalık, virgül)
function hoursText(value) { return Number(value || 0).toLocaleString('tr-TR', { maximumFractionDigits: 1 }); }
function driverHoursPayload(vehicle) {
  const drivingHours = Number(vehicle.drivingHours || 0);
  const continuousHours = Number(vehicle.continuousHours || 0);
  return {
    vehicleId: vehicle.id, plate: vehicle.plate, driverName: vehicle.driverName, status: vehicle.status,
    drivingHours: fixedHours(drivingHours), continuousHours: fixedHours(continuousHours),
    remainingDailyH: fixedHours(Math.max(0, DRIVER_MAX_DAILY_H - drivingHours)),
    remainingContinuousH: fixedHours(Math.max(0, DRIVER_MAX_CONTINUOUS_H - continuousHours)),
    restType: vehicle.restType || null, restRemainingH: fixedHours(vehicle.restRemainingH),
    onTrip: Boolean(vehicle.deliveries?.some(d => ['Yolda', 'Sırada'].includes(d.status)))
  };
}
async function emitDriverHours() {
  const vehicles = await prisma.vehicle.findMany({ where: { type: 'TRUCK' }, include: { deliveries: { where: { status: { in: ['Yolda', 'Sırada'] } }, select: { status: true } } } });
  io.emit('driver_hours', vehicles.map(driverHoursPayload));
}
async function driverAudit(action, details) {
  await prisma.auditLog.create({ data: { action, details } });
  await emitDriverHours();
  io.emit('data_changed');
}
// Kamyonun deposunu doldurur ve kaydını tutar. kind: YOLDA (istasyonda 20 dk), MOLADA, DEPODA
async function refuelTruck(vehicle, kind) {
  const capacity = Number(vehicle.tankCapacityL || 600);
  const liters = Math.round((capacity - Number(vehicle.fuelLiters || 0)) * 10) / 10;
  if (liters <= 0.5) return null;
  const location = nearestCityName(vehicle.latitude, vehicle.longitude);
  const cost = Math.round(liters * DAILY_REPORT_FUEL_PRICE_PER_LITER);
  await prisma.vehicle.update({ where: { id: vehicle.id }, data: { fuelLiters: capacity } });
  vehicle.fuelLiters = capacity;
  await prisma.refuelLog.create({ data: { vehicleId: vehicle.id, plate: vehicle.plate, liters, cost, location, kind, simAt: simNow() } });
  if (kind !== 'DEPODA') {
    const message = kind === 'YOLDA'
      ? `${vehicle.plate} ${locativeName(location)} yakıt alıyor (${liters.toLocaleString('tr-TR')} L, ₺${cost.toLocaleString('tr-TR')}).`
      : `${vehicle.plate} mola sırasında ${locativeName(location)} yakıt aldı (${liters.toLocaleString('tr-TR')} L).`;
    await prisma.auditLog.create({ data: { action: 'YAKIT_ALINDI', details: message } });
    io.emit('truck_refuel', { vehicleId: vehicle.id, plate: vehicle.plate, message });
  }
  io.emit('maintenance_changed');
  return { liters, cost, location };
}
async function startDriverRest(vehicle, type, remaining, onTrip) {
  if (!isTruck(vehicle) || vehicle.restType === type) return;
  const status = type === 'GUNLUK' ? 'Dinleniyor' : (onTrip ? 'Transferde' : 'Boşta');
  await prisma.vehicle.update({ where: { id: vehicle.id }, data: { restType: type, restRemainingH: remaining, status } });
  Object.assign(vehicle, { restType: type, restRemainingH: remaining, status });
  // Bellekteki kalan süre de yeni dinlenmeyle başlamalı; önceki moladan kalan 0 değeri dinlenmeyi hemen bitirir.
  driverRuntime.set(vehicle.id, { ...(driverRuntime.get(vehicle.id) || { idleH: 0 }), restRemainingH: remaining, idleH: 0 });
  driverLastPersistAt.set(vehicle.id, Date.now());
  if (type === 'YAKIT') { await refuelTruck(vehicle, 'YOLDA'); await emitDriverHours(); return; }
  if (onTrip && Number(vehicle.fuelLiters || 0) < Number(vehicle.tankCapacityL || 600) * TRUCK_REFUEL_AT_REST_BELOW) await refuelTruck(vehicle, 'MOLADA');
  await driverAudit(type === 'MOLA' ? 'SURUCU_MOLA' : 'SURUCU_DINLENME',
    type === 'MOLA'
      ? `${vehicle.driverName || 'Sürücü'} (${vehicle.plate}) 4,5 saat kesintisiz sürdü; 45 dk mola verdi.`
      : `${vehicle.driverName || 'Sürücü'} (${vehicle.plate}) günlük sürüş sınırına ulaştı; 11 saat günlük dinlenme verdi.`);
}
async function finishDriverRest(vehicle, onTrip) {
  if (!isTruck(vehicle) || !vehicle.restType) return;
  const oldType = vehicle.restType;
  // 20 dk yakıt molası AETR molası sayılmaz; kesintisiz sürüş süresi sıfırlanmaz
  const data = oldType === 'GUNLUK'
    ? { drivingHours: 0, continuousHours: 0, restType: null, restRemainingH: 0, status: onTrip ? 'Transferde' : 'Boşta' }
    : oldType === 'YAKIT' || oldType === 'OLAY'
      ? { restType: null, restRemainingH: 0, status: onTrip ? 'Transferde' : 'Boşta' }
      : { continuousHours: 0, restType: null, restRemainingH: 0, status: onTrip ? 'Transferde' : 'Boşta' };
  if (oldType === 'OLAY') await incidents.finishPause(vehicle.id, data);
  else await prisma.vehicle.update({ where: { id: vehicle.id }, data });
  Object.assign(vehicle, data);
  driverRuntime.set(vehicle.id, { ...(driverRuntime.get(vehicle.id) || { idleH: 0 }), restRemainingH: undefined, idleH: 0 });
  driverLastPersistAt.set(vehicle.id, Date.now());
  if (oldType === 'YAKIT' || oldType === 'OLAY') { await emitDriverHours(); return; }
  await driverAudit('SURUCU_DEVAM', `${vehicle.driverName || 'Sürücü'} (${vehicle.plate}) ${oldType === 'MOLA' ? 'molasını' : 'günlük dinlenmesini'} tamamladı; sefere devam ediyor.`);
}

io.use(async (socket, next) => {
  try {
    const user = await userFromToken(socket.handshake.auth?.token);
    if (!user) return next(new Error('unauthorized'));
    // Oturum bitince canlı yayın da kesilir
    const timer = setTimeout(() => socket.disconnect(true), Math.max(0, user.exp * 1000 - Date.now()));
    socket.on('disconnect', () => clearTimeout(timer));
    next();
  } catch (error) {
    next(new Error('unavailable'));
  }
});

io.on('connection', async (socket) => {
  // İstemci sayfayı yenilese bile yoldaki araçların rotalarını hemen geri çizdir
  try {
    const activeDeliveries = await prisma.delivery.findMany({ where: { status: 'Yolda' }, include: { vehicle: true } });
    activeDeliveries.forEach(delivery => {
      if (delivery.routeJson) {
        const coordinates = JSON.parse(delivery.routeJson);
        const routeLatLons = coordinates.map(c => [c[1], c[0]]);
        socket.emit('route_started', { vehicleId: delivery.vehicleId, route: routeLatLons, isFlight: delivery.isFlight, isDrone: delivery.vehicle.type === 'DRONE' });
      }
    });
  } catch(err) {
    console.error('Socket bağlantı hatası:', err.message);
  }

  socket.on('disconnect', () => {});
});

// AKTİF ARAÇ ROTALARI (Sayfa yenilendiğinde veya doğrudan harita açıldığında rotaların kaybolmasını önler)
app.get('/api/active-routes', async (req, res) => {
  try {
    const activeDeliveries = await prisma.delivery.findMany({ 
      where: { status: 'Yolda' },
      include: { vehicle: true, warehouse: true }
    });
    const routes = {};
    activeDeliveries.forEach(d => {
      if (d.routeJson) {
        try {
          const coordinates = JSON.parse(d.routeJson);
          // Çizim için en çok ~400 nokta yeter; hareket rotanın tamamıyla sunucuda hesaplanır
          const stride = Math.max(1, Math.ceil(coordinates.length / 400));
          const sampled = coordinates.filter((_, i) => i % stride === 0 || i === coordinates.length - 1);
          routes[d.vehicleId] = {
            positions: sampled.map(c => [c[1], c[0]]),
            isFlight: d.isFlight,
            isDrone: d.vehicle.type === 'DRONE'
          };
        } catch {
          // parse error
        }
      }
    });
    res.json(routes);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Sabit zamanlı karşılaştırma için sahte (dummy) bcrypt özeti ve IP bazlı giriş hız sınırlayıcı
const DUMMY_BCRYPT_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
const loginAttempts = new Map();

// 1. KULLANICI GİRİŞİ (Brute-Force ve Kullanıcı Enumerasyon Korumalı)
app.post('/api/login', async (req, res) => {
  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const attemptRecord = loginAttempts.get(clientIp) || { count: 0, resetAt: now + 15 * 60 * 1000 };

  if (now > attemptRecord.resetAt) {
    attemptRecord.count = 0;
    attemptRecord.resetAt = now + 15 * 60 * 1000;
  }

  if (attemptRecord.count >= 15) {
    return res.status(429).json({ error: "Çok fazla başarısız giriş denemesi. Lütfen daha sonra tekrar deneyin." });
  }

  const { username, password } = req.body;
  if (!username || typeof username !== 'string' || !password || typeof password !== 'string') {
    return res.status(400).json({ error: "Kullanıcı adı ve şifre zorunludur!" });
  }

  try {
    const user = await prisma.user.findUnique({ where: { username: username.trim() } });
    const targetHash = user ? user.password : DUMMY_BCRYPT_HASH;
    const validPassword = await bcrypt.compare(password, targetHash);

    if (!user || !validPassword) {
      attemptRecord.count += 1;
      loginAttempts.set(clientIp, attemptRecord);
      return res.status(401).json({ error: "Kullanıcı adı veya şifre hatalı!" });
    }

    loginAttempts.delete(clientIp);
    const token = jwt.sign(
      {
        id: user.id,
        username: user.username,
        role: user.role,
        warehouseId: user.warehouseId || null,
        vehicleId: user.vehicleId || null
      },
      SECRET_KEY,
      { expiresIn: '12h' }
    );
    res.json({
      token,
      role: user.role,
      username: user.username,
      warehouseId: user.warehouseId || null,
      vehicleId: user.vehicleId || null
    });
  } catch (error) {
    console.error("Login hatası:", error.message);
    return sendProblem(res, 500, "Giriş Hatası", "Giriş işlemi sırasında sunucu hatası oluştu.", req);
  }
});

// 2. DASHBOARD İSTATİSTİKLERİ (Gerçek Veritabanı Aggregate Sorguları & Gerçek Stok Hareketine Dayalı YZ Tahmini)
app.get('/api/dashboard-stats', async (req, res) => {
  try {
    const [warehouses, logs, vehicles, fuelAgg, salesAgg, movementByProd] = await Promise.all([
      prisma.warehouse.findMany({ include: { products: true } }),
      prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 15 }),
      prisma.vehicle.findMany(),
      prisma.delivery.aggregate({ _sum: { fuelCost: true } }),
      prisma.stockMovement.aggregate({ where: { type: 'SALE' }, _sum: { totalAmount: true } }),
      prisma.stockMovement.groupBy({
        by: ['productId'],
        where: { type: { in: ['SALE', 'OUT', 'TRANSFER_OUT'] } },
        _sum: { quantity: true }
      })
    ]);

    const totalFuelCost = Math.round(fuelAgg._sum.fuelCost || 0);
    const totalRevenue = Math.round(salesAgg._sum.totalAmount || 0);

    const demandHistoryMap = new Map();
    movementByProd.forEach(m => {
      demandHistoryMap.set(m.productId, m._sum.quantity || 0);
    });

    const activeVehicles = vehicles.filter(v => v.status === 'Transferde' || v.status === 'Yolda').length;
    const idleVehicles = vehicles.length - activeVehicles;
    const fleetStatus = [
      { name: 'Transferde', value: activeVehicles, fill: '#f97316' },
      { name: 'Müsait', value: idleVehicles, fill: '#10b981' }
    ].filter(status => status.value > 0);

    const chartData = warehouses.map(w => {
      const totalStock = w.products.reduce((acc, p) => acc + (p.quantity || 0), 0);
      return { 
        name: w.name.split(' ')[0], 
        fullName: w.name,
        toplamUrun: totalStock,
        MevcutStok: totalStock 
      };
    });

    // Yapay Zeka Tahmini - StockMovement geçmişindeki gerçek çıkış verisiyle sorgula
    const aiPredictions = [];
    const criticalCandidates = [];
    for (const w of warehouses) {
      for (const p of w.products) {
        if (p.quantity > 0 && p.quantity <= Math.max(p.minQuantity * 1.5, 2100)) {
          criticalCandidates.push({ w, p });
        }
      }
    }

    if (criticalCandidates.length > 0) {
      const batch = criticalCandidates.slice(0, 4);
      const currentMonth = new Date().getMonth() + 1;
      const seasonalFactor = (currentMonth >= 9 || currentMonth <= 2) ? 1.35 : 1.15;

      await Promise.allSettled(batch.map(async ({ w, p }) => {
        try {
          const recordedSales = demandHistoryMap.get(p.id) || Math.floor(p.minQuantity * 1.4);
          const aiRes = await fetch('http://localhost:8000/tahmin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              gecmis_ay_satis: Math.max(recordedSales, p.minQuantity),
              kampanya_var_mi: p.abcClass === 'A' ? 1 : 0, 
              mevsim_etkisi: seasonalFactor
            }),
            signal: AbortSignal.timeout(1500)
          });
          if (aiRes.ok) {
            const aiData = await aiRes.json();
            const recommendedStock = aiData.tahmin_edilen_ihtiyac;
            aiPredictions.push(`[Gerçek YZ Tahmini]: ${w.name.split(' ')[0]} deposundaki ${p.name} (Lot: ${p.lotNumber || 'STD'}) için geçmiş hareket (${recordedSales} adet) bazlı beklenen ihtiyaç: ${recommendedStock} Adet. (Mevcut: ${p.quantity})`);
          }
        } catch {
          // AI servisi yanıt vermezse dashboard'un geri kalanı etkilenmez
        }
      }));
    }

    res.json({ chartData, logs, fleetStatus, totalFuelCost, aiPredictions, totalRevenue });
  } catch (error) {
    return sendProblem(res, 500, "Dashboard İstatistik Hatası", error.message, req);
  }
});

// 3. DEPOLAR LİSTESİ
// Liste uçları yalnızca süren teslimatları rotasız döndürür: tüm geçmiş ve rota koordinatları yanıtı 14 MB'a çıkarıyordu.
// Rotalar /api/active-routes ve route_started olayıyla ayrıca gelir.
const ACTIVE_DELIVERY_SELECT = Object.fromEntries(Object.keys(Prisma.DeliveryScalarFieldEnum).filter(key => key !== 'routeJson').map(key => [key, true]));
const activeDeliveriesInclude = { where: { status: { in: ['Yolda', 'Sırada'] } }, select: ACTIVE_DELIVERY_SELECT, orderBy: { id: 'asc' } };
app.get('/api/warehouses', async (req, res) => {
  try {
    const warehouses = await prisma.warehouse.findMany({
      include: { products: true, deliveries: activeDeliveriesInclude }
    });
    res.json(warehouses);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 4. DEPO DETAYI
app.get('/api/warehouses/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const warehouse = await prisma.warehouse.findUnique({
      where: { id },
      include: { products: true, deliveries: { include: { vehicle: true } } }
    });
    if (!warehouse) return res.status(404).json({ error: "Depo bulunamadı" });
    res.json(warehouse);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 5. STOK UYARILARI
app.get('/api/alerts', async (req, res) => {
  try {
    const products = await prisma.product.findMany({
      where: { quantity: { lte: prisma.product.fields.minQuantity } },
      include: { warehouse: true }
    });
    res.json(products);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 6. ARAÇLAR LİSTESİ
app.get('/api/vehicles', async (req, res) => {
  try {
    const vehicles = await prisma.vehicle.findMany({
      include: { deliveries: activeDeliveriesInclude }
    });
    // Kamyonla müşteri dağıtımı duraklarına müşteri adını ekle (Delivery-Customer ilişkisi tanımlı değil)
    const customerIds = [...new Set(vehicles.flatMap(v => v.deliveries.map(d => d.customerId)).filter(Boolean))];
    const customers = customerIds.length ? await prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } }) : [];
    const customerName = new Map(customers.map(c => [c.id, c.name]));
    res.json(vehicles.map(v => ({ ...v, deliveries: v.deliveries.map(d => d.customerId ? { ...d, customerName: customerName.get(d.customerId) || null } : d) })));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/drivers/hours', async (req, res) => {
  try {
    const vehicles = await prisma.vehicle.findMany({ where: { type: 'TRUCK' }, include: { deliveries: { where: { status: { in: ['Yolda', 'Sırada'] } }, select: { status: true } } } });
    res.json(vehicles.map(driverHoursPayload));
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/drivers/:vehicleId/reset-hours', authenticateToken, authorizeAdmin, async (req, res) => {
  const vehicleId = Number.parseInt(req.params.vehicleId, 10);
  try {
    const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
    if (!vehicle || !isTruck(vehicle)) return sendProblem(res, 404, 'Kamyon bulunamadı', 'Yalnızca kamyon sürücülerinin süreleri sıfırlanabilir.', req);
    if (vehicle.restType === 'OLAY') return sendProblem(res, 409, 'Olay sürüyor', 'Olay sırasında sayaçlar sıfırlanamaz.', req);
    if (vehicle.status === 'Bakımda') return sendProblem(res, 400, 'Araç bakımda', 'Bakımda olan aracın sürücü süresi sıfırlanamaz.', req);
    const updated = await prisma.vehicle.update({ where: { id: vehicleId }, data: { drivingHours: 0, continuousHours: 0, restRemainingH: 0, restType: null, status: vehicle.status === 'Dinleniyor' ? 'Boşta' : vehicle.status } });
    driverRuntime.set(vehicleId, { idleH: 0 });
    await prisma.auditLog.create({ data: { action: 'SURUCU_DEVAM', details: `${updated.driverName || 'Sürücü'} (${updated.plate}) sürücü süreleri yeni gün için sıfırlandı.` } });
    await emitDriverHours();
    io.emit('data_changed');
    res.json(driverHoursPayload(updated));
  } catch (error) { return sendProblem(res, 500, 'Sürücü süresi sıfırlanamadı', error.message, req); }
});

app.get('/api/cold-chain', (req, res) => {
  res.json(coldChainPayload());
});

app.post('/api/vehicles/:id/cooling-fault', authenticateToken, authorizeAdmin, async (req, res) => {
  const vehicleId = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(vehicleId) || typeof req.body?.fault !== 'boolean') {
    return sendProblem(res, 400, 'Geçersiz soğutma arızası', 'Araç kimliği ve fault (true/false) zorunludur.', req);
  }
  try {
    const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
    if (!vehicle) return sendProblem(res, 404, 'Araç bulunamadı', 'Araç bulunamadı.', req);
    const state = coldChainState.get(vehicleId) || {
      plate: vehicle.plate, tempC: 4, setpointC: 4, minC: 2, maxC: 8, fault: false, alarm: false, history: []
    };
    state.fault = req.body.fault;
    coldChainState.set(vehicleId, state);
    emitColdChain(true);
    res.json({ vehicleId, fault: state.fault });
  } catch (error) {
    return sendProblem(res, 500, 'Soğutma arızası güncellenemedi', error.message, req);
  }
});

// DORSE YÜK PLANI: Aktif durakları 3D yükleme motoruna gönderir.
app.get('/api/vehicles/:id/load-plan', async (req, res) => {
  try {
    const vehicleId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(vehicleId)) return res.status(400).json({ error: 'Geçersiz araç kimliği.' });

    const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
    if (!vehicle) return res.status(404).json({ error: 'Araç bulunamadı.' });

    const allTripDeliveries = await prisma.delivery.findMany({
      where: { vehicleId, sourceId: { not: null }, status: { in: ['Yolda', 'Sırada', 'Tamamlandı'] } },
      include: { product: true, warehouse: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
    });
    const anchor = allTripDeliveries.find(d => d.status === 'Yolda' || d.status === 'Sırada') || allTripDeliveries[allTripDeliveries.length - 1];
    const trip = anchor ? allTripDeliveries.filter(d => Math.abs(new Date(d.createdAt).getTime() - new Date(anchor.createdAt).getTime()) <= 10000) : [];
    const deliveries = trip.filter(d => d.status === 'Yolda' || d.status === 'Sırada');
    const customerIds = [...new Set(trip.map(d => d.customerId).filter(Boolean))];
    const customers = customerIds.length ? await prisma.customer.findMany({ where: { id: { in: customerIds } } }) : [];
    const customerById = new Map(customers.map(customer => [customer.id, customer]));
    const orderIds = [...new Set(trip.map(d => d.orderId).filter(Boolean))];
    const orders = orderIds.length ? await prisma.customerOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, itemsJson: true } }) : [];
    const orderById = new Map(orders.map(order => [order.id, order]));
    // Koli başına birim sayısı tüm sefer için bir kez hesaplanır; böylece durak boşaltıldığında koli sayısı değişmez.
    const unitsPerBoxFor = (product) => {
      const unitWeight = Number(product.weight) > 0 ? Number(product.weight) : 2;
      const unitVolume = Number(product.volume) > 0 ? Number(product.volume) : 0.05;
      return Math.max(1, Math.min(Math.max(1, Math.floor(25 / unitWeight)), Math.max(1, Math.floor(0.12 / unitVolume))));
    };
    const tripWithProduct = trip.filter(d => d.product && d.quantity > 0);
    const tripBoxes = tripWithProduct.reduce((sum, d) => sum + Math.ceil(d.quantity / unitsPerBoxFor(d.product)), 0);
    const boxMultiplier = tripBoxes > 80 ? Math.ceil(tripBoxes / 80) : 1;
    const unitsPerBoxById = new Map(tripWithProduct.map(d => [d.id, unitsPerBoxFor(d.product) * boxMultiplier]));
    const completedStops = trip.filter(d => d.status === 'Tamamlandı').map((d, i) => ({
      stop: trip.findIndex(x => x.id === d.id) + 1, deliveryId: d.id, warehouseName: customerById.get(d.customerId)?.name || d.warehouse.name, customerName: customerById.get(d.customerId)?.name || null, productName: d.product?.name || 'Ürün',
      quantity: d.quantity || 0, boxCount: d.product ? Math.ceil((d.quantity || 0) / (unitsPerBoxById.get(d.id) || unitsPerBoxFor(d.product))) : 0, arrivedAt: d.arrivedAt
    }));
    const pickupDeliveries = deliveries.filter(d => d.returnRequestId);
    const activeDeliveries = deliveries.filter(d => !d.returnRequestId && (d.product || d.customerId) && d.quantity > 0);
    const initialBoxes = activeDeliveries.map(d => ({
      delivery: d,
      product: d.product,
      customer: customerById.get(d.customerId),
      order: orderById.get(d.orderId),
      unitWeight: Number(d.product?.weight) > 0 ? Number(d.product.weight) : Number(truckOrderItems(orderById.get(d.orderId) || {}).find(item => Number(item.weight) > 0)?.weight || 2),
      unitVolume: Number(d.product?.volume) > 0 ? Number(d.product.volume) : 0.05,
      unitsPerBox: d.product ? unitsPerBoxById.get(d.id) : 1
    }));
    const base = {
      vehicle: { id: vehicle.id, plate: vehicle.plate, type: vehicle.type, status: vehicle.status },
      trailer: { lengthCm: 1360, widthCm: 245, heightCm: 270 },
      stops: [], completedStops, coldChain: coldChainActiveVehicles.has(vehicleId) ? coldChainState.get(vehicleId) : null
    };
    if (activeDeliveries.length === 0) return res.json({ ...base, stops: pickupDeliveries.map(d => ({ stop: trip.findIndex(x => x.id === d.id) + 1, deliveryId: d.id, isPickup: true, customerName: customerById.get(d.customerId)?.name || null, boxCount: 0, quantity: d.quantity || 0 })), packing: null });


    const items = initialBoxes.map((x) => {
      const stopIndex = trip.findIndex(d => d.id === x.delivery.id);
      const boxCount = Math.ceil(x.delivery.quantity / x.unitsPerBox);
      const volumePerBox = Math.max(0.001, x.unitVolume * x.unitsPerBox);
      const edge = Math.cbrt(volumePerBox * 1000000);
      const lengthCm = Math.max(20, Math.round(edge * 1.25));
      const widthCm = Math.max(15, Math.round(edge));
      const heightCm = Math.max(15, Math.round(edge * 0.8));
      return {
        id: `delivery-${x.delivery.id}`,
        name: x.product?.name || `${x.customer?.name || 'Müşteri'} siparişi`,
        sku: x.product?.sku || `ORDER-${x.delivery.orderId}`,
        quantity: boxCount,
        lengthCm, widthCm, heightCm,
        weightKg: Math.max(0.1, x.unitWeight * x.unitsPerBox),
        requiresCold: Boolean(x.product?.requiresCold || truckOrderItems(x.order).some(item => item.requiresCold)),
        isFragile: false,
        destinationStop: stopIndex + 1
      };
    });

    const packingResponse = await fetch('http://localhost:8000/api/optimize/bin-packing-3d', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        truck: { lengthCm: 1360, widthCm: 245, heightCm: 270, maxWeightKg: vehicle.capacity || 5000 },
        items
      }),
      signal: AbortSignal.timeout(15000)
    });
    if (!packingResponse.ok) {
      let detail = 'Yükleme motoru plan oluşturamadı.';
      try { detail = (await packingResponse.json()).detail || detail; } catch {}
      return res.status(503).json({ error: `Yükleme motoruna ulaşılamadı: ${detail}` });
    }
    const packing = await packingResponse.json();
    // Yükleme motoru requiresCold alanını geri döndürmüyor; SKU üzerinden yeniden ekle.
    const coldSkus = new Set(initialBoxes.filter(x => x.product?.requiresCold).map(x => x.product.sku));
    for (const item of [...(packing.placedItems || []), ...(packing.unplacedItems || [])]) item.requiresCold = coldSkus.has(item.sku);
    res.json({
      ...base,
      completedStops,
      stops: initialBoxes.map((x) => ({
        stop: trip.findIndex(d => d.id === x.delivery.id) + 1,
        deliveryId: x.delivery.id,
        status: x.delivery.status,
        warehouseName: x.customer?.name || x.delivery.warehouse.name,
        productName: x.product?.name || truckOrderItems(x.order || {}).map(item => item.name).filter(Boolean).join(', ') || 'Sipariş',
        customerName: x.customer?.name || null,
        quantity: x.delivery.quantity,
        unitsPerBox: x.unitsPerBox,
        boxCount: Math.ceil(x.delivery.quantity / x.unitsPerBox),
        weightKg: Number((x.delivery.quantity * x.unitWeight).toFixed(1)),
        requiresCold: Boolean(x.product?.requiresCold)
      })),
      packing
    });
  } catch (error) {
    console.error('Dorse yük planı hatası:', error.message);
    if (error.name === 'TimeoutError' || error.code === 'ECONNREFUSED' || error.cause?.code === 'ECONNREFUSED') {
      return res.status(503).json({ error: 'Yükleme motoruna ulaşılamadı. Lütfen biraz sonra tekrar deneyin.' });
    }
    res.status(500).json({ error: 'Dorse yük planı oluşturulamadı.' });
  }
});

// DRONE OPERASYONU: filo, aktif görevler ve son teslimatlar (Drone operasyonu sayfası için)
app.get('/api/drones/overview', async (req, res) => {
  try {
    const drones = await prisma.vehicle.findMany({
      where: { type: 'DRONE' },
      include: { deliveries: { where: { status: { in: ['Yolda', 'Sırada'] } } } },
      orderBy: { plate: 'asc' }
    });
    const warehouses = await prisma.warehouse.findMany({ select: { id: true, name: true, latitude: true, longitude: true } });
    const droneWarehouseIds = new Set(drones.map(d => warehouses.map(w => ({ w, km: calculateHaversineDistance(d.latitude, d.longitude, w.latitude, w.longitude) })).sort((a, b) => a.km - b.km)[0]?.w.id).filter(Boolean));
    const weatherByWarehouse = new Map(await Promise.all([...droneWarehouseIds].map(async id => { const w = warehouses.find(x => x.id === id); return [id, await getDroneWeather(w.latitude, w.longitude, id)]; })));
    const history = await prisma.auditLog.findMany({
      where: { action: 'DRONE_TESLIMAT' },
      orderBy: { id: 'desc' },
      take: 20
    });
    const waitingOrders = await prisma.customerOrder.findMany({
      where: { status: 'DAGITIMDA', assignedVehicleId: null },
      include: { customer: true }, orderBy: { createdAt: 'asc' }
    });
    const queue = waitingOrders.filter(order => {
      let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {}
      const source = warehouses.find(w => w.id === Number(items[0]?.warehouseId));
      return source && !orderRequiresCold(order) && order.totalWeight <= DRONE_MAX_PAYLOAD_KG && calculateHaversineDistance(source.latitude, source.longitude, order.customer.latitude, order.customer.longitude) <= DRONE_MAX_RANGE_KM;
    }).map(order => {
      let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {}
      const source = warehouses.find(w => w.id === Number(items[0]?.warehouseId));
      const distanceKm = source ? calculateHaversineDistance(source.latitude, source.longitude, order.customer.latitude, order.customer.longitude) : 0;
      const required = droneMissionConsumption(distanceKm);
      const batteryReady = drones.some(d => d.status === 'Boşta' &&
        calculateHaversineDistance(d.latitude, d.longitude, source.latitude, source.longitude) <= DRONE_HOME_RADIUS_KM &&
        getDroneBattery(d.id).batteryPct - (droneBatteryReservations.get(d.id)?.requiredBattery || 0) >= required + DRONE_BATTERY_RESERVE_PCT);
      return { orderId: order.id, orderNumber: order.orderNumber, customerName: order.customer.name, totalWeight: order.totalWeight,
        waitingSince: order.createdAt, reason: !automationState.autoDispatch ? 'Otomatik dağıtım kapalı' : batteryReady ? 'Boş drone bekleniyor' : 'Batarya şarj oluyor' };
    });
    queue.forEach(item => {
      const order = waitingOrders.find(x => x.id === item.orderId);
      let items = []; try { items = JSON.parse(order?.itemsJson || '[]'); } catch {}
      const source = warehouses.find(w => w.id === Number(items[0]?.warehouseId));
      const weather = source ? weatherByWarehouse.get(source.id) : null;
      const route = source ? computeDroneRoute(source, order.customer) : null;
      item.reason = !automationState.autoDispatch ? 'Otomatik dağıtım kapalı' : weather && !weather.flyable ? `Hava uygun değil: ${weather.reason}` : route?.zone ? `Uçuşa yasak bölge: ${route.zone.name}` : item.reason;
    });
    res.json({
      limits: { maxPayloadKg: DRONE_MAX_PAYLOAD_KG, maxRangeKm: DRONE_MAX_RANGE_KM },
      drones: drones.map(d => {
        const mission = d.deliveries[0] || null;
        const home = warehouses
          .map(w => ({ w, km: calculateHaversineDistance(d.latitude, d.longitude, w.latitude, w.longitude) }))
          .sort((a, b) => a.km - b.km)[0];
        return {
          id: d.id, plate: d.plate, status: d.status, latitude: d.latitude, longitude: d.longitude,
          homeWarehouse: mission ? warehouses.find(w => w.id === mission.warehouseId) || null : home?.w || null,
          batteryPct: Math.round(getDroneBattery(d.id).batteryPct),
          charging: Boolean(simulationSpeed > 0 && d.status === 'Boşta' && getDroneBattery(d.id).batteryPct < 100),
          mission: mission ? {
            deliveryId: mission.id,
            progressPct: mission.totalSteps ? Math.min(100, Math.round((mission.currentStep / mission.totalSteps) * 100)) : 0,
            distanceKm: mission.distanceKm,
            phase: mission.currentStep < Math.floor(mission.totalSteps / 2) ? 'Müşteriye gidiyor' : 'Depoya dönüyor'
          } : null
        };
      }),
      warehouses: warehouses.map(w => ({ ...w, ...(droneWarehouseIds.has(w.id) ? { weather: { ...weatherByWarehouse.get(w.id), overridden: weatherOverrides.get(w.id) === 'storm' } } : {}) })),
      history: history.map(h => ({ id: h.id, details: h.details, createdAt: h.createdAt })),
      queue,
      automation: getAutomationState()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 8. YENİ ÜRÜN EKLEME (Yetkilendirilmiş, Depo Bazlı IDOR Korumalı & Stok Hareket Defterli)
app.post('/api/products', authenticateToken, async (req, res) => {
  const { warehouseId, name, sku, quantity, minQuantity, unitPrice, lotNumber, expiryDate, requiresCold, category } = req.body;
  try {
    const whId = toPositiveInt(warehouseId, 'depo kimliği (warehouseId)');
    const access = await checkWarehouseAccess(prisma, req.user, whId);
    if (!access.allowed) {
      return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
    }

    const qty = Number(quantity);
    const minQty = Number(minQuantity);

    if (!name || typeof name !== 'string' || !name.trim() || !sku || typeof sku !== 'string' || !sku.trim()) {
      return sendProblem(res, 400, 'Eksik Ürün Bilgisi', 'Ürün adı ve SKU kodu zorunludur!', req);
    }
    if (!Number.isInteger(qty) || qty < 0 || !Number.isInteger(minQty) || minQty < 0) {
      return sendProblem(res, 400, 'Geçersiz Stok Miktarı', 'Stok miktarı ve kritik sınır negatif olmayan tam sayı olmalıdır!', req);
    }

    const price = Number(unitPrice) > 0 ? Number(unitPrice) : 150.0;
    const lot = lotNumber && String(lotNumber).trim() ? String(lotNumber).trim() : `LOT-2026-${whId}-${Date.now().toString().slice(-4)}`;
    const expDate = expiryDate ? new Date(expiryDate) : new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);

    const newProduct = await prisma.product.create({
      data: {
        warehouseId: whId,
        name: name.trim(),
        sku: sku.trim(),
        quantity: qty,
        minQuantity: minQty,
        unitPrice: price,
        lotNumber: lot,
        expiryDate: expDate,
        requiresCold: Boolean(requiresCold),
        category: category && String(category).trim() ? String(category).trim() : 'Genel'
      }
    });

    if (qty > 0) {
      await prisma.stockMovement.create({
        data: {
          productId: newProduct.id,
          warehouseId: whId,
          type: 'IN',
          quantity: qty,
          unitPrice: price,
          totalAmount: qty * price,
          lotNumber: lot,
          expiryDate: expDate,
          reference: `YENI-URUN-${newProduct.id}`,
          notes: 'Yeni ürün kartı açılışı ve başlangıç stoğu',
          performedBy: req.user.username
        }
      });
    }

    await prisma.auditLog.create({
      data: {
        action: 'YENI_URUN',
        details: `${newProduct.name} (SKU: ${newProduct.sku}, Lot: ${lot}) ürünü ${qty} adet olarak depoya eklendi.`
      }
    });

    io.emit('data_changed');
    res.json(newProduct);
  } catch (error) {
    return sendProblem(res, 400, 'Ürün Eklenemedi', error.message, req);
  }
});

// 9. ÜRÜN SİLME (Yetkilendirilmiş)
app.delete('/api/products/:id', authenticateToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) return sendProblem(res, 404, 'Ürün Bulunamadı', 'Ürün bulunamadı!', req);

    const access = await checkWarehouseAccess(prisma, req.user, product.warehouseId);
    if (!access.allowed) {
      return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
    }

    await prisma.stockMovement.deleteMany({ where: { productId: id } });
    await prisma.purchaseOrder.deleteMany({ where: { productId: id } });
    await prisma.product.delete({ where: { id } });

    await prisma.auditLog.create({
      data: {
        action: 'URUN_SILINDI',
        details: `${product.name} (SKU: ${product.sku}) ürünü sistemden silindi.`
      }
    });

    io.emit('data_changed');
    res.json({ success: true, message: "Ürün başarıyla silindi." });
  } catch (error) {
    return sendProblem(res, 500, 'Ürün Silinemedi', error.message, req);
  }
});

// Girdi doğrulama yardımcısı: yalnızca pozitif tam sayıları kabul eder
function toPositiveInt(value, fieldName) {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`Geçersiz ${fieldName}: pozitif bir tam sayı olmalıdır.`);
  }
  return num;
}

// REUSABLE CORE TRANSFER İŞ MANTIĞI (Hem API Uç Noktası Hem Otonom YZ Tarafından Çağrılır)
async function executeTransfer({ fromWarehouseId, toWarehouseId, productId, quantity, vehicleId }) {
  const fromId = toPositiveInt(fromWarehouseId, 'kaynak depo');
  const toId = toPositiveInt(toWarehouseId, 'hedef depo');
  const prodId = toPositiveInt(productId, 'ürün');
  const vehId = toPositiveInt(vehicleId, 'araç');
  const qty = toPositiveInt(quantity, 'miktar');

  if (fromId === toId) {
    throw new Error('Kaynak ve hedef depo aynı olamaz.');
  }

  const [source, target, vehicle, productToTransfer] = await Promise.all([
    prisma.warehouse.findUnique({ where: { id: fromId } }),
    prisma.warehouse.findUnique({ where: { id: toId } }),
    prisma.vehicle.findUnique({ where: { id: vehId } }),
    prisma.product.findUnique({ where: { id: prodId } })
  ]);

  if (!source || !target || !vehicle || !productToTransfer) {
    throw new Error('Gerekli transfer kaydı bulunamadı.');
  }
  if (productToTransfer.warehouseId !== source.id) {
    throw new Error('Seçilen ürün kaynak depoya ait değil.');
  }
  if (vehicle.type === 'DRONE') {
    throw new Error('Drone\'lar depolar arası transferde kullanılamaz; yalnızca şehir içi müşteri teslimatı yapar.');
  }
  if (productToTransfer.requiresCold && !vehicle.refrigerated) throw coldProductError(productToTransfer.name);
  if (vehicle.status !== 'Boşta') {
    if (isTruck(vehicle) && vehicle.status === 'Dinleniyor') {
      throw Object.assign(new Error(`${vehicle.driverName || 'Sürücü'} günlük dinlenmede; kalan ${hoursText(vehicle.restRemainingH)} saat.`), { title: 'Sürücü dinlenmede' });
    }
    throw new Error(`${vehicle.plate} plakalı araç şu an müsait değil (Durum: ${vehicle.status}).`);
  }
  if (productToTransfer.quantity < qty) {
    throw new Error('Yetersiz stok!');
  }

  const totalWeight = (productToTransfer.weight || 2.0) * qty;
  if (totalWeight > (vehicle.capacity || 5000.0)) {
    throw new Error(`Kapasite Aşıldı! Araç kapasitesi: ${vehicle.capacity} kg, Toplam yük: ${totalWeight} kg.`);
  }

  // Rota hesabı ağ çağrısı içerdiği için transaction DIŞINDA yapılır (kilit süresini kısa tutmak için)
  let coordinates = [];
  let distanceKm = 0;
  let fuelLiters = 0;
  let fuelCost = 0;

  if (vehicle.type === 'PLANE') {
    distanceKm = calculateHaversineDistance(source.latitude, source.longitude, target.latitude, target.longitude).toFixed(2);
    fuelLiters = (distanceKm * 4.5).toFixed(2);
    fuelCost = Math.round(fuelLiters * 42.50).toLocaleString('tr-TR');
    coordinates = interpolateCoordinates(source, target, 150);
  } else {
    const roadRoute = await getRoadRouteAvoiding(source, target);
    coordinates = roadRoute.coordinates;
    distanceKm = roadRoute.distanceKm;

    const totalVehicleWeight = (vehicle.emptyWeight || 8000.0) + totalWeight;
    const baseFuelPerKm = 0.35;
    const extraWeightTons = Math.max(0, (totalVehicleWeight - 8000) / 1000);
    const finalFuelPerKm = baseFuelPerKm + (extraWeightTons * 0.02);
    fuelLiters = (distanceKm * finalFuelPerKm).toFixed(2);
    fuelCost = Math.round(fuelLiters * 42.50).toLocaleString('tr-TR');
  }

  const totalSteps = vehicle.type === 'PLANE' ? 90 : 300;
  const pointsPerStep = Math.max(1, Math.floor(coordinates.length / totalSteps));
  const numericFuelCost = Math.round(Number(fuelLiters) * 42.50);
  const numericDistanceKm = Number(distanceKm) || 0;
  const promisedAt = new Date(Date.now() + (vehicle.type === 'PLANE' ? 2 : 5) * 3600 * 1000);
  const tripHours = vehicle.type === 'TRUCK' ? numericDistanceKm / TRUCK_AVG_SPEED_KMH : 0;
  const remainingDaily = Math.max(0, DRIVER_MAX_DAILY_H - Number(vehicle.drivingHours || 0));
  const warning = vehicle.type === 'TRUCK' && tripHours > remainingDaily
    ? `Sefer yaklaşık ${hoursText(tripHours)} saat sürüş; sürücünün bugün ${hoursText(remainingDaily)} saati kaldı. Yolda günlük dinlenme verecek.`
    : undefined;

  // ATOMİK İŞLEM: Araç rezervasyonu + stok düşümü + stok hareket defteri + teslimat kaydı
  await prisma.$transaction(async (tx) => {
    const vehicleClaim = await tx.vehicle.updateMany({
      where: { id: vehicle.id, status: 'Boşta' },
      data: { latitude: source.latitude, longitude: source.longitude, status: 'Transferde' }
    });
    if (vehicleClaim.count === 0) {
      throw new Error(`${vehicle.plate} plakalı araç az önce başka bir transfere atandı.`);
    }

    const stockUpdate = await tx.product.updateMany({
      where: { id: productToTransfer.id, quantity: { gte: qty } },
      data: { quantity: { decrement: qty } }
    });
    if (stockUpdate.count === 0) {
      throw new Error('Yetersiz stok! (Stok, işlem sırasında başka bir hareketle azaldı.)');
    }

    await tx.stockMovement.create({
      data: {
        productId: productToTransfer.id,
        warehouseId: source.id,
        type: 'TRANSFER_OUT',
        quantity: qty,
        unitPrice: productToTransfer.unitPrice || 150,
        totalAmount: qty * (productToTransfer.unitPrice || 150),
        lotNumber: productToTransfer.lotNumber,
        expiryDate: productToTransfer.expiryDate,
        reference: `TRF-${source.id}-${target.id}-${Date.now().toString().slice(-4)}`,
        notes: `${source.name} -> ${target.name} transfer çıkışı (${vehicle.plate})`,
        performedBy: vehicle.driverName
      }
    });

    await tx.auditLog.create({
      data: {
        action: 'TRANSFER_BASLADI',
        details: `${qty} adet ürün ${source.name} deposundan ${target.name} deposuna yola çıktı. Şoför: ${vehicle.driverName} | Rota: ${distanceKm} km, Yakıt: ${fuelLiters} L, Tahmini Maliyet: ₺${fuelCost}`
      }
    });

    await tx.delivery.create({
      data: {
        vehicleId: vehicle.id,
        warehouseId: target.id,
        sourceId: source.id,
        productId: productToTransfer.id,
        quantity: qty,
        fuelCost: numericFuelCost,
        distanceKm: numericDistanceKm,
        promisedAt,
        promisedSimAt: new Date(simNow().getTime() + (vehicle.type === 'PLANE' ? 2 : 5) * 3600000),
        status: 'Yolda',
        routeJson: JSON.stringify(coordinates),
        currentStep: 0,
        totalSteps: coordinates.length - 1,
        pointsPerStep: pointsPerStep,
        isFlight: vehicle.type === 'PLANE'
      }
    });
  });

  // Yalnızca commit başarılı olduktan sonra istemcilere yayın yap
  const routeLatLons = coordinates.map(c => [c[1], c[0]]);
  io.emit('route_started', { vehicleId: vehicle.id, route: routeLatLons, isFlight: vehicle.type === 'PLANE' });
  io.emit('data_changed');

  return { message: 'Transfer başlatıldı, araç yola çıktı!', vehicleId: vehicle.id, distanceKm, fuelLiters, fuelCost, ...(warning ? { warning } : {}) };
}

// Bir etabın (iki nokta arası) rotasını ve yakıtını hesaplar. Yakıt, o etapta araçta kalan yüke göre hesaplanır.
async function computeLegRoute(vehicle, from, to, cargoWeight) {
  if (vehicle.type === 'PLANE') {
    const distanceKm = Number(calculateHaversineDistance(from.latitude, from.longitude, to.latitude, to.longitude).toFixed(2));
    const fuelLiters = Number((distanceKm * 4.5).toFixed(2));
    return { coordinates: interpolateCoordinates(from, to, 150), distanceKm, fuelLiters };
  }
  // Aynı müşteriye giden ardışık duraklar: yol servisi aynı nokta için anlamsız mesafe döndürebiliyor
  if (calculateHaversineDistance(from.latitude, from.longitude, to.latitude, to.longitude) < 0.05) {
    return { coordinates: [[from.longitude, from.latitude], [to.longitude, to.latitude]], distanceKm: 0, fuelLiters: 0 };
  }
  const roadRoute = await getRoadRouteAvoiding(from, to);
  const distanceKm = Number(roadRoute.distanceKm) || 0;
  const totalVehicleWeight = (vehicle.emptyWeight || 8000.0) + cargoWeight;
  const extraWeightTons = Math.max(0, (totalVehicleWeight - 8000) / 1000);
  const fuelLiters = Number((distanceKm * (0.35 + extraWeightTons * 0.02)).toFixed(2));
  return { coordinates: roadRoute.coordinates, distanceKm, fuelLiters };
}

function truckOrderItems(order) {
  try { return JSON.parse(order.itemsJson || '[]'); } catch { return []; }
}

function orderSourceId(order) {
  return Number(truckOrderItems(order)[0]?.warehouseId || 0);
}

function isDroneSuitableFrom(order, source) {
  return Boolean(source && !orderRequiresCold(order) && Number(order.totalWeight || 0) <= DRONE_MAX_PAYLOAD_KG &&
    calculateHaversineDistance(source.latitude, source.longitude, order.customer.latitude, order.customer.longitude) <= DRONE_MAX_RANGE_KM);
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

async function optimizeTruckStopOrder(source, orders, vehicle) {
  // Durak kimliği sipariş kimliğidir: aynı müşteriye birden çok sipariş gidebilir.
  const customers = orders.map(order => ({ id: order.id, name: order.customer.name, latitude: order.customer.latitude, longitude: order.customer.longitude, demand: Number(order.totalWeight || 0) || 1, order }));
  try {
    const response = await fetch('http://localhost:8000/api/optimize/vrp', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        depot: { id: source.id, name: source.name, latitude: source.latitude, longitude: source.longitude },
        vehicles: [{ id: vehicle.id, plate: vehicle.plate, capacity: vehicle.capacity || 5000 }],
        customers: customers.map(customer => ({ id: customer.id, name: customer.name, latitude: customer.latitude, longitude: customer.longitude, demand: customer.demand || 50, timeWindowStart: customer.order.customer.windowStart, timeWindowEnd: customer.order.customer.windowEnd, serviceTimeMinutes: 15 })),
        startMinute: simMinuteOfDay(simNow())
      })
    });
    if (response.ok) {
      const result = await response.json();
      const stops = result.routes?.find(route => !route.vehicle_id || route.vehicle_id === vehicle.id || route.vehicleId === vehicle.id)?.stops;
      if (Array.isArray(stops) && stops.length) {
        const byId = new Map(customers.map(customer => [customer.id, customer]));
        const ordered = stops.map(stop => byId.get(Number(stop.id || stop.customer_id))).filter(Boolean);
        if (ordered.length === customers.length && new Set(ordered).size === customers.length) return ordered.map(stop => stop.order);
      }
    }
  } catch {}
  // Yedek sıralama: önce pencere bitişi erken olan; aynı pencerede en yakın komşu (2-opt pencereyi bozacağı için uygulanmaz)
  const remaining = [...customers];
  const route = [];
  let current = source;
  while (remaining.length) {
    const earliestEnd = Math.min(...remaining.map(c => c.order.customer.windowEnd ?? 1440));
    const candidates = remaining.filter(c => (c.order.customer.windowEnd ?? 1440) === earliestEnd);
    const next = candidates.sort((a, b) => calculateHaversineDistance(current.latitude, current.longitude, a.latitude, a.longitude) - calculateHaversineDistance(current.latitude, current.longitude, b.latitude, b.longitude))[0];
    remaining.splice(remaining.indexOf(next), 1);
    route.push(next);
    current = next;
  }
  return route.map(stop => stop.order);
}

// Son müşteri durağından en yakın açık depoya boş dönüş etabı açar. Dönüş yakıta, mesafeye ve sürücü süresine sayılır.
async function startTruckReturn(vehicle, from) {
  try {
    const warehouses = await prisma.warehouse.findMany({ where: { isOpen: true } });
    const target = warehouses
      .map(w => ({ w, km: calculateHaversineDistance(from.latitude, from.longitude, w.latitude, w.longitude) }))
      .sort((a, b) => a.km - b.km)[0]?.w;
    if (!target) throw new Error('Açık depo yok.');
    const leg = await computeLegRoute(vehicle, from, target, 0);
    await prisma.delivery.create({ data: {
      vehicleId: vehicle.id, warehouseId: target.id, sourceId: null, productId: null, quantity: 0, isReturn: true,
      distanceKm: leg.distanceKm, fuelCost: Math.round(leg.fuelLiters * 42.50), routeJson: JSON.stringify(leg.coordinates),
      currentStep: 0, totalSteps: leg.coordinates.length - 1, pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 300)),
      status: 'Yolda', departedAt: new Date()
    } });
    await prisma.auditLog.create({ data: { action: 'KAMYON_DONUS', details: `${vehicle.plate} son teslimatı bitirdi; ${target.name} deposuna dönüyor (${leg.distanceKm.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km).` } });
    return { warehouse: target, coordinates: leg.coordinates };
  } catch (error) {
    console.error('Kamyon dönüş etabı açılamadı:', error.message);
    await prisma.vehicle.updateMany({ where: { id: vehicle.id, status: 'Transferde' }, data: { status: vehicle.maintenanceAfterTrip ? 'Bakımda' : 'Boşta', maintenanceAfterTrip: false } });
    return null;
  }
}

async function receiveVehicleReturns(vehicleId, warehouse) {
  const returns = await prisma.returnRequest.findMany({ where: { vehicleId, status: 'ARACTA' } });
  for (const request of returns) {
    let items = []; try { items = JSON.parse(request.itemsJson || '[]'); } catch {}
    await prisma.$transaction(async tx => {
      for (const item of items) {
        const qty = Number(item.quantity ?? item.qty ?? 0); if (!qty) continue;
        const source = item.productId ? await tx.product.findUnique({ where: { id: Number(item.productId) } }) : await tx.product.findFirst({ where: { sku: item.sku, warehouseId: request.warehouseId } });
        if (!source) continue;
        let target = await tx.product.findFirst({ where: { warehouseId: warehouse.id, sku: source.sku } });
        if (target) target = await tx.product.update({ where: { id: target.id }, data: { quantity: { increment: qty } } });
        else target = await tx.product.create({ data: { name: source.name, sku: source.sku, category: source.category, requiresCold: source.requiresCold, quantity: qty, minQuantity: source.minQuantity, unitPrice: source.unitPrice, lotNumber: source.lotNumber, expiryDate: source.expiryDate, weight: source.weight, volume: source.volume, warehouseId: warehouse.id } });
        await tx.stockMovement.create({ data: { productId: target.id, warehouseId: warehouse.id, type: 'IADE', quantity: qty, unitPrice: source.unitPrice || 0, totalAmount: qty * Number(source.unitPrice || 0), lotNumber: source.lotNumber, expiryDate: source.expiryDate, reference: request.returnNumber, notes: 'Müşteri iadesi depoya alındı.', performedBy: vehicleId.toString() } });
      }
      await tx.returnRequest.update({ where: { id: request.id }, data: { status: 'DEPODA', receivedWarehouseId: warehouse.id, receivedAt: simNow() } });
      await tx.auditLog.create({ data: { action: 'IADE_DEPODA', details: `${request.returnNumber} ${warehouse.name} deposuna alındı.` } });
    });
    const order = await prisma.customerOrder.findUnique({ where: { id: request.orderId }, include: { customer: true } });
    await customerNotification(order, 'IADE_ALINDI', `${request.returnNumber} iadeniz ${warehouse.name} deposuna alındı.`);
  }
}

// "3 sipariş ve 1 iade alımıyla" gibi sefer içeriği metni
function tripStopText(stops) {
  const pickups = stops.filter(stop => stop.isPickup).length;
  const drops = stops.length - pickups;
  const parts = [drops ? `${drops} sipariş` : null, pickups ? `${pickups} iade alımı` : null].filter(Boolean);
  return parts.join(' ve ') + (pickups ? 'yla' : 'le');
}

// Bekleyen müşteri seferi sayısı kadar kamyon dağıtıma ayrılır; transfer ve aktarma yalnızca fazlasını kullanır.
async function hasSpareTruck() {
  const [orders, warehouses, idle] = await Promise.all([
    prisma.customerOrder.findMany({ where: { status: 'BEKLIYOR' }, include: { customer: true } }),
    prisma.warehouse.findMany(),
    prisma.vehicle.count({ where: { type: 'TRUCK', status: 'Boşta', restType: null } })
  ]);
  const trips = warehouses.reduce((sum, source) => sum + clusterByRegion(
    orders.filter(order => orderSourceId(order) === source.id && !isDroneSuitableFrom(order, source)), source, calculateHaversineDistance).length, 0);
  return idle > trips;
}

async function dispatchTruckDeliveries() {
  if (!isDeliveryHour() || !automationState.autoTruckDispatch || simulationSpeed === 0 || dispatchTruckDeliveries.running) return;
  dispatchTruckDeliveries.running = true;
  try {
    const orders = await prisma.customerOrder.findMany({
      where: { OR: [
        { status: 'BEKLIYOR' },
        { status: 'DAGITIMDA', assignedVehicleId: null }
      ] }, include: { customer: true }, orderBy: { createdAt: 'asc' }
    });
    // İade alımları, siparişin çıkış deposundan çıkan seferlere alım durağı olarak eklenir
    const pendingReturns = await prisma.returnRequest.findMany({ where: { status: 'TALEP' }, orderBy: { createdAt: 'asc' } });
    const returnCustomers = pendingReturns.length ? await prisma.customer.findMany({ where: { id: { in: [...new Set(pendingReturns.map(r => r.customerId))] } } }) : [];
    const returnCustomerById = new Map(returnCustomers.map(c => [c.id, c]));
    const pickupStops = pendingReturns.filter(r => returnCustomerById.has(r.customerId)).map(r => ({
      id: 1000000 + r.id, isPickup: true, request: r, customer: returnCustomerById.get(r.customerId), customerId: r.customerId,
      totalWeight: r.totalWeight, simAt: r.simAt, createdAt: r.createdAt, itemsJson: null, orderNumber: r.returnNumber, promisedAt: null
    }));
    const sourceIds = [...new Set([...orders.map(orderSourceId), ...pendingReturns.map(r => r.warehouseId)].filter(Boolean))];
    const warehouses = await prisma.warehouse.findMany({ where: { id: { in: sourceIds } } });
    const warehouseById = new Map(warehouses.map(warehouse => [warehouse.id, warehouse]));
    const activeOrderIds = new Set((await prisma.delivery.findMany({ where: { orderId: { in: orders.map(order => order.id) }, status: { in: ['Yolda', 'Sırada'] } }, select: { orderId: true } })).map(delivery => delivery.orderId));
    const groups = new Map();
    // Optimizasyon, kayıt ve bildirimler aynı etkin saatleri kullanır.
    const addStop = (sourceId, order) => {
      const window = deliveryWindow(order.customer);
      if (!window) return;
      if (!groups.has(sourceId)) groups.set(sourceId, []);
      groups.get(sourceId).push({ ...order, customer: { ...order.customer, ...window } });
    };
    for (const order of orders) {
      const source = warehouseById.get(orderSourceId(order));
      if (!source || isDroneSuitableFrom(order, source)) continue;
      // Hafif siparişlerde önce alternatif depo ve aktarma denenir. Kamyon ancak BEKLIYOR'a düşünce alır.
      if (order.status === 'DAGITIMDA' && ((!orderRequiresCold(order) && order.totalWeight <= DRONE_MAX_PAYLOAD_KG) || order.assignedVehicleId || activeOrderIds.has(order.id))) continue;
      addStop(source.id, { ...order, promisedSimAt: order.simAt ? promiseFor(order, 'TRUCK', order.simAt) : order.promisedSimAt });
    }
    for (const stop of pickupStops) {
      if (!warehouseById.has(stop.request.warehouseId)) continue;
      addStop(stop.request.warehouseId, stop);
    }
    for (const group of groups.values()) group.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const trips = [...groups].flatMap(([sourceId, group]) =>
      clusterByRegion(group, warehouseById.get(sourceId), calculateHaversineDistance).map(cluster => [sourceId, cluster]));
    for (let [sourceId, group] of trips) {
      const oldestAge = simNow().getTime() - new Date(group[0].simAt || group[0].createdAt).getTime();
      if (group.length < 3 && oldestAge < TRUCK_GROUP_WAIT_SIM_H * 3600000) continue;
      const idle = await prisma.vehicle.findMany({ where: { type: 'TRUCK', status: 'Boşta', restType: null } });
      let vehicles = idle;
      if (group.some(orderRequiresCold)) {
        vehicles = idle.filter(vehicle => vehicle.refrigerated);
        // Boşta frigorifik kamyon yoksa soğuk ürünler bekler, diğerleri yola çıkar
        if (!vehicles.length) { vehicles = idle; group = group.filter(order => !orderRequiresCold(order)); }
      }
      const source = warehouseById.get(sourceId);
      const eligible = vehicles.filter(vehicle => group.some(order => Number(order.totalWeight || 0) <= Number(vehicle.capacity || 5000)));
      if (!eligible.length) continue;
      const vehicle = eligible.sort((a, b) => {
        const aRemaining = DRIVER_MAX_DAILY_H - Number(a.drivingHours || 0);
        const bRemaining = DRIVER_MAX_DAILY_H - Number(b.drivingHours || 0);
        const tripHours = group.reduce((sum, order) => sum + calculateHaversineDistance(source.latitude, source.longitude, order.customer.latitude, order.customer.longitude), 0) / TRUCK_AVG_SPEED_KMH;
        const aToSource = calculateHaversineDistance(a.latitude, a.longitude, source.latitude, source.longitude);
        const bToSource = calculateHaversineDistance(b.latitude, b.longitude, source.latitude, source.longitude);
        return (tripHours <= aRemaining ? 0 : 1) - (tripHours <= bRemaining ? 0 : 1) || aToSource - bToSource;
      })[0];
      const selected = selectTruckOrders(group, Number(vehicle.capacity || 5000));
      if (!selected.length) continue;
      const load = selected.reduce((sum, order) => sum + Number(order.totalWeight || 0), 0);
      const byCustomer = new Map(selected.map(order => [order.customerId, []]));
      for (const order of selected) byCustomer.get(order.customerId).push(order);
      const stops = [...byCustomer.values()].map(list => ({ ...list[0], totalWeight: list.reduce((sum, order) => sum + Number(order.totalWeight || 0), 0) }));
      const ordered = (await optimizeTruckStopOrder(source, stops, vehicle)).flatMap(stop => byCustomer.get(stop.customerId));
      const legs = [];
      let from = source;
      let remainingWeight = load;
      for (const order of ordered) {
        const leg = await computeLegRoute(vehicle, from, order.customer, remainingWeight);
        legs.push({ order, leg, from });
        remainingWeight -= Number(order.totalWeight || 0);
        from = order.customer;
      }
      const totalDistance = legs.reduce((sum, item) => sum + item.leg.distanceKm, 0);
      const tripCreatedAt = new Date();
      const departure = simNow();
      let plannedAt = departure;
      const tankL = Number(vehicle.tankCapacityL || 600);
      let fuelEstimate = tankL; // kamyon depodan dolu çıkar
      const plannedLegs = legs.map((item, index) => {
        fuelEstimate -= Number(item.leg.distanceKm || 0) * TRUCK_FUEL_L_PER_KM;
        if (fuelEstimate < tankL * TRUCK_REFUEL_THRESHOLD) { plannedAt = new Date(plannedAt.getTime() + TRUCK_REFUEL_H * 3600000); fuelEstimate = tankL; }
        const arrival = plannedWindowArrival(item.order.customer, item.leg.distanceKm, plannedAt);
        const sameStop = legs[index + 1]?.order.customerId === item.order.customerId;
        plannedAt = sameStop ? arrival : new Date(arrival.getTime() + 15 * 60000);
        return { ...item, plannedArrivalAt: arrival };
      });
      const started = await prisma.$transaction(async tx => {
        if (!isDeliveryHour()) return false;
        const claim = await tx.vehicle.updateMany({ where: { id: vehicle.id, status: 'Boşta', restType: null }, data: { status: 'Transferde', latitude: source.latitude, longitude: source.longitude } });
        if (!claim.count) throw new Error('Kamyon az önce başka bir göreve atandı.');
        for (let i = 0; i < plannedLegs.length; i++) {
          const { order, leg, plannedArrivalAt } = plannedLegs[i];
          const items = truckOrderItems(order.isPickup ? order.request : order);
          const quantity = items.reduce((sum, item) => sum + Number(item.quantity ?? item.qty ?? 0), 0); // eski siparişlerde alan adı qty
          if (order.isPickup) {
            await tx.delivery.create({ data: { vehicleId: vehicle.id, warehouseId: source.id, sourceId: source.id, orderId: null, customerId: order.customerId, returnRequestId: order.request.id, productId: null, quantity, distanceKm: leg.distanceKm, fuelCost: Number((leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)), createdAt: tripCreatedAt, ...(i === 0 ? { departedAt: tripCreatedAt } : {}), status: i === 0 ? 'Yolda' : 'Sırada', routeJson: JSON.stringify(leg.coordinates), currentStep: 0, totalSteps: Math.max(0, leg.coordinates.length - 1), pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 300)), isFlight: false, windowStart: order.customer.windowStart, windowEnd: order.customer.windowEnd, plannedArrivalAt, promisedAt: plannedArrivalAt } });
            await tx.returnRequest.update({ where: { id: order.request.id }, data: { status: 'PLANLANDI', vehicleId: vehicle.id } });
            continue;
          }
          await tx.delivery.create({ data: { vehicleId: vehicle.id, warehouseId: source.id, sourceId: source.id, orderId: order.id, customerId: order.customerId, productId: null, quantity, distanceKm: leg.distanceKm, fuelCost: Number((leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)), windowStart: order.customer.windowStart, windowEnd: order.customer.windowEnd, plannedArrivalAt, promisedAt: plannedArrivalAt, promisedSimAt: order.promisedSimAt, createdAt: tripCreatedAt, ...(i === 0 ? { departedAt: tripCreatedAt } : {}), status: i === 0 ? 'Yolda' : 'Sırada', routeJson: JSON.stringify(leg.coordinates), currentStep: 0, totalSteps: Math.max(0, leg.coordinates.length - 1), pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 300)), isFlight: false } });
          await tx.customerOrder.update({ where: { id: order.id }, data: { status: 'DAGITIMDA', workflowStage: 'VRP_DAGITIM', assignedVehicleId: vehicle.id, promisedSimAt: order.promisedSimAt } });
        }
        await tx.auditLog.create({ data: { action: 'KAMYON_DAGITIM', details: `${vehicle.plate}, ${source.name} deposundan ${tripStopText(selected)} müşteri dağıtımına çıktı (${totalDistance.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km).` } });
        return true;
      }, { maxWait: 10000, timeout: 20000 }); // bağlantı havuzu meşgulken 2 sn'de vazgeçip seferi kaçırmasın
      if (!started) return;
      io.emit('route_started', { vehicleId: vehicle.id, route: legs[0].leg.coordinates.map(c => [c[1], c[0]]), isFlight: false });
      io.emit('truck_dispatch', { plate: vehicle.plate, warehouseName: source.name, orderCount: selected.length, distanceKm: Number(totalDistance.toFixed(2)) });
      for (const item of plannedLegs) {
        if (item.order.isPickup) {
          await customerNotification({ id: item.order.request.orderId, orderNumber: item.order.request.returnNumber, customer: item.order.customer }, 'IADE_ALIM', `${item.order.request.returnNumber} iade alımınız yaklaşık ${simStampLabel(item.plannedArrivalAt)} için planlandı.`);
          io.emit('return_changed');
          continue;
        }
        const { windowStart, windowEnd } = item.order.customer;
        const eta = simStampLabel(item.plannedArrivalAt);
        await customerNotification(item.order, 'YOLA_CIKTI', `${item.order.orderNumber} siparişiniz yola çıktı. Tahmini teslim ${eta} (teslimat aralığınız ${windowText(windowStart, windowEnd)}).`);
        const todayEnd = Math.floor(departure.getTime() / 60000) + windowEnd - simMinuteOfDay(departure);
        if (item.plannedArrivalAt.getTime() >= todayEnd * 60000) await customerNotification(item.order, 'GECIKME', `${item.order.orderNumber} bugünkü teslimat aralığına yetişemiyor. Yeni tahmini teslim ${eta}.`);
      }
      io.emit('data_changed');
    }
  } catch (error) { console.error('Kamyon dağıtım hatası:', error.message); } finally { dispatchTruckDeliveries.running = false; }
}

// ŞEHİR İÇİ DRONE TESLİMATI: Sipariş drone sınırlarına uyuyorsa depodaki boşta bir drone'u
// depo → müşteri → depo görevine çıkarır. Uymuyorsa null döner (sipariş kamyona kalır).
async function tryLaunchDroneDelivery(order, warehouse, promisedSimAt = order.promisedSimAt) {
  if (!isDeliveryHour() || orderRequiresCold(order)) return null;
  const customer = order.customer;
  if (!warehouse || !customer) return null;
  if ((order.totalWeight || 0) > DRONE_MAX_PAYLOAD_KG) return null;
  const weather = await getDroneWeather(warehouse.latitude, warehouse.longitude, warehouse.id);
  if (!weather.flyable) {
    droneLaunchReasons.set(order.id || `demo-${warehouse.id}`, `Hava uygun değil: ${weather.reason}`);
    return null;
  }
  const route = computeDroneRoute(warehouse, customer);
  if (!route.coordinates) {
    droneLaunchReasons.set(order.id || `demo-${warehouse.id}`, `Uçuşa yasak bölge: ${route.zone.name}`);
    return null;
  }
  const distanceKm = route.distanceKm;
  if (distanceKm > DRONE_MAX_RANGE_KM) return null;

  const idleDrones = await prisma.vehicle.findMany({ where: { type: 'DRONE', status: 'Boşta' } });
  const drone = idleDrones.find(d =>
    calculateHaversineDistance(d.latitude, d.longitude, warehouse.latitude, warehouse.longitude) <= DRONE_HOME_RADIUS_KM &&
    getDroneBattery(d.id).batteryPct - (droneBatteryReservations.get(d.id)?.requiredBattery || 0) >= droneMissionConsumption(distanceKm) + DRONE_BATTERY_RESERVE_PCT
  );
  if (!drone) return null;
  const requiredBattery = droneMissionConsumption(distanceKm);

  const outbound = route.coordinates;
  const returnRoute = computeDroneRoute(customer, warehouse);
  if (!returnRoute.coordinates) {
    droneLaunchReasons.set(order.id || `demo-${warehouse.id}`, `Uçuşa yasak bölge: ${returnRoute.zone.name}`);
    return null;
  }
  const inbound = returnRoute.coordinates.slice(1);
  const coordinates = [...outbound, ...inbound];

  const claimed = await prisma.$transaction(async (tx) => {
    if (!isDeliveryHour()) return false;
    const claim = await tx.vehicle.updateMany({
      where: { id: drone.id, status: 'Boşta' },
      data: { status: 'Transferde' }
    });
    if (claim.count === 0) return false;
    if (order.id && +promisedSimAt !== +order.promisedSimAt) {
      await tx.customerOrder.update({ where: { id: order.id }, data: { promisedSimAt } });
    }
    const delivery = await tx.delivery.create({
      data: {
        vehicleId: drone.id,
        warehouseId: warehouse.id, // görev sonunda drone bu depoya döner
        sourceId: warehouse.id,
        orderId: order.id || null,
        distanceKm: Number((distanceKm * 2).toFixed(2)),
        fuelCost: 0,
        promisedAt: new Date(Date.now() + 3600 * 1000),
        promisedSimAt,
        status: 'Yolda',
        routeJson: JSON.stringify(coordinates),
        currentStep: 0,
        totalSteps: coordinates.length - 1,
        pointsPerStep: 1,
        isFlight: false
      }
    });
    return delivery.id;
  });
  if (!claimed) return null;
  const battery = getDroneBattery(drone.id);
  droneBatteryReservations.set(drone.id, { deliveryId: claimed, requiredBattery, startBattery: battery.batteryPct });
  battery.charging = false;
  await persistDroneBatteries([drone.id]);
  emitDroneBattery(true);

  io.emit('route_started', { vehicleId: drone.id, route: coordinates.map(c => [c[1], c[0]]), isFlight: false, isDrone: true });
  await customerNotification({ ...order, promisedSimAt }, 'YOLA_CIKTI', `${order.orderNumber} siparişiniz yola çıktı. Tahmini teslim ${formatSimTime(new Date(simNow().getTime() + (distanceKm / 70) * 3600000))}.`);
  return { drone, deliveryId: claimed, distanceKm: Number(distanceKm.toFixed(2)), requiredBattery };
}

// AKTARMA MERKEZİ: Hafif sipariş müşterinin şehrinden uzaktaki depodan çıkıyorsa, yük kamyon/uçakla
// müşteriye en yakın depoya (aktarma merkezi) taşınır; varışta drone'a aktarılır. Uygun değilse null döner.
async function tryLaunchHubDelivery(order, source) {
  if (!isDeliveryHour() || orderRequiresCold(order)) return null;
  const customer = order.customer;
  if (!source || !customer) return null;
  if ((order.totalWeight || 0) > DRONE_MAX_PAYLOAD_KG) return null;
  if (calculateHaversineDistance(source.latitude, source.longitude, customer.latitude, customer.longitude) <= DRONE_MAX_RANGE_KM) return null;

  const [warehouses, drones] = await Promise.all([
    prisma.warehouse.findMany({ where: { isOpen: true } }),
    prisma.vehicle.findMany({ where: { type: 'DRONE' } })
  ]);
  const hub = warehouses
    .filter(w => w.id !== source.id)
    .map(w => ({ w, km: calculateHaversineDistance(w.latitude, w.longitude, customer.latitude, customer.longitude) }))
    .filter(x => x.km <= DRONE_MAX_RANGE_KM)
    .filter(x => drones.some(d => calculateHaversineDistance(d.latitude, d.longitude, x.w.latitude, x.w.longitude) <= DRONE_HOME_RADIUS_KM))
    .sort((a, b) => a.km - b.km)[0]?.w;
  if (!hub) return null;

  const lineHaulKm = calculateHaversineDistance(source.latitude, source.longitude, hub.latitude, hub.longitude);
  const idle = await prisma.vehicle.findMany({ where: { status: 'Boşta', type: { not: 'DRONE' } }, orderBy: { id: 'asc' } });
  const plane = lineHaulKm > PLANE_MIN_DISTANCE_KM ? idle.find(v => v.type === 'PLANE') : null;
  const vehicle = plane || (await hasSpareTruck() ? idle.find(v => v.type !== 'PLANE') : null);
  if (!vehicle) return null;

  const leg = await computeLegRoute(vehicle, source, hub, order.totalWeight || 0);
  const isFlight = vehicle.type === 'PLANE';
  const claimed = await prisma.$transaction(async (tx) => {
    if (!isDeliveryHour()) return false;
    const claim = await tx.vehicle.updateMany({
      where: { id: vehicle.id, status: 'Boşta' },
      data: { latitude: source.latitude, longitude: source.longitude, status: 'Transferde' }
    });
    if (claim.count === 0) return false;
    await tx.delivery.create({
      data: {
        vehicleId: vehicle.id,
        warehouseId: hub.id,
        sourceId: source.id,
        orderId: order.id,
        fuelCost: Math.round(leg.fuelLiters * 42.50),
        distanceKm: leg.distanceKm,
        promisedAt: new Date(Date.now() + (isFlight ? 2 : 5) * 3600 * 1000),
        promisedSimAt: order.promisedSimAt,
        status: 'Yolda',
        routeJson: JSON.stringify(leg.coordinates),
        currentStep: 0,
        totalSteps: leg.coordinates.length - 1,
        pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / (isFlight ? 90 : 300))),
        isFlight
      }
    });
    return true;
  });
  if (!claimed) return null;

  io.emit('route_started', { vehicleId: vehicle.id, route: leg.coordinates.map(c => [c[1], c[0]]), isFlight });
  return { vehicle, hub, mode: isFlight ? 'uçak' : 'kamyon', distanceKm: leg.distanceKm };
}

// Aktarma merkezine ulaşmış ama henüz drone'a verilememiş siparişleri drone'a aktarır.
// Bu siparişler 'DAGITIMDA' durumunda ve araç ataması boş (null) bekler.
async function dispatchWaitingHubOrders() {
  if (!isDeliveryHour()) return;
  const waiting = await prisma.customerOrder.findMany({
    where: { status: 'DAGITIMDA', assignedVehicleId: null },
    include: { customer: true }
  });
  for (const order of waiting) {
    const arrival = await prisma.delivery.findFirst({
      where: { orderId: order.id, status: 'Tamamlandı', customerId: null, vehicle: { type: { not: 'DRONE' } } },
      include: { warehouse: true },
      orderBy: { id: 'desc' }
    });
    if (!arrival) continue;
    const mission = await tryLaunchDroneDelivery(order, arrival.warehouse);
    if (!mission) continue; // drone hâlâ meşgul, sonraki turda tekrar denenir
    await prisma.customerOrder.update({ where: { id: order.id }, data: { assignedVehicleId: mission.drone.id } });
    await prisma.auditLog.create({
      data: { action: 'AKTARMA_DRONE', details: `🔁 ${order.orderNumber || '#' + order.id} siparişi ${arrival.warehouse.name} aktarma merkezinde ${mission.drone.plate} drone'una aktarıldı (${mission.distanceKm} km).` }
    });
    io.emit('hub_handoff', { orderNumber: order.orderNumber, hubName: arrival.warehouse.name, dronePlate: mission.drone.plate });
    io.emit('data_changed');
  }
}

// DURAKLI TRANSFER: Araç kaynak depodan yüklenir, sırayla her durağa uğrayıp o durağın yükünü bırakır.
// Her durak ayrı bir Delivery (etap) kaydıdır: ilk etap 'Yolda', diğerleri 'Sırada' bekler.
async function executeMultiStopTransfer({ fromWarehouseId, vehicleId, stops }) {
  const fromId = toPositiveInt(fromWarehouseId, 'kaynak depo');
  const vehId = toPositiveInt(vehicleId, 'araç');
  if (!Array.isArray(stops) || stops.length === 0) {
    throw new Error('En az bir durak girilmelidir.');
  }
  if (stops.length > 10) {
    throw new Error('Bir seferde en fazla 10 durak olabilir.');
  }

  const parsedStops = stops.map((s, i) => ({
    warehouseId: toPositiveInt(s.warehouseId, `${i + 1}. durak deposu`),
    productId: toPositiveInt(s.productId, `${i + 1}. durak ürünü`),
    quantity: toPositiveInt(s.quantity, `${i + 1}. durak miktarı`)
  }));

  const [source, vehicle] = await Promise.all([
    prisma.warehouse.findUnique({ where: { id: fromId } }),
    prisma.vehicle.findUnique({ where: { id: vehId } })
  ]);
  if (!source || !vehicle) throw new Error('Kaynak depo veya araç bulunamadı.');
  if (vehicle.type === 'DRONE') {
    throw new Error('Drone\'lar depolar arası transferde kullanılamaz; yalnızca şehir içi müşteri teslimatı yapar.');
  }
  if (vehicle.status !== 'Boşta') {
    if (isTruck(vehicle) && vehicle.status === 'Dinleniyor') {
      throw Object.assign(new Error(`${vehicle.driverName || 'Sürücü'} günlük dinlenmede; kalan ${hoursText(vehicle.restRemainingH)} saat.`), { title: 'Sürücü dinlenmede' });
    }
    throw new Error(`${vehicle.plate} plakalı araç şu an müsait değil (Durum: ${vehicle.status}).`);
  }

  const targetIds = [...new Set(parsedStops.map(s => s.warehouseId))];
  const productIds = [...new Set(parsedStops.map(s => s.productId))];
  const [targets, products] = await Promise.all([
    prisma.warehouse.findMany({ where: { id: { in: targetIds } } }),
    prisma.product.findMany({ where: { id: { in: productIds } } })
  ]);
  const targetById = new Map(targets.map(w => [w.id, w]));
  const productById = new Map(products.map(p => [p.id, p]));

  // Doğrulama: durak sırası, ürün sahipliği, toplam stok ve araç kapasitesi
  const qtyByProduct = new Map();
  let prevId = fromId;
  parsedStops.forEach((s, i) => {
    const target = targetById.get(s.warehouseId);
    const product = productById.get(s.productId);
    if (!target) throw new Error(`${i + 1}. durağın deposu bulunamadı.`);
    if (!product) throw new Error(`${i + 1}. durağın ürünü bulunamadı.`);
    if (s.warehouseId === prevId) throw new Error(`${i + 1}. durak bir önceki noktayla aynı depo olamaz.`);
    if (product.warehouseId !== fromId) throw new Error(`${product.name} kaynak depoya ait değil.`);
    if (product.requiresCold && !vehicle.refrigerated) throw coldProductError(product.name);
    qtyByProduct.set(s.productId, (qtyByProduct.get(s.productId) || 0) + s.quantity);
    prevId = s.warehouseId;
  });
  for (const [pid, totalQty] of qtyByProduct) {
    const product = productById.get(pid);
    if (product.quantity < totalQty) {
      throw new Error(`Yetersiz stok: ${product.name} (stok ${product.quantity}, istenen ${totalQty}).`);
    }
  }
  const stopWeights = parsedStops.map(s => (productById.get(s.productId).weight || 2.0) * s.quantity);
  const totalWeight = stopWeights.reduce((a, b) => a + b, 0);
  if (totalWeight > (vehicle.capacity || 5000.0)) {
    throw new Error(`Kapasite Aşıldı! Araç kapasitesi: ${vehicle.capacity} kg, Toplam yük: ${totalWeight} kg.`);
  }

  // Etap rotaları ağ çağrısı içerdiği için transaction DIŞINDA hesaplanır
  const legs = [];
  let from = source;
  let remainingWeight = totalWeight;
  for (let i = 0; i < parsedStops.length; i++) {
    const target = targetById.get(parsedStops[i].warehouseId);
    const leg = await computeLegRoute(vehicle, from, target, remainingWeight);
    legs.push({ ...leg, stop: parsedStops[i], from, target });
    remainingWeight -= stopWeights[i];
    from = target;
  }

  const legHours = vehicle.type === 'PLANE' ? 2 : 5;
  const reference = `MTRF-${source.id}-${Date.now().toString().slice(-4)}`;
  const totalDistance = legs.reduce((a, l) => a + l.distanceKm, 0);
  const totalFuel = legs.reduce((a, l) => a + l.fuelLiters, 0);
  const totalSteps = vehicle.type === 'PLANE' ? 90 : 300;
  const tripHours = vehicle.type === 'TRUCK' ? totalDistance / TRUCK_AVG_SPEED_KMH : 0;
  const remainingDaily = Math.max(0, DRIVER_MAX_DAILY_H - Number(vehicle.drivingHours || 0));
  const warning = vehicle.type === 'TRUCK' && tripHours > remainingDaily
    ? `Sefer yaklaşık ${hoursText(tripHours)} saat sürüş; sürücünün bugün ${hoursText(remainingDaily)} saati kaldı. Yolda günlük dinlenme verecek.`
    : undefined;

  await prisma.$transaction(async (tx) => {
    const vehicleClaim = await tx.vehicle.updateMany({
      where: { id: vehicle.id, status: 'Boşta' },
      data: { latitude: source.latitude, longitude: source.longitude, status: 'Transferde' }
    });
    if (vehicleClaim.count === 0) {
      throw new Error(`${vehicle.plate} plakalı araç az önce başka bir transfere atandı.`);
    }

    for (const [pid, totalQty] of qtyByProduct) {
      const product = productById.get(pid);
      const stockUpdate = await tx.product.updateMany({
        where: { id: pid, quantity: { gte: totalQty } },
        data: { quantity: { decrement: totalQty } }
      });
      if (stockUpdate.count === 0) {
        throw new Error(`Yetersiz stok! (${product.name} stoğu işlem sırasında azaldı.)`);
      }
      await tx.stockMovement.create({
        data: {
          productId: pid,
          warehouseId: source.id,
          type: 'TRANSFER_OUT',
          quantity: totalQty,
          unitPrice: product.unitPrice || 150,
          totalAmount: totalQty * (product.unitPrice || 150),
          lotNumber: product.lotNumber,
          expiryDate: product.expiryDate,
          reference,
          notes: `${source.name} çıkışlı ${legs.length} duraklı transfer (${vehicle.plate})`,
          performedBy: vehicle.driverName
        }
      });
    }

    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      await tx.delivery.create({
        data: {
          vehicleId: vehicle.id,
          warehouseId: leg.target.id,
          sourceId: leg.from.id,
          productId: leg.stop.productId,
          quantity: leg.stop.quantity,
          fuelCost: Math.round(leg.fuelLiters * 42.50),
          distanceKm: leg.distanceKm,
          promisedAt: new Date(Date.now() + (i + 1) * legHours * 3600 * 1000),
          promisedSimAt: new Date(simNow().getTime() + (i + 1) * legHours * 3600000),
          status: i === 0 ? 'Yolda' : 'Sırada',
          routeJson: JSON.stringify(leg.coordinates),
          currentStep: 0,
          totalSteps: leg.coordinates.length - 1,
          pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / totalSteps)),
          isFlight: vehicle.type === 'PLANE'
        }
      });
    }

    await tx.auditLog.create({
      data: {
        action: 'TRANSFER_BASLADI',
        details: `${vehicle.plate} ${source.name} deposundan ${legs.length} duraklı sefere çıktı: ${legs.map(l => l.target.name).join(' → ')} | Rota: ${totalDistance.toFixed(2)} km, Yakıt: ${totalFuel.toFixed(2)} L`
      }
    });
  });

  const firstRoute = legs[0].coordinates.map(c => [c[1], c[0]]);
  io.emit('route_started', { vehicleId: vehicle.id, route: firstRoute, isFlight: vehicle.type === 'PLANE' });
  io.emit('data_changed');

  return {
    message: `${legs.length} duraklı transfer başlatıldı: ${legs.map(l => l.target.name).join(' → ')}`,
    vehicleId: vehicle.id,
    distanceKm: Number(totalDistance.toFixed(2)),
    fuelLiters: Number(totalFuel.toFixed(2)),
    stops: legs.map(l => ({ warehouse: l.target.name, distanceKm: l.distanceKm })),
    ...(warning ? { warning } : {})
  };
}

// 10. TRANSFER BAŞLATMA (Uç Nokta - Depo Bazlı IDOR Korumalı)
app.post('/api/transfer', authenticateToken, async (req, res) => {
  try {
    const access = await checkWarehouseAccess(prisma, req.user, req.body.fromWarehouseId);
    if (!access.allowed) {
      return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
    }
    const result = await executeTransfer(req.body);
    res.json(result);
  } catch (error) {
    return sendProblem(res, 400, error.title || 'Transfer Başlatılamadı', error.message, req);
  }
});

// 10b. DURAKLI TRANSFER BAŞLATMA
app.post('/api/transfer/multi-stop', authenticateToken, async (req, res) => {
  try {
    const access = await checkWarehouseAccess(prisma, req.user, req.body.fromWarehouseId);
    if (!access.allowed) {
      return sendProblem(res, 403, 'Depo Yetki Kısıtlaması', access.reason, req);
    }
    const result = await executeMultiStopTransfer(req.body);
    res.json(result);
  } catch (error) {
    return sendProblem(res, 400, error.title || 'Transfer Başlatılamadı', error.message, req);
  }
});

// ==========================================
// CANLI SİMÜLASYON KONTROLÜ (Hız + Demo Senaryosu)
// ==========================================
const ALLOWED_SIM_SPEEDS = [0, 1, 10, 60, 360, 1440];
let simulationSpeed = 1;

// SİMÜLASYON SAATİ: 1x gerçek zamandır; her tikte (1 sn) simulationSpeed sim saniyesi ilerler
// (60x: 1 saat = 1 dk, 1440x: 1 gün = 1 dk). Araç hareketi, sürücü süresi, bakım, şarj, satış sıklığı,
// teslimat saat aralığı ve bildirim saatleri bu saate göre işler.
const SIM_HOURS_PER_TICK = 1 / 3600;
// Araç ortalama hızları (km/s); rota adımları bu hızla ve simülasyon saatine göre ilerler
const VEHICLE_SPEED_KMH = { TRUCK: TRUCK_AVG_SPEED_KMH, DRONE: 60, PLANE: 750 };
const DRONE_FULL_CHARGE_H = 1; // drone bataryası boştan dolana 1 sim saati
const AUTO_SALE_EVERY_SIM_MIN = 15; // otomatik müşteri siparişi sıklığı
const TRUCK_GROUP_WAIT_SIM_H = 2; // 3'ten az siparişli grup en çok bu kadar bekler
const stepRemainder = new Map(); // teslimat id -> küsurat adım (1x'te bir tikte bir adımdan az yol alınır)
function simHoursPerTick() { return SIM_HOURS_PER_TICK * simulationSpeed; }
function simNow() { return new Date(simClockMs ?? Date.now()); }
// Türkiye saatine göre gün içi dakika (0-1439)
function simMinuteOfDay(date = simNow()) { const d = new Date(date.getTime() + 3 * 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes(); }
const DELIVERY_START_MIN = 540;
const DELIVERY_END_MIN = 1080;
function isDeliveryHour(date = simNow()) {
  const minute = simMinuteOfDay(date);
  return minute >= DELIVERY_START_MIN && minute < DELIVERY_END_MIN;
}

function deliveryWindow(customer) {
  const windowStart = Math.max(DELIVERY_START_MIN, customer?.windowStart ?? DELIVERY_START_MIN);
  const windowEnd = Math.min(DELIVERY_END_MIN, customer?.windowEnd ?? DELIVERY_END_MIN);
  return windowStart < windowEnd ? { windowStart, windowEnd } : null;
}

function nextWindowTime(at, window) {
  if (!window) return null;
  const minute = simMinuteOfDay(at);
  if (minute >= window.windowStart && minute < window.windowEnd) return at;
  const wait = window.windowStart - minute + (minute >= window.windowEnd ? 1440 : 0);
  return new Date(Math.floor(at.getTime() / 60000) * 60000 + wait * 60000);
}
function promiseFor(order, channel, at = simNow()) {
  const window = deliveryWindow(order.customer ?? order);
  if (!window) return null;
  const minute = simMinuteOfDay(at);
  const midnight = Math.floor(at.getTime() / 60000) * 60000 - minute * 60000;
  const drone = channel ? channel === 'DRONE' : isDroneSuitableFrom(order, order.source);
  let day = midnight;
  let target = DELIVERY_END_MIN * 60000;
  if (drone) {
    target = isDeliveryHour(at) ? at.getTime() - midnight + 7200000 : (DELIVERY_START_MIN + 120) * 60000;
    if (minute >= window.windowEnd || target > DELIVERY_END_MIN * 60000) {
      day += 86400000;
      target = (DELIVERY_START_MIN + 120) * 60000;
    }
  } else if (minute >= 720 || minute >= window.windowEnd) day += 86400000;
  return new Date(day + Math.max(window.windowStart * 60000, Math.min(window.windowEnd * 60000, target)));
}

function promiseLabel(date) {
  if (!date) return null;
  const day = value => Math.floor((value.getTime() + 10800000) / 86400000);
  const delta = day(date) - day(simNow());
  const label = delta === 0 ? 'bugün ' : delta === 1 ? 'yarın ' : '';
  const clock = formatSimTime(date);
  const [hours, minutes] = clock.split(':').map(Number);
  const value = minutes || hours;
  const suffix = ({ 2: 'ye', 6: 'ya', 7: 'ye', 9: 'a', 10: 'a', 20: 'ye', 30: 'a', 40: 'a', 50: 'ye' })[value % 10 || value] ?? 'e';
  return label + (label ? clock : simStampLabel(date)) + "'" + suffix + ' kadar';
}

function formatSimTime(date) { return new Date(date).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' }); }
// "14:03" (simülasyonun bugünü) ya da "20 Ara 14:03"
function simStampLabel(date) {
  const day = d => new Date(d).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short' });
  return day(date) === day(simNow()) ? formatSimTime(date) : `${day(date)} ${formatSimTime(date)}`;
}
function simClockPayload() { return { simTime: simNow().toISOString(), label: formatSimTime(simNow()), date: simNow().toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short' }), speed: simulationSpeed }; }
function windowText(start, end) { return `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}–${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`; }
async function customerNotification(order, type, message) {
  if (!order?.customer || !order?.id) return;
  if (order.promisedSimAt && ['SIPARIS_ALINDI', 'YOLA_CIKTI', 'GECIKME', 'SIRADAKI_DURAK'].includes(type)) {
    message += ` Söz verilen teslim: ${promiseLabel(order.promisedSimAt)}.`;
  }
  try {
    await prisma.notificationLog.create({ data: { channel: 'SMS', recipient: order.customer.name, subject: type, message, status: 'SIMULATED', orderId: order.id, simAt: simNow() } });
    io.emit('customer_notification', { orderNumber: order.orderNumber, customerName: order.customer.name, type, message });
  } catch (error) { console.warn('[SMS] Bildirim kaydedilemedi:', error.message); }
}
function plannedWindowArrival(customer, distanceKm, startAt) {
  const travelMs = Number(distanceKm || 0) / TRUCK_AVG_SPEED_KMH * 3600000;
  const at = new Date(startAt.getTime() + travelMs);
  return nextWindowTime(at, deliveryWindow(customer));
}
// Simülasyon saatini kalıcı tutar; yeniden başlatmada kaldığı yerden devam eder
let lastSimClockPersistAt = 0;
async function persistSimClock(force = false) {
  if (simClockMs == null || (!force && Date.now() - lastSimClockPersistAt < 10000)) return;
  lastSimClockPersistAt = Date.now();
  const value = String(Math.round(simClockMs));
  await prisma.appSetting.upsert({ where: { key: 'simClockMs' }, update: { value }, create: { key: 'simClockMs', value } }).catch(error => console.warn('Sim saati kaydedilemedi:', error.message));
}
// Tüm simülasyon zaman damgalarını kaydırır; saat geri/ileri alındığında kayıtlar arası süreler korunur
const SIM_TIME_COLUMNS = [
  ['CustomerOrder', 'promisedSimAt'], ['Delivery', 'promisedSimAt'], ['Incident', 'simAt'], ['Incident', 'resolvedSimAt'],
  ['CustomerOrder', 'simAt'], ['CustomerOrder', 'deliveredSimAt'],
  ['AuditLog', 'simAt'], ['PurchaseOrder', 'createdSimAt'], ['PurchaseOrder', 'receivedSimAt'],
  ['Delivery', 'plannedArrivalAt'], ['Delivery', 'arrivedSimAt'], ['Delivery', 'createdSimAt'], ['Delivery', 'departedSimAt'],
  ['NotificationLog', 'simAt'], ['PurchaseOrder', 'expectedSimAt'], ['ReturnRequest', 'simAt'], ['RefuelLog', 'simAt'], ['Vehicle', 'lastServiceAt']
];
async function shiftSimTimestamps(deltaMs) {
  const seconds = Math.round(deltaMs / 1000);
  if (!seconds) return;
  for (const [table, column] of SIM_TIME_COLUMNS) {
    await prisma.$executeRawUnsafe(`UPDATE [${table}] SET [${column}] = DATEADD(second, ${seconds}, [${column}]) WHERE [${column}] IS NOT NULL`);
  }
  const days = Math.round(deltaMs / 86400000);
  if (days) {
    await prisma.$executeRaw`UPDATE [DemandDaily] SET [day] = CONVERT(char(10), DATEADD(day, ${days}, CONVERT(date, [day], 23)), 23)`;
  }
}
async function syncSimClockToReal() {
  const delta = Date.now() - simClockMs;
  await shiftSimTimestamps(delta);
  simClockMs = Date.now();
  await persistSimClock(true);
  io.emit('sim_clock', { ...simClockPayload(), shifted: true });
  return delta;
}
async function initSimClock() {
  const stored = await prisma.appSetting.findUnique({ where: { key: 'simClockMs' } }).catch(() => null);
  if (stored && Number.isFinite(Number(stored.value))) { simClockMs = Number(stored.value); return; }
  // İlk açılış: eski (hızlandırılmış) saatin bıraktığı yerden gerçek saate geçilir, kayıtlar birlikte kaydırılır
  const [order, delivery] = await Promise.all([
    prisma.customerOrder.findFirst({ where: { simAt: { not: null } }, orderBy: { simAt: 'desc' }, select: { simAt: true } }),
    prisma.delivery.findFirst({ where: { arrivedSimAt: { not: null } }, orderBy: { arrivedSimAt: 'desc' }, select: { arrivedSimAt: true } })
  ]);
  const last = Math.max(order?.simAt?.getTime() || 0, delivery?.arrivedSimAt?.getTime() || 0);
  simClockMs = last || Date.now();
  await syncSimClockToReal();
}

app.get('/api/simulation', (req, res) => {
  res.json({ speed: simulationSpeed, clock: simClockPayload() });
});

app.post('/api/simulation/speed', authenticateToken, authorizeAdmin, (req, res) => {
  const speed = Number(req.body.speed);
  if (!ALLOWED_SIM_SPEEDS.includes(speed)) {
    return sendProblem(res, 400, 'Geçersiz Hız', `Hız şunlardan biri olmalı: ${ALLOWED_SIM_SPEEDS.join(', ')}`, req);
  }
  simulationSpeed = speed;
  io.emit('simulation_speed', { speed });
  io.emit('sim_clock', simClockPayload());
  persistSimClock(true);
  res.json({ speed });
});

app.post('/api/simulation/sync-real', authenticateToken, authorizeAdmin, async (req, res) => {
  try {
    const delta = await syncSimClockToReal();
    await prisma.auditLog.create({ data: { action: 'SIM_SAATI_ESITLENDI', details: `Simülasyon saati gerçek saate eşitlendi (${Math.round(Math.abs(delta) / 3600000)} saat ${delta >= 0 ? 'ileri' : 'geri'}).` } });
    io.emit('data_changed');
    res.json({ clock: simClockPayload(), shiftedHours: Math.round(delta / 360000) / 10 });
  } catch (error) { return sendProblem(res, 500, 'Saat eşitlenemedi', error.message, req); }
});

app.get('/api/automation', (req, res) => res.json(getAutomationState()));
app.post('/api/automation', authenticateToken, authorizeAdmin, (req, res) => {
  if (typeof req.body.autoSales === 'boolean') automationState.autoSales = req.body.autoSales;
  if (typeof req.body.autoDispatch === 'boolean') automationState.autoDispatch = req.body.autoDispatch;
  if (typeof req.body.autoIncidents === 'boolean') automationState.autoIncidents = req.body.autoIncidents;
  if (typeof req.body.autoTruckDispatch === 'boolean') automationState.autoTruckDispatch = req.body.autoTruckDispatch;
  if (typeof req.body.autoProcurement === 'boolean') automationState.autoProcurement = req.body.autoProcurement;
  const state = getAutomationState();
  io.emit('automation', state);
  res.json(state);
});

// Demo senaryosu: boştaki kamyonları şehirler arası seferlere (biri duraklı) çıkarır,
// drone'ları da kendi depolarına yakın müşterilere gösterim uçuşuna gönderir (sipariş oluşturmaz).
const DEMO_TRUCK_PLAN = [
  { from: 'İstanbul', stops: ['Kocaeli', 'Bursa'] }, // duraklı sefer
  { from: 'İzmir', stops: ['Antalya'] },
  { from: 'Ankara', stops: ['Eskişehir'] },
  { from: 'Bursa', stops: ['İstanbul'] }
];
const DEMO_QTY = 120;

app.post('/api/simulation/demo', authenticateToken, authorizeAdmin, async (req, res) => {
  try {
    const warehouses = await prisma.warehouse.findMany({ include: { products: true } });
    const byCity = (city) => warehouses.find(w => w.name.startsWith(city));
    const idleTrucks = await prisma.vehicle.findMany({ where: { status: 'Boşta', type: 'TRUCK' }, orderBy: { id: 'asc' } });
    const results = [];

    for (const plan of DEMO_TRUCK_PLAN) {
      if (idleTrucks.length === 0) break;
      const source = byCity(plan.from);
      const stopWarehouses = plan.stops.map(byCity);
      if (!source || stopWarehouses.some(w => !w)) continue;
      const product = source.products.find(p => p.quantity >= DEMO_QTY * plan.stops.length && (p.weight || 2) * DEMO_QTY * plan.stops.length <= 4000);
      if (!product) continue;
      const estimatedTripHours = stopWarehouses.reduce((hours, warehouse, index) => {
        const from = index === 0 ? source : stopWarehouses[index - 1];
        return hours + calculateHaversineDistance(from.latitude, from.longitude, warehouse.latitude, warehouse.longitude) / TRUCK_AVG_SPEED_KMH;
      }, 0);
      idleTrucks.sort((a, b) => Number((DRIVER_MAX_DAILY_H - Number(b.drivingHours || 0)) >= estimatedTripHours) - Number((DRIVER_MAX_DAILY_H - Number(a.drivingHours || 0)) >= estimatedTripHours) || Number(b.drivingHours || 0) - Number(a.drivingHours || 0));
      const vehicle = idleTrucks.shift();
      try {
        await executeMultiStopTransfer({
          fromWarehouseId: source.id,
          vehicleId: vehicle.id,
          stops: stopWarehouses.map(w => ({ warehouseId: w.id, productId: product.id, quantity: DEMO_QTY }))
        });
        results.push(`🚚 ${vehicle.plate}: ${source.name} → ${stopWarehouses.map(w => w.name).join(' → ')}`);
      } catch (err) {
        idleTrucks.unshift(vehicle); // bu araç kullanılamadı, sıradaki plana kalsın
        console.warn('[DEMO] Sefer başlatılamadı:', err.message);
      }
    }

    const customers = await prisma.customer.findMany();
    for (const w of warehouses) {
      const customer = customers
        .map(c => ({ c, km: calculateHaversineDistance(w.latitude, w.longitude, c.latitude, c.longitude) }))
        .filter(x => x.km <= DRONE_MAX_RANGE_KM && x.km > 0.2)
        .sort((a, b) => b.km - a.km)[0]?.c;
      if (!customer) continue;
      const mission = await tryLaunchDroneDelivery({ customer, totalWeight: 0 }, w);
      if (mission) results.push(`🚁 ${mission.drone.plate}: ${w.name} → ${customer.name} (${mission.distanceKm} km)`);
    }

    if (results.length === 0) {
      return sendProblem(res, 409, 'Demo Başlatılamadı', 'Boşta kamyon veya drone yok; önce mevcut seferlerin bitmesini bekleyin.', req);
    }
    await prisma.auditLog.create({ data: { action: 'DEMO_SENARYOSU', details: `🎬 Demo senaryosu başlatıldı: ${results.length} araç yola çıktı.` } });
    io.emit('data_changed');
    res.json({ message: `Demo senaryosu başladı: ${results.length} araç yola çıktı.`, launched: results });
  } catch (error) {
    return sendProblem(res, 500, 'Demo Başlatılamadı', error.message, req);
  }
});

// ==========================================
// DİNAMİK YENİDEN ROTALAMA UÇ NOKTALARI (Yol Kapanması + Araç Arızası)
// ==========================================

// Hareket worker'ı aynı teslimatın currentStep alanını yazdığı için rota değişiklikleri worker dururken uygulanır
async function withWorkerPaused(fn) {
  while (isWorkerRunning) await new Promise(r => setTimeout(r, 50));
  isWorkerRunning = true;
  try {
    return await fn();
  } finally {
    isWorkerRunning = false;
  }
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
  await withWorkerPaused(async () => {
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

app.post('/api/weather/override', authenticateToken, authorizeAdmin, async (req, res) => {
  const warehouseId = Number(req.body.warehouseId);
  const condition = req.body.condition;
  if (!Number.isInteger(warehouseId) || ![null, 'storm'].includes(condition)) return sendProblem(res, 400, 'Geçersiz hava durumu', 'warehouseId ve condition geçerli olmalıdır.', req);
  const warehouse = await prisma.warehouse.findUnique({ where: { id: warehouseId }, select: { id: true, name: true, latitude: true, longitude: true } });
  if (!warehouse) return sendProblem(res, 404, 'Depo bulunamadı', 'Depo bulunamadı.', req);
  if (condition === null) weatherOverrides.delete(warehouseId); else weatherOverrides.set(warehouseId, condition);
  const weather = await getDroneWeather(warehouse.latitude, warehouse.longitude, warehouseId);
  io.emit('drone_weather', { warehouseId, weather });
  io.emit('data_changed');
  res.json({ warehouseId, condition, weather });
});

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

// Araç arızası: en yakın boştaki kamyon arıza noktasına gider, yükü ve sıradaki etapları devralıp hedefe devam eder
// Yoldaki kamyonu arızalı işaretler; en yakın boştaki kamyon yükü ve sıradaki etapları devralır.
// Hata durumunda { status, title } alanlı Error fırlatır. Simülasyon worker'ı içinden çağrılmamalı (withWorkerPaused bekler).
async function triggerBreakdown(vehicleId, reason = 'yolda arızalandı') {
  return withWorkerPaused(() => transferBreakdown(vehicleId, reason));
}

async function transferBreakdown(vehicleId, reason, recordIncident) {
  const fail = (status, title, detail) => Object.assign(new Error(detail), { status, title });
  {
    const delivery = await prisma.delivery.findFirst({
      where: { vehicleId, status: 'Yolda' },
      include: { vehicle: true, warehouse: true }
    });
    if (!delivery || !delivery.routeJson) {
      throw fail(400, 'Araç Yolda Değil', 'Arıza devri yalnızca yolda olan bir sefer için yapılabilir.');
    }
    if (delivery.vehicle.type === 'DRONE' || delivery.vehicle.type === 'PLANE') {
      throw fail(400, 'Desteklenmeyen Araç', 'Arıza devri yalnızca karayolu araçları için yapılabilir.');
    }

    if (delivery.vehicle.restType === 'OLAY') throw fail(409, 'Araç bekliyor', 'Duran kamyonun yükü devredilemez.');
    const coords = JSON.parse(delivery.routeJson);
    const step = Math.min(delivery.currentStep, coords.length - 1);
    const point = { latitude: coords[step][1], longitude: coords[step][0] };
    const idle = await prisma.vehicle.findMany({ where: { status: 'Boşta', restType: null, type: 'TRUCK', id: { not: vehicleId } } });
    if (idle.length === 0) {
      throw fail(409, 'Kurtarma Aracı Yok', 'Yükü devralacak boşta bir kamyon bulunamadı.');
    }
    const rescue = idle
      .map(v => ({ v, km: calculateHaversineDistance(v.latitude, v.longitude, point.latitude, point.longitude) }))
      .sort((a, b) => a.km - b.km)[0].v;

    const approach = await getRoadRouteAvoiding({ latitude: rescue.latitude, longitude: rescue.longitude }, point);
    const newCoords = [...approach.coordinates.slice(0, -1), ...coords.slice(step)];
    const approachKm = routeLengthKm(newCoords.slice(0, approach.coordinates.length));

    const ok = await prisma.$transaction(async (tx) => {
      const claim = await tx.vehicle.updateMany({ where: { id: rescue.id, status: 'Boşta', restType: null }, data: { status: 'Transferde' } });
      if (claim.count === 0) return false;
      await tx.vehicle.update({ where: { id: vehicleId }, data: { status: 'Bakımda', maintenanceAfterTrip: false, latitude: point.latitude, longitude: point.longitude } });
      await tx.delivery.update({
        where: { id: delivery.id },
        data: {
          vehicleId: rescue.id,
          routeJson: JSON.stringify(newCoords),
          currentStep: 0,
          totalSteps: newCoords.length - 1,
          distanceKm: Number((routeLengthKm(coords.slice(step)) + approachKm).toFixed(2))
        }
      });
      await tx.delivery.updateMany({ where: { vehicleId, status: 'Sırada' }, data: { vehicleId: rescue.id } });
      await tx.customerOrder.updateMany({ where: { assignedVehicleId: vehicleId, status: 'DAGITIMDA' }, data: { assignedVehicleId: rescue.id } });
      await tx.auditLog.create({
        data: { action: 'ARAC_ARIZASI', details: `⚠️ ${delivery.vehicle.plate} ${reason}. ${rescue.plate} ${approachKm.toFixed(1)} km uzaktan gelip yükü devralacak ve ${delivery.warehouse.name} hedefine devam edecek.` }
      });
      await tx.returnRequest.updateMany({ where: { vehicleId, status: { in: ['PLANLANDI', 'ARACTA'] } }, data: { vehicleId: rescue.id } });
      if (recordIncident) await recordIncident(tx, rescue, approachKm / TRUCK_AVG_SPEED_KMH, point);
      return true;
    });
    if (!ok) {
      throw fail(409, 'Kurtarma Aracı Meşgul', 'Seçilen kurtarma aracı az önce başka bir göreve atandı, tekrar deneyin.');
    }

    stepRemainder.delete(delivery.id);
    io.emit('vehicle_breakdown', { vehicleId, plate: delivery.vehicle.plate, rescueVehicleId: rescue.id, rescuePlate: rescue.plate });
    io.emit('location_updated', { id: vehicleId, latitude: point.latitude, longitude: point.longitude, status: 'Bakımda' });
    io.emit('route_started', { vehicleId: rescue.id, route: newCoords.map(c => [c[1], c[0]]), isFlight: false });
    io.emit('data_changed');
    return { message: `${delivery.vehicle.plate} arızalı olarak işaretlendi. ${rescue.plate} yükü devralmak için yola çıktı (${approachKm.toFixed(1)} km).`, rescuePlate: rescue.plate };
  }
}

app.post('/api/vehicles/:id/breakdown', authenticateToken, authorizeAdmin, async (req, res) => {
  try {
    res.json(await triggerBreakdown(toPositiveInt(req.params.id, 'araç')));
  } catch (error) {
    return sendProblem(res, error.status || 500, error.title || 'Arıza Devri Yapılamadı', error.message, req);
  }
});

app.post('/api/vehicles/:id/repair', authenticateToken, authorizeAdmin, async (req, res) => {
  try {
    const vehicleId = toPositiveInt(req.params.id, 'araç');
    const updated = await prisma.vehicle.updateMany({ where: { id: vehicleId, status: 'Bakımda' }, data: { status: 'Boşta', maintenanceRemainingH: 0, kmSinceService: 0, lastServiceAt: simNow() } });
    if (updated.count === 0) {
      return sendProblem(res, 400, 'Araç Bakımda Değil', 'Yalnızca bakımdaki araçlar servise alınabilir.', req);
    }
    const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
    await prisma.auditLog.create({ data: { action: 'ARAC_ONARILDI', details: `🔧 ${vehicle.plate} onarıldı ve yeniden servise alındı.` } });
    io.emit('location_updated', { id: vehicleId, latitude: vehicle.latitude, longitude: vehicle.longitude, status: 'Boşta' });
    io.emit('data_changed');
    res.json({ message: `${vehicle.plate} onarıldı ve boşta.` });
  } catch (error) {
    return sendProblem(res, 500, 'Onarım Kaydedilemedi', error.message, req);
  }
});

// ==========================================
// OPTİMİZASYON VE DİJİTAL İKİZ ROUTE'LARI
// ==========================================

// FAZ 2: WLP (Warehouse Location Problem)
app.get('/api/optimization/wlp', async (req, res) => {
  try {
    const { onlyActive } = req.query;
    // Varsayılan olarak sadece açık/faal depoları kullanır (böylece olmayan/kapalı depolardan aktarma yapılamaz)
    const whereClause = onlyActive === 'false' ? {} : { isOpen: true };
    const warehouses = await prisma.warehouse.findMany({ where: whereClause });
    const customers = await prisma.customer.findMany();

    if (warehouses.length === 0 || customers.length === 0) {
      return res.status(400).json({ error: 'Veritabanında yeterli aktif depo veya müşteri kaydı yok.' });
    }

    const payload = {
      warehouses: warehouses.map(w => ({
        id: w.id,
        name: w.name,
        latitude: w.latitude,
        longitude: w.longitude,
        // Günlük lojistik bazında sabit işletme maliyeti (denklemin tek bir uzak depoya kilitlenmemesi için)
        fixedCost: Math.round((w.fixedCost || 24000.0) / 30),
        capacity: w.capacity || 15000.0
      })),
      customers: customers.map(c => ({
        id: c.id,
        name: c.name,
        latitude: c.latitude,
        longitude: c.longitude,
        demand: c.demand || 100.0
      })),
      costPerKmPerKg: 0.012
    };

    const aiRes = await fetch('http://localhost:8000/api/optimize/wlp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000)
    });

    if (!aiRes.ok) {
      const err = await aiRes.json();
      return res.status(500).json({ error: err.detail || 'WLP optimizasyonu çözülemedi.' });
    }

    const result = await aiRes.json();
    res.json(result);
  } catch (error) {
    console.error('WLP Route Hatası:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// FAZ 3: Depo İçi Sipariş Toplama (2-Opt TSP)
app.get('/api/optimization/picking-tsp/:orderId', async (req, res) => {
  try {
    const orderId = parseInt(req.params.orderId);
    const order = await prisma.customerOrder.findUnique({
      where: { id: orderId },
      include: { customer: true }
    });

    if (!order) return res.status(404).json({ error: 'Sipariş bulunamadı.' });

    let items = [];
    if (order.itemsJson) {
      items = JSON.parse(order.itemsJson);
    } else {
      const productsWithRack = await prisma.product.findMany({
        where: { rackId: { not: null } },
        include: { rack: true },
        take: 5
      });
      items = productsWithRack.map(p => ({
        sku: p.sku,
        name: p.name,
        rackCode: p.rack.code,
        posX: p.rack.posX,
        posY: p.rack.posY,
        qty: 1
      }));
    }

    const payload = {
      startPoint: { posX: 0.0, posY: 0.0 },
      items: items.map(it => ({
        sku: it.sku,
        name: it.name,
        rackCode: it.rackCode || 'R-01',
        posX: it.posX || 2.0,
        posY: it.posY || 2.0,
        qty: it.qty || 1
      }))
    };

    const aiRes = await fetch('http://localhost:8000/api/optimize/picking-tsp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000)
    });

    if (!aiRes.ok) {
      const err = await aiRes.json();
      return res.status(500).json({ error: err.detail || 'Toplama TSP optimizasyonu yapılamadı.' });
    }

    const result = await aiRes.json();

    let warehouseId = null;
    let warehouseName = null;
    if (items.length > 0 && items[0].warehouseId) {
      warehouseId = items[0].warehouseId;
      warehouseName = items[0].warehouseName;
    } else if (items.length > 0 && items[0].rackCode) {
      const rack = await prisma.rack.findFirst({
        where: { code: items[0].rackCode },
        include: { zone: { include: { warehouse: true } } }
      });
      if (rack?.zone?.warehouse) {
        warehouseId = rack.zone.warehouse.id;
        warehouseName = rack.zone.warehouse.name;
      }
    }

    res.json({ order, result, warehouseId, warehouseName });
  } catch (error) {
    console.error('Picking TSP Hatası:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// FAZ 3: Depo İçi Zonlama ve Raf Düzeni (2D Plan)
app.get('/api/warehouses/:id/layout', async (req, res) => {
  try {
    const whId = parseInt(req.params.id);
    const warehouse = await prisma.warehouse.findUnique({
      where: { id: whId },
      include: {
        zones: {
          include: {
            racks: {
              include: {
                products: true
              }
            }
          }
        }
      }
    });

    if (!warehouse) return res.status(404).json({ error: 'Depo bulunamadı.' });
    res.json(warehouse);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// FAZ 4: Dağıtım Rotalama (CVRP)
app.get('/api/optimization/vrp', async (req, res) => {
  try {
    const depotId = req.query.depotId ? parseInt(req.query.depotId) : null;
    const depot = depotId 
      ? await prisma.warehouse.findUnique({ where: { id: depotId } })
      : await prisma.warehouse.findFirst({ where: { isOpen: true } });
    const vehicles = await prisma.vehicle.findMany({ where: { type: { notIn: ['DRONE', 'PLANE'] } } }); // CVRP karayolu dağıtımıdır; drone ve uçak hariç
    const customers = await prisma.customer.findMany();

    if (!depot || vehicles.length === 0 || customers.length === 0) {
      return res.status(400).json({ error: 'Rotalama için yeterli açık depo, araç veya müşteri yok.' });
    }

    const payload = {
      depot: {
        id: depot.id,
        name: depot.name,
        latitude: depot.latitude,
        longitude: depot.longitude
      },
      vehicles: vehicles.map(v => ({
        id: v.id,
        plate: v.plate,
        capacity: v.capacity || 5000.0
      })),
      customers: customers.map(c => ({
        id: c.id,
        name: c.name,
        latitude: c.latitude,
        longitude: c.longitude,
        demand: c.demand || 50.0
      }))
    };

    const aiRes = await fetch('http://localhost:8000/api/optimize/vrp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000)
    });

    if (!aiRes.ok) {
      const err = await aiRes.json();
      return res.status(500).json({ error: err.detail || 'CVRP rotalama çözülemedi.' });
    }

    const result = await aiRes.json();

    // Rota segmentlerini gerçek cadde/otoyol geometrisi ile zenginleştir (OSRM)
    if (result.routes && result.routes.length > 0) {
      for (const route of result.routes) {
        if (route.stops && route.stops.length > 1) {
          try {
            const coordsStr = route.stops.map(s => `${s.longitude},${s.latitude}`).join(';');
            const osrmUrl = `http://router.project-osrm.org/route/v1/driving/${coordsStr}?geometries=geojson&overview=full`;
            const osrmRes = await fetch(osrmUrl, {
              signal: AbortSignal.timeout(5000),
              headers: { 'User-Agent': 'LojistikDepo/2.0' }
            });
            if (osrmRes.ok) {
              const osrmData = await osrmRes.json();
              if (osrmData.routes && osrmData.routes.length > 0) {
                route.geometry = osrmData.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
              }
            }
          } catch {
            // OSRM yanıt vermezse varsayılan durak koordinatları kullanılır
          }
        }
      }
    }

    res.json({
      ...result,
      depot: {
        id: depot.id,
        name: depot.name,
        latitude: depot.latitude,
        longitude: depot.longitude
      }
    });
  } catch (error) {
    console.error('VRP Hatası:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Müşteri Dağıtım Noktaları Listesi
app.get('/api/customers', async (req, res) => {
  try {
    const customers = await prisma.customer.findMany();
    res.json(customers);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// FAZ 5: Dijital İkiz What-If Simülasyonu (Yetkilendirilmiş)
app.post('/api/digital-twin/simulate', authenticateToken, async (req, res) => {
  try {
    const aiRes = await fetch('http://localhost:8000/api/digital-twin/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(5000)
    });

    if (!aiRes.ok) {
      const err = await aiRes.json();
      return res.status(500).json({ error: err.detail || 'Simülasyon çalıştırılamadı.' });
    }

    const result = await aiRes.json();
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Müşteri Siparişleri Listesi
// Genel bakış yalnızca sayıları kullanır; tüm siparişleri (yüzlerce KB) her yenilemede çekmesin
app.get('/api/customer-orders/summary', async (req, res) => {
  try {
    const [open, dispatching] = await Promise.all([
      prisma.customerOrder.count({ where: { status: { not: 'TESLIM_EDILDI' } } }),
      prisma.customerOrder.count({ where: { status: 'DAGITIMDA' } })
    ]);
    res.json({ open, dispatching });
  } catch (error) { res.status(500).json({ error: error.message }); }
});
app.get('/api/customer-orders', async (req, res) => {
  try {
    const orders = await prisma.customerOrder.findMany({
      include: { customer: true }
    });
    const enrichedOrders = orders.map(o => {
      let warehouseId = null;
      let warehouseName = null;
      let items = [];
      try {
        if (o.itemsJson) {
          items = JSON.parse(o.itemsJson);
          if (items.length > 0 && items[0].warehouseId) {
            warehouseId = items[0].warehouseId;
            warehouseName = items[0].warehouseName;
          }
        }
      } catch {}
      return {
        ...o,
        signatureData: undefined, // görsel yalnızca sipariş takibinde gönderilir
        warehouseId,
        warehouseName,
        itemsCount: items.length
      };
    });
    res.json(enrichedOrders);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Kimlik doğrulamasız müşteri takip uçları: yalnızca teslimat için gerekli alanları döndürür.
app.get('/api/track/:orderNumber', async (req, res) => {
  try {
    const orderNumber = String(req.params.orderNumber || '').trim();
    const order = (await prisma.customerOrder.findMany({ where: { orderNumber: { not: null } }, include: { customer: true } }))
      .find(candidate => String(candidate.orderNumber).toLowerCase() === orderNumber.toLowerCase());
    if (!order) return res.status(404).json({ error: 'Sipariş bulunamadı.' });

    // Aracın geçmiş görevleri karışmasın: aktarma etapları (orderId) + atanan aracın bu siparişten sonra başlayan ilk görevi
    const orderLegs = await prisma.delivery.findMany({ where: { orderId: order.id }, include: { vehicle: true, warehouse: true }, orderBy: { id: 'asc' } });
    const vehicleMission = order.assignedVehicleId ? await prisma.delivery.findFirst({
      where: { vehicleId: order.assignedVehicleId, orderId: null, createdAt: { gte: new Date(new Date(orderLegs.at(-1)?.arrivedAt || order.createdAt).getTime() - 2000) } },
      include: { vehicle: true, warehouse: true }, orderBy: { id: 'asc' }
    }) : null;
    const deliveries = [...orderLegs, ...(vehicleMission ? [vehicleMission] : [])];
    const ownTruckStop = deliveries.find(d => d.customerId && d.vehicle?.type === 'TRUCK');
    const truckTripStops = ownTruckStop ? await prisma.delivery.findMany({
      where: { vehicleId: ownTruckStop.vehicleId, customerId: { not: null }, createdAt: { gte: new Date(ownTruckStop.createdAt.getTime() - 10000), lte: new Date(ownTruckStop.createdAt.getTime() + 10000) } },
      orderBy: { id: 'asc' }, select: { id: true, departedSimAt: true }
    }) : [];
    let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {}
    const originDelivery = deliveries.find(d => d.sourceId) || deliveries[0];
    const originId = Number(items[0]?.warehouseId || originDelivery?.sourceId || originDelivery?.warehouseId);
    const origin = originId ? await prisma.warehouse.findUnique({ where: { id: originId }, select: { name: true, latitude: true, longitude: true } }) : null;
    const active = deliveries.find(d => d.status === 'Yolda' || d.status === 'Sırada') || deliveries[deliveries.length - 1] || null;
    const activeVehicle = active?.vehicle || (order.assignedVehicleId ? await prisma.vehicle.findUnique({ where: { id: order.assignedVehicleId } }) : null);
    const transfer = deliveries.some(d => d.orderId && !d.customerId && d.vehicle.type !== 'DRONE');
    const channel = activeVehicle?.type === 'DRONE' ? 'drone' : transfer ? 'aktarma' : activeVehicle ? 'kamyon' : null;
    let route = null;
    if (active?.routeJson) { try { route = JSON.parse(active.routeJson).map(([lng, lat]) => [lat, lng]); } catch {} }
    const delivered = order.status === 'TESLIM_EDILDI' || Boolean(order.deliveredAt);
    const progressPct = delivered ? 100 : active?.totalSteps ? Math.max(0, Math.min(100, Math.round((active.currentStep / active.totalSteps) * 100))) : 0;
    const remainingSteps = active && active.status !== 'Tamamlandı' ? Math.max(0, (active.totalSteps || 0) - (active.currentStep || 0)) : 0;
    const remainingKm = active ? Number(active.distanceKm || 0) * remainingSteps / Math.max(1, active.totalSteps || 1) : 0;
    // Tüm araçlar türünün ortalama hızıyla simülasyon saatine göre ilerler; gerçek dakika = sim dakika / hız
    const legSpeedKmh = VEHICLE_SPEED_KMH[active?.vehicle?.type] || TRUCK_AVG_SPEED_KMH;
    const remainingSimH = remainingKm / legSpeedKmh + (active?.vehicle?.restType === 'OLAY'
      ? driverRuntime.get(active.vehicleId)?.restRemainingH ?? active.vehicle.restRemainingH : 0);
    const now = simNow();
    const rawEta = new Date(now.getTime() + remainingSimH * 3600000);
    const eta = delivered || !active ? null : active.customerId && active.vehicle.type === 'TRUCK'
      ? nextWindowTime(rawEta, deliveryWindow(active)) : rawEta;
    const etaMinutes = !eta || simulationSpeed === 0 ? null : Math.max(1, Math.ceil((eta - now) / 60000 / simulationSpeed));
    const etaSim = eta ? simStampLabel(eta) : null;
    const notificationRows = await prisma.notificationLog.findMany({ where: { orderId: order.id, channel: 'SMS' }, orderBy: { id: 'asc' } });
    const stop = deliveries.find(d => d.customerId) || null;
    const stopWindow = stop && deliveryWindow(stop);
    const arrived = stop?.arrivedSimAt ?? stop?.arrivedAt;
    const checkAt = arrived ?? simNow();
    const inWindow = nextWindowTime(checkAt, stopWindow) === checkAt;
    const windowStatus = !stop ? null : arrived ? (inWindow ? 'ZAMANINDA' : 'GEC') : (inWindow ? null : 'BEKLIYOR');
    const returnRequest = await prisma.returnRequest.findFirst({ where: { orderId: order.id, status: { not: 'IPTAL' } }, orderBy: { id: 'desc' } });
    // Zaman çizelgesi simülasyon saatiyle: alanlar yoksa (eski kayıtlar) saat gösterilmez
    const ownStop = deliveries.find(d => d.customerId && d.orderId === order.id) || null;
    const firstDeparture = truckTripStops[0]?.departedSimAt || deliveries.find(d => d.departedSimAt)?.departedSimAt || null;
    const transferAt = deliveries.find(d => d.orderId && !d.customerId && d.vehicle.type !== 'DRONE')?.arrivedSimAt || null;
    const deliveredSimAt = order.deliveredSimAt || ownStop?.arrivedSimAt || null;
    const timeline = [
      { key: 'received', label: 'Sipariş alındı', at: order.simAt, done: true },
      { key: 'preparing', label: 'Hazırlanıyor', at: order.status !== 'BEKLIYOR' ? (deliveries[0]?.createdSimAt || null) : null, done: order.status !== 'BEKLIYOR' },
      ...(transfer ? [{ key: 'transfer', label: 'Aktarma merkezinde', at: transferAt, done: Boolean(transferAt) || Boolean(active?.orderId) }] : []),
      ...(deliveries.some(d => d.customerId && d.vehicle.type === 'TRUCK') ? [{ key: 'loaded', label: 'Kamyona yüklendi', at: ownStop?.createdSimAt || null, done: true }] : []),
      { key: 'departed', label: 'Yola çıktı', at: firstDeparture, done: Boolean(firstDeparture) || delivered },
      { key: 'delivered', label: 'Teslim edildi', at: deliveredSimAt, done: delivered }
    ].map(step => ({ ...step, time: step.at ? simStampLabel(step.at) : null }));
    res.json({
      orderNumber: order.orderNumber, status: order.status, workflowStage: order.workflowStage,
      createdAt: order.createdAt, deliveredAt: order.deliveredAt,
      promisedSimAt: order.promisedSimAt, promisedLabel: promiseLabel(order.promisedSimAt),
      deliveredSim: deliveredSimAt ? simStampLabel(deliveredSimAt) : null,
      proof: order.signatureData ? { signatureData: order.signatureData, recipientName: order.recipientName, signedBy: order.signedBy } : null,
      customer: { name: order.customer.name, latitude: order.customer.latitude, longitude: order.customer.longitude },
      origin: origin ? { warehouseName: origin.name, latitude: origin.latitude, longitude: origin.longitude } : null,
      channel, vehicle: activeVehicle ? { plate: activeVehicle.plate, type: activeVehicle.type, latitude: activeVehicle.latitude, longitude: activeVehicle.longitude } : null,
      progressPct, etaMinutes, etaSim, route, timeline,
      notifications: notificationRows.map(n => ({ simAt: n.simAt, time: formatSimTime(n.simAt || n.createdAt), type: n.subject, message: n.message })),
      window: stopWindow ? { start: `${String(Math.floor(stopWindow.windowStart / 60)).padStart(2, '0')}:${String(stopWindow.windowStart % 60).padStart(2, '0')}`, end: `${String(Math.floor(stopWindow.windowEnd / 60)).padStart(2, '0')}:${String(stopWindow.windowEnd % 60).padStart(2, '0')}` } : null,
      plannedArrival: stop?.plannedArrivalAt ? simStampLabel(stop.plannedArrivalAt) : null,
      arrivedSim: stop?.arrivedSimAt ? formatSimTime(stop.arrivedSimAt) : null,
      windowStatus,
      returnRequest: returnRequest ? { returnNumber: returnRequest.returnNumber, status: returnRequest.status, reason: returnRequest.reason, pickedUpAt: returnRequest.pickedUpAt, receivedAt: returnRequest.receivedAt } : null,
      truckRoute: truckTripStops.length ? (() => {
        const own = deliveries.find(d => d.customerId && d.vehicle.type === 'TRUCK');
        return { plate: own?.vehicle?.plate || activeVehicle?.plate || null, stopIndex: Math.max(0, truckTripStops.findIndex(d => d.id === own?.id)), totalStops: truckTripStops.length };
      })() : null
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/track-recent', async (req, res) => {
  try {
    const orders = await prisma.customerOrder.findMany({ orderBy: { createdAt: 'desc' }, take: 8, include: { customer: true } });
    res.json(orders.map(o => ({ orderNumber: o.orderNumber, customerName: o.customer.name, status: o.status, createdAt: o.createdAt })));
  } catch (error) { res.status(500).json({ error: error.message }); }
});

function simRange(start, end, simField = 'simAt', realField = 'createdAt') {
  const range = { gte: start, lt: end };
  return { OR: [{ [simField]: range }, { [simField]: null, [realField]: range }] };
}

function newestSimFirst(a, b) {
  return (b.simAt ?? b.createdAt) - (a.simAt ?? a.createdAt);
}

app.get('/api/sales/today', async (req, res) => {
  try {
    const now = simNow();
    const start = new Date(now.getTime() - simMinuteOfDay(now) * 60000);
    start.setUTCSeconds(0, 0);
    const end = new Date(start.getTime() + 86400000);
    const orders = await prisma.customerOrder.findMany({ where: simRange(start, end), include: { customer: true } });
    orders.sort(newestSimFirst);
    const ids = orders.flatMap(o => { try { return JSON.parse(o.itemsJson || '[]').map(i => Number(i.productId)).filter(Boolean); } catch { return []; } });
    const products = await prisma.product.findMany({ where: { id: { in: [...new Set(ids)] } } });
    const productById = new Map(products.map(p => [p.id, p]));
    const autoLogs = await prisma.auditLog.findMany({ where: { action: 'YENI_MUSTERI_SIPARISI', ...simRange(start, end) }, select: { details: true } });
    const todayAutomatedOrders = new Set(automatedOrderNumbers);
    autoLogs.forEach(log => {
      const match = String(log.details || '').match(/ORD-[A-Z0-9-]+/i);
      if (match) todayAutomatedOrders.add(match[0].toLowerCase());
    });
    const summarize = order => {
      let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {}
      const amount = items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(productById.get(Number(item.productId))?.unitPrice || item.unitPrice || 0), 0);
      const totalWeight = Number(order.totalWeight || items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.weight || 0), 0));
      const vehicle = order.assignedVehicleId ? null : null;
      return { orderNumber: order.orderNumber, customerName: order.customer.name, totalWeight, amount: Number(amount.toFixed(2)), channel: vehicle, createdAt: order.simAt ?? order.createdAt };
    };
    // Sipariş başına ayrı sorgu (ve atanan aracın tüm geçmişi) yerine bugünün siparişlerinin teslimatları tek sorguda
    const orderIdList = orders.map(order => order.id);
    const dayDeliveries = [];
    for (let i = 0; i < orderIdList.length; i += 1000) dayDeliveries.push(...await prisma.delivery.findMany({ where: { orderId: { in: orderIdList.slice(i, i + 1000) } }, select: { orderId: true, customerId: true, vehicle: { select: { type: true } } } }));
    const assignedIds = [...new Set(orders.map(order => order.assignedVehicleId).filter(Boolean))];
    const assignedType = new Map((assignedIds.length ? await prisma.vehicle.findMany({ where: { id: { in: assignedIds } }, select: { id: true, type: true } }) : []).map(v => [v.id, v.type]));
    const deliveriesByOrder = new Map();
    for (const delivery of dayDeliveries) { if (!deliveriesByOrder.has(delivery.orderId)) deliveriesByOrder.set(delivery.orderId, []); deliveriesByOrder.get(delivery.orderId).push(delivery); }
    const enriched = orders.map(order => {
      const deliveries = deliveriesByOrder.get(order.id) || [];
      const vehicleType = assignedType.get(order.assignedVehicleId);
      const drone = vehicleType === 'DRONE' || deliveries.some(d => d.vehicle.type === 'DRONE');
      const transfer = deliveries.some(d => !d.customerId && d.vehicle.type !== 'DRONE');
      const row = summarize(order);
      row.channel = drone ? 'drone' : transfer ? 'aktarma' : (deliveries.length || vehicleType) ? 'kamyon' : null;
      row._auto = todayAutomatedOrders.has(String(order.orderNumber || '').toLowerCase());
      return row;
    });
    const autoCount = enriched.filter(o => o._auto).length;
    res.json({ count: enriched.length, revenue: Number(enriched.reduce((sum, o) => sum + o.amount, 0).toFixed(2)), autoCount, droneCount: enriched.filter(o => o.channel === 'drone').length, recent: enriched.slice(0, 6).map(({ _auto, ...row }) => row) });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// FAZ 4.5: 3D Kamyon / Konteyner Yükleme Optimizasyonu (3D Bin Packing)
// Gunluk operasyon raporu. Tarih araligi TR (UTC+3) gunune gore hesaplanir.
// Günlük rapor: 'YYYY-AA-GG' Türkiye günü için; yedek modülü de silmeden önce bunu çağırıp yedeğe koyar
function dailyReportError(message) { const error = new Error(message); error.status = 400; return error; }
function promiseOf(order) {
  return order.simAt ? promiseFor(order, 'TRUCK', order.simAt) : null;
}

async function buildDailyReport(dateText) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText);
  if (!match) throw dailyReportError('Tarih YYYY-AA-GG biçiminde olmalıdır.');
  const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]);
  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (checkDate.getUTCFullYear() !== year || checkDate.getUTCMonth() !== month - 1 || checkDate.getUTCDate() !== day) throw dailyReportError('Geçerli bir takvim tarihi girilmelidir.');
  const start = new Date(Date.UTC(year, month - 1, day) - 3 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const round = (value, digits = 0) => Number(Number(value || 0).toFixed(digits));
  const trHour = value => (new Date(value).getUTCHours() + 3) % 24;
  {
    const [orders, allDeliveries, openedPos, receivedPos, logs, products, autoLogs, dayReturns, dayOpsCounts, dayRefuels, notificationCount, candidates] = await Promise.all([
      prisma.customerOrder.findMany({ where: simRange(start, end), select: { id: true, orderNumber: true, itemsJson: true, assignedVehicleId: true, simAt: true, createdAt: true } }),
      prisma.delivery.findMany({ where: simRange(start, end, 'arrivedSimAt', 'arrivedAt'), select: { vehicleId: true, orderId: true, customerId: true, quantity: true, deliveredQty: true, fuelCost: true, distanceKm: true, maxTempC: true, plannedArrivalAt: true, promisedAt: true, promisedSimAt: true, arrivedAt: true, arrivedSimAt: true, windowStart: true, windowEnd: true, isReturn: true, product: { select: { requiresCold: true } }, vehicle: { select: { type: true } } } }),
      prisma.purchaseOrder.findMany({ where: simRange(start, end, 'createdSimAt'), select: { poNumber: true, totalCost: true } }),
      prisma.purchaseOrder.findMany({ where: simRange(start, end, 'receivedSimAt', 'receivedAt'), select: { poNumber: true } }),
      prisma.auditLog.findMany({ where: simRange(start, end), select: { action: true, details: true, simAt: true, createdAt: true } }),
      prisma.product.findMany({ select: { quantity: true, minQuantity: true, name: true, sku: true, warehouse: { select: { name: true } } } }),
      prisma.auditLog.findMany({ where: { action: 'YENI_MUSTERI_SIPARISI', ...simRange(start, end) }, select: { details: true } }),
      prisma.returnRequest.findMany({ where: simRange(start, end), select: { status: true } }),
      // Günün iade ve bakım olayları (olay listesi 50 kayıtla sınırlı olduğu için ayrıca sayılır)
      prisma.auditLog.groupBy({ by: ['action'], where: { ...simRange(start, end), action: { in: ['IADE_DEPODA', 'BAKIM_BASLADI', 'ARAC_ARIZASI'] } }, _count: true }),
      prisma.refuelLog.findMany({ where: simRange(start, end), select: { liters: true, cost: true, kind: true } }),
      prisma.notificationLog.count({ where: simRange(start, end) }),
      prisma.customerOrder.findMany({
        where: { OR: [
          { promisedSimAt: { gte: start, lt: end } },
          { promisedSimAt: null, simAt: { gte: new Date(end.getTime() - 3 * 86400000), lt: end } }
        ] },
        include: { customer: true }
      })
    ]);
    // Kamyonun depoya boş dönüşü teslimat sayılmaz; mesafesi ve yakıtı kamyon toplamına eklenir
    const returnLegs = allDeliveries.filter(delivery => delivery.isReturn);
    const opsCount = action => dayOpsCounts.find(row => row.action === action)?._count || 0;
    // Saat aralığı uyumu: pencereli müşteri duraklarında simülasyon varış saati pencere içinde mi
    const windowStats = () => {
      const stops = allDeliveries.filter(d => d.windowStart != null && d.windowEnd != null);
      const inWindow = stops.filter(d => { const m = simMinuteOfDay(d.arrivedSimAt ?? d.arrivedAt); return m >= d.windowStart && m < d.windowEnd; }).length;
      return { windowStops: stops.length, windowCompliancePct: stops.length ? round(inWindow * 100 / stops.length, 1) : null };
    };
    const deliveries = allDeliveries.filter(delivery => !delivery.isReturn);
    const returnKm = returnLegs.reduce((sum, delivery) => sum + Number(delivery.distanceKm || 0), 0);
    const productIds = orders.flatMap(order => { try { return JSON.parse(order.itemsJson || '[]').map(item => Number(item.productId)).filter(Boolean); } catch { return []; } });
    const orderProducts = await prisma.product.findMany({ where: { id: { in: [...new Set(productIds)] } }, select: { id: true, unitPrice: true } });
    const priceById = new Map(orderProducts.map(product => [product.id, Number(product.unitPrice || 0)]));
    const relatedOrders = await prisma.customerOrder.findMany({ where: { id: { in: [...new Set(deliveries.map(delivery => delivery.orderId).filter(Boolean))] } }, select: { id: true, itemsJson: true } });
    const coldOrderIds = new Set(relatedOrders.filter(orderRequiresCold).map(order => order.id));
    const orderRevenue = order => { let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {} return items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(priceById.get(Number(item.productId)) ?? item.unitPrice ?? 0), 0); };
    const revenueByOrder = new Map(orders.map(order => [order.id, orderRevenue(order)]));
    const autoNumbers = new Set(autoLogs.map(log => (String(log.details || '').match(/ORD-[A-Z0-9-]+/i) || [])[0]?.toLowerCase()).filter(Boolean));
    const autoCount = orders.filter(order => autoNumbers.has(String(order.orderNumber || '').toLowerCase())).length;
    const orderDeliveries = orders.length ? await prisma.delivery.findMany({ where: { OR: [{ orderId: { in: orders.map(order => order.id) } }, { vehicleId: { in: orders.map(order => order.assignedVehicleId).filter(Boolean) } }] }, select: { orderId: true, vehicleId: true, vehicle: { select: { type: true } } } }) : [];
    const droneOrderCount = orders.filter(order => orderDeliveries.some(delivery => delivery.vehicle.type === 'DRONE' && (delivery.orderId === order.id || delivery.vehicleId === order.assignedVehicleId))).length;
    const revenue = orders.reduce((sum, order) => sum + revenueByOrder.get(order.id), 0);
    const byMode = { truck: 0, plane: 0, drone: 0 }; const distance = { truck: 0, plane: 0, drone: 0 }; const fuel = { truck: 0, plane: 0 };
    distance.truck += returnKm; fuel.truck += returnLegs.reduce((sum, delivery) => sum + Number(delivery.fuelCost || 0), 0);
    let coldTrips = 0; let maxTempC = null;
    const droneBatteryUse = []; // görev başı batarya tüketimi (%), batarya modeliyle aynı formül
    for (const delivery of deliveries) {
      const mode = delivery.vehicle.type === 'DRONE' ? 'drone' : delivery.vehicle.type === 'PLANE' ? 'plane' : 'truck'; byMode[mode]++; distance[mode] += Number(delivery.distanceKm || 0); if (mode !== 'drone') fuel[mode] += Number(delivery.fuelCost || 0); else droneBatteryUse.push(droneMissionConsumption(Number(delivery.distanceKm || 0) / 2));
      if (delivery.product?.requiresCold || coldOrderIds.has(delivery.orderId)) coldTrips++; if (delivery.maxTempC != null) maxTempC = maxTempC == null ? Number(delivery.maxTempC) : Math.max(maxTempC, Number(delivery.maxTempC));
    }
    const dueOrders = candidates.filter(order => {
      const due = order.promisedSimAt ?? promiseOf(order);
      return due != null && due >= start && due < end;
    });
    const counts = evaluateOtif(dueOrders, simNow(), promiseOf);
    const pct = count => counts.evaluated ? round(count * 100 / counts.evaluated, 1) : null;
    const onTimePct = pct(counts.onTime);
    const inFullPct = pct(counts.inFull);
    const otifPct = pct(counts.otif);
    const fuelCost = fuel.truck + fuel.plane; const fuelLiters = fuelCost / DAILY_REPORT_FUEL_PRICE_PER_LITER;
    const co2Kg = { truck: round(fuel.truck / DAILY_REPORT_FUEL_PRICE_PER_LITER * DAILY_REPORT_TRUCK_CO2_KG_PER_LITER, 1), plane: round(distance.plane * DAILY_REPORT_PLANE_CO2_KG_PER_KM, 1), drone: round(distance.drone * DAILY_REPORT_DRONE_CO2_KG_PER_KM, 1), total: 0 }; co2Kg.total = round(co2Kg.truck + co2Kg.plane + co2Kg.drone, 1);
    const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, deliveries: 0, revenue: 0 }));
    for (const order of orders) { const bucket = hourly[trHour(order.simAt ?? order.createdAt)]; bucket.orders++; bucket.revenue += revenueByOrder.get(order.id); } for (const delivery of deliveries) hourly[trHour(delivery.arrivedSimAt ?? delivery.arrivedAt)].deliveries++; hourly.forEach(bucket => { bucket.revenue = round(bucket.revenue, 2); });
    const incidentActions = new Set(['ARAC_OLAYI', 'GEOFENCE_UYARI', 'ARAC_ARIZASI', 'ARAC_ONARILDI', 'YOL_KAPANDI', 'YOL_ACILDI', 'SOGUK_ZINCIR_ALARM', 'SOGUK_ZINCIR_NORMAL', 'DRONE_TESLIMAT', 'OTOMATIK_TEDARIK', 'YENIDEN_ROTA_BULUNAMADI', 'YENIDEN_ROTALAMA', 'SURUCU_MOLA', 'SURUCU_DINLENME', 'SURUCU_DEVAM']);
    const incidents = logs.sort(newestSimFirst).slice(0, 50).filter(log => incidentActions.has(log.action)).map(log => ({ time: new Date(log.simAt ?? log.createdAt).toISOString(), type: log.action.includes('GEOFENCE') ? 'GEOFENCE' : log.action.includes('ARAC_') ? 'ARIZA' : log.action.includes('YOL_') ? 'YOL_KAPAMA' : log.action.includes('SOGUK') ? 'SOGUK_ZINCIR' : log.action.startsWith('SURUCU_') ? 'SURUCU' : 'DIGER', text: String(log.details || '').replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, '').replace(/\s{2,}/g, ' ').trim() }));
    const criticalItems = products.filter(product => Number(product.quantity) <= Number(product.minQuantity)).slice(0, 20).map(product => ({ warehouse: product.warehouse.name, product: product.name, sku: product.sku, quantity: product.quantity, minQuantity: product.minQuantity }));
    const autoOpened = openedPos.filter(po => String(po.poNumber).startsWith('PO-AUTO-')); const manualOpened = openedPos.length - autoOpened.length; const autoReceived = receivedPos.filter(po => String(po.poNumber).startsWith('PO-AUTO-')).length;
    return { date: dateText, generatedAt: new Date().toISOString(), notifications: { count: notificationCount }, returns: { opened: dayReturns.length, received: opsCount('IADE_DEPODA') }, maintenance: { services: opsCount('BAKIM_BASLADI'), breakdowns: opsCount('ARAC_ARIZASI') }, fuel: { refuels: dayRefuels.length, onRoad: dayRefuels.filter(r => r.kind !== 'DEPODA').length, atDepot: dayRefuels.filter(r => r.kind === 'DEPODA').length, liters: round(dayRefuels.reduce((sum, r) => sum + r.liters, 0), 1), cost: Math.round(dayRefuels.reduce((sum, r) => sum + r.cost, 0)) }, sales: { count: orders.length, revenue: round(revenue, 2), autoCount, manualCount: orders.length - autoCount, droneCount: droneOrderCount, avgOrderValue: orders.length ? round(revenue / orders.length, 2) : 0 }, deliveries: { ...windowStats(), completedTrips: deliveries.length, byMode, truckCustomerDrops: deliveries.filter(delivery => delivery.customerId && delivery.vehicle.type === 'TRUCK').length, returnKm: round(returnKm, 1), totalKm: round(distance.truck + distance.plane + distance.drone, 1), fuelCost: round(fuelCost, 2), fuelLiters: round(fuelLiters, 1), co2Kg, onTimePct, inFullPct, otifPct }, drone: { missions: byMode.drone, avgBatteryUsePct: droneBatteryUse.length ? round(droneBatteryUse.reduce((a, v) => a + v, 0) / droneBatteryUse.length, 1) : null, weatherBlocks: null }, procurement: { autoPoOpened: autoOpened.length, autoPoReceived: autoReceived, manualPoOpened: manualOpened, spend: round(openedPos.reduce((sum, po) => sum + Number(po.totalCost || 0), 0), 2) }, coldChain: { alarms: logs.filter(log => log.action === 'SOGUK_ZINCIR_ALARM').length, maxTempC: maxTempC == null ? null : round(maxTempC, 1), tripsWithColdCargo: coldTrips }, incidents, stock: { criticalCount: criticalItems.length, criticalItems }, hourly };
  }
}
app.get('/api/reports/daily', authenticateToken, async (req, res) => {
  const dateText = req.query.date ? String(req.query.date) : new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(simNow());
  try { res.json(await buildDailyReport(dateText)); } catch (error) {
    if (error.status === 400) return sendProblem(res, 400, 'Geçersiz tarih', error.message, req);
    return sendProblem(res, 500, 'Günlük rapor oluşturulamadı', error.message, req);
  }
});

app.post('/api/optimization/bin-packing-3d', async (req, res) => {
  try {
    const aiRes = await fetch('http://localhost:8000/api/optimize/bin-packing-3d', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(15000)
    });

    if (!aiRes.ok) {
      const err = await aiRes.json();
      return res.status(500).json({ error: err.detail || '3D Bin Packing optimizasyonu çözülemedi.' });
    }

    const result = await aiRes.json();
    res.json(result);
  } catch (error) {
    console.error('Bin Packing 3D Hatası:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// SÜRÜCÜ MOBİL PANELİ (Driver Mobile App API - Sürücüye Atanmış Araç İlişkili)
// 1. Sürücüye Atanmış Aktif Görev ve Dağıtım Listesi
const distanceToCustomer = (vehicle, customer) => calculateHaversineDistance(vehicle.latitude, vehicle.longitude, customer.latitude, customer.longitude);

app.get('/api/driver/active-shipment', async (req, res) => {
  try {
    const isDriver = req.user.role === 'DRIVER';
    // Sürücü yalnızca kendi aracını görür
    const targetVehicleId = isDriver ? req.user.vehicleId : (parseInt(req.query.vehicleId) || req.user.vehicleId);
    if (isDriver && !targetVehicleId) return sendProblem(res, 409, 'Araç Atanmadı', 'Hesabınıza araç atanmamış. Yöneticinize başvurun.', req);

    const deliveryWhere = targetVehicleId
      ? { vehicleId: targetVehicleId, status: { not: 'Sırada' } } // duraklı seferde henüz başlamamış etapları atla
      : { status: 'Yolda', vehicle: { type: { not: 'DRONE' } } }; // sürücü ekranı: drone'ların sürücüsü yok

    let activeDelivery = await prisma.delivery.findFirst({
      where: deliveryWhere,
      orderBy: { id: 'desc' },
      include: { vehicle: true, warehouse: true }
    });

    if (!activeDelivery && !isDriver) {
      activeDelivery = await prisma.delivery.findFirst({
        where: { status: 'Yolda' },
        include: { vehicle: true, warehouse: true }
      });
    }

    const vehicles = await prisma.vehicle.findMany({ where: { type: { not: 'DRONE' }, ...(isDriver ? { id: targetVehicleId } : {}) }, orderBy: { id: 'asc' } }); // sürücüsüz drone'lar listelenmez
    const shownVehicleId = targetVehicleId || activeDelivery?.vehicleId || vehicles[0]?.id || 0;
    const orders = await prisma.customerOrder.findMany({
      where: {
        assignedVehicleId: shownVehicleId,
        OR: [{ status: 'DAGITIMDA' }, { status: 'TESLIM_EDILDI', deliveredSimAt: { gte: new Date(simNow().getTime() - 86400000) } }]
      },
      include: { customer: true },
      orderBy: [{ status: 'asc' }, { id: 'desc' }],
      take: 50
    });
    const shownVehicle = vehicles.find(vehicle => vehicle.id === shownVehicleId);
    const orderStops = await prisma.delivery.findMany({ where: { orderId: { in: orders.map(order => order.id) }, vehicleId: shownVehicleId, customerId: { not: null } } });
    const stopByOrder = new Map(orderStops.map(stop => [stop.orderId, stop]));
    const tripDeliveries = activeDelivery ? await prisma.delivery.findMany({ where: { vehicleId: activeDelivery.vehicleId, createdAt: { gte: new Date(new Date(activeDelivery.createdAt).getTime() - 10000), lte: new Date(new Date(activeDelivery.createdAt).getTime() + 10000) }, customerId: { not: null } }, orderBy: { id: 'asc' } }) : [];
    const stopCustomers = tripDeliveries.length ? await prisma.customer.findMany({ where: { id: { in: tripDeliveries.map(delivery => delivery.customerId) } } }) : [];
    const stopCustomerById = new Map(stopCustomers.map(customer => [customer.id, customer]));

    res.json({
      activeDelivery,
      vehicles,
      selectedVehicleId: shownVehicleId || null,
      stops: tripDeliveries.map((delivery, index) => ({ deliveryId: delivery.id, stopIndex: index, status: delivery.status, customerId: delivery.customerId, customerName: stopCustomerById.get(delivery.customerId)?.name || 'Müşteri', latitude: stopCustomerById.get(delivery.customerId)?.latitude, longitude: stopCustomerById.get(delivery.customerId)?.longitude, orderId: delivery.orderId })),
      orders: orders.map(o => {
        let items = [];
        try { if (o.itemsJson) items = JSON.parse(o.itemsJson); } catch {}
        return {
          ...o,
          signatureData: undefined,
          barcode: orderBarcode(o),
          signed: Boolean(o.signatureData),
          canSign: Boolean(shownVehicle) && canSign({ order: o, delivery: stopByOrder.get(o.id), distanceKm: distanceToCustomer(shownVehicle, o.customer) }),
          items,
          customerName: o.customer.name,
          customerAddress: o.customer.address || 'Cadde Mah. No:12/A',
          customerLat: o.customer.latitude,
          customerLon: o.customer.longitude,
          demandKg: o.totalWeight || 50.0
        };
      })
    });
  } catch (error) {
    return sendProblem(res, 500, 'Sürücü Görevleri Alınamadı', error.message, req);
  }
});

// 2. Sürücü Teslimat ve Dijital İmza Onayı (Proof-of-Delivery - PoD)
app.post('/api/driver/complete-delivery', async (req, res) => {
  try {
    const { recipientName, signatureData, barcodeScanned, isInFull = true } = req.body ?? {};
    const orderId = Number(req.body?.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) return sendProblem(res, 400, 'Geçersiz Sipariş', 'Sipariş kimliği zorunludur.', req);
    const order = await prisma.customerOrder.findUnique({ where: { id: orderId }, include: { customer: true } });
    if (!order) return sendProblem(res, 404, 'Sipariş Bulunamadı', 'Sipariş kaydı mevcut değil.', req);

    const delivery = order.assignedVehicleId ? await prisma.delivery.findFirst({
      where: { orderId, vehicleId: order.assignedVehicleId, customerId: { not: null }, vehicle: { type: 'TRUCK' } },
      include: { vehicle: true }, orderBy: { id: 'desc' }
    }) : null;
    const problem = proofProblem({
      user: req.user, order, delivery, recipientName, signatureData, barcodeScanned,
      distanceKm: delivery ? distanceToCustomer(delivery.vehicle, order.customer) : Infinity
    });
    if (problem) return sendProblem(res, problem.status, 'Teslimat Onaylanamadı', problem.detail, req);

    // Durum şartı güncellemenin içinde: aynı anda gelen iki imzadan yalnızca biri yazılır
    const proof = { recipientName: recipientName.trim(), signatureData, signedBy: req.user.username, barcodeCode: orderBarcode(order) };
    const alreadyDelivered = order.status === 'TESLIM_EDILDI';
    const saved = await prisma.customerOrder.updateMany({
      where: { id: orderId, status: order.status, signatureData: null },
      data: alreadyDelivered ? proof : { ...proof, status: 'TESLIM_EDILDI', workflowStage: 'POD_TESLIM_EDILDI', isInFull: isInFull !== false, deliveredAt: new Date() }
    });
    if (!saved.count) return sendProblem(res, 409, 'Teslimat Onaylanamadı', 'Sipariş bu sırada değişti. Listeyi yenileyip tekrar deneyin.', req);

    await prisma.auditLog.create({
      data: {
        action: 'TESLIMAT_TAMAMLANDI_IMZALI',
        details: `${orderBarcode(order)} siparişini ${order.customer.name} adına ${proof.recipientName} teslim aldı ve imzaladı.`
      }
    });
    if (!alreadyDelivered) await customerNotification(order, 'TESLIM_EDILDI', `${orderBarcode(order)} siparişiniz ${formatSimTime(simNow())}'de teslim edildi.`);

    io.emit('delivery_signed', { orderId, recipientName: proof.recipientName });
    io.emit('data_changed');
    res.json({ success: true, message: 'Teslimat imzası kaydedildi.' });
  } catch (error) {
    return sendProblem(res, 500, 'Teslimat Kaydedilemedi', error.message, req);
  }
});

// 3. OTIF (On-Time In-Full) Lojistik SLA Performans Analitiği (Gerçek Veritabanı Kayıtlarına Dayalı)
app.get('/api/stats/otif', async (req, res) => {
  try {
    const orders = await prisma.customerOrder.findMany({ include: { customer: true } });
    const counts = evaluateOtif(orders, simNow(), promiseOf);
    const rate = (count, digits = 1) => counts.evaluated ? '%' + Number((100 * count / counts.evaluated).toFixed(digits)) : null;
    const samples = orders.filter(order => order.simAt && order.deliveredSimAt);
    const totalMs = samples.reduce((sum, order) => sum + (order.deliveredSimAt - order.simAt), 0);
    res.json({
      otifScore: rate(counts.otif, 2),
      onTimeRate: rate(counts.onTime),
      inFullRate: rate(counts.inFull),
      slaTarget: '%90.0',
      slaStatus: !counts.evaluated ? null : counts.otif * 100 >= counts.evaluated * 90 ? 'MÜKEMMEL (SLA Karşılandı)' : 'HEDEF ALTI',
      totalShipmentsEvaluated: counts.evaluated,
      completedShipmentsCount: counts.delivered,
      overdueOpenCount: counts.overdueOpen,
      averageDeliveryLeadTimeHours: samples.length ? Number((totalMs / samples.length / 3600000).toFixed(1)) : null
    });
  } catch (error) {
    return sendProblem(res, 500, 'OTIF İstatistik Hatası', error.message, req);
  }
});

// ==========================================
// ARKA PLAN SİMÜLATÖRLERİ & WORKER'LAR (Yarış Koşulları Korumalı)
// ==========================================

// 1. SATIŞ SİMÜLATÖRÜ
const STORE_SALE_EVERY_SIM_MIN = 10;
let lastStoreSaleAttemptAt = 0;
let isSalesRunning = false;
setInterval(async () => {
  if (!automationState.autoSales || simulationSpeed === 0 || isSalesRunning) return;
  const now = simNow().getTime();
  if (now - lastStoreSaleAttemptAt < STORE_SALE_EVERY_SIM_MIN * 60000) return;
  lastStoreSaleAttemptAt = now;
  isSalesRunning = true;
  try {
    const products = await prisma.product.findMany({ where: { quantity: { gt: 0 } }, include: { warehouse: true } });
    if (products.length > 0) {
      const randomProduct = products[Math.floor(Math.random() * products.length)];
      const saleQty = Math.floor(Math.random() * 5) + 1;
      const actualSaleQty = Math.min(saleQty, randomProduct.quantity);
      
      const pricePerItem = randomProduct.unitPrice || (Math.floor(Math.random() * 200) + 50);
      const totalProfit = Math.round(actualSaleQty * pricePerItem);
      
      const saleResult = await prisma.product.updateMany({
        where: { id: randomProduct.id, quantity: { gte: actualSaleQty } },
        data: { quantity: { decrement: actualSaleQty } }
      });
      if (saleResult.count === 0) return;

      await prisma.stockMovement.create({
        data: {
          productId: randomProduct.id,
          warehouseId: randomProduct.warehouseId,
          type: 'SALE',
          quantity: actualSaleQty,
          unitPrice: pricePerItem,
          totalAmount: totalProfit,
          lotNumber: randomProduct.lotNumber,
          expiryDate: randomProduct.expiryDate,
          reference: `AUTO-SALE-${Date.now().toString().slice(-5)}`,
          notes: `${randomProduct.warehouse.name} otomatik satış simülasyonu`,
          performedBy: 'sistem'
        }
      });
      
      await prisma.auditLog.create({
        data: {
          action: 'SATIS_YAPILDI',
          details: `${randomProduct.warehouse.name} deposundan ${actualSaleQty} adet ${randomProduct.name} satıldı. Kazanç: ₺${totalProfit.toLocaleString('tr-TR')}`
        }
      });
      
      io.emit('new_sale', { 
        message: `${randomProduct.warehouse.name} deposundan ${actualSaleQty} adet ${randomProduct.name} satıldı!`, 
        profit: totalProfit 
      });
      io.emit('data_changed');
    }
  } catch (error) {
    console.error("Satış simülatörü hatası:", error.message);
  } finally {
    isSalesRunning = false;
  }
}, 1000);

// Otomatik müşteri satışı ve drone kuyruğu
const automationState = { autoSales: true, autoDispatch: true, autoTruckDispatch: true, autoIncidents: true, autoProcurement: true, lastSaleAt: null, salesToday: 0 };
const automatedOrderNumbers = new Set();
let isAutomatedSaleRunning = false;
let isDroneDispatchRunning = false;
let lastAutomatedSaleAttemptAt = 0;
const dispatchingDroneOrderIds = new Set();
const getAutomationState = () => ({ ...automationState });

async function createAutomatedCustomerOrder({ customer, warehouse, product, quantity }) {
  const totalWeight = Number(((product.weight || 2) * quantity).toFixed(1));
  // Drone'a (doğrudan ya da aktarma merkezi üzerinden) uygun olmayan ağır siparişler, elle girilenler gibi
  // 'BEKLIYOR' olarak açılır ve Sipariş akışından kamyonla ilerler; aksi halde hiçbir araç onları almaz.
  const droneEligible = totalWeight <= DRONE_MAX_PAYLOAD_KG && !product.requiresCold;
  const orderNumber = `ORD-2026-${Date.now().toString().slice(-9)}`;
  const items = [{ productId: product.id, sku: product.sku, name: product.name, quantity, weight: product.weight || 2, requiresCold: Boolean(product.requiresCold), lotNumber: product.lotNumber || 'LOT-FEFO-01', warehouseId: warehouse.id, warehouseName: warehouse.name }];
  return prisma.$transaction(async tx => {
    const stock = await tx.product.updateMany({ where: { id: product.id, quantity: { gte: quantity } }, data: { quantity: { decrement: quantity } } });
    if (!stock.count) return null;
    const simAt = simNow();
    const promisedSimAt = promiseFor({ customer, source: warehouse, totalWeight, itemsJson: JSON.stringify(items) }, null, simAt);
    const order = await tx.customerOrder.create({ data: { orderNumber, customerId: customer.id, status: droneEligible ? 'DAGITIMDA' : 'BEKLIYOR', workflowStage: droneEligible ? 'VRP_DAGITIM' : 'SIPARIS_ALINDI', totalWeight, itemsJson: JSON.stringify(items), barcodeCode: `SKU-${orderNumber}`, promisedAt: new Date(Date.now() + 6 * 3600 * 1000), simAt, promisedSimAt }, include: { customer: true } });
    await tx.stockMovement.create({ data: { productId: product.id, warehouseId: warehouse.id, type: 'OUT', quantity, unitPrice: product.unitPrice || 150, totalAmount: quantity * (product.unitPrice || 150), lotNumber: product.lotNumber, expiryDate: product.expiryDate, reference: orderNumber, notes: `${customer.name} otomatik siparişi`, performedBy: 'sistem' } });
    await tx.auditLog.create({ data: { action: 'YENI_MUSTERI_SIPARISI', details: `${customer.name} için ${orderNumber} otomatik siparişi oluşturuldu (${quantity} adet ${product.name}, ${totalWeight} kg).` } });
    automatedOrderNumbers.add(order.orderNumber);
    return order;
  });
}

// Yeni satış ve sabah kuyruğu aynı sırayla kaynak, alternatif stok ve aktarma dener.
async function dispatchDroneOrder(order, source) {
  if (order.status !== 'DAGITIMDA' || !isDeliveryHour() || dispatchingDroneOrderIds.has(order.id)) return null;
  dispatchingDroneOrderIds.add(order.id);
  try {
    // Aktarması tamamlanan sipariş yalnızca dispatchWaitingHubOrders tarafından alınır.
    const existing = await prisma.delivery.findFirst({
      where: { orderId: order.id, status: { in: ['Yolda', 'Sırada', 'Tamamlandı'] } }, select: { id: true }
    });
    if (existing) return null;
    const nearby = isDroneSuitableFrom(order, source);
    let mission = nearby ? await tryLaunchDroneDelivery(order, source) : null;
    const sku = truckOrderItems(order)[0]?.sku;
    if (!mission && sku) {
      const stock = await prisma.product.findMany({ where: { sku, quantity: { gt: 0 } }, include: { warehouse: true } });
      for (const { warehouse } of stock) {
        if (warehouse.id === source.id || !isDroneSuitableFrom(order, warehouse)) continue;
        const promisedSimAt = !nearby && order.simAt ? promiseFor(order, 'DRONE', order.simAt) : order.promisedSimAt;
        mission = await tryLaunchDroneDelivery(order, warehouse, promisedSimAt);
        if (mission) break;
      }
    }
    if (!mission && !nearby) mission = await tryLaunchHubDelivery(order, source);
    const where = { id: order.id, assignedVehicleId: null, status: 'DAGITIMDA' };
    if (mission) {
      await prisma.customerOrder.updateMany({ where, data: { assignedVehicleId: mission.drone?.id ?? mission.vehicle.id } });
      if (mission.drone) io.emit('drone_assigned', { vehiclePlate: mission.drone.plate, orderNumber: order.orderNumber, customerName: order.customer.name });
    } else if (!nearby && isDeliveryHour()) {
      await prisma.customerOrder.updateMany({ where, data: { status: 'BEKLIYOR', workflowStage: 'SIPARIS_ALINDI', promisedSimAt: order.simAt ? promiseFor(order, 'TRUCK', order.simAt) : order.promisedSimAt } });
      order.status = 'BEKLIYOR';
    } else return null;
    io.emit('data_changed');
    return mission;
  } finally { dispatchingDroneOrderIds.delete(order.id); }
}

async function runAutomaticSale() {
  if (!automationState.autoSales || simulationSpeed === 0 || isAutomatedSaleRunning) return;
  if (simNow().getTime() - lastAutomatedSaleAttemptAt < AUTO_SALE_EVERY_SIM_MIN * 60000) return;
  lastAutomatedSaleAttemptAt = simNow().getTime();
  isAutomatedSaleRunning = true;
  try {
    const [customers, products] = await Promise.all([prisma.customer.findMany(), prisma.product.findMany({ where: { quantity: { gt: 0 } }, include: { warehouse: true } })]);
    const pool = products.flatMap(product => customers.map(customer => ({ customer, product })));
    if (!pool.length) return;
    const selected = pool[Math.floor(Math.random() * pool.length)];
    const maxByWeight = Math.max(1, Math.floor(40 / (selected.product.weight || 2)));
    const quantity = Math.max(1, Math.min(Math.floor(Math.random() * 3) + 1, maxByWeight, selected.product.quantity));
    const product = pickNearestSource(products.filter(p => p.sku === selected.product.sku), selected.customer, quantity, calculateHaversineDistance);
    if (!product) return;
    const order = await createAutomatedCustomerOrder({ customer: selected.customer, product, warehouse: product.warehouse, quantity });
    if (!order) return;
    await customerNotification(order, 'SIPARIS_ALINDI', `${order.orderNumber} siparişiniz alındı.`);
    const mission = await dispatchDroneOrder(order, product.warehouse);
    automationState.lastSaleAt = new Date().toISOString(); automationState.salesToday += 1;
    io.emit('auto_sale', { orderNumber: order.orderNumber, customerName: order.customer.name, totalWeight: order.totalWeight, channel: mission?.drone ? 'drone' : mission?.hub ? 'aktarma' : order.status === 'BEKLIYOR' ? 'kamyon' : null });
    io.emit('data_changed');
  } catch (error) { console.error('Otomatik satış hatası:', error.message); } finally { isAutomatedSaleRunning = false; }
}
const autoReturnEvaluated = new Set();
async function runAutomaticReturns() {
  if (!automationState.autoSales || simulationSpeed === 0) return;
  const since = new Date(simNow().getTime() - 24 * 3600000);
  const deliveries = await prisma.delivery.findMany({ where: { customerId: { not: null }, arrivedSimAt: { gte: since }, status: 'Tamamlandı', orderId: { not: null } }, select: { orderId: true } });
  for (const id of [...new Set(deliveries.map(d => d.orderId))]) {
    if (autoReturnEvaluated.has(id)) continue; autoReturnEvaluated.add(id);
    if (Math.random() > 0.05 || await prisma.returnRequest.findFirst({ where: { orderId: id, status: { not: 'IPTAL' } } })) continue;
    const order = await prisma.customerOrder.findUnique({ where: { id }, include: { customer: true } }); if (!order) continue;
    let items = []; try { items = JSON.parse(order.itemsJson || '[]'); } catch {} const warehouseId = Number(items[0]?.warehouseId); if (!warehouseId) continue;
    const rr = await prisma.returnRequest.create({ data: { returnNumber: `RET-2026-${String(Date.now()).slice(-6)}`, orderId: id, customerId: order.customerId, warehouseId, itemsJson: JSON.stringify(items), totalWeight: order.totalWeight, reason: ['Hasarlı ürün', 'Yanlış ürün', 'Eksik parça', 'Müşteri vazgeçti'][Math.floor(Math.random() * 4)], isAuto: true, simAt: simNow() } });
    await prisma.auditLog.create({ data: { action: 'IADE_TALEBI', details: `${rr.returnNumber} otomatik iade talebi açıldı.` } });
  }
}
setInterval(runAutomaticSale, 1000);
setInterval(() => runAutomaticReturns().catch(error => console.error('Otomatik iade hatası:', error.message)), 5000);

async function dispatchWaitingDroneOrders() {
  if (!isDeliveryHour() || !automationState.autoDispatch || simulationSpeed === 0 || isDroneDispatchRunning) return;
  isDroneDispatchRunning = true;
  try {
    const orders = await prisma.customerOrder.findMany({ where: { status: 'DAGITIMDA', assignedVehicleId: null }, include: { customer: true }, orderBy: { createdAt: 'asc' } });
    for (const order of orders) {
      if (!isDeliveryHour()) break;
      const sourceId = orderSourceId(order);
      if (!sourceId || orderRequiresCold(order) || order.totalWeight > DRONE_MAX_PAYLOAD_KG) continue;
      const source = await prisma.warehouse.findUnique({ where: { id: sourceId } });
      if (source) await dispatchDroneOrder(order, source);
    }
  } catch (error) { console.error('Drone dağıtıcı hatası:', error.message); } finally { isDroneDispatchRunning = false; }
}
setInterval(dispatchWaitingDroneOrders, 5000);
setInterval(dispatchTruckDeliveries, 3000);

// 2. YAPAY ZEKA OTONOM TRANSFER YÖNETİCİSİ (Akıllı Stok Dengeleme & Kısmi İkmal Algoritması)
async function runAutonomousBalancing() {
  const warehouses = await prisma.warehouse.findMany({ include: { products: true } });
  const vehicles = await prisma.vehicle.findMany({ where: { status: 'Boşta', type: { not: 'DRONE' } } });
  if (vehicles.length === 0) return { status: 'NO_VEHICLES', message: 'Boşta araç bulunamadı.' };

  const actions = [];

  for (const targetWh of warehouses) {
    for (const p of targetWh.products) {
      if (p.quantity <= p.minQuantity) {
        // 1. Zaten bu depoya bu SKU için yolda olan bir sevkiyat var mı kontrol et
        const activeDeliveries = await prisma.delivery.findMany({
          where: { warehouseId: targetWh.id, status: 'Yolda' }
        });
        
        let inTransitQty = 0;
        for (const del of activeDeliveries) {
          if (del.productId) {
            const delProd = await prisma.product.findUnique({ where: { id: del.productId } });
            if (delProd && delProd.sku === p.sku) {
              inTransitQty += (del.quantity || 0);
            }
          }
        }

        // Eğer yoldaki ürünlerle stok emniyet seviyesini aşıyorsa mükerrer transfer açma
        if (p.quantity + inTransitQty > p.minQuantity) {
          continue;
        }

        // 2. İhtiyaç miktarını hesapla
        let neededAmount = (p.minQuantity * 2) - (p.quantity + inTransitQty);

        // Python AI tahmin servisinden talep tahmini al
        try {
          const aiRes = await fetch('http://localhost:8000/tahmin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ gecmis_ay_satis: Math.floor(p.minQuantity * 1.5), kampanya_var_mi: 1, mevsim_etkisi: 1.2 }),
            signal: AbortSignal.timeout(2000)
          });
          if (aiRes.ok) {
            const aiData = await aiRes.json();
            if (aiData.tahmin_edilen_ihtiyac > (p.quantity + inTransitQty)) {
              neededAmount = aiData.tahmin_edilen_ihtiyac - (p.quantity + inTransitQty);
            }
          }
        } catch (err) {}

        if (neededAmount <= 0) continue;

        // 3. Kaynak depo adaylarını belirle:
        // Kendi emniyet stoğu (minQuantity) üzerinde pozitif fazlalığı (surplus) olan depolar
        const candidateSources = [];
        for (const w of warehouses) {
          if (w.id === targetWh.id) continue;
          const sp = w.products.find(item => item.sku === p.sku);
          if (sp && sp.quantity > sp.minQuantity) {
            const surplus = sp.quantity - sp.minQuantity;
            candidateSources.push({
              warehouse: w,
              product: sp,
              surplus: surplus
            });
          }
        }

        if (candidateSources.length === 0) continue;

        // En yüksek stok fazlası olan depoyu seç (Bursa vb.)
        candidateSources.sort((a, b) => b.surplus - a.surplus);
        const bestCandidate = candidateSources[0];
        const sourceWh = bestCandidate.warehouse;
        const sourceProduct = bestCandidate.product;

        // 4. Boşta olan aracı bul ve kapasite limitini uygula
        // Soğuk zincir kaynak ürüne göre belirlenir (hedef depodaki kayıt eski olabilir)
        const needsCold = sourceProduct.requiresCold || p.requiresCold;
        const estimatedTripHours = calculateHaversineDistance(sourceWh.latitude, sourceWh.longitude, targetWh.latitude, targetWh.longitude) / TRUCK_AVG_SPEED_KMH;
        const idleVehicle = vehicles
          .filter(v => isTruck(v) && v.status === 'Boşta' && (!needsCold || v.refrigerated))
          .sort((a, b) => {
            const aRemaining = DRIVER_MAX_DAILY_H - Number(a.drivingHours || 0);
            const bRemaining = DRIVER_MAX_DAILY_H - Number(b.drivingHours || 0);
            return Number(bRemaining >= estimatedTripHours) - Number(aRemaining >= estimatedTripHours) || bRemaining - aRemaining;
          })[0];
        if (!idleVehicle || !await hasSpareTruck()) break; // Boş araç bitti ya da kalanlar müşteri dağıtımına ayrıldı

        const unitWeight = sourceProduct.weight || 2.0;
        const vehicleMaxUnits = Math.floor((idleVehicle.capacity || 5000.0) / unitWeight);

        // Kısmi İkmal (Partial Balancing): İhtiyaç, kaynak deponun emniyet stoğu fazlası ve araç kapasitesinin en küçüğü
        const transferAmount = Math.min(neededAmount, bestCandidate.surplus, vehicleMaxUnits);

        if (transferAmount <= 0) continue;

        // 5. Transferi başlat; kayıt ve bildirim yalnızca başarılı olursa
        await executeTransfer({
          fromWarehouseId: sourceWh.id,
          toWarehouseId: targetWh.id,
          productId: sourceProduct.id,
          quantity: transferAmount,
          vehicleId: idleVehicle.id
        });

        await prisma.auditLog.create({
          data: {
            action: 'YZ_OTONOM_EMIR',
            details: `🤖 Yapay Zeka, ${targetWh.name} deposunda ${p.name} eksikliği öngördü (Hedef İhtiyaç: ${neededAmount})! ${sourceWh.name} deposunun emniyet payı (${sourceProduct.minQuantity} adet) korunarak elde bulunan ${transferAmount} adet ürün ${idleVehicle.plate} plakalı araca yüklendi ve otonom transfer başlatıldı.`
          }
        });

        io.emit('transfer_completed', {
          message: `🤖 YZ Otonom Karar: ${targetWh.name} deposundaki kritik ${p.name} eksiği için ${sourceWh.name} deposundan ${transferAmount} adet transfer yola çıktı!`
        });


        idleVehicle.status = 'Transferde';
        actions.push({
          product: p.name,
          sku: p.sku,
          from: sourceWh.name,
          to: targetWh.name,
          amount: transferAmount,
          vehiclePlate: idleVehicle.plate
        });
      }
    }
  }

  return { success: true, transfersInitiated: actions };
}

// Otonom Dengelemeyi Manuel / Dashboard'dan Tetikleme Uç Noktası (Yönetici Yetkili)
app.post('/api/ai/trigger-auto-transfer', authenticateToken, authorizeAdmin, async (req, res) => {
  try {
    const result = await runAutonomousBalancing();
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

let isAutomaticProcurementRunning = false;
let autoPoSequence = 0;
async function runAutomaticProcurement() {
  if (!automationState.autoProcurement || simulationSpeed === 0 || isAutomaticProcurementRunning) return;
  isAutomaticProcurementRunning = true;
  try {
    const now = new Date();
    const [products, suppliers] = await Promise.all([
      prisma.product.findMany({ include: { warehouse: true } }),
      prisma.supplier.findMany()
    ]);
    if (!suppliers.length) return;
    const bySku = new Map();
    products.forEach(p => { if (!bySku.has(p.sku)) bySku.set(p.sku, []); bySku.get(p.sku).push(p); });
    for (const p of products) {
      if (p.quantity > p.minQuantity) continue;
      const skuProducts = bySku.get(p.sku) || [];
      if (skuProducts.some(other => other.warehouseId !== p.warehouseId && other.quantity > other.minQuantity)) continue;
      const open = await prisma.purchaseOrder.findFirst({ where: { productId: p.id, warehouseId: p.warehouseId, status: { in: ['BEKLIYOR', 'ONAYLANDI'] } } });
      if (open) continue;
      let forecast = null;
      try {
        const aiRes = await fetch('http://localhost:8000/tahmin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gecmis_ay_satis: Math.floor(p.minQuantity * 1.5), kampanya_var_mi: 1, mevsim_etkisi: 1.2 }), signal: AbortSignal.timeout(2000) });
        if (aiRes.ok) forecast = Number((await aiRes.json()).tahmin_edilen_ihtiyac);
      } catch {}
      const quantity = Math.max(p.minQuantity, forecast > 0 ? Math.ceil(forecast - p.quantity) : p.minQuantity * 2 - p.quantity);
      // Önce ürünün kategorisini sağlayan tedarikçiler; hiçbiri yoksa tümü arasından seç.
      const category = (p.category || '').toLocaleLowerCase('tr-TR');
      const matching = suppliers.filter(sp => (sp.categories || '').split(',').some(c => c.trim().toLocaleLowerCase('tr-TR') === category));
      const supplier = (matching.length ? matching : suppliers).slice().sort((a, b) => Number(b.reliability || 0) - Number(a.reliability || 0) || Number(a.leadTimeDays || 0) - Number(b.leadTimeDays || 0))[0];
      const day = now.toISOString().slice(0, 10).replace(/-/g, '');
      const existingAutoCount = await prisma.purchaseOrder.count({ where: { poNumber: { startsWith: `PO-AUTO-${day}-` } } });
      autoPoSequence = Math.max(autoPoSequence + 1, existingAutoCount + 1) % 10000;
      const poNumber = `PO-AUTO-${day}-${String(autoPoSequence).padStart(4, '0')}`;
      const unitCost = Number((Number(p.unitPrice || 100) * 0.6).toFixed(2));
      const expectedDate = new Date(Date.now() + ((Number(supplier.leadTimeDays) || 2) * 2 * 60 * 1000) / Math.max(1, simulationSpeed));
      const po = await prisma.purchaseOrder.create({ data: { poNumber, supplierId: supplier.id, warehouseId: p.warehouseId, productId: p.id, quantity, unitCost, totalCost: Math.round(quantity * unitCost), status: 'ONAYLANDI', lotNumber: `LOT-AUTO-${day}-${p.id}`, expiryDate: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000), expectedDate }, include: { supplier: true, warehouse: true, product: true } });
      await prisma.auditLog.create({ data: { action: 'OTOMATIK_TEDARIK', details: `${po.poNumber} ile ${po.warehouse.name} deposuna ${quantity} adet ${po.product.name} siparişi açıldı.` } });
      io.emit('auto_purchase', { poNumber, supplierName: supplier.name, productName: p.name, warehouseName: p.warehouse.name, quantity });
      io.emit('data_changed');
    }
    const due = await prisma.purchaseOrder.findMany({ where: { poNumber: { startsWith: 'PO-AUTO-' }, status: { in: ['BEKLIYOR', 'ONAYLANDI'] }, expectedDate: { lte: new Date() } } });
    for (const po of due) { await receivePurchaseOrder(prisma, po.id, 'sistem'); io.emit('data_changed'); }
  } catch (error) { console.error('Otomatik tedarik hatası:', error.message); } finally { isAutomaticProcurementRunning = false; }
}
// Otomatik tedarik artık replenishment.js modülünde (talebe göre yeniden sipariş noktası).

let isAutonomousRunning = false;
setInterval(async () => {
  if (isAutonomousRunning) return;
  isAutonomousRunning = true;
  try {
    await runAutonomousBalancing();
  } catch (error) {
    console.error("Otonom Transfer Hatası:", error.message);
  } finally {
    isAutonomousRunning = false;
  }
}, 30000);

// 3. OTONOM ARAÇ HAREKET WORKER'I (Yarış Koşulları Korumalı)
// simulationSpeed: 0 = duraklatıldı, 1/5/20 = her saniyede atılan adım çarpanı
let isWorkerRunning = false;
setInterval(async () => {
  if (isWorkerRunning || simulationSpeed === 0 || simClockMs == null) return;
  isWorkerRunning = true;
  try {
    simClockMs += simHoursPerTick() * 3600000;
    io.emit('sim_clock', simClockPayload());
    persistSimClock();
    await dispatchWaitingHubOrders();

    const allDrones = await prisma.vehicle.findMany({ where: { type: 'DRONE' }, select: { id: true, status: true } });
    let batteryChanged = false;
    for (const drone of allDrones) {
      const state = getDroneBattery(drone.id);
      if (drone.status === 'Boşta' && state.batteryPct < 100) {
        const before = state.batteryPct;
        state.batteryPct = Math.min(100, state.batteryPct + 100 * simHoursPerTick() / DRONE_FULL_CHARGE_H);
        state.charging = state.batteryPct < 100;
        batteryChanged = batteryChanged || Math.floor(before) !== Math.floor(state.batteryPct);
      } else state.charging = false;
    }
    if (batteryChanged) emitDroneBattery();

    const activeDeliveries = await prisma.delivery.findMany({ 
      where: { status: { in: ['Yolda', 'Sırada'] } },
      include: { vehicle: true, warehouse: true, product: true }
    });
    await incidents.resolveRescues(activeDeliveries);
    await updateColdChain(activeDeliveries);

    for (const delivery of activeDeliveries.filter(d => d.status === 'Yolda')) {
      if (!delivery.routeJson) continue;
      const coordinates = JSON.parse(delivery.routeJson);
      const truck = isTruck(delivery.vehicle);
      if (truck && await incidents.maybeTrigger(delivery, activeDeliveries)) continue;
      // Tüm araçlar türlerinin ortalama hızıyla simülasyon saatine göre ilerler; tikte bir adımdan az yol küsurat olarak birikir
      const speedKmh = VEHICLE_SPEED_KMH[delivery.vehicle.type] || TRUCK_AVG_SPEED_KMH;
      let stepAdvance = Number(delivery.totalSteps || 0);
      if (truck && delivery.vehicle.restType === 'OLAY') stepAdvance = 0;
      else if (Number(delivery.distanceKm) > 0) {
        const exact = Number(delivery.totalSteps || 0) * speedKmh * simHoursPerTick() / Number(delivery.distanceKm) + (stepRemainder.get(delivery.id) || 0);
        stepAdvance = Math.floor(exact);
        stepRemainder.set(delivery.id, exact - stepAdvance);
      }
      let currentPointIndex = delivery.currentStep + stepAdvance;

      if (currentPointIndex >= delivery.totalSteps) {
        currentPointIndex = delivery.totalSteps;
      }


      const driverState = truck ? (driverRuntime.get(delivery.vehicle.id) || { idleH: 0 }) : null;
      if (truck) { driverState.idleH = 0; driverRuntime.set(delivery.vehicle.id, driverState); }
      const tripHours = truck ? Number(delivery.distanceKm || 0) / TRUCK_AVG_SPEED_KMH : 0;
      const totalSteps = Math.max(1, Number(delivery.totalSteps || 0));
      const hoursPerTick = truck
        ? simHoursPerTick()
        : 0;
      if (truck) {
        if (delivery.vehicle.restType) {
          const remaining = Number(driverState.restRemainingH ?? delivery.vehicle.restRemainingH ?? 0) - hoursPerTick;
          if (remaining <= 1e-9) {
            await finishDriverRest(delivery.vehicle, true);
            driverState.restRemainingH = 0;
          } else {
            delivery.vehicle.restRemainingH = remaining;
            driverState.restRemainingH = remaining;
            const lastPersist = driverLastPersistAt.get(delivery.vehicle.id) || 0;
            if (Date.now() - lastPersist >= 5000) {
              await prisma.vehicle.update({ where: { id: delivery.vehicle.id }, data: { restRemainingH: remaining } });
              driverLastPersistAt.set(delivery.vehicle.id, Date.now());
            }
            io.emit('location_updated', { id: delivery.vehicle.id, latitude: delivery.vehicle.latitude, longitude: delivery.vehicle.longitude, status: delivery.vehicle.status });
            continue;
          }
        }
        if (!delivery.vehicle.restType && Number(delivery.vehicle.drivingHours || 0) >= DRIVER_MAX_DAILY_H) {
          await startDriverRest(delivery.vehicle, 'GUNLUK', DRIVER_DAILY_REST_H, true);
          continue;
        }
        if (!delivery.vehicle.restType && Number(delivery.vehicle.continuousHours || 0) >= DRIVER_MAX_CONTINUOUS_H) {
          await startDriverRest(delivery.vehicle, 'MOLA', DRIVER_BREAK_H, true);
          continue;
        }
        if (!delivery.vehicle.restType && Number(delivery.vehicle.fuelLiters || 0) < Number(delivery.vehicle.tankCapacityL || 600) * TRUCK_REFUEL_THRESHOLD) {
          await startDriverRest(delivery.vehicle, 'YAKIT', TRUCK_REFUEL_H, true);
          continue;
        }
        const advanced = Math.max(0, currentPointIndex - Number(delivery.currentStep || 0));
        if (advanced > 0) {
          delivery.vehicle.drivingHours = Number(delivery.vehicle.drivingHours || 0) + tripHours * advanced / totalSteps;
          delivery.vehicle.continuousHours = Number(delivery.vehicle.continuousHours || 0) + tripHours * advanced / totalSteps;
          delivery.vehicle.fuelLiters = Math.max(0, Number(delivery.vehicle.fuelLiters || 0) - Number(delivery.distanceKm || 0) * advanced / totalSteps * TRUCK_FUEL_L_PER_KM);
          // Araç her tikte veritabanından yeniden okunduğu için artış her tikte yazılmalı; konum da aynı yazımla kaydedilir.
          const [lng, lat] = coordinates[Math.min(currentPointIndex, coordinates.length - 1)];
          await prisma.vehicle.update({ where: { id: delivery.vehicle.id }, data: { drivingHours: delivery.vehicle.drivingHours, continuousHours: delivery.vehicle.continuousHours, fuelLiters: delivery.vehicle.fuelLiters, latitude: lat, longitude: lng } });
          if (delivery.vehicle.drivingHours >= DRIVER_MAX_DAILY_H) await startDriverRest(delivery.vehicle, 'GUNLUK', DRIVER_DAILY_REST_H, true);
          else if (delivery.vehicle.continuousHours >= DRIVER_MAX_CONTINUOUS_H) await startDriverRest(delivery.vehicle, 'MOLA', DRIVER_BREAK_H, true);
        }
      }

      const currentLng = coordinates[currentPointIndex][0];
      const currentLat = coordinates[currentPointIndex][1];

      if (delivery.vehicle.type === 'DRONE') {
        // Rezervasyon yoksa (ör. sunucu uçuş sırasında yeniden başladı) başlangıç bataryasını, uçulan kısmın
        // tüketimini geri ekleyerek bul; aksi halde o kısım ikinci kez düşülür.
        const requiredBattery = droneMissionConsumption((delivery.distanceKm || 0) / 2);
        const reservation = droneBatteryReservations.get(delivery.vehicle.id) || {
          deliveryId: delivery.id,
          requiredBattery,
          startBattery: Math.min(100, getDroneBattery(delivery.vehicle.id).batteryPct + requiredBattery * (delivery.currentStep / Math.max(1, delivery.totalSteps)))
        };
        droneBatteryReservations.set(delivery.vehicle.id, reservation);
        const state = getDroneBattery(delivery.vehicle.id);
        state.charging = false;
        state.batteryPct = Math.max(0, reservation.startBattery - reservation.requiredBattery * (currentPointIndex / Math.max(1, delivery.totalSteps)));
        emitDroneBattery();
      }

      // Akıllı Geofencing
      if (!delivery.customerId && currentPointIndex >= delivery.totalSteps * 0.85 && delivery.currentStep < delivery.totalSteps * 0.85) {
        io.emit('proximity_alert', { vehiclePlate: delivery.vehicle.plate, targetWarehouse: delivery.warehouse.name });
        await prisma.auditLog.create({
          data: { action: 'GEOFENCE_UYARI', details: `📍 ${delivery.vehicle.plate} plakalı araç ${delivery.warehouse.name} hedefine çok yaklaştı.` }
        });
        io.emit('data_changed');
      }

      // Drone teslimatı: rotanın yarısı müşteri noktasıdır; orada paket bırakılır ve sipariş teslim edilmiş sayılır
      const dropIndex = Math.floor(delivery.totalSteps / 2);
      if (delivery.vehicle.type === 'DRONE' && currentPointIndex >= dropIndex && delivery.currentStep < dropIndex) {
        const order = await prisma.customerOrder.findFirst({
          where: { assignedVehicleId: delivery.vehicle.id, status: 'DAGITIMDA' },
          orderBy: { id: 'desc' },
          include: { customer: true }
        });
        if (order) {
          const droppedAt = simNow();
          await prisma.$transaction([
            prisma.customerOrder.update({
              where: { id: order.id },
              data: { status: 'TESLIM_EDILDI', workflowStage: 'POD_TESLIM_EDILDI', recipientName: 'Drone teslimatı (temassız)', deliveredAt: new Date(), deliveredSimAt: droppedAt }
            }),
            prisma.delivery.update({ where: { id: delivery.id }, data: { arrivedSimAt: droppedAt } })
          ]);
          delivery.arrivedSimAt = droppedAt;
          await prisma.auditLog.create({
            data: { action: 'DRONE_TESLIMAT', details: `🚁 ${delivery.vehicle.plate}, ${order.orderNumber || '#' + order.id} siparişini ${order.customer.name} noktasına bıraktı.` }
          });
          await customerNotification(order, 'TESLIM_EDILDI', `${order.orderNumber} siparişiniz ${formatSimTime(simNow())}'de teslim edildi.`);
          io.emit('drone_dropped', { vehiclePlate: delivery.vehicle.plate, customerName: order.customer.name, orderNumber: order.orderNumber });
          io.emit('data_changed');
        } else {
          // Siparişsiz (demo) uçuş: bırakma noktasına en yakın müşteriyi bildir ki arayüzde görünsün
          const customers = await prisma.customer.findMany();
          const nearest = customers
            .map(c => ({ c, km: calculateHaversineDistance(currentLat, currentLng, c.latitude, c.longitude) }))
            .sort((a, b) => a.km - b.km)[0];
          await prisma.auditLog.create({
            data: { action: 'DRONE_TESLIMAT', details: `${delivery.vehicle.plate}, demo paketini ${nearest ? nearest.c.name : 'teslimat'} noktasına bıraktı.` }
          });
          io.emit('drone_dropped', { vehiclePlate: delivery.vehicle.plate, customerName: nearest ? nearest.c.name : 'Teslimat noktası', orderNumber: null });
        }
      }

      // Bu tikte adım atılmadıysa (yavaş hızda küsurat birikiyor) konum yayını ve yazımı gerekmez
      const moved = currentPointIndex !== Number(delivery.currentStep || 0);
      if (!moved && currentPointIndex < delivery.totalSteps) continue;
      const currentWeatherData = await getWeather(currentLat, currentLng);

      io.emit('location_updated', {
        id: delivery.vehicle.id,
        latitude: currentLat,
        longitude: currentLng,
        status: 'Transferde',
        weather: currentWeatherData
      });
      // Konum veritabanına da yazılır: sayfalar /api/vehicles ile yenilendiğinde araç çıkış noktasına sıçramasın (kamyonda yukarıda yazıldı)
      if (!truck) await prisma.vehicle.update({ where: { id: delivery.vehicle.id }, data: { latitude: currentLat, longitude: currentLng } });

      if (currentPointIndex >= delivery.totalSteps) {
        if (truck && delivery.customerId) {
          const window = deliveryWindow(delivery);
          const now = simNow();
          const readyAt = nextWindowTime(now, window);
          const waitKey = String(delivery.id);
          if (!readyAt || readyAt > now) {
            if (moved) await prisma.delivery.update({ where: { id: delivery.id }, data: { currentStep: currentPointIndex } });
            if (!windowWaitAudits.has(waitKey)) {
              const customer = await prisma.customer.findUnique({ where: { id: delivery.customerId }, select: { name: true } });
              const reason = readyAt ? `Teslimat için ${simStampLabel(readyAt)} bekleniyor.` : 'Müşteri saatleri 09:00–18:00 ile kesişmiyor.';
              await prisma.auditLog.create({ data: { action: 'MUSTERI_SAATI_BEKLENIYOR', details: `${delivery.vehicle.plate}, ${customer?.name || 'müşteri'}: ${reason}` } });
              windowWaitAudits.add(waitKey);
              await customerNotification({ id: delivery.orderId, customer }, 'MUSTERI_SAATI_BEKLENIYOR', reason);
            }
            continue;
          }
          windowWaitAudits.delete(waitKey);
        }
        if (delivery.vehicle.type === 'DRONE') {
          const reservation = droneBatteryReservations.get(delivery.vehicle.id);
          if (reservation) getDroneBattery(delivery.vehicle.id).batteryPct = Math.max(0, reservation.startBattery - reservation.requiredBattery);
          droneBatteryReservations.delete(delivery.vehicle.id);
          getDroneBattery(delivery.vehicle.id).charging = false;
          await persistDroneBatteries([delivery.vehicle.id]);
          emitDroneBattery(true);
        }
        if (delivery.vehicle.plate === '34 ABC 123' && !delivery.vehicle.maintenanceAfterTrip) {
          // Bolu hattı ana transfer aracı: Kesintisiz canlı simülasyon için rotayı tersine çevirip sürekli hareket halinde tut
          const reversedCoords = [...coordinates].reverse();
          await prisma.delivery.update({
            where: { id: delivery.id },
            data: { 
              currentStep: 0,
              routeJson: JSON.stringify(reversedCoords)
            }
          });
          const routeLatLons = reversedCoords.map(c => [c[1], c[0]]);
          io.emit('route_started', { vehicleId: delivery.vehicle.id, route: routeLatLons, isFlight: false });
          continue;
        }

        // Teslimat bitti: Atomik Transaction ile teslimatı kapat, aracı boşa çıkar (ya da duraklı seferde sonraki etaba geçir), hedef stoğu artır ve StockMovement kaydet
        let nextLeg = null;
        let truckCustomerDrop = null;
        let pickupPoint = null;
        await prisma.$transaction(async (tx) => {
          const completed = await tx.delivery.updateMany({
            where: { id: delivery.id, status: 'Yolda' },
            data: {
              status: 'Tamamlandı',
              currentStep: currentPointIndex,
              arrivedAt: new Date(),
              arrivedSimAt: delivery.arrivedSimAt ?? simNow(),
              deliveredQty: delivery.quantity || 0
            }
          });

          if (completed.count === 0) return;

          // Aktarma merkezi seferi: sipariş merkeze ulaştı, araç atamasını boşalt ki drone'a aktarılsın
          if (delivery.returnRequestId) {
            pickupPoint = await tx.customer.findUnique({ where: { id: delivery.customerId }, select: { latitude: true, longitude: true } });
            await tx.returnRequest.updateMany({ where: { id: delivery.returnRequestId, status: 'PLANLANDI' }, data: { status: 'ARACTA', vehicleId: delivery.vehicle.id, pickedUpAt: simNow() } });
            await tx.auditLog.create({ data: { action: 'IADE_ALINDI', details: `${delivery.vehicle.plate} iade alımını tamamladı.` } });
          } else if (delivery.customerId && delivery.vehicle.type === 'TRUCK') {
            const customer = await tx.customer.findUnique({ where: { id: delivery.customerId } });
            const order = await tx.customerOrder.findUnique({ where: { id: delivery.orderId } });
            if (customer && order) {
              // Sürücü kapıda imza aldıysa sipariş zaten kapanmıştır; kaydını ezme
              const closed = await tx.customerOrder.updateMany({ where: { id: order.id, status: { not: 'TESLIM_EDILDI' } }, data: { status: 'TESLIM_EDILDI', workflowStage: 'POD_TESLIM_EDILDI', deliveredAt: new Date(), isInFull: true, recipientName: customer.name } });
              truckCustomerDrop = { alreadySigned: !closed.count, orderNumber: order.orderNumber, customerName: customer.name, latitude: customer.latitude, longitude: customer.longitude };
              await tx.auditLog.create({ data: { action: 'KAMYON_TESLIMAT', details: `${delivery.vehicle.plate}, ${order.orderNumber || '#' + order.id} siparişini ${customer.name} noktasına teslim etti.` } });
            }
          } else if (delivery.orderId) {
            await tx.customerOrder.updateMany({
              where: { id: delivery.orderId, status: 'DAGITIMDA' },
              data: { assignedVehicleId: null }
            });
          }

          nextLeg = await tx.delivery.findFirst({
            where: { vehicleId: delivery.vehicle.id, status: 'Sırada' },
            orderBy: { id: 'asc' },
            include: { warehouse: true }
          });
          if (nextLeg) {
            await tx.delivery.update({
              where: { id: nextLeg.id },
              data: { status: 'Yolda', departedAt: new Date() }
            });
          }

          const needsService = delivery.vehicle.maintenanceAfterTrip && !nextLeg && !truckCustomerDrop && !pickupPoint;
          await tx.vehicle.update({
            where: { id: delivery.vehicle.id },
            data: {
              latitude: (truckCustomerDrop || pickupPoint)?.latitude ?? delivery.warehouse.latitude,
              longitude: (truckCustomerDrop || pickupPoint)?.longitude ?? delivery.warehouse.longitude,
              ...(needsService ? { maintenanceAfterTrip: false, restType: null, restRemainingH: 0 } : {}),
              status: needsService ? 'Bakımda' : delivery.vehicle.restType === 'GUNLUK' ? 'Dinleniyor' : ((nextLeg || truckCustomerDrop || pickupPoint) ? 'Transferde' : 'Boşta')
            }
          });

          if (delivery.productId && delivery.quantity > 0) {
            const productToTransfer = await tx.product.findUnique({ where: { id: delivery.productId } });
            if (productToTransfer) {
              let finalTargetProduct = await tx.product.findFirst({
                where: { warehouseId: delivery.warehouse.id, sku: productToTransfer.sku }
              });
              if (finalTargetProduct) {
                finalTargetProduct = await tx.product.update({
                  where: { id: finalTargetProduct.id },
                  data: { quantity: { increment: delivery.quantity } }
                });
              } else {
                finalTargetProduct = await tx.product.create({
                  data: {
                    name: productToTransfer.name,
                    sku: productToTransfer.sku,
                    category: productToTransfer.category,
                    requiresCold: productToTransfer.requiresCold,
                    quantity: delivery.quantity,
                    minQuantity: productToTransfer.minQuantity,
                    unitPrice: productToTransfer.unitPrice || 150,
                    lotNumber: productToTransfer.lotNumber,
                    expiryDate: productToTransfer.expiryDate,
                    weight: productToTransfer.weight,
                    volume: productToTransfer.volume,
                    warehouseId: delivery.warehouse.id
                  }
                });
              }

              await tx.stockMovement.create({
                data: {
                  productId: finalTargetProduct.id,
                  warehouseId: delivery.warehouse.id,
                  type: 'TRANSFER_IN',
                  quantity: delivery.quantity,
                  unitPrice: productToTransfer.unitPrice || 150,
                  totalAmount: delivery.quantity * (productToTransfer.unitPrice || 150),
                  lotNumber: productToTransfer.lotNumber,
                  expiryDate: productToTransfer.expiryDate,
                  reference: `DELIVERY-${delivery.id}`,
                  notes: `${delivery.warehouse.name} deposuna transfer varışı tamamlandı.`,
                  performedBy: delivery.vehicle.driverName
                }
              });
            }
          }

          if (!truckCustomerDrop) await tx.auditLog.create({
            data: {
              action: delivery.isReturn ? 'KAMYON_DONUS' : 'TRANSFER_TAMAMLANDI',
              details: delivery.vehicle.type === 'DRONE'
                ? `🚁 ${delivery.vehicle.plate} teslimat görevini bitirip ${delivery.warehouse.name} deposuna döndü.`
                : delivery.isReturn
                  ? `${delivery.vehicle.plate} müşteri dağıtımını bitirip ${delivery.warehouse.name} deposuna döndü.`
                : delivery.orderId
                  ? `🔁 ${delivery.vehicle.plate}, müşteri siparişini ${delivery.warehouse.name} aktarma merkezine getirdi; drone'a aktarılacak.`
                  : `${delivery.quantity || 0} adet ürün ${delivery.warehouse.name} deposuna ulaştı.`
            }
          });
        });

        if (delivery.vehicle.type !== 'DRONE' && delivery.sourceId && !delivery.orderId) {
          io.emit('stop_unloaded', { vehicleId: delivery.vehicle.id, vehiclePlate: delivery.vehicle.plate, deliveryId: delivery.id, warehouseName: delivery.warehouse.name });
        }
        if (truckCustomerDrop) io.emit('truck_delivered', { plate: delivery.vehicle.plate, orderNumber: truckCustomerDrop.orderNumber, customerName: truckCustomerDrop.customerName });
        if (truckCustomerDrop?.orderNumber && !truckCustomerDrop.alreadySigned) {
          const completedOrder = await prisma.customerOrder.findFirst({ where: { orderNumber: truckCustomerDrop.orderNumber }, include: { customer: true } }); // orderNumber benzersiz alan değil
          if (completedOrder) await customerNotification(completedOrder, 'TESLIM_EDILDI', `${completedOrder.orderNumber} siparişiniz ${formatSimTime(simNow())}'de teslim edildi.`);
        }
        const pickupReturn = delivery.returnRequestId ? await prisma.customer.findUnique({ where: { id: delivery.customerId }, select: { latitude: true, longitude: true, name: true } }) : null;
        if (delivery.returnRequestId) {
          const rr = await prisma.returnRequest.findUnique({ where: { id: delivery.returnRequestId } });
          const ro = rr ? await prisma.customerOrder.findUnique({ where: { id: rr.orderId }, include: { customer: true } }) : null;
          if (rr && ro) await customerNotification(ro, 'IADE_ALINDI', `${rr.returnNumber} iadeniz teslim alındı.`);
        }
        const returnLeg = (truckCustomerDrop || pickupReturn) && !nextLeg ? await startTruckReturn(delivery.vehicle, truckCustomerDrop || pickupReturn) : null;
        if (delivery.isReturn) await receiveVehicleReturns(delivery.vehicle.id, delivery.warehouse);
        if (returnLeg) {
          io.emit('transfer_completed', { vehicleId: delivery.vehicle.id, message: `${delivery.vehicle.plate} son teslimatı bitirdi; ${returnLeg.warehouse.name} deposuna dönüyor.` });
          io.emit('route_started', { vehicleId: delivery.vehicle.id, route: returnLeg.coordinates.map(c => [c[1], c[0]]), isFlight: false });
        } else if (nextLeg) {
          // Sıradaki durak bir müşteri siparişiyse müşteriye "size doğru yola çıktı" bildirimi
          if (nextLeg.orderId && nextLeg.customerId && !nextLeg.returnRequestId) {
            const nextOrder = await prisma.customerOrder.findUnique({ where: { id: nextLeg.orderId }, include: { customer: true } });
            const eta = plannedWindowArrival(nextLeg, nextLeg.distanceKm, simNow());
            if (nextOrder && eta) await customerNotification(nextOrder, 'SIRADAKI_DURAK', `Kamyonumuz şimdi size doğru yola çıktı, tahmini varış ${simStampLabel(eta)}.`);
          }
          io.emit('transfer_completed', { vehicleId: delivery.vehicle.id, message: `📦 ${delivery.vehicle.plate}: ${delivery.warehouse.name} durağında yük bırakıldı. Sonraki durak: ${nextLeg.warehouse.name}` });
          const nextRoute = JSON.parse(nextLeg.routeJson).map(c => [c[1], c[0]]);
          io.emit('route_started', { vehicleId: delivery.vehicle.id, route: nextRoute, isFlight: nextLeg.isFlight });
        } else {
          const doneMessage = delivery.vehicle.type === 'DRONE'
            ? `🚁 ${delivery.vehicle.plate} görevini tamamlayıp ${delivery.warehouse.name} deposuna döndü.`
            : delivery.isReturn ? `${delivery.vehicle.plate} ${delivery.warehouse.name} deposuna döndü.`
            : 'Teslimat başarıyla tamamlandı!';
          io.emit('transfer_completed', { vehicleId: delivery.vehicle.id, message: doneMessage });
        }
        io.emit('data_changed');
      } else {
        await prisma.delivery.update({
          where: { id: delivery.id },
          data: { currentStep: currentPointIndex }
        });
      }
    }
    // Depoda geçen simülasyon zamanı da sürücünün mola hakkını ilerletir.
    // Yolda teslimatı olan kamyon depoda sayılmaz (durum alanı tutarsız olsa bile)
    const trucksOnRoad = new Set(activeDeliveries.filter(d => d.status === 'Yolda').map(d => d.vehicleId));
    const parkedTrucks = (await prisma.vehicle.findMany({ where: { type: 'TRUCK', status: { in: ['Boşta', 'Dinleniyor'] } } })).filter(v => !trucksOnRoad.has(v.id));
    for (const vehicle of parkedTrucks) {
      if (vehicle.status === 'Boşta' && !vehicle.restType && Number(vehicle.fuelLiters || 0) < Number(vehicle.tankCapacityL || 600) - 0.5) await refuelTruck(vehicle, 'DEPODA');
      const runtime = driverRuntime.get(vehicle.id) || { idleH: 0 };
      const idleTickH = simHoursPerTick();
      if (vehicle.restType) {
        const remaining = Number(runtime.restRemainingH ?? vehicle.restRemainingH ?? 0) - idleTickH;
        if (remaining <= 0) await finishDriverRest(vehicle, false);
        else if (Date.now() - (driverLastPersistAt.get(vehicle.id) || 0) >= 5000) {
          await prisma.vehicle.update({ where: { id: vehicle.id }, data: { restRemainingH: remaining } });
          driverLastPersistAt.set(vehicle.id, Date.now());
        }
        runtime.restRemainingH = Math.max(0, remaining);
        runtime.idleH = 0;
      } else {
        if (Number(vehicle.drivingHours || 0) >= DRIVER_MAX_DAILY_H) {
          await startDriverRest(vehicle, 'GUNLUK', DRIVER_DAILY_REST_H, false);
          runtime.idleH = 0;
          driverRuntime.set(vehicle.id, runtime);
          continue;
        }
        runtime.idleH += idleTickH;
        if (runtime.idleH >= DRIVER_BREAK_H && Number(vehicle.continuousHours || 0) > 0) {
          await prisma.vehicle.update({ where: { id: vehicle.id }, data: { continuousHours: 0 } });
          await driverAudit('SURUCU_MOLA', `${vehicle.driverName || 'Sürücü'} (${vehicle.plate}) depoda 45 dk mola verdi; kesintisiz sürüş süresi sıfırlandı.`);
          runtime.idleH = 0;
        }
      }
      driverRuntime.set(vehicle.id, runtime);
    }
  } catch (err) {
    console.error("Worker Hatası:", err.message);
  } finally {
    isWorkerRunning = false;
  }
}, 1000);

// Kurumsal ERP, Stok Hareket Defteri, Tedarikçi/PO, FEFO, Uçtan Uca Sipariş ve Raporlama Rotalarını Kaydet
registerEnterpriseRoutes(app, { prisma, io, authenticateToken, authorizeAdmin, toPositiveInt, tryLaunchDroneDelivery, tryLaunchHubDelivery, simNow, promiseFor, customerNotification, distance: calculateHaversineDistance, orderSourceId });

// Araç bakım planı ve talebe göre stok yenileme modülleri (kendi zamanlayıcılarıyla çalışır)
const moduleContext = {
  app, prisma, io, simNow, simHoursPerTick, getSimulationSpeed: () => simulationSpeed, automationState,
  authenticateToken, authorizeAdmin, sendProblem, toPositiveInt, calculateHaversineDistance, triggerBreakdown, receivePurchaseOrder,
  withWorkerPaused, transferBreakdown, nearestCityName, locativeName, customerNotification, simStampLabel,
  plannedWindowArrival, TRUCK_AVG_SPEED_KMH,
  setPauseRuntime(vehicleId, hours) {
    driverRuntime.set(vehicleId, { idleH: 0, restRemainingH: hours });
    driverLastPersistAt.set(vehicleId, Date.now());
  }
};
const incidents = require('./incidents').register(moduleContext);
require('./fleetMaintenance').register(moduleContext);
require('./replenishment').register(moduleContext);
// Talep tahmini ve depolar arası transfer önerileri
require('./forecast').register({ ...moduleContext, executeTransfer });
// Gece 00:00 (gerçek saat) yedek ve geçmiş temizleme
require('./backupArchive').register({ ...moduleContext, buildDailyReport });

const PORT = process.env.PORT || 5000;
if (require.main === module) {
  server.listen(PORT, async () => {
    console.log(`Sunucu ${PORT} portunda çalışıyor...`);
    try {
      await initSimClock();
      await loadDroneBatteryState();
      await emitDriverHours();
      await ensureEnterpriseSeed(prisma);
    } catch (err) {
      console.warn("Başlangıç senkronizasyonu uyarısı:", err.message);
    }
  });

  let isShuttingDown = false;
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    clearInterval(droneBatteryPersistenceTimer);
    const timeout = new Promise(resolve => setTimeout(resolve, 2000));
    try {
      await Promise.race([persistDroneBatteries([], true), timeout]);
    } catch (err) {
      console.error('[DRONE BATTERY] Kapanis yazma hatasi:', err.message);
    }
    try { await prisma.$disconnect(); } catch (err) { console.error('Prisma kapanis hatasi:', err.message); }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 100);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { app, prisma, executeTransfer, toPositiveInt };
