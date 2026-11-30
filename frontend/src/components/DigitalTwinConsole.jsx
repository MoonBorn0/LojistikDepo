import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Cpu, AlertTriangle, Activity, Sliders } from 'lucide-react';
import { API_URL } from '../config';

export default function DigitalTwinConsole() {
  const [demandMultiplier, setDemandMultiplier] = useState(1.2);
  const [fuelCostMultiplier, setFuelCostMultiplier] = useState(1.15);
  const [brokenVehicle, setBrokenVehicle] = useState('YOK');
  const [closedWarehouse, setClosedWarehouse] = useState('YOK');
  const [loading, setLoading] = useState(false);
  const [simResult, setSimResult] = useState(null);

  const runSimulation = async () => {
    setLoading(true);
    try {
      const payload = {
        demandMultiplier: parseFloat(demandMultiplier),
        fuelCostMultiplier: parseFloat(fuelCostMultiplier),
        brokenVehiclePlate: brokenVehicle === 'YOK' ? null : brokenVehicle,
        closedWarehouseId: closedWarehouse === 'YOK' ? null : 1
      };

      const res = await fetch(`${API_URL}/api/digital-twin/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error('Simülasyon koşturulamadı');
        return;
      }
      setSimResult(data);
      toast.success('Dijital İkiz What-If Simülasyonu tamamlandı!');
    } catch {
      toast.error('Bağlantı hatası!');
    } finally {
      setLoading(false);
    }
  };

  const getRiskColor = (level) => {
    switch (level) {
      case 'DÜŞÜK': return '#10b981';
      case 'ORTA': return '#f59e0b';
      case 'KRİTİK': return '#ef4444';
      default: return '#6366f1';
    }
  };

  return (
    <div style={{ padding: '24px', maxWidth: '1400px', margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
        <div>
          <h1 style={{ color: 'var(--primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Cpu size={32} /> Dijital İkiz (Digital Twin) & What-If Simülasyonu
          </h1>
          <p style={{ color: 'var(--text-muted)', margin: '6px 0 0 0' }}>
            Gerçek operasyonu durdurmadan, sanal ikiz üzerinde kriz senaryolarını test edin ve darboğazları önceden görün.
          </p>
        </div>

        <button
          onClick={runSimulation}
          disabled={loading}
          style={{
            padding: '12px 24px',
            background: loading ? 'var(--text-muted)' : 'var(--primary)',
            color: '#fff',
            border: 'none',
            borderRadius: '8px',
            fontWeight: 'bold',
            cursor: loading ? 'not-allowed' : 'pointer',
            fontSize: '1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <Activity size={18} /> {loading ? 'Sanal Model Simüle Ediliyor...' : '🔮 What-If Simülasyonunu Koştur'}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 2fr', gap: '24px' }}>
        {/* Simülasyon Kontrol Paneli (Girdiler) */}
        <div className="card">
          <h3 style={{ margin: '0 0 20px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sliders size={20} color="var(--primary)" /> Senaryo Parametreleri (Girdiler)
          </h3>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                <label style={{ fontSize: '0.9rem', fontWeight: 'bold' }}>📈 Beklenen Talep / Sipariş Artışı:</label>
                <span style={{ color: 'var(--primary)', fontWeight: 'bold' }}>%{Math.round((demandMultiplier - 1) * 100)}</span>
              </div>
              <input
                type="range"
                min="0.8"
                max="2.0"
                step="0.1"
                value={demandMultiplier}
                onChange={(e) => setDemandMultiplier(e.target.value)}
                style={{ width: '100%' }}
              />
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                <label style={{ fontSize: '0.9rem', fontWeight: 'bold' }}>⛽ Akaryakıt / Lojistik Maliyet Artışı:</label>
                <span style={{ color: '#f59e0b', fontWeight: 'bold' }}>%{Math.round((fuelCostMultiplier - 1) * 100)}</span>
              </div>
              <input
                type="range"
                min="1.0"
                max="1.8"
                step="0.05"
                value={fuelCostMultiplier}
                onChange={(e) => setFuelCostMultiplier(e.target.value)}
                style={{ width: '100%' }}
              />
            </div>

            <div>
              <label style={{ fontSize: '0.9rem', fontWeight: 'bold', display: 'block', marginBottom: '6px' }}>
                🚨 Kaza / Arıza Senaryosu (Devre Dışı Araç):
              </label>
              <select
                value={brokenVehicle}
                onChange={(e) => setBrokenVehicle(e.target.value)}
                style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--surface-light)', color: 'var(--text)' }}
              >
                <option value="YOK">Tüm Araçlar Aktif (Arıza Yok)</option>
                <option value="34 ABC 123">34 ABC 123 (Ana Tır Bozuldu)</option>
                <option value="06 LOJ 456">06 LOJ 456 (Ankara Kamyonu Arızalı)</option>
              </select>
            </div>

            <div>
              <label style={{ fontSize: '0.9rem', fontWeight: 'bold', display: 'block', marginBottom: '6px' }}>
                🏢 Depo Kapanma Senaryosu:
              </label>
              <select
                value={closedWarehouse}
                onChange={(e) => setClosedWarehouse(e.target.value)}
                style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--surface-light)', color: 'var(--text)' }}
              >
                <option value="YOK">Tüm Depolar Açık</option>
                <option value="1">İstanbul Deposu Bakımda / Kapalı</option>
              </select>
            </div>
          </div>
        </div>

        {/* Simülasyon Çıktıları ve Canlı Sağlık Skoru */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {simResult ? (
            <>
              {/* Skor Kartları */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px' }}>
                <div className="card" style={{ textAlign: 'center', borderTop: `4px solid ${getRiskColor(simResult.riskLevel)}` }}>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Sistem Dayanıklılık Skoru</span>
                  <h1 style={{ margin: '8px 0 0 0', color: getRiskColor(simResult.riskLevel), fontSize: '2.5rem' }}>
                    {simResult.systemHealthScore} / 100
                  </h1>
                </div>

                <div className="card" style={{ textAlign: 'center', borderTop: '4px solid #6366f1' }}>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Tahmini Toplam Maliyet</span>
                  <h2 style={{ margin: '12px 0 0 0', color: 'var(--primary)' }}>
                    ₺{simResult.estimatedCostTL.toLocaleString('tr-TR')}
                  </h2>
                </div>

                <div className="card" style={{ textAlign: 'center', borderTop: '4px solid #f59e0b' }}>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Ortalama Teslimat Gecikmesi</span>
                  <h2 style={{ margin: '12px 0 0 0', color: '#f59e0b' }}>
                    +{simResult.estimatedAvgDelayHours} Saat
                  </h2>
                </div>
              </div>

              {/* Erken Uyarılar ve Yapay Zeka Tavsiyesi */}
              <div className="card">
                <h3 style={{ margin: '0 0 12px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <AlertTriangle size={20} color={getRiskColor(simResult.riskLevel)} /> 
                  Sanal İkiz Tarafından Tespit Edilen Darboğazlar
                </h3>

                {simResult.warnings.length === 0 ? (
                  <p style={{ color: '#10b981' }}>Mükemmel! Bu senaryoda sistem hiçbir darboğaza girmeden çalışabilir.</p>
                ) : (
                  <ul style={{ margin: 0, paddingLeft: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {simResult.warnings.map((w, idx) => (
                      <li key={idx} style={{ color: 'var(--text)', fontSize: '0.95rem' }}>{w}</li>
                    ))}
                  </ul>
                )}

                <div style={{ marginTop: '16px', padding: '12px', background: 'var(--surface-light)', borderRadius: '8px', borderLeft: '4px solid var(--primary)' }}>
                  <b>💡 Dijital İkiz Stratejik Tavsiyesi:</b>
                  <p style={{ margin: '4px 0 0 0', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                    {simResult.recommendation}
                  </p>
                </div>
              </div>
            </>
          ) : (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center', padding: '40px' }}>
              <Cpu size={48} color="var(--primary)" style={{ marginBottom: '16px', opacity: 0.7 }} />
              <h3>Dijital İkiz Simülasyonu Hazır</h3>
              <p style={{ color: 'var(--text-muted)', maxWidth: '400px' }}>
                Sol taraftaki What-If parametrelerini ayarlayıp butona basarak sanal model üzerinde sistemin tepkisini ölçebilirsiniz.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}