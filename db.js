// db.js
// Opens ARMS_Data.db with better-sqlite3 (synchronous, no client-side file
// picker needed anymore — the server reads the file directly from disk).
// This file also carries over the exact same matching rules that used to
// live in the browser's sql.js version, so behavior doesn't drift:
//   - AR name matching is normalized (case / spacing / underscores /
//     hyphens all treated as equivalent).
//   - assigned_audits.AR is the authoritative source for AR ownership if
//     that column exists; otherwise falls back to trainer_info_sspa.AR.
//   - "assigned" audio cells require a real value (placeholder text like
//     "No Audio" / "N/A" / "-" doesn't count).
//   - Dates are normalized to yyyy-mm-dd wherever they're displayed,
//     tolerating mixed formats across columns/sources.
//   - Total Assigned Audits / Forms Received / Pending Forms only count
//     rows with a real Teaching Audio link. Registration Forms counts
//     registration-only rows (no Teaching Audio) that got matched.
//   - Rows with nothing assigned at all (no Teaching Audio, no
//     Registration 1-4) are dropped entirely.
//
// ─────────────────────────────────────────────────────────────────────
// REVIEW MATCHING — CHANGED (see explanation below)
// ─────────────────────────────────────────────────────────────────────
// The tick/cross (received vs pending) used to require an EXACT date
// match between an assigned audit's `date` and a submitted review's
// `review_date`, for the same AR + trainer. In practice, ARs sometimes
// type the wrong review_date on the submission form (e.g. an audit
// assigned for 2026-08-03 gets submitted with review_date 2026-08-04).
// Since the date typed on the form isn't reliable, exact-date matching
// was under-counting real submissions as "pending".
//
// New rule — matching by SUBMISSION COUNT per trainer, ignoring date:
//   1. Group this AR's assigned audits by trainer (fuzzy-matched, same
//      tolerance as before, so spelling drift in the trainer name
//      doesn't split one trainer into two buckets).
//   2. Count how many review forms this AR submitted for that trainer,
//      across ANY date (audio_review_sspa rows where
//      Audio_reviewer_name matches this AR and trainer_name fuzzy-
//      matches the group).
//   3. If submitted count >= assigned count for that trainer, ALL of
//      that trainer's assigned rows are marked "received".
//   4. If submitted count < assigned count, that many rows are marked
//      "received" — picked in ascending date order purely to get a
//      stable, deterministic result, not because the date is trusted —
//      and the remaining rows stay "pending".
// ─────────────────────────────────────────────────────────────────────

const path = require('path');
const Database = require('better-sqlite3');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'ARMS_Data.db');

let db;
try {
  db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
} catch (e) {
  console.error(`\nCould not open the database at: ${DB_PATH}`);
  console.error('Make sure ARMS_Data.db exists at that path, or set DB_PATH in your .env file to point to it.\n');
  console.error(e.message);
  process.exit(1);
}

/* ---------------------------- normalization helpers ---------------------------- */

function norm(v) {
  return v === null || v === undefined ? '' : String(v).trim();
}
function normLower(v) {
  return norm(v).toLowerCase();
}
function normalizeAR(v) {
  return norm(v).toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Used when matching trainer names across tables/forms. Names are typed
// by hand and drift from the official spelling in small ways — dropped
// or extra underscores, case differences, truncated suffixes (official
// "..._SBBU_S" submitted as "..._sbbu", official "..._SUT" submitted as
// "..._SU"). This does NOT affect AR ownership, trainer filters, or what's
// displayed in the table — those all still use the exact original
// trainer_name untouched.
function stripToAlnum(v) {
  return norm(v).toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Standard Levenshtein edit distance (insert/delete/substitute), O(n*m).
// Trainer names are short (a handful of words), so this is cheap even
// compared pairwise across a whole AR's rows and reviews.
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,      // deletion
        curr[j - 1] + 1,  // insertion
        prev[j - 1] + cost // substitution
      );
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

// True if two trainer names are "close enough" to be the same person typed
// two slightly different ways. Tolerance scales with name length (~12%,
// minimum 1 character) but is hard-capped at 3 edits regardless of length
// — enough to bridge a truncated suffix (SUT -> SU is 1 edit) without
// being loose enough to match two genuinely different, similarly-spelled
// trainers (e.g. dropping an entire middle name is 5+ edits and correctly
// stays a non-match).
function trainerNamesLooselyMatch(rawA, rawB) {
  const a = stripToAlnum(rawA);
  const b = stripToAlnum(rawB);
  if (!a || !b) return false;
  if (a === b) return true;
  const dist = levenshtein(a, b);
  const shorterLen = Math.min(a.length, b.length);
  const threshold = Math.min(3, Math.max(1, Math.floor(shorterLen * 0.12)));
  return dist <= threshold;
}

const NO_AUDIO_PLACEHOLDERS = new Set([
  'no audio', 'n/a', 'na', 'none', 'null', 'nil', 'not available',
  'not applicable', 'pending', 'not assigned', 'no', '0', '-', '--', '—'
]);
function hasAudioLink(raw) {
  const v = norm(raw);
  if (!v) return false;
  if (NO_AUDIO_PLACEHOLDERS.has(v.toLowerCase())) return false;
  return true;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}
// Converts many possible date-string formats into a canonical 'yyyy-mm-dd'.
function normalizeDate(raw) {
  let v = norm(raw);
  if (!v) return '';
  v = v.split('T')[0].split(' ')[0].trim();
  if (!v) return '';

  let m;
  m = v.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;

  m = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) {
    const a = parseInt(m[1], 10), b = parseInt(m[2], 10), y = m[3];
    if (a > 12 && b <= 12) return `${y}-${pad2(b)}-${pad2(a)}`;
    return `${y}-${pad2(a)}-${pad2(b)}`;
  }

  m = v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return `${m[3]}-${pad2(m[1])}-${pad2(m[2])}`;

  const d = new Date(v);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  return v.toLowerCase();
}

