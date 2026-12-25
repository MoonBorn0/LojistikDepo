const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSchedule, parseTrDate } = require('../scheduleSegments');

const SPEEDS = { TRUCK: 70, VAN: 40, DRONE: 60, PLANE: 750 };
const tr = (date, time) => new Date(`${date}T${time}:00+03:00`);
const DAY = parseTrDate('2026-05-10');

function baseInput(overrides = {}) {
  return {
    vehicles: [{ id: 1, plate: '34 ABC 123', type: 'TRUCK', driverName: 'Ahmet Yılmaz', status: 'Boşta' }],
    deliveries: [],
    audits: [],
    refuels: [],
    customers: [{ id: 10, name: 'Kadıköy Teknoloji Mağazası' }, { id: 11, name: 'Üsküdar Market' }],
    warehouses: [{ id: 1, name: 'İstanbul Depo' }, { id: 2, name: 'Ankara Depo' }],
    now: tr('2026-05-10', '12:00'),
    dayStart: DAY.dayStart,
    dayEnd: DAY.dayEnd,
    speeds: SPEEDS,
    ...overrides
  };
}

test('Gece yarısı taşan seferler gün sınırına kırpılır, gün dışındakiler atılır', () => {
  const res = buildSchedule(baseInput({
    deliveries: [
      {
        id: 1,
        vehicleId: 1,
        warehouseId: 2,
        customerId: null,
        status: 'Tamamlandı',
        isReturn: false,
        departedSimAt: tr('2026-05-09', '22:30'),
        arrivedSimAt: tr('2026-05-10', '01:30')
      },
      {
        id: 2,
        vehicleId: 1,
        warehouseId: 1,
        customerId: null,
        status: 'Tamamlandı',
        isReturn: true,
        departedSimAt: tr('2026-05-10', '23:00'),
        arrivedSimAt: tr('2026-05-11', '00:45')
      },
      {
        id: 3,
        vehicleId: 1,
        warehouseId: 2,
        customerId: null,
        status: 'Tamamlandı',
        isReturn: false,
        departedSimAt: tr('2026-05-09', '10:00'),
        arrivedSimAt: tr('2026-05-09', '12:00')
      },
      {
        id: 4,
        vehicleId: 1,
        warehouseId: 2,
        customerId: null,
        status: 'Tamamlandı',
        isReturn: false,
        departedSimAt: null,
        arrivedSimAt: tr('2026-05-10', '09:00')
      }
    ],
    now: tr('2026-05-11', '10:00')
  }));

  assert.equal(res.isToday, false);
  const segs = res.vehicles[0].segments;
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0], {
    kind: 'SEFER',
    start: tr('2026-05-10', '00:00').toISOString(),
    end: tr('2026-05-10', '01:30').toISOString(),
    planned: false,
    label: 'Ankara Depo'
  });
  assert.deepEqual(segs[1], {
    kind: 'DONUS',
    start: tr('2026-05-10', '23:00').toISOString(),
    end: tr('2026-05-11', '00:00').toISOString(),
    planned: false,
    label: 'Depoya dönüş'
  });
});

test('Devam eden sefer şu an noktasında gerçekleşen ve planlanan olarak bölünür', () => {
  const res = buildSchedule(baseInput({
    vehicles: [{ id: 1, plate: '34 ABC 123', type: 'TRUCK', driverName: 'Ahmet Yılmaz', status: 'Transferde' }],
    deliveries: [{
      id: 10,
      vehicleId: 1,
      warehouseId: 1,
      customerId: 10,
      status: 'Yolda',
      isReturn: false,
      distanceKm: 210,
      currentStep: 100,
      totalSteps: 300,
      departedSimAt: tr('2026-05-10', '08:00')
    }],
    now: tr('2026-05-10', '09:00')
  }));

  const v = res.vehicles[0];
  assert.equal(v.segments.length, 2);
  assert.deepEqual(v.segments[0], {
    kind: 'SEFER',
    start: tr('2026-05-10', '08:00').toISOString(),
    end: tr('2026-05-10', '09:00').toISOString(),
    planned: false,
    label: 'Kadıköy Teknoloji Mağazası'
  });
  assert.deepEqual(v.segments[1], {
    kind: 'SEFER',
    start: tr('2026-05-10', '09:00').toISOString(),
    end: tr('2026-05-10', '11:00').toISOString(),
    planned: true,
    label: 'Kadıköy Teknoloji Mağazası'
  });
  assert.equal(v.freeAt, tr('2026-05-10', '11:00').toISOString());
  assert.equal(v.freeLabel, "11:00'de boşalır");
  assert.equal(res.summary.onRoad, 1);
});

