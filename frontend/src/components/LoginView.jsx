import React from 'react';
import { Truck } from 'lucide-react';

// Giriş ekranı: solda form, sağda kokpit videosu (public/intro.mp4 yoksa poster görseli görünür)
export default function LoginView({ loginForm, setLoginForm, handleLogin }) {
  return (
    <div className="login-grid">
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '48px 56px', background: 'var(--surface)', borderRight: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '48px' }}>
          <div className="brand-mark"><Truck size={17} /></div>
          <div>
            <strong style={{ display: 'block', fontSize: '0.9375rem' }}>MoonBorn Logistics</strong>
            <span className="muted" style={{ fontSize: '0.8125rem' }}>Operasyon merkezi</span>
          </div>
        </div>

        <h1 style={{ fontSize: '1.625rem', marginBottom: '6px' }}>Oturum aç</h1>
        <p className="muted" style={{ marginBottom: '28px' }}>Filo, depo ve sipariş operasyonlarına erişmek için hesabınızla giriş yapın.</p>

        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div className="field">
            <label htmlFor="login-user">Kullanıcı adı</label>
            <input
              id="login-user"
              type="text"
              autoComplete="username"
              value={loginForm.username}
              onChange={e => setLoginForm({ ...loginForm, username: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="login-pass">Şifre</label>
            <input
              id="login-pass"
              type="password"
              autoComplete="current-password"
              value={loginForm.password}
              onChange={e => setLoginForm({ ...loginForm, password: e.target.value })}
              required
            />
          </div>
          <button type="submit" className="btn btn-primary" style={{ height: '40px', marginTop: '6px' }}>Giriş yap</button>
        </form>

        {import.meta.env.DEV && (
        <div style={{ marginTop: '32px', paddingTop: '20px', borderTop: '1px solid var(--line)', fontSize: '0.8125rem' }}>
          <div className="muted" style={{ marginBottom: '8px' }}>Demo hesapları (şifre: 123456)</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {[['admin', 'Yönetici'], ['depo_gorevlisi', 'Depo personeli'], ['sofor1', 'Sürücü']].map(([user, role]) => (
                <tr key={user}>
                  <td style={{ padding: '3px 0' }}>
                    <button type="button" className="btn btn-ghost btn-sm mono" style={{ padding: '0 6px', marginLeft: '-6px' }} onClick={() => setLoginForm({ username: user, password: '123456' })}>{user}</button>
                  </td>
                  <td className="muted" style={{ textAlign: 'right' }}>{role}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </div>

      <div className="login-visual">
        <video
          poster="/truck_cockpit_1920x1080.jpg"
          autoPlay
          muted
          loop
          playsInline
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
        >
          <source src="/intro.mp4" type="video/mp4" />
        </video>
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(10,15,21,0) 55%, rgba(10,15,21,0.85) 100%)' }} />
        <div style={{ position: 'absolute', left: '40px', right: '40px', bottom: '36px', color: '#e4eaf2', maxWidth: '560px' }}>
          <div style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: '6px' }}>Kamyon, uçak ve drone tek ekranda</div>
          <p style={{ color: 'rgba(228,234,242,0.75)' }}>Depolar arası transferler, aktarma merkezleri ve şehir içi drone teslimatları canlı olarak izlenir.</p>
        </div>
      </div>
    </div>
  );
}
