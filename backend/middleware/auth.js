const crypto = require('node:crypto');

const COOKIE_NAME = 'fraudgraph_session';
const MAX_AGE_SECONDS = 8 * 60 * 60;

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value && process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be configured in production');
  }
  return value || 'fraudgraph-local-development-secret-change-me';
}

function signature(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function createSession(username) {
  const payload = Buffer.from(JSON.stringify({
    sub: username,
    exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS
  })).toString('base64url');
  return `${payload}.${signature(payload)}`;
}

function readSession(token) {
  if (typeof token !== 'string') return null;
  const [payload, suppliedSignature, extra] = token.split('.');
  if (!payload || !suppliedSignature || extra || !safeEqual(signature(payload), suppliedSignature)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return session.exp > Math.floor(Date.now() / 1000) ? session : null;
  } catch {
    return null;
  }
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: MAX_AGE_SECONDS * 1000
  };
}

function clearCookieOptions() {
  const { maxAge, ...options } = cookieOptions();
  return options;
}

function requireAnalyst(req, res, next) {
  const session = readSession(req.cookies && req.cookies[COOKIE_NAME]);
  if (!session) return res.status(401).json({ error: 'Analyst login required' });
  req.analyst = session.sub;
  return next();
}

module.exports = { COOKIE_NAME, clearCookieOptions, cookieOptions, createSession, readSession, requireAnalyst };
