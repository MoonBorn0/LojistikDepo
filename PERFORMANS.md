# Performans iyileştirmeleri (11.12.2026)

İlgili commit'ler: `83ad302` (liste uçları, yenilemeler, yazımlar, lazy yükleme), `76fb5f3` (konumun veritabanına yazılması).

## Özet

| Ölçüm | Önce | Sonra | Değişim |
|---|---:|---:|---:|
| `/api/vehicles` yanıt boyutu | 14,21 MB | 33,0 KB | **−%99,8** |
| `/api/vehicles` yanıt süresi | 447 ms | 19 ms | **−%95,8** |
| `/api/warehouses` yanıt boyutu | 14,20 MB | 30,2 KB | **−%99,8** |
| `/api/warehouses` yanıt süresi | 370 ms | 16 ms | **−%95,8** |
| `/api/sales/today` yanıt süresi | 1.979 ms | 129 ms | **−%93,5** |
| `/api/active-routes` yanıt boyutu | 1,24 MB | 116 KB | **−%90,6** |
| Genel bakışın sipariş sayıları için çektiği veri | 454 KB | 29 B | **−%99,99** |
| Genel bakış sayfasının 1 dakikada çektiği API verisi | ~1,33 GB¹ | 459 KB | **−%99,97** |
| Arayüz ana JS paketi | 1,59 MB | 545 KB | **−%65,8** |
| Hareket eden kamyon başına tik başı veritabanı yazımı | 3 | 0–2² | **−%33 ile −%100** |
| Kamyon dağıtımında "transaction başlatılamadı" hatası | 2 / ~2 dk | 0 / ~15 dk | **−%100** |

¹ Hesaplanan değer: ölçülen 47 `data_changed` olayı/dk × olay başına yeniden çekilen araç ve depo listeleri (14,21 + 14,20 MB). Ara adımda tarayıcıda ölçülen değer 6.313 KB/dk idi; son adım bunu **%92,7** düşürdü.

² Önce her tikte sürüş/yakıt, konum ve adım için 3 ayrı yazım vardı. Artık sürüş, yakıt ve konum tek yazımda toplanıyor; yanına adım yazımı ekleniyor. Araç o tikte bir adım ilerlemediyse hiç yazım yapılmıyor. 1x'te kamyon tiklerin yaklaşık %80'inde adım atmadığı için (70 km/s, rota başına ~10 nokta/km), yazımların yaklaşık %80'i kalktı. Bu oran hesaplanmış bir değer.

## Neler değişti

1. **Liste uçları küçüldü.** `/api/vehicles` ve `/api/warehouses` artık her aracın ve deponun tüm geçmiş teslimatlarını rota koordinatlarıyla birlikte döndürmüyor. Yalnızca süren (Yolda/Sırada) teslimatları rotasız döndürüyorlar. Rotalar `/api/active-routes` ve `route_started` olayıyla ayrıca geliyor.
2. **Rota listesi seyreltildi.** `/api/active-routes` çizim için rota başına en çok yaklaşık 400 nokta döndürüyor. Hareket hesabı sunucuda tam rotayla yapılmaya devam ediyor.
3. **N+1 sorgu kaldırıldı.** `/api/sales/today` her sipariş için ayrı sorgu atıyordu; atanan aracın tüm geçmişini de çekiyordu. Artık günün siparişlerinin teslimatlarını tek toplu sorguda alıyor.
4. **Genel bakışa özet uç eklendi.** `/api/customer-orders/summary` yalnızca `{ open, dispatching }` döndürüyor. Genel bakış artık tüm siparişleri indirmiyor.
5. **Yenilemeler toplandı.** Art arda gelen `data_changed` olayları 600 ms bekleyip tek yenilemede birleştiriliyor. Drone ekranı bataryayı her 2 sn'de bir tüm veriyi yeniden çekerek değil, gelen olaydan güncelliyor.
6. **Sayfalar gerektiğinde yükleniyor.** Sayfalar `React.lazy` ile yalnızca açıldıklarında yükleniyor. İlk açılışta yalnızca genel bakış ve giriş ekranı iniyor.
7. **Veritabanı yazımları birleştirildi.** Worker'ın tik başına yazımları birleştirildi. Kamyon dağıtım transaction'ı, bağlantı havuzu meşgulken 2 sn'de vazgeçmek yerine 10 sn'ye kadar bekliyor.
8. **Geçmiş her gece yedeğe taşınıyor.** Gece 00:00 yedeği biten kayıtları `backend/backups` altına taşıyor. Tablolar sınırsız büyümediği için sorgular zamanla yavaşlamıyor. İlk elle yedekte 9.640 kayıt taşındı.

## Nasıl ölçüldü

- **Yanıt boyutu ve süresi:** `curl -w "%{size_download} %{time_total}"` ile, aynı veritabanında, değişiklikten hemen önce ve hemen sonra ölçüldü. Karşılaştırma yedek alınmadan önce yapıldı; yedekten sonra veri küçüldüğü için sonraki ölçümler karşılaştırmaya katılmadı.
- **Sayfa trafiği:** Headless Chrome (puppeteer) ile genel bakış sayfası 60 sn açık tutuldu ve `:5000/api/` yanıtlarının toplam boyutu sayıldı.
- **Olay sıklığı:** `socket.io-client` ile 60 sn dinlenip olay türlerine göre sayıldı.
- **Paket boyutu:** `vite build` çıktısındaki ana `index-*.js` dosyası.

## Kalan fırsatlar

- `route_started` olayı rotayı tam çözünürlükte gönderiyor (dakikada ~1,6 MB). Rota listesindeki gibi seyreltilebilir.
- `/api/customer-orders` hâlâ tüm siparişleri müşteri bilgisiyle döndürüyor. Sipariş ve tedarik sayfasına sayfalama eklenebilir.
