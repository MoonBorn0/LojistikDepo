import test from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix } from '../../frontend/src/components/qr.js';

const BLOCKS = {
  1: [[1, 26, 16]], 2: [[1, 44, 28]], 3: [[1, 70, 44]], 4: [[2, 50, 32]],
  5: [[2, 67, 43]], 6: [[4, 43, 27]], 7: [[4, 49, 31]],
  8: [[2, 60, 38], [2, 61, 39]], 9: [[3, 58, 36], [2, 59, 37]],
  10: [[4, 69, 43], [1, 70, 44]]
};

function multiply(a, b) {
  let value = 0;
  while (b) {
    if (b & 1) value ^= a;
    a <<= 1;
    if (a & 0x100) a ^= 0x11d;
    b >>>= 1;
  }
  return value;
}

function power(exponent) {
  let value = 1;
  for (let i = 0; i < exponent; i++) value = multiply(value, 2);
  return value;
}

function readFormat(matrix) {
  const size = matrix.length;
  let value = 0;
  for (let i = 0; i <= 5; i++) value |= Number(matrix[i][8]) << i;
  value |= Number(matrix[7][8]) << 6;
  value |= Number(matrix[8][8]) << 7;
  value |= Number(matrix[8][7]) << 8;
  for (let i = 9; i < 15; i++) value |= Number(matrix[8][14 - i]) << i;
  const candidates = [];
  for (let mask = 0; mask < 8; mask++) {
    const raw = mask;
    let remainder = raw << 10;
    for (let bit = 14; bit >= 10; bit--) if ((remainder >>> bit) & 1) remainder ^= 0x537 << (bit - 10);
    candidates.push({ mask, bits: ((raw << 10) | remainder) ^ 0x5412 });
  }
  candidates.sort((a, b) => popcount(value ^ a.bits) - popcount(value ^ b.bits));
  assert.ok(popcount(value ^ candidates[0].bits) <= 3, 'valid M format information');
  assert.ok(size >= 21);
  return candidates[0].mask;
}

function popcount(value) {
  let count = 0;
  for (; value; value &= value - 1) count++;
  return count;
}

function maskAt(mask, x, y) {
  const products = x * y;
  return [
    (x + y) % 2 === 0, y % 2 === 0, x % 3 === 0, (x + y) % 3 === 0,
    (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
    products % 2 + products % 3 === 0,
    (products % 2 + products % 3) % 2 === 0,
    ((x + y) % 2 + products % 3) % 2 === 0
  ][mask];
}

function decodeData(matrix) {
  const size = matrix.length;
  const version = (size - 17) / 4;
  const mask = readFormat(matrix);
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));
  const mark = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) reserved[y][x] = true; };
  for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) mark(x + dx, y + dy);
  }
  for (let i = 0; i < size; i++) { mark(i, 6); mark(6, i); }
  const centers = version === 1 ? [] : version < 7 ? [6, size - 7] : [6, Math.floor(size / 2), size - 7];
  for (const x of centers) for (const y of centers) {
    if (reserved[y][x]) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(x + dx, y + dy);
  }
  for (let i = 0; i < 9; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) { mark(size - 1 - i, 8); mark(8, size - 1 - i); }
  mark(8, size - 8);
  if (version >= 7) {
    for (let i = 0; i < 18; i++) { mark(size - 11 + i % 3, Math.floor(i / 3)); mark(Math.floor(i / 3), size - 11 + i % 3); }
  }
  const bits = [];
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let vert = 0; vert < size; vert++) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      for (let col = 0; col < 2; col++) {
        const x = right - col;
        if (!reserved[y][x]) bits.push(Number(matrix[y][x]) ^ Number(maskAt(mask, x, y)));
      }
    }
  }
  const bytes = [];
  for (let i = 0; i + 7 < bits.length; i += 8) bytes.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  const layouts = BLOCKS[version].flatMap(([count, total, data]) => Array.from({ length: count }, () => ({ total, data })));
  const blocks = layouts.map(layout => ({ data: Array(layout.data), ecc: Array(layout.total - layout.data) }));
  let cursor = 0;
  for (let i = 0; i < Math.max(...blocks.map(block => block.data.length)); i++) for (const block of blocks) if (i < block.data.length) block.data[i] = bytes[cursor++];
  for (let i = 0; i < Math.max(...blocks.map(block => block.ecc.length)); i++) for (const block of blocks) block.ecc[i] = bytes[cursor++];
  for (const block of blocks) {
    for (let root = 0; root < block.ecc.length; root++) {
      let syndrome = 0;
      for (const codeword of [...block.data, ...block.ecc]) syndrome = multiply(syndrome, power(root)) ^ codeword;
      assert.equal(syndrome, 0, `zero Reed-Solomon syndrome at root ${root}`);
    }
  }
  const data = blocks.flatMap(block => block.data);
  const stream = data.flatMap(byte => Array.from({ length: 8 }, (_, bit) => (byte >>> (7 - bit)) & 1));
  let at = 0;
  const read = count => { let value = 0; for (let i = 0; i < count; i++) value = (value << 1) | stream[at++]; return value; };
  assert.equal(read(4), 4, 'byte mode');
  const length = read(version < 10 ? 8 : 16);
  const output = Uint8Array.from({ length }, () => read(8));
  return new TextDecoder().decode(output);
}

test('QR byte encoder decodes through independent matrix and RS checks', () => {
  const samples = [
    '0123456789', 'a'.repeat(60), 'b'.repeat(120), 'c'.repeat(200), 'İstanbul lojistik: ş, ğ, ı, ç, ö, ü'
  ];
  for (const sample of samples) assert.equal(decodeData(qrMatrix(sample)), sample);
});

test('QR finder, timing and alignment patterns occupy expected modules', () => {
  for (const text of ['small', 'v7 alignment marker']) {
    const matrix = qrMatrix(text);
    for (const [x, y] of [[0, 0], [matrix.length - 7, 0], [0, matrix.length - 7]]) {
      assert.equal(matrix[y + 3][x + 3], true);
      assert.equal(matrix[y + 1][x + 1], false);
    }
    for (let index = 8; index < matrix.length - 8; index++) assert.equal(matrix[6][index], index % 2 === 0);
  }
  const matrix = qrMatrix('v7'.repeat(70));
  const center = Math.floor(matrix.length / 2);
  assert.equal(matrix[center][center], true);
  assert.equal(matrix[center][center - 1], false);
});
