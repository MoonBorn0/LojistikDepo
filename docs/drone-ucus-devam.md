# Kaldığımız yer (2026-12-28, 17:45)

Alperen'in isteği: sınav bitince dur, devamını getirme. Yeniden başlamak için onun yazması beklenir.

- Dal `drone-ucus`, klasör `LojistikDepo-drone`. Tasarım: `docs/drone-ucus-baglantisi.md`. Canlı sisteme ve `main`e dokunulmadı.
- **Bitti:** 1. parça (uçuş motoru, testleri geçiyor, commit'li).
- **Yazılıyordu, incelenmedi, denenmedi:** 2. parça (sipariş bağlantısı, Codex) ve 3. parça (izleme sayfası, Gemini). Commit'siz dosyalar bunlardır.
- **Sırada:** iki parçanın farkını oku; `frontend/src/drone3d/eslestirme.js` dosyasını sil; `npm run test:unit`, frontend derleme ve lint; sonra veritabanının kopyasında gerçek siparişle deneme (kopya henüz alınmadı; canlı veritabanı `LojistikDB`, 336 MB); en son `main`e alma. O dalda başka bir oturumun `ui-sekiz` işi de var: `App.jsx` çakışabilir.
- **Ağ sınavı (drone-sehir):** yeni ağ `egitim/cikti/v9.json`. Eski ağın sonucu 2 kg'da 39/420, 1 kg'da 7/420 çarpma. Yeni ağ ancak 2 kg'da belirgin iyiyse ve 1 kg'da kötüleşmediyse `public/model/ag.json` olur; o zaman `scripts/drone-esitle.mjs` yeniden çalıştırılır. drone-sehir'deki eğitim kodu değişikliği (3 dosya) commit'siz.
