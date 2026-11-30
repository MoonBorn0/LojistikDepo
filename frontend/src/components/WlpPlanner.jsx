import React, { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import toast from 'react-hot-toast';
import { Building2, ShieldCheck, Layers, Info, CheckCircle2 } from 'lucide-react';
import { API_URL } from '../config';

const createWlpWarehouseIcon = (isOpen, name) => new L.divIcon({
  html: `
    <div style="display: flex; flex-direction: column; align-items: center; cursor: pointer; user-select: none;">
      <div style="
        width: 38px;
        height: 38px;
        background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
        border: 2px solid ${isOpen ? '#10b981' : '#64748b'};
        border-radius: 9px;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 4px 12px ${isOpen ? 'rgba(16, 185, 129, 0.45)' : 'rgba(0, 0, 0, 0.4)'};
        opacity: ${isOpen ? 1 : 0.75};
      ">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${isOpen ? '#10b981' : '#94a3b8'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35Z" fill="${isOpen ? '#10b981' : '#64748b'}" fill-opacity="0.2"/>
          <path d="M7 13.5h10v8.5H7z" fill="${isOpen ? '#10b981' : '#64748b'}" fill-opacity="0.85"/>
          <line x1="7" y1="16" x2="17" y2="16" stroke="#ffffff" stroke-width="1"/>
          <line x1="7" y1="18.5" x2="17" y2="18.5" stroke="#ffffff" stroke-width="1"/>
          <path d="M2 8.5L12 4.5l10 4"/>
        </svg>
      </div>
      <div style="width: 0; height: 0; border-left: 5px solid transparent; border-right: 5px solid transparent; border-top: 6px solid ${isOpen ? '#10b981' : '#64748b'}; margin-top: -1px;"></div>
      <div style="background: rgba(15, 23, 42, 0.95); color: ${isOpen ? '#a7f3d0' : '#cbd5e1'}; border: 1px solid ${isOpen ? 'rgba(16, 185, 129, 0.7)' : 'rgba(100, 116, 139, 0.7)'}; border-radius: 4px; padding: 1px 6px; font-size: 10px; font-weight: 700; white-space: nowrap; margin-top: 2px;">
        ${name || (isOpen ? 'Açık' : 'Aday')}
      </div>
    </div>
  `,
  className: 'custom-warehouse-marker',
  iconSize: [38, 58],
  iconAnchor: [19, 44],
  popupAnchor: [0, -44]
});

const customerIcon = new L.Icon({
  iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-blue.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/0.7.7/images/marker-shadow.png',
  iconSize: [20, 32],
  iconAnchor: [10, 32],
  popupAnchor: [1, -30],
  shadowSize: [32, 32]
});

export default function WlpPlanner() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [rawWarehouses, setRawWarehouses] = useState([]);
  const [onlyActive, setOnlyActive] = useState(true);

  useEffect(() => {
    fetch(`${API_URL}/api/warehouses`)
      .then(res => res.json())
      .then(data => setRawWarehouses(data))
      .catch(err => console.error(err));
  }, []);

  const runWlp = async (activeMode = onlyActive) => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/optimization/wlp?onlyActive=${activeMode}`);
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'WLP hesaplanamadı');
        return;
      }
      setResult(data);
      toast.success(
        activeMode 
          ? 'WLP Optimizasyonu: Sadece faal/fiziki depolar arasında başarıyla çözüldü!' 
          : 'WLP Optimizasyonu: Tüm aday lokasyonlar dahil çözüldü!'
      );
    } catch {
      toast.error('Sunucu bağlantı hatası!');
    } finally {
      setLoading(false);
    }
  };

  const handleModeChange = (mode) => {
    setOnlyActive(mode);
    setResult(null);
  };

  const displayedWarehouses = onlyActive 
    ? rawWarehouses.filter(w => w.isOpen) 
    : rawWarehouses;

  const openedIds = new Set(result?.openedWarehouses?.map(w => w.id) || []);

  return (
    <div style={{ padding: '24px', maxWidth: '1400px', margin: '0 auto' }}>
      {/* Başlık ve Kontroller */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ color: 'var(--primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Building2 size={32} /> Stratejik Depo Yeri Seçimi (WLP - PuLP MILP)
          </h1>
          <p style={{ color: 'var(--text-muted)', margin: '6px 0 0 0' }}>
            Depo açılış/işletme maliyetleri ve müşteri taşıma mesafeleri dengelenerek toplam lojistik maliyeti minimize edilir.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          {/* Mod Seçici Toggle */}
          <div style={{ 
            display: 'inline-flex', 
            background: 'var(--surface-light, rgba(255,255,255,0.06))', 
            padding: '4px', 
            borderRadius: '10px', 
            border: '1px solid var(--border)' 
          }}>
            <button
              type="button"
              onClick={() => handleModeChange(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                fontSize: '0.85rem',
                fontWeight: 600,
                borderRadius: '7px',
                border: 'none',
                cursor: 'pointer',
                transition: 'all 0.2s',
                background: onlyActive ? '#10b981' : 'transparent',
                color: onlyActive ? '#ffffff' : 'var(--text-muted)',
                boxShadow: onlyActive ? '0 2px 8px rgba(16, 185, 129, 0.35)' : 'none'
              }}
            >
              <ShieldCheck size={16} /> Sadece Faal Depolar (Önerilen)
            </button>
            <button
              type="button"
              onClick={() => handleModeChange(false)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                fontSize: '0.85rem',
                fontWeight: 600,
                borderRadius: '7px',
                border: 'none',
                cursor: 'pointer',
                transition: 'all 0.2s',
                background: !onlyActive ? '#6366f1' : 'transparent',
                color: !onlyActive ? '#ffffff' : 'var(--text-muted)',
                boxShadow: !onlyActive ? '0 2px 8px rgba(99, 102, 241, 0.35)' : 'none'
              }}
            >
              <Layers size={16} /> Tüm Depolar & Adaylar
            </button>
          </div>

          <button
            onClick={() => runWlp(onlyActive)}
            disabled={loading}
            style={{
              padding: '11px 22px',
              background: loading ? 'var(--text-muted)' : 'var(--primary)',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: 'bold',
              cursor: loading ? 'not-allowed' : 'pointer',
              fontSize: '0.95rem',
              boxShadow: '0 4px 12px rgba(99, 102, 241, 0.3)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            {loading ? 'Matematiksel Model Çözülüyor...' : '⚡ WLP Optimizasyonunu Çalıştır'}
          </button>
        </div>
      </div>

      {/* Bilgilendirme Bannerı */}
      <div style={{
        marginBottom: '20px',
        padding: '10px 16px',
        borderRadius: '8px',
        background: onlyActive ? 'rgba(16, 185, 129, 0.08)' : 'rgba(99, 102, 241, 0.08)',
        border: `1px solid ${onlyActive ? 'rgba(16, 185, 129, 0.25)' : 'rgba(99, 102, 241, 0.25)'}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontSize: '0.88rem'
      }}>
        <span style={{ color: onlyActive ? '#10b981' : '#818cf8', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 500 }}>
          {onlyActive ? (
            <>
              <CheckCircle2 size={18} />
              <b>Güvenli Mod Devrede:</b> Optimizasyon yalnızca envanter ve fiziki altyapısı bulunan gerçek faal depoları ({displayedWarehouses.length} Depo) kullanır. Olmayan/aday depolardan aktarma yapılması kesinlikle engellenmiştir.
            </>
          ) : (
            <>
              <Info size={18} />
              <b>Aday Simülasyon Modu:</b> Henüz kurulmamış potansiyel aday lokasyonlar da maliyet fizibilitesine dahil edilir.
            </>
          )}
        </span>
        <span style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>
          Kullanılabilir Depo Havuzu: <b style={{ color: 'var(--text)' }}>{displayedWarehouses.length} Depo</b>
        </span>
      </div>

      {result && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px', marginBottom: '24px' }}>
          <div className="card" style={{ borderLeft: '4px solid #10b981' }}>
            <span style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>Açılması Önerilen Depolar</span>
            <h2 style={{ margin: '8px 0 0 0', color: '#10b981' }}>{result.openedWarehouseCount} / {displayedWarehouses.length} Depo</h2>
          </div>
          <div className="card" style={{ borderLeft: '4px solid #6366f1' }}>
            <span style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>Toplam Minimum Maliyet</span>
            <h2 style={{ margin: '8px 0 0 0', color: 'var(--primary)' }}>₺{result.totalCost.toLocaleString('tr-TR')}</h2>
          </div>
          <div className="card" style={{ borderLeft: '4px solid #f59e0b' }}>
            <span style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>Sabit Depo Açma Maliyeti</span>
            <h2 style={{ margin: '8px 0 0 0', color: '#f59e0b' }}>₺{result.totalFixedCost.toLocaleString('tr-TR')}</h2>
          </div>
          <div className="card" style={{ borderLeft: '4px solid #3b82f6' }}>
            <span style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>Toplam Taşıma Maliyeti</span>
            <h2 style={{ margin: '8px 0 0 0', color: '#3b82f6' }}>₺{result.totalTransportCost.toLocaleString('tr-TR')}</h2>
          </div>
        </div>
      )}

      {/* Harita ve Dağıtım Görünümü */}
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '24px' }}>
        <div className="card card-map" style={{ padding: 0, overflow: 'hidden', height: '580px' }}>
          <MapContainer center={[39.3, 33.0]} zoom={6} style={{ height: '100%', width: '100%' }}>
            <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
            
            {/* Depolar */}
            {displayedWarehouses.map(w => {
              const isSelected = result ? openedIds.has(w.id) : w.isOpen;
              const totalStock = w.products?.reduce((s, p) => s + (p.quantity || 0), 0) || 0;
              const productTypes = w.products?.length || 0;

              return (
                <Marker key={`wh-${w.id}`} position={[w.latitude, w.longitude]} icon={createWlpWarehouseIcon(isSelected, w.name)}>
                  <Popup>
                    <div style={{ minWidth: '220px', lineHeight: 1.5 }}>
                      <div style={{ fontWeight: 'bold', fontSize: '1rem', color: '#0f172a', marginBottom: '4px' }}>
                        {w.name}
                      </div>
                      <div style={{ 
                        display: 'inline-block',
                        padding: '2px 8px',
                        borderRadius: '4px',
                        fontSize: '0.75rem',
                        fontWeight: 'bold',
                        marginBottom: '8px',
                        background: w.isOpen ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                        color: w.isOpen ? '#059669' : '#dc2626'
                      }}>
                        {w.isOpen ? '✅ FAAL / FİZİKİ DEPO' : '⚠️ ADAY LOKASYON (Fiziki Depo Yok)'}
                      </div>
                      
                      <div style={{ fontSize: '0.85rem', color: '#475569', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <div><b>WLP Önerisi:</b> {isSelected ? '🟢 AÇILMALI / AKTİF' : '⚪ PASİF / KAPALI'}</div>
                        <div><b>Sabit İşletme:</b> ₺{Math.round((w.fixedCost || 24000) / 30).toLocaleString('tr-TR')} / gün</div>
                        <div><b>Kapasite:</b> {(w.capacity || 15000).toLocaleString('tr-TR')} kg</div>
                        <div><b>Ürün Çeşidi:</b> {productTypes} Çeşit Ürün</div>
                        <div><b>Toplam Stok:</b> {totalStock.toLocaleString('tr-TR')} Adet</div>
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            })}

            {/* Müşteri Atama Çizgileri */}
            {result?.assignments?.map((a, idx) => (
              <React.Fragment key={`line-${idx}`}>
                <Marker position={[a.customerLat, a.customerLon]} icon={customerIcon}>
                  <Popup>
                    <div style={{ minWidth: '180px' }}>
                      <b style={{ color: '#0f172a' }}>{a.customerName}</b><br />
                      <span style={{ fontSize: '0.85rem', color: '#475569' }}>
                        <b>Atanan Depo:</b> {a.warehouseName}<br />
                        <b>Talep / Teslimat:</b> {a.deliveredAmount} kg<br />
                        <b>Mesafe:</b> {a.distanceKm} km
                      </span>
                    </div>
                  </Popup>
                </Marker>
                <Polyline
                  positions={[[a.customerLat, a.customerLon], [a.warehouseLat, a.warehouseLon]]}
                  color="#10b981"
                  dashArray="6, 8"
                  weight={3}
                />
              </React.Fragment>
            ))}
          </MapContainer>
        </div>

        {/* Sonuç ve Tavsiye Paneli */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className="card">
            <h3 style={{ margin: '0 0 12px 0' }}>🤖 Yapay Zeka Karar Raporu</h3>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', lineHeight: '1.5' }}>
              {result ? result.aiRecommendation : 'Henüz optimizasyon çalıştırılmadı. Sağ üstteki butona basarak MILP çözücüsünü devreye alabilirsiniz.'}
            </p>
          </div>

          <div className="card" style={{ flex: 1, overflowY: 'auto', maxHeight: '380px' }}>
            <h3 style={{ margin: '0 0 12px 0' }}>Müşteri ➔ Depo Eşleşmeleri</h3>
            {!result ? (
              <p style={{ color: 'var(--text-muted)' }}>Optimizasyon sonucunda her müşterinin hangi depodan besleneceği burada listelenecektir.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {result.assignments.map((a, i) => (
                  <div key={i} style={{ padding: '10px', background: 'var(--surface-light)', borderRadius: '8px', border: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
                      <span>{a.customerName}</span>
                      <span style={{ color: '#10b981' }}>{a.deliveredAmount} kg</span>
                    </div>
                    <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                      Beslenen Depo: <b>{a.warehouseName}</b> ({a.distanceKm} km)
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}