import { readFile } from 'node:fs/promises';
import { parentPort } from 'node:worker_threads';
import { Ag } from './cekirdek/ag.js';
import { SiparisUcusu, bolgeBul } from './cekirdek/siparisUcusu.js';

const load = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const ag = new Ag(await load('./veri/ag.json'));
const bolgeler = await load('./veri/bolgeler.json');
const veri = Object.create(null);
let queue = Promise.resolve();
parentPort.on('message', ({ id, gorev }) => {
  queue = queue.then(async () => {
    try {
      const region = bolgeBul(bolgeler, gorev.musteri);
      if (region && !veri[region.id]) veri[region.id] = await load(`./veri/sehir/${region.id}.json`);
      const flight = new SiparisUcusu({ ag, bolgeler, veri, gorev });
      flight.git(3601);
      parentPort.postMessage({ id, sonuc: { sonuc: flight.sonuc, neden: flight.neden, birakmaSn: flight.birakmaSn, bitisSn: flight.bitisSn } });
    } catch (error) { parentPort.postMessage({ id, hata: error?.stack || String(error) }); }
  });
});
