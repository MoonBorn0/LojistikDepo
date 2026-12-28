import React from 'react';
import { Truck } from 'lucide-react';
import LoginEarth from './LoginEarth';
import './login.css';

export default function LoginView({ loginForm, setLoginForm, handleLogin }) {
  return (
    <main className="login-stage">
      <LoginEarth />
      <section className="login-panel">
        <div className="login-brand">
          <div className="brand-mark"><Truck size={17} /></div>
          <div>
            <strong>MoonBorn Logistics</strong>
            <span className="muted">Operasyon merkezi</span>
          </div>
        </div>
        <h1>Oturum aç</h1>
        <p className="muted login-intro">Filo, depo ve sipariş operasyonlarına erişmek için hesabınızla giriş yapın.</p>
        <form onSubmit={handleLogin} className="login-form">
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
          <button type="submit" className="btn btn-primary login-submit">Giriş yap</button>
        </form>
        {import.meta.env.DEV && (
          <div className="login-demo">
            <div className="muted login-demo-title">Demo hesapları (şifre: 123456)</div>
            <table>
              <tbody>
                {[['admin', 'Yönetici'], ['depo_gorevlisi', 'Depo personeli'], ['sofor1', 'Sürücü']].map(([user, role]) => (
                  <tr key={user}>
                    <td>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm mono"
                        onClick={() => setLoginForm({ username: user, password: '123456' })}
                      >
                        {user}
                      </button>
                    </td>
                    <td className="muted">{role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <div className="login-caption">
        <h2>Kamyon, uçak ve drone tek ekranda</h2>
        <p>Türkiye ve Azerbaycan'daki depolar, aradaki seferler ve şehir içi teslimatlar canlı izlenir.</p>
      </div>
    </main>
  );
}
