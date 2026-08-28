// routes/trainer-info-sspa.js
//
// Serves the `trainer_info_sspa` table — the authoritative source for
// which district/province each trainer belongs to. Used by
// AR_Fact_sheets.html to filter trainers by District/Province using
// trainer_info_sspa's district/province instead of whatever happened
// to be on a given audio_review_sspa row.
//
//   GET /api/trainer-info-sspa  -> { rows: [...] }

const express = require('express');
const router = express.Router();

const dbModule = require('../db');

function resolveConnection(mod) {
  if (mod && typeof mod.prepare === 'function') return mod;
  if (mod && mod.db && typeof mod.db.prepare === 'function') return mod.db;
  if (mod && mod.connection && typeof mod.connection.prepare === 'function') return mod.connection;
  if (mod && mod.sqlite && typeof mod.sqlite.prepare === 'function') return mod.sqlite;
  return null;
}

const db = resolveConnection(dbModule);
const TABLE = 'trainer_info_sspa';

const WANTED_COLUMNS = [
  'name',
  'cnic',
  'pair',
  'assigned_ic',
  'ph_number',
  'province',
  'district',
  'tehsil',
  'duty_station',
  'focal_person',
  'provincial_coordinator',
  'team_lead',
  'classification',
  'AR',
  'model',
];

function requireDb() {
  if (!db) {
    throw new Error(
      `Could not find a usable database connection from require('../db'). ` +
      `Its export keys are: [${dbModule ? Object.keys(dbModule).join(', ') : 'undefined'}].`
    );
  }
  return db;
}

let _schemaCache = null;
function getTableSchema() {
  if (_schemaCache) return _schemaCache;
  const conn = requireDb();

  const info = conn.prepare(`PRAGMA table_info("${TABLE}")`).all();
  if (!info.length) {
    const existingTables = conn
      .prepare(`SELECT name FROM sqlite_master WHERE type='table'`)
      .all()
      .map(r => r.name);
    throw new Error(
      `Table "${TABLE}" was not found. Tables that DO exist: ${existingTables.join(', ') || '(none)'}`
    );
  }

  const lookup = new Map(info.map(c => [c.name.toLowerCase(), c.name]));
  _schemaCache = { lookup };
  return _schemaCache;
}

function resolveColumns(wanted) {
  const { lookup } = getTableSchema();
  return wanted.map(name => ({ requested: name, real: lookup.get(name.toLowerCase()) || null }));
}

function buildSelectClause(resolved) {
  return resolved
    .map(c => (c.real ? `"${c.real}" AS "${c.requested}"` : `NULL AS "${c.requested}"`))
    .join(', ');
}

router.get('/trainer-info-sspa', (req, res) => {
  try {
    const conn = requireDb();
    const resolved = resolveColumns(WANTED_COLUMNS);
    const missing = resolved.filter(c => !c.real).map(c => c.requested);
    if (missing.length) {
      console.warn(`[trainer-info-sspa] Missing columns, returning null for: ${missing.join(', ')}`);
    }

    const sql = `SELECT ${buildSelectClause(resolved)} FROM "${TABLE}" ORDER BY "name" ASC`;
    const rows = conn.prepare(sql).all();

    res.json({ rows, total: rows.length, missingColumns: missing });
  } catch (err) {
    console.error('GET /api/trainer-info-sspa failed:\n', err.stack || err);
    res.status(500).json({ error: 'Failed to read trainer_info_sspa: ' + err.message });
  }
});

module.exports = router;