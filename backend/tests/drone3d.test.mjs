import test from 'node:test';
import assert from 'node:assert/strict';
import { bolgeSec, paketBoyu } from '../../frontend/src/drone3d/eslestirme.js';

test('3B mahalle müşterinin şehrinden seçilir', () => {
  const sec = (latitude, longitude) => bolgeSec({ latitude, longitude })?.id ?? null;
  assert.equal(sec(40.99, 29.03), 'moda');
  assert.equal(sec(41.06, 28.987), 'levent');
  assert.equal(sec(39.9208, 32.8541), 'kizilay');
  assert.equal(sec(40.76, 29.385), null); // Darıca: İstanbul mahallesi gösterilmez
  assert.equal(sec(40.195, 29.06), null); // Bursa
});

test('paket ağırlığı üç kutu boyundan birine düşer', () => {
  assert.deepEqual([0.3, 0.5, 0.9, 1.8, 5].map(paketBoyu), ['kucuk', 'kucuk', 'orta', 'buyuk', 'buyuk']);
});
