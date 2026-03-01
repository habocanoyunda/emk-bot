const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const userStore = require('../services/user-store');

const activeSessions = new Map(); // token jti -> { createdAt, lastActivity }

function createToken(user) {
  const username = typeof user === 'string' ? user : user.username;
  const role = typeof user === 'string' ? 'admin' : (user.role || 'user');
  const jti = crypto.randomBytes(16).toString('hex');

  const token = jwt.sign(
    { username, role, jti },
    process.env.JWT_SECRET,
    { expiresIn: '30m' }
  );

  activeSessions.set(jti, { createdAt: Date.now(), lastActivity: Date.now() });
  return { token, jti };
}

function invalidateToken(jti) {
  activeSessions.delete(jti);
}

function invalidateAll() {
  activeSessions.clear();
}

function isApiRequest(req) {
  return req.originalUrl.startsWith('/api/') || req.path.startsWith('/api/');
}

function unauthorized(req, res, message = 'Yetkisiz erişim') {
  if (isApiRequest(req)) {
    return res.status(401).json({ error: message });
  }
  res.clearCookie('adminToken');
  return res.redirect('/login');
}

function forbidden(req, res, message = 'Bu işlem için yetkiniz yok') {
  if (isApiRequest(req)) {
    return res.status(403).json({ error: message });
  }
  return res.status(403).send(message);
}

function validateToken(token, { touchSession = true } = {}) {
  if (!token) return { ok: false, reason: 'missing-token' };

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const session = activeSessions.get(decoded.jti);
    if (!session) return { ok: false, reason: 'session-not-found' };

    const timeout = parseInt(process.env.SESSION_TIMEOUT, 10) || 1800000;
    if (Date.now() - session.lastActivity > timeout) {
      invalidateToken(decoded.jti);
      return { ok: false, reason: 'session-timeout' };
    }

    const user = userStore.getUserByUsername(decoded.username);
    if (!user) {
      invalidateToken(decoded.jti);
      return { ok: false, reason: 'user-not-found' };
    }

    if (touchSession) {
      session.lastActivity = Date.now();
    }

    return {
      ok: true,
      decoded,
      user: {
        username: user.username,
        role: user.role,
        jti: decoded.jti
      }
    };
  } catch {
    return { ok: false, reason: 'invalid-token' };
  }
}

function requireAuth(req, res, next) {
  const token = req.cookies?.adminToken;
  const validated = validateToken(token, { touchSession: true });

  if (!validated.ok) {
    if (validated.reason === 'session-timeout' && !isApiRequest(req)) {
      return res.redirect('/login?reason=timeout');
    }
    return unauthorized(req, res);
  }

  req.user = validated.user;
  return next();
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) {
      return unauthorized(req, res);
    }

    if (req.user.role !== role) {
      return forbidden(req, res, 'Bu işlem için admin yetkisi gerekli.');
    }

    return next();
  };
}

module.exports = {
  activeSessions,
  createToken,
  invalidateToken,
  invalidateAll,
  validateToken,
  requireAuth,
  requireRole
};
