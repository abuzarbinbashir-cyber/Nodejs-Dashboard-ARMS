// routes/auth.js
const express = require('express');
const router = express.Router();
const { getAllARNames, normalizeAR } = require('../db');

// The password is only ever compared on the SERVER — it is never sent to
// the browser in any page/script, so it can't be read out of "view source"
// the way a client-side-only check could be.
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'User';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'user';

// POST /api/auth/login-admin  { password }
router.post('/login-admin', (req, res) => {
  const { password } = req.body || {};
  if (typeof password !== 'string' || password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Incorrect password.' });
  }
  req.session.role = 'admin';
  req.session.ar = null;
  res.json({ role: 'admin', username: ADMIN_USERNAME });
});

// POST /api/auth/login-ar  { ar }
// No password — but the AR name is validated against the real list from
// the database (case/space/underscore-insensitive), and the session is
// pinned to the exact matched name. The client can never impersonate a
// different AR later just by editing a query string — see routes/api.js.
router.post('/login-ar', (req, res) => {
  const { ar } = req.body || {};
  if (!ar || typeof ar !== 'string') {
    return res.status(400).json({ error: 'AR name is required.' });
  }
  const key = normalizeAR(ar);
  const match = getAllARNames().find(a => normalizeAR(a) === key);
  if (!match) {
    return res.status(404).json({ error: 'That AR name was not found.' });
  }
  req.session.role = 'ar';
  req.session.ar = match;
  res.json({ role: 'ar', ar: match });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

// GET /api/auth/session — lets the page restore state after a refresh
// without forcing a re-login, as long as the session cookie is still valid.
router.get('/session', (req, res) => {
  if (req.session && req.session.role) {
    return res.json({ role: req.session.role, ar: req.session.ar || null });
  }
  res.json({ role: null, ar: null });
});

module.exports = router;
