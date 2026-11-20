// Teambetrieb: Benutzerkonten, Rollen, Anmeldung per Cookie.
//
// Rollen
//   admin   alles, dazu Benutzerverwaltung, Einstellungen, Absender-Zuordnung, Demo zurücksetzen, Evaluation
//   planer  Vorschläge entscheiden, Aufgaben abhaken, ERP pflegen, Mails einspielen, neu planen
//   leser   alles ansehen, Assistent fragen, Feedback zu Analysen geben
//
// Betriebsarten
//   offen   keine Konten und kein DASHBOARD_PASSWORD: nur für den Einzelbetrieb am eigenen PC (127.0.0.1)
//   team    mindestens ein Konto. Beim ersten Start legt DASHBOARD_USER / DASHBOARD_PASSWORD das erste Admin-Konto an.
//
// Sicherheit: Passwörter mit scrypt (Salz je Konto), Sitzungs-Cookie HttpOnly + SameSite=Strict,
// in der Datenbank nur der SHA-256-Hash des Cookies, Sperre nach 5 Fehlversuchen, Schutz vor
// Cross-Site-Anfragen über einen Pflicht-Header bei ändernden Anfragen.
import crypto from 'node:crypto';
import { getDb, logEvent } from './db.js';
import { nowTimestamp } from './dates.js';

export const ROLES = {
  admin: 'Administrator',
  planer: 'Planer/in',
  leser: 'Nur lesen',
};
const RANK = { leser: 1, planer: 2, admin: 3 };

export const COOKIE = 'pa_session';
const SESSION_HOURS = Number(process.env.SESSION_HOURS || 12);
const MIN_PW = 10;

// ---------- Passwörter ----------
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(pw, stored) {
  const [alg, n, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), want.length, { N: Number(n), r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < MIN_PW) throw httpErr(400, `Passwort muss mindestens ${MIN_PW} Zeichen lang sein`);
  if (pw.length > 200) throw httpErr(400, 'Passwort ist zu lang');
}

const httpErr = (status, msg) => Object.assign(new Error(msg), { status });
const q = (sql) => getDb().prepare(sql);
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

// ---------- Konten ----------
const PUBLIC_COLS = 'id, username, display_name, role, active, created_at, last_login';

export function userCount() {
  return q('SELECT COUNT(*) AS n FROM users WHERE active = 1').get().n;
}

/** Team-Modus ist aktiv, sobald es Konten gibt oder ein Passwort per Umgebung gesetzt ist. */
export function teamMode() {
  return userCount() > 0 || !!process.env.DASHBOARD_PASSWORD;
}

export function listUsers() {
  const online = onlineUserIds();
  return q(`SELECT ${PUBLIC_COLS} FROM users ORDER BY active DESC, role, display_name`).all().map((u) => ({ ...u, active: !!u.active, online: online.has(u.id) }));
}

export function getUser(id) {
  return q(`SELECT ${PUBLIC_COLS} FROM users WHERE id = ?`).get(id);
}

function validUsername(u) {
  const name = String(u || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,40}$/.test(name)) throw httpErr(400, 'Benutzername: 2 bis 40 Zeichen, nur a-z, 0-9, Punkt, Minus, Unterstrich');
  return name;
}
function validRole(r) {
  if (!ROLES[r]) throw httpErr(400, 'Rolle muss admin, planer oder leser sein');
  return r;
}
function validDisplay(d, fallback) {
  const v = String(d ?? '').trim().slice(0, 60);
  return v || fallback;
}

export function createUser({ username, display_name, role = 'leser', password }) {
  const name = validUsername(username);
  validRole(role);
  checkPassword(password);
  if (q('SELECT id FROM users WHERE username = ?').get(name)) throw httpErr(409, 'Benutzername ist schon vergeben');
  const r = q('INSERT INTO users (username, display_name, role, pw_hash, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
    .run(name, validDisplay(display_name, name), role, hashPassword(password), nowTimestamp());
  logEvent('team', 'Benutzerverwaltung', `Konto angelegt: ${name} (${ROLES[role]})`);
  return getUser(Number(r.lastInsertRowid));
}

function activeAdmins(exceptId) {
  return q("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?").get(exceptId ?? -1).n;
}

export function updateUser(id, b, by) {
  const u = q('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw httpErr(404, 'Konto nicht gefunden');
  const ch = [];
  if (b.display_name !== undefined) {
    q('UPDATE users SET display_name = ? WHERE id = ?').run(validDisplay(b.display_name, u.username), id);
    ch.push('Anzeigename');
  }
  if (b.role !== undefined && b.role !== u.role) {
    validRole(b.role);
    if (u.role === 'admin' && !activeAdmins(id)) throw httpErr(409, 'Es muss mindestens ein aktives Admin-Konto geben');
    q('UPDATE users SET role = ? WHERE id = ?').run(b.role, id);
    ch.push(`Rolle ${ROLES[b.role]}`);
  }
  if (b.active !== undefined && !!b.active !== !!u.active) {
    if (!b.active && by?.id === id) throw httpErr(409, 'Das eigene Konto kann nicht deaktiviert werden');
    if (!b.active && u.role === 'admin' && !activeAdmins(id)) throw httpErr(409, 'Es muss mindestens ein aktives Admin-Konto geben');
    q('UPDATE users SET active = ? WHERE id = ?').run(b.active ? 1 : 0, id);
    if (!b.active) q('DELETE FROM sessions WHERE user_id = ?').run(id);
    ch.push(b.active ? 'aktiviert' : 'deaktiviert');
  }
  if (b.password !== undefined) {
    checkPassword(b.password);
    q('UPDATE users SET pw_hash = ? WHERE id = ?').run(hashPassword(b.password), id);
    q('DELETE FROM sessions WHERE user_id = ?').run(id); // überall abmelden
    ch.push('Passwort neu gesetzt');
  }
  if (ch.length) logEvent('team', 'Benutzerverwaltung', `Konto ${u.username}: ${ch.join(', ')}`);
  return getUser(id);
}

export function deleteUser(id, by) {
  const u = q('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw httpErr(404, 'Konto nicht gefunden');
  if (by?.id === id) throw httpErr(409, 'Das eigene Konto kann nicht gelöscht werden');
  if (u.role === 'admin' && u.active && !activeAdmins(id)) throw httpErr(409, 'Es muss mindestens ein aktives Admin-Konto geben');
  q('DELETE FROM sessions WHERE user_id = ?').run(id);
  q('DELETE FROM users WHERE id = ?').run(id);
  logEvent('team', 'Benutzerverwaltung', `Konto gelöscht: ${u.username}`);
}

export function changeOwnPassword(user, oldPw, newPw) {
  const u = q('SELECT * FROM users WHERE id = ?').get(user.id);
  if (!u || !verifyPassword(oldPw, u.pw_hash)) throw httpErr(403, 'Bisheriges Passwort ist falsch');
  checkPassword(newPw);
  q('UPDATE users SET pw_hash = ? WHERE id = ?').run(hashPassword(newPw), u.id);
  q('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(u.id, user.session_id ?? -1); // andere Geräte abmelden
  logEvent('team', 'Benutzerverwaltung', `${u.username} hat das eigene Passwort geändert`);
}

/** Erstes Admin-Konto aus DASHBOARD_USER / DASHBOARD_PASSWORD (bisheriger Einzel-Login bleibt so gültig). */
export function bootstrapAdmin() {
  const pw = process.env.DASHBOARD_PASSWORD;
  if (!pw || q('SELECT COUNT(*) AS n FROM users').get().n > 0) return null;
  // Bisherigen Benutzernamen übernehmen; ungültige Zeichen ersetzen statt den Start abzubrechen
  const raw = String(process.env.DASHBOARD_USER || 'admin').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '-').slice(0, 40);
  const username = raw.length >= 2 ? raw : 'admin';
  q('INSERT INTO users (username, display_name, role, pw_hash, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
    .run(username, username, 'admin', hashPassword(pw), nowTimestamp());
  logEvent('team', 'Benutzerverwaltung', `Erstes Admin-Konto "${username}" aus DASHBOARD_USER/DASHBOARD_PASSWORD angelegt`);
  return username;
}

// ---------- Fehlversuche (Schutz gegen Passwort-Raten) ----------
const failures = new Map(); // Schlüssel: IP|Benutzer -> { n, until }
const MAX_FAIL = 5;
const LOCK_MS = 15 * 60 * 1000;

function lockKey(ip, username) {
  return `${ip}|${String(username || '').toLowerCase()}`;
}
export function isLocked(ip, username) {
  const f = failures.get(lockKey(ip, username));
  return !!f && f.n >= MAX_FAIL && f.until > Date.now();
}
function noteFailure(ip, username) {
  const k = lockKey(ip, username);
  const f = failures.get(k);
  const n = f && f.until > Date.now() ? f.n + 1 : 1;
  failures.set(k, { n, until: Date.now() + LOCK_MS });
  if (failures.size > 5000) failures.clear();
}

/** Benutzername + Passwort prüfen. Gibt das Konto oder null zurück. */
export function checkLogin(username, password, ip = '') {
  if (isLocked(ip, username)) throw httpErr(429, 'Zu viele Fehlversuche. Bitte 15 Minuten warten.');
  const u = q('SELECT * FROM users WHERE username = ? AND active = 1').get(String(username || '').trim().toLowerCase());
  // Auch bei unbekanntem Benutzer rechnen, damit die Antwortzeit nichts verrät
  const ok = u ? verifyPassword(password, u.pw_hash) : (verifyPassword(password, DUMMY_HASH), false);
  if (!ok) {
    noteFailure(ip, username);
    return null;
  }
  failures.delete(lockKey(ip, username));
  return u;
}
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

// ---------- Sitzungen ----------
export function createSession(user, ip = '') {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  q('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen, ip) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sha(token), user.id, nowTimestamp(), now + SESSION_HOURS * 3600_000, now, String(ip).slice(0, 60));
  q('UPDATE users SET last_login = ? WHERE id = ?').run(nowTimestamp(), user.id);
  q('DELETE FROM sessions WHERE expires_at < ?').run(now);
  return { token, maxAge: SESSION_HOURS * 3600 };
}

/** Sitzung zum Cookie-Wert. Verlängert sie bei Aktivität (gleitendes Ablaufdatum). */
export function sessionUser(token) {
  if (!token) return null;
  const s = q(`SELECT s.id AS session_id, s.expires_at, s.last_seen, u.id, u.username, u.display_name, u.role
               FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND u.active = 1`).get(sha(token));
  const now = Date.now();
  if (!s || s.expires_at < now) return null;
  if (now - s.last_seen > 60_000) {
    q('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?').run(now, now + SESSION_HOURS * 3600_000, s.session_id);
  }
  return { id: s.id, username: s.username, name: s.display_name || s.username, role: s.role, session_id: s.session_id };
}

export function endSession(token) {
  if (token) q('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

/** Wer war in den letzten 5 Minuten aktiv? */
export function onlineUserIds() {
  return new Set(q('SELECT DISTINCT user_id FROM sessions WHERE last_seen > ?').all(Date.now() - 5 * 60_000).map((r) => r.user_id));
}

// ---------- Rechte ----------
export function hasRole(user, role) {
  return !!user && (RANK[user.role] || 0) >= RANK[role];
}

// Welche Rolle braucht eine Anfrage? Lesen (GET) darf jede angemeldete Person.
const RULES = [
  // für alle Angemeldeten
  [/^POST \/api\/assistant$/, 'leser'],
  [/^DELETE \/api\/assistant\/[^/]+$/, 'leser'],
  [/^POST \/api\/emails\/\d+\/feedback$/, 'leser'],
  [/^(POST|PUT) \/api\/me\/password$/, 'leser'],
  [/^POST \/api\/(login|logout)$/, 'leser'],
  // nur Admin
  [/^(GET|POST|PATCH|DELETE) \/api\/users(\/\d+)?$/, 'admin'],
  [/^PUT \/api\/settings$/, 'admin'],
  [/^POST \/api\/reset$/, 'admin'],
  [/^POST \/api\/eval\/run$/, 'admin'],
  [/^(POST|DELETE) \/api\/erp\/sender_aliases(\/\d+)?$/, 'admin'],
];

export function requiredRole(method, pathname) {
  const key = `${method} ${pathname}`;
  for (const [re, role] of RULES) if (re.test(key)) return role;
  return method === 'GET' || method === 'HEAD' ? 'leser' : 'planer';
}

// ---------- Cookies ----------
export function readCookie(req, name = COOKIE) {
  const m = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}

export function isHttps(req) {
  if (process.env.COOKIE_SECURE === '1') return true;
  if (process.env.COOKIE_SECURE === '0') return false;
  return process.env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

export function sessionCookie(req, token, maxAge) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
}

export function clientIp(req) {
  if (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket?.remoteAddress || '';
}
