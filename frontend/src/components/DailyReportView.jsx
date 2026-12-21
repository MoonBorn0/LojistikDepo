import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileText, RefreshCw } from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';
import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { API_URL } from '../config';
import { PageHeader, cssVar, stripEmoji } from './ui';

const INCIDENT_META = {
  GEOFENCE: { label: 'Bölge uyarısı', badgeClass: 'badge badge-info' },
  ARIZA: { label: 'Arıza', badgeClass: 'badge badge-crit' },
  YOL_KAPAMA: { label: 'Yol kapanması', badgeClass: 'badge badge-warn' },
  SOGUK_ZINCIR: { label: 'Soğuk zincir', badgeClass: 'badge badge-crit' },
  DIGER: { label: 'Diğer', badgeClass: 'badge' }
};

function getIncidentMeta(type) {
  return INCIDENT_META[type] || INCIDENT_META.DIGER;
}

function getLocalToday() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isFiniteNum(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function fmtInt(value) {
  if (!isFiniteNum(value)) return '—';
  return Math.round(Number(value)).toLocaleString('tr-TR');
}

function fmtDec(value, maxDigits = 1) {
  if (!isFiniteNum(value)) return '—';
  return Number(value).toLocaleString('tr-TR', { maximumFractionDigits: maxDigits });
}

function fmtMoney(value) {
  if (!isFiniteNum(value)) return '—';
  return `₺${Math.round(Number(value)).toLocaleString('tr-TR')}`;
}

function fmtMoneyPdf(value) {
  if (!isFiniteNum(value)) return '-';
  return `${Math.round(Number(value)).toLocaleString('tr-TR')} TL`;
}

function fmtPct(value) {
  if (!isFiniteNum(value)) return '—';
  return `%${Number(value).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`;
}

function fmtTemp(value) {
  if (!isFiniteNum(value)) return '—';
  return `${Number(value).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} °C`;
}

function fmtCompactMoney(value) {
  if (!isFiniteNum(value)) return '';
  const n = Number(value);
  const abs = Math.abs(n);
  if (abs >= 1_000_000) {
    return `₺${(n / 1_000_000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}M`;
  }
  if (abs >= 1_000) {
    return `₺${(n / 1_000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}B`;
  }
  return `₺${Math.round(n).toLocaleString('tr-TR')}`;
}

function fmtTime(value) {
  if (value === null || value === undefined || value === '') return '—';
  const raw = String(value).trim();
  const hhmm = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw);
  if (hhmm) return `${hhmm[1].padStart(2, '0')}:${hhmm[2]}`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function fmtDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function fmtHour(value) {
  if (value === null || value === undefined || value === '') return '—';
  const raw = String(value).trim();
  if (/^\d{1,2}:\d{2}$/.test(raw)) {
    const [h, m] = raw.split(':');
    return `${h.padStart(2, '0')}:${m}`;
  }
  const num = Number(raw);
  if (Number.isFinite(num)) {
    return `${String(Math.max(0, Math.min(23, Math.trunc(num)))).padStart(2, '0')}:00`;
  }
  return raw;
}

function readChartTheme() {
  if (typeof window === 'undefined') {
    return {
      orders: '#3b8bf5',
      deliveries: '#2eb872',
      revenue: '#f0a030',
      grid: '#243244',
      text: '#8a99ac'
    };
  }
  return {
    orders: cssVar('--container-blue') || '#3b8bf5',
    deliveries: cssVar('--accent') || '#2eb872',
    revenue: cssVar('--warn') || '#f0a030',
    grid: cssVar('--line') || '#243244',
    text: cssVar('--text-2') || '#8a99ac'
  };
}

// jsPDF varsayılan fontu Türkçe özel harfleri ve simgeleri bozduğu için ASCII karşılıklarına çevir
function toPdfAscii(value) {
  if (value === null || value === undefined || value === '') return '-';
  return stripEmoji(String(value))
    .replace(/₺/g, 'TL ')
    .replace(/₂/g, '2')
    .replace(/[—–]/g, '-')
    .replace(/°/g, '')
    .replace(/·/g, '|')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .replace(/ş/g, 's')
    .replace(/Ş/g, 'S')
    .replace(/ğ/g, 'g')
    .replace(/Ğ/g, 'G')
    .replace(/ç/g, 'c')
    .replace(/Ç/g, 'C')
    .replace(/ö/g, 'o')
    .replace(/Ö/g, 'O')
    .replace(/ü/g, 'u')
    .replace(/Ü/g, 'U')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function csvCell(value) {
  if (value === null || value === undefined || value === '') return '—';
  let str = stripEmoji(String(value));
  if (/^[=+@]/.test(str)) str = `'${str}`;
  if (/[;"\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function exportCsv(report, fallbackDate) {
  const reportDate = report?.date || fallbackDate;
  const sales = report?.sales || {};
  const deliveries = report?.deliveries || {};
  const byMode = deliveries.byMode || {};
  const co2 = deliveries.co2Kg || {};
  const drone = report?.drone || {};
  const procurement = report?.procurement || {};
  const coldChain = report?.coldChain || {};
  const returns = report?.returns;
  const maintenance = report?.maintenance;
  const fuel = report?.fuel;
  const hasReturns = Boolean(
    returns && typeof returns === 'object' && (isFiniteNum(returns.opened) || isFiniteNum(returns.received))
  );
  const hasMaintenance = Boolean(
    maintenance && typeof maintenance === 'object' && (isFiniteNum(maintenance.services) || isFiniteNum(maintenance.breakdowns))
  );
  const hasFuel = Boolean(
    fuel && typeof fuel === 'object' && (isFiniteNum(fuel.refuels) || isFiniteNum(fuel.liters) || isFiniteNum(fuel.cost))
  );
  const incidents = Array.isArray(report?.incidents) ? report.incidents : [];
  const criticalItems = Array.isArray(report?.stock?.criticalItems) ? report.stock.criticalItems : [];
  const hourly = Array.isArray(report?.hourly) ? report.hourly : [];

  const rows = [
    ['Bölüm', 'Metrik', 'Değer'],
    ['Genel', 'Rapor tarihi', reportDate],
    ['Genel', 'Oluşturulma', fmtDateTime(report?.generatedAt)],
    ['Satış', 'Sipariş adedi', fmtInt(sales.count)],
    ['Satış', 'Toplam ciro (TL)', fmtInt(sales.revenue)],
    ['Satış', 'Ortalama sipariş değeri (TL)', fmtInt(sales.avgOrderValue)],
    ['Satış', 'Otomatik satış', fmtInt(sales.autoCount)],
    ['Satış', 'Manuel satış', fmtInt(sales.manualCount)],
    ['Satış', 'Drone ile satış', fmtInt(sales.droneCount)],
    ['Teslimat', 'Tamamlanan sefer', fmtInt(deliveries.completedTrips)],
    ['Teslimat', 'Kamyon seferi', fmtInt(byMode.truck)],
    ...(isFiniteNum(deliveries.truckCustomerDrops)
      ? [['Teslimat', 'Kamyonla müşteriye', fmtInt(deliveries.truckCustomerDrops)]]
      : []),
    ['Teslimat', 'Uçak seferi', fmtInt(byMode.plane)],
    ['Teslimat', 'Drone seferi', fmtInt(byMode.drone)],
    ['Teslimat', 'Toplam mesafe (km)', fmtDec(deliveries.totalKm, 1)],
    ['Teslimat', 'Yakıt maliyeti (TL)', fmtInt(deliveries.fuelCost)],
    ['Teslimat', 'Yakıt tüketimi (L)', fmtDec(deliveries.fuelLiters, 1)],
    ...(isFiniteNum(deliveries.returnKm) ? [['Teslimat', 'Boş dönüş (km)', fmtDec(deliveries.returnKm, 1)]] : []),
    ['Teslimat', 'Toplam CO₂ (kg)', fmtDec(co2.total, 1)],
    ['Teslimat', 'Kamyon CO₂ (kg)', fmtDec(co2.truck, 1)],
    ['Teslimat', 'Uçak CO₂ (kg)', fmtDec(co2.plane, 1)],
    ['Teslimat', 'Drone CO₂ (kg)', fmtDec(co2.drone, 1)],
    ['Teslimat', 'OTIF', fmtPct(deliveries.otifPct)],
    ['Teslimat', 'Zamanında teslimat', fmtPct(deliveries.onTimePct)],
    ['Teslimat', 'Tam teslimat', fmtPct(deliveries.inFullPct)],
    ...(isFiniteNum(deliveries.windowCompliancePct)
      ? [
          ['Teslimat', 'Saat aralığına uyum', fmtPct(deliveries.windowCompliancePct)],
          ...(isFiniteNum(deliveries.windowStops)
            ? [['Teslimat', 'Saat aralıklı durak', fmtInt(deliveries.windowStops)]]
            : [])
        ]
      : []),
    ['Drone', 'Görev sayısı', fmtInt(drone.missions)],
    ['Drone', 'Ortalama batarya kullanımı', fmtPct(drone.avgBatteryUsePct)],
    ['Drone', 'Hava nedeniyle bekleme', fmtInt(drone.weatherBlocks)],
    ['Soğuk zincir', 'Alarm sayısı', fmtInt(coldChain.alarms)],
    ['Soğuk zincir', 'En yüksek dorse sıcaklığı', fmtTemp(coldChain.maxTempC)],
    ['Soğuk zincir', 'Soğuk yüklü sefer', fmtInt(coldChain.tripsWithColdCargo)],
    ...(hasReturns
      ? [
          ['İadeler', 'Açılan iade', fmtInt(returns.opened)],
          ['İadeler', 'Depoya ulaşan iade', fmtInt(returns.received)]
        ]
      : []),
    ...(hasMaintenance
      ? [
          ['Bakım', 'Planlı bakım', fmtInt(maintenance.services)],
          ['Bakım', 'Arıza', fmtInt(maintenance.breakdowns)]
        ]
      : []),
    ...(hasFuel
      ? [
          ['Yakıt', 'Yakıt alma', fmtInt(fuel.refuels)],
          ['Yakıt', 'Yolda yakıt alma', fmtInt(fuel.onRoad)],
          ['Yakıt', 'Depoda yakıt alma', fmtInt(fuel.atDepot)],
          ['Yakıt', 'Alınan yakıt (L)', fmtInt(fuel.liters)],
          ['Yakıt', 'Yakıt alma tutarı (TL)', fmtInt(fuel.cost)]
        ]
      : []),
    ['Tedarik', 'Otomatik açılan PO', fmtInt(procurement.autoPoOpened)],
    ['Tedarik', 'Teslim alınan otomatik PO', fmtInt(procurement.autoPoReceived)],
    ['Tedarik', 'Manuel açılan PO', fmtInt(procurement.manualPoOpened)],
    ['Tedarik', 'Toplam tedarik harcaması (TL)', fmtInt(procurement.spend)],
    ['Stok', 'Kritik stok kalemi', fmtInt(report?.stock?.criticalCount ?? criticalItems.length)],
    [],
    ['Saatlik özet'],
    ['Saat', 'Sipariş', 'Teslimat', 'Ciro (TL)'],
    ...(hourly.length > 0
      ? hourly.map(h => [
          fmtHour(h?.hour),
          fmtInt(h?.orders),
          fmtInt(h?.deliveries),
          fmtInt(h?.revenue)
        ])
      : [['—', '—', '—', '—']]),
    [],
    ['Olaylar'],
    ['Saat', 'Tür', 'Açıklama'],
    ...(incidents.length > 0
      ? incidents.map(inc => [
          fmtTime(inc?.time),
          getIncidentMeta(inc?.type).label,
          stripEmoji(inc?.text) || '—'
        ])
      : [['—', '—', 'Bu gün kayda değer olay yok.']]),
    [],
    ['Kritik stok'],
    ['Depo', 'Ürün', 'SKU', 'Mevcut', 'Kritik sınır'],
    ...(criticalItems.length > 0
      ? criticalItems.map(item => [
          item?.warehouse || '—',
          item?.product || '—',
          item?.sku || '—',
          fmtInt(item?.quantity),
          fmtInt(item?.minQuantity)
        ])
      : [['—', 'Kritik sınırın altında stok kalemi yok.', '—', '—', '—']])
  ];

  const csvContent = '\uFEFF' + rows.map(row => row.map(csvCell).join(';')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `gunluk-rapor-${reportDate}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function exportPdf(report, fallbackDate) {
  const reportDate = report?.date || fallbackDate;
  const sales = report?.sales || {};
  const deliveries = report?.deliveries || {};
  const byMode = deliveries.byMode || {};
  const co2 = deliveries.co2Kg || {};
  const drone = report?.drone || {};
  const procurement = report?.procurement || {};
  const coldChain = report?.coldChain || {};
  const returns = report?.returns;
  const maintenance = report?.maintenance;
  const fuel = report?.fuel;
  const hasReturns = Boolean(
    returns && typeof returns === 'object' && (isFiniteNum(returns.opened) || isFiniteNum(returns.received))
  );
  const hasMaintenance = Boolean(
    maintenance && typeof maintenance === 'object' && (isFiniteNum(maintenance.services) || isFiniteNum(maintenance.breakdowns))
  );
  const hasFuel = Boolean(
    fuel && typeof fuel === 'object' && (isFiniteNum(fuel.refuels) || isFiniteNum(fuel.liters) || isFiniteNum(fuel.cost))
  );
  const incidents = Array.isArray(report?.incidents) ? report.incidents : [];
  const criticalItems = Array.isArray(report?.stock?.criticalItems) ? report.stock.criticalItems : [];

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const marginX = 14;
  let y = 16;

  const ensureSpace = (minHeight = 28) => {
    if (y + minHeight > 280) {
      doc.addPage();
      y = 16;
    }
  };

  const sectionTitle = (title) => {
    ensureSpace(26);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(22, 32, 46);
    doc.text(toPdfAscii(title), marginX, y);
    y += 4;
  };

  const tableBase = {
    margin: { left: marginX, right: marginX },
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 2.4,
      textColor: [24, 34, 48],
      lineColor: [215, 222, 232],
      lineWidth: 0.2
    },
    headStyles: {
      fillColor: [25, 39, 58],
      textColor: [255, 255, 255],
      fontStyle: 'bold'
    },
    alternateRowStyles: {
      fillColor: [246, 248, 251]
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(17, 26, 36);
  doc.text(toPdfAscii('MoonBorn Logistics - Günlük Operasyon Raporu'), marginX, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90, 103, 120);
  doc.text(
    toPdfAscii(`Tarih: ${reportDate}  |  Oluşturulma: ${fmtDateTime(report?.generatedAt)}`),
    marginX,
    y
  );
  y += 8;

  sectionTitle('KPI Özeti');
  autoTable(doc, {
    ...tableBase,
    startY: y,
    head: [[toPdfAscii('Metrik'), toPdfAscii('Değer'), toPdfAscii('Detay')]],
    body: [
      [
        toPdfAscii('Satış'),
        toPdfAscii(isFiniteNum(sales.count) ? `${fmtInt(sales.count)} adet` : '-'),
        toPdfAscii(
          `Ciro: ${fmtMoneyPdf(sales.revenue)} | Ort: ${fmtMoneyPdf(sales.avgOrderValue)} | Oto: ${fmtInt(sales.autoCount)}, Manuel: ${fmtInt(sales.manualCount)}, Drone: ${fmtInt(sales.droneCount)}`
        )
      ],
      [
        toPdfAscii('Tamamlanan teslimat'),
        toPdfAscii(isFiniteNum(deliveries.completedTrips) ? `${fmtInt(deliveries.completedTrips)} sefer` : '-'),
        toPdfAscii(`Toplam mesafe: ${isFiniteNum(deliveries.totalKm) ? `${fmtDec(deliveries.totalKm, 1)} km` : '-'}`)
      ],
      ...(isFiniteNum(deliveries.truckCustomerDrops)
        ? [[
            toPdfAscii('Kamyonla müşteriye'),
            toPdfAscii(fmtInt(deliveries.truckCustomerDrops)),
            toPdfAscii('Çok duraklı kamyon dağıtımı')
          ]]
        : []),
      [
        toPdfAscii('OTIF'),
        toPdfAscii(fmtPct(deliveries.otifPct)),
        toPdfAscii(
          `Zamanında: ${fmtPct(deliveries.onTimePct)} | Tam: ${fmtPct(deliveries.inFullPct)}${
            isFiniteNum(deliveries.windowCompliancePct)
              ? ` | Saat aralığına uyum: ${fmtPct(deliveries.windowCompliancePct)}${isFiniteNum(deliveries.windowStops) ? ` (${fmtInt(deliveries.windowStops)} durak)` : ''}`
              : ''
          }`
        )
      ],
      [
        toPdfAscii('Yakıt maliyeti'),
        toPdfAscii(fmtMoneyPdf(deliveries.fuelCost)),
        toPdfAscii(`Tüketim: ${isFiniteNum(deliveries.fuelLiters) ? `${fmtDec(deliveries.fuelLiters, 1)} L` : '-'}`)
      ],
      [
        toPdfAscii('CO2 salımı'),
        toPdfAscii(isFiniteNum(co2.total) ? `${fmtDec(co2.total, 1)} kg` : '-'),
        toPdfAscii(`Kritik stok: ${fmtInt(report?.stock?.criticalCount ?? criticalItems.length)} kalem`)
      ]
    ]
  });
  y = (doc.lastAutoTable?.finalY || y) + 8;

  sectionTitle('Teslimat ve CO2 Kırılımı');
  autoTable(doc, {
    ...tableBase,
    startY: y,
    head: [[toPdfAscii('Taşıma türü'), toPdfAscii('Tamamlanan sefer'), toPdfAscii('CO2 (kg)')]],
    body: [
      [toPdfAscii('Kamyon'), toPdfAscii(fmtInt(byMode.truck)), toPdfAscii(fmtDec(co2.truck, 1))],
      [toPdfAscii('Uçak'), toPdfAscii(fmtInt(byMode.plane)), toPdfAscii(fmtDec(co2.plane, 1))],
      [toPdfAscii('Drone'), toPdfAscii(fmtInt(byMode.drone)), toPdfAscii(fmtDec(co2.drone, 1))],
      [toPdfAscii('Toplam'), toPdfAscii(fmtInt(deliveries.completedTrips)), toPdfAscii(fmtDec(co2.total, 1))]
    ],
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' }
    }
  });
  y = (doc.lastAutoTable?.finalY || y) + 8;

  sectionTitle('Tedarik');
  autoTable(doc, {
    ...tableBase,
    startY: y,
    head: [[toPdfAscii('Kalem'), toPdfAscii('Değer')]],
    body: [
      [toPdfAscii('Otomatik açılan PO'), toPdfAscii(fmtInt(procurement.autoPoOpened))],
      [toPdfAscii('Teslim alınan otomatik PO'), toPdfAscii(fmtInt(procurement.autoPoReceived))],
      [toPdfAscii('Manuel açılan PO'), toPdfAscii(fmtInt(procurement.manualPoOpened))],
      [toPdfAscii('Toplam tedarik harcaması'), toPdfAscii(fmtMoneyPdf(procurement.spend))]
    ],
    columnStyles: {
      1: { halign: 'right' }
    }
  });
  y = (doc.lastAutoTable?.finalY || y) + 8;

  sectionTitle('Drone ve Soğuk Zincir');
  autoTable(doc, {
    ...tableBase,
    startY: y,
    head: [[toPdfAscii('Alan'), toPdfAscii('Metrik'), toPdfAscii('Değer')]],
    body: [
      [toPdfAscii('Drone'), toPdfAscii('Görev sayısı'), toPdfAscii(fmtInt(drone.missions))],
      [toPdfAscii('Drone'), toPdfAscii('Ortalama batarya kullanımı'), toPdfAscii(fmtPct(drone.avgBatteryUsePct))],
      [toPdfAscii('Drone'), toPdfAscii('Hava nedeniyle bekleme'), toPdfAscii(fmtInt(drone.weatherBlocks))],
      [toPdfAscii('Soğuk zincir'), toPdfAscii('Alarm sayısı'), toPdfAscii(fmtInt(coldChain.alarms))],
      [
        toPdfAscii('Soğuk zincir'),
        toPdfAscii('En yüksek dorse sıcaklığı'),
        toPdfAscii(isFiniteNum(coldChain.maxTempC) ? `${fmtDec(coldChain.maxTempC, 1)} C` : '-')
      ],
      [toPdfAscii('Soğuk zincir'), toPdfAscii('Soğuk yüklü sefer'), toPdfAscii(fmtInt(coldChain.tripsWithColdCargo))]
    ],
    columnStyles: {
      2: { halign: 'right' }
    }
  });
  y = (doc.lastAutoTable?.finalY || y) + 8;

  if (hasReturns || hasMaintenance || hasFuel) {
    sectionTitle(
      hasFuel
        ? (hasReturns || hasMaintenance ? 'İadeler, Bakım ve Yakıt' : 'Yakıt')
        : 'İadeler ve Bakım'
    );
    autoTable(doc, {
      ...tableBase,
      startY: y,
      head: [[toPdfAscii('Alan'), toPdfAscii('Metrik'), toPdfAscii('Değer')]],
      body: [
        ...(hasReturns
          ? [
              [toPdfAscii('İadeler'), toPdfAscii('Açılan iade'), toPdfAscii(fmtInt(returns.opened))],
              [toPdfAscii('İadeler'), toPdfAscii('Depoya ulaşan iade'), toPdfAscii(fmtInt(returns.received))]
            ]
          : []),
        ...(hasMaintenance
          ? [
              [toPdfAscii('Bakım'), toPdfAscii('Planlı bakım'), toPdfAscii(fmtInt(maintenance.services))],
              [toPdfAscii('Bakım'), toPdfAscii('Arıza'), toPdfAscii(fmtInt(maintenance.breakdowns))]
            ]
          : []),
        ...(hasFuel
          ? [
              [
                toPdfAscii('Yakıt'),
                toPdfAscii('Yakıt alma'),
                toPdfAscii(
                  `${fmtInt(fuel.refuels)} (yolda ${fmtInt(fuel.onRoad)}, depoda ${fmtInt(fuel.atDepot)})`
                )
              ],
              [
                toPdfAscii('Yakıt'),
                toPdfAscii('Alınan yakıt'),
                toPdfAscii(isFiniteNum(fuel.liters) ? `${fmtInt(fuel.liters)} L` : '-')
              ],
              [toPdfAscii('Yakıt'), toPdfAscii('Yakıt alma tutarı'), toPdfAscii(fmtMoneyPdf(fuel.cost))]
            ]
          : [])
      ],
      columnStyles: {
        2: { halign: 'right' }
      }
    });
    y = (doc.lastAutoTable?.finalY || y) + 8;
  }

  sectionTitle(`Olaylar (${incidents.length})`);
  autoTable(doc, {
    ...tableBase,
    startY: y,
    head: [[toPdfAscii('Saat'), toPdfAscii('Tür'), toPdfAscii('Açıklama')]],
    body:
      incidents.length > 0
        ? incidents.map(inc => [
            toPdfAscii(fmtTime(inc?.time)),
            toPdfAscii(getIncidentMeta(inc?.type).label),
            toPdfAscii(inc?.text)
          ])
        : [['-', '-', toPdfAscii('Bu gün kayda değer olay yok.')]],
    columnStyles: {
      0: { cellWidth: 18 },
      1: { cellWidth: 34 }
    }
  });
  y = (doc.lastAutoTable?.finalY || y) + 8;

  sectionTitle(`Kritik Stok (${report?.stock?.criticalCount ?? criticalItems.length})`);
  autoTable(doc, {
    ...tableBase,
    startY: y,
    head: [[toPdfAscii('Depo'), toPdfAscii('Ürün'), toPdfAscii('SKU'), toPdfAscii('Mevcut'), toPdfAscii('Kritik sınır')]],
    body:
      criticalItems.length > 0
        ? criticalItems.map(item => [
            toPdfAscii(item?.warehouse),
            toPdfAscii(item?.product),
            toPdfAscii(item?.sku),
            toPdfAscii(fmtInt(item?.quantity)),
            toPdfAscii(fmtInt(item?.minQuantity))
          ])
        : [['-', toPdfAscii('Kritik sınırın altında stok kalemi yok.'), '-', '-', '-']],
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' }
    }
  });

  doc.save(`gunluk-rapor-${reportDate}.pdf`);
}

function HourlyTooltip({ active, payload, label }) {
  if (!active || !Array.isArray(payload) || payload.length === 0) return null;

  return (
    <div
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--line-strong)',
        borderRadius: '6px',
        padding: '10px 12px',
        boxShadow: 'var(--shadow-pop)',
        fontSize: '0.8125rem'
      }}
    >
      <div className="mono" style={{ fontWeight: 600, color: 'var(--text-1)', marginBottom: '6px' }}>
        {label}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        {payload.map(entry => {
          const isRevenue = entry.dataKey === 'revenue';
          const formatted = isRevenue ? fmtMoney(entry.value) : fmtInt(entry.value);
          return (
            <div
              key={entry.dataKey}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--text-2)' }}>
                <span
                  style={{
                    width: '8px',
                    height: '8px',
                    borderRadius: isRevenue ? '50%' : '2px',
                    background: entry.color,
                    flexShrink: 0
                  }}
                />
                {entry.name}
              </span>
              <span className="mono" style={{ fontWeight: 600, color: 'var(--text-1)' }}>
                {formatted}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MetricRow({ label, sub, value, valueColor, isLast = false }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        padding: '9px 0',
        borderBottom: isLast ? 'none' : '1px solid var(--line)',
        fontSize: '0.8125rem'
      }}
    >
      <div>
        <span className="muted">{label}</span>
        {sub && <div style={{ fontSize: '0.75rem', color: 'var(--text-3)', marginTop: '2px' }}>{sub}</div>}
      </div>
      <span style={{ fontWeight: 600, color: valueColor || 'var(--text-1)', textAlign: 'right', flexShrink: 0 }}>{value}</span>
    </div>
  );
}

export default function DailyReportView() {
  // Rapor simülasyon gününe göre: "bugün" simülasyon saatinin Türkiye günüdür
  const [today, setToday] = useState(getLocalToday);
  const [date, setDate] = useState(today);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/api/simulation`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        const simTime = data?.clock?.simTime;
        if (cancelled || !simTime) return;
        const simDay = new Date(new Date(simTime).getTime() + 3 * 3600000).toISOString().slice(0, 10);
        setToday(simDay);
        setDate(simDay);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadSeq, setReloadSeq] = useState(0);
  const [chartTheme, setChartTheme] = useState(readChartTheme);

  useEffect(() => {
    const syncTheme = () => setChartTheme(readChartTheme());
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const loadReport = async () => {
      setLoading(true);
      setError('');
      try {
        const token = localStorage.getItem('token');
        const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
        const res = await fetch(
          `${API_URL}/api/reports/daily?date=${encodeURIComponent(date)}`,
          { headers, signal: controller.signal }
        );
        if (cancelled) return;
        if (!res.ok) {
          const errBody = await res.json().catch(() => null);
          const msg = errBody?.detail || errBody?.error || errBody?.message || 'Günlük rapor verisi alınamadı.';
          setReport(null);
          setError(stripEmoji(msg) || 'Günlük rapor verisi alınamadı.');
          setLoading(false);
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        setReport(data && typeof data === 'object' ? data : null);
        setLoading(false);
      } catch (err) {
        if (cancelled || err?.name === 'AbortError') return;
        setReport(null);
        setError('Sunucuya bağlanılamadı.');
        setLoading(false);
      }
    };

    loadReport();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [date, reloadSeq]);

  const handleDateChange = (e) => {
    const next = e.target.value;
    if (!next) return;
    setDate(next > today ? today : next);
  };

  const handleRetry = useCallback(() => {
    setReloadSeq(s => s + 1);
  }, []);

  const handlePdfDownload = useCallback(() => {
    if (!report) return;
    exportPdf(report, date);
  }, [report, date]);

  const handleCsvDownload = useCallback(() => {
    if (!report) return;
    exportCsv(report, date);
  }, [report, date]);

  const sales = report?.sales || {};
  const deliveries = report?.deliveries || {};
  const byMode = deliveries.byMode || {};
  const co2 = deliveries.co2Kg || {};
  const drone = report?.drone || {};
  const procurement = report?.procurement || {};
  const coldChain = report?.coldChain || {};
  const returns = report?.returns;
  const maintenance = report?.maintenance;
  const fuel = report?.fuel;
  const hasReturns = Boolean(
    returns && typeof returns === 'object' && (isFiniteNum(returns.opened) || isFiniteNum(returns.received))
  );
  const hasMaintenance = Boolean(
    maintenance && typeof maintenance === 'object' && (isFiniteNum(maintenance.services) || isFiniteNum(maintenance.breakdowns))
  );
  const hasFuel = Boolean(
    fuel && typeof fuel === 'object' && (isFiniteNum(fuel.refuels) || isFiniteNum(fuel.liters) || isFiniteNum(fuel.cost))
  );
  const incidents = Array.isArray(report?.incidents) ? report.incidents : [];
  const criticalItems = Array.isArray(report?.stock?.criticalItems) ? report.stock.criticalItems : [];
  const criticalCount = isFiniteNum(report?.stock?.criticalCount)
    ? Number(report.stock.criticalCount)
    : criticalItems.length;

  const hourlyData = useMemo(() => {
    if (!Array.isArray(report?.hourly)) return [];
    return report.hourly.map((item, idx) => ({
      hourLabel: fmtHour(item?.hour ?? idx),
      orders: isFiniteNum(item?.orders) ? Number(item.orders) : 0,
      deliveries: isFiniteNum(item?.deliveries) ? Number(item.deliveries) : 0,
      revenue: isFiniteNum(item?.revenue) ? Number(item.revenue) : 0
    }));
  }, [report?.hourly]);

  const otifWarn = isFiniteNum(deliveries.otifPct) && Number(deliveries.otifPct) < 90;
  const coldAlarmActive = isFiniteNum(coldChain.alarms) && Number(coldChain.alarms) > 0;

  return (
    <div>
      <PageHeader
        title="Günlük operasyon raporu"
        description="Seçilen günün satış, teslimat, maliyet ve olay özeti."
        actions={
          <>
            <input
              type="date"
              value={date}
              max={today}
              onChange={handleDateChange}
              aria-label="Rapor tarihi"
              style={{
                minHeight: '28px',
                height: '28px',
                padding: '0 8px',
                fontSize: '0.75rem'
              }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={loading || !report}
              onClick={handlePdfDownload}
            >
              <FileText size={14} /> PDF indir
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={loading || !report}
              onClick={handleCsvDownload}
            >
              <Download size={14} /> CSV indir
            </button>
          </>
        }
      />

      {loading && (
        <div className="panel empty-state">Günlük rapor yükleniyor…</div>
      )}

      {!loading && error && (
        <div
          className="panel"
          style={{
            borderLeft: '3px solid var(--crit)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
            flexWrap: 'wrap'
          }}
        >
          <div>
            <div style={{ fontWeight: 600, color: 'var(--text-1)' }}>Rapor yüklenemedi</div>
            <div className="muted" style={{ fontSize: '0.8125rem', marginTop: '4px' }}>{error}</div>
          </div>
          <button type="button" className="btn btn-sm" onClick={handleRetry}>
            <RefreshCw size={14} /> Tekrar dene
          </button>
        </div>
      )}

      {!loading && !error && report && (
        <>
          <div
            className="kpi-strip"
            style={{ marginBottom: '16px', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}
          >
            <div className="kpi">
              <div className="kpi-label">Satış</div>
              <div className="kpi-value">{fmtInt(sales.count)}</div>
              <div className="kpi-note">
                {fmtMoney(sales.revenue)} · ort. {fmtMoney(sales.avgOrderValue)}
              </div>
            </div>

            <div className="kpi">
              <div className="kpi-label">Tamamlanan teslimat</div>
              <div className="kpi-value">{fmtInt(deliveries.completedTrips)}</div>
              <div className="kpi-note">
                {fmtInt(byMode.truck)} kamyon · {fmtInt(byMode.plane)} uçak · {fmtInt(byMode.drone)} drone
              </div>
              {isFiniteNum(deliveries.truckCustomerDrops) && Number(deliveries.truckCustomerDrops) > 0 && (
                <div className="kpi-note">
                  kamyonla müşteriye: {fmtInt(deliveries.truckCustomerDrops)}
                </div>
              )}
            </div>

            <div className="kpi">
              <div className="kpi-label">OTIF</div>
              <div className="kpi-value" style={{ color: otifWarn ? 'var(--warn)' : undefined }}>
                {fmtPct(deliveries.otifPct)}
              </div>
              <div className="kpi-note">
                Zamanında {fmtPct(deliveries.onTimePct)} · Tam {fmtPct(deliveries.inFullPct)}
              </div>
              {isFiniteNum(deliveries.windowCompliancePct) && (
                <div className="kpi-note">
                  saat aralığına uyum {fmtPct(deliveries.windowCompliancePct)}
                  {isFiniteNum(deliveries.windowStops) ? ` (${fmtInt(deliveries.windowStops)} durak)` : ''}
                </div>
              )}
            </div>

            <div className="kpi">
              <div className="kpi-label">Yakıt maliyeti</div>
              <div className="kpi-value">{fmtMoney(deliveries.fuelCost)}</div>
              <div className="kpi-note">
                {isFiniteNum(deliveries.fuelLiters) ? `${fmtDec(deliveries.fuelLiters, 1)} L` : '—'}
                {isFiniteNum(deliveries.totalKm) ? ` · ${fmtDec(deliveries.totalKm, 1)} km` : ''}
              </div>
              {Number(deliveries.returnKm) > 0 && (
                <div className="kpi-note">boş dönüş: {fmtDec(deliveries.returnKm, 1)} km</div>
              )}
            </div>

            <div className="kpi">
              <div className="kpi-label">CO₂</div>
              <div className="kpi-value">
                {isFiniteNum(co2.total) ? `${fmtDec(co2.total, 1)} kg` : '—'}
              </div>
              <div className="kpi-note">
                {fmtDec(co2.truck, 1)} kamyon · {fmtDec(co2.plane, 1)} uçak · {fmtDec(co2.drone, 1)} drone
              </div>
            </div>
          </div>

          <div className="panel" style={{ marginBottom: '16px' }}>
            <div className="panel-header" style={{ flexWrap: 'wrap' }}>
              <h2>Saatlik sipariş, teslimat ve ciro</h2>
              <span className="panel-sub">
                {fmtInt(sales.autoCount)} otomatik · {fmtInt(sales.manualCount)} manuel · {fmtInt(sales.droneCount)} drone
              </span>
            </div>
            {hourlyData.length === 0 ? (
              <div className="empty-state">Bu gün için saatlik veri yok.</div>
            ) : (
              <div style={{ width: '100%', height: 280, minWidth: 0 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={hourlyData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="hourLabel"
                      stroke={chartTheme.text}
                      tick={{ fill: chartTheme.text, fontSize: 12 }}
                      tickLine={false}
                      axisLine={{ stroke: chartTheme.grid }}
                      minTickGap={18}
                    />
                    <YAxis
                      yAxisId="left"
                      allowDecimals={false}
                      stroke={chartTheme.text}
                      tick={{ fill: chartTheme.text, fontSize: 12 }}
                      tickLine={false}
                      axisLine={false}
                      width={36}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      stroke={chartTheme.text}
                      tick={{ fill: chartTheme.text, fontSize: 12 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={fmtCompactMoney}
                      width={64}
                    />
                    <Tooltip
                      content={<HourlyTooltip />}
                      cursor={{ fill: 'var(--surface-2)', opacity: 0.6 }}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '0.75rem', paddingTop: '8px', color: chartTheme.text }}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="orders"
                      name="Sipariş"
                      fill={chartTheme.orders}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={22}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="deliveries"
                      name="Teslimat"
                      fill={chartTheme.deliveries}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={22}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="revenue"
                      name="Ciro (₺)"
                      stroke={chartTheme.revenue}
                      strokeWidth={2}
                      dot={{ r: 2.5, fill: chartTheme.revenue }}
                      activeDot={{ r: 4 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="grid-2" style={{ marginBottom: '16px', alignItems: 'start' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="panel">
                <div className="panel-header">
                  <h2>Drone ve soğuk zincir</h2>
                  {coldAlarmActive && <span className="badge badge-crit">{fmtInt(coldChain.alarms)} alarm</span>}
                </div>

                <div style={{ marginBottom: '14px' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--mode-drone)', marginBottom: '4px' }}>
                    Drone operasyonu
                  </div>
                  <MetricRow label="Görev sayısı" value={fmtInt(drone.missions)} />
                  <MetricRow label="Ortalama batarya kullanımı" value={fmtPct(drone.avgBatteryUsePct)} />
                  <MetricRow label="Hava nedeniyle bekleme" value={fmtInt(drone.weatherBlocks)} isLast />
                </div>

                <div style={{ paddingTop: '14px', borderTop: '1px solid var(--line)' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--accent)', marginBottom: '4px' }}>
                    Soğuk zincir
                  </div>
                  <MetricRow
                    label="Alarm sayısı"
                    value={fmtInt(coldChain.alarms)}
                    valueColor={coldAlarmActive ? 'var(--crit)' : undefined}
                  />
                  <MetricRow label="En yüksek dorse sıcaklığı" value={fmtTemp(coldChain.maxTempC)} />
                  <MetricRow label="Soğuk yüklü sefer" value={fmtInt(coldChain.tripsWithColdCargo)} isLast />
                </div>
              </div>

              {(hasReturns || hasMaintenance || hasFuel) && (
                <div className="panel">
                  <div className="panel-header">
                    <h2>
                      {hasFuel
                        ? (hasReturns || hasMaintenance ? 'İadeler, bakım ve yakıt' : 'Yakıt')
                        : 'İadeler ve bakım'}
                    </h2>
                    {isFiniteNum(maintenance?.breakdowns) && Number(maintenance.breakdowns) > 0 && (
                      <span className="badge badge-warn">{fmtInt(maintenance.breakdowns)} arıza</span>
                    )}
                  </div>

                  {hasReturns && (
                    <div style={{ marginBottom: (hasMaintenance || hasFuel) ? '14px' : 0 }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--accent)', marginBottom: '4px' }}>
                        İadeler
                      </div>
                      <MetricRow label="Açılan iade" value={fmtInt(returns.opened)} />
                      <MetricRow label="Depoya ulaşan iade" value={fmtInt(returns.received)} isLast />
                    </div>
                  )}

                  {hasMaintenance && (
                    <div
                      style={{
                        ...(hasReturns ? { paddingTop: '14px', borderTop: '1px solid var(--line)' } : undefined),
                        ...(hasFuel ? { marginBottom: '14px' } : undefined)
                      }}
                    >
                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--warn)', marginBottom: '4px' }}>
                        Araç bakımı
                      </div>
                      <MetricRow label="Planlı bakım" value={fmtInt(maintenance.services)} />
                      <MetricRow
                        label="Arıza"
                        value={fmtInt(maintenance.breakdowns)}
                        valueColor={isFiniteNum(maintenance.breakdowns) && Number(maintenance.breakdowns) > 0 ? 'var(--crit)' : undefined}
                        isLast
                      />
                    </div>
                  )}

                  {hasFuel && (
                    <div style={(hasReturns || hasMaintenance) ? { paddingTop: '14px', borderTop: '1px solid var(--line)' } : undefined}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--ok)', marginBottom: '4px' }}>
                        Yakıt
                      </div>
                      <MetricRow
                        label="Yakıt alma"
                        sub={`yolda ${fmtInt(fuel.onRoad)} · depoda ${fmtInt(fuel.atDepot)}`}
                        value={fmtInt(fuel.refuels)}
                      />
                      <MetricRow
                        label="Alınan yakıt"
                        value={isFiniteNum(fuel.liters) ? `${fmtInt(fuel.liters)} L` : '—'}
                      />
                      <MetricRow label="Yakıt alma tutarı" value={fmtMoney(fuel.cost)} isLast />
                    </div>
                  )}
                </div>
              )}

              <div className="panel">
                <div className="panel-header">
                  <h2>Tedarik</h2>
                  <span className="panel-sub">{fmtMoney(procurement.spend)}</span>
                </div>
                <MetricRow label="Otomatik açılan PO" value={fmtInt(procurement.autoPoOpened)} />
                <MetricRow label="Teslim alınan otomatik PO" value={fmtInt(procurement.autoPoReceived)} />
                <MetricRow label="Manuel açılan PO" value={fmtInt(procurement.manualPoOpened)} />
                <MetricRow label="Toplam harcama" value={fmtMoney(procurement.spend)} isLast />
              </div>
            </div>

            <div className="panel" style={{ padding: 0 }}>
              <div
                className="panel-header"
                style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}
              >
                <h2>Olaylar</h2>
                <span className="panel-sub">{fmtInt(incidents.length)} kayıt</span>
              </div>
              {incidents.length === 0 ? (
                <div className="empty-state">Bu gün kayda değer olay yok.</div>
              ) : (
                <div style={{ maxHeight: '460px', overflowY: 'auto' }}>
                  {incidents.map((inc, idx) => {
                    const meta = getIncidentMeta(inc?.type);
                    return (
                      <div
                        key={`${inc?.time || 't'}-${inc?.type || 'x'}-${idx}`}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: '10px',
                          padding: '12px 16px',
                          borderBottom: idx === incidents.length - 1 ? 'none' : '1px solid var(--line)',
                          fontSize: '0.8125rem'
                        }}
                      >
                        <span
                          className="mono muted"
                          style={{ fontSize: '0.75rem', paddingTop: '2px', flexShrink: 0, minWidth: '42px' }}
                        >
                          {fmtTime(inc?.time)}
                        </span>
                        <span className={meta.badgeClass} style={{ flexShrink: 0 }}>
                          {meta.label}
                        </span>
                        <span style={{ color: 'var(--text-1)', lineHeight: 1.45, minWidth: 0 }}>
                          {stripEmoji(inc?.text) || '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="panel" style={{ padding: 0 }}>
            <div
              className="panel-header"
              style={{ padding: '16px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}
            >
              <h2>Kritik stok</h2>
              <span className="panel-sub">{fmtInt(criticalCount)} kalem</span>
            </div>
            {criticalItems.length === 0 ? (
              <div className="empty-state">Kritik sınırın altında stok kalemi yok.</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Depo</th>
                      <th>Ürün</th>
                      <th>SKU</th>
                      <th className="num">Mevcut</th>
                      <th className="num">Kritik sınır</th>
                    </tr>
                  </thead>
                  <tbody>
                    {criticalItems.map((item, idx) => {
                      const isCritical =
                        isFiniteNum(item?.quantity) &&
                        isFiniteNum(item?.minQuantity) &&
                        Number(item.quantity) <= Number(item.minQuantity);
                      return (
                        <tr key={`${item?.sku || 'sku'}-${item?.warehouse || 'wh'}-${idx}`}>
                          <td>{item?.warehouse || '—'}</td>
                          <td>{item?.product || '—'}</td>
                          <td className="mono">{item?.sku || '—'}</td>
                          <td
                            className="num"
                            style={{
                              fontWeight: 600,
                              color: isCritical ? 'var(--crit)' : undefined
                            }}
                          >
                            {fmtInt(item?.quantity)}
                          </td>
                          <td className="num muted">{fmtInt(item?.minQuantity)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
