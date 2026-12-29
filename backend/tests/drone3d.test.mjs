import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bolgeBul } from '../../frontend/src/drone3d/cekirdek/siparisUcusu.js';

const BOLGELER = JSON.parse(
  readFileSync(new URL('../../frontend/src/drone3d/bolgeler.json', import.meta.url), 'utf8')
);

test('bolgeBul müşterinin koordinatından gerçek mahalleyi seçer', () => {
  const bul = (latitude, longitude) => bolgeBul(BOLGELER, { latitude, longitude })?.id ?? null;
  assert.equal(bul(39.9208, 32.8541), 'kizilay');
  assert.equal(bul(36.8841, 30.7056), 'kaleici');
  assert.equal(bul(40.9632, 29.0631), null);
  assert.equal(bul(40.195, 29.06), null);
});
