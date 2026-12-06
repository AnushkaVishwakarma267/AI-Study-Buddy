const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const db = require('../db/database');
const {
  clearSessionCookie,
  createToken,
  getJwtSecret,
  requireAuth,
  setSessionCookie,
} = require('../middleware/authMiddleware');

const router = express.Router();
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID || '');
const emailPattern = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/i;
const minimumPasswordLength = 8;
const maximumPasswordBytes = 72;

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function requestBody(req) {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body
    : {};
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  const localPart = email.split('@')[0] || '';
  return email.length <= 254
    && localPart.length <= 64
    && !localPart.startsWith('.')
    && !localPart.endsWith('.')
    && !localPart.includes('..')
    && emailPattern.test(email)
    ? email
    : '';
}

function normalizeName(value) {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  return Array.from(name).length >= 1 && Array.from(name).length <= 80 ? name : '';
}

function validatePassword(password) {
  if (typeof password !== 'string') return 'Enter a password.';
  if (password.length < minimumPasswordLength) return 'Password must be at least 8 characters long.';
  if (Buffer.byteLength(password, 'utf8') > maximumPasswordBytes) return 'Password must be 72 bytes or fewer.';
  return '';
}

function authUnavailable(res) {
  try {
    getJwtSecret();
    return false;
  } catch (error) {
    res.status(503).json({ error: error.message });
    return true;
  }
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.created_at ?? user.createdAt,
  };
}

function establishSession(res, user, status = 200) {
  const token = createToken(user);
  setSessionCookie(res, token);
  return res.status(status).json({ user: publicUser(user) });
}

function isUniqueConstraint(error) {
  return error.code === 'SQLITE_CONSTRAINT_UNIQUE' || error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY';
}

router.post('/signup', async (req, res) => {
  if (authUnavailable(res)) return;
  const body = requestBody(req);
  const name = normalizeName(body.name);
  const email = normalizeEmail(body.email);
  const passwordError = validatePassword(body.password);
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

  if (!name) return res.status(400).json({ error: 'Enter a name between 1 and 80 characters.' });
  if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (passwordError) return res.status(400).json({ error: passwordError });
  if (body.password !== confirmPassword) {
    return res.status(400).json({ error: 'Password and confirmation do not match.' });
  }

  const existing = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(email);
  if (existing) return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });

  try {
    const passwordHash = await bcrypt.hash(body.password, 12);
    const result = db.prepare(`
      INSERT INTO users (name, email, password_hash, is_verified, otp_code, otp_expires_at)
      VALUES (?, ?, ?, 1, NULL, NULL)
    `).run(name, email, passwordHash);
    const user = db.prepare(
      'SELECT id, name, email, created_at FROM users WHERE id = ?'
    ).get(result.lastInsertRowid);
    return establishSession(res, user, 201);
  } catch (error) {
    if (isUniqueConstraint(error)) {
      return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
    }
    console.error('Account registration failed:', error.code || error.name);
    return res.status(500).json({ error: 'Unable to create the account right now. Please try again.' });
  }
});

