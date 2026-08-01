// server.js
require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');

const authRoutes = require('./routes/auth');
const apiRoutes = require('./routes/api');

const app = express();
const PORT = process.env.PORT || 3000;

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

// Everything else (the dashboard HTML/CSS/JS) is a static file.
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`ARMS Dashboard running at http://localhost:${PORT}`);
});