test('Sıradaki etaplar birbirinin ardına eklenir: plannedArrivalAt veya mesafe + 20 dk servis', () => {
  const res = buildSchedule(baseInput({
    vehicles: [{ id: 1, plate: '34 ABC 123', type: 'TRUCK', driverName: 'Ahmet Yılmaz', status: 'Transferde' }],
    deliveries: [
      {
        id: 1,
        vehicleId: 1,
        warehouseId: 1,
        customerId: 10,
        status: 'Yolda',
        isReturn: false,
        distanceKm: 70,
        currentStep: 50,
        totalSteps: 100,
        departedSimAt: tr('2026-05-10', '09:30')
      },
      {
        id: 2,
        vehicleId: 1,
        warehouseId: 1,
        customerId: 11,
        status: 'Sırada',
        isReturn: false,
        distanceKm: 35,
        plannedArrivalAt: tr('2026-05-10', '11:30')
      },
      {
        id: 3,
        vehicleId: 1,
        warehouseId: 2,
        customerId: null,
        status: 'Sırada',
        isReturn: false,
        distanceKm: 70,
        plannedArrivalAt: tr('2026-05-10', '11:00')
      }
    ],
    now: tr('2026-05-10', '10:00')
  }));

  const v = res.vehicles[0];
  assert.equal(v.segments.length, 4);
  assert.equal(v.segments[1].end, tr('2026-05-10', '10:30').toISOString());
  assert.deepEqual(v.segments[2], {
    kind: 'SEFER',
    start: tr('2026-05-10', '10:30').toISOString(),
    end: tr('2026-05-10', '11:30').toISOString(),
    planned: true,
    label: 'Üsküdar Market'
  });
  assert.deepEqual(v.segments[3], {
    kind: 'SEFER',
    start: tr('2026-05-10', '11:30').toISOString(),
    end: tr('2026-05-10', '12:50').toISOString(),
    planned: true,
    label: 'Ankara Depo'
  });
  assert.equal(v.freeAt, tr('2026-05-10', '12:50').toISOString());
  assert.equal(v.freeLabel, "12:50'de boşalır");
});

test('Bitiş kaydı olmayan mola ve dinlenme varsayılan süresiyle kapanır', () => {
  const res = buildSchedule(baseInput({
    audits: [
      {
        action: 'SURUCU_MOLA',
        details: 'Ahmet Yılmaz (34 ABC 123) 4,5 saat kesintisiz sürdü; 45 dk mola verdi.',
        simAt: tr('2026-05-10', '08:00')
      },
      {
        action: 'SURUCU_DINLENME',
        details: 'Ahmet Yılmaz (34 ABC 123) günlük sürüş sınırına ulaştı; 11 saat günlük dinlenme verdi.',
        simAt: tr('2026-05-10', '10:00')
      }
    ],
    now: tr('2026-05-10', '22:00')
  }));

  const segs = res.vehicles[0].segments;
  assert.equal(segs.length, 2);
  assert.equal(segs[0].kind, 'MOLA');
  assert.equal(segs[0].start, tr('2026-05-10', '08:00').toISOString());
  assert.equal(segs[0].end, tr('2026-05-10', '08:45').toISOString());
  assert.equal(segs[0].planned, false);
  assert.equal(segs[1].kind, 'DINLENME');
  assert.equal(segs[1].start, tr('2026-05-10', '10:00').toISOString());
  assert.equal(segs[1].end, tr('2026-05-10', '21:00').toISOString());
  assert.equal(segs[1].planned, false);
});

