import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Download, RefreshCcw, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_URL } from '../config';
import { socket } from '../socket';
import { PageHeader, stripEmoji } from './ui';

const TABLE_LABELS = {
  delivery: 'Teslimatlar',
  customerOrder: 'Siparişler',
  auditLog: 'Olaylar',
  notificationLog: 'Bildirimler',
  refuelLog: 'Yakıt alma',
  returnRequest: 'İadeler',
  purchaseOrder: 'Tedarik siparişleri',
  stockMovement: 'Stok hareketleri'
};

const PAGE_SIZE = 50;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

function tableLabel(key) {
  return TABLE_LABELS[key] || key;
}

function authHeaders() {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function isFiniteNum(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function fmtInt(value) {
  if (!isFiniteNum(value)) return '—';
  return Math.round(Number(value)).toLocaleString('tr-TR');
}

function fmtMoney(value) {
  if (!isFiniteNum(value)) return '—';
  return `₺${Math.round(Number(value)).toLocaleString('tr-TR')}`;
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

function totalRecords(counts) {
  if (!counts || typeof counts !== 'object') return 0;
  return Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
}

function extractOtif(report) {
  if (!report || typeof report !== 'object') return null;
  const candidates = [
    report?.deliveries?.otifPct,
    report?.kpis?.otifPct,
    report?.kpis?.otif,
    report?.kpis?.otifScore,
    report?.otifPct,
    report?.otif,
    report?.otifScore
  ];
  const raw = candidates.find(v => v !== null && v !== undefined && v !== '');
  if (raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return `%${raw.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`;
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (Number.isFinite(Number(str))) {
    return `%${Number(str).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`;
  }
  return str;
}

function formatCellValue(value) {
  if (value === null || value === undefined || value === '') {
    return { display: '—', full: null, muted: true };
  }
  let text;
  if (typeof value === 'boolean') {
    text = value ? 'Evet' : 'Hayır';
  } else if (typeof value === 'object') {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  } else {
    const raw = String(value);
    if (ISO_DATE_RE.test(raw)) {
      const d = new Date(raw);
      text = Number.isNaN(d.getTime()) ? raw : d.toLocaleString('tr-TR');
    } else {
      text = stripEmoji(raw);
    }
  }
  if (!text) return { display: '—', full: null, muted: true };
  if (text.length > 80) {
    return { display: `${text.slice(0, 80)}…`, full: text, muted: false };
  }
  return { display: text, full: null, muted: false };
}

function pickDefaultTable(counts) {
  const keys = Object.keys(counts || {});
  if (keys.length === 0) return '';
  const nonEmpty = keys.find(k => Number(counts[k]) > 0);
  return nonEmpty || keys[0];
}

function errorMessage(body, fallback) {
  const raw = body?.detail || body?.title || body?.error || body?.message;
  const cleaned = raw ? stripEmoji(raw) : '';
  return cleaned || fallback;
}

export default function BackupsView() {
  const isAdmin = localStorage.getItem('role') === 'ADMIN';
  const [backups, setBackups] = useState([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [listSeq, setListSeq] = useState(0);

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailSeq, setDetailSeq] = useState(0);

  const [activeTable, setActiveTable] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [tableData, setTableData] = useState(null);
  const [tableLoading, setTableLoading] = useState(false);
  const [tableError, setTableError] = useState('');
  const [tableSeq, setTableSeq] = useState(0);

  const [runningBackup, setRunningBackup] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const [restorePanelOpen, setRestorePanelOpen] = useState(false);
  const [restorePreview, setRestorePreview] = useState(null);
  const [restorePreviewLoading, setRestorePreviewLoading] = useState(false);
  const [restorePreviewError, setRestorePreviewError] = useState('');
  const [restoring, setRestoring] = useState(false);
  const restoreAbortRef = useRef(null);

  const refreshList = useCallback(() => {
    setListSeq(s => s + 1);
  }, []);

  useEffect(() => {
    if (!isAdmin) return undefined;
    const controller = new AbortController();
    let cancelled = false;

    const loadList = async () => {
      setListLoading(true);
      setListError('');
      try {
        const res = await fetch(`${API_URL}/api/backups`, {
          headers: authHeaders(),
          signal: controller.signal
        });
        if (cancelled) return;
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setListError(errorMessage(body, 'Yedek listesi alınamadı.'));
          setListLoading(false);
          return;
        }
        const items = Array.isArray(body) ? body : (Array.isArray(body?.backups) ? body.backups : []);
        setBackups(items);
        setSelectedId(prev => {
          if (prev && items.some(b => b.id === prev)) return prev;
          return items[0]?.id || null;
        });
        setListLoading(false);
      } catch (err) {
        if (cancelled || err?.name === 'AbortError') return;
        setListError('Sunucuya bağlanılamadı.');
        setListLoading(false);
      }
    };

    loadList();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isAdmin, listSeq]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    const onBackupCompleted = () => refreshList();
    const onBackupRestored = (payload) => {
      refreshList();
      if (!payload?.id || payload.id === selectedId) {
        setDetailSeq(s => s + 1);
      }
    };
    socket.on('backup_completed', onBackupCompleted);
    socket.on('backup_restored', onBackupRestored);
    return () => {
      socket.off('backup_completed', onBackupCompleted);
      socket.off('backup_restored', onBackupRestored);
    };
  }, [isAdmin, refreshList, selectedId]);

  useEffect(() => {
    if (!isAdmin || !selectedId) {
      setDetail(null);
      setDetailError('');
      setDetailLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    let cancelled = false;

    const loadDetail = async () => {
      setDetailLoading(true);
      setDetailError('');
      try {
        const res = await fetch(`${API_URL}/api/backups/${encodeURIComponent(selectedId)}`, {
          headers: authHeaders(),
          signal: controller.signal
        });
        if (cancelled) return;
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setDetail(null);
          setDetailError(errorMessage(body, 'Yedek detayı alınamadı.'));
          setDetailLoading(false);
          return;
        }
        setDetail(body && typeof body === 'object' ? body : null);
        setDetailLoading(false);
      } catch (err) {
        if (cancelled || err?.name === 'AbortError') return;
        setDetail(null);
        setDetailError('Sunucuya bağlanılamadı.');
        setDetailLoading(false);
      }
    };

    loadDetail();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isAdmin, selectedId, detailSeq]);

  const selectedSummary = useMemo(
    () => backups.find(b => b.id === selectedId) || null,
    [backups, selectedId]
  );

  const meta = detail?.meta || selectedSummary;

  const tableKeys = useMemo(() => {
    const counts = meta?.counts;
    if (counts && typeof counts === 'object') {
      return Object.keys(counts);
    }
    return [];
  }, [meta?.counts]);

  useEffect(() => {
    if (restoreAbortRef.current) {
      restoreAbortRef.current.abort();
      restoreAbortRef.current = null;
    }
    setSearchInput('');
    setDebouncedQuery('');
    setPage(1);
    setActiveTable('');
    setTableData(null);
    setRestorePanelOpen(false);
    setRestorePreview(null);
    setRestorePreviewError('');
    setRestorePreviewLoading(false);
  }, [selectedId]);

  useEffect(() => () => {
    if (restoreAbortRef.current) {
      restoreAbortRef.current.abort();
      restoreAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (selectedId && tableKeys.length > 0 && (!activeTable || !tableKeys.includes(activeTable))) {
      setActiveTable(pickDefaultTable(meta?.counts));
      setPage(1);
    }
  }, [selectedId, tableKeys, activeTable, meta?.counts]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(prev => {
        if (prev !== searchInput) setPage(1);
        return searchInput;
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!isAdmin || !selectedId || !activeTable) {
      setTableData(null);
      setTableError('');
      setTableLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    let cancelled = false;

    const loadTable = async () => {
      setTableLoading(true);
      setTableError('');
      try {
        const params = new URLSearchParams({
          q: debouncedQuery.trim(),
          page: String(page),
          pageSize: String(PAGE_SIZE)
        });
        const res = await fetch(
          `${API_URL}/api/backups/${encodeURIComponent(selectedId)}/tables/${encodeURIComponent(activeTable)}?${params.toString()}`,
          { headers: authHeaders(), signal: controller.signal }
        );
        if (cancelled) return;
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setTableData(null);
          setTableError(errorMessage(body, 'Tablo kayıtları alınamadı.'));
          setTableLoading(false);
          return;
        }
        setTableData(body && typeof body === 'object' ? body : null);
        setTableLoading(false);
      } catch (err) {
        if (cancelled || err?.name === 'AbortError') return;
        setTableData(null);
        setTableError('Sunucuya bağlanılamadı.');
        setTableLoading(false);
      }
    };

    loadTable();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isAdmin, selectedId, activeTable, debouncedQuery, page, tableSeq]);

  const handleRunBackup = async () => {
    if (runningBackup) return;
    if (!window.confirm('Biten kayıtlar yedeğe taşınıp canlı veritabanından silinecek. Devam edilsin mi?')) {
      return;
    }
    setRunningBackup(true);
    try {
      const res = await fetch(`${API_URL}/api/backups/run`, {
        method: 'POST',
        headers: authHeaders()
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        toast.error(errorMessage(body, 'Yedekleme zaten çalışıyor.'));
        return;
      }
      if (!res.ok) {
        toast.error(errorMessage(body, 'Yedekleme başlatılamadı.'));
        return;
      }
      toast.success(stripEmoji(body?.message) || 'Yedekleme tamamlandı.');
      const createdId = body?.id || body?.meta?.id;
      if (createdId) setSelectedId(createdId);
      refreshList();
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setRunningBackup(false);
    }
  };

  const handleDownload = async () => {
    if (!selectedId || downloading) return;
    setDownloading(true);
    try {
      const res = await fetch(`${API_URL}/api/backups/${encodeURIComponent(selectedId)}/download`, {
        headers: authHeaders()
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        toast.error(errorMessage(body, 'Yedek dosyası indirilemedi.'));
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${selectedId}.json.gz`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setDownloading(false);
    }
  };

  const handleOpenRestorePreview = async () => {
    if (!selectedId || restorePreviewLoading || restoring) return;
    if (restoreAbortRef.current) {
      restoreAbortRef.current.abort();
    }
    const controller = new AbortController();
    restoreAbortRef.current = controller;
    const targetId = selectedId;

    setRestorePanelOpen(true);
    setRestorePreviewLoading(true);
    setRestorePreviewError('');
    setRestorePreview(null);

    try {
      const res = await fetch(`${API_URL}/api/backups/${encodeURIComponent(targetId)}/restore-preview`, {
        headers: authHeaders(),
        signal: controller.signal
      });
      if (controller.signal.aborted) return;
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setRestorePreviewError(errorMessage(body, 'Geri yükleme önizlemesi alınamadı.'));
        return;
      }
      setRestorePreview(body && typeof body === 'object' ? body : null);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      setRestorePreviewError('Sunucuya bağlanılamadı.');
    } finally {
      if (!controller.signal.aborted) {
        setRestorePreviewLoading(false);
        if (restoreAbortRef.current === controller) {
          restoreAbortRef.current = null;
        }
      }
    }
  };

  const handleCancelRestore = () => {
    if (restoring) return;
    if (restoreAbortRef.current) {
      restoreAbortRef.current.abort();
      restoreAbortRef.current = null;
    }
    setRestorePanelOpen(false);
    setRestorePreview(null);
    setRestorePreviewError('');
    setRestorePreviewLoading(false);
  };

  const handleConfirmRestore = async () => {
    if (!selectedId || restoring) return;
    const targetId = selectedId;
    setRestoring(true);
    try {
      const res = await fetch(`${API_URL}/api/backups/${encodeURIComponent(targetId)}/restore`, {
        method: 'POST',
        headers: authHeaders()
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        toast.error(errorMessage(body, 'Başka bir yedekleme veya geri yükleme çalışıyor.'));
        return;
      }
      if (!res.ok) {
        toast.error(errorMessage(body, 'Yedek geri yüklenemedi.'));
        return;
      }
      const restoredCount = Number(body?.totalRestored) || 0;
      toast.success(
        restoredCount > 0
          ? `${fmtInt(restoredCount)} kayıt geri yüklendi.`
          : 'Geri yüklenecek yeni kayıt bulunamadı.'
      );
      setRestorePanelOpen(false);
      setRestorePreview(null);
      setRestorePreviewError('');
      refreshList();
      setDetailSeq(s => s + 1);
    } catch {
      toast.error('Sunucuya bağlanılamadı.');
    } finally {
      setRestoring(false);
    }
  };

  const restoredAt = meta?.restoredAt || selectedSummary?.restoredAt || null;

  const restoreTableEntries = useMemo(() => {
    const tables = restorePreview?.tables;
    if (!tables || typeof tables !== 'object') return [];
    return Object.entries(tables);
  }, [restorePreview]);

  const restoreTotals = useMemo(() => {
    if (restorePreview?.totals && typeof restorePreview.totals === 'object') {
      return {
        total: Number(restorePreview.totals.total) || 0,
        existing: Number(restorePreview.totals.existing) || 0,
        toRestore: Number(restorePreview.totals.toRestore) || 0
      };
    }
    return restoreTableEntries.reduce(
      (acc, [, info]) => ({
        total: acc.total + (Number(info?.total) || 0),
        existing: acc.existing + (Number(info?.existing) || 0),
        toRestore: acc.toRestore + (Number(info?.toRestore) || 0)
      }),
      { total: 0, existing: 0, toRestore: 0 }
    );
  }, [restorePreview, restoreTableEntries]);

  const reportEntries = useMemo(() => {
    const reports = detail?.reports;
    if (!reports || typeof reports !== 'object') return [];
    return Object.entries(reports).sort(([a], [b]) => b.localeCompare(a));
  }, [detail?.reports]);

  const rows = Array.isArray(tableData?.rows) ? tableData.rows : [];
  const columns = useMemo(() => {
    if (Array.isArray(tableData?.columns) && tableData.columns.length > 0) return tableData.columns;
    if (rows.length > 0 && rows[0] && typeof rows[0] === 'object') return Object.keys(rows[0]);
    return [];
  }, [tableData?.columns, rows]);

  const totalTableRows = isFiniteNum(tableData?.total) ? Number(tableData.total) : rows.length;
  const pageSize = isFiniteNum(tableData?.pageSize) && Number(tableData.pageSize) > 0 ? Number(tableData.pageSize) : PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(totalTableRows / pageSize));

  if (!isAdmin) {
    return (
      <div>
        <PageHeader
          title="Yedekler"
          description="Her gece 00:00'da biten teslimatlar, teslim edilmiş siparişler ve olay kayıtları yedeğe taşınır; stok, araçlar ve süren seferler etkilenmez."
        />
        <div className="panel" style={{ borderLeft: '3px solid var(--warn)' }}>
          <h3 style={{ marginBottom: '4px' }}>Yönetici yetkisi gerekir</h3>
          <p className="muted">Yedekleri görüntülemek, indirmek ve elle yedek almak için yönetici rolü gerekir.</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Yedekler"
        description="Her gece 00:00'da biten teslimatlar, teslim edilmiş siparişler ve olay kayıtları yedeğe taşınır; stok, araçlar ve süren seferler etkilenmez."
        actions={
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={runningBackup}
            onClick={handleRunBackup}
          >
            <Archive size={14} /> {runningBackup ? 'Yedekleniyor…' : 'Şimdi yedekle'}
          </button>
        }
      />

      {listLoading && backups.length === 0 && (
        <div className="panel empty-state">Yedekler yükleniyor…</div>
      )}

      {!listLoading && listError && (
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
            <div style={{ fontWeight: 600, color: 'var(--text-1)' }}>Yedek listesi yüklenemedi</div>
            <div className="muted" style={{ fontSize: '0.8125rem', marginTop: '4px' }}>{listError}</div>
          </div>
          <button type="button" className="btn btn-sm" onClick={refreshList}>
            <RefreshCw size={14} /> Tekrar dene
          </button>
        </div>
      )}

      {!listLoading && !listError && backups.length === 0 && (
        <div className="panel empty-state">
          Henüz yedek yok. İlk otomatik yedek bu gece 00:00'da alınacak.
        </div>
      )}

      {backups.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 320px) minmax(0, 1fr)', gap: '16px', alignItems: 'start' }}>
          <div className="panel" style={{ padding: 0, overflow: 'hidden' }}>
            <div
              className="panel-header"
              style={{ padding: '14px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}
            >
              <h2>Yedek listesi</h2>
              <span className="panel-sub">{fmtInt(backups.length)} yedek</span>
            </div>
            <div style={{ maxHeight: 'calc(100vh - 220px)', overflowY: 'auto' }}>
              {backups.map(b => {
                const isSelected = b.id === selectedId;
                const total = totalRecords(b.counts);
                const isManual = b.kind === 'MANUAL';
                return (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedId(b.id)}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      padding: '12px 16px 12px 13px',
                      border: 'none',
                      borderLeft: isSelected ? '3px solid var(--accent)' : '3px solid transparent',
                      borderBottom: '1px solid var(--line)',
                      background: isSelected ? 'var(--accent-soft)' : 'transparent',
                      cursor: 'pointer'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '4px' }}>
                      <span style={{ fontWeight: 600, fontSize: '0.8125rem', color: 'var(--text-1)' }}>
                        {fmtDateTime(b.createdAt)}
                      </span>
                      <span className={`badge ${isManual ? 'badge-info' : 'badge-ok'}`}>
                        {isManual ? 'Elle' : 'Otomatik'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '0.75rem' }}>
                      <span className="muted">{fmtInt(total)} kayıt</span>
                      {Array.isArray(b.days) && b.days.length > 0 && (
                        <span className="muted">{b.days.length} gün</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 }}>
            {detailLoading && !detail && (
              <div className="panel empty-state">Yedek detayı yükleniyor…</div>
            )}

            {!detailLoading && detailError && (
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
                  <div style={{ fontWeight: 600, color: 'var(--text-1)' }}>Yedek detayı yüklenemedi</div>
                  <div className="muted" style={{ fontSize: '0.8125rem', marginTop: '4px' }}>{detailError}</div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => setDetailSeq(s => s + 1)}>
                  <RefreshCw size={14} /> Tekrar dene
                </button>
              </div>
            )}

            {meta && (
              <>
                <div className="panel">
                  <div className="panel-header" style={{ flexWrap: 'wrap', marginBottom: '12px' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <h2 className="mono" style={{ fontSize: '1rem' }}>{meta.id}</h2>
                        <span className={`badge ${meta.kind === 'MANUAL' ? 'badge-info' : 'badge-ok'}`}>
                          {meta.kind === 'MANUAL' ? 'Elle' : 'Otomatik'}
                        </span>
                        {restoredAt && (
                          <span className="badge badge-info">
                            Geri yüklendi: {fmtDateTime(restoredAt)}
                          </span>
                        )}
                      </div>
                      <div className="muted" style={{ fontSize: '0.75rem', marginTop: '4px', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                        <span>Alınma: {fmtDateTime(meta.createdAt)}</span>
                        {meta.cutoff && <span>Kesim: {fmtDateTime(meta.cutoff)}</span>}
                        {meta.simTimeAtBackup && <span>Sim saati: {fmtDateTime(meta.simTimeAtBackup)}</span>}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={downloading}
                        onClick={handleDownload}
                      >
                        <Download size={14} /> {downloading ? 'İndiriliyor…' : 'İndir'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={restorePreviewLoading || restoring}
                        onClick={handleOpenRestorePreview}
                      >
                        <RefreshCcw size={14} /> {restorePreviewLoading ? 'Kontrol ediliyor…' : 'Geri yükle'}
                      </button>
                    </div>
                  </div>

                  {restorePanelOpen && (
                    <div
                      style={{
                        marginBottom: '14px',
                        padding: '14px',
                        borderRadius: '6px',
                        background: 'var(--surface-2)',
                        border: '1px solid var(--line)',
                        borderLeft: '3px solid var(--warn)'
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--text-1)', marginBottom: '6px' }}>
                        Geri yükleme onayı
                      </div>

                      {restorePreviewLoading && (
                        <div className="muted" style={{ fontSize: '0.8125rem' }}>
                          Geri yükleme önizlemesi hazırlanıyor…
                        </div>
                      )}

                      {!restorePreviewLoading && restorePreviewError && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                          <span style={{ color: 'var(--crit)', fontSize: '0.8125rem' }}>{restorePreviewError}</span>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button type="button" className="btn btn-sm" onClick={handleCancelRestore}>
                              Vazgeç
                            </button>
                            <button type="button" className="btn btn-sm" onClick={handleOpenRestorePreview}>
                              <RefreshCw size={14} /> Tekrar dene
                            </button>
                          </div>
                        </div>
                      )}

                      {!restorePreviewLoading && !restorePreviewError && restorePreview && (
                        <>
                          <div style={{ fontSize: '0.8125rem', color: 'var(--text-1)', marginBottom: '10px' }}>
                            <strong>{fmtInt(restoreTotals.toRestore)}</strong> kayıt geri yüklenecek,{' '}
                            <strong>{fmtInt(restoreTotals.existing)}</strong> kayıt zaten var
                          </div>

                          {restoreTableEntries.length > 0 && (
                            <div style={{ overflowX: 'auto', marginBottom: '10px', border: '1px solid var(--line)', borderRadius: '6px', background: 'var(--surface)' }}>
                              <table className="data-table">
                                <thead>
                                  <tr>
                                    <th>Tablo</th>
                                    <th className="num">Yedekte</th>
                                    <th className="num">Zaten var</th>
                                    <th className="num">Geri yüklenecek</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {restoreTableEntries.map(([key, info]) => {
                                    const totalCount = Number(info?.total) || 0;
                                    const existingCount = Number(info?.existing) || 0;
                                    const toRestoreCount = Number(info?.toRestore) || 0;
                                    return (
                                      <tr key={key}>
                                        <td>{tableLabel(key)}</td>
                                        <td className={`num${totalCount === 0 ? ' muted' : ''}`}>{fmtInt(totalCount)}</td>
                                        <td className={`num${existingCount === 0 ? ' muted' : ''}`}>{fmtInt(existingCount)}</td>
                                        <td className={`num${toRestoreCount === 0 ? ' muted' : ''}`} style={{ fontWeight: toRestoreCount > 0 ? 600 : 400 }}>
                                          {fmtInt(toRestoreCount)}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}

                          <div
                            style={{
                              padding: '10px 12px',
                              borderRadius: '6px',
                              background: 'var(--warn-soft)',
                              border: '1px solid var(--warn)',
                              color: 'var(--text-1)',
                              fontSize: '0.8125rem',
                              marginBottom: '12px'
                            }}
                          >
                            Geri yüklenen kayıtlar canlı verilere eklenir ve sonraki gece yedeklerinde tekrar arşivlenmez.
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn"
                              disabled={restoring}
                              onClick={handleCancelRestore}
                            >
                              Vazgeç
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary"
                              disabled={restoring || restoreTotals.toRestore === 0}
                              onClick={handleConfirmRestore}
                            >
                              <RefreshCcw size={14} /> {restoring ? 'Geri yükleniyor…' : 'Geri yükle'}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-2)', marginBottom: '8px' }}>
                    Özet · toplam {fmtInt(totalRecords(meta.counts))} kayıt
                  </div>

                  {tableKeys.length === 0 ? (
                    <div className="muted" style={{ fontSize: '0.8125rem' }}>Kayıt özeti yok.</div>
                  ) : (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
                        gap: '8px'
                      }}
                    >
                      {tableKeys.map(key => (
                        <div
                          key={key}
                          style={{
                            padding: '10px 12px',
                            borderRadius: '6px',
                            background: 'var(--surface-2)',
                            border: '1px solid var(--line)'
                          }}
                        >
                          <div className="muted" style={{ fontSize: '0.75rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {tableLabel(key)}
                          </div>
                          <div style={{ fontSize: '1.125rem', fontWeight: 600, marginTop: '2px' }}>
                            {fmtInt(meta.counts?.[key])}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="panel" style={{ padding: 0 }}>
                  <div
                    className="panel-header"
                    style={{ padding: '14px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)' }}
                  >
                    <h2>Günlük raporlar</h2>
                    <span className="panel-sub">{fmtInt(reportEntries.length)} gün</span>
                  </div>
                  {detailLoading && !detail ? (
                    <div className="empty-state">Günlük raporlar yükleniyor…</div>
                  ) : reportEntries.length === 0 ? (
                    <div className="empty-state">Bu yedekte günlük rapor yok.</div>
                  ) : (
                    <div>
                      {reportEntries.map(([day, report], idx) => {
                        const otifText = extractOtif(report);
                        return (
                          <div
                            key={day}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '12px',
                              flexWrap: 'wrap',
                              padding: '10px 16px',
                              borderBottom: idx === reportEntries.length - 1 ? 'none' : '1px solid var(--line)',
                              fontSize: '0.8125rem'
                            }}
                          >
                            <span className="mono" style={{ fontWeight: 600, color: 'var(--text-1)' }}>{day}</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
                              <span>
                                <span className="muted">Satış: </span>
                                <strong>{fmtInt(report?.sales?.count)}</strong>
                              </span>
                              <span>
                                <span className="muted">Ciro: </span>
                                <strong>{fmtMoney(report?.sales?.revenue)}</strong>
                              </span>
                              <span>
                                <span className="muted">Teslimat: </span>
                                <strong>{fmtInt(report?.deliveries?.completedTrips)}</strong>
                              </span>
                              {otifText !== null && (
                                <span>
                                  <span className="muted">OTIF: </span>
                                  <strong>{otifText}</strong>
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="panel" style={{ padding: 0 }}>
                  <div
                    className="panel-header"
                    style={{ padding: '14px 16px 12px', margin: 0, borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}
                  >
                    <h2>Kayıtlar</h2>
                    <input
                      type="search"
                      placeholder="Kayıtlarda ara…"
                      aria-label="Kayıtlarda ara"
                      value={searchInput}
                      onChange={e => setSearchInput(e.target.value)}
                      style={{ width: '240px', minHeight: '28px', height: '28px', fontSize: '0.75rem' }}
                    />
                  </div>

                  {tableKeys.length > 0 && (
                    <div className="tabs" role="tablist" aria-label="Yedek tabloları" style={{ marginBottom: 0, padding: '0 12px' }}>
                      {tableKeys.map(key => {
                        const isActive = key === activeTable;
                        return (
                          <button
                            key={key}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            className={isActive ? 'is-active' : ''}
                            onClick={() => {
                              setActiveTable(key);
                              setPage(1);
                            }}
                          >
                            <span>{tableLabel(key)}</span>
                            <span className="muted" style={{ fontSize: '0.75rem' }}>
                              {fmtInt(meta.counts?.[key])}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {tableLoading && (
                    <div className="empty-state">Kayıtlar yükleniyor…</div>
                  )}

                  {!tableLoading && tableError && (
                    <div style={{ padding: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                      <span style={{ color: 'var(--crit)', fontSize: '0.8125rem' }}>{tableError}</span>
                      <button type="button" className="btn btn-sm" onClick={() => setTableSeq(s => s + 1)}>
                        <RefreshCw size={14} /> Tekrar dene
                      </button>
                    </div>
                  )}

                  {!tableLoading && !tableError && (!activeTable || rows.length === 0) && (
                    <div className="empty-state">
                      {debouncedQuery.trim() ? 'Aramayla eşleşen kayıt bulunamadı.' : 'Bu tabloda kayıt yok.'}
                    </div>
                  )}

                  {!tableLoading && !tableError && rows.length > 0 && (
                    <div style={{ overflowX: 'auto', maxHeight: '480px', overflowY: 'auto' }}>
                      <table className="data-table">
                        <thead>
                          <tr>
                            {columns.map(col => (
                              <th key={col} style={{ whiteSpace: 'nowrap' }}>{col}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row, rIdx) => (
                            <tr key={row?.id ?? `${activeTable}-${page}-${rIdx}`}>
                              {columns.map(col => {
                                const cell = formatCellValue(row?.[col]);
                                return (
                                  <td
                                    key={col}
                                    title={cell.full || undefined}
                                    className={cell.muted ? 'muted' : undefined}
                                    style={{ maxWidth: '320px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                                  >
                                    {cell.display}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {!tableError && activeTable && totalTableRows > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        flexWrap: 'wrap',
                        padding: '10px 16px',
                        borderTop: '1px solid var(--line)',
                        fontSize: '0.8125rem'
                      }}
                    >
                      <span className="muted">
                        Toplam {fmtInt(totalTableRows)} kayıt · Sayfa {fmtInt(page)} / {fmtInt(totalPages)}
                      </span>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={page <= 1 || tableLoading}
                          onClick={() => setPage(p => Math.max(1, p - 1))}
                        >
                          Önceki
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={page >= totalPages || tableLoading}
                          onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                        >
                          Sonraki
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
