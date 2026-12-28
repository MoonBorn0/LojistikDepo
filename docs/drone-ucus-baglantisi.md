# Drone uçuşunu siparişe bağlama

Onay: Alperen, 2026-12-28. Hedef: sipariş düşünce drone kendi deposundan kalkar, müşterinin koordinatına uçar, paketi iple bırakır, döner. Siparişin sonucunu **uçuşun kendisi** belirler; bugün 3B uçuş yalnızca görüntü.

## Kararlar
- Uçuşu drone-sehir çekirdeği (aynı sinir ağı, güvenlik katmanı) hesaplar. Sunucuda `worker_threads` içinde, izleme sayfasından bağımsız.
- Depo ile müşteri mahallesi arasını drone binaların üstünden düz uçar; bu kısım bugünkü harita rotasıdır. Mahalleye **geçit** noktasından (14 m) girer; oradan eve ve geçide geri dönüşü ağ uçurur.
- Tarayıcı aynı uçuşu aynı girdiyle ve sabit 0,05 sn adımla yeniden hesaplar (iz gönderilmez). Sipariş durumunda sunucu esastır.
- Müşteri altı gerçek mahalleden birinin içindeyse o mahalle ve gerçek koordinat; değilse üretilmiş mahalle. Hiçbir şey indirilmez.
- En ağır paket 2 kg (5'ti). Rüzgâr kalkış sınırını aşıyorsa drone kalkmaz.
- Rüzgâr çevrimi varsayım: ivme = 4 x (km/s / 35)^2; 35 km/s sistemin bugünkü uçuş sınırıdır.
- Veritabanı şeması değişmez; uçuş kaydı `AppSetting`te `droneUcus:<teslimat>` (değer 1000 karakteri geçmez).

Seçilmeyenler: uçuşu yalnız tarayıcıda hesaplamak (sayfa kapalıyken çalışmaz); depodan eve bütün koridorun gerçek haritası (indirme ister, sonraya kaldı).

## Uçuş sonucu -> sipariş
| `sonuc` | Anlamı | Sipariş | Drone |
|---|---|---|---|
| `teslim` | bıraktı, geçide döndü | TESLIM_EDILDI (bırakma anında) | depoya uçar |
| `teslim_dustu` | bıraktı, dönüşte çarptı/indi | TESLIM_EDILDI | Bakımda, evine alınır |
| `dondu` | bırakamadı, paketle döndü | depoya varınca BEKLIYOR | depoya uçar |
| `dustu` | paketle çarptı ya da indi, devam edemedi | BEKLIYOR | Bakımda, evine alınır |

Bırakılamayan sipariş bir daha drone'a verilmez (`droneYok:<sipariş>`), transite kalır.

## Ortak modül: `cekirdek/siparisUcusu.js` (ESM, three yok, sunucu ve tarayıcıda aynı dosya)
- `ruzgarIvme(kmh)`; `ucusRuzgariUygun(kg, ruzgarKmh)` -> `ivme <= 0.6 * yukArac(kg/2).amax`
- `bolgeBul(bolgeler, konum)` -> konum mahalle merkezinden iki eksende de 440 m içindeyse bölge, değilse `null`
- `gorev = { id, customerId, kg, depo:{latitude,longitude}, musteri:{latitude,longitude}, ruzgarKmh, hamleKmh }`
- `new SiparisUcusu({ ag, bolgeler, veri, gorev })` (`veri[bolge.id]` = mahallenin ham verisi): alanlar `sim, kargo, siparis, saat, bitti, sonuc, neden, birakmaSn, bitisSn`; `adim()` tam 0,05 sn ilerletir; `git(saniye)` o ana kadar adımlar
- Aynı görev her zaman aynı sonucu verir.

## Sunucu
- `backend/ucus/`: `package.json` {"type":"module"}, `cekirdek/`, `veri/ag.json`, `veri/bolgeler.json`, `veri/sehir/*.json`, `isci.mjs`; `backend/server/droneFlight.js` (CommonJS).
- `scripts/drone-esitle.mjs <drone-sehir klasörü>`: çekirdeği, ağı, şehirleri iki yere kopyalar; test iki kopyanın aynı olduğunu denetler.
- Kayıt: `{ gorev, varisMs, sonuc: { sonuc, neden, birakmaSn, bitisSn } }`.
- Drone geçide gelince (`dropIndex`) bekler; `t = (simNow - varisMs)/1000`. `t >= birakmaSn` teslim, `t >= bitisSn` dönüş ya da arıza. Sonuç henüz hesaplanmadıysa bekler; yeniden başlatmada kayıttan sürer.

## Dikkat
1. Sunucu uçuş sırasında yeniden başlarsa uçuş kaybolmaz, iki kez teslim edilmez.
2. 1440x hızda tek tikte geçit + bırakma + bitiş birlikte olabilir.
3. Hesap hata verirse drone sonsuza dek asılı kalmaz: `dustu` değil `dondu` sayılır, neden yazılır.
4. Siparişsiz demo uçuşu eskisi gibi çalışır.
5. İzleme sayfası uçuşun ortasında açılırsa doğru ana sarar.

## Parçalar
1. Ortak modül, eşitleme betiği, sunucudaki uçuş işçisi ve testleri (Codex)
2. Teslimat akışına bağlama ve testleri (Codex)
3. İzleme sayfası: `ucus.js`, `eslestirme.js`, `DroneLiveView.jsx` (Gemini)
4. Kopya veritabanında gerçek siparişle uçtan uca deneme (Claude)
