const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { OAuth2Client } = require('google-auth-library');
const db = require('../db/database');
const authenticate = require('../middleware/authenticate');
const { validateBody } = require('../middleware/validate');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET;
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID || '');

function isValidGmail(email) {
  return /^[a-zA-Z0-9._%+-]+@gmail\.com$/i.test(String(email || '').trim());
}

function createToken(user) {
  return jwt.sign({ id: user.id, name: user.name, email: user.email }, JWT_SECRET, {
    expiresIn: '7d',
  });
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

function sendOtpEmail(toEmail, otp) {
  if (!process.env.SMTP_EMAIL || !process.env.SMTP_APP_PASSWORD) {
    const error = new Error('Email verification is not configured.');
    error.status = 503;
    throw error;
  }

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.SMTP_EMAIL,
      pass: process.env.SMTP_APP_PASSWORD,
    },
  });

  return transporter.sendMail({
    from: `"AI Study Buddy" <${process.env.SMTP_EMAIL}>`,
    to: toEmail,
    subject: 'Verify your Gmail - AI Study Buddy',
    html: `<h2>Your verification code: <b>${otp}</b></h2><p>Valid for 10 minutes.</p>`,
  });
}

router.post('/signup', validateBody((body) => {
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!name || !email || !password) return 'Name, email, and password are required.';
  if (!isValidGmail(email)) return 'Use a valid @gmail.com address.';
  if (password.length < 6) return 'Password must be at least 6 characters.';
  return null;
}), async (req, res, next) => {
  const name = String(req.body.name).trim();
  const email = String(req.body.email).trim().toLowerCase();
  const password = String(req.body.password);

  try {
    if (!process.env.SMTP_EMAIL || !process.env.SMTP_APP_PASSWORD) {
      return res.status(503).json({ error: 'Email verification is not configured.' });
    }

    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (existing?.is_verified === 1) {
      return res.status(409).json({ error: 'This email is already registered. Please sign in.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = await bcrypt.hash(otp, 10);
    const otpExpires = Date.now() + 10 * 60 * 1000;

    if (existing) {
      db.prepare(`
        UPDATE users SET name = ?, password_hash = ?, otp_hash = ?,
          otp_code = NULL, otp_expires_at = ? WHERE id = ?
      `).run(name, passwordHash, otpHash, otpExpires, existing.id);
    } else {
      db.prepare(`
        INSERT INTO users
          (name, email, password_hash, is_verified, otp_code, otp_hash, otp_expires_at)
        VALUES (?, ?, ?, 0, NULL, ?, ?)
      `).run(name, email, passwordHash, otpHash, otpExpires);
    }

    try {
      await sendOtpEmail(email, otp);
    } catch (error) {
      db.prepare(
        'UPDATE users SET otp_hash = NULL, otp_expires_at = NULL WHERE email = ?'
      ).run(email);
      if (error.status === 503) {
        return res.status(503).json({ error: error.message });
      }
      return next(error);
    }

    return res.json({
      requiresOtp: true,
      email,
      message: 'A verification code has been sent to your email.',
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/verify-otp', validateBody((body) => {
  const email = String(body.email || '').trim();
  const otp = String(body.otp || '').trim();
  return !email || !/^\d{6}$/.test(otp)
    ? 'A valid email and six-digit verification code are required.'
    : null;
}), async (req, res, next) => {
  try {
    const email = String(req.body.email).trim().toLowerCase();
    const otp = String(req.body.otp).trim();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (
      !user ||
      !user.otp_hash ||
      !user.otp_expires_at ||
      Date.now() > user.otp_expires_at ||
      !(await bcrypt.compare(otp, user.otp_hash))
    ) {
      return res.status(400).json({ error: 'The verification code is invalid or expired.' });
    }

    db.prepare(`
      UPDATE users
      SET is_verified = 1, otp_code = NULL, otp_hash = NULL, otp_expires_at = NULL
      WHERE id = ?
    `).run(user.id);
    return res.json({ token: createToken(user), user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
});

router.post('/login', validateBody((body) => {
  return !String(body.email || '').trim() || !String(body.password || '')
    ? 'Email and password are required.'
    : null;
}), async (req, res, next) => {
  try {
    const email = String(req.body.email).trim().toLowerCase();
    const password = String(req.body.password);
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || user.is_verified !== 1) {
      return res.status(404).json({ error: 'No verified account was found. Please sign up.' });
    }
    if (!user.password_hash) {
      return res.status(400).json({
        error: 'This account uses Google Sign-In. Continue with Google instead.',
      });
    }
    if (!(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    return res.json({ token: createToken(user), user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
});

router.post('/google', validateBody((body) =>
  typeof body.credential === 'string' && body.credential
    ? null
    : 'A Google credential is required.'
), async (req, res, next) => {
  try {
    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(503).json({ error: 'Google Sign-In is not configured.' });
    }

    let ticket;
    try {
      ticket = await googleClient.verifyIdToken({
        idToken: req.body.credential,
        audience: process.env.GOOGLE_CLIENT_ID,
      });
    } catch {
      return res.status(401).json({ error: 'Google could not verify this account.' });
    }
    const payload = ticket.getPayload();
    if (!payload?.email || payload.email_verified !== true || !payload.sub) {
      return res.status(401).json({ error: 'Google could not verify this account.' });
    }

    const email = payload.email.toLowerCase();
    const name = payload.name || email.split('@')[0];
    let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) {
      const info = db.prepare(`
        INSERT INTO users (name, email, google_id, is_verified)
        VALUES (?, ?, ?, 1)
      `).run(name, email, payload.sub);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    } else if (user.is_verified === 0) {
      db.prepare(
        'UPDATE users SET is_verified = 1, google_id = ? WHERE id = ?'
      ).run(payload.sub, user.id);
      user = { ...user, is_verified: 1, google_id: payload.sub };
    }

    return res.json({ token: createToken(user), user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
});

router.get('/config', (req, res) => {
  res.json({ googleClientId: process.env.GOOGLE_CLIENT_ID || '' });
});

router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

module.exports = router;
