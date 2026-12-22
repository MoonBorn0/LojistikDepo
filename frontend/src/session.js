import { API_URL } from './config';

export const SESSION_EXPIRED = 'session-expired';
export const notifySessionExpired = () => window.dispatchEvent(new Event(SESSION_EXPIRED));

// API isteklerinin tümüne oturum anahtarını ekler; sunucu 401 dönerse giriş ekranına dönülür
const plainFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  if (typeof input !== 'string' || !input.startsWith(`${API_URL}/api/`) || input === `${API_URL}/api/login`) {
    return plainFetch(input, init);
  }
  const token = localStorage.getItem('token');
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await plainFetch(input, { ...init, headers });
  // Yanıt beklerken yeniden giriş yapıldıysa yeni oturumu kapatma
  if (response.status === 401 && token && token === localStorage.getItem('token')) notifySessionExpired();
  return response;
};
