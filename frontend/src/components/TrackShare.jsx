import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { API_URL } from '../config';
import { qrMatrix } from './qr';
import './publicTrack.css';

export default function TrackShare({ orderNumber }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const dialogId = `track-share-${String(orderNumber).replace(/[^a-z0-9_-]/gi, '-')}`;
  const link = url ? `${window.location.origin}/takip/${url}` : '';
  const matrix = url ? qrMatrix(link) : null;

  useEffect(() => {
    const dialog = document.getElementById(dialogId);
    if (!dialog) return undefined;
    const sync = () => setOpen(dialog.open);
    dialog.addEventListener('close', sync);
    return () => dialog.removeEventListener('close', sync);
  }, [dialogId]);

  async function showDialog() {
    setBusy(true);
    try {
      const response = await fetch(`${API_URL}/api/orders/${encodeURIComponent(orderNumber)}/track-link`);
      if (!response.ok) throw new Error();
      const body = await response.json();
      setUrl(body.token);
      document.getElementById(dialogId)?.showModal();
    } catch {
      toast.error('Müşteri bağlantısı oluşturulamadı. Tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
      else {
        const input = document.getElementById(`${dialogId}-link`);
        input?.select();
        if (!document.execCommand('copy')) throw new Error();
      }
      toast.success('Bağlantı kopyalandı');
    } catch {
      toast.error('Bağlantı kopyalanamadı.');
    }
  }

  const localHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  return (
    <>
      <button type="button" className="btn" onClick={showDialog} disabled={busy}>Müşteri bağlantısı</button>
      <dialog id={dialogId} className="track-share-dialog" onClose={() => setOpen(false)}>
        <div className="track-share-content">
          <h2>Müşteri bağlantısı</h2>
          {matrix && (
            <svg className="track-share-qr" viewBox={`-4 -4 ${matrix.length + 8} ${matrix.length + 8}`} role="img" aria-label="Takip bağlantısı QR kodu" shapeRendering="crispEdges">
              <rect x="-4" y="-4" width={matrix.length + 8} height={matrix.length + 8} fill="#fff" />
              {matrix.flatMap((row, y) => row.map((dark, x) => dark ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="#000" /> : null))}
            </svg>
          )}
          <label className="track-share-label" htmlFor={`${dialogId}-link`}>Bağlantı</label>
          <input id={`${dialogId}-link`} className="track-share-link" readOnly value={link} />
          <div className="track-share-actions">
            <button type="button" className="btn btn-primary" onClick={copyLink}>Bağlantıyı kopyala</button>
            <a className="btn" href={link} target="_blank" rel="noopener">Sayfayı aç</a>
          </div>
          {localHost && <p className="track-share-note">Site şu an yalnızca bu bilgisayarda açık; müşterinin görebilmesi için internette yayınlanması gerekir.</p>}
          <button type="button" className="btn" onClick={() => document.getElementById(dialogId)?.close()}>Kapat</button>
        </div>
      </dialog>
      {open && <span className="sr-only" aria-live="polite">Müşteri bağlantısı açık</span>}
    </>
  );
}
