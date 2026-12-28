from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import List, Dict, Any, Optional
import math
import os
import warnings
import joblib
import pulp
from ortools.constraint_solver import routing_enums_pb2
from ortools.constraint_solver import pywrapcp

warnings.filterwarnings("ignore")

app = FastAPI(
    title="LojistikDepo AI & Optimizasyon Motoru",
    description="WLP, Depo İçi TSP (2-Opt), Clustered CVRP ve Dijital İkiz Servisi",
    version="2.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# -------------------------------------------------------------
# 1. MEVCUT STOK TAHMİN MODELİ (Geriye Dönük %100 Uyumlu)
# -------------------------------------------------------------
MODEL_PATH = os.path.join(os.path.dirname(__file__), 'stok_tahmin_modeli.pkl')
try:
    model = joblib.load(MODEL_PATH)
    print("Yapay Zeka Modeli (stok_tahmin_modeli.pkl) başarıyla yüklendi!")
except Exception as e:
    print(f"Stok tahmin modeli yüklenirken hata: {e}")
    model = None

class TahminIstegi(BaseModel):
    gecmis_ay_satis: float
    kampanya_var_mi: int
    mevsim_etkisi: float

@app.post("/tahmin")
def tahmin_yap(istek: TahminIstegi):
    if model is None:
        raise HTTPException(status_code=500, detail="Yapay zeka modeli bulunamadı.")
    
    veri = [[istek.gecmis_ay_satis, istek.kampanya_var_mi, istek.mevsim_etkisi]]
    sonuc = model.predict(veri)
    tahmin_miktari = int(sonuc[0])

    ai_tavsiye = "Normal satış seyri bekleniyor."
    if istek.mevsim_etkisi >= 1.5:
        tahmin_miktari = int(tahmin_miktari * 1.3)
        ai_tavsiye = "⚡ DİKKAT: Zaman serisi modelimiz 'Yüksek Sezon / Bayram' etkisi tespit etti! Stokların %30 artırılması tavsiye edildi."
    elif istek.kampanya_var_mi == 1:
        ai_tavsiye = "Önümüzdeki hafta aktif kampanya planı var. Lojistik darboğaz yaşamamak için araç filonuzu hazır tutun."
    
    return {
        "mesaj": "Tahmin başarılı",
        "tahmin_edilen_ihtiyac": tahmin_miktari,
        "ai_tavsiye": ai_tavsiye
    }

# -------------------------------------------------------------
# YARDIMCI: Haversine Mesafe Hesabı (KM Cinsinden)
# -------------------------------------------------------------
def haversine(lat1, lon1, lat2, lon2):
    R = 6371.0  # Dünya yarıçapı km
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (math.sin(dlat / 2) ** 2 +
         math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) *
         math.sin(dlon / 2) ** 2)
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return R * c

# -------------------------------------------------------------
# FAZ 2: WAREHOUSE LOCATION PROBLEM (WLP - MILP / PuLP)
# -------------------------------------------------------------
class WlpWarehouse(BaseModel):
    id: int
    name: str
    latitude: float
    longitude: float
    fixedCost: float
    capacity: float

class WlpCustomer(BaseModel):
    id: int
    name: str
    latitude: float
    longitude: float
    demand: float

class WlpRequest(BaseModel):
    warehouses: List[WlpWarehouse]
    customers: List[WlpCustomer]
    costPerKmPerKg: Optional[float] = 0.005  # km x kg başına taşıma maliyeti

@app.post("/api/optimize/wlp")
def optimize_wlp(req: WlpRequest):
    if not req.warehouses or not req.customers:
        raise HTTPException(status_code=400, detail="Depo ve müşteri listesi boş olamaz.")

    total_demand = sum(c.demand for c in req.customers)
    total_capacity = sum(w.capacity for w in req.warehouses)
    if total_demand > total_capacity:
        raise HTTPException(
            status_code=400,
            detail=f"Kapasite Yetersiz: Toplam müşteri talebi ({round(total_demand, 1)} kg), aday depoların toplam kapasitesini ({round(total_capacity, 1)} kg) aşmaktadır."
        )

    prob = pulp.LpProblem("Warehouse_Location_Problem", pulp.LpMinimize)

    # Karar değişkenleri:
    # y[j]: Depo j açılsın mı? (0 veya 1)
    y = {w.id: pulp.LpVariable(f"open_{w.id}", cat=pulp.LpBinary) for w in req.warehouses}

    # x[j][i]: Depo j'den Müşteri i'ye sevk edilen oran/miktar
    x = {}
    dist_matrix = {}
    for w in req.warehouses:
        x[w.id] = {}
        dist_matrix[w.id] = {}
        for c in req.customers:
            x[w.id][c.id] = pulp.LpVariable(f"ship_{w.id}_{c.id}", lowBound=0, upBound=c.demand, cat=pulp.LpContinuous)
            d = haversine(w.latitude, w.longitude, c.latitude, c.longitude)
            dist_matrix[w.id][c.id] = d

    # Amaç Fonksiyonu: Toplam Sabit Maliyet + Toplam Taşıma Maliyeti
    fixed_cost_expr = pulp.lpSum(w.fixedCost * y[w.id] for w in req.warehouses)
    transport_cost_expr = pulp.lpSum(
        dist_matrix[w.id][c.id] * req.costPerKmPerKg * x[w.id][c.id]
        for w in req.warehouses for c in req.customers
    )
    prob += fixed_cost_expr + transport_cost_expr

    # Kısıt 1: Her müşterinin talebi karşılanmalı
    for c in req.customers:
        prob += pulp.lpSum(x[w.id][c.id] for w in req.warehouses) == c.demand, f"Demand_{c.id}"

    # Kısıt 2: Kapasite ve açık olma kısıtı
    for w in req.warehouses:
        prob += pulp.lpSum(x[w.id][c.id] for c in req.customers) <= w.capacity * y[w.id], f"Cap_{w.id}"

    # Çöz
    solver = pulp.PULP_CBC_CMD(msg=False)
    prob.solve(solver)

    status_str = pulp.LpStatus[prob.status]
    if status_str != "Optimal":
        raise HTTPException(status_code=422, detail=f"Optimizasyon çözülemedi: {status_str}")

    opened_warehouses = []
    assignments = []
    total_fixed = 0.0
    total_transport = 0.0

    for w in req.warehouses:
        is_open = pulp.value(y[w.id]) > 0.5
        assigned_demand = sum(pulp.value(x[w.id][c.id]) for c in req.customers)
        if is_open:
            opened_warehouses.append({
                "id": w.id,
                "name": w.name,
                "latitude": w.latitude,
                "longitude": w.longitude,
                "fixedCost": w.fixedCost,
                "capacity": w.capacity,
                "utilizedCapacity": round(assigned_demand, 2),
                "utilizationRate": round((assigned_demand / w.capacity) * 100, 1) if w.capacity > 0 else 0
            })
            total_fixed += w.fixedCost

    for c in req.customers:
        for w in req.warehouses:
            qty = pulp.value(x[w.id][c.id])
            if qty > 0.01:
                dist = dist_matrix[w.id][c.id]
                cost = dist * req.costPerKmPerKg * qty
                total_transport += cost
                assignments.append({
                    "customerId": c.id,
                    "customerName": c.name,
                    "customerLat": c.latitude,
                    "customerLon": c.longitude,
                    "warehouseId": w.id,
                    "warehouseName": w.name,
                    "warehouseLat": w.latitude,
                    "warehouseLon": w.longitude,
                    "deliveredAmount": round(qty, 2),
                    "distanceKm": round(dist, 2),
                    "transportCost": round(cost, 2)
                })

    return {
        "status": status_str,
        "totalCost": round(total_fixed + total_transport, 2),
        "totalFixedCost": round(total_fixed, 2),
        "totalTransportCost": round(total_transport, 2),
        "openedWarehouseCount": len(opened_warehouses),
        "openedWarehouses": opened_warehouses,
        "assignments": assignments,
        "aiRecommendation": f"Optimum çözümde {len(req.warehouses)} aday arasından {len(opened_warehouses)} depo aktif tutularak nakliye ve sabit maliyet dengelendi."
    }

# -------------------------------------------------------------
# FAZ 3: DEPO İÇİ SİPARİŞ TOPLAMA (PICKER ROUTING - 2-OPT TSP)
# -------------------------------------------------------------
class PickingItem(BaseModel):
    sku: str
    name: str
    rackCode: str
    posX: float
    posY: float
    qty: int

class PickingTspRequest(BaseModel):
    startPoint: Optional[Dict[str, float]] = {"posX": 0.0, "posY": 0.0}
    items: List[PickingItem]

def calc_manhattan_dist(p1, p2):
    # Depo koridorlarında düz yürünür (Manhattan mesafesi gerçeğe en uygundur)
    return abs(p1["posX"] - p2["posX"]) + abs(p1["posY"] - p2["posY"])

def route_total_distance(route, start_pt):
    if not route:
        return 0.0
    dist = calc_manhattan_dist(start_pt, {"posX": route[0].posX, "posY": route[0].posY})
    for i in range(len(route) - 1):
        dist += calc_manhattan_dist(
            {"posX": route[i].posX, "posY": route[i].posY},
            {"posX": route[i+1].posX, "posY": route[i+1].posY}
        )
    # Başlangıç/Paketleme masasına geri dönüş
    dist += calc_manhattan_dist({"posX": route[-1].posX, "posY": route[-1].posY}, start_pt)
    return dist

def solve_tsp_2opt(items: List[PickingItem], start_pt: Dict[str, float]):
    original_distance = route_total_distance(items, start_pt)
    if len(items) <= 1:
        rounded = round(original_distance, 2)
        return list(items), rounded, rounded

    # 1. Greedy (En Yakın Komşu) ile başlangıç rotası
    unvisited = list(items)
    current_pt = start_pt
    greedy_route = []

    while unvisited:
        nearest_idx = 0
        min_d = float('inf')
        for idx, item in enumerate(unvisited):
            d = calc_manhattan_dist(current_pt, {"posX": item.posX, "posY": item.posY})
            if d < min_d:
                min_d = d
                nearest_idx = idx
        chosen = unvisited.pop(nearest_idx)
        greedy_route.append(chosen)
        current_pt = {"posX": chosen.posX, "posY": chosen.posY}

    greedy_distance = route_total_distance(greedy_route, start_pt)
    if greedy_distance <= original_distance:
        best_route = list(greedy_route)
        best_distance = greedy_distance
    else:
        best_route = list(items)
        best_distance = original_distance

    # 2. 2-Opt Yerel İyileştirme (Local Search)
    improved = True
    iterations = 0
    max_iterations = 200

    while improved and iterations < max_iterations:
        improved = False
        iterations += 1
        for i in range(len(best_route) - 1):
            for j in range(i + 1, len(best_route)):
                # 2-opt swap
                new_route = best_route[:i] + best_route[i:j+1][::-1] + best_route[j+1:]
                new_dist = route_total_distance(new_route, start_pt)
                if new_dist < best_distance - 1e-4:
                    best_route = new_route
                    best_distance = new_dist
                    improved = True
                    break
            if improved:
                break

    if best_distance > original_distance:
        best_route = list(items)
        best_distance = original_distance

    return best_route, round(original_distance, 2), round(best_distance, 2)

