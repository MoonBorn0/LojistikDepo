// Hava durumu

const { sendProblem } = require('../enterpriseRoutes');

function register(ctx) {
  const { app, prisma, io, authenticateToken, authorizeAdmin } = ctx;

  Object.assign(ctx, { getDroneWeather, getWeather });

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

  Object.assign(ctx, { weatherOverrides });
}

module.exports = { register };
