// Oturum doğrulama, yetki ve giriş

const { AsyncLocalStorage } = require('async_hooks');
const { roleAllows } = require('../accessRules');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { sendProblem } = require('../enterpriseRoutes');

function register(ctx) {
  const { app, prisma } = ctx;

  Object.assign(ctx, { userFromToken });

  const SECRET_KEY = process.env.JWT_SECRET;
  if (!SECRET_KEY) {
    console.error('JWT_SECRET tanımlı değil. backend/.env dosyasına ekleyin (bkz. backend/.env.example).');
    process.exit(1);
  }

  // Kullanıcı her istekte veritabanından okunur: silinen hesap ya da değişen rol hemen geçerli olur.
  async function userFromToken(token) {
    let payload;
    try { payload = jwt.verify(token, SECRET_KEY); } catch { return null; }
    const user = await prisma.user.findUnique({ where: { id: Number(payload.id) || 0 }, select: { id: true, username: true, role: true, warehouseId: true, vehicleId: true } });
    return user && { ...user, exp: payload.exp };
  }

  // İstek boyunca oturum sahibini taşır; işlem kayıtlarına kullanıcı adı buradan yazılır.
  const requestUser = new AsyncLocalStorage();

  const authenticateToken = async (req, res, next) => {
    if (req.user) return next();
    const token = req.headers['authorization']?.split(' ')[1];
    if (!token) return res.status(401).json({ error: "Erişim reddedildi: Token eksik!" });
    try {
      const user = await userFromToken(token);
      if (!user) return res.status(401).json({ error: "Oturum süresi dolmuş veya geçersiz token!" });
      req.user = user;
    } catch (error) {
      console.error('Oturum doğrulanamadı:', error.message);
      return res.status(503).json({ error: 'Oturum şu anda doğrulanamıyor.' });
    }
    requestUser.run(req.user, next);
  };

  // /api altındaki her uç oturum ister (giriş hariç). Yeni eklenen uçlar da kendiliğinden korunur.
  const requireSession = (req, res, next) => {
    if (req.method === 'POST' && req.path === '/login') return next();
    authenticateToken(req, res, () => {
      if (!roleAllows(req.user.role, req.method, req.path)) {
        return sendProblem(res, 403, 'Yetkisiz İşlem', 'Sürücü hesabı bu işlemi yapamaz.', req);
      }
      next();
    });
  };

  const authorizeAdmin = (req, res, next) => {
    if (!req.user || req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: "Yetkisiz Erişim! Bu işlem için YÖNETİCİ yetkisi gereklidir." });
    }
    next();
  };

  // Sabit zamanlı karşılaştırma için sahte (dummy) bcrypt özeti ve IP bazlı giriş hız sınırlayıcı
  const DUMMY_BCRYPT_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
  const loginAttempts = new Map();

  // 1. KULLANICI GİRİŞİ (Brute-Force ve Kullanıcı Enumerasyon Korumalı)
  app.post('/api/login', async (req, res) => {
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const attemptRecord = loginAttempts.get(clientIp) || { count: 0, resetAt: now + 15 * 60 * 1000 };

    if (now > attemptRecord.resetAt) {
      attemptRecord.count = 0;
      attemptRecord.resetAt = now + 15 * 60 * 1000;
    }

    if (attemptRecord.count >= 15) {
      return res.status(429).json({ error: "Çok fazla başarısız giriş denemesi. Lütfen daha sonra tekrar deneyin." });
    }

    const { username, password } = req.body;
    if (!username || typeof username !== 'string' || !password || typeof password !== 'string') {
      return res.status(400).json({ error: "Kullanıcı adı ve şifre zorunludur!" });
    }

    try {
      const user = await prisma.user.findUnique({ where: { username: username.trim() } });
      const targetHash = user ? user.password : DUMMY_BCRYPT_HASH;
      const validPassword = await bcrypt.compare(password, targetHash);

      if (!user || !validPassword) {
        attemptRecord.count += 1;
        loginAttempts.set(clientIp, attemptRecord);
        return res.status(401).json({ error: "Kullanıcı adı veya şifre hatalı!" });
      }

      loginAttempts.delete(clientIp);
      const token = jwt.sign(
        {
          id: user.id,
          username: user.username,
          role: user.role,
          warehouseId: user.warehouseId || null,
          vehicleId: user.vehicleId || null
        },
        SECRET_KEY,
        { expiresIn: '12h' }
      );
      res.json({
        token,
        role: user.role,
        username: user.username,
        warehouseId: user.warehouseId || null,
        vehicleId: user.vehicleId || null
      });
    } catch (error) {
      console.error("Login hatası:", error.message);
      return sendProblem(res, 500, "Giriş Hatası", "Giriş işlemi sırasında sunucu hatası oluştu.", req);
    }
  });

  Object.assign(ctx, { requestUser, authenticateToken, requireSession, authorizeAdmin });
}

module.exports = { register };
