const express = require('express');
const rateLimit = require('express-rate-limit');
const path = require('path');
const { createToken, invalidateToken, requireAuth } = require('../middleware/auth');
const userStore = require('../services/user-store');
const { appendAuditLog } = require('../services/audit-log-store');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { error: 'Çok fazla başarısız deneme. 15 dakika bekleyin.' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true
});

router.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'login.html'));
});

router.post('/api/login', loginLimiter, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    return res.status(400).json({ error: 'Kullanıcı adı ve şifre gerekli.' });
  }

  try {
    const user = await userStore.verifyCredentials(username, password);

    if (!user) {
      return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
    }

    const { token } = createToken({ username: user.username, role: user.role });
    userStore.recordLogin(user.username);

    res.cookie('adminToken', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 30 * 60 * 1000
    });

    appendAuditLog({
      actor: user.username,
      action: 'LOGIN_SUCCESS',
      target: user.username,
      details: { role: user.role }
    });

    return res.json({
      success: true,
      user: { username: user.username, role: user.role }
    });
  } catch (error) {
    return res.status(500).json({ error: 'Giriş sırasında bir hata oluştu.' });
  }
});

router.post('/api/logout', requireAuth, (req, res) => {
  invalidateToken(req.user.jti);
  res.clearCookie('adminToken');

  appendAuditLog({
    actor: req.user.username,
    action: 'LOGOUT',
    target: req.user.username,
    details: { role: req.user.role }
  });

  res.json({ success: true });
});

module.exports = router;
