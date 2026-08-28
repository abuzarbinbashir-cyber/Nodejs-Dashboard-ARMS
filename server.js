// server.js
require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');

const authRoutes = require('./routes/auth');
const apiRoutes = require('./routes/api');
const audioReviewSspaRoutes = require('./routes/audio-review-sspa');
const trainerInfoSspaRoutes = require('./routes/trainer-info-sspa'); // NEW

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

app.use(express.json());

app.use(session({
  secret: process.env.SESSION_SECRET || 'please-change-this-secret-in-your-.env-file',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    // Set to true if you put this behind HTTPS in production.
    secure: false,
    maxAge: 1000 * 60 * 60 * 12 // 12 hours
  }
}));

app.use('/api/auth', authRoutes);
app.use('/api', apiRoutes);
app.use('/api', audioReviewSspaRoutes);   // adds /api/audio-review-sspa & /api/audio-review-sspa-filter-opts
app.use('/api', trainerInfoSspaRoutes);   // NEW — adds /api/trainer-info-sspa

// Everything else (the dashboard HTML/CSS/JS) is a static file.
app.use(express.static(PUBLIC_DIR));

/* ----------------------------------------------------------------
   Explicit page routes.
   These are a safety-net on top of express.static above: even if a
   trailing slash, case mismatch, or a proxy/rewrite rule interferes
   with static file resolution, these guarantee the pages the
   sidebar links to always resolve. If a file is missing from
   /public, this also gives you a clear server-side error instead
   of a bare "Cannot GET ..." page.
   ---------------------------------------------------------------- */
function sendPage(fileName) {
  return (req, res) => {
    const filePath = path.join(PUBLIC_DIR, fileName);
    res.sendFile(filePath, (err) => {
      if (err) {
        console.error(`Could not send ${fileName}:`, err.message);
        res.status(err.statusCode || 500).send(
          `Could not load ${fileName}. Make sure it exists at: ${filePath}`
        );
      }
    });
  };
}

app.get('/', sendPage('index.html'));
app.get('/index.html', sendPage('index.html'));
app.get('/arms-dashboard.html', sendPage('arms-dashboard.html'));

// Your actual file on disk is AR_Fact_sheets.html (capital AR, capital F,
// lowercase s) — serve it under that exact name plus a couple of
// lowercase aliases so it also works regardless of link casing.
app.get('/AR_Fact_sheets.html', sendPage('AR_Fact_sheets.html'));
app.get('/ar_fact_sheets.html', sendPage('AR_Fact_sheets.html'));
app.get('/ar-fact-sheets.html', sendPage('AR_Fact_sheets.html'));

// Catch anything that slips through with a clear 404 instead of a
// silent Express default page — makes future path typos obvious.
app.use((req, res) => {
  res.status(404).send(`No route or static file found for: ${req.originalUrl}`);
});

// Last-resort error handler — logs the FULL stack trace for any
// error that a route didn't already catch itself, so nothing fails
// silently.
app.use((err, req, res, next) => {
  console.error('Unhandled error on', req.method, req.originalUrl, ':', err);
  res.status(500).json({ error: 'Unexpected server error: ' + err.message });
});

app.listen(PORT, () => {
  console.log(`ARMS Dashboard running at http://localhost:${PORT}`);
  console.log(`Serving static files from: ${PUBLIC_DIR}`);
});