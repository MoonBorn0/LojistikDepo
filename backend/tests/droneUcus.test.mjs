import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
import { Ag } from '../ucus/cekirdek/ag.js';
import { bolgeSehri } from '../ucus/cekirdek/bolge.js';
import { SiparisUcusu } from '../ucus/cekirdek/siparisUcusu.js';

const require = createRequire(import.meta.url);
const engine = require('../server/droneFlight.js');
const load = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const agPromise = load('../ucus/veri/ag.json').then((v) => new Ag(v));
const bolgelerPromise = load('../ucus/veri/bolgeler.json');
const veri = Object.create(null);
const base = (id, customerId, customer, depot = { latitude: 39.9334, longitude: 32.8597 }) => ({ id, customerId, kg: 0.7, depo: depot, musteri: customer, ruzgarKmh: 0, hamleKmh: 0 });
const kizilay = base(7001, 41, { latitude: 39.9208, longitude: 32.8541 });
const valid = new Set(['teslim', 'teslim_dustu', 'dondu', 'dustu']);

test('aynı görev deterministik; Kızılay gerçek şehrinde paketi bırakır ve döner', async () => {
  const t0 = performance.now();
  const first = await engine.ucusHesapla(kizilay);
  const seconds = (performance.now() - t0) / 1000;
  const again = await engine.ucusHesapla(kizilay);
  assert.deepEqual(again, first);
  assert.equal(first.sonuc, 'teslim');
  assert.ok(first.birakmaSn > 0);
  assert.ok(first.bitisSn > first.birakmaSn);
  console.log(`drone uçuşu Kızılay: ${seconds.toFixed(2)} s ${first.sonuc}`);
});

test('Kızılay siparişi müşteriye en yakın binayı seçer', async () => {
  const [ag, bolgeler, bolgeVeri] = await Promise.all([agPromise, bolgelerPromise, load('../ucus/veri/sehir/kizilay.json')]);
  veri.kizilay = bolgeVeri;
  const flight = new SiparisUcusu({ ag, bolgeler, veri, gorev: kizilay });
  assert.equal(flight.bolge.id, 'kizilay');
  const x = (kizilay.musteri.longitude - flight.bolge.lon) * 111320 * Math.cos(flight.bolge.lat * Math.PI / 180);
  const y = (kizilay.musteri.latitude - flight.bolge.lat) * 111132;
  const u = (p) => Math.hypot(p[0] - x, p[1] - y);
  assert.ok(u(flight.siparis.nokta) <= 100, `paket ${u(flight.siparis.nokta).toFixed(1)} m uzağa`); // meydanda en yakın binanın merkezi 67 m ötede
  const yakin = Math.min(...flight.sehir.kutular.filter((q) => q.tur === 'bina').map((q) => u(q.k)));
  assert.ok(u(flight.siparis.ev) <= yakin + 15, `ev ${u(flight.siparis.ev).toFixed(1)} m, en yakını ${yakin.toFixed(1)} m`);
});

// Uçuşu istenen sona zorla: durum çekirdekteki gibi değişir, sonuç adı buna göre çıkmalı
test('paketi bırakamayan ya da düşen uçuş doğru adla biter', async () => {
  const [ag, bolgeler] = await Promise.all([agPromise, bolgelerPromise]);
  const kur = (id = 7100, musteri = 903) => new SiparisUcusu({ ag, bolgeler, veri, gorev: base(id, musteri, { latitude: 40.76, longitude: 29.385 }, { latitude: 40.75, longitude: 29.37 }) });
  const donen = kur(); donen.git(10); donen.sim.durum = 'yolYok'; donen.git(3601);
  assert.equal(donen.sonuc, 'dondu'); assert.equal(donen.birakmaSn, null); assert.ok(donen.neden);
  const dusen = kur(); dusen.git(10); dusen.sim.durum = 'carpti'; dusen.git(3601);
  assert.equal(dusen.sonuc, 'dustu'); assert.equal(dusen.neden, 'Drone çarptı');
  const gec = kur(8001, 1); while (gec.birakmaSn === null && !gec.bitti) gec.adim(); assert.ok(gec.birakmaSn > 0); gec.git(gec.saat + 6); gec.sim.durum = 'carpti'; gec.git(3601);
  assert.equal(gec.sonuc, 'teslim_dustu'); assert.ok(gec.bitisSn > gec.birakmaSn);
  const sert = new SiparisUcusu({ ag, bolgeler, veri, gorev: { ...kur().gorev, kg: 2, ruzgarKmh: 34 } });
  assert.equal(sert.sonuc, 'dondu');
});

test('geçit müşterinin depo tarafında, uçuş havada başlar', async () => {
  const [ag, bolgeler] = await Promise.all([agPromise, bolgelerPromise]);
  const f = new SiparisUcusu({ ag, bolgeler, veri, gorev: base(7101, 904, { latitude: 40.76, longitude: 29.385 }, { latitude: 40.76, longitude: 29.300 }) });
  assert.ok(f.kargo.merkez[0] < f.siparis.nokta[0], 'depo batıda, geçit de batıda olmalı');
  assert.equal(f.saat, 0); assert.ok(f.sim.d.p[2] > 10);
  f.git(20); const s = f.saat; f.git(5); assert.equal(f.saat, s); // git() mutlak ana sarar
});

test('Bursa ve sekiz üretilmiş şehir görevi tamamlar', async () => {
  const jobs = [base(7900, 900, { latitude: 40.195, longitude: 29.06 }, { latitude: 40.2, longitude: 29.05 })];
  for (let id = 901; id < 909; id++) jobs.push(base(7000 + id, id, { latitude: 40.76, longitude: 29.385 }, { latitude: 40.75, longitude: 29.37 }));
  const results = [], durations = [];
  for (const job of jobs) {
    const t0 = performance.now();
    results.push(await engine.ucusHesapla(job));
    durations.push(`${((performance.now() - t0) / 1000).toFixed(2)} s ${results.at(-1).sonuc}`);
  }
  for (const result of results) assert.ok(valid.has(result.sonuc), JSON.stringify(result));
  assert.equal(results[0].sonuc, 'teslim');
  console.log(`drone uçuşları Bursa + 8 üretilmiş şehir (s): ${durations.join(', ')}`);
});

test('eksik rüzgâr açıkça sıfır alınır', async () => {
  const result = await engine.ucusHesapla({ ...kizilay, id: 7002, ruzgarKmh: null, hamleKmh: undefined });
  assert.ok(valid.has(result.sonuc), JSON.stringify(result));
});

test('ucusAdimi teslim, bekleme, null bırakma ve büyük zaman sıçramasını işler', () => {
  const record = { varisMs: 10000, sonuc: { birakmaSn: 4, bitisSn: 12 } };
  assert.deepEqual(engine.ucusAdimi({ varisMs: 1 }, 20000), { bekle: true, birakildi: false, bitti: false });
  assert.deepEqual(engine.ucusAdimi(record, 12000), { bekle: true, birakildi: false, bitti: false });
  assert.deepEqual(engine.ucusAdimi(record, 14000), { bekle: true, birakildi: true, bitti: false });
  assert.deepEqual(engine.ucusAdimi({ varisMs: 0, sonuc: { birakmaSn: null, bitisSn: 5 } }, 10000), { bekle: false, birakildi: false, bitti: true });
});

test('kalkış rüzgârı formülü ve senkron çekirdek kopyaları', async () => {
  assert.equal(await engine.ucusRuzgariUygun(2, 25), true);
  assert.equal(await engine.ucusRuzgariUygun(2, 34), false);
  assert.equal(await engine.ucusRuzgariUygun(0.5, 34), true);
  const front = (await readdir(new URL('../../frontend/src/drone3d/cekirdek/', import.meta.url))).sort();
  const back = (await readdir(new URL('../ucus/cekirdek/', import.meta.url))).sort();
  assert.deepEqual(back, front);
  for (const name of front) assert.deepEqual(await readFile(new URL(`../../frontend/src/drone3d/cekirdek/${name}`, import.meta.url)), await readFile(new URL(`../ucus/cekirdek/${name}`, import.meta.url)), name);
});

test('worker kapatıldıktan sonra yeniden başlar', async () => {
  await engine.kapat();
  assert.ok(valid.has((await engine.ucusHesapla(base(7003, 45, { latitude: 39.9208, longitude: 32.8541 }))).sonuc));
  await engine.kapat();
});
