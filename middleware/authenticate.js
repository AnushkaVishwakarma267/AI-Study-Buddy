const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is required. Set it in your environment or .env file.');
}

function tokenFromRequest(req) {
  const authorization = req.get('authorization') || '';
  if (authorization.startsWith('Bearer ')) {
    return authorization.slice(7).trim();
  }

  const cookies = String(req.get('cookie') || '').split(';');
  const tokenCookie = cookies.find((cookie) =>
    cookie.trim().startsWith('studybuddy_token=')
  );
  if (!tokenCookie) return null;

  try {
    return decodeURIComponent(
      tokenCookie.trim().slice('studybuddy_token='.length)
    );
  } catch {
    return null;
  }
}

function authenticate(req, res, next) {
  const token = tokenFromRequest(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  try {
    const claims = jwt.verify(token, JWT_SECRET);
    if (
      !claims ||
      !Number.isInteger(claims.id) ||
      typeof claims.email !== 'string' ||
      typeof claims.name !== 'string'
    ) {
      return res.status(401).json({ error: 'Invalid authentication token.' });
    }

    req.user = { id: claims.id, email: claims.email, name: claims.name };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

module.exports = authenticate;
