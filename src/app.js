// HTTP-Server: liefert das Dashboard aus und stellt die REST-Schnittstelle (API) bereit.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, get, insert, update, run, logEvent, getSetting, setSetting, resetDb, dataVersion, markChanged } from './db.js';
import { dashboard, planView } from './dashboard.js';
import { listTasks, setTaskStatus, setTaskAssignee } from './tasks.js';
import { listSuggestions, acceptSuggestion, rejectSuggestion, replanAndSuggest, nextNumber } from './suggestions.js';
import { ingestEmail, reanalyzeEmail, listEmails, getEmail, waitForQueue } from './mail/pipeline.js';
import { SCENARIOS, STARTER_MAILS, buildScenario } from './mail/scenarios.js';
import { parseEml } from './mail/eml.js';
import { providerStatus, breakerState, resetBreakers, spentToday, budgetLimit } from './ai/llm.js';
import { askChat, chatHistory, clearChat } from './ai/assistant.js';
import { mirrorMails, listMirror, senderOptions, sendAs } from './mailbox.js';
import { knowledgeOverview, searchKnowledge } from './ai/knowledge.js';
import { monitoring } from './monitoring.js';
import { briefing } from './briefing.js';
import { runEvaluation } from './eval/evaluate.js';
import { alternativesForOrder, proposeSubstitute } from './agent/chatTools.js';
import { runTool } from './ai/tools.js';
import { today, nowTimestamp } from './dates.js';
import { detail, lookup, orderList, purchaseOrderList } from './details.js';
import { simulateOrderChange, simulateSuggestion, cleanChanges } from './planning/whatif.js';
import { draftNotice, markNoticeSent } from './customerNotice.js';
import crypto from 'node:crypto';
import { actorCtx } from './actor.js';
import {
  ROLES, teamMode, bootstrapAdmin, checkLogin, createSession, sessionUser, endSession, readCookie, sessionCookie, clientIp,
  hasRole, requiredRole, listUsers, createUser, updateUser, deleteUser, changeOwnPassword, onlineUserIds,
} from './auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const isIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const num = (v, name, { min = 0 } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min) throw httpError(400, `${name} muss eine Zahl ≥ ${min} sein`);
  return n;
};

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(httpError(413, 'Anfrage zu groß')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function jsonBody(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf-8'));
  } catch {
    throw httpError(400, 'Ungültiges JSON');
  }
}

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function erpChanged(what) {
  logEvent('erp', 'ERP-Simulator', what);
  return replanAndSuggest(`ERP-Änderung: ${what}`).result.summary;
}

const ERP_TABLES = {
  materials: `SELECT m.*, s.name AS supplier_name FROM materials m LEFT JOIN suppliers s ON s.id = m.supplier_id ORDER BY m.code`,
  purchase_orders: `SELECT po.*, m.code AS material_code, m.name AS material_name, m.unit, s.name AS supplier_name FROM purchase_orders po
                    JOIN materials m ON m.id = po.material_id JOIN suppliers s ON s.id = po.supplier_id ORDER BY po.eta`,
  machines: 'SELECT * FROM machines ORDER BY code',
  employees: `SELECT e.*, (SELECT GROUP_CONCAT(a.date_from || ' bis ' || a.date_to, ', ') FROM absences a WHERE a.employee_id = e.id AND a.date_to >= ?) AS absent
              FROM employees e ORDER BY e.shift, e.name`,
  absences: `SELECT a.*, e.name AS employee_name FROM absences a JOIN employees e ON e.id = a.employee_id ORDER BY a.date_from`,
  customer_orders: `SELECT o.*, c.name AS customer_name, c.priority AS customer_priority, p.code AS product_code, p.name AS product_name
                    FROM customer_orders o JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id ORDER BY o.due_date`,
  products: `SELECT p.*, c.name AS customer_name, (SELECT GROUP_CONCAT(m.code || ' ' || b.qty_per_piece, ', ') FROM bom b JOIN materials m ON m.id = b.material_id WHERE b.product_id = p.id) AS bom
             FROM products p JOIN customers c ON c.id = p.customer_id ORDER BY p.code`,
  customers: 'SELECT * FROM customers ORDER BY code',
  suppliers: 'SELECT * FROM suppliers ORDER BY name',
  substitutes: `SELECT s.*, m1.code AS material_code, m2.code AS substitute_code FROM material_substitutes s
                JOIN materials m1 ON m1.id = s.material_id JOIN materials m2 ON m2.id = s.substitute_id`,
  sender_aliases: `SELECT a.*, COALESCE(s.name, c.name, 'intern') AS ref_name FROM sender_aliases a
                   LEFT JOIN suppliers s ON a.kind = 'lieferant' AND s.id = a.ref_id LEFT JOIN customers c ON a.kind = 'kunde' AND c.id = a.ref_id ORDER BY a.address`,
};

