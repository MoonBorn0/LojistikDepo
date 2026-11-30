async function test() {
  const p1 = '28.9784,41.0082'; // Istanbul
  const p2 = '32.8597,39.9334'; // Ankara
  const u1 = `https://router.project-osrm.org/route/v1/driving/${p1};${p2}?overview=full&geometries=geojson`;
  const u2 = `https://routing.openstreetmap.de/routed-car/route/v1/driving/${p1};${p2}?overview=full&geometries=geojson`;
  
  for (let u of [u1, u2]) {
    try {
      const s = Date.now();
      const r = await fetch(u, { headers: { 'User-Agent': 'LojistikDepo/1.0' }, signal: AbortSignal.timeout(8000) });
      const d = await r.json();
      console.log('Server:', new URL(u).hostname, 'Time:', Date.now()-s, 'ms, Points:', d.routes[0].geometry.coordinates.length, 'Distance KM:', (d.routes[0].distance/1000).toFixed(1));
    } catch(e) {
      console.log('Server Error:', new URL(u).hostname, e.message);
    }
  }
}
test();
