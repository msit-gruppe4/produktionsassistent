// Benachrichtigungen an n8n (ausgehender Webhook): kritische Aufgaben und Vorschläge, die eine Freigabe brauchen.
// n8n verschickt daraus Mails (z. B. Freigabe per Gmail) und meldet die Entscheidung über die API zurück.
// Ohne N8N_WEBHOOK_URL passiert nichts. Fehler beim Senden werden protokolliert, stoppen aber nie die Verarbeitung.
import { all, get, logEvent } from './db.js';

const APPROVAL_TYPES = ['ersatzmaterial', 'neuer_auftrag', 'auftragsaenderung', 'bestellung'];

function config() {
  return {
    url: process.env.N8N_WEBHOOK_URL || '',
    token: process.env.N8N_WEBHOOK_TOKEN || '',
    appUrl: process.env.APP_PUBLIC_URL || '',
    callbackBase: process.env.APP_INTERNAL_URL || 'http://produktionsassistent:3080',
  };
}

export const sent = []; // für Tests

async function post(payload) {
  const c = config();
  if (!c.url) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(c.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(c.token ? { 'X-Api-Key': c.token } : {}) },
      body: JSON.stringify({ ...payload, app_url: c.appUrl, callback_base: c.callbackBase }),
      signal: ctrl.signal,
    });
    sent.push(payload);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return true;
  } catch (err) {
    logEvent('fehler', 'n8n-Webhook', `Benachrichtigung an n8n fehlgeschlagen: ${err.message}`, { event: payload.event });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function notifyNewTasks(emailId) {
  const tasks = all("SELECT * FROM tasks WHERE email_id = ? AND status = 'offen' AND quadrant = 'Q1'", emailId);
  if (!tasks.length) return;
  const email = get('SELECT id, subject, from_addr, summary FROM emails WHERE id = ?', emailId);
  post({ event: 'kritische_aufgaben', email, tasks: tasks.map((t) => ({ id: t.id, title: t.title, deadline: t.deadline, department: t.department, critical: !!t.critical })) });
}

export function notifySuggestion(id) {
  const s = get('SELECT * FROM suggestions WHERE id = ?', id);
  if (!s || !APPROVAL_TYPES.includes(s.type)) return;
  const action = JSON.parse(s.action_json || '{}');
  post({ event: 'vorschlag', suggestion: { id: s.id, type: s.type, title: s.title, detail: s.detail, requires_approval: !!action.requires_approval } });
}
