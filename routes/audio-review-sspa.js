// routes/audio-review-sspa.js
const express = require('express');
const router = express.Router();

const dbModule = require('../db');

// Figure out where the actual better-sqlite3 connection (the thing
// with .prepare on it) lives, whether db.js exports it directly or
// wraps it inside an object alongside helper functions.
function resolveConnection(mod) {
  if (mod && typeof mod.prepare === 'function') return mod;               // module IS the connection
  if (mod && mod.db && typeof mod.db.prepare === 'function') return mod.db; // module.db is the connection
  if (mod && mod.connection && typeof mod.connection.prepare === 'function') return mod.connection;
  if (mod && mod.sqlite && typeof mod.sqlite.prepare === 'function') return mod.sqlite;
  return null;
}

const db = resolveConnection(dbModule);

const TABLE = 'audio_review_sspa';

const WANTED_COLUMNS = [
  'trainer_name',
  'cnic',
  'pair',
  'district',
  'province',
  'assigned_ic',
  'training_language',
  'review_date',
  'is_day',
  'hours',
  'minutes',
  'Audio_reviewer_name',
  'overall_rating',
  'key_observations',
  'key_observations_bene_audio',
];

function requireDb() {
  if (!db) {
    throw new Error(
      `Could not find a usable database connection from require('../db'). ` +
      `Its export keys are: [${dbModule ? Object.keys(dbModule).join(', ') : 'undefined'}]. ` +
      `Update resolveConnection() in routes/audio-review-sspa.js to point at the right property.`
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

router.get('/audio-review-sspa', (req, res) => {
  try {
    const conn = requireDb();
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 200);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const offset = (page - 1) * limit;

    const resolved = resolveColumns(WANTED_COLUMNS);
    const missing = resolved.filter(c => !c.real).map(c => c.requested);
    if (missing.length) {
      console.warn(`[audio-review-sspa] Missing columns, returning null for: ${missing.join(', ')}`);
    }

    const { lookup } = getTableSchema();
    const orderCol = lookup.get('review_date') ? '"review_date"' : null;

    const total = conn.prepare(`SELECT COUNT(*) AS cnt FROM "${TABLE}"`).get().cnt;
    const pages = Math.max(1, Math.ceil(total / limit));

    const sql = `
      SELECT ${buildSelectClause(resolved)}
      FROM "${TABLE}"
      ${orderCol ? `ORDER BY ${orderCol} DESC` : ''}
      LIMIT ? OFFSET ?
    `;
    const rows = conn.prepare(sql).all(limit, offset);

    res.json({ rows, pages, total, missingColumns: missing });
  } catch (err) {
    console.error('GET /api/audio-review-sspa failed:\n', err.stack || err);
    res.status(500).json({ error: 'Failed to read audio_review_sspa: ' + err.message });
  }
});

router.get('/audio-review-sspa-filter-opts', (req, res) => {
  try {
    const conn = requireDb();
    const { lookup } = getTableSchema();

    function distinct(wantedName) {
      const real = lookup.get(wantedName.toLowerCase());
      if (!real) return [];
      return conn
        .prepare(
          `SELECT DISTINCT "${real}" AS v FROM "${TABLE}"
           WHERE "${real}" IS NOT NULL AND TRIM("${real}") != ''
           ORDER BY "${real}" ASC`
        )
        .all()
        .map(r => r.v);
    }

    res.json({
      districts: distinct('district'),
      provinces: distinct('province'),
      reviewers: distinct('Audio_reviewer_name'),
      ratings: distinct('overall_rating'),
    });
  } catch (err) {
    console.error('GET /api/audio-review-sspa-filter-opts failed:\n', err.stack || err);
    res.status(500).json({ error: 'Failed to read filter options: ' + err.message });
  }
});

// Diagnostic route — tells you exactly what require('../db') exported
// and whether a usable connection was found.
router.get('/audio-review-sspa-debug-schema', (req, res) => {
  try {
    res.json({
      dbModuleKeys: dbModule ? Object.keys(dbModule) : null,
      dbModuleType: typeof dbModule,
      connectionFound: !!db,
    });
    return;
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;