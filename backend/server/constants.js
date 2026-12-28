// Araç, sürücü, yakıt ve simülasyon sabitleri

function register(ctx) {
  const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';

  // Şehir içi drone sınırları
  const DRONE_MAX_PAYLOAD_KG = 2;
  const DRONE_MAX_RANGE_KM = 15; // depodan müşteriye tek yön, kuş uçuşu
  const DRONE_HOME_RADIUS_KM = 1; // drone bu mesafedeki depoya bağlı sayılır
  const PLANE_MIN_DISTANCE_KM = 400; // aktarma merkezine bu mesafenin üstünde uçak tercih edilir
  const DRONE_BATTERY_RESERVE_PCT = 20;
  // AETR sürücü çalışma süresi (yalnızca TRUCK için)
  const DRIVER_MAX_CONTINUOUS_H = 4.5;
  const DRIVER_BREAK_H = 0.75;
  const DRIVER_MAX_DAILY_H = 9;
  const DRIVER_DAILY_REST_H = 11;
  const TRUCK_AVG_SPEED_KMH = 70;
  const TRUCK_REACH_KM = 1000;
  const VAN_AVG_SPEED_KMH = 40;
  // Kamyon ve transit yakıtı: ortalama tüketim, yolda yakıt alma eşiği ve süresi
  const TRUCK_FUEL_L_PER_KM = 0.38;
  const VAN_FUEL_L_PER_KM = 0.11;
  const VAN_MAX_CUSTOMERS = 8;
  const VAN_GROUP_WAIT_SIM_H = 0.75;
  const DRONE_TO_VAN_WAIT_SIM_H = 0.5;
  const TRUCK_REFUEL_THRESHOLD = 0.15; // depo %15'in altına inince istasyonda durur
  const TRUCK_REFUEL_AT_REST_BELOW = 0.4; // mola başlarken depo %40'ın altındaysa molada doldurulur
  const TRUCK_REFUEL_H = 20 / 60;
  const BREAKDOWN_REPAIR_H = 8; // arızalanan araç bu kadar simülasyon saati sonra servise döner
  const DRONE_BATTERY_PER_KM = 70 / (DRONE_MAX_RANGE_KM * 2); // 15 km gidiş-dönüşte yaklaşık %70
  // Daily report estimation constants. Delivery has no fuel-liter column, so cost is converted at 45 TL/L.
  const DAILY_REPORT_FUEL_PRICE_PER_LITER = 45;
  const DAILY_REPORT_TRUCK_CO2_KG_PER_LITER = 2.68;
  const DAILY_REPORT_PLANE_CO2_KG_PER_KM = 0.90;
  const DAILY_REPORT_DRONE_CO2_KG_PER_KM = 0.02;

  // SİMÜLASYON SAATİ: 1x gerçek zamandır; her tikte (1 sn) simulationSpeed sim saniyesi ilerler
  // (60x: 1 saat = 1 dk, 1440x: 1 gün = 1 dk). Araç hareketi, sürücü süresi, bakım, şarj, satış sıklığı,
  // teslimat saat aralığı ve bildirim saatleri bu saate göre işler.
  const SIM_HOURS_PER_TICK = 1 / 3600;
  // Araç ortalama hızları (km/s); rota adımları bu hızla ve simülasyon saatine göre ilerler
  const VEHICLE_SPEED_KMH = { TRUCK: TRUCK_AVG_SPEED_KMH, VAN: VAN_AVG_SPEED_KMH, DRONE: 60, PLANE: 750 };
  const DRONE_FULL_CHARGE_H = 1; // drone bataryası boştan dolana 1 sim saati
  const AUTO_SALE_EVERY_SIM_MIN = 15; // otomatik müşteri siparişi sıklığı
  const TRUCK_GROUP_WAIT_SIM_H = 2; // 3'ten az siparişli grup en çok bu kadar bekler
  // Şehirler arası hat taşıması boş kasa stok yerleştirme ve birleştirme sınırları
  const LINE_HAUL_FILL_CAPACITY_RATIO = 0.85;
  const LINE_HAUL_FILL_CITY_MAX_SHARE = 0.6;
  const LINE_HAUL_FILL_MIN_UNITS = 5;
  const LINE_HAUL_FILL_TARGET_UNITS = 120; // mağaza satışı ürün başına günde yaklaşık 10 adet eritir
  const LINE_HAUL_FILL_REORDER_UNITS = 40;
  const LINE_HAUL_FILL_DEMAND_WINDOW_DAYS = 7;
  const LINE_HAUL_MERGE_MAX_DETOUR_RATIO = 0.15;
  const LINE_HAUL_MERGE_MAX_HUBS = 3;

  Object.assign(ctx, {
    AI_SERVICE_URL, DRONE_MAX_PAYLOAD_KG, DRONE_MAX_RANGE_KM, DRONE_HOME_RADIUS_KM, PLANE_MIN_DISTANCE_KM,
    DRONE_BATTERY_RESERVE_PCT, DRIVER_MAX_CONTINUOUS_H, DRIVER_BREAK_H, DRIVER_MAX_DAILY_H,
    DRIVER_DAILY_REST_H, TRUCK_AVG_SPEED_KMH, TRUCK_REACH_KM, VAN_AVG_SPEED_KMH, TRUCK_FUEL_L_PER_KM, VAN_FUEL_L_PER_KM,
    VAN_MAX_CUSTOMERS, VAN_GROUP_WAIT_SIM_H, DRONE_TO_VAN_WAIT_SIM_H, TRUCK_REFUEL_THRESHOLD,
    TRUCK_REFUEL_AT_REST_BELOW, TRUCK_REFUEL_H, BREAKDOWN_REPAIR_H, DRONE_BATTERY_PER_KM,
    DAILY_REPORT_FUEL_PRICE_PER_LITER, DAILY_REPORT_TRUCK_CO2_KG_PER_LITER, DAILY_REPORT_PLANE_CO2_KG_PER_KM,
    DAILY_REPORT_DRONE_CO2_KG_PER_KM, SIM_HOURS_PER_TICK, VEHICLE_SPEED_KMH, DRONE_FULL_CHARGE_H,
    AUTO_SALE_EVERY_SIM_MIN, TRUCK_GROUP_WAIT_SIM_H, LINE_HAUL_FILL_CAPACITY_RATIO,
    LINE_HAUL_FILL_CITY_MAX_SHARE, LINE_HAUL_FILL_MIN_UNITS, LINE_HAUL_FILL_DEMAND_WINDOW_DAYS,
    LINE_HAUL_FILL_TARGET_UNITS, LINE_HAUL_FILL_REORDER_UNITS,
    LINE_HAUL_MERGE_MAX_DETOUR_RATIO, LINE_HAUL_MERGE_MAX_HUBS
  });
}

module.exports = { register };