function formatDateDisplay(raw) {
  return normalizeDate(raw) || '—';
}

/* ---------------------------- schema detection ---------------------------- */

const assignedAuditsCols = db.prepare(`PRAGMA table_info(assigned_audits)`).all();
const assignedAuditsHasAR = assignedAuditsCols.some(c => normLower(c.name) === 'ar');

/* ---------------------------- cached full-table reads ---------------------------- */

let _assignedAudits = null;
function getAllAssignedAudits() {
  if (_assignedAudits === null) {
    const arCol = assignedAuditsHasAR ? ', AR' : '';
    _assignedAudits = db.prepare(
      `SELECT id, trainer_name, pair, district, date, teaching_audio,
              registration_1, registration_2, registration_3, registration_4${arCol}
       FROM assigned_audits`
    ).all();
  }
  return _assignedAudits;
}

let _trainerInfo = null;
function getAllTrainerInfo() {
  if (_trainerInfo === null) {
    _trainerInfo = db.prepare(`SELECT AR, name FROM trainer_info_sspa`).all();
  }
  return _trainerInfo;
}

let _audioReviews = null;
function getAllAudioReviews() {
  if (_audioReviews === null) {
    _audioReviews = db.prepare(
      `SELECT trainer_name, review_date, Audio_reviewer_name FROM audio_review_sspa`
    ).all();
  }
  return _audioReviews;
}

/* ---------------------------- AR list ---------------------------- */