// ---------- Zugriffsschutz (Teambetrieb) ----------
// Konten und Rollen: siehe src/auth.js. Browser melden sich über /login.html an (Cookie).
// Skripte dürfen Basic Auth mit einem Konto nutzen. Maschinen (n8n) rufen ausgewählte Endpunkte
// stattdessen mit X-Api-Key (INGEST_TOKEN) auf.
const MACHINE_ROUTES = [/^POST \/api\/postfach\/spiegel$/, /^GET \/api\/tools\/(erp_suchen|erp_detail|alternativen)$/, /^POST \/api\/tools\/vorschlag_ersatzmaterial$/, /^POST \/api\/emails$/, /^GET \/api\/briefing$/, /^GET \/api\/dashboard$/, /^POST \/api\/suggestions\/\d+\/(accept|reject)$/, /^GET \/api\/suggestions$/];
const PUBLIC_FILES = new Set(['/login.html', '/login.js', '/style.css']);
const LOCAL_USER = { id: 0, name: null, username: 'lokal', role: 'admin', local: true };
const MACHINE_USER = { id: -1, name: 'n8n (Freigabe-Mail)', username: 'n8n', role: 'planer', machine: true };

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
export function apiKeyOk(req) {
  return !!process.env.INGEST_TOKEN && !!req.headers['x-api-key'] && safeEqual(req.headers['x-api-key'], process.env.INGEST_TOKEN);
}
function basicUser(req) {
  const m = String(req.headers.authorization || '').match(/^Basic (.+)$/);
  if (!m) return null;
  const [user, ...rest] = Buffer.from(m[1], 'base64').toString('utf-8').split(':');
  const u = checkLogin(user, rest.join(':'), clientIp(req));
  return u ? { id: u.id, username: u.username, name: u.display_name || u.username, role: u.role, basic: true } : null;
}

// Ermittelt, wer anfragt. Ergebnis: Benutzerobjekt oder null (nicht angemeldet).
function identify(req, url) {
  bootstrapAdmin();
  if (!teamMode()) return LOCAL_USER;
  const viaCookie = sessionUser(readCookie(req));
  if (viaCookie) return { ...viaCookie, cookie: true };
  const viaBasic = basicUser(req);
  if (viaBasic) return viaBasic;
  if (apiKeyOk(req) && MACHINE_ROUTES.some((re) => re.test(`${req.method} ${url.pathname}`))) {
    // Im Protokoll unterscheiden, was n8n gerade tut: Mail einliefern, Freigabe melden oder nur lesen
    const what = url.pathname.startsWith('/api/suggestions/') ? 'Freigabe-Mail' : url.pathname === '/api/emails' ? 'Mail-Eingang' : url.pathname.startsWith('/api/tools/') ? 'Assistent-Chat' : url.pathname === '/api/postfach/spiegel' ? 'Postfach-Spiegel' : 'Abruf';
    return { ...MACHINE_USER, name: `n8n (${what})` };
  }
  return null;
}

function redirect(res, to) {
  res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' });
  res.end();
}

