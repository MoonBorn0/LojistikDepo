You cannot run commands; edit files only.
Goal: the "Canlı izle" page of a drone shows the same flight that the server computed for the order, joined at the right moment, instead of a made-up local flight.

Edit only: frontend/src/drone3d/ucus.js, frontend/src/components/DroneLiveView.jsx, frontend/src/components/dronelive.css (only if needed), backend/tests/drone3d.test.mjs. Do not touch anything else (another agent edits backend/server and App.jsx). Do NOT edit frontend/src/drone3d/cekirdek/*. eslestirme.js will be deleted by me: remove all imports of it.
Read first: docs/drone-ucus-baglantisi.md, frontend/src/drone3d/cekirdek/siparisUcusu.js, frontend/src/drone3d/ucus.js, frontend/src/drone3d/kamera.js, DroneLiveView.jsx, DroneTelemetry.jsx.

Server contract, GET /api/drones/:id/live:
{ drone, home, simSpeed: number, mission: null | { deliveryId, orderId, orderNumber, customerId, customerName, weightKg, latitude, longitude, phase, progressPct, distanceKm, flight: null | { gorev, gecenSn: number|null, sonuc: null | { sonuc:'teslim'|'teslim_dustu'|'dondu'|'dustu', neden, birakmaSn, bitisSn } } } }
gorev = { id, customerId, kg, depo, musteri, ruzgarKmh, hamleKmh }. gecenSn null = drone still on its way to the neighbourhood.

ucus.js:
- `static async baslat(canvas, gorev, onDurum)`: load model/ag.json, bolgeler from './bolgeler.json' (import as now), region = bolgeBul(BOLGELER, gorev.musteri); if region load sehir/<id>.json into veri = {[id]: json}; build `new SiparisUcusu({ ag: new Ag(agVerisi), bolgeler: BOLGELER, veri, gorev })`; use its .sim, .kargo, .sehir, .bolge for the scenes and camera. SiparisUcusu is the only thing that advances the simulation, always through adim() (exactly 0.05 s). Never call kargo.ilerlet or sim.ilerlet from here: any other step size changes the flight.
- `senkron({ gecenSn, simSpeed })` stores the target: until it is non-null the flight stays at saat 0 (drone waits at the gate). Target time = gecenSn + real seconds since that call * simSpeed. Each frame call adim() until saat reaches the target, but for at most ~12 ms per frame (performance.now()), so late joins and fast clocks catch up without freezing the page. When behind by more than 2 s, status has sariyor: true. Do not step backwards; a small negative jump in gecenSn is ignored.
- simSpeed 0 = clock stopped: target does not advance. `duraklat` (local pause) stops stepping; after resume it catches up.
- Smooth picture: physics advances in 0.05 s blocks, so for drawing only, shift sim.d.p by v * leftover (0..0.05 s, never when paused/caught up incomplete/bitti) before updating camera and scene and restore the exact original array values afterwards. Never leave the shifted value in the simulation.
- #durum(): { asama: kargo.drone, kalanSure, hizKmh, yukseklikM, saat: ucus.saat, paket: siparis?.durum ?? null, neden, bitti: ucus.bitti, sonuc: ucus.sonuc, sariyor, bekliyor: target not known yet }.
- Remove gonder(), bosta, hiz. Keep kameraAyarla, kapat, gorunum, the render paths and disposal.
- order may be null in SiparisUcusu when no drop point was found (bitti true from the start): must not crash.

DroneLiveView.jsx:
- One engine per flight: key = gorev.id. New order for the same drone -> dispose old engine, start new one. Keep the StrictMode-safe fresh canvas pattern and the engineRetry/error handling that exist.
- When the mission disappears from the server (delivery closed) keep showing the finished flight until a new one comes: let the local engine finish (keep last sync).
- Every /live response with mission.flight calls engine.senkron({ gecenSn, simSpeed }). Poll every 3 s while a mission exists, 10 s otherwise.
- Mission without flight (older delivery) or no mission: existing empty state; text for mission without flight: "Bu uçuşun 3B kaydı yok."
- Order state is always from the server: show result text from mission.flight.sonuc ONLY once gecenSn >= birakmaSn / bitisSn (do not spoil the outcome early): teslim -> "Paket teslim edildi", dondu -> "Paket bırakılamadı, drone paketle dönüyor", dustu -> "Drone düştü, sipariş transite aktarılıyor", teslim_dustu -> "Paket teslim edildi, drone dönüşte arızalandı"; add neden when present.
- While gecenSn is null show over the canvas: "Drone mahalleye uçuyor" with mission.progressPct and distance; while sariyor: "Canlı ana sarılıyor…".
- STEPS: first step label becomes 'Mahalleye uçuyor' (active while waiting), the others stay. Remove the speed selector (page is live now), keep pause, camera and view selectors.
- Remove now unused state/refs/functions (tryDispatch, shownDeliveryIds, noDropNotice …). Note real place honestly: when engine.bolge is null show "Temsilî mahalle", otherwise the region name (reuse the current element).
- Turkish texts exactly as given, keep Turkish letters. Keep the existing visual design; no new library.

backend/tests/drone3d.test.mjs: replace the eslestirme tests with tests of bolgeBul imported from '../../frontend/src/drone3d/cekirdek/siparisUcusu.js' with BOLGELER read from bolgeler.json via fs: Kızılay centre 39.9208,32.8541 -> 'kizilay'; Kaleiçi 36.8841,30.7056 -> 'kaleici'; Kadıköy 40.9632,29.0631 -> null; Bursa 40.195,29.06 -> null.
Report: at most 10 lines, include anything unverified.
