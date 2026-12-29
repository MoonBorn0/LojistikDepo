# Drone uçuşu: durum (2026-12-29)

Dal `drone-ucus`, klasör `LojistikDepo-drone`. Tasarım: `docs/drone-ucus-baglantisi.md`. `main` ve canlı veritabanı değişmedi.

- **Bitti:** uçuş motoru, sipariş bağlantısı, canlı izleme sayfası.
- **Denendi (veritabanının kopyasında, gerçek sunucuyla, 10x / 60x / 1440x):** teslim, bırakamadan dönme, düşme, teslim edip dönüşte düşme; sunucunun uçuş sırasında kapanıp açılması; teslim edilemeyen siparişin transitle gitmesi. Bazı sonuçlar dalları görmek için bilerek zorlandı.
- **Tarayıcıda:** Kızılay (gerçek harita) ve Eskişehir (temsilî mahalle) uçuşları sunucunun hesapladığı saniyede bitti (96,5 ve 68,5 sn).
- Denemede hava sabit 9 km/sa verildi, yol servisi kapalıydı; gerçek hava ile henüz çalıştırılmadı.
- **Sırada:** `main`e alma ve sunucuyu yeniden başlatma, Alperen'in onayıyla. `ui-sekiz` dalında başka bir oturumun işi var; `App.jsx` çakışabilir.