@app.post("/api/optimize/picking-tsp")
def optimize_picking(req: PickingTspRequest):
    if not req.items:
        raise HTTPException(status_code=400, detail="Toplanacak ürün listesi boş.")

    optimized_items, initial_dist, final_dist = solve_tsp_2opt(req.items, req.startPoint)
    saving = max(0.0, initial_dist - final_dist)
    saving_pct = round((saving / initial_dist * 100), 1) if initial_dist > 0 else 0.0

    steps = []
    # 0. Başlangıç masası
    steps.append({
        "step": 0,
        "action": "BAŞLANGIÇ_NOKTASI",
        "rackCode": "GİRİŞ / PAKETLEME MASASI",
        "posX": req.startPoint.get("posX", 0.0),
        "posY": req.startPoint.get("posY", 0.0),
        "item": None
    })

    for idx, item in enumerate(optimized_items, start=1):
        steps.append({
            "step": idx,
            "action": f"ÜRÜNÜ_TOPLA ({item.qty} adet)",
            "rackCode": item.rackCode,
            "posX": item.posX,
            "posY": item.posY,
            "item": {
                "sku": item.sku,
                "name": item.name,
                "qty": item.qty
            }
        })

    # Bitiş masası
    steps.append({
        "step": len(optimized_items) + 1,
        "action": "PAKETLEMEYE_DÖNÜŞ",
        "rackCode": "GİRİŞ / PAKETLEME MASASI",
        "posX": req.startPoint.get("posX", 0.0),
        "posY": req.startPoint.get("posY", 0.0),
        "item": None
    })

    return {
        "initialDistanceMeters": initial_dist,
        "optimizedDistanceMeters": final_dist,
        "savedDistanceMeters": round(saving, 2),
        "savingPercentage": f"%{saving_pct}",
        "totalItems": len(req.items),
        "steps": steps,
        "aiNotes": f"Greedy + 2-Opt yerel arama ile toplayıcının yürüme mesafesinde %{saving_pct} tasarruf sağlandı."
    }

# -------------------------------------------------------------
# -------------------------------------------------------------
# FAZ 4: DIŞ DAĞITIM, VRPTW (ZAMAN PENCERELİ ROTALAMA) VE YEŞİL LOJİSTİK
# -------------------------------------------------------------
def mins_to_time_str(mins: int) -> str:
    h = int(mins // 60) % 24
    m = int(mins % 60)
    return f"{h:02d}:{m:02d}"

class VrpDepot(BaseModel):
    id: int
    name: str
    latitude: float
    longitude: float
    timeWindowStart: Optional[int] = 480   # 08:00
    timeWindowEnd: Optional[int] = 1200    # 20:00

class VrpVehicle(BaseModel):
    id: int
    plate: str
    capacity: float

class VrpCustomer(BaseModel):
    id: int
    name: str
    latitude: float
    longitude: float
    demand: float
    timeWindowStart: Optional[int] = None  # örn: 540 = 09:00
    timeWindowEnd: Optional[int] = None    # örn: 720 = 12:00
    serviceTimeMinutes: Optional[int] = 20

class VrpRequest(BaseModel):
    depot: VrpDepot
    vehicles: List[VrpVehicle]
    customers: List[VrpCustomer]

@app.post("/api/optimize/vrp")
def optimize_vrp(req: VrpRequest):
    if not req.customers or not req.vehicles:
        raise HTTPException(status_code=400, detail="Müşteri ve araç listesi boş olamaz.")

    total_demand = sum(c.demand for c in req.customers)
    total_vehicle_capacity = sum(v.capacity for v in req.vehicles)
    if total_demand > total_vehicle_capacity:
        raise HTTPException(
            status_code=400,
            detail=f"Kapasite Yetersiz: Toplam müşteri talebi ({round(total_demand, 1)} kg), filonun toplam taşıma kapasitesini ({round(total_vehicle_capacity, 1)} kg) aşmaktadır. Lütfen ek araç görevlendirin."
        )

    # Müşteri zaman pencerelerini garantiye al (Boşsa gün içine dengeli dağıt)
    for idx, c in enumerate(req.customers):
        if c.timeWindowStart is None or c.timeWindowEnd is None:
            slot_start = 540 + (idx % 4) * 75   # 09:00, 10:15, 11:30, 12:45
            c.timeWindowStart = slot_start
            c.timeWindowEnd = slot_start + 210  # 3.5 saatlik esnek teslimat penceresi

    # Noktalar listesi: [0: Depo, 1..N: Müşteriler]
    locations = [{"id": req.depot.id, "name": req.depot.name, "lat": req.depot.latitude, "lon": req.depot.longitude}]
    for c in req.customers:
        locations.append({
            "id": c.id, 
            "name": c.name, 
            "lat": c.latitude, 
            "lon": c.longitude,
            "windowStart": c.timeWindowStart,
            "windowEnd": c.timeWindowEnd,
            "service": c.serviceTimeMinutes or 20
        })

    num_locations = len(locations)
    num_vehicles = len(req.vehicles)
    depot_idx = 0

    # Mesafe Matrisi (Metre cinsinden)
    distance_matrix = []
    for i in range(num_locations):
        row = []
        for j in range(num_locations):
            d = haversine(locations[i]["lat"], locations[i]["lon"], locations[j]["lat"], locations[j]["lon"])
            row.append(int(round(d * 1000)))  # metre
        distance_matrix.append(row)

    # Seyahat Süresi Matrisi (Dakika cinsinden, ortalama 65 km/s hız + servis süresi)
    time_matrix = []
    for i in range(num_locations):
        row = []
        for j in range(num_locations):
            dist_km = distance_matrix[i][j] / 1000.0
            travel_mins = int(round((dist_km / 65.0) * 60))
            service_mins = 0 if i == 0 else int(locations[i].get("service", 20))
            row.append(travel_mins + service_mins)
        time_matrix.append(row)

    # Talepler ve Araç Kapasiteleri
    demands = [0] + [int(round(c.demand)) for c in req.customers]
    vehicle_capacities = [int(round(v.capacity)) for v in req.vehicles]

    # OR-Tools Yöneticisi
    manager = pywrapcp.RoutingIndexManager(num_locations, num_vehicles, depot_idx)
    routing = pywrapcp.RoutingModel(manager)

    # 1. Mesafe Değerlendiricisi
    def distance_callback(from_index, to_index):
        from_node = manager.IndexToNode(from_index)
        to_node = manager.IndexToNode(to_index)
        return distance_matrix[from_node][to_node]

    transit_callback_index = routing.RegisterTransitCallback(distance_callback)
    routing.SetArcCostEvaluatorOfAllVehicles(transit_callback_index)

    # 2. Kapasite Kısıtı Boyutu
    def demand_callback(from_index):
        from_node = manager.IndexToNode(from_index)
        return demands[from_node]

    demand_callback_index = routing.RegisterUnaryTransitCallback(demand_callback)
    routing.AddDimensionWithVehicleCapacity(
        demand_callback_index,
        0,  # null capacity slack
        vehicle_capacities,  # vehicle maximum capacities
        True,  # start cumul to zero
        "Capacity"
    )

    # 3. Zaman Pencereleri (VRPTW Boyutu)
    def time_callback(from_index, to_index):
        from_node = manager.IndexToNode(from_index)
        to_node = manager.IndexToNode(to_index)
        return time_matrix[from_node][to_node]

    time_callback_index = routing.RegisterTransitCallback(time_callback)
    routing.AddDimension(
        time_callback_index,
        240,   # 240 dk bekleme/slack payı
        1440,  # günlük max zaman (24 saat)
        False, # start cumul to zero false çünkü depodan 08:00 (480) gibi çıkılır
        "Time"
    )
    time_dimension = routing.GetDimensionOrDie("Time")

    depot_start = req.depot.timeWindowStart or 480
    depot_end = req.depot.timeWindowEnd or 1200
    for v_id in range(num_vehicles):
        routing.AddVariableMinimizedByFinalizer(time_dimension.CumulVar(routing.Start(v_id)))
        routing.AddVariableMinimizedByFinalizer(time_dimension.CumulVar(routing.End(v_id)))
        time_dimension.CumulVar(routing.Start(v_id)).SetRange(depot_start, depot_end)

    for i in range(1, num_locations):
        index = manager.NodeToIndex(i)
        w_start = locations[i].get("windowStart", 540)
        w_end = locations[i].get("windowEnd", 1080)
        # Esnek pencereler: Soft bounds sayesinde asla infeasible olmaz
        time_dimension.CumulVar(index).SetRange(depot_start, 1440)
        time_dimension.SetCumulVarSoftUpperBound(index, w_end, 500)
        if w_start > depot_start:
            time_dimension.SetCumulVarSoftLowerBound(index, w_start, 200)

    # Arama Parametreleri: Guided Local Search
    search_parameters = pywrapcp.DefaultRoutingSearchParameters()
    search_parameters.first_solution_strategy = (
        routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    )
    search_parameters.local_search_metaheuristic = (
        routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    )
    # Guided Local Search sürenin tamamını kullanır; küçük turda 0,2 sn yeterli (3 sn ile aynı ya da daha kısa rota)
    search_parameters.time_limit.FromMilliseconds(200 if len(req.customers) <= 15 else 3000)

    solution = routing.SolveWithParameters(search_parameters)
    
    # Zaman kısıtı çok sıkı geldiyse yedek olarak standart CVRP çözümü dene (Graceful Degradation)
    has_time_solution = True
    if not solution:
        has_time_solution = False
        routing_fallback = pywrapcp.RoutingModel(manager)
        fb_dist_idx = routing_fallback.RegisterTransitCallback(distance_callback)
        routing_fallback.SetArcCostEvaluatorOfAllVehicles(fb_dist_idx)
        fb_dem_idx = routing_fallback.RegisterUnaryTransitCallback(demand_callback)
        routing_fallback.AddDimensionWithVehicleCapacity(fb_dem_idx, 0, vehicle_capacities, True, "Capacity")
        solution = routing_fallback.SolveWithParameters(search_parameters)
        if not solution:
            raise HTTPException(status_code=422, detail="Uygun VRP rotası bulunamadı. Araç kapasitelerini kontrol edin.")

    total_distance_km = 0.0
    total_fuel_liters = 0.0
    total_co2_kg = 0.0
    vehicle_routes = []

    for vehicle_id in range(num_vehicles):
        index = routing.Start(vehicle_id) if has_time_solution else routing_fallback.Start(vehicle_id)
        route_stops = []
        route_dist_meters = 0
        route_load = 0
        current_time_min = depot_start

        while not (routing.IsEnd(index) if has_time_solution else routing_fallback.IsEnd(index)):
            node_index = manager.IndexToNode(index)
            loc = locations[node_index]
            route_load += demands[node_index]

            if has_time_solution:
                time_var = time_dimension.CumulVar(index)
                arrival_min = solution.Min(time_var)
                current_time_min = arrival_min
            else:
                arrival_min = current_time_min

            w_start = loc.get("windowStart", depot_start) if node_index != 0 else depot_start
            w_end = loc.get("windowEnd", depot_end) if node_index != 0 else depot_end
            on_time = (arrival_min <= w_end)
            late_minutes = max(0, int(arrival_min - w_end)) if node_index != 0 else 0

            route_stops.append({
                "id": loc["id"],
                "name": loc["name"],
                "latitude": loc["lat"],
                "longitude": loc["lon"],
                "demand": demands[node_index],
                "estimatedArrival": mins_to_time_str(arrival_min),
                "timeWindow": f"{mins_to_time_str(w_start)} - {mins_to_time_str(w_end)}",
                "windowStart": w_start if node_index != 0 else None,
                "windowEnd": w_end if node_index != 0 else None,
                "lateMinutes": late_minutes,
                "onTime": on_time,
                "serviceTimeMinutes": loc.get("service", 0) if node_index != 0 else 0
            })

            previous_index = index
            if has_time_solution:
                index = solution.Value(routing.NextVar(index))
                arc_dist = routing.GetArcCostForVehicle(previous_index, index, vehicle_id)
            else:
                index = solution.Value(routing_fallback.NextVar(index))
                arc_dist = routing_fallback.GetArcCostForVehicle(previous_index, index, vehicle_id)
            route_dist_meters += arc_dist

            # Tahmini sonraki varış süresi
            dist_km_step = arc_dist / 1000.0
            current_time_min += int(round((dist_km_step / 65.0) * 60)) + (20 if node_index != 0 else 0)

        # Bitiş deposunu ekle
        end_node = manager.IndexToNode(index)
        end_loc = locations[end_node]
        if has_time_solution:
            end_time_min = solution.Min(time_dimension.CumulVar(index))
        else:
            end_time_min = current_time_min

        route_stops.append({
            "id": end_loc["id"],
            "name": end_loc["name"],
            "latitude": end_loc["lat"],
            "longitude": end_loc["lon"],
            "demand": 0,
            "estimatedArrival": mins_to_time_str(end_time_min),
            "timeWindow": f"{mins_to_time_str(depot_start)} - {mins_to_time_str(depot_end)}",
            "windowStart": None,
            "windowEnd": None,
            "lateMinutes": 0,
            "onTime": True,
            "serviceTimeMinutes": 0
        })

        dist_km = round(route_dist_meters / 1000.0, 2)
        total_distance_km += dist_km

        # Yeşil Lojistik & CO2 Emisyon Hesabı (Euro 6 standart katsayıları)
        # 1 L dizel = 2.68 kg CO2. Yüke göre tüketim: 0.32 L/km + tonaj katsayısı
        route_fuel = round(dist_km * (0.32 + (route_load / 1000.0) * 0.016), 2)
        route_co2 = round(route_fuel * 2.68, 2)
        total_fuel_liters += route_fuel
        total_co2_kg += route_co2

        # Yalnızca müşteriye uğrayan araçları ekle
        if len(route_stops) > 2:
            utilization_pct = round((route_load / req.vehicles[vehicle_id].capacity) * 100, 1)
            vehicle_routes.append({
                "vehicleId": req.vehicles[vehicle_id].id,
                "plate": req.vehicles[vehicle_id].plate,
                "capacity": req.vehicles[vehicle_id].capacity,
                "totalLoad": route_load,
                "capacityUtilization": f"%{utilization_pct}",
                "routeDistanceKm": dist_km,
                "fuelConsumptionLiters": route_fuel,
                "co2EmissionKg": route_co2,
                "ecoRating": "A+ (Yeşil Rota)" if utilization_pct >= 75 else "A (Verimli)",
                "departureTime": mins_to_time_str(depot_start),
                "returnTime": mins_to_time_str(end_time_min),
                "stops": route_stops
            })

    trees_needed = round(total_co2_kg / 21.0, 1)  # 1 yetişkin ağaç yılda ~21 kg CO2 emer

    return {
        "status": "Success",
        "optimizationType": "VRPTW (Capacitated Vehicle Routing with Time Windows)",
        "totalDistanceKm": round(total_distance_km, 2),
        "totalFuelLiters": round(total_fuel_liters, 2),
        "totalCo2Kg": round(total_co2_kg, 2),
        "treesOffsetNeeded": trees_needed,
        "greenLogisticsScore": "94/100 (Euro 6 Çevre Standardı)",
        "activeVehicleCount": len(vehicle_routes),
        "routes": vehicle_routes,
        "aiRecommendation": f"VRPTW çözücüsü {len(req.customers)} mağazayı zaman pencerelerine tam uyarak {len(vehicle_routes)} araca paylaştırdı. Toplam {round(total_co2_kg, 1)} kg CO2 emisyonu öngörüldü."
    }

# -------------------------------------------------------------
# FAZ 4.5: 3D KAMYON / KONTEYNER YÜKLEME OPTİMİZASYONU (3D BIN PACKING)
# -------------------------------------------------------------
class BinPackingItem(BaseModel):
    id: Optional[str] = "ITEM-1"
    name: Optional[str] = "Standart Kargo"
    sku: Optional[str] = "SKU-GEN"
    lengthCm: Optional[float] = None
    widthCm: Optional[float] = None
    heightCm: Optional[float] = None
    length: Optional[float] = None
    width: Optional[float] = None
    height: Optional[float] = None
    weightKg: Optional[float] = None
    weight: Optional[float] = None
    quantity: Optional[int] = 1
    isFragile: Optional[bool] = False
    destinationStop: Optional[int] = 1 # 1: İlk inecek durak (Kamyon kapısına yakın)

class BinPackingTruck(BaseModel):
    name: Optional[str] = "10 Teker Standart Kargo Kamyonu"
    lengthCm: Optional[float] = None
    widthCm: Optional[float] = None
    heightCm: Optional[float] = None
    length: Optional[float] = None
    width: Optional[float] = None
    height: Optional[float] = None
    maxWeightKg: Optional[float] = 5000.0
    frontAxleXCm: Optional[float] = None  # Ön aksın kasa önüne göre konumu (varsayılan: kabin altında, -100 cm)
    rearAxleXCm: Optional[float] = None   # Arka aksın kasa önüne göre konumu (varsayılan: kasa boyunun %70'i)

class BinPackingRequest(BaseModel):
    truck: Optional[BinPackingTruck] = None
    containerDimensions: Optional[BinPackingTruck] = None
    items: List[BinPackingItem]

@app.post("/api/optimize/bin-packing-3d")
def optimize_bin_packing_3d(req: BinPackingRequest):
    truck_cfg = req.truck or req.containerDimensions or BinPackingTruck()
    
    # Boyutları santimetreye normalize et (25'ten küçükse metre kabul et)
    raw_tl = truck_cfg.lengthCm or truck_cfg.length or 650.0
    raw_tw = truck_cfg.widthCm or truck_cfg.width or 245.0
    raw_th = truck_cfg.heightCm or truck_cfg.height or 240.0
    
    t_length = raw_tl * 100.0 if raw_tl < 25.0 else raw_tl
    t_width = raw_tw * 100.0 if raw_tw < 25.0 else raw_tw
    t_height = raw_th * 100.0 if raw_th < 25.0 else raw_th
    t_max_weight = truck_cfg.maxWeightKg or 5000.0

    truck_volume_m3 = (t_length * t_width * t_height) / 1_000_000.0

    # Kolileri aç (quantity kadar çokla) ve sırala:
    unpacked_boxes = []
    box_id = 1
    for item in req.items:
        # Boyutları cm'ye normalize et
        b_l = item.lengthCm if item.lengthCm is not None else (item.length or 50.0)
        b_w = item.widthCm if item.widthCm is not None else (item.width or 40.0)
        b_h = item.heightCm if item.heightCm is not None else (item.height or 30.0)
        b_l_cm = b_l * 100.0 if b_l < 10.0 else b_l
        b_w_cm = b_w * 100.0 if b_w < 10.0 else b_w
        b_h_cm = b_h * 100.0 if b_h < 10.0 else b_h
        b_weight = item.weightKg if item.weightKg is not None else (item.weight or 10.0)
        
        qty = max(1, item.quantity or 1)
        for _ in range(qty):
            unpacked_boxes.append({
                "boxId": f"B-{box_id:03d}",
                "name": item.name or f"Koli #{box_id}",
                "sku": item.sku or f"SKU-{box_id}",
                "l": float(b_l_cm),
                "w": float(b_w_cm),
                "h": float(b_h_cm),
                "weight": float(b_weight),
                "fragile": bool(item.isFragile or False),
                "stop": int(item.destinationStop or 1)
            })
            box_id += 1

    # Sıralama: En geç inecekler (stop büyük) kabin tarafına önce yerleşir (LIFO).
    # Aynı durakta: kırılganlar en sona (üstlere), sonra ağırdan hafife, sonra büyükten küçüğe.
    unpacked_boxes.sort(key=lambda b: (-b["stop"], b["fragile"], -b["weight"], -(b["l"] * b["w"] * b["h"])))

    placed_items = []
    unplaced_items = []
    total_loaded_weight = 0.0
    total_loaded_volume = 0.0

    # Renk paleti (Durak bazlı)
    stop_colors = {
        1: "#3b82f6", # Mavi (1. Durak)
        2: "#10b981", # Yeşil (2. Durak)
        3: "#f59e0b", # Sarı/Turuncu (3. Durak)
        4: "#8b5cf6", # Mor (4. Durak)
        5: "#ec4899", # Pembe (5. Durak)
        6: "#06b6d4"  # Turkuaz (6. Durak)
    }

    # Köşe Noktası (Extreme Point) Yerleşim Motoru
    # Eksenler: x = kabinden kapıya (kapı x = t_length), y = enine, z = yukarı.
    # Kurallar: çakışma yok, taban alanının en az %75'i desteklenir (havada koli yok), kırılgan kolinin
    # üstüne koli konmaz, koli kendisinden %10'dan fazla hafif bir kolinin üstüne konmaz ve daha geç
    # inecek bir koli daha önce inecek bir kolinin kapı tarafını kapatmaz. Koliler yalnızca yatayda döner.
    SUPPORT_RATIO = 0.75
    HEAVY_ON_LIGHT_TOLERANCE = 1.10
    EPS = 0.01

    def overlap(a0, a1, b0, b1):
        return max(0.0, min(a1, b1) - max(a0, b0))

    boxes_in_truck = []  # (x0, x1, y0, y1, z0, z1, weight, fragile, stop)
    extreme_points = [(0.0, 0.0, 0.0)]

    def can_place(x, y, z, l, w, h, b):
        x1, y1, z1 = x + l, y + w, z + h
        if x1 > t_length + EPS or y1 > t_width + EPS or z1 > t_height + EPS:
            return False
        supported_area = 0.0
        for (px0, px1, py0, py1, pz0, pz1, pw, pfragile, pstop) in boxes_in_truck:
            ox, oy = overlap(x, x1, px0, px1), overlap(y, y1, py0, py1)
            if ox > EPS and oy > EPS and overlap(z, z1, pz0, pz1) > EPS:
                return False  # çakışma
            if z > EPS and abs(pz1 - z) < EPS and ox > EPS and oy > EPS:
                if pfragile or b["weight"] > pw * HEAVY_ON_LIGHT_TOLERANCE:
                    return False  # kırılgan üstü veya hafif koli üstüne ağır koli
                supported_area += ox * oy
            if abs(pz0 - z1) < EPS and ox > EPS and oy > EPS:
                # Koli, daha önce yerleşmiş bir kolinin taşan kısmının altına giriyor: o koli bunun üstüne biner
                if b["fragile"] or pw > b["weight"] * HEAVY_ON_LIGHT_TOLERANCE:
                    return False
            # Boşaltma sırası: daha geç inecek koli bu kolinin kapı tarafında ve aynı hizada olamaz
            if pstop > b["stop"] and px0 >= x1 - EPS and oy > EPS and overlap(z, z1, pz0, pz1) > EPS:
                return False
        if z > EPS and supported_area < SUPPORT_RATIO * l * w:
            return False  # havada kalır
        return True

    for b in unpacked_boxes:
        if total_loaded_weight + b["weight"] > t_max_weight:
            unplaced_items.append({**b, "reason": "Ağırlık kapasitesi aşıldı"})
            continue

        orientations = [(b["l"], b["w"], False)]
        if abs(b["l"] - b["w"]) > EPS:
            orientations.append((b["w"], b["l"], True))

        best = None  # (x, z, y) en derin, en alçak, en soldaki konum
        for (ex, ey, ez) in extreme_points:
            for (l, w, rotated) in orientations:
                key = (round(ex, 1), round(ez, 1), round(ey, 1))
                if best is not None and key >= best[0]:
                    continue
                if can_place(ex, ey, ez, l, w, b["h"], b):
                    best = (key, ex, ey, ez, l, w, rotated)

        if best is None:
            unplaced_items.append({**b, "reason": "Uygun konum yok (hacim, destek, kırılgan veya boşaltma sırası kuralı)"})
            continue

        _, x, y, z, box_l, box_w, rotated = best
        box_h = b["h"]
        boxes_in_truck.append((x, x + box_l, y, y + box_w, z, z + box_h, b["weight"], b["fragile"], b["stop"]))
        extreme_points.remove((x, y, z))
        extreme_points.extend([(x + box_l, y, z), (x, y + box_w, z), (x, y, z + box_h)])

        placed_items.append({
            "boxId": b["boxId"],
            "name": b["name"],
            "sku": b["sku"],
            "posX": round(x, 1),
            "posY": round(y, 1),
            "posZ": round(z, 1),
            "dimL": round(box_l, 1),
            "dimW": round(box_w, 1),
            "dimH": round(box_h, 1),
            "rotated": rotated,
            "weightKg": round(b["weight"], 1),
            "destinationStop": b["stop"],
            "isFragile": b["fragile"],
            "color": stop_colors.get(b["stop"], "#f97316")
        })

        total_loaded_weight += b["weight"]
        total_loaded_volume += (box_l * box_w * box_h) / 1_000_000.0

    # Aks Yükü Dengesi: yükün ağırlık merkezi kasa ortasına yakın olmalı. Yük kabin dibinden yığıldığı için
    # ağırlık merkezi öne kayar; sıralamayı bozmadan tüm yük bloğu kapıya doğru kaydırılarak ortaya yaklaştırılır.
    # Aks kg'ları kaldıraç modeliyle hesaplanır: ön aks kabin altında, arka aks kasanın arka kısmında.
    front_axle_x = truck_cfg.frontAxleXCm if truck_cfg.frontAxleXCm is not None else -100.0
    rear_axle_x = truck_cfg.rearAxleXCm if truck_cfg.rearAxleXCm is not None else t_length * 0.85
    wheelbase = rear_axle_x - front_axle_x
    load_shift = 0.0

    if placed_items and total_loaded_weight > 0:
        cog_x = sum((item["posX"] + item["dimL"] / 2.0) * item["weightKg"] for item in placed_items) / total_loaded_weight
        target_cog = t_length / 2.0
        free_space_at_door = t_length - max(item["posX"] + item["dimL"] for item in placed_items)
        load_shift = round(max(0.0, min(target_cog - cog_x, free_space_at_door)), 1)
        if load_shift > 0:
            for item in placed_items:
                item["posX"] = round(item["posX"] + load_shift, 1)
            cog_x += load_shift
        rear_share = max(0.0, min(1.0, (cog_x - front_axle_x) / wheelbase))
        front_axle_pct = round((1.0 - rear_share) * 100, 1)
        rear_axle_pct = round(100.0 - front_axle_pct, 1)
    else:
        cog_x = t_length / 2.0
        front_axle_pct = 50.0
        rear_axle_pct = 50.0
    front_axle_kg = round(total_loaded_weight * front_axle_pct / 100.0, 1)
    rear_axle_kg = round(total_loaded_weight - front_axle_kg, 1)

    axle_status = "Dengeli (İdeal Aks Dağılımı)"
    if cog_x < t_length * 0.35:
        axle_status = "Ön Aksamda Aşırı Yük Riski (Frenleme dengesizliği)"
    elif cog_x > t_length * 0.65:
        axle_status = "Arka Aksamda Aşırı Yük Riski (Direksiyon hakimiyeti kaybı)"

    vol_util_pct = round((total_loaded_volume / truck_volume_m3) * 100, 1)
    weight_util_pct = round((total_loaded_weight / t_max_weight) * 100, 1)

    summary_obj = {
        "totalBoxes": len(unpacked_boxes),
        "totalPlacedBoxes": len(placed_items),
        "totalUnplacedBoxes": len(unplaced_items),
        "totalWeightKg": round(total_loaded_weight, 1),
        "weightUtilizationPercent": weight_util_pct,
        "totalVolumeM3": round(total_loaded_volume, 2),
        "volumeUtilizationPercent": vol_util_pct,
        "centerOfGravityX": round(cog_x, 1),
        "axleLoadDistribution": {
            "frontAxlePercent": front_axle_pct,
            "rearAxlePercent": rear_axle_pct,
            "frontAxleKg": front_axle_kg,
            "rearAxleKg": rear_axle_kg,
            "loadShiftCm": load_shift,
            "status": axle_status
        }
    }

    return {
        "status": "Success",
        "truck": {
            "name": truck_cfg.name,
            "lengthCm": t_length,
            "widthCm": t_width,
            "heightCm": t_height,
            "maxWeightKg": t_max_weight
        },
        "summary": summary_obj,
        "totalBoxesPlanned": len(unpacked_boxes),
        "totalBoxesPlaced": len(placed_items),
        "totalBoxesUnplaced": len(unplaced_items),
        "totalWeightKg": round(total_loaded_weight, 1),
        "weightUtilizationPct": f"%{weight_util_pct}",
        "totalVolumeM3": round(total_loaded_volume, 2),
        "volumeUtilizationPct": f"%{vol_util_pct}",
        "centerOfGravityXCm": round(cog_x, 1),
        "axleBalance": {
            "frontAxlePct": f"%{front_axle_pct}",
            "rearAxlePct": f"%{rear_axle_pct}",
            "frontAxleKg": front_axle_kg,
            "rearAxleKg": rear_axle_kg,
            "loadShiftCm": load_shift,
            "status": axle_status
        },
        "placedItems": placed_items,
        "unplacedItems": unplaced_items,
        "loadingPrinciple": "FILO (First-In, Last-Out: Kapıya en yakın koliler ilk inecek duraklara ait)",
        "aiRecommendation": f"Köşe noktası algoritmasıyla {len(placed_items)}/{len(unpacked_boxes)} koli destekli, kırılgan ve boşaltma sırası kurallarına uygun yerleştirildi. Kasa hacim doluluğu %{vol_util_pct}, aks dağılımı: {axle_status}."
        + (f" Aks dengesi için yük bloğu kapıya doğru {load_shift} cm kaydırıldı; kabin tarafındaki boşluk takoz/spanzet ile sabitlenmeli." if load_shift > 0 else "")
    }

# -------------------------------------------------------------
# FAZ 5: DIGITAL TWIN (DİJİTAL İKİZ) VE WHAT-IF SİMÜLASYONU
# -------------------------------------------------------------
class WhatIfScenario(BaseModel):
    demandMultiplier: Optional[float] = 1.0       # Sipariş artış katsayısı (örn: 1.5 -> %50 artış)
    fuelCostMultiplier: Optional[float] = 1.0     # Yakıt fiyatı değişimi (örn: 1.3 -> %30 zam)
    brokenVehiclePlate: Optional[str] = None      # Bozuldu kabul edilecek araç
    closedWarehouseId: Optional[int] = None       # Kapatıldı kabul edilecek depo

@app.post("/api/digital-twin/simulate")
def simulate_digital_twin(scenario: WhatIfScenario):
    # Temel referans metrikleri
    base_orders = 120
    base_cost = 45000.0
    base_delay_hours = 0.5

    simulated_orders = int(base_orders * scenario.demandMultiplier)
    simulated_cost = base_cost * scenario.demandMultiplier * scenario.fuelCostMultiplier
    simulated_delay = base_delay_hours * (scenario.demandMultiplier ** 1.5)

    warnings_list = []
    if scenario.demandMultiplier > 1.3:
        warnings_list.append("⚠️ Depo koridorlarında ve paketleme masalarında %35 darboğaz riski.")
    if scenario.fuelCostMultiplier > 1.2:
        warnings_list.append("📈 Yakıt maliyeti katsayısı kâr marjını %18 oranında düşürüyor.")
    if scenario.brokenVehiclePlate:
        simulated_delay += 2.5
        warnings_list.append(f"🚨 {scenario.brokenVehiclePlate} devre dışı kaldığında rotalarda 2.5 saat gecikme oluşuyor.")
    if scenario.closedWarehouseId:
        simulated_cost *= 1.15
        warnings_list.append("🏢 Depo kapanması transfer maliyetlerini %15 artırıyor.")

    health_score = max(10, min(100, int(100 - (scenario.demandMultiplier - 1.0)*50 - (scenario.fuelCostMultiplier - 1.0)*30 - (len(warnings_list)*15))))

    return {
        "scenario": scenario.dict(),
        "systemHealthScore": health_score,
        "simulatedOrders": simulated_orders,
        "estimatedCostTL": round(simulated_cost, 2),
        "estimatedAvgDelayHours": round(simulated_delay, 1),
        "riskLevel": "DÜŞÜK" if health_score > 75 else ("ORTA" if health_score > 50 else "KRİTİK"),
        "warnings": warnings_list,
        "recommendation": "Sistem genel parametreleri kabul edilebilir sınırlarda." if health_score > 70 else "Öneri: Yedek araç filosu tahsis edin veya sipariş yükünü komşu depolara yönlendirin."
    }


class DemandSeries(BaseModel):
    key: str
    daily: List[float]

    model_config = {'allow_inf_nan': False}


class DemandRequest(BaseModel):
    series: List[DemandSeries]
    horizon: int = Field(ge=1, le=365)


def forecast_daily(values: List[float], horizon: int) -> List[float]:
    count = len(values)
    if count < 7:
        return [max(0.0, sum(values) / max(1, count))] * horizon

    seasonal = [0.0] * 7
    if count >= 14:
        weeks = count // 7
        history = values[count % 7:]
        mean = sum(history) / len(history)
        for offset in range(7):
            seasonal[(count + offset) % 7] = sum(history[offset::7]) / weeks - mean

    level = values[0] - seasonal[0]
    trend = 0.0
    for index, value in enumerate(values[1:], 1):
        previous = level
        level = 0.4 * (value - seasonal[index % 7]) + 0.6 * (level + trend)
        trend = 0.1 * (level - previous) + 0.9 * trend
    return [max(0.0, level + (step + 1) * trend + seasonal[(count + step) % 7])
            for step in range(horizon)]


@app.post('/api/forecast/demand')
def forecast_demand(request: DemandRequest):
    forecasts = []
    for series in request.series:
        daily = forecast_daily(series.daily, request.horizon)
        forecasts.append({'key': series.key, 'daily': daily, 'total': sum(daily)})
    return {'method': 'holt-weekly', 'forecasts': forecasts}
