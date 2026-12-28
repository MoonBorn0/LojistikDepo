// Şehir içi transit dağıtıcı (van dispatcher) ve /api/hubs ucu

const {
  nearestHub,
  deliveryHoursBetween,
  isOrderVanEligible,
  sortVanCandidates,
  shouldDispatchVan,
  canServeNow,
  isNextDay,
  droneOverflow,
  selectVanAndCandidates
} = require('../vanPlan');

function register(ctx) {
  const {
    app, prisma, io, DRONE_MAX_PAYLOAD_KG, DRONE_MAX_RANGE_KM, VAN_AVG_SPEED_KMH,
    VAN_MAX_CUSTOMERS, VAN_GROUP_WAIT_SIM_H, DRONE_TO_VAN_WAIT_SIM_H,
    DAILY_REPORT_FUEL_PRICE_PER_LITER, BREAKDOWN_REPAIR_H, VEHICLE_SPEED_KMH,
    calculateHaversineDistance, simNow, simStampLabel, simMinuteOfDay, isDeliveryHour,
    deliveryWindow, windowText, customerNotification, plannedWindowArrival,
    getDroneBattery, orderRequiresCold, computeLegRoute, truckOrderItems, orderSourceId,
    optimizeTruckStopOrder, tripStopText
  } = ctx;

  Object.assign(ctx, { dispatchVanDeliveries, startVanReturn });

  async function findCityPair(hub, depots) {
    const cityWord = hub.name.split(' ')[0];
    const byName = depots.find(d => d.name.startsWith(cityWord));
    if (byName) return byName;
    return depots
      .map(d => ({ d, km: calculateHaversineDistance(hub.latitude, hub.longitude, d.latitude, d.longitude) }))
      .sort((a, b) => a.km - b.km)[0]?.d || null;
  }

  // Bir transit araç son durağından sonra sıradaki dönüş etabı yoksa (yedek durum) üssüne döner
  async function startVanReturn(vehicle, from) {
    try {
      const [warehouses, carryingReturns] = await Promise.all([
        prisma.warehouse.findMany({ where: { isOpen: true } }),
        prisma.returnRequest.count({ where: { vehicleId: vehicle.id, status: 'ARACTA' } })
      ]);
      const hubs = warehouses.filter(w => w.isHub);
      const depots = warehouses.filter(w => !w.isHub);
      const homeHub = hubs.find(h => h.id === vehicle.homeWarehouseId) || nearestHub(from, hubs, calculateHaversineDistance);
      const mainDepot = homeHub ? await findCityPair(homeHub, depots) : depots[0];
      if (!homeHub) throw new Error('Dağıtım merkezi bulunamadı.');

      const createdAt = new Date();
      const firstTarget = carryingReturns > 0 && mainDepot ? mainDepot : homeHub;
      const firstLeg = await computeLegRoute(vehicle, from, firstTarget, 0);
      await prisma.delivery.create({
        data: {
          vehicleId: vehicle.id,
          warehouseId: firstTarget.id,
          sourceId: null,
          productId: null,
          quantity: 0,
          isReturn: true,
          distanceKm: firstLeg.distanceKm,
          fuelCost: Number((firstLeg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)),
          routeJson: JSON.stringify(firstLeg.coordinates),
          currentStep: 0,
          totalSteps: Math.max(0, firstLeg.coordinates.length - 1),
          pointsPerStep: Math.max(1, Math.floor(firstLeg.coordinates.length / 200)),
          status: 'Yolda',
          createdAt,
          departedAt: createdAt
        }
      });

      if (carryingReturns > 0 && mainDepot && mainDepot.id !== homeHub.id) {
        const secondLeg = await computeLegRoute(vehicle, mainDepot, homeHub, 0);
        await prisma.delivery.create({
          data: {
            vehicleId: vehicle.id,
            warehouseId: homeHub.id,
            sourceId: null,
            productId: null,
            quantity: 0,
            isReturn: true,
            distanceKm: secondLeg.distanceKm,
            fuelCost: Number((secondLeg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)),
            routeJson: JSON.stringify(secondLeg.coordinates),
            currentStep: 0,
            totalSteps: Math.max(0, secondLeg.coordinates.length - 1),
            pointsPerStep: Math.max(1, Math.floor(secondLeg.coordinates.length / 200)),
            status: 'Sırada',
            createdAt: new Date(createdAt.getTime() + 1)
          }
        });
      }

      await prisma.auditLog.create({
        data: {
          action: 'TRANSIT_DONUS',
          details: `${vehicle.plate} transit aracı ${firstTarget.name} noktasına dönüyor (${firstLeg.distanceKm.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km).`
        }
      });
      return { warehouse: firstTarget, coordinates: firstLeg.coordinates };
    } catch (error) {
      console.error('Transit dönüş etabı açılamadı:', error.message);
      await prisma.vehicle.updateMany({
        where: { id: vehicle.id, status: 'Transferde' },
        data: {
          status: vehicle.maintenanceAfterTrip ? 'Bakımda' : 'Boşta',
          maintenanceRemainingH: vehicle.maintenanceAfterTrip ? BREAKDOWN_REPAIR_H : 0,
          maintenanceAfterTrip: false
        }
      });
      return null;
    }
  }

  async function dispatchVanDeliveries() {
    if (!isDeliveryHour() || !ctx.automationState.autoVanDispatch || ctx.simulationSpeed === 0 || dispatchVanDeliveries.running) return;
    dispatchVanDeliveries.running = true;
    try {
      const now = simNow();
      const [allWarehouses, idleVansAll, openOrders, pendingReturns] = await Promise.all([
        prisma.warehouse.findMany({ where: { isOpen: true } }),
        prisma.vehicle.findMany({ where: { type: 'VAN', status: 'Boşta' }, orderBy: { id: 'asc' } }),
        prisma.customerOrder.findMany({
          where: { OR: [{ status: 'BEKLIYOR' }, { status: 'DAGITIMDA', assignedVehicleId: null }] },
          include: { customer: true },
          orderBy: { createdAt: 'asc' }
        }),
        prisma.returnRequest.findMany({ where: { status: 'TALEP' }, orderBy: { createdAt: 'asc' } })
      ]);

      const hubs = allWarehouses.filter(w => w.isHub);
      const depots = allWarehouses.filter(w => !w.isHub);
      if (!hubs.length || !idleVansAll.length) return;

      const depotById = new Map(depots.map(d => [d.id, d]));
      const hubById = new Map(hubs.map(h => [h.id, h]));

      const orderIds = openOrders.map(o => o.id);
      const [activeOrderDeliveries, completedHubArrivals, returnCustomers] = await Promise.all([
        orderIds.length
          ? prisma.delivery.findMany({ where: { orderId: { in: orderIds }, status: { in: ['Yolda', 'Sırada'] } }, select: { orderId: true } })
          : [],
        orderIds.length
          ? prisma.delivery.findMany({
              where: { orderId: { in: orderIds }, status: 'Tamamlandı', customerId: null, vehicle: { type: { not: 'DRONE' } } },
              orderBy: { id: 'desc' },
              select: { orderId: true, warehouseId: true, arrivedSimAt: true, arrivedAt: true }
            })
          : [],
        pendingReturns.length
          ? prisma.customer.findMany({ where: { id: { in: [...new Set(pendingReturns.map(r => r.customerId))] } } })
          : []
      ]);

      const activeOrderIds = new Set(activeOrderDeliveries.map(d => d.orderId));
      const arrivalByOrderId = new Map();
      for (const arr of completedHubArrivals) {
        if (!arrivalByOrderId.has(arr.orderId)) arrivalByOrderId.set(arr.orderId, arr);
      }
      const returnCustomerById = new Map(returnCustomers.map(c => [c.id, c]));

      const candidatesByHub = new Map(hubs.map(h => [h.id, []]));
      const droneWaitingByHub = new Map(hubs.map(h => [h.id, []]));

      for (const order of openOrders) {
        if (order.assignedVehicleId || activeOrderIds.has(order.id)) continue;
        const droneBlocked = ctx.droneOrders.isBlocked(order.id);
        const customerHub = nearestHub(order.customer, hubs, calculateHaversineDistance);
        if (!customerHub) continue;
        const window = deliveryWindow(order.customer);
        if (!window) continue;

        const arrival = arrivalByOrderId.get(order.id);
        const sourceDepot = depotById.get(orderSourceId(order));

        let at = null;
        let pickupPoint = null;
        let availableAt = null;

        if (order.status === 'BEKLIYOR') {
          if (!sourceDepot) continue;
          const sourceHub = nearestHub(sourceDepot, hubs, calculateHaversineDistance);
          if (!sourceHub || sourceHub.id !== customerHub.id) continue;
          at = 'DEPO';
          pickupPoint = sourceDepot;
          availableAt = order.simAt || order.createdAt;
        } else if (order.status === 'DAGITIMDA') {
          if (arrival && hubById.has(arrival.warehouseId)) {
            if (arrival.warehouseId !== customerHub.id) continue;
            at = 'HUB';
            pickupPoint = hubById.get(arrival.warehouseId);
            availableAt = arrival.arrivedSimAt || arrival.arrivedAt || order.simAt || order.createdAt;
          } else if (sourceDepot) {
            const sourceHub = nearestHub(sourceDepot, hubs, calculateHaversineDistance);
            if (!sourceHub || sourceHub.id !== customerHub.id) continue;
            at = 'DEPO';
            pickupPoint = sourceDepot;
            availableAt = order.simAt || order.createdAt;
          } else {
            continue;
          }
        } else {
          continue;
        }

        const cold = orderRequiresCold(order);
        const eligible = isOrderVanEligible({
          order,
          pickupPoint,
          availableAt,
          now,
          distanceFn: calculateHaversineDistance,
          requiresCold: cold,
          maxDronePayloadKg: droneBlocked ? -1 : DRONE_MAX_PAYLOAD_KG,
          maxDroneRangeKm: DRONE_MAX_RANGE_KM,
          droneToVanWaitH: DRONE_TO_VAN_WAIT_SIM_H
        });
        const candidate = {
          ...order,
          customer: { ...order.customer, ...window },
          at,
          availableAt,
          requiresCold: cold
        };
        if (eligible) candidatesByHub.get(customerHub.id).push(candidate);
        else if (canServeNow(order.customer, now)) droneWaitingByHub.get(customerHub.id).push(candidate);
      }

      // Fırtınada ya da sabah yığılmasında transit, drone'un yarım saatlik önceliğini beklemez
      const idleDrones = await prisma.vehicle.findMany({ where: { type: 'DRONE', status: 'Boşta' }, select: { latitude: true, longitude: true } });
      await Promise.all(hubs.map(async hub => {
        const waiting = droneWaitingByHub.get(hub.id);
        if (!waiting.length) return;
        const weather = await ctx.getDroneWeather(hub.latitude, hub.longitude, hub.id);
        const count = idleDrones.filter(drone => nearestHub(drone, hubs, calculateHaversineDistance)?.id === hub.id).length;
        candidatesByHub.get(hub.id).push(...droneOverflow(waiting, count, weather.flyable, now));
      }));

      for (const reqRow of pendingReturns) {
        const customer = returnCustomerById.get(reqRow.customerId);
        if (!customer) continue;
        const window = deliveryWindow(customer);
        if (!window) continue;
        const customerHub = nearestHub(customer, hubs, calculateHaversineDistance);
        if (!customerHub) continue;
        const sourceDepot = depotById.get(reqRow.warehouseId);
        if (sourceDepot) {
          const sourceHub = nearestHub(sourceDepot, hubs, calculateHaversineDistance);
          if (sourceHub && sourceHub.id !== customerHub.id) continue;
        }
        candidatesByHub.get(customerHub.id).push({
          id: 1000000 + reqRow.id,
          isPickup: true,
          request: reqRow,
          customer: { ...customer, ...window },
          customerId: reqRow.customerId,
          totalWeight: reqRow.totalWeight,
          simAt: reqRow.simAt,
          createdAt: reqRow.createdAt,
          availableAt: reqRow.simAt || reqRow.createdAt,
          promisedSimAt: null,
          at: 'PICKUP',
          requiresCold: false
        });
      }

      // Şehirler birbirini beklemez; birindeki hata diğerlerinin seferini durdurmaz
      const dispatchHub = async (hub, skipCustomers = new Set()) => {
        const candidates = (candidatesByHub.get(hub.id) || [])
          .filter(c => !skipCustomers.has(c.customerId) && canServeNow(c.customer, now));
        if (!candidates.length) return;
        if (!shouldDispatchVan(candidates, now, { minOrders: 3, groupWaitSimH: VAN_GROUP_WAIT_SIM_H, urgentDueH: 2 })) return;

        const hubIdleVans = idleVansAll.filter(v => v.homeWarehouseId === hub.id);
        if (!hubIdleVans.length) return;

        const plan = selectVanAndCandidates({
          candidates,
          idleVans: hubIdleVans,
          now,
          maxCustomers: VAN_MAX_CUSTOMERS,
          defaultCapacity: 1200,
          orderRequiresColdFn: (c) => Boolean(c.requiresCold)
        });
        if (!plan) return;

        const { vehicle: van, selected, load } = plan;
        const mainDepot = await findCityPair(hub, depots);
        if (!mainDepot) return;

        const needsDepotLoad = selected.some(c => c.at === 'DEPO');
        const hasHubParcels = selected.some(c => c.at === 'HUB');
        const hasPickups = selected.some(c => c.isPickup);

        // Transit aracı bulunduğu noktadan başlar (asla ışınlanmaz)
        let currentPos = { latitude: van.latitude, longitude: van.longitude, name: van.plate };
        const preLegs = [];

        if (hasHubParcels && calculateHaversineDistance(currentPos.latitude, currentPos.longitude, hub.latitude, hub.longitude) >= 0.2) {
          const toHub = await computeLegRoute(van, currentPos, hub, 0);
          preLegs.push({ target: hub, leg: toHub, isLoading: true });
          currentPos = hub;
        }

        if (needsDepotLoad && calculateHaversineDistance(currentPos.latitude, currentPos.longitude, mainDepot.latitude, mainDepot.longitude) >= 0.05) {
          const toDepot = await computeLegRoute(van, currentPos, mainDepot, 0);
          preLegs.push({ target: mainDepot, leg: toDepot, isLoading: true });
          currentPos = mainDepot;
        }

        const byCustomer = new Map();
        for (const item of selected) {
          if (!byCustomer.has(item.customerId)) byCustomer.set(item.customerId, []);
          byCustomer.get(item.customerId).push(item);
        }
        const uniqueStops = [...byCustomer.values()].map(list => ({
          ...list[0],
          totalWeight: list.reduce((sum, item) => sum + Number(item.totalWeight || 0), 0)
        }));
        const ordered = (await optimizeTruckStopOrder(currentPos, uniqueStops, van)).flatMap(stop => byCustomer.get(stop.customerId));

        const customerLegs = [];
        let remainingWeight = load;
        const legPlans = ordered.map(item => {
          const plan = { order: item, from: currentPos, weight: remainingWeight };
          remainingWeight = Math.max(0, remainingWeight - Number(item.totalWeight || 0));
          currentPos = item.customer;
          return plan;
        });
        customerLegs.push(...await Promise.all(legPlans.map(async plan => ({
          order: plan.order, leg: await computeLegRoute(van, plan.from, plan.order.customer, plan.weight)
        }))));

        const returnLegs = [];
        if (hasPickups) {
          const toDepotRet = await computeLegRoute(van, currentPos, mainDepot, 0);
          returnLegs.push({ target: mainDepot, leg: toDepotRet });
          currentPos = mainDepot;
        }
        if (calculateHaversineDistance(currentPos.latitude, currentPos.longitude, hub.latitude, hub.longitude) >= 0.05 || !returnLegs.length) {
          const toHubRet = await computeLegRoute(van, currentPos, hub, 0);
          returnLegs.push({ target: hub, leg: toHubRet });
        }

        const departure = simNow();
        let plannedAt = departure;
        for (const pre of preLegs) {
          plannedAt = new Date(plannedAt.getTime() + (Number(pre.leg.distanceKm || 0) / VAN_AVG_SPEED_KMH) * 3600000);
        }
        const plannedCustomerLegs = customerLegs.map((item, idx) => {
          const arrival = plannedWindowArrival(item.order.customer, item.leg.distanceKm, plannedAt, VAN_AVG_SPEED_KMH);
          const sameStop = customerLegs[idx + 1]?.order.customerId === item.order.customerId;
          plannedAt = sameStop ? arrival : new Date(arrival.getTime() + 10 * 60000);
          return { ...item, plannedArrivalAt: arrival };
        });
        // Bugüne yetişmeyen durak seferden çıkarılır; yoksa transit geceyi kapıda geçirip arkasındaki paketleri bekletir
        const overnight = plannedCustomerLegs.filter(item => isNextDay(item.plannedArrivalAt, departure)).map(item => item.order.customerId);
        if (overnight.length) return dispatchHub(hub, new Set([...skipCustomers, ...overnight]));

        const totalDistance = [
          ...preLegs.map(p => p.leg.distanceKm),
          ...plannedCustomerLegs.map(c => c.leg.distanceKm),
          ...returnLegs.map(r => r.leg.distanceKm)
        ].reduce((sum, km) => sum + Number(km || 0), 0);

        const tripCreatedAt = new Date();
        const returnCreatedAt = new Date(tripCreatedAt.getTime() + 1);
        let firstLegCoords = null;

        const started = await prisma.$transaction(async tx => {
          if (!isDeliveryHour()) return false;
          const claim = await tx.vehicle.updateMany({
            where: { id: van.id, status: 'Boşta' },
            data: { status: 'Transferde' }
          });
          if (!claim.count) return false;

          let legSeq = 0;

          for (const pre of preLegs) {
            const isFirst = legSeq++ === 0;
            if (isFirst) firstLegCoords = pre.leg.coordinates;
            await tx.delivery.create({
              data: {
                vehicleId: van.id,
                warehouseId: pre.target.id,
                sourceId: null,
                orderId: null,
                customerId: null,
                productId: null,
                quantity: 0,
                isLoading: true,
                distanceKm: pre.leg.distanceKm,
                fuelCost: Number((pre.leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)),
                createdAt: tripCreatedAt,
                ...(isFirst ? { departedAt: tripCreatedAt } : {}),
                status: isFirst ? 'Yolda' : 'Sırada',
                routeJson: JSON.stringify(pre.leg.coordinates),
                currentStep: 0,
                totalSteps: Math.max(0, pre.leg.coordinates.length - 1),
                pointsPerStep: Math.max(1, Math.floor(pre.leg.coordinates.length / 200)),
                isFlight: false
              }
            });
          }

          for (const item of plannedCustomerLegs) {
            const { order, leg, plannedArrivalAt } = item;
            const isFirst = legSeq++ === 0;
            if (isFirst) firstLegCoords = leg.coordinates;
            const items = truckOrderItems(order.isPickup ? order.request : order);
            const quantity = items.reduce((sum, entry) => sum + Number(entry.quantity ?? entry.qty ?? 0), 0);

            if (order.isPickup) {
              const retClaim = await tx.returnRequest.updateMany({
                where: { id: order.request.id, status: 'TALEP' },
                data: { status: 'PLANLANDI', vehicleId: van.id }
              });
              if (!retClaim.count) throw new Error('VAN_CLAIM_CONFLICT');
              await tx.delivery.create({
                data: {
                  vehicleId: van.id,
                  warehouseId: mainDepot.id,
                  sourceId: mainDepot.id,
                  orderId: null,
                  customerId: order.customerId,
                  returnRequestId: order.request.id,
                  productId: null,
                  quantity,
                  distanceKm: leg.distanceKm,
                  fuelCost: Number((leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)),
                  windowStart: order.customer.windowStart,
                  windowEnd: order.customer.windowEnd,
                  plannedArrivalAt,
                  promisedAt: plannedArrivalAt,
                  createdAt: tripCreatedAt,
                  ...(isFirst ? { departedAt: tripCreatedAt } : {}),
                  status: isFirst ? 'Yolda' : 'Sırada',
                  routeJson: JSON.stringify(leg.coordinates),
                  currentStep: 0,
                  totalSteps: Math.max(0, leg.coordinates.length - 1),
                  pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 200)),
                  isFlight: false
                }
              });
              continue;
            }

            const orderClaim = await tx.customerOrder.updateMany({
              where: { id: order.id, status: order.status, assignedVehicleId: null },
              data: { status: 'DAGITIMDA', workflowStage: 'VRP_DAGITIM', assignedVehicleId: van.id, promisedSimAt: order.promisedSimAt }
            });
            if (!orderClaim.count) throw new Error('VAN_CLAIM_CONFLICT');

            const goodsDepotId = orderSourceId(order) || mainDepot.id;
            await tx.delivery.create({
              data: {
                vehicleId: van.id,
                warehouseId: goodsDepotId,
                sourceId: goodsDepotId,
                orderId: order.id,
                customerId: order.customerId,
                productId: null,
                quantity,
                distanceKm: leg.distanceKm,
                fuelCost: Number((leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)),
                windowStart: order.customer.windowStart,
                windowEnd: order.customer.windowEnd,
                plannedArrivalAt,
                promisedAt: plannedArrivalAt,
                promisedSimAt: order.promisedSimAt,
                createdAt: tripCreatedAt,
                ...(isFirst ? { departedAt: tripCreatedAt } : {}),
                status: isFirst ? 'Yolda' : 'Sırada',
                routeJson: JSON.stringify(leg.coordinates),
                currentStep: 0,
                totalSteps: Math.max(0, leg.coordinates.length - 1),
                pointsPerStep: Math.max(1, Math.floor(leg.coordinates.length / 200)),
                isFlight: false
              }
            });
          }

          for (const ret of returnLegs) {
            const isFirst = legSeq++ === 0;
            if (isFirst) firstLegCoords = ret.leg.coordinates;
            await tx.delivery.create({
              data: {
                vehicleId: van.id,
                warehouseId: ret.target.id,
                sourceId: null,
                orderId: null,
                customerId: null,
                productId: null,
                quantity: 0,
                isReturn: true,
                distanceKm: ret.leg.distanceKm,
                fuelCost: Number((ret.leg.fuelLiters * DAILY_REPORT_FUEL_PRICE_PER_LITER).toFixed(2)),
                createdAt: returnCreatedAt,
                ...(isFirst ? { departedAt: returnCreatedAt } : {}),
                status: isFirst ? 'Yolda' : 'Sırada',
                routeJson: JSON.stringify(ret.leg.coordinates),
                currentStep: 0,
                totalSteps: Math.max(0, ret.leg.coordinates.length - 1),
                pointsPerStep: Math.max(1, Math.floor(ret.leg.coordinates.length / 200)),
                isFlight: false
              }
            });
          }

          await tx.auditLog.create({
            data: {
              action: 'TRANSIT_DAGITIM',
              details: `${van.plate} transit aracı, ${hub.name} bölgesinde ${tripStopText(selected)} dağıtıma çıktı (${totalDistance.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km).`
            }
          });
          return true;
        }, { maxWait: 10000, timeout: 20000 }).catch(err => (err.message === 'VAN_CLAIM_CONFLICT' ? false : Promise.reject(err)));

        if (!started) return;

        if (firstLegCoords) {
          io.emit('route_started', { vehicleId: van.id, route: firstLegCoords.map(c => [c[1], c[0]]), isFlight: false, isVan: true });
        }
        const orderCount = selected.filter(s => !s.isPickup).length;
        io.emit('van_dispatch', { plate: van.plate, hubName: hub.name, orderCount, distanceKm: Number(totalDistance.toFixed(2)) });

        for (const item of plannedCustomerLegs) {
          if (item.order.isPickup) {
            await customerNotification(
              { id: item.order.request.orderId, orderNumber: item.order.request.returnNumber, customer: item.order.customer },
              'IADE_ALIM',
              `${item.order.request.returnNumber} iade alımınız transit aracımızla yaklaşık ${simStampLabel(item.plannedArrivalAt)} için planlandı.`
            );
            io.emit('return_changed');
            continue;
          }
          const { windowStart, windowEnd } = item.order.customer;
          const eta = simStampLabel(item.plannedArrivalAt);
          await customerNotification(
            item.order,
            'YOLA_CIKTI',
            `${item.order.orderNumber} siparişiniz transit aracımızla yola çıktı. Tahmini teslim ${eta} (teslimat aralığınız ${windowText(windowStart, windowEnd)}).`
          );
          const todayEnd = Math.floor(departure.getTime() / 60000) + windowEnd - simMinuteOfDay(departure);
          if (item.plannedArrivalAt.getTime() >= todayEnd * 60000) {
            await customerNotification(item.order, 'GECIKME', `${item.order.orderNumber} bugünkü teslimat aralığına yetişemiyor. Yeni tahmini teslim ${eta}.`);
          }
        }
        io.emit('data_changed');
      };
      await Promise.all(hubs.map(hub => dispatchHub(hub).catch(error => console.error(`Transit dağıtım hatası (${hub.name}):`, error.message))));
    } catch (error) {
      console.error('Transit dağıtım hatası:', error.message);
    } finally {
      dispatchVanDeliveries.running = false;
    }
  }

  const vanDispatchTimer = setInterval(dispatchVanDeliveries, 3000);
  if (vanDispatchTimer.unref) vanDispatchTimer.unref();
  ctx.vanDispatchTimer = vanDispatchTimer;

  // Şehir dağıtım merkezleri (hub) genel görünümü
  app.get('/api/hubs', async (req, res) => {
    try {
      const now = simNow();
      const nowMs = now.getTime();
      const dayStart = new Date(nowMs - simMinuteOfDay(now) * 60000);
      dayStart.setUTCSeconds(0, 0);
      const dayEnd = new Date(dayStart.getTime() + 86400000);

      const [allWarehouses, cityVehicles, openOrders, activeOrderDeliveries, todayDeliveries] = await Promise.all([
        prisma.warehouse.findMany({ where: { isOpen: true }, select: { id: true, name: true, latitude: true, longitude: true, isHub: true }, orderBy: { id: 'asc' } }),
        prisma.vehicle.findMany({
          where: { type: { in: ['VAN', 'DRONE'] } },
          include: {
            deliveries: {
              where: { status: { in: ['Yolda', 'Sırada'] } },
              orderBy: { id: 'asc' },
              select: { id: true, orderId: true, customerId: true, warehouseId: true, status: true, isLoading: true, isReturn: true }
            }
          },
          orderBy: { id: 'asc' }
        }),
        prisma.customerOrder.findMany({
          where: { status: { in: ['BEKLIYOR', 'DAGITIMDA'] } },
          include: { customer: true },
          orderBy: { createdAt: 'asc' }
        }),
        prisma.delivery.findMany({
          where: { orderId: { not: null }, status: { in: ['Yolda', 'Sırada'] } },
          select: {
            id: true, orderId: true, customerId: true, warehouseId: true, status: true,
            isLoading: true, isReturn: true, distanceKm: true, currentStep: true, totalSteps: true,
            plannedArrivalAt: true,
            vehicle: { select: { id: true, plate: true, type: true } },
            warehouse: { select: { id: true, name: true, isHub: true } }
          },
          orderBy: { id: 'asc' }
        }),
        prisma.delivery.findMany({
          where: {
            status: 'Tamamlandı',
            isReturn: false,
            isLoading: false,
            OR: [
              { arrivedSimAt: { gte: dayStart, lt: dayEnd } },
              { arrivedSimAt: null, arrivedAt: { gte: dayStart, lt: dayEnd } }
            ]
          },
          select: { orderId: true, customerId: true, warehouseId: true, vehicle: { select: { type: true } } }
        })
      ]);

      const hubs = allWarehouses.filter(w => w.isHub);
      const depots = allWarehouses.filter(w => !w.isHub);
      const whById = new Map(allWarehouses.map(w => [w.id, w]));
      const depotById = new Map(depots.map(d => [d.id, d]));
      const hubById = new Map(hubs.map(h => [h.id, h]));

      const unassignedOrderIds = openOrders.filter(o => o.assignedVehicleId == null).map(o => o.id);
      const vanOrderIds = cityVehicles.flatMap(v => v.deliveries.map(d => d.orderId)).filter(Boolean);
      const todayOrderIds = todayDeliveries.filter(d => d.orderId != null).map(d => d.orderId);
      const refCustomerIds = [...new Set([
        ...cityVehicles.flatMap(v => v.deliveries.map(d => d.customerId)),
        ...todayDeliveries.map(d => d.customerId)
      ].filter(Boolean))];
      const refOrderIds = [...new Set([...vanOrderIds, ...todayOrderIds])];

      const [completedHubArrivals, refCustomers, refOrders] = await Promise.all([
        unassignedOrderIds.length
          ? prisma.delivery.findMany({
              where: { orderId: { in: unassignedOrderIds }, status: 'Tamamlandı', customerId: null, vehicle: { type: { not: 'DRONE' } } },
              orderBy: { id: 'desc' },
              select: { orderId: true, warehouseId: true, arrivedSimAt: true, arrivedAt: true }
            })
          : [],
        refCustomerIds.length
          ? prisma.customer.findMany({ where: { id: { in: refCustomerIds } }, select: { id: true, name: true, latitude: true, longitude: true } })
          : [],
        refOrderIds.length
          ? prisma.customerOrder.findMany({
              where: { id: { in: refOrderIds } },
              select: { id: true, orderNumber: true, totalWeight: true, customer: { select: { id: true, name: true, latitude: true, longitude: true } } }
            })
          : []
      ]);

      const customerById = new Map(refCustomers.map(c => [c.id, c]));
      const orderById = new Map(refOrders.map(o => [o.id, o]));
      for (const o of openOrders) {
        if (!orderById.has(o.id)) orderById.set(o.id, o);
        if (o.customer && !customerById.has(o.customer.id)) customerById.set(o.customer.id, o.customer);
      }

      const activeOrderIds = new Set(activeOrderDeliveries.map(d => d.orderId));
      const arrivalByOrderId = new Map();
      for (const arr of completedHubArrivals) {
        if (!arrivalByOrderId.has(arr.orderId)) arrivalByOrderId.set(arr.orderId, arr);
      }

      const deliveredTodayByHub = new Map(hubs.map(h => [h.id, { van: 0, drone: 0, truck: 0 }]));
      for (const d of todayDeliveries) {
        const type = d.vehicle?.type;
        if (type !== 'VAN' && type !== 'DRONE' && type !== 'TRUCK') continue;
        if ((type === 'TRUCK' || type === 'VAN') && d.customerId == null) continue;
        if (type === 'DRONE' && d.orderId == null) continue;
        const cust = (d.customerId != null ? customerById.get(d.customerId) : null) ||
          (d.orderId != null ? orderById.get(d.orderId)?.customer : null);
        const targetHub = cust ? nearestHub(cust, hubs, calculateHaversineDistance) : null;
        if (!targetHub) continue;
        const bucket = deliveredTodayByHub.get(targetHub.id);
        if (type === 'VAN') bucket.van += 1;
        else if (type === 'DRONE') bucket.drone += 1;
        else if (type === 'TRUCK') bucket.truck += 1;
      }

      const vansAll = cityVehicles.filter(v => v.type === 'VAN');
      const dronesAll = cityVehicles.filter(v => v.type === 'DRONE');
      const deliveryHoursNow = isDeliveryHour(now);

      const response = [];
      for (const hub of hubs) {
        const mainDepot = await findCityPair(hub, depots);
        const city = hub.name.split(' ')[0];

        const hubVans = vansAll.filter(v => v.homeWarehouseId === hub.id || (v.homeWarehouseId == null && nearestHub(v, hubs, calculateHaversineDistance)?.id === hub.id));
        const vansPayload = hubVans.map(v => {
          const openCustLegs = v.deliveries.filter(d => d.customerId != null && !d.isReturn && !d.isLoading);
          const loadKg = openCustLegs.reduce((sum, d) => sum + Number(orderById.get(d.orderId)?.totalWeight || 0), 0);
          const stopsLeft = new Set(openCustLegs.map(d => d.customerId)).size;
          const activeLeg = v.deliveries.find(d => d.status === 'Yolda') || v.deliveries[0] || null;
          let nextStop = null;
          if (activeLeg) {
            if (activeLeg.isLoading) nextStop = 'Depodan yükleme';
            else if (activeLeg.isReturn) nextStop = whById.get(activeLeg.warehouseId)?.name || 'Dönüş';
            else if (activeLeg.customerId != null) nextStop = customerById.get(activeLeg.customerId)?.name || null;
          }
          return {
            id: v.id,
            plate: v.plate,
            driverName: v.driverName,
            status: v.status,
            refrigerated: Boolean(v.refrigerated),
            capacity: Number(v.capacity || 1200),
            latitude: v.latitude,
            longitude: v.longitude,
            fuelLiters: v.fuelLiters == null ? null : Math.round(Number(v.fuelLiters) * 10) / 10,
            tankCapacityL: v.tankCapacityL == null ? null : Number(v.tankCapacityL),
            loadKg: Math.round(loadKg * 10) / 10,
            stopsLeft,
            nextStop
          };
        });

        const hubDrones = dronesAll.filter(d =>
          d.homeWarehouseId === hub.id ||
          (mainDepot && d.homeWarehouseId === mainDepot.id) ||
          (d.homeWarehouseId == null && nearestHub(d, hubs, calculateHaversineDistance)?.id === hub.id)
        );
        const dronesPayload = hubDrones.map(d => ({
          id: d.id,
          plate: d.plate,
          status: d.status,
          batteryPct: Math.round(getDroneBattery(d.id).batteryPct)
        }));

        const waitingRaw = [];
        for (const order of openOrders) {
          if (order.assignedVehicleId != null || activeOrderIds.has(order.id)) continue;
          const customerHub = nearestHub(order.customer, hubs, calculateHaversineDistance);
          if (!customerHub || customerHub.id !== hub.id) continue;

          const arrival = arrivalByOrderId.get(order.id);
          const sourceDepot = depotById.get(orderSourceId(order));

          let at = null;
          let pickupPoint = null;
          let availableAt = null;
          if (arrival && arrival.warehouseId === hub.id) {
            at = 'HUB';
            pickupPoint = hub;
            availableAt = arrival.arrivedSimAt || arrival.arrivedAt || order.simAt || order.createdAt;
          } else if (sourceDepot && nearestHub(sourceDepot, hubs, calculateHaversineDistance)?.id === hub.id) {
            at = 'DEPO';
            pickupPoint = sourceDepot;
            availableAt = order.simAt || order.createdAt;
          } else {
            continue;
          }

          const cold = orderRequiresCold(order);
          const totalWeight = Number(order.totalWeight || 0);
          const distKm = pickupPoint ? calculateHaversineDistance(pickupPoint.latitude, pickupPoint.longitude, order.customer.latitude, order.customer.longitude) : Infinity;
          const droneSuitable = !ctx.droneOrders.isBlocked(order.id) && !cold && totalWeight <= DRONE_MAX_PAYLOAD_KG && distKm <= DRONE_MAX_RANGE_KM;
          const droneTimedOut = droneSuitable && availableAt != null && deliveryHoursBetween(availableAt, now) >= DRONE_TO_VAN_WAIT_SIM_H;
          const plan = droneSuitable && !droneTimedOut ? 'DRONE' : 'TRANSIT';
          const availMs = availableAt != null ? new Date(availableAt).getTime() : null;
          const waitingMinutes = availMs != null && Number.isFinite(availMs) ? Math.max(0, Math.round((nowMs - availMs) / 60000)) : 0;
          const dueMs = order.promisedSimAt != null ? new Date(order.promisedSimAt).getTime() : null;
          const late = dueMs != null && Number.isFinite(dueMs) && dueMs < nowMs;

          let reason;
          if (!deliveryHoursNow) reason = 'Teslimat saati bekleniyor';
          else if (plan === 'DRONE') reason = 'Drone bekleniyor';
          else if (!canServeNow(order.customer, now)) reason = 'Müşterinin kabul saati bekleniyor';
          else if (cold && !hubVans.some(v => v.status === 'Boşta' && v.refrigerated)) reason = 'Frigorifik transit bekleniyor';
          else if (!hubVans.some(v => v.status === 'Boşta')) reason = 'Boşta transit bekleniyor';
          else if (droneTimedOut) reason = 'Drone süresi doldu, transite aktarıldı';
          else reason = 'Sefer grubu bekleniyor';

          waitingRaw.push({
            orderId: order.id,
            orderNumber: order.orderNumber,
            customerName: order.customer?.name || 'Müşteri',
            totalWeight: Math.round(totalWeight * 10) / 10,
            cold,
            at,
            promisedSimAt: order.promisedSimAt ?? null,
            late,
            waitingMinutes,
            plan,
            reason,
            availableAt
          });
        }

        const waiting = sortVanCandidates(waitingRaw, now).map(({ availableAt, ...row }) => row);

        const incoming = activeOrderDeliveries
          .filter(d => d.warehouseId === hub.id && d.customerId == null && d.orderId != null && !d.isReturn && !d.isLoading)
          .map(d => {
            const ord = orderById.get(d.orderId);
            let etaLabel = null;
            if (d.status === 'Yolda') {
              const speed = VEHICLE_SPEED_KMH[d.vehicle?.type] || 70;
              const remSteps = Math.max(0, Number(d.totalSteps || 0) - Number(d.currentStep || 0));
              const remKm = Number(d.distanceKm || 0) * remSteps / Math.max(1, Number(d.totalSteps || 1));
              etaLabel = simStampLabel(new Date(nowMs + (remKm / speed) * 3600000));
            } else if (d.plannedArrivalAt) {
              etaLabel = simStampLabel(d.plannedArrivalAt);
            }
            return {
              orderId: d.orderId,
              orderNumber: ord?.orderNumber || `#${d.orderId}`,
              customerName: ord?.customer?.name || 'Müşteri',
              plate: d.vehicle?.plate || null,
              etaLabel
            };
          });

        response.push({
          id: hub.id,
          name: hub.name,
          city,
          latitude: hub.latitude,
          longitude: hub.longitude,
          mainDepot: mainDepot ? { id: mainDepot.id, name: mainDepot.name } : null,
          vans: vansPayload,
          drones: dronesPayload,
          waiting,
          incoming,
          deliveredToday: deliveredTodayByHub.get(hub.id) || { van: 0, drone: 0, truck: 0 },
          lateWaiting: waiting.filter(w => w.late).length
        });
      }

      res.json(response);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
}

module.exports = { register };