router.post('/verify-otp', (req, res) => {
  if (authUnavailable(res)) return;
  const body = requestBody(req);
  const email = normalizeEmail(body.email);
  const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
  if (!email || !/^\d{6}$/.test(otp)) {
    return res.status(400).json({ error: 'Enter a valid email and six-digit verification code.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(email);
  const storedCode = Buffer.from(String(user?.otp_code || ''), 'utf8');
  const submittedCode = Buffer.from(otp, 'utf8');
  const matches = storedCode.length === submittedCode.length
    && storedCode.length === 6
    && crypto.timingSafeEqual(storedCode, submittedCode);
  const expiresAt = Number(user?.otp_expires_at);

  if (!user || !matches || !Number.isFinite(expiresAt) || Date.now() > expiresAt) {
    return res.status(401).json({ error: 'The verification code is invalid or expired.' });
  }

  db.prepare('UPDATE users SET is_verified = 1, otp_code = NULL, otp_expires_at = NULL WHERE id = ?')
    .run(user.id);
  const verifiedUser = db.prepare(
    'SELECT id, name, email, created_at FROM users WHERE id = ?'
  ).get(user.id);
  return establishSession(res, verifiedUser);
});

router.post('/login', async (req, res) => {
  if (authUnavailable(res)) return;
  const body = requestBody(req);
  const email = normalizeEmail(body.email);
  if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (typeof body.password !== 'string' || body.password.length === 0) {
    return res.status(400).json({ error: 'Enter your password.' });
  }
  if (Buffer.byteLength(body.password, 'utf8') > maximumPasswordBytes) {
    return res.status(400).json({ error: 'Password must be 72 bytes or fewer.' });
  }

  try {
    const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(email);
    const passwordMatches = user?.password_hash
      ? await bcrypt.compare(body.password, user.password_hash)
      : false;
    if (!passwordMatches) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (user.is_verified !== 1 || user.otp_code || user.otp_expires_at) {
      db.prepare('UPDATE users SET is_verified = 1, otp_code = NULL, otp_expires_at = NULL WHERE id = ?')
        .run(user.id);
    }
    const currentUser = db.prepare(
      'SELECT id, name, email, created_at FROM users WHERE id = ?'
    ).get(user.id);
    return establishSession(res, currentUser);
  } catch (error) {
    console.error('Account sign-in failed:', error.code || error.name);
    return res.status(500).json({ error: 'Unable to sign in right now. Please try again.' });
  }
});

router.post('/google', async (req, res) => {
  if (authUnavailable(res)) return;
  if (!process.env.GOOGLE_CLIENT_ID) {
    return res.status(503).json({ error: 'Google sign-in is not configured on this server.' });
  }

  const credential = requestBody(req).credential;
  if (typeof credential !== 'string' || credential.length > 8192) {
    return res.status(400).json({ error: 'A valid Google credential is required.' });
  }

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    const email = normalizeEmail(payload?.email);
    if (!payload?.sub || !email || payload.email_verified !== true) {
      return res.status(401).json({ error: 'Google could not verify this account.' });
    }

    let user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(email);
    if (user) {
      db.prepare(`
        UPDATE users
        SET google_id = ?, is_verified = 1, otp_code = NULL, otp_expires_at = NULL
        WHERE id = ?
      `).run(payload.sub, user.id);
    } else {
      const name = normalizeName(payload.name) || email.split('@')[0].slice(0, 80) || 'Student';
      const result = db.prepare(`
        INSERT INTO users (name, email, google_id, is_verified)
        VALUES (?, ?, ?, 1)
      `).run(name, email, payload.sub);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);
    }

    const currentUser = db.prepare(
      'SELECT id, name, email, created_at FROM users WHERE id = ?'
    ).get(user.id);
    return establishSession(res, currentUser);
  } catch (error) {
    if (isUniqueConstraint(error)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    console.error('Google sign-in verification failed:', error.name);
    return res.status(401).json({ error: 'Google sign-in could not be verified. Please try again.' });
  }
});

router.get('/config', (req, res) => {
  let authAvailable = true;
  try {
    getJwtSecret();
  } catch {
    authAvailable = false;
  }
  res.json({
    authAvailable,
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

router.patch('/me', requireAuth, (req, res) => {
  const body = requestBody(req);
  const updates = {};

  if (Object.prototype.hasOwnProperty.call(body, 'name')) {
    updates.name = normalizeName(body.name);
    if (!updates.name) return res.status(400).json({ error: 'Enter a name between 1 and 80 characters.' });
  }
  if (Object.prototype.hasOwnProperty.call(body, 'email')) {
    updates.email = normalizeEmail(body.email);
    if (!updates.email) return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'Provide a name or email address to update.' });
  }

  try {
    if (updates.email) {
      const existing = db.prepare(
        'SELECT id FROM users WHERE lower(email) = ? AND id != ?'
      ).get(updates.email, req.user.id);
      if (existing) return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const current = db.prepare('SELECT name, email FROM users WHERE id = ?').get(req.user.id);
    const name = updates.name ?? current.name;
    const email = updates.email ?? current.email;
    db.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?')
      .run(name, email, req.user.id);
    const user = db.prepare(
      'SELECT id, name, email, created_at FROM users WHERE id = ?'
    ).get(req.user.id);
    return res.json({ user: publicUser(user) });
  } catch (error) {
    if (isUniqueConstraint(error)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    console.error('Profile update failed:', error.code || error.name);
    return res.status(500).json({ error: 'Unable to update your profile right now. Please try again.' });
  }
});

router.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ success: true });
});

module.exports = router;
