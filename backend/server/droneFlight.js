const path = require('node:path');
const { Worker } = require('node:worker_threads');

let worker = null;
let nextId = 0;
let queue = Promise.resolve();
const pending = new Map();

function start() {
  if (worker) return worker;
  const current = new Worker(path.join(__dirname, '..', 'ucus', 'isci.mjs'));
  worker = current;
  current.unref();
  current.on('message', (message) => {
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.hata) request.reject(new Error(message.hata));
    else request.resolve(message.sonuc);
  });
  const failed = (error) => {
    if (worker === current) worker = null;
    for (const [id, request] of pending) { pending.delete(id); request.reject(error); }
  };
  current.on('error', failed);
  current.on('exit', (code) => { if (worker === current) worker = null; if (code !== 0) failed(new Error(`Uçuş worker kapandı (${code})`)); });
  return current;
}

function ucusHesapla(gorev) {
  const run = queue.then(() => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    try { start().postMessage({ id, gorev }); } catch (error) { pending.delete(id); reject(error); }
  }));
  queue = run.catch(() => {});
  return run;
}

function kapat() {
  const current = worker;
  worker = null;
  if (!current) return Promise.resolve();
  return current.terminate();
}

function ucusAdimi(kayit, simMs) {
  if (!kayit?.sonuc) return { bekle: true, birakildi: false, bitti: false };
  const t = (simMs - kayit.varisMs) / 1000;
  const birakildi = kayit.sonuc.birakmaSn != null && t >= kayit.sonuc.birakmaSn;
  const bitti = t >= kayit.sonuc.bitisSn;
  return { bekle: !bitti, birakildi, bitti };
}

async function ucusRuzgariUygun(kg, ruzgarKmh) {
  const core = await import('../ucus/cekirdek/siparisUcusu.js');
  return core.ucusRuzgariUygun(kg, ruzgarKmh);
}

module.exports = { ucusHesapla, kapat, ucusAdimi, ucusRuzgariUygun };
