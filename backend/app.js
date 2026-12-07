require('dotenv').config();
const express = require('express');
const path = require('node:path');
const api = require('./routes/api');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb', strict: true }));
app.use('/api', (req, res, next) => {
  const cookies = {};
  for (const entry of (req.headers.cookie || '').split(';')) {
    const separator = entry.indexOf('=');
    if (separator < 0) continue;
    const key = entry.slice(0, separator).trim();
    try {
      cookies[key] = decodeURIComponent(entry.slice(separator + 1).trim());
    } catch {
      cookies[key] = '';
    }
  }
  req.cookies = cookies;
  next();
}, api);
app.use(express.static(path.join(__dirname, 'public'), { index: 'dashboard.html' }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof SyntaxError && 'body' in error) {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  console.error(error);
  return res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
