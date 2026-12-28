import { cp, mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const upstream = process.argv[2];
if (!upstream) throw new Error('Kullanim: node scripts/drone-esitle.mjs <drone-sehir path>');
const source = resolve(upstream);
const core = join(source, 'src/cekirdek');
const cities = ['alsancak', 'kaleici', 'kizilay', 'levent', 'moda', 'porsuk'];
const copy = async (from, to) => { await mkdir(dirname(to), { recursive: true }); await cp(from, to); };
for (const target of ['frontend/src/drone3d/cekirdek', 'backend/ucus/cekirdek']) {
  await mkdir(join(root, target), { recursive: true });
  for (const name of await readdir(core)) if (name.endsWith('.js') && name !== 'siparisUcusu.js') await copy(join(core, name), join(root, target, name));
}
for (const [from, targets] of [
  [join(source, 'public/model/ag.json'), ['frontend/public/drone3d/model/ag.json', 'backend/ucus/veri/ag.json']],
  ...cities.map((id) => [join(source, `public/sehir/${id}.json`), [`frontend/public/drone3d/sehir/${id}.json`, `backend/ucus/veri/sehir/${id}.json`]]),
  [join(root, 'frontend/src/drone3d/bolgeler.json'), ['backend/ucus/veri/bolgeler.json']],
]) for (const target of targets) await copy(from, join(root, target));
const master = join(root, 'frontend/src/drone3d/cekirdek/siparisUcusu.js');
await readFile(master);
await copy(master, join(root, 'backend/ucus/cekirdek/siparisUcusu.js'));
