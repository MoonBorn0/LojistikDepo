import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_URL } from '../config';
import { socket } from '../socket';

// Teslimat 09:00-18:00 arasında yapılır; dışında araçların neden beklediğini söyler ve sabaha geçirir
export default function NightNotice() {
  const [clock, setClock] = useState(null);
  const isAdmin = localStorage.getItem('role') === 'ADMIN';

  useEffect(() => {
    let live = true;
    fetch(`${API_URL}/api/simulation`).then(r => r.json()).then(d => live && setClock(d.clock)).catch(() => {});
    socket.on('sim_clock', setClock);
    return () => { live = false; socket.off('sim_clock', setClock); };
  }, []);

  const hour = parseInt(clock?.label, 10);
  if (!Number.isFinite(hour) || (hour >= 9 && hour < 18)) return null;

  const skip = async () => {
    const res = await fetch(`${API_URL}/api/simulation/skip-to-morning`, {
      method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
    }).catch(() => null);
    if (!res?.ok) toast.error('Sabaha geçilemedi. Bunu yalnızca yönetici yapabilir.');
  };

  return (
    <div className="panel night-notice" role="status">
      <Clock size={18} aria-hidden="true" />
      <span><b>Saat {clock.label}, teslimat kapalı.</b> Transitler ve drone&apos;lar 09:00&apos;da yola çıkar.</span>
      {isAdmin && (
        <button type="button" className="btn btn-primary btn-sm" onClick={skip} disabled={Boolean(clock.skipping)}>
          {clock.skipping ? 'Sabaha geçiliyor…' : 'Sabaha geç'}
        </button>
      )}
    </div>
  );
}
