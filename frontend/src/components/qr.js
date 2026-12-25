const BLOCKS = {
  1: [[1, 26, 16]], 2: [[1, 44, 28]], 3: [[1, 70, 44]], 4: [[2, 50, 32]],
  5: [[2, 67, 43]], 6: [[4, 43, 27]], 7: [[4, 49, 31]],
  8: [[2, 60, 38], [2, 61, 39]], 9: [[3, 58, 36], [2, 59, 37]],
  10: [[4, 69, 43], [1, 70, 44]]
};

function appendBits(bits, value, length) {
  for (let index = length - 1; index >= 0; index--) bits.push((value >>> index) & 1);
}

function gfMultiply(x, y) {
  let result = 0;
  for (let index = 7; index >= 0; index--) {
    result = (result << 1) ^ ((result >>> 7) * 0x11d);
    result ^= ((y >>> index) & 1) * x;
  }
  return result;
}

function reedSolomon(data, count) {
  let generator = [1];
  let root = 1;
  for (let index = 0; index < count; index++) {
    const next = Array(generator.length + 1).fill(0);
    generator.forEach((value, i) => {
      next[i] ^= value;
      next[i + 1] ^= gfMultiply(value, root);
    });
    generator = next;
    root = gfMultiply(root, 2);
  }
  const result = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = result[i];
    if (factor) generator.forEach((value, j) => { result[i + j] ^= gfMultiply(value, factor); });
  }
  return result.slice(data.length);
}

function interleave(bytes, version) {
  const groups = BLOCKS[version].flatMap(([count, total, data]) => Array.from({ length: count }, () => ({ total, data })));
  const blocks = [];
  let offset = 0;
  for (const group of groups) {
    const chunk = bytes.slice(offset, offset + group.data);
    offset += group.data;
    blocks.push({ data: chunk, ecc: reedSolomon(chunk, group.total - group.data) });
  }
  const result = [];
  for (let i = 0; i < Math.max(...blocks.map(block => block.data.length)); i++) {
    blocks.forEach(block => { if (i < block.data.length) result.push(block.data[i]); });
  }
  for (let i = 0; i < Math.max(...blocks.map(block => block.ecc.length)); i++) blocks.forEach(block => result.push(block.ecc[i]));
  return result;
}

function maskBit(mask, x, y) {
  if (mask === 0) return (x + y) % 2 === 0;
  if (mask === 1) return y % 2 === 0;
  if (mask === 2) return x % 3 === 0;
  if (mask === 3) return (x + y) % 3 === 0;
  if (mask === 4) return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
  if (mask === 5) return (x * y) % 2 + (x * y) % 3 === 0;
  if (mask === 6) return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
  return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
}

function formatBits(mask) {
  const data = (0 << 3) | mask;
  let remainder = data << 10;
  for (let bit = 14; bit >= 10; bit--) if ((remainder >>> bit) & 1) remainder ^= 0x537 << (bit - 10);
  return ((data << 10) | remainder) ^ 0x5412;
}

function makeMatrix(version, codewords, mask) {
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => Array(size).fill(null));
  const set = (x, y, value) => { if (x >= 0 && y >= 0 && x < size && y < size) grid[y][x] = Boolean(value); };
  const finder = (x, y) => {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
      const xx = x + dx; const yy = y + dy;
      const inside = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
      set(xx, yy, inside && (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4)));
    }
  };
  finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
  for (let i = 8; i < size - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  const align = version === 1 ? [] : version < 7 ? [6, size - 7] : [6, Math.floor(size / 2), size - 7];
  for (const x of align) for (const y of align) {
    if (grid[y][x] !== null) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  for (let i = 0; i < 9; i++) {
    if (i !== 6) { set(8, i, false); set(i, 8, false); }
  }
  for (let i = 0; i < 8; i++) { set(size - 1 - i, 8, false); set(8, size - 1 - i, false); }
  set(8, size - 8, true);
  if (version >= 7) {
    let bits = version;
    for (let i = 0; i < 12; i++) bits = (bits << 1) ^ ((bits >>> 11) * 0x1f25);
    const value = (version << 12) | bits;
    for (let i = 0; i < 18; i++) {
      const bit = ((value >>> i) & 1) !== 0;
      set(size - 11 + (i % 3), Math.floor(i / 3), bit);
      set(Math.floor(i / 3), size - 11 + (i % 3), bit);
    }
  }
  const stream = codewords.flatMap(byte => Array.from({ length: 8 }, (_, bit) => (byte >>> (7 - bit)) & 1));
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right--;
    for (let vert = 0; vert < size; vert++) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      for (let col = 0; col < 2; col++) {
        const x = right - col;
        if (grid[y][x] === null) {
          const value = index < stream.length ? stream[index++] : 0;
          set(x, y, value ^ Number(maskBit(mask, x, y)));
        }
      }
    }
  }
  const format = formatBits(mask);
  for (let i = 0; i <= 5; i++) set(8, i, (format >>> i) & 1);
  set(8, 7, (format >>> 6) & 1); set(8, 8, (format >>> 7) & 1); set(7, 8, (format >>> 8) & 1);
  for (let i = 9; i < 15; i++) set(14 - i, 8, (format >>> i) & 1);
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, (format >>> i) & 1);
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, (format >>> i) & 1);
  return grid;
}

function penalty(grid) {
  const size = grid.length;
  let score = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (x < size - 1 && y < size - 1 && grid[y][x] === grid[y][x + 1] && grid[y][x] === grid[y + 1][x] && grid[y][x] === grid[y + 1][x + 1]) score += 3;
  }
  for (const line of [...grid, ...grid[0].map((_, x) => grid.map(row => row[x]))]) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else { if (run >= 5) score += run - 2; run = 1; }
    }
    const bits = line.map(Number).join('');
    score += (bits.match(/10111010000|00001011101/g) || []).length * 40;
  }
  const dark = grid.flat().filter(Boolean).length;
  score += Math.floor(Math.abs(dark * 100 / (size * size) - 50) / 5) * 10;
  return score;
}

export function qrMatrix(text) {
  const bytes = Array.from(new TextEncoder().encode(String(text)));
  let version = 1;
  let capacity = 0;
  while (version <= 10) {
    capacity = BLOCKS[version].reduce((sum, [count, , data]) => sum + count * data, 0);
    if (4 + (version < 10 ? 8 : 16) + bytes.length * 8 <= capacity * 8) break;
    version++;
  }
  if (version > 10) throw new RangeError('Metin QR sürüm 10 kapasitesini aşıyor.');
  const bits = [];
  appendBits(bits, 4, 4);
  appendBits(bits, bytes.length, version < 10 ? 8 : 16);
  bytes.forEach(byte => appendBits(bits, byte, 8));
  for (let i = 0; i < Math.min(4, capacity * 8 - bits.length); i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  for (let pad = 0; data.length < capacity; pad++) data.push(pad % 2 ? 0x11 : 0xec);
  const words = interleave(data, version);
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = makeMatrix(version, words, mask);
    const score = penalty(candidate);
    if (!best || score < best.score) best = { score, candidate };
  }
  return best.candidate;
}
