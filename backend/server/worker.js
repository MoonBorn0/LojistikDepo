// Araçları her saniye ilerleten simülasyon döngüsü

const { findDropIndex } = require('../vanPlan');
const { initialDepotMinQuantity } = require('../lineHaulPlan');
const { isZeroLeg } = require('../orderRules');

function register(ctx) {
  const {
    prisma, io, DRIVER_MAX_CONTINUOUS_H, DRIVER_BREAK_H, DRIVER_MAX_DAILY_H, DRIVER_DAILY_REST_H,
    TRUCK_AVG_SPEED_KMH, TRUCK_FUEL_L_PER_KM, VAN_FUEL_L_PER_KM, TRUCK_REFUEL_THRESHOLD, TRUCK_REFUEL_H,
    BREAKDOWN_REPAIR_H, VEHICLE_SPEED_KMH, DRONE_FULL_CHARGE_H, calculateHaversineDistance, isTruck, isVan,
    isRoadVehicle, simHoursPerTick, simNow, formatSimTime, simStampLabel, simClockPayload, persistSimClock,
    deliveryWindow, nextWindowTime, customerNotification, plannedWindowArrival, getWeather,
    droneBatteryReservations, getDroneBattery, persistDroneBatteries, droneTotalKmConsumption,
    emitDroneBattery, updateColdChain, driverRuntime, driverLastPersistAt, driverAudit, refuelTruck,
    startDriverRest, finishDriverRest, startTruckReturn, startVanReturn, receiveVehicleReturns,
    dispatchWaitingHubOrders
  } = ctx;

  const windowWaitAudits = new Set();
  const stepRemainder = new Map(); // teslimat id -> küsurat adım (1x'te bir tikte bir adımdan az yol alınır)
  const droneDropIndexCache = new Map(); // drone delivery id -> müşteri bırakma koordinat dizini

  // 3. OTONOM ARAÇ HAREKET WORKER'I (Yarış Koşulları Korumalı)
  // simulationSpeed: 0 = duraklatıldı, 1/5/20 = her saniyede atılan adım çarpanı
  let isWorkerRunning = false;
  setInterval(async () => {
    if (isWorkerRunning || ctx.simulationSpeed === 0 || ctx.simClockMs == null) return;
    isWorkerRunning = true;
    try {
      ctx.simClockMs += simHoursPerTick() * 3600000;
      ctx.stepMorningSkip();
      io.emit('sim_clock', simClockPayload());
      persistSimClock();
      await dispatchWaitingHubOrders();

      const allDrones = await prisma.vehicle.findMany({ where: { type: 'DRONE' }, select: { id: true, status: true } });
      let batteryChanged = false;
      for (const drone of allDrones) {
        const state = getDroneBattery(drone.id);
        if (drone.status === 'Boşta' && state.batteryPct < 100) {
          const before = state.batteryPct;
          state.batteryPct = Math.min(100, state.batteryPct + 100 * simHoursPerTick() / DRONE_FULL_CHARGE_H);
          state.charging = state.batteryPct < 100;
          batteryChanged = batteryChanged || Math.floor(before) !== Math.floor(state.batteryPct);
        } else state.charging = false;
      }
      if (batteryChanged) emitDroneBattery();

      const activeDeliveries = await prisma.delivery.findMany({ 
        where: { status: { in: ['Yolda', 'Sırada'] } },
        include: { vehicle: true, warehouse: true, product: true }
      });
      await ctx.incidents.resolveRescues(activeDeliveries);
      await updateColdChain(activeDeliveries);

      const onRoad = activeDeliveries.filter(d => d.status === 'Yolda');
      for (const delivery of onRoad) {
        if (!delivery.routeJson) continue;
        const coordinates = JSON.parse(delivery.routeJson);
        const truck = isTruck(delivery.vehicle);
        const van = isVan(delivery.vehicle);
        const road = isRoadVehicle(delivery.vehicle);
        const droneRecord = delivery.vehicle.type === 'DRONE' && delivery.orderId ? await ctx.droneOrders.read(delivery.id) : null;
        if (truck && await ctx.incidents.maybeTrigger(delivery, activeDeliveries)) continue;
        // Tüm araçlar türlerinin ortalama hızıyla simülasyon saatine göre ilerler; tikte bir adımdan az yol küsurat olarak birikir
        const speedKmh = VEHICLE_SPEED_KMH[delivery.vehicle.type] || TRUCK_AVG_SPEED_KMH;
        let stepAdvance = Number(delivery.totalSteps || 0);
        if (truck && delivery.vehicle.restType === 'OLAY') stepAdvance = 0;
        else if (Number(delivery.distanceKm) > 0) {
          const exact = Number(delivery.totalSteps || 0) * speedKmh * simHoursPerTick() / Number(delivery.distanceKm) + (stepRemainder.get(delivery.id) || 0);
          stepAdvance = Math.floor(exact);
          stepRemainder.set(delivery.id, exact - stepAdvance);
        }
        let currentPointIndex = delivery.currentStep + stepAdvance;

        let flightDropIndex = null;
        if (droneRecord) {
          flightDropIndex = droneDropIndexCache.get(delivery.id);
          if (flightDropIndex === undefined) {
            const targetOrder = await prisma.customerOrder.findUnique({ where: { id: delivery.orderId }, include: { customer: true } });
            flightDropIndex = findDropIndex(coordinates, targetOrder?.customer, calculateHaversineDistance);
            droneDropIndexCache.set(delivery.id, flightDropIndex);
          }
          if (currentPointIndex >= flightDropIndex) {
            if (delivery.currentStep < flightDropIndex) {
              const varisMs = simNow().getTime();
              await ctx.droneOrders.setArrival(delivery.id, varisMs);
              droneRecord.varisMs = droneRecord.varisMs ?? varisMs;
            }
            if (ctx.droneOrders.ucusDurumu(droneRecord, simNow().getTime()).bekle) {
              currentPointIndex = flightDropIndex;
              stepRemainder.delete(delivery.id);
            }
          }
        }

        if (currentPointIndex >= delivery.totalSteps) {
          currentPointIndex = delivery.totalSteps;
        }


        const driverState = truck ? (driverRuntime.get(delivery.vehicle.id) || { idleH: 0 }) : null;
        if (truck) { driverState.idleH = 0; driverRuntime.set(delivery.vehicle.id, driverState); }
        const tripHours = truck ? Number(delivery.distanceKm || 0) / TRUCK_AVG_SPEED_KMH : 0;
        const totalSteps = Math.max(1, Number(delivery.totalSteps || 0));
        const hoursPerTick = truck
          ? simHoursPerTick()
          : 0;
        if (truck) {
          if (delivery.vehicle.restType) {
            const remaining = Number(driverState.restRemainingH ?? delivery.vehicle.restRemainingH ?? 0) - hoursPerTick;
            if (remaining <= 1e-9) {
              await finishDriverRest(delivery.vehicle, true);
              driverState.restRemainingH = 0;
            } else {
              delivery.vehicle.restRemainingH = remaining;
              driverState.restRemainingH = remaining;
              const lastPersist = driverLastPersistAt.get(delivery.vehicle.id) || 0;
              if (Date.now() - lastPersist >= 5000) {
                await prisma.vehicle.update({ where: { id: delivery.vehicle.id }, data: { restRemainingH: remaining } });
                driverLastPersistAt.set(delivery.vehicle.id, Date.now());
              }
              io.emit('location_updated', { id: delivery.vehicle.id, latitude: delivery.vehicle.latitude, longitude: delivery.vehicle.longitude, status: delivery.vehicle.status });
              continue;
            }
          }
          if (!delivery.vehicle.restType && Number(delivery.vehicle.drivingHours || 0) >= DRIVER_MAX_DAILY_H) {
            await startDriverRest(delivery.vehicle, 'GUNLUK', DRIVER_DAILY_REST_H, true);
            continue;
          }
          if (!delivery.vehicle.restType && Number(delivery.vehicle.continuousHours || 0) >= DRIVER_MAX_CONTINUOUS_H) {
            await startDriverRest(delivery.vehicle, 'MOLA', DRIVER_BREAK_H, true);
            continue;
          }
          if (!delivery.vehicle.restType && Number(delivery.vehicle.fuelLiters || 0) < Number(delivery.vehicle.tankCapacityL || 600) * TRUCK_REFUEL_THRESHOLD) {
            await startDriverRest(delivery.vehicle, 'YAKIT', TRUCK_REFUEL_H, true);
            continue;
          }
          const advanced = Math.max(0, currentPointIndex - Number(delivery.currentStep || 0));
          if (advanced > 0) {
            delivery.vehicle.drivingHours = Number(delivery.vehicle.drivingHours || 0) + tripHours * advanced / totalSteps;
            delivery.vehicle.continuousHours = Number(delivery.vehicle.continuousHours || 0) + tripHours * advanced / totalSteps;
            delivery.vehicle.fuelLiters = Math.max(0, Number(delivery.vehicle.fuelLiters || 0) - Number(delivery.distanceKm || 0) * advanced / totalSteps * TRUCK_FUEL_L_PER_KM);
            // Araç her tikte veritabanından yeniden okunduğu için artış her tikte yazılmalı; konum da aynı yazımla kaydedilir.
            const [lng, lat] = coordinates[Math.min(currentPointIndex, coordinates.length - 1)];
            await prisma.vehicle.update({ where: { id: delivery.vehicle.id }, data: { drivingHours: delivery.vehicle.drivingHours, continuousHours: delivery.vehicle.continuousHours, fuelLiters: delivery.vehicle.fuelLiters, latitude: lat, longitude: lng } });
            if (delivery.vehicle.drivingHours >= DRIVER_MAX_DAILY_H) await startDriverRest(delivery.vehicle, 'GUNLUK', DRIVER_DAILY_REST_H, true);
            else if (delivery.vehicle.continuousHours >= DRIVER_MAX_CONTINUOUS_H) await startDriverRest(delivery.vehicle, 'MOLA', DRIVER_BREAK_H, true);
          }
        } else if (van) {
          const advanced = Math.max(0, currentPointIndex - Number(delivery.currentStep || 0));
          if (advanced > 0) {
            delivery.vehicle.fuelLiters = Math.max(0, Number(delivery.vehicle.fuelLiters || 0) - Number(delivery.distanceKm || 0) * advanced / totalSteps * VAN_FUEL_L_PER_KM);
            const [lng, lat] = coordinates[Math.min(currentPointIndex, coordinates.length - 1)];
            await prisma.vehicle.update({ where: { id: delivery.vehicle.id }, data: { fuelLiters: delivery.vehicle.fuelLiters, latitude: lat, longitude: lng } });
          }
        }

        const currentLng = coordinates[currentPointIndex][0];
        const currentLat = coordinates[currentPointIndex][1];

        if (delivery.vehicle.type === 'DRONE') {
          // Rezervasyon yoksa (ör. sunucu uçuş sırasında yeniden başladı) başlangıç bataryasını, uçulan kısmın
          // tüketimini geri ekleyerek bul; aksi halde o kısım ikinci kez düşülür.
          const requiredBattery = droneTotalKmConsumption(delivery.distanceKm || 0);
          const reservation = droneBatteryReservations.get(delivery.vehicle.id) || {
            deliveryId: delivery.id,
            requiredBattery,
            startBattery: Math.min(100, getDroneBattery(delivery.vehicle.id).batteryPct + requiredBattery * (delivery.currentStep / Math.max(1, delivery.totalSteps)))
          };
          droneBatteryReservations.set(delivery.vehicle.id, reservation);
          const state = getDroneBattery(delivery.vehicle.id);
          state.charging = false;
          state.batteryPct = Math.max(0, reservation.startBattery - reservation.requiredBattery * (currentPointIndex / Math.max(1, delivery.totalSteps)));
          emitDroneBattery();
        }

        // Akıllı Geofencing
        if (!delivery.customerId && !delivery.isLoading && currentPointIndex >= delivery.totalSteps * 0.85 && delivery.currentStep < delivery.totalSteps * 0.85) {
          io.emit('proximity_alert', { vehiclePlate: delivery.vehicle.plate, targetWarehouse: delivery.warehouse.name });
          await prisma.auditLog.create({
            data: { action: 'GEOFENCE_UYARI', details: `📍 ${delivery.vehicle.plate} plakalı araç ${delivery.warehouse.name} hedefine çok yaklaştı.` }
          });
          io.emit('data_changed');
        }

        // Drone teslimatı: 2 veya 3 bacaklı rotada müşteriye en yakın koordinat noktasında paket bırakılır
        if (delivery.vehicle.type === 'DRONE') {
          let dropIndex = droneDropIndexCache.get(delivery.id);
          if (dropIndex === undefined) {
            if (delivery.orderId) {
              const targetOrder = await prisma.customerOrder.findUnique({ where: { id: delivery.orderId }, include: { customer: true } });
              dropIndex = findDropIndex(coordinates, targetOrder?.customer, calculateHaversineDistance);
            } else {
              dropIndex = Math.floor(delivery.totalSteps / 2);
            }
            droneDropIndexCache.set(delivery.id, dropIndex);
          }
          const flightDecision = droneRecord ? ctx.droneOrders.ucusDurumu(droneRecord, simNow().getTime()) : null;
          if (currentPointIndex >= dropIndex && !delivery.arrivedSimAt && (!flightDecision || flightDecision.birakildi)) {
            const order = delivery.orderId
              ? await prisma.customerOrder.findFirst({
                  where: { id: delivery.orderId, status: 'DAGITIMDA' },
                  include: { customer: true }
                })
              : null;
            if (order) {
              const droppedAt = simNow();
              const deliveryAt = droneRecord?.varisMs != null && droneRecord.sonuc?.birakmaSn != null ? new Date(droneRecord.varisMs + droneRecord.sonuc.birakmaSn * 1000) : droppedAt;
              const dropped = await prisma.$transaction(async tx => {
                const claimed = await tx.customerOrder.updateMany({ where: { id: order.id, status: 'DAGITIMDA', assignedVehicleId: delivery.vehicle.id }, data: { status: 'TESLIM_EDILDI', workflowStage: 'POD_TESLIM_EDILDI', recipientName: 'Drone teslimatı (temassız)', deliveredAt: new Date(), deliveredSimAt: deliveryAt } });
                if (!claimed.count) return false;
                await tx.delivery.updateMany({ where: { id: delivery.id, status: 'Yolda', arrivedSimAt: null }, data: { arrivedSimAt: deliveryAt } });
                return true;
              });
              // Sipariş bu arada başka araca geçtiyse drone burada takılmaz, dönüşüne devam eder
              if (dropped) {
                if (delivery.orderId) await ctx.droneOrders.unblock(delivery.orderId);
                delivery.arrivedSimAt = deliveryAt;
                await prisma.auditLog.create({
                  data: { action: 'DRONE_TESLIMAT', details: `🚁 ${delivery.vehicle.plate}, ${order.orderNumber || '#' + order.id} siparişini ${order.customer.name} noktasına bıraktı.` }
                });
                await customerNotification(order, 'TESLIM_EDILDI', `${order.orderNumber} siparişiniz ${formatSimTime(deliveryAt)}'de teslim edildi.`);
                io.emit('drone_dropped', { vehiclePlate: delivery.vehicle.plate, customerName: order.customer.name, orderNumber: order.orderNumber });
                io.emit('data_changed');
              }
            } else if (!delivery.orderId) {
              // Siparişsiz (demo) uçuş: bırakma noktasına en yakın müşteriyi bildir ki arayüzde görünsün
              const customers = await prisma.customer.findMany();
              const nearest = customers
                .map(c => ({ c, km: calculateHaversineDistance(currentLat, currentLng, c.latitude, c.longitude) }))
                .sort((a, b) => a.km - b.km)[0];
              await prisma.auditLog.create({
                data: { action: 'DRONE_TESLIMAT', details: `${delivery.vehicle.plate}, demo paketini ${nearest ? nearest.c.name : 'teslimat'} noktasına bıraktı.` }
              });
              io.emit('drone_dropped', { vehiclePlate: delivery.vehicle.plate, customerName: nearest ? nearest.c.name : 'Teslimat noktası', orderNumber: null });
            }
          }
        }

        if (droneRecord?.varisMs != null && droneRecord.sonuc?.bitisSn != null && simNow().getTime() >= droneRecord.varisMs + droneRecord.sonuc.bitisSn * 1000 && ['dustu', 'teslim_dustu'].includes(droneRecord.sonuc.sonuc)) {
          const crashed = droneRecord.sonuc.sonuc === 'dustu';
          let requeued = false;
          const closed = await prisma.$transaction(async tx => {
            const result = await tx.delivery.updateMany({ where: { id: delivery.id, status: 'Yolda' }, data: { status: 'Tamamlandı', currentStep: delivery.currentStep, arrivedAt: new Date(), arrivedSimAt: delivery.arrivedSimAt ?? simNow(), deliveredQty: 0, ...(crashed ? { orderId: null } : {}) } });
            if (!result.count) return false;
            if (crashed && delivery.orderId) {
              const orderResult = await tx.customerOrder.updateMany({ where: { id: delivery.orderId, status: 'DAGITIMDA', assignedVehicleId: delivery.vehicle.id }, data: { status: 'BEKLIYOR', workflowStage: 'SIPARIS_ALINDI', assignedVehicleId: null } });
              requeued = Boolean(orderResult.count);
              if (requeued) await ctx.droneOrders.blockInTransaction(tx, delivery.orderId);
            }
            await tx.vehicle.update({ where: { id: delivery.vehicle.id }, data: { status: 'Bakımda', maintenanceRemainingH: BREAKDOWN_REPAIR_H, maintenanceAfterTrip: false, latitude: delivery.warehouse.latitude, longitude: delivery.warehouse.longitude } });
            await tx.auditLog.create({ data: { action: 'DRONE_KAZA', details: `🚁 ${delivery.vehicle.plate} uçuşu kaza ile sonlandı: ${String(droneRecord.sonuc.neden || 'Drone düştü').slice(0, 180)}.` } });
            return true;
          });
          if (closed) {
            await ctx.droneOrders.remove(delivery.id);
            droneBatteryReservations.delete(delivery.vehicle.id);
            droneDropIndexCache.delete(delivery.id);
            stepRemainder.delete(delivery.id);
            getDroneBattery(delivery.vehicle.id).charging = false;
            await persistDroneBatteries([delivery.vehicle.id]);
            emitDroneBattery(true);
            io.emit('location_updated', { id: delivery.vehicle.id, latitude: delivery.warehouse.latitude, longitude: delivery.warehouse.longitude, status: 'Bakımda' });
            io.emit('maintenance_changed', { vehicleId: delivery.vehicle.id, status: 'Bakımda', maintenanceRemainingH: BREAKDOWN_REPAIR_H });
            io.emit('data_changed');
          }
          continue;
        }

        if (droneRecord && flightDropIndex != null && currentPointIndex === flightDropIndex) {
          const decision = ctx.droneOrders.ucusDurumu(droneRecord, simNow().getTime());
          if (decision.bekle) {
            stepRemainder.delete(delivery.id);
            await prisma.delivery.updateMany({ where: { id: delivery.id, status: 'Yolda' }, data: { currentStep: flightDropIndex } });
            continue;
          }
        }

        // Bu tikte adım atılmadıysa (yavaş hızda küsurat birikiyor) konum yayını ve yazımı gerekmez
        const moved = currentPointIndex !== Number(delivery.currentStep || 0);
        if (!moved && currentPointIndex < delivery.totalSteps) continue;
        const currentWeatherData = await getWeather(currentLat, currentLng);

        io.emit('location_updated', {
          id: delivery.vehicle.id,
          latitude: currentLat,
          longitude: currentLng,
          status: 'Transferde',
          weather: currentWeatherData
        });
        // Konum veritabanına da yazılır: sayfalar /api/vehicles ile yenilendiğinde araç çıkış noktasına sıçramasın (kamyon ve transitte yukarıda yazıldı)
        if (!road) await prisma.vehicle.update({ where: { id: delivery.vehicle.id }, data: { latitude: currentLat, longitude: currentLng } });

        if (currentPointIndex >= delivery.totalSteps) {
          if (road && delivery.customerId) {
            const window = deliveryWindow(delivery);
            const now = simNow();
            const readyAt = nextWindowTime(now, window);
            const waitKey = String(delivery.id);
            if (!readyAt || readyAt > now) {
              if (moved) await prisma.delivery.update({ where: { id: delivery.id }, data: { currentStep: currentPointIndex } });
              if (!windowWaitAudits.has(waitKey)) {
                const customer = await prisma.customer.findUnique({ where: { id: delivery.customerId }, select: { name: true } });
                const reason = readyAt ? `Teslimat için ${simStampLabel(readyAt)} bekleniyor.` : 'Müşteri saatleri 09:00–18:00 ile kesişmiyor.';
                await prisma.auditLog.create({ data: { action: 'MUSTERI_SAATI_BEKLENIYOR', details: `${delivery.vehicle.plate}, ${customer?.name || 'müşteri'}: ${reason}` } });
                windowWaitAudits.add(waitKey);
                await customerNotification({ id: delivery.orderId, customer }, 'MUSTERI_SAATI_BEKLENIYOR', reason);
              }
              continue;
            }
            windowWaitAudits.delete(waitKey);
          }
          if (delivery.vehicle.type === 'DRONE') {
            droneDropIndexCache.delete(delivery.id);
            const reservation = droneBatteryReservations.get(delivery.vehicle.id);
            if (reservation) getDroneBattery(delivery.vehicle.id).batteryPct = Math.max(0, reservation.startBattery - reservation.requiredBattery);
            droneBatteryReservations.delete(delivery.vehicle.id);
            getDroneBattery(delivery.vehicle.id).charging = false;
            await persistDroneBatteries([delivery.vehicle.id]);
            emitDroneBattery(true);
          }
          // Teslimat bitti: Atomik Transaction ile teslimatı kapat, aracı boşa çıkar (ya da duraklı seferde sonraki etaba geçir), hedef stoğu artır ve StockMovement kaydet
          let nextLeg = null;
          let truckCustomerDrop = null;
          let pickupPoint = null;
          let hubDrop = null;
          let droneRequeued = false;
          await prisma.$transaction(async (tx) => {
            const completed = await tx.delivery.updateMany({
              where: { id: delivery.id, status: 'Yolda' },
              data: {
                status: 'Tamamlandı',
                currentStep: currentPointIndex,
                arrivedAt: new Date(),
                arrivedSimAt: delivery.arrivedSimAt ?? simNow(),
                deliveredQty: delivery.quantity || 0
              }
            });

            if (completed.count === 0) return;

            if (droneRecord && droneRecord.sonuc?.sonuc === 'dondu' && delivery.orderId) {
              const requeued = await tx.customerOrder.updateMany({ where: { id: delivery.orderId, status: 'DAGITIMDA', assignedVehicleId: delivery.vehicle.id }, data: { status: 'BEKLIYOR', workflowStage: 'SIPARIS_ALINDI', assignedVehicleId: null } });
              droneRequeued = Boolean(requeued.count);
              if (droneRequeued) await ctx.droneOrders.blockInTransaction(tx, delivery.orderId);
              await tx.delivery.update({ where: { id: delivery.id }, data: { orderId: null, deliveredQty: 0 } });
              if (droneRequeued) {
                const failedOrder = await tx.customerOrder.findUnique({ where: { id: delivery.orderId }, select: { orderNumber: true } });
                await tx.auditLog.create({ data: { action: 'DRONE_TESLIM_EDILEMEDI', details: `🚁 ${delivery.vehicle.plate}, ${failedOrder?.orderNumber || '#' + delivery.orderId} siparişini bırakamadı: ${String(droneRecord.sonuc.neden || 'Uçuş tamamlanamadı').slice(0, 180)}. Sipariş transite aktarıldı.` } });
              }
            }

            if (delivery.isLoading) {
              await tx.auditLog.create({
                data: { action: 'TRANSIT_YUKLEME', details: `${delivery.vehicle.plate} transit aracı ${delivery.warehouse.name} deposundan yükünü aldı.` }
              });
            } else if (delivery.returnRequestId) {
              pickupPoint = await tx.customer.findUnique({ where: { id: delivery.customerId }, select: { latitude: true, longitude: true } });
              await tx.returnRequest.updateMany({ where: { id: delivery.returnRequestId, status: 'PLANLANDI' }, data: { status: 'ARACTA', vehicleId: delivery.vehicle.id, pickedUpAt: simNow() } });
              const vehicleText = van ? `${delivery.vehicle.plate} transit aracı` : delivery.vehicle.plate;
              await tx.auditLog.create({ data: { action: 'IADE_ALINDI', details: `${vehicleText} iade alımını tamamladı.` } });
            } else if (delivery.customerId && road) {
              const customer = await tx.customer.findUnique({ where: { id: delivery.customerId } });
              const order = await tx.customerOrder.findUnique({ where: { id: delivery.orderId } });
              if (customer && order) {
                // Sürücü kapıda imza aldıysa sipariş zaten kapanmıştır; kaydını ezme
                const closed = await tx.customerOrder.updateMany({ where: { id: order.id, status: { not: 'TESLIM_EDILDI' } }, data: { status: 'TESLIM_EDILDI', workflowStage: 'POD_TESLIM_EDILDI', deliveredAt: new Date(), isInFull: true, recipientName: customer.name } });
                truckCustomerDrop = { alreadySigned: !closed.count, orderNumber: order.orderNumber, customerName: customer.name, latitude: customer.latitude, longitude: customer.longitude };
                await tx.auditLog.create({
                  data: {
                    action: van ? 'TRANSIT_TESLIMAT' : 'KAMYON_TESLIMAT',
                    details: van
                      ? `${delivery.vehicle.plate} transit aracı, ${order.orderNumber || '#' + order.id} siparişini ${customer.name} noktasına teslim etti.`
                      : `${delivery.vehicle.plate}, ${order.orderNumber || '#' + order.id} siparişini ${customer.name} noktasına teslim etti.`
                  }
                });
              }
            } else if (delivery.orderId && !delivery.isReturn && !droneRequeued) {
              await tx.customerOrder.updateMany({
                where: { id: delivery.orderId, status: 'DAGITIMDA' },
                data: { assignedVehicleId: null }
              });
              if (delivery.warehouse?.isHub) {
                hubDrop = delivery.warehouse;
              }
            }

            nextLeg = await tx.delivery.findFirst({
              where: { vehicleId: delivery.vehicle.id, status: 'Sırada' },
              orderBy: { id: 'asc' },
              include: { warehouse: true }
            });
            if (nextLeg) {
              await tx.delivery.update({
                where: { id: nextLeg.id },
                data: { status: 'Yolda', departedAt: new Date() }
              });
            }

            const willStartReturn = !nextLeg && (truckCustomerDrop || pickupPoint || (hubDrop && truck));
            const needsService = delivery.vehicle.maintenanceAfterTrip && !nextLeg && !willStartReturn;
            await tx.vehicle.update({
              where: { id: delivery.vehicle.id },
              data: {
                latitude: (truckCustomerDrop || pickupPoint)?.latitude ?? delivery.warehouse.latitude,
                longitude: (truckCustomerDrop || pickupPoint)?.longitude ?? delivery.warehouse.longitude,
                ...(needsService ? { maintenanceRemainingH: BREAKDOWN_REPAIR_H, maintenanceAfterTrip: false, restType: null, restRemainingH: 0 } : {}),
                status: needsService ? 'Bakımda' : delivery.vehicle.restType === 'GUNLUK' ? 'Dinleniyor' : ((nextLeg || willStartReturn) ? 'Transferde' : 'Boşta')
              }
            });

            if (!delivery.isLoading && delivery.productId && delivery.quantity > 0) {
              const productToTransfer = await tx.product.findUnique({ where: { id: delivery.productId } });
              if (productToTransfer) {
                let finalTargetProduct = await tx.product.findFirst({
                  where: { warehouseId: delivery.warehouse.id, sku: productToTransfer.sku }
                });
                if (finalTargetProduct) {
                  finalTargetProduct = await tx.product.update({
                    where: { id: finalTargetProduct.id },
                    data: { quantity: { increment: delivery.quantity } }
                  });
                } else {
                  finalTargetProduct = await tx.product.create({
                    data: {
                      name: productToTransfer.name,
                      sku: productToTransfer.sku,
                      category: productToTransfer.category,
                      requiresCold: productToTransfer.requiresCold,
                      quantity: delivery.quantity,
                      minQuantity: initialDepotMinQuantity(productToTransfer.minQuantity, delivery.quantity),
                      unitPrice: productToTransfer.unitPrice || 150,
                      lotNumber: productToTransfer.lotNumber,
                      expiryDate: productToTransfer.expiryDate,
                      weight: productToTransfer.weight,
                      volume: productToTransfer.volume,
                      warehouseId: delivery.warehouse.id
                    }
                  });
                }

                await tx.stockMovement.create({
                  data: {
                    productId: finalTargetProduct.id,
                    warehouseId: delivery.warehouse.id,
                    type: 'TRANSFER_IN',
                    quantity: delivery.quantity,
                    unitPrice: productToTransfer.unitPrice || 150,
                    totalAmount: delivery.quantity * (productToTransfer.unitPrice || 150),
                    lotNumber: productToTransfer.lotNumber,
                    expiryDate: productToTransfer.expiryDate,
                    reference: `DELIVERY-${delivery.id}`,
                    notes: `${delivery.warehouse.name} deposuna transfer varışı tamamlandı.`,
                    performedBy: delivery.vehicle.driverName
                  }
                });
              }
            }

            if (!truckCustomerDrop && !delivery.isLoading && !hubDrop && !droneRequeued) await tx.auditLog.create({
              data: {
                action: delivery.isReturn ? (van ? 'TRANSIT_DONUS' : 'KAMYON_DONUS') : 'TRANSFER_TAMAMLANDI',
                details: delivery.vehicle.type === 'DRONE'
                  ? `🚁 ${delivery.vehicle.plate} teslimat görevini bitirip ${delivery.warehouse.name} deposuna döndü.`
                  : delivery.isReturn
                    ? (van
                      ? `${delivery.vehicle.plate} transit aracı ${delivery.warehouse.name} noktasına döndü.`
                      : `${delivery.vehicle.plate} müşteri dağıtımını bitirip ${delivery.warehouse.name} deposuna döndü.`)
                  : delivery.orderId
                    ? `🔁 ${delivery.vehicle.plate}, müşteri siparişini ${delivery.warehouse.name} aktarma merkezine getirdi; drone'a aktarılacak.`
                    : `${delivery.quantity || 0} adet ürün ${delivery.warehouse.name} deposuna ulaştı.`
              }
            });
          });

          if (droneRecord) await ctx.droneOrders.remove(delivery.id);

          const sameHubNext = Boolean(hubDrop && nextLeg && nextLeg.warehouseId === delivery.warehouseId && nextLeg.orderId && !nextLeg.customerId && !nextLeg.isReturn && !nextLeg.isLoading);
          if (hubDrop) {
            if (delivery.orderId) {
              const hubOrder = await prisma.customerOrder.findUnique({ where: { id: delivery.orderId }, include: { customer: true } });
              if (hubOrder) {
                await customerNotification(hubOrder, 'DAGITIM_MERKEZINDE', `${hubOrder.orderNumber} siparişiniz ${hubDrop.name} noktasına ulaştı; şehir içi dağıtıma hazırlanıyor.`);
              }
            }
            if (!sameHubNext) {
              const tripStart = new Date(new Date(delivery.createdAt).getTime() - 10000);
              const tripEnd = new Date(new Date(delivery.createdAt).getTime() + 10000);
              const orderCount = await prisma.delivery.count({
                where: {
                  vehicleId: delivery.vehicleId,
                  warehouseId: delivery.warehouseId,
                  orderId: { not: null },
                  customerId: null,
                  createdAt: { gte: tripStart, lte: tripEnd }
                }
              });
              await prisma.auditLog.create({
                data: {
                  action: 'DAGITIM_MERKEZI',
                  details: `${delivery.vehicle.plate}, ${orderCount} siparişi ${hubDrop.name} noktasına bıraktı.`
                }
              });
              io.emit('hub_arrival', { plate: delivery.vehicle.plate, hubName: hubDrop.name, orderCount });
            }
          }

          if (delivery.vehicle.type !== 'DRONE' && delivery.sourceId && !delivery.orderId && !delivery.isLoading && !delivery.isReturn) {
            io.emit('stop_unloaded', { vehicleId: delivery.vehicle.id, vehiclePlate: delivery.vehicle.plate, deliveryId: delivery.id, warehouseName: delivery.warehouse.name });
          }
          if (truckCustomerDrop) io.emit('truck_delivered', { plate: delivery.vehicle.plate, orderNumber: truckCustomerDrop.orderNumber, customerName: truckCustomerDrop.customerName });
          if (truckCustomerDrop?.orderNumber && !truckCustomerDrop.alreadySigned) {
            const completedOrder = await prisma.customerOrder.findFirst({ where: { orderNumber: truckCustomerDrop.orderNumber }, include: { customer: true } }); // orderNumber benzersiz alan değil
            if (completedOrder) await customerNotification(completedOrder, 'TESLIM_EDILDI', `${completedOrder.orderNumber} siparişiniz ${formatSimTime(simNow())}'de teslim edildi.`);
          }
          const pickupReturn = delivery.returnRequestId ? await prisma.customer.findUnique({ where: { id: delivery.customerId }, select: { latitude: true, longitude: true, name: true } }) : null;
          if (delivery.returnRequestId) {
            const rr = await prisma.returnRequest.findUnique({ where: { id: delivery.returnRequestId } });
            const ro = rr ? await prisma.customerOrder.findUnique({ where: { id: rr.orderId }, include: { customer: true } }) : null;
            if (rr && ro) await customerNotification(ro, 'IADE_ALINDI', `${rr.returnNumber} iadeniz teslim alındı.`);
          }
          let returnLeg = null;
          if (!nextLeg) {
            if (truck && (truckCustomerDrop || pickupReturn || hubDrop)) {
              returnLeg = await startTruckReturn(delivery.vehicle, truckCustomerDrop || pickupReturn || hubDrop);
            } else if (van && (truckCustomerDrop || pickupReturn)) {
              returnLeg = await startVanReturn(delivery.vehicle, truckCustomerDrop || pickupReturn);
            }
          }
          if (delivery.isReturn) await receiveVehicleReturns(delivery.vehicle.id, delivery.warehouse);
          if (returnLeg) {
            const returnMsg = van
              ? `${delivery.vehicle.plate} transit aracı ${returnLeg.warehouse.name} noktasına dönüyor.`
              : `${delivery.vehicle.plate} son teslimatı bitirdi; ${returnLeg.warehouse.name} deposuna dönüyor.`;
            io.emit('transfer_completed', { vehicleId: delivery.vehicle.id, message: returnMsg });
            io.emit('route_started', { vehicleId: delivery.vehicle.id, route: returnLeg.coordinates.map(c => [c[1], c[0]]), isFlight: false, isVan: van });
          } else if (nextLeg) {
            // Sıradaki durak bir müşteri siparişiyse müşteriye "size doğru yola çıktı" bildirimi
            if (nextLeg.orderId && nextLeg.customerId && !nextLeg.returnRequestId) {
              const nextOrder = await prisma.customerOrder.findUnique({ where: { id: nextLeg.orderId }, include: { customer: true } });
              const eta = plannedWindowArrival(nextLeg, nextLeg.distanceKm, simNow(), VEHICLE_SPEED_KMH[delivery.vehicle.type]);
              const vehicleText = van ? 'Transit aracımız' : 'Kamyonumuz';
              if (nextOrder && eta) await customerNotification(nextOrder, 'SIRADAKI_DURAK', `${vehicleText} şimdi size doğru yola çıktı, tahmini varış ${simStampLabel(eta)}.`);
            }
            if (!delivery.isLoading && !sameHubNext) {
              const nextStopName = nextLeg.customerId ? (await prisma.customer.findUnique({ where: { id: nextLeg.customerId }, select: { name: true } }))?.name || 'Müşteri' : nextLeg.warehouse.name;
            io.emit('transfer_completed', { vehicleId: delivery.vehicle.id, message: `${delivery.vehicle.plate}: ${truckCustomerDrop?.customerName || pickupReturn?.name || delivery.warehouse.name} ${delivery.isLoading ? 'noktasından yük alındı' : 'durağı tamamlandı'}. Sonraki durak: ${nextStopName}` });
            }
            const nextRoute = JSON.parse(nextLeg.routeJson).map(c => [c[1], c[0]]);
            io.emit('route_started', { vehicleId: delivery.vehicle.id, route: nextRoute, isFlight: nextLeg.isFlight, isVan: van });
            // Aynı kapıya bırakılan sıradaki paket yol gerektirmez: aynı tikte teslim edilir (1440x'te bir tik 24 dakikadır)
            if (road && Number(nextLeg.distanceKm) === 0 && isZeroLeg(nextLeg)) {
              const vehicle = await prisma.vehicle.findUnique({ where: { id: delivery.vehicle.id } });
              if (vehicle && !vehicle.restType) onRoad.push({ ...nextLeg, status: 'Yolda', vehicle });
            }
          } else {
            const doneMessage = delivery.vehicle.type === 'DRONE'
              ? `🚁 ${delivery.vehicle.plate} görevini tamamlayıp ${delivery.warehouse.name} deposuna döndü.`
              : delivery.isReturn
                ? (van ? `${delivery.vehicle.plate} transit aracı ${delivery.warehouse.name} noktasına döndü.` : `${delivery.vehicle.plate} ${delivery.warehouse.name} deposuna döndü.`)
                : 'Teslimat başarıyla tamamlandı!';
            io.emit('transfer_completed', { vehicleId: delivery.vehicle.id, message: doneMessage });
          }
          io.emit('data_changed');
        } else {
          await prisma.delivery.update({
            where: { id: delivery.id },
            data: { currentStep: currentPointIndex }
          });
        }
      }
      // Depoda geçen simülasyon zamanı da sürücünün mola hakkını ilerletir.
      // Yolda teslimatı olan kamyon depoda sayılmaz (durum alanı tutarsız olsa bile)
      const vehiclesOnRoad = new Set(activeDeliveries.filter(d => d.status === 'Yolda').map(d => d.vehicleId));
      const parkedTrucks = (await prisma.vehicle.findMany({ where: { type: 'TRUCK', status: { in: ['Boşta', 'Dinleniyor'] } } })).filter(v => !vehiclesOnRoad.has(v.id));
      for (const vehicle of parkedTrucks) {
        if (vehicle.status === 'Boşta' && !vehicle.restType && Number(vehicle.fuelLiters || 0) < Number(vehicle.tankCapacityL || 600) - 0.5) await refuelTruck(vehicle, 'DEPODA');
        const runtime = driverRuntime.get(vehicle.id) || { idleH: 0 };
        const idleTickH = simHoursPerTick();
        if (vehicle.restType) {
          const remaining = Number(runtime.restRemainingH ?? vehicle.restRemainingH ?? 0) - idleTickH;
          if (remaining <= 0) await finishDriverRest(vehicle, false);
          else if (Date.now() - (driverLastPersistAt.get(vehicle.id) || 0) >= 5000) {
            await prisma.vehicle.update({ where: { id: vehicle.id }, data: { restRemainingH: remaining } });
            driverLastPersistAt.set(vehicle.id, Date.now());
          }
          runtime.restRemainingH = Math.max(0, remaining);
          runtime.idleH = 0;
        } else {
          if (Number(vehicle.drivingHours || 0) >= DRIVER_MAX_DAILY_H) {
            await startDriverRest(vehicle, 'GUNLUK', DRIVER_DAILY_REST_H, false);
            runtime.idleH = 0;
            driverRuntime.set(vehicle.id, runtime);
            continue;
          }
          runtime.idleH += idleTickH;
          if (runtime.idleH >= DRIVER_BREAK_H && Number(vehicle.continuousHours || 0) > 0) {
            await prisma.vehicle.update({ where: { id: vehicle.id }, data: { continuousHours: 0 } });
            await driverAudit('SURUCU_MOLA', `${vehicle.driverName || 'Sürücü'} (${vehicle.plate}) depoda 45 dk mola verdi; kesintisiz sürüş süresi sıfırlandı.`);
            runtime.idleH = 0;
          }
        }
        driverRuntime.set(vehicle.id, runtime);
      }
      // Boşta park halindeki transit araçlar merkezde veya depoda yakıt ikmali yapar (sürücü molası yok)
      const parkedVans = (await prisma.vehicle.findMany({ where: { type: 'VAN', status: 'Boşta' } })).filter(v => !vehiclesOnRoad.has(v.id));
      for (const vehicle of parkedVans) {
        if (Number(vehicle.fuelLiters || 0) < Number(vehicle.tankCapacityL || 70) - 0.5) {
          await refuelTruck(vehicle, 'DEPODA');
        }
      }
    } catch (err) {
      console.error("Worker Hatası:", err.message);
    } finally {
      isWorkerRunning = false;
    }
  }, 1000);

  Object.assign(ctx, { stepRemainder });

  Object.defineProperty(ctx, 'isWorkerRunning', { get: () => isWorkerRunning, set: value => { isWorkerRunning = value; }, enumerable: true });
}

module.exports = { register };