function getAllARNames() {
  const rows = assignedAuditsHasAR
    ? db.prepare(`SELECT DISTINCT AR FROM assigned_audits WHERE AR IS NOT NULL AND TRIM(AR) <> ''`).all()
    : db.prepare(`SELECT DISTINCT AR FROM trainer_info_sspa WHERE AR IS NOT NULL AND TRIM(AR) <> ''`).all();

  const seen = new Map(); // normalized -> display label
  rows.forEach(r => {
    const raw = norm(r.AR);
    if (!raw) return;
    const key = normalizeAR(raw);
    if (!seen.has(key)) seen.set(key, raw);
  });
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/* ---------------------------- core dataset builder ---------------------------- */

// Pure function mirroring the browser's computeDatasetForAR() — with the
// review-matching rule now based on submission COUNT per trainer instead
// of exact date matching (see the big comment block at the top of this
// file for why).
function computeDatasetForAR(arName) {
  const arKey = normalizeAR(arName);
  let assigned;

  if (assignedAuditsHasAR) {
    assigned = getAllAssignedAudits().filter(row => normalizeAR(row.AR) === arKey);
  } else {
    const trainerNames = getAllTrainerInfo()
      .filter(r => normalizeAR(r.AR) === arKey)
      .map(r => norm(r.name))
      .filter(Boolean);
    if (trainerNames.length === 0) return [];
    const trainerKeySet = new Set(trainerNames.map(t => normLower(t)));
    assigned = getAllAssignedAudits().filter(row => trainerKeySet.has(normLower(row.trainer_name)));
  }

  if (assigned.length === 0) return [];

  // This AR's submitted review forms, across ALL dates — date is
  // intentionally ignored here; only trainer identity matters for the
  // new matching rule.
  const reviews = getAllAudioReviews().filter(r => normalizeAR(r.Audio_reviewer_name) === arKey);

  // ── Step 1: group this AR's assigned rows by trainer (fuzzy-matched) ──
  // Each group's canonicalName is the trainer_name of the first row that
  // started the group; later rows just need to loosely match it.
  const trainerGroups = []; // [{ canonicalName, rows: [assigned row, ...] }]
  assigned.forEach(row => {
    let group = trainerGroups.find(g => trainerNamesLooselyMatch(g.canonicalName, row.trainer_name));
    if (!group) {
      group = { canonicalName: row.trainer_name, rows: [] };
      trainerGroups.push(group);
    }
    group.rows.push(row);
  });

  // ── Step 2: count this AR's review submissions per trainer group ──
  // A single review row counts once even if it happens to loosely match
  // more than one group (shouldn't normally happen, but keeps counts
  // from double-booking if two very similar trainer names both exist).
  const claimedReviewIdx = new Set();
  trainerGroups.forEach(group => {
    let count = 0;
    reviews.forEach((r, idx) => {
      if (claimedReviewIdx.has(idx)) return;
      if (trainerNamesLooselyMatch(group.canonicalName, r.trainer_name)) {
        claimedReviewIdx.add(idx);
        count++;
      }
    });
    group.reviewCount = count;
  });

  // ── Step 3: build output rows, marking "received" by count, not date ──
  const rows = [];
  trainerGroups.forEach(group => {
    // Only rows that actually have something assigned count toward the
    // trainer's "assigned" total for matching purposes (mirrors the
    // existing units>0 filter below).
    const candidateRows = group.rows
      .map(row => {
        const regs = [1, 2, 3, 4].map(i => {
          const raw = norm(row['registration_' + i]);
          return { n: i, value: raw, assigned: hasAudioLink(raw) };
        });
        const teachingRaw = norm(row.teaching_audio);
        const teachingAssigned = hasAudioLink(teachingRaw);
        const regAssignedCount = regs.filter(r => r.assigned).length;
        const units = (teachingAssigned ? 1 : 0) + regAssignedCount;
        return { row, regs, teachingRaw, teachingAssigned, regAssignedCount, units };
      })
      .filter(r => r.units > 0)
      // Sorted oldest-first purely to give a stable, deterministic
      // choice of WHICH rows count as "received" when the submitted
      // count is less than the assigned count. This ordering is not
      // relied on for correctness — the count itself is what drives
      // the received/pending totals — it just avoids an arbitrary
      // (unstable) row order each time the page loads.
      .sort((a, b) => normalizeDate(a.row.date).localeCompare(normalizeDate(b.row.date)));

    const matchedCount = Math.min(group.reviewCount, candidateRows.length);

    candidateRows.forEach((c, idx) => {
      const matched = idx < matchedCount;
      rows.push({
        id: c.row.id,
        ar: assignedAuditsHasAR ? (norm(c.row.AR) || arName) : arName,
        trainer_name: norm(c.row.trainer_name),
        pair: norm(c.row.pair),
        district: norm(c.row.district),
        date: norm(c.row.date),
        teaching_audio: c.teachingRaw,
        teachingAssigned: c.teachingAssigned,
        registrations: c.regs,
        regAssignedCount: c.regAssignedCount,
        units: c.units,
        status: matched ? 'received' : 'pending'
      });
    });
  });

  return rows;
}

// Report-card style summary numbers for a set of rows (same math as the
// browser's renderReport()).
function summarize(rows) {
  const teachingRows = rows.filter(r => r.teachingAssigned);
  const total = teachingRows.length;
  const totalReg = rows.reduce((s, r) => s + r.regAssignedCount, 0);
  const received = teachingRows.filter(r => r.status === 'received').length;
  const pending = total - received;
  const pct = total > 0 ? Math.round((received / total) * 1000) / 10 : 0;
  const regFormsReceived = rows.filter(
    r => !r.teachingAssigned && r.regAssignedCount > 0 && r.status === 'received'
  ).length;
  return { total, totalReg, regFormsReceived, received, pending, pct };
}

module.exports = {
  db,
  norm, normLower, normalizeAR, hasAudioLink, normalizeDate, formatDateDisplay,
  assignedAuditsHasAR,
  getAllARNames,
  getAllTrainerInfo,
  getAllAssignedAudits,
  getAllAudioReviews,
  computeDatasetForAR,
  summarize
};