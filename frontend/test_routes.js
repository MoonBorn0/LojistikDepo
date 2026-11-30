async function testUrls() {
  const urls = [
    'http://localhost:5173/',
    'http://localhost:5173/warehouse-picking',
    'http://localhost:5173/cvrp',
    'http://localhost:5173/driver'
  ];
  console.log('Testing Frontend Web Routes on Vite Dev Server (port 5173)...\n');
  for (const u of urls) {
    try {
      const res = await fetch(u);
      const text = await res.text();
      const hasRoot = text.includes('id="root"');
      const hasVite = text.includes('/@vite/client');
      console.log(`✅ ${u} -> HTTP ${res.status} | Root: ${hasRoot} | Vite Client: ${hasVite}`);
    } catch (err) {
      console.error(`❌ ${u} -> Error:`, err.message);
    }
  }
}
testUrls();