// ---------- Anmeldung und Teamverwaltung ----------
async function authRoutes(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  let r;
  if (p === '/api/login' && m === 'POST') {
    if (!teamMode()) return send(res, 200, { ok: true, local: true });
    if (req.headers['x-requested-with'] !== 'fetch') throw httpError(403, 'Anfrage abgelehnt');
    const b = await jsonBody(req);
    const ip = clientIp(req);
    const u = checkLogin(b.username, b.password, ip);
    if (!u) {
      logEvent('sicherheit', 'Anmeldung', `Fehlgeschlagene Anmeldung für "${String(b.username || '').slice(0, 40)}" von ${ip}`);
      throw httpError(401, 'Benutzername oder Passwort falsch');
    }
    const s = createSession(u, ip);
    res.setHeader('Set-Cookie', sessionCookie(req, s.token, s.maxAge));
    return send(res, 200, { ok: true, user: { username: u.username, name: u.display_name || u.username, role: u.role } });
  }
  if (p === '/api/logout' && m === 'POST') {
    endSession(readCookie(req));
    res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/me' && m === 'GET') {
    const u = req.user;
    return send(res, 200, { id: u.id, username: u.username, name: u.name || 'Lokal', role: u.role, role_label: ROLES[u.role], local: !!u.local, team: teamMode(), online: teamMode() ? onlineUserIds().size : 1 });
  }
  if (p === '/api/me/password' && (m === 'POST' || m === 'PUT')) {
    if (req.user.local || req.user.machine) throw httpError(400, 'Ohne Konto gibt es kein Passwort');
    const b = await jsonBody(req);
    changeOwnPassword(req.user, b.old_password, b.new_password);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/changes' && m === 'GET') {
    const last = get('SELECT ts, type, actor, message FROM events WHERE actor IS NOT NULL AND type != ? ORDER BY id DESC LIMIT 1', 'planung');
    return send(res, 200, { version: dataVersion(), last: last || null, online: teamMode() ? onlineUserIds().size : 1 });
  }
  if (p === '/api/users') {
    if (m === 'GET') return send(res, 200, { users: listUsers(), roles: ROLES });
    if (m === 'POST') return send(res, 201, createUser(await jsonBody(req)));
  }
  if ((r = p.match(/^\/api\/users\/(\d+)$/))) {
    if (m === 'PATCH') return send(res, 200, updateUser(Number(r[1]), await jsonBody(req), req.user));
    if (m === 'DELETE') { deleteUser(Number(r[1]), req.user); return send(res, 200, { ok: true }); }
  }
  return false;
}

