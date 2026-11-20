// Datenbank-Schicht: SQLite (in Node.js eingebaut, kein Server nötig).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seed } from './seed.js';
import { nowTimestamp } from './dates.js';
import { currentActor } from './actor.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR || path.join(here, '..', 'data');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, email TEXT, priority TEXT  -- A/B/C
);
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY, name TEXT, email TEXT, lead_time_days INTEGER, reliability REAL
);
CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, unit TEXT, stock REAL, min_stock REAL,
  unit_cost REAL, supplier_id INTEGER REFERENCES suppliers(id)
);
CREATE TABLE IF NOT EXISTS material_substitutes (
  id INTEGER PRIMARY KEY, material_id INTEGER REFERENCES materials(id), substitute_id INTEGER REFERENCES materials(id),
  requires_approval INTEGER, note TEXT
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY, number TEXT UNIQUE, supplier_id INTEGER REFERENCES suppliers(id),
  material_id INTEGER REFERENCES materials(id), qty REAL, ordered_on TEXT, eta TEXT, original_eta TEXT,
  status TEXT, note TEXT   -- bestellt / verspätet / geliefert
);
CREATE TABLE IF NOT EXISTS machines (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, type TEXT, status TEXT, down_until TEXT, note TEXT
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, customer_id INTEGER REFERENCES customers(id),
  machine_type TEXT, cycle_min REAL, setup_min REAL
);
CREATE TABLE IF NOT EXISTS bom (
  id INTEGER PRIMARY KEY, product_id INTEGER REFERENCES products(id), material_id INTEGER REFERENCES materials(id), qty_per_piece REAL
);
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY, name TEXT, shift TEXT, qualifications TEXT  -- Maschinentypen, kommagetrennt
);
CREATE TABLE IF NOT EXISTS absences (
  id INTEGER PRIMARY KEY, employee_id INTEGER REFERENCES employees(id), date_from TEXT, date_to TEXT, reason TEXT
);
CREATE TABLE IF NOT EXISTS customer_orders (
  id INTEGER PRIMARY KEY, number TEXT UNIQUE, customer_id INTEGER REFERENCES customers(id),
  product_id INTEGER REFERENCES products(id), qty INTEGER, due_date TEXT, status TEXT,  -- offen / in Fertigung / fertig
  priority_boost INTEGER DEFAULT 0, created_at TEXT,
  plan_state TEXT, planned_start TEXT, planned_end TEXT, plan_note TEXT
);
CREATE TABLE IF NOT EXISTS order_material_overrides (
  id INTEGER PRIMARY KEY, order_id INTEGER REFERENCES customer_orders(id), material_id INTEGER, substitute_id INTEGER, created_at TEXT
);
CREATE TABLE IF NOT EXISTS plan_runs (
  id INTEGER PRIMARY KEY, created_at TEXT, trigger TEXT, start_date TEXT, summary TEXT
);
CREATE TABLE IF NOT EXISTS plan_entries (
  id INTEGER PRIMARY KEY, run_id INTEGER REFERENCES plan_runs(id), order_id INTEGER, machine_id INTEGER,
  employee_id INTEGER, date TEXT, shift TEXT, minutes REAL, qty INTEGER
);
CREATE TABLE IF NOT EXISTS emails (
  id INTEGER PRIMARY KEY, message_id TEXT UNIQUE, from_addr TEXT, to_addr TEXT, subject TEXT, body TEXT,
  received_at TEXT, source TEXT, status TEXT,  -- neu / analysiert / fehler
  analysis_mode TEXT, summary TEXT, category TEXT, analysis_json TEXT
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY, email_id INTEGER REFERENCES emails(id), title TEXT, description TEXT, deadline TEXT,
  urgent INTEGER, important INTEGER, critical INTEGER, quadrant TEXT, score INTEGER, department TEXT,
  status TEXT, created_at TEXT    -- offen / erledigt
);
CREATE TABLE IF NOT EXISTS suggestions (
  id INTEGER PRIMARY KEY, created_at TEXT, email_id INTEGER, type TEXT, title TEXT, detail TEXT,
  action_json TEXT, status TEXT, decided_at TEXT  -- offen / angenommen / abgelehnt / hinfällig
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, ts TEXT, type TEXT, source TEXT, message TEXT, payload TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS ai_calls (            -- Monitoring jeder KI-Nutzung
  id INTEGER PRIMARY KEY, ts TEXT, purpose TEXT, ref_id INTEGER, provider TEXT, model TEXT, latency_ms INTEGER,
  input_tokens INTEGER, output_tokens INTEGER, est_cost REAL, outcome TEXT, error TEXT, sanitized INTEGER, confidence REAL
);
CREATE TABLE IF NOT EXISTS chat_messages (       -- Gesprächsgedächtnis des Assistenten (Kurzzeit, 7 Tage)
  id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, sources TEXT, ts TEXT
);
CREATE TABLE IF NOT EXISTS sender_aliases (      -- echte Absender (z. B. Test-Postfach) einer Demo-Rolle zuordnen
  id INTEGER PRIMARY KEY, address TEXT UNIQUE, kind TEXT, ref_id INTEGER, note TEXT
);
CREATE TABLE IF NOT EXISTS users (              -- Teambetrieb: Konten mit Rolle (admin / planer / leser)
  id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, display_name TEXT, role TEXT, pw_hash TEXT,
  active INTEGER DEFAULT 1, created_at TEXT, last_login TEXT
);
CREATE TABLE IF NOT EXISTS sessions (           -- Anmeldungen im Browser (nur der Hash des Cookies wird gespeichert)
  id INTEGER PRIMARY KEY, token_hash TEXT UNIQUE, user_id INTEGER, created_at TEXT, expires_at INTEGER, last_seen INTEGER, ip TEXT
);
CREATE TABLE IF NOT EXISTS customer_notices (   -- von Menschen versendete Kundennachrichten bei Terminrisiko
  id INTEGER PRIMARY KEY, order_id INTEGER, created_at TEXT, sent_by TEXT, to_addr TEXT, subject TEXT, body TEXT,
  promised_date TEXT, plan_state TEXT, due_date TEXT
);
CREATE TABLE IF NOT EXISTS mirror_mails (       -- Postfach-Spiegel: nur Mails an/von Plus-Adressen des Projektpostfachs (über n8n)
  id INTEGER PRIMARY KEY, message_id TEXT UNIQUE, from_addr TEXT, to_addr TEXT, subject TEXT, body TEXT, sent_at TEXT, kind TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS eval_runs (
  id INTEGER PRIMARY KEY, ts TEXT, mode TEXT, total INTEGER, pass INTEGER, partial INTEGER, fail INTEGER, summary TEXT
);
`;

// Spalten, die in neueren Versionen dazukamen (bestehende Datenbanken werden ergänzt)
const MIGRATIONS = [
  ['emails', 'feedback', 'TEXT'],
  ['emails', 'feedback_note', 'TEXT'],
  ['emails', 'confidence', 'REAL'],
  ['events', 'actor', 'TEXT'],
  ['suggestions', 'decided_by', 'TEXT'],
  ['tasks', 'done_by', 'TEXT'],
  ['tasks', 'done_at', 'TEXT'],
  ['tasks', 'assigned_to', 'TEXT'],
  ['suggestions', 'customer_reply', 'TEXT'],
];

// Tabellen, die "Demo zurücksetzen" überlebt: Teamkonten, Anmeldungen, Einstellungen (KI-Anbieter, Budget,
// Antwortadresse) und Absender-Zuordnungen. Zurückgesetzt werden nur die Demo-Daten (ERP, Mails, Aufgaben, Planung).
const KEEP_ON_RESET = ['users', 'sessions', 'settings', 'sender_aliases'];

function migrate(d) {
  for (const [table, col, type] of MIGRATIONS) {
    const cols = d.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(col)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  }
}

let db = null;

export function openDb(file) {
  const target = file || process.env.DB_FILE || path.join(DATA_DIR, 'produktion.db');
  if (target !== ':memory:') fs.mkdirSync(path.dirname(target), { recursive: true });
  db = new DatabaseSync(target);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  migrate(db);
  const count = db.prepare('SELECT COUNT(*) AS n FROM customers').get().n;
  if (count === 0) seed(db);
  return db;
}

export function getDb() {
  if (!db) openDb();
  return db;
}

export function resetDb() {
  const d = getDb();
  const tables = d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  d.exec('PRAGMA foreign_keys = OFF;');
  for (const t of tables) if (!KEEP_ON_RESET.includes(t)) d.exec(`DROP TABLE IF EXISTS "${t}"`);
  d.exec('PRAGMA foreign_keys = ON;');
  d.exec(SCHEMA);
  migrate(d);
  d.prepare("DELETE FROM settings WHERE key = 'starter_loaded'").run(); // Beispielmails nach dem Zurücksetzen neu laden
  seed(d);
}

// SQLite akzeptiert kein undefined und keine Booleans: Werte vorher umwandeln.
function clean(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

export function all(sql, ...params) {
  return getDb().prepare(sql).all(...params.map(clean));
}
export function get(sql, ...params) {
  return getDb().prepare(sql).get(...params.map(clean));
}
export function run(sql, ...params) {
  return getDb().prepare(sql).run(...params.map(clean));
}

export function insert(table, obj) {
  const keys = Object.keys(obj);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  return Number(run(sql, ...keys.map((k) => obj[k])).lastInsertRowid);
}

export function update(table, id, obj) {
  const keys = Object.keys(obj);
  if (!keys.length) return;
  run(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => obj[k]), id);
}

export function transaction(fn) {
  const d = getDb();
  d.exec('BEGIN');
  try {
    const r = fn();
    d.exec('COMMIT');
    return r;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

// Änderungszähler: Browser fragen alle paar Sekunden nach, ob sich etwas getan hat (Live-Aktualisierung im Team).
const BOOT = Date.now().toString(36);
let changes = 0;
export function dataVersion() {
  return `${BOOT}-${changes}`;
}
export function markChanged() {
  changes++;
}

export function logEvent(type, source, message, payload) {
  insert('events', { ts: nowTimestamp(), type, source, message, payload: payload ? JSON.stringify(payload) : null, actor: currentActor() });
  markChanged();
}

export function getSetting(key, fallback = null) {
  const r = get('SELECT value FROM settings WHERE key = ?', key);
  return r ? JSON.parse(r.value) : fallback;
}
export function setSetting(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}