test('İki kamyonun mola, bakım ve yakıt kayıtları birbirine karışmaz', () => {
  const res = buildSchedule(baseInput({
    vehicles: [
      { id: 1, plate: '34 ABC 123', type: 'TRUCK', driverName: 'Ahmet Yılmaz', status: 'Boşta' },
      { id: 2, plate: '06 XYZ 456', type: 'TRUCK', driverName: 'Mehmet Demir', status: 'Boşta' }
    ],
    audits: [
      {
        action: 'SURUCU_MOLA',
        details: 'Ahmet Yılmaz (34 ABC 123) 4,5 saat kesintisiz sürdü; 45 dk mola verdi.',
        simAt: tr('2026-05-10', '09:00')
      },
      {
        action: 'SURUCU_DEVAM',
        details: 'Mehmet Demir (06 XYZ 456) molasını tamamladı; sefere devam ediyor.',
        simAt: tr('2026-05-10', '09:10')
      },
      {
        action: 'BAKIM_BASLADI',
        details: '06 XYZ 456 planlı bakıma alındı (3.100 km).',
        simAt: tr('2026-05-10', '10:00')
      },
      {
        action: 'BAKIM_BITTI',
        details: '06 XYZ 456 bakımı tamamlandı.',
        simAt: tr('2026-05-10', '11:30')
      }
    ],
    refuels: [
      { vehicleId: 2, plate: '06 XYZ 456', kind: 'YOLDA', location: 'Bolu', simAt: tr('2026-05-10', '08:00') },
      { vehicleId: 1, plate: '34 ABC 123', kind: 'DEPODA', location: 'İstanbul', simAt: tr('2026-05-10', '08:00') }
    ],
    now: tr('2026-05-10', '15:00')
  }));

  const truckA = res.vehicles.find(v => v.id === 1);
  const truckB = res.vehicles.find(v => v.id === 2);

  assert.equal(truckA.segments.length, 1);
  assert.equal(truckA.segments[0].kind, 'MOLA');
  assert.equal(truckA.segments[0].end, tr('2026-05-10', '09:45').toISOString());

  assert.equal(truckB.segments.length, 2);
  assert.deepEqual(truckB.segments[0], {
    kind: 'YAKIT',
    start: tr('2026-05-10', '08:00').toISOString(),
    end: tr('2026-05-10', '08:20').toISOString(),
    planned: false,
    label: 'Bolu'
  });
  assert.equal(truckB.segments[1].kind, 'BAKIM');
  assert.equal(truckB.segments[1].start, tr('2026-05-10', '10:00').toISOString());
  assert.equal(truckB.segments[1].end, tr('2026-05-10', '11:30').toISOString());
});

test('Emojili arıza kaydı yalnızca arızalanan ilk kamyona yazılır, kurtarma kamyonuna karışmaz', () => {
  const res = buildSchedule(baseInput({
    vehicles: [
      { id: 1, plate: '34 ABC 123', type: 'TRUCK', driverName: 'Ahmet Yılmaz', status: 'Boşta' },
      { id: 2, plate: '06 DEF 789', type: 'TRUCK', driverName: 'Can Kaya', status: 'Boşta' }
    ],
    audits: [
      {
        action: 'ARAC_ARIZASI',
        details: '⚠️ 34 ABC 123 yolda arızalandı. 06 DEF 789 18.4 km uzaktan gelip yükü devralacak ve Ankara Depo hedefine devam edecek.',
        simAt: tr('2026-05-10', '10:00')
      },
      {
        action: 'ARAC_ONARILDI',
        details: '🔧 34 ABC 123 onarıldı ve yeniden servise alındı.',
        simAt: tr('2026-05-10', '13:30')
      }
    ],
    now: tr('2026-05-10', '15:00')
  }));

  const broken = res.vehicles.find(v => v.id === 1);
  const rescue = res.vehicles.find(v => v.id === 2);

  assert.equal(broken.segments.length, 1);
  assert.deepEqual(broken.segments[0], {
    kind: 'ARIZA',
    start: tr('2026-05-10', '10:00').toISOString(),
    end: tr('2026-05-10', '13:30').toISOString(),
    planned: false,
    label: 'Arıza'
  });
  assert.equal(rescue.segments.length, 0);
});

test('Açık uçlu bakım (kalan 0 saat) şu ana kadar çizilir ve planlanan sayılmaz', () => {
  const res = buildSchedule(baseInput({
    vehicles: [{
      id: 1,
      plate: '34 ABC 123',
      type: 'TRUCK',
      driverName: 'Ahmet Yılmaz',
      status: 'Bakımda',
      maintenanceRemainingH: 0
    }],
    audits: [{
      action: 'ARAC_ARIZASI',
      details: '⚠️ 34 ABC 123 yolda arızalandı. 06 DEF 789 5.0 km uzaktan gelip yükü devralacak.',
      simAt: tr('2026-05-10', '09:00')
    }],
    now: tr('2026-05-10', '12:00')
  }));

  const v = res.vehicles[0];
  assert.equal(v.segments.length, 1);
  assert.deepEqual(v.segments[0], {
    kind: 'ARIZA',
    start: tr('2026-05-10', '09:00').toISOString(),
    end: tr('2026-05-10', '12:00').toISOString(),
    planned: false,
    label: 'Arıza'
  });
  assert.equal(v.freeAt, null);
  assert.equal(v.freeLabel, 'Bakımda');
  assert.equal(res.summary.maintenance, 1);
});

test('Doluluk yüzdesi çakışan seferleri birleştirir, mola/bakım ve planlanan kısmı saymaz', () => {
  const res = buildSchedule(baseInput({
    vehicles: [{ id: 1, plate: '34 ABC 123', type: 'TRUCK', driverName: 'Ahmet Yılmaz', status: 'Transferde' }],
    deliveries: [
      {
        id: 1,
        vehicleId: 1,
        warehouseId: 2,
        customerId: null,
        status: 'Tamamlandı',
        isReturn: false,
        departedSimAt: tr('2026-05-10', '02:00'),
        arrivedSimAt: tr('2026-05-10', '06:00')
      },
      {
        id: 2,
        vehicleId: 1,
        warehouseId: 1,
        customerId: null,
        status: 'Tamamlandı',
        isReturn: true,
        departedSimAt: tr('2026-05-10', '04:00'),
        arrivedSimAt: tr('2026-05-10', '08:00')
      },
      {
        id: 3,
        vehicleId: 1,
        warehouseId: 2,
        customerId: null,
        status: 'Yolda',
        isReturn: false,
        distanceKm: 140,
        currentStep: 0,
        totalSteps: 100,
        departedSimAt: tr('2026-05-10', '10:00')
      }
    ],
    audits: [{
      action: 'SURUCU_MOLA',
      details: 'Ahmet Yılmaz (34 ABC 123) 4,5 saat kesintisiz sürdü; 45 dk mola verdi.',
      simAt: tr('2026-05-10', '08:00')
    }],
    now: tr('2026-05-10', '10:00')
  }));

  // 00:00–10:00 arası geçen 10 saatte çakışan 02:00–06:00 + 04:00–08:00 = 6 saat → %60
  assert.equal(res.vehicles[0].utilizationPct, 60);
});