async function route(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  let r;

  if ((await authRoutes(req, res, url)) !== false) return;
  if (p === '/api/health' && m === 'GET') return send(res, 200, { ok: true, ts: nowTimestamp() });
  if (p === '/api/status' && m === 'GET') {
    const st = await providerStatus();
    return send(res, 200, {
      today: today(), mode: st.chosen, model: st.model, provider: st,
      settings: {
        ai_mode: getSetting('ai_mode', 'auto'), auto_apply_facts: getSetting('auto_apply_facts', true), sanitize_pii: getSetting('sanitize_pii', true),
        confidence_threshold: Number(getSetting('confidence_threshold', 0.6)), daily_budget_usd: budgetLimit(),
        reply_address: String(getSetting('reply_address', process.env.REPLY_ADDRESS || '') || ''),
      },
      spent_today: spentToday(), breakers: breakerState(),
      imap: !!process.env.IMAP_HOST, ingestToken: !!process.env.INGEST_TOKEN, n8nWebhook: !!process.env.N8N_WEBHOOK_URL, login: teamMode(),
    });
  }
  if (p === '/api/settings' && m === 'PUT') {
    const b = await jsonBody(req);
    if (b.ai_mode !== undefined) {
      if (!['auto', 'claude', 'gemini', 'regeln'].includes(b.ai_mode)) throw httpError(400, 'ai_mode muss auto, claude, gemini oder regeln sein');
      setSetting('ai_mode', b.ai_mode);
    }
    if (b.auto_apply_facts !== undefined) setSetting('auto_apply_facts', !!b.auto_apply_facts);
    if (b.sanitize_pii !== undefined) setSetting('sanitize_pii', !!b.sanitize_pii);
    if (b.confidence_threshold !== undefined) {
      const v = Number(b.confidence_threshold);
      if (!(v >= 0 && v <= 1)) throw httpError(400, 'Konfidenzschwelle muss zwischen 0 und 1 liegen');
      setSetting('confidence_threshold', v);
    }
    if (b.daily_budget_usd !== undefined) setSetting('daily_budget_usd', num(b.daily_budget_usd, 'Tagesbudget'));
    if (b.reply_address !== undefined) {
      const ra = String(b.reply_address || '').trim().toLowerCase();
      if (ra && !/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(ra)) throw httpError(400, 'Antwortadresse ist keine gültige Mailadresse');
      setSetting('reply_address', ra);
    }
    if (b.reset_breakers) resetBreakers();
    logEvent('einstellung', 'Benutzer', `Einstellungen geändert: ${JSON.stringify(b)}`);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/monitoring' && m === 'GET') return send(res, 200, await monitoring(Number(url.searchParams.get('days') || 7)));
  if (p === '/api/briefing' && m === 'GET') return send(res, 200, briefing());

  // ---- Assistent (RAG + Gedächtnis) und Wissensbasis ----
  if (p === '/api/assistant' && m === 'POST') {
    const b = await jsonBody(req);
    return send(res, 200, await askChat(chatId(req, b.session_id), b.question, req.user));
  }
  if ((r = p.match(/^\/api\/assistant\/([A-Za-z0-9_-]{8,48})$/))) {
    if (m === 'GET') return send(res, 200, chatHistory(chatId(req, r[1])));
    if (m === 'DELETE') { clearChat(chatId(req, r[1])); return send(res, 200, { ok: true }); }
  }
  // ---- Werkzeuge für den Assistent-Chat in n8n (AI Agent). Lesen + offenen Vorschlag anlegen, nie annehmen ----
  // ---- Postfach: Spiegel der Plus-Adressen (von n8n) und Testmails als Kunde/Lieferant (über n8n und Gmail) ----
  if (p === '/api/postfach/spiegel' && m === 'POST') return send(res, 200, mirrorMails(await jsonBody(req)));
  if (p === '/api/postfach/spiegel' && m === 'GET') return send(res, 200, listMirror(url.searchParams.get('art') || ''));
  if (p === '/api/postfach/absender' && m === 'GET') return send(res, 200, senderOptions());
  if (p === '/api/postfach/senden' && m === 'POST') return send(res, 200, await sendAs(await jsonBody(req), req.user?.name));
  if (p === '/api/tools/erp_suchen' && m === 'GET') return send(res, 200, runTool('erp_suchen', { bereich: url.searchParams.get('bereich'), suchbegriff: url.searchParams.get('suchbegriff') || null }));
  if (p === '/api/tools/erp_detail' && m === 'GET') return send(res, 200, runTool('erp_detail', { art: url.searchParams.get('art'), schluessel: url.searchParams.get('schluessel') }));
  if (p === '/api/tools/alternativen' && m === 'GET') return send(res, 200, alternativesForOrder(url.searchParams.get('auftrag')));
  if (p === '/api/tools/vorschlag_ersatzmaterial' && m === 'POST') return send(res, 200, proposeSubstitute(await jsonBody(req)));
  if (p === '/api/knowledge' && m === 'GET') {
    const q = url.searchParams.get('q');
    return send(res, 200, q ? searchKnowledge(q, 5, 0.5) : knowledgeOverview());
  }

  // ---- Evaluation ----
  if (p === '/api/eval/run' && m === 'POST') {
    const b = await jsonBody(req);
    return send(res, 200, await runEvaluation({ mode: b.mode || 'regeln', save: true }));
  }
  if (p === '/api/dashboard' && m === 'GET') return send(res, 200, dashboard());

  // ---- Kundennachricht bei Terminrisiko: Entwurf holen, nach manuellem Versand vermerken ----
  if ((r = p.match(/^\/api\/kundennachricht\/([^/]{1,40})$/))) {
    const nr = decodeURIComponent(r[1]);
    if (m === 'GET') return send(res, 200, draftNotice(nr));
    if (m === 'POST') { const b = await jsonBody(req); return send(res, 201, markNoticeSent(nr, b)); }
  }

  // ---- Detailansichten und gefilterte Listen (ERP-Navigation) ----
  if (p === '/api/lookup' && m === 'GET') return send(res, 200, lookup());
  if (p === '/api/list/auftraege' && m === 'GET') return send(res, 200, orderList(url.searchParams.get('filter') || 'offen'));
  if (p === '/api/list/bestellungen' && m === 'GET') return send(res, 200, purchaseOrderList(url.searchParams.get('filter') || 'offen'));
  if ((r = p.match(/^\/api\/detail\/([a-z]+)\/([^/]{1,60})$/)) && m === 'GET') return send(res, 200, detail(r[1], decodeURIComponent(r[2])));

  // ---- Mails ----
  if (p === '/api/emails' && m === 'GET') return send(res, 200, listEmails());
  if (p === '/api/emails' && m === 'POST') {
    if (process.env.INGEST_TOKEN && !apiKeyOk(req) && (!req.user || req.user.local)) throw httpError(401, 'X-Api-Key fehlt oder ist falsch');
    const ct = String(req.headers['content-type'] || '');
    let mail;
    if (ct.includes('message/rfc822') || ct.includes('text/plain')) mail = parseEml((await readBody(req, 5_000_000)).toString('latin1'));
    else mail = await jsonBody(req);
    r = await ingestEmail(mail, req.headers['x-source'] ? String(req.headers['x-source']).slice(0, 40) : 'API');
    return send(res, r.duplicate ? 200 : 201, r);
  }
  if ((r = p.match(/^\/api\/emails\/(\d+)$/)) && m === 'GET') return send(res, 200, getEmail(Number(r[1])));
  if ((r = p.match(/^\/api\/emails\/(\d+)\/reanalyze$/)) && m === 'POST') return send(res, 200, await reanalyzeEmail(Number(r[1])));
  if ((r = p.match(/^\/api\/emails\/(\d+)\/feedback$/)) && m === 'POST') {
    const b = await jsonBody(req);
    if (!['korrekt', 'falsch', null].includes(b.feedback ?? null)) throw httpError(400, 'feedback muss korrekt, falsch oder null sein');
    const e = get('SELECT id FROM emails WHERE id = ?', Number(r[1]));
    if (!e) throw httpError(404, 'Mail nicht gefunden');
    update('emails', e.id, { feedback: b.feedback ?? null, feedback_note: String(b.note || '').slice(0, 500) || null });
    logEvent('feedback', 'Benutzer', `Mail #${e.id}: Analyse als "${b.feedback ?? 'unbewertet'}" markiert${b.note ? `: ${String(b.note).slice(0, 200)}` : ''}`);
    return send(res, 200, { ok: true });
  }

  // ---- Aufgaben ----
  if (p === '/api/tasks' && m === 'GET') return send(res, 200, listTasks({ status: url.searchParams.get('status') || undefined }));
  if ((r = p.match(/^\/api\/tasks\/(\d+)$/)) && m === 'PATCH') {
    const b = await jsonBody(req);
    if (b.assign !== undefined) setTaskAssignee(Number(r[1]), !!b.assign);
    if (b.status !== undefined || b.assign === undefined) setTaskStatus(Number(r[1]), b.status);
    return send(res, 200, { ok: true });
  }

  // ---- Vorschläge ----
  if (p === '/api/suggestions' && m === 'GET') return send(res, 200, listSuggestions(url.searchParams.get('status') || 'offen'));
  if ((r = p.match(/^\/api\/suggestions\/(\d+)\/(accept|reject)$/)) && m === 'POST') {
    if (r[2] === 'reject') return send(res, 200, rejectSuggestion(Number(r[1])));
    // Optional mit angepassten Werten des Menschen, z. B. { "changes": { "qty": 3500 } }
    const b = req.user?.machine ? {} : await jsonBody(req);
    return send(res, 200, acceptSuggestion(Number(r[1]), b.changes || null));
  }
  // Was-wäre-wenn (speichert nichts): Auswirkung eines angepassten Vorschlags bzw. einer Auftragsänderung auf den Plan
  if ((r = p.match(/^\/api\/suggestions\/(\d+)\/simulate$/)) && m === 'POST') {
    const sug = get('SELECT * FROM suggestions WHERE id = ?', Number(r[1]));
    if (!sug) throw httpError(404, 'Vorschlag nicht gefunden');
    return send(res, 200, simulateSuggestion(sug, (await jsonBody(req)).changes || {}));
  }
  if ((r = p.match(/^\/api\/erp\/customer_orders\/(\d+)\/simulate$/)) && m === 'POST') {
    const ch = cleanChanges(await jsonBody(req), ['qty', 'due_date']);
    if (!Object.keys(ch).length) throw httpError(400, 'Menge oder Termin angeben');
    return send(res, 200, simulateOrderChange(Number(r[1]), ch));
  }

  // ---- Planung ----
  if (p === '/api/plan' && m === 'GET') return send(res, 200, planView());
  if (p === '/api/plan/run' && m === 'POST') {
    const out = replanAndSuggest('manuell');
    return send(res, 200, { summary: out.result.summary, created: out.created });
  }

  // ---- Simulator ----
  if (p === '/api/scenarios' && m === 'GET') return send(res, 200, Object.entries(SCENARIOS).map(([key, s]) => ({ key, label: s.label, hint: s.hint, expect: s.expect || '' })));
  if ((r = p.match(/^\/api\/scenarios\/([a-z]+)$/)) && m === 'POST') {
    const mail = buildScenario(r[1]);
    return send(res, 201, await ingestEmail(mail, 'Simulator'));
  }
  if (p === '/api/reset' && m === 'POST') {
    await waitForQueue();
    resetDb();
    logEvent('einstellung', 'Benutzer', 'Demo zurückgesetzt');
    await loadStarter();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/events' && m === 'GET') return send(res, 200, all('SELECT * FROM events ORDER BY id DESC LIMIT 300'));

  // ---- ERP ----
  if ((r = p.match(/^\/api\/erp\/([a-z_]+)$/)) && m === 'GET') {
    const sql = ERP_TABLES[r[1]];
    if (!sql) throw httpError(404, 'Unbekannte Tabelle');
    return send(res, 200, r[1] === 'employees' ? all(sql, today()) : all(sql));
  }
  if ((r = p.match(/^\/api\/erp\/materials\/(\d+)$/)) && m === 'PATCH') {
    const b = await jsonBody(req);
    const mat = get('SELECT * FROM materials WHERE id = ?', Number(r[1]));
    if (!mat) throw httpError(404, 'Material nicht gefunden');
    const ch = {};
    if (b.stock !== undefined) ch.stock = num(b.stock, 'Bestand');
    if (b.min_stock !== undefined) ch.min_stock = num(b.min_stock, 'Mindestbestand');
    update('materials', mat.id, ch);
    return send(res, 200, { plan: erpChanged(`Material ${mat.code}: ${JSON.stringify(ch)}`) });
  }
  if (p === '/api/erp/sender_aliases' && m === 'POST') {
    const b = await jsonBody(req);
    const address = String(b.address || '').trim().toLowerCase();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(address)) throw httpError(400, 'Gültige Mailadresse angeben');
    if (!['lieferant', 'kunde', 'intern'].includes(b.kind)) throw httpError(400, 'Rolle muss lieferant, kunde oder intern sein');
    let refId = null;
    if (b.kind !== 'intern') {
      const tbl = b.kind === 'lieferant' ? 'suppliers' : 'customers';
      if (!get(`SELECT id FROM ${tbl} WHERE id = ?`, Number(b.ref_id))) throw httpError(400, 'Zuordnung unbekannt');
      refId = Number(b.ref_id);
    }
    run('INSERT INTO sender_aliases (address, kind, ref_id, note) VALUES (?, ?, ?, ?) ON CONFLICT(address) DO UPDATE SET kind = excluded.kind, ref_id = excluded.ref_id, note = excluded.note', address, b.kind, refId, String(b.note || '').slice(0, 100));
    logEvent('erp', 'ERP-Simulator', `Absender-Zuordnung: ${address} gilt als ${b.kind}${refId ? ` #${refId}` : ''}`);
    return send(res, 201, { ok: true });
  }
  if ((r = p.match(/^\/api\/erp\/sender_aliases\/(\d+)$/)) && m === 'DELETE') {
    const al = get('SELECT * FROM sender_aliases WHERE id = ?', Number(r[1]));
    if (!al) throw httpError(404, 'Zuordnung nicht gefunden');
    run('DELETE FROM sender_aliases WHERE id = ?', al.id);
    logEvent('erp', 'ERP-Simulator', `Absender-Zuordnung gelöscht: ${al.address}`);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/erp/purchase_orders' && m === 'POST') {
    const b = await jsonBody(req);
    const mat = get('SELECT * FROM materials WHERE id = ?', Number(b.material_id));
    if (!mat) throw httpError(400, 'Material unbekannt');
    if (!isIso(b.eta)) throw httpError(400, 'Liefertermin (eta) im Format JJJJ-MM-TT angeben');
    const number = nextNumber('purchase_orders', 'BE-', 4711);
    insert('purchase_orders', { number, supplier_id: mat.supplier_id, material_id: mat.id, qty: num(b.qty, 'Menge', { min: 1 }), ordered_on: today(), eta: b.eta, original_eta: b.eta, status: 'bestellt' });
    return send(res, 201, { number, plan: erpChanged(`Bestellung ${number} angelegt`) });
  }
  if ((r = p.match(/^\/api\/erp\/purchase_orders\/(\d+)$/)) && m === 'PATCH') {
    const b = await jsonBody(req);
    const po = get('SELECT * FROM purchase_orders WHERE id = ?', Number(r[1]));
    if (!po) throw httpError(404, 'Bestellung nicht gefunden');
    const ch = {};
    if (b.eta !== undefined) {
      if (!isIso(b.eta)) throw httpError(400, 'Datum im Format JJJJ-MM-TT angeben');
      ch.eta = b.eta;
      ch.status = b.eta > po.original_eta ? 'verspätet' : 'bestellt';
    }
    if (b.status !== undefined) {
      if (!['bestellt', 'verspätet', 'geliefert'].includes(b.status)) throw httpError(400, 'Ungültiger Status');
      ch.status = b.status;
      if (b.status === 'geliefert' && po.status !== 'geliefert') {
        run('UPDATE materials SET stock = stock + ? WHERE id = ?', po.qty, po.material_id);
      }
    }
    update('purchase_orders', po.id, ch);
    return send(res, 200, { plan: erpChanged(`Bestellung ${po.number}: ${JSON.stringify(ch)}`) });
  }
  if ((r = p.match(/^\/api\/erp\/machines\/(\d+)$/)) && m === 'PATCH') {
    const b = await jsonBody(req);
    const mc = get('SELECT * FROM machines WHERE id = ?', Number(r[1]));
    if (!mc) throw httpError(404, 'Maschine nicht gefunden');
    if (!['betriebsbereit', 'Störung', 'Wartung'].includes(b.status)) throw httpError(400, 'Ungültiger Status');
    if (b.down_until && !isIso(b.down_until)) throw httpError(400, 'Datum im Format JJJJ-MM-TT angeben');
    update('machines', mc.id, { status: b.status, down_until: b.status === 'betriebsbereit' ? null : b.down_until || null });
    return send(res, 200, { plan: erpChanged(`Maschine ${mc.code}: ${b.status}${b.down_until ? ' bis ' + b.down_until : ''}`) });
  }
  if (p === '/api/erp/absences' && m === 'POST') {
    const b = await jsonBody(req);
    const emp = get('SELECT * FROM employees WHERE id = ?', Number(b.employee_id));
    if (!emp) throw httpError(400, 'Mitarbeiter unbekannt');
    if (!isIso(b.date_from) || !isIso(b.date_to) || b.date_to < b.date_from) throw httpError(400, 'Zeitraum ungültig');
    insert('absences', { employee_id: emp.id, date_from: b.date_from, date_to: b.date_to, reason: String(b.reason || 'manuell').slice(0, 100) });
    return send(res, 201, { plan: erpChanged(`Abwesenheit ${emp.name} ${b.date_from} bis ${b.date_to}`) });
  }
  if ((r = p.match(/^\/api\/erp\/absences\/(\d+)$/)) && m === 'DELETE') {
    const a = get('SELECT a.*, e.name FROM absences a JOIN employees e ON e.id = a.employee_id WHERE a.id = ?', Number(r[1]));
    if (!a) throw httpError(404, 'Abwesenheit nicht gefunden');
    run('DELETE FROM absences WHERE id = ?', a.id);
    return send(res, 200, { plan: erpChanged(`Abwesenheit ${a.name} gelöscht`) });
  }
  if (p === '/api/erp/customer_orders' && m === 'POST') {
    const b = await jsonBody(req);
    const prod = get('SELECT * FROM products WHERE id = ?', Number(b.product_id));
    if (!prod) throw httpError(400, 'Produkt unbekannt');
    if (!isIso(b.due_date)) throw httpError(400, 'Liefertermin im Format JJJJ-MM-TT angeben');
    const number = nextNumber('customer_orders', 'KA-', 1001);
    insert('customer_orders', { number, customer_id: prod.customer_id, product_id: prod.id, qty: Math.round(num(b.qty, 'Menge', { min: 1 })), due_date: b.due_date, status: 'offen', priority_boost: 0, created_at: today() });
    return send(res, 201, { number, plan: erpChanged(`Kundenauftrag ${number} angelegt`) });
  }
  if ((r = p.match(/^\/api\/erp\/customer_orders\/(\d+)$/)) && m === 'PATCH') {
    const b = await jsonBody(req);
    const o = get('SELECT * FROM customer_orders WHERE id = ?', Number(r[1]));
    if (!o) throw httpError(404, 'Auftrag nicht gefunden');
    const ch = {};
    if (b.status !== undefined) {
      if (!['offen', 'in Fertigung', 'fertig'].includes(b.status)) throw httpError(400, 'Ungültiger Status');
      ch.status = b.status;
    }
    if (b.qty !== undefined) ch.qty = Math.round(num(b.qty, 'Menge', { min: 1 }));
    if (b.due_date !== undefined) {
      if (!isIso(b.due_date)) throw httpError(400, 'Datum im Format JJJJ-MM-TT angeben');
      ch.due_date = b.due_date;
    }
    if (b.priority_boost !== undefined) ch.priority_boost = b.priority_boost ? 1 : 0;
    update('customer_orders', o.id, ch);
    return send(res, 200, { plan: erpChanged(`Auftrag ${o.number}: ${JSON.stringify(ch)}`) });
  }

  throw httpError(404, 'Nicht gefunden');
}

function serveStatic(req, res, url) {
  let file = decodeURIComponent(url.pathname);
  if (file === '/') file = '/index.html';
  const full = path.normalize(path.join(PUBLIC, file));
  if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Nicht gefunden');
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  });
  fs.createReadStream(full).pipe(res);
}

