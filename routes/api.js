// routes/api.js
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { getAllARNames, computeDatasetForAR, assignedAuditsHasAR } = require('../db');

const ALL_ARS_TOKEN = 'ALL';

function schemaNoteText() {
  return assignedAuditsHasAR
    ? ''
    : 'Note: assigned_audits has no "AR" column in this database, so AR assignment is being derived from trainer_info_sspa instead — this can be stale if a trainer\'s AR changes there without updating assigned_audits.';
}

// Public — needed to populate the AR picker before anyone has logged in.
// Just names, no audit data, so this doesn't leak anything sensitive.
router.get('/ars', (req, res) => {
  res.json({ ars: getAllARNames() });
});

// Any authenticated session (admin or ar).
// IMPORTANT: for role === 'ar', the AR is always taken from the session,
// never from the query string — so a restricted user cannot view another
// AR's data just by editing the URL (?ar=SomeoneElse).
router.get('/audits', requireAuth(), (req, res) => {
  const isAdmin = req.session.role === 'admin';
  const arParam = isAdmin ? (req.query.ar || '') : req.session.ar;

  if (isAdmin && arParam === ALL_ARS_TOKEN) {
    const allARs = getAllARNames();
    let rows = [];
    allARs.forEach(ar => {
      rows = rows.concat(computeDatasetForAR(ar));
    });
    return res.json({ ar: ALL_ARS_TOKEN, rows, schemaNote: schemaNoteText() });
  }

  if (!arParam) {
    return res.status(400).json({ error: 'ar is required.' });
  }
  const rows = computeDatasetForAR(arParam);
  res.json({ ar: arParam, rows, schemaNote: schemaNoteText() });
});

// Admin-only — every AR's dataset in one response. Used to (a) populate the
// "Export All AR (Excel)" workbook, and (b) let the admin switch between
// ARs / "All ARs" in the Filters dropdown locally, without a network round
// trip per click.
router.get('/all-ar-datasets', requireAuth('admin'), (req, res) => {
  const allARs = getAllARNames();
  const byAr = {};
  allARs.forEach(ar => {
    byAr[ar] = computeDatasetForAR(ar);
  });
  res.json({ ars: allARs, byAr, schemaNote: schemaNoteText() });
});

module.exports = router;
