import React from 'react';
import { Toaster } from 'react-hot-toast';

export default function LoginView({ loginForm, setLoginForm, handleLogin }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', backgroundColor: 'var(--bg-dark)' }}>
      <Toaster />
      <h1 style={{ marginBottom: '30px', color: 'var(--primary)', fontSize: '2.5rem' }}>Lojistik Yönetim Sistemi</h1>
      <div className="card" style={{ width: '420px', textAlign: 'center' }}>
        <h2 style={{ marginBottom: '16px' }}>Sisteme Giriş (Güvenli)</h2>
        <p style={{ color: 'var(--text-muted)', marginBottom: '24px' }}>Lütfen kullanıcı adı ve şifrenizi girin</p>
        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
          <input
            type="text"
            placeholder="Kullanıcı Adı"
            value={loginForm.username}
            onChange={e => setLoginForm({ ...loginForm, username: e.target.value })}
            style={{ padding: '10px', borderRadius: '5px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)' }}
            required
          />
          <input
            type="password"
            placeholder="Şifre"
            value={loginForm.password}
            onChange={e => setLoginForm({ ...loginForm, password: e.target.value })}
            style={{ padding: '10px', borderRadius: '5px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)' }}
            required
          />
          <button
            type="submit"
            style={{ padding: '14px', backgroundColor: 'var(--primary)', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '1.05rem', fontWeight: 'bold', marginTop: '6px' }}
          >
            Giriş Yap
          </button>
        </form>
        <div style={{ marginTop: '20px', fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: '1.6' }}>
          <div><b>Yönetici:</b> admin / 123456</div>
          <div><b>Depo Personeli (IDOR Korumalı):</b> depo_gorevlisi / 123456</div>
          <div><b>Saha Sürücüsü (PoD):</b> sofor1 / 123456</div>
        </div>
      </div>
    </div>
  );
}