// Gesprächsgedächtnis je Konto trennen: niemand sieht den Chat einer Kollegin.
function chatId(req, clientId) {
  if (!/^[A-Za-z0-9_-]{8,48}$/.test(String(clientId || ''))) throw httpError(400, 'Ungültige Session-ID');
  return req.user && req.user.id > 0 ? `u${req.user.id}_${clientId}` : clientId;
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const isApi = url.pathname.startsWith('/api/');
    try {
      if (isApi && url.pathname === '/api/health') return send(res, 200, { ok: true, ts: nowTimestamp() });
      const user = identify(req, url);
      if (!user) {
        if (isApi && url.pathname === '/api/login') return await authRoutes(req, res, url);
        if (!isApi && PUBLIC_FILES.has(url.pathname)) return serveStatic(req, res, url);
        // Nach der Anmeldung zurück zur aufgerufenen Seite (nur eigene .html-Seiten, keine fremden Adressen)
        if (!isApi) return redirect(res, /^\/[A-Za-z0-9_-]+\.html$/.test(url.pathname) && url.pathname !== '/index.html' ? `/login.html?next=${encodeURIComponent(url.pathname)}` : '/login.html');
        return send(res, 401, { error: 'Anmeldung erforderlich', login: '/login.html' });
      }
      req.user = user;
      if (!isApi) {
        if (url.pathname === '/login.html' && !user.local) return redirect(res, '/');
        return serveStatic(req, res, url);
      }
      // Schutz gegen Cross-Site-Anfragen: ändernde Anfragen aus dem Browser brauchen diesen Header
      if (user.cookie && !['GET', 'HEAD'].includes(req.method) && req.headers['x-requested-with'] !== 'fetch') {
        throw httpError(403, 'Anfrage abgelehnt (fehlender Sicherheits-Header)');
      }
      const need = requiredRole(req.method, url.pathname);
      if (!hasRole(user, need)) throw httpError(403, `Keine Berechtigung (nötig: ${ROLES[need]})`);
      await actorCtx.run({ id: user.id, name: user.name, role: user.role }, () => route(req, res, url));
      if (!['GET', 'HEAD'].includes(req.method) && !/^\/api\/(assistant|login|logout|me)\b/.test(url.pathname) && !url.pathname.endsWith('/simulate')) markChanged();
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error(err);
      if (!res.headersSent) send(res, status, { error: err.message });
    }
  });
}

// Startzustand: Erstplanung und einige Beispielmails, damit das Dashboard nicht leer ist.
export async function loadStarter() {
  if (!get('SELECT id FROM plan_runs LIMIT 1')) replanAndSuggest('Erstplanung');
  if (!getSetting('starter_loaded', false)) {
    setSetting('starter_loaded', true);
    // Beispielmails ohne KI: Zurücksetzen dauert so nur Sekunden und verbraucht kein KI-Kontingent
    for (const key of STARTER_MAILS) await ingestEmail(buildScenario(key), 'Simulator', { rulesOnly: true });
  }
}
