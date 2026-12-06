const jwt = require('jsonwebtoken');
const db = require('../db/database');

const SESSION_COOKIE = 'studybuddy_session';
const SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const TOKEN_ISSUER = 'ai-study-buddy';
const TOKEN_AUDIENCE = 'ai-study-buddy-web';

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    const error = new Error('Authentication is not configured. Set JWT_SECRET to a random value of at least 32 characters.');
    error.code = 'AUTH_NOT_CONFIGURED';
    throw error;
  }
  return secret;
}

function createToken(user) {
  return jwt.sign(
    { sub: String(user.id) },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      audience: TOKEN_AUDIENCE,
      expiresIn: '7d',
      issuer: TOKEN_ISSUER,
    }
  );
}

function cookieOptions() {
  return {
    httpOnly: true,
    maxAge: SESSION_MAX_AGE,
    path: '/api',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  };
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, cookieOptions());
}

function clearSessionCookie(res) {
  const { maxAge, ...options } = cookieOptions();
  res.clearCookie(SESSION_COOKIE, options);
}

function getCookie(req, cookieName) {
  const cookies = String(req.headers.cookie || '').split(';');
  for (const cookie of cookies) {
    const separator = cookie.indexOf('=');
    if (separator < 0 || cookie.slice(0, separator).trim() !== cookieName) continue;
    return cookie.slice(separator + 1).trim();
  }
  return '';
}

function getBearerToken(req) {
  const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  return match?.[1] || '';
}

function requireAuth(req, res, next) {
  const bearerToken = getBearerToken(req);
  const token = bearerToken || getCookie(req, SESSION_COOKIE);
  if (!token) {
    return res.status(401).json({ error: 'Sign in is required to access this resource.' });
  }

  let payload;
  try {
    payload = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      audience: TOKEN_AUDIENCE,
      issuer: TOKEN_ISSUER,
    });
  } catch (error) {
    if (error.code === 'AUTH_NOT_CONFIGURED') {
      return res.status(503).json({ error: error.message });
    }
    clearSessionCookie(res);
    return res.status(401).json({ error: 'Your session is invalid or has expired. Please sign in again.' });
  }

  const userId = Number(payload.sub);
  if (!Number.isSafeInteger(userId) || userId < 1) {
    clearSessionCookie(res);
    return res.status(401).json({ error: 'Your session is invalid or has expired. Please sign in again.' });
  }

  const user = db.prepare(
    'SELECT id, name, email, created_at FROM users WHERE id = ?'
  ).get(userId);
  if (!user) {
    clearSessionCookie(res);
    return res.status(401).json({ error: 'Your account is no longer available. Please sign in again.' });
  }

  req.user = {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.created_at,
  };

  if (bearerToken && !getCookie(req, SESSION_COOKIE)) {
    setSessionCookie(res, token);
  }
  return next();
}

module.exports = {
  clearSessionCookie,
  createToken,
  getJwtSecret,
  requireAuth,
  setSessionCookie,
};
