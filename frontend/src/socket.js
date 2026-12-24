import { io } from 'socket.io-client';
import { API_URL } from './config';
import { notifySessionExpired } from './session';

// Uygulama genelinde tek soket bağlantısı; oturum açılınca App bağlar
export const socket = io(API_URL || undefined, {
  autoConnect: false,
  auth: (callback) => callback({ token: localStorage.getItem('token') })
});

socket.on('connect_error', (error) => {
  if (error.message === 'unauthorized') notifySessionExpired();
  // Sunucu reddettiğinde istemci kendiliğinden denemez; geçici hatada yeniden bağlan
  else if (error.message === 'unavailable') setTimeout(() => { if (localStorage.getItem('token')) socket.connect(); }, 3000);
});
// Sunucu bağlantıyı yalnızca oturum süresi dolunca keser
socket.on('disconnect', (reason) => {
  if (reason === 'io server disconnect') notifySessionExpired();
});