test('Boş gün ve araç türü/yolda sıralaması', () => {
  const res = buildSchedule(baseInput({
    vehicles: [
      { id: 3, plate: 'IHA-01', type: 'DRONE', driverName: 'Otonom', status: 'Boşta' },
      { id: 2, plate: 'TC-KRG', type: 'PLANE', driverName: 'Pilot Ali', status: 'Boşta' },
      { id: 1, plate: '34 AAA 001', type: 'TRUCK', driverName: 'Veli Can', status: 'Boşta' },
      { id: 4, plate: '34 ZZZ 999', type: 'TRUCK', driverName: 'Kemal Ak', status: 'Transferde' }
    ],
    now: tr('2026-05-10', '14:00')
  }));

  assert.deepEqual(res.vehicles.map(v => v.plate), ['34 ZZZ 999', '34 AAA 001', 'TC-KRG', 'IHA-01']);
  assert.deepEqual(res.summary, { onRoad: 1, idle: 3, maintenance: 0 });
  for (const v of res.vehicles) {
    assert.deepEqual(v.segments, []);
    assert.equal(v.utilizationPct, 0);
    assert.equal(v.freeAt, null);
    assert.equal(v.freeLabel, v.status === 'Transferde' ? 'Kapıda bekliyor' : 'Boşta');
  }
  assert.equal(parseTrDate('2026-02-30'), null);
  assert.equal(parseTrDate('gecersiz'), null);
});

test('Transit araç kamyondan sonra sıralanır, YUKLEME segmenti ve VAN hızı doğru hesaplanır', () => {
  const res = buildSchedule(baseInput({
    vehicles: [
      { id: 3, plate: 'IHA-01', type: 'DRONE', driverName: 'Otonom', status: 'Boşta' },
      { id: 2, plate: 'TC-KRG', type: 'PLANE', driverName: 'Pilot Ali', status: 'Boşta' },
      { id: 5, plate: '34 TRN 101', type: 'VAN', driverName: 'Kadir Aksoy', status: 'Transferde' },
      { id: 1, plate: '34 AAA 001', type: 'TRUCK', driverName: 'Veli Can', status: 'Boşta' }
    ],
    deliveries: [
      {
        id: 10,
        vehicleId: 5,
        warehouseId: 1,
        customerId: null,
        status: 'Tamamlandı',
        isReturn: false,
        isLoading: true,
        departedSimAt: tr('2026-05-10', '08:00'),
        arrivedSimAt: tr('2026-05-10', '08:30')
      },
      {
        id: 11,
        vehicleId: 5,
        warehouseId: 1,
        customerId: 10,
        status: 'Yolda',
        isReturn: false,
        isLoading: false,
        distanceKm: 40,
        currentStep: 50,
        totalSteps: 100,
        departedSimAt: tr('2026-05-10', '08:30')
      },
      {
        id: 12,
        vehicleId: 5,
        warehouseId: 1,
        customerId: null,
        status: 'Sırada',
        isReturn: true,
        isLoading: false,
        distanceKm: 20
      }
    ],
    now: tr('2026-05-10', '09:00')
  }));

  assert.deepEqual(res.vehicles.map(v => v.plate), ['34 AAA 001', '34 TRN 101', 'TC-KRG', 'IHA-01']);
  const van = res.vehicles.find(v => v.id === 5);
  assert.equal(van.segments.length, 4);
  assert.deepEqual(van.segments[0], {
    kind: 'YUKLEME',
    start: tr('2026-05-10', '08:00').toISOString(),
    end: tr('2026-05-10', '08:30').toISOString(),
    planned: false,
    label: 'Depodan yükleme'
  });
  assert.equal(van.segments[2].end, tr('2026-05-10', '09:30').toISOString());
  assert.deepEqual(van.segments[3], {
    kind: 'DONUS',
    start: tr('2026-05-10', '09:30').toISOString(),
    end: tr('2026-05-10', '10:20').toISOString(),
    planned: true,
    label: 'Depoya dönüş'
  });
  assert.equal(van.utilizationPct, 11);
  assert.equal(van.freeAt, tr('2026-05-10', '10:20').toISOString());
  assert.equal(van.freeLabel, "10:20'de boşalır");
});
