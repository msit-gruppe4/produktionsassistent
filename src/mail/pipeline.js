// Verarbeitungskette für eingehende Mails: speichern -> analysieren -> Aufgaben -> Ereignisse -> Planung.
import crypto from 'node:crypto';
import { get, all, insert, update, run, logEvent, getSetting } from '../db.js';
import { nowTimestamp } from '../dates.js';
import { analyzeEmail } from '../ai/analyze.js';
import { notifyNewTasks } from '../notify.js';
import { createTask } from '../tasks.js';
import { handleEvents } from '../agent/reactions.js';
import { asSystem } from '../actor.js';
import { identifySender } from '../ai/erpContext.js';
import { handleCustomerReply } from '../agent/customerReply.js';
import { applyGuard } from '../agent/guard.js';

// Mails nacheinander verarbeiten (Reihenfolge bleibt erhalten, keine parallelen Planungsläufe)
let queue = Promise.resolve();
function enqueue(fn) {
  // Die Analyse selbst läuft ohne Benutzerkontext: sie ist eine Systemhandlung, keine Entscheidung eines Menschen
  const task = () => asSystem(fn);
  const p = queue.then(task, task);
  queue = p.catch(() => {});
  return p;
}

// Absender kann je nach Quelle Text oder Objekt sein (z. B. n8n: { text, value: [{ address, name }] })
function addrText(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (v.text) return String(v.text);
  if (Array.isArray(v.value) && v.value[0]) return v.value[0].name ? `${v.value[0].name} <${v.value[0].address}>` : String(v.value[0].address);
  if (v.address) return String(v.address);
  return '';
}

/** opts.rulesOnly: Mail ohne KI analysieren (Beispielmails der Demo). */
export function ingestEmail(raw, source = 'api', opts = {}) {
  const from_addr = addrText(raw.from || raw.from_addr).trim();
  raw = { ...raw, to: addrText(raw.to) || null };
  const subject = String(raw.subject || '(ohne Betreff)').trim();
  const body = String(raw.body || raw.text || '').trim();
  if (!from_addr || !body) throw Object.assign(new Error('Absender und Text sind Pflichtfelder'), { status: 400 });
  let received_at = nowTimestamp();
  if (raw.date) {
    const d = new Date(raw.date);
    if (!Number.isNaN(d.getTime())) {
      const p = (n) => String(n).padStart(2, '0');
      received_at = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
  }
  const message_id = String(raw.message_id || raw.messageId || '') || 'gen-' + crypto.createHash('sha1').update(`${from_addr}|${subject}|${body}`).digest('hex').slice(0, 16);
  const existing = get('SELECT id FROM emails WHERE message_id = ?', message_id);
  if (existing) return enqueue(async () => ({ id: existing.id, duplicate: true }));
  const id = insert('emails', { message_id, from_addr, to_addr: raw.to || null, subject, body: body.slice(0, 20000), received_at, source, status: 'neu' });
  logEvent('mail', source, `Mail eingegangen: "${subject}" von ${from_addr}`, { email_id: id });
  return enqueue(() => processEmail(id, { rulesOnly: !!opts.rulesOnly }));
}

export function reanalyzeEmail(id) {
  if (!get('SELECT id FROM emails WHERE id = ?', id)) throw Object.assign(new Error('Mail nicht gefunden'), { status: 404 });
  return enqueue(() => processEmail(id, { reanalyze: true }));
}

async function processEmail(id, { reanalyze = false, rulesOnly = false } = {}) {
  const email = get('SELECT * FROM emails WHERE id = ?', id);
  let res;
  try {
    res = await analyzeEmail(email, { rulesOnly });
  } catch (err) {
    update('emails', id, { status: 'fehler', summary: `Analyse fehlgeschlagen: ${err.message}` });
    logEvent('fehler', 'KI-Assistent', `Analyse von Mail #${id} fehlgeschlagen: ${err.message}`);
    return { id, error: err.message };
  }
  const { analysis, mode: usedMode, trace, sanitized } = res;

  // Schutz gegen Manipulation in zwei Schichten (feste Regel ODER KI-Prüfung), siehe src/agent/guard.js.
  // Bei Verdacht wird nichts ins ERP übernommen, es entsteht nur eine Aufgabe für die IT.
  applyGuard(email, analysis);

  if (reanalyze) run("DELETE FROM tasks WHERE email_id = ? AND status = 'offen'", id);
  for (const t of analysis.tasks) createTask({ ...t, email_id: id });

  // Unsichere Ergebnisse (niedrige Konfidenz) prüft ein Mensch, bevor etwas ins ERP übernommen wird (Eskalation)
  const threshold = Number(getSetting('confidence_threshold', 0.6));
  const lowConfidence = analysis.confidence < threshold;
  if (lowConfidence) {
    createTask({ email_id: id, title: `KI unsicher (${Math.round(analysis.confidence * 100)} %): Mail prüfen`, description: `Die Analyse liegt unter der Konfidenzschwelle von ${Math.round(threshold * 100)} %. Erkannte Ereignisse wurden nur als Vorschlag angelegt.`, deadline: null, urgent: false, important: analysis.events.length > 0, critical: false, department: 'Allgemein' });
  }

  // Ereignisse nur beim ersten Durchlauf anwenden (sonst würde z. B. eine Abwesenheit doppelt eingetragen)
  // Bei der Neuanalyse nur Auftragsänderungen erneut auswerten: Die werden ohnehin nur Vorschläge (gleiche Vorschläge
  // werden nicht doppelt angelegt). Fakten wie Abwesenheiten würden sonst doppelt eingetragen.
  const reaction = reanalyze
    ? (() => {
        const orderEvents = analysis.events.filter((e) => e.type === 'auftragsaenderung');
        const r = orderEvents.length ? handleEvents(orderEvents, email) : { log: [], changed: false };
        r.log.unshift('Neuanalyse: Fakten (Liefertermin, Störung, Abwesenheit) wurden nicht erneut angewendet.');
        return r;
      })()
    : handleEvents(analysis.events, email, { forceSuggest: lowConfidence });

  // Antwort eines Kunden auf eine Abweichungsanfrage (Ersatzmaterial freigegeben oder abgelehnt)
  // Läuft unabhängig von der Konfidenz: Es wird nur markiert, nie etwas angenommen oder geändert
  const replyLog = handleCustomerReply(email);
  reaction.log.push(...replyLog);

  update('emails', id, {
    status: 'analysiert', analysis_mode: usedMode, summary: analysis.summary, category: analysis.category, confidence: analysis.confidence,
    analysis_json: JSON.stringify({ ...analysis, reaction: reaction.log, trace, sanitized }),
  });
  logEvent('analyse', usedMode, `Mail #${id} analysiert: ${analysis.category}, Konfidenz ${Math.round(analysis.confidence * 100)} %, ${analysis.tasks.length} Aufgabe(n), ${analysis.events.length} Ereignis(se).`, { email_id: id });
  notifyNewTasks(id);
  return { id, mode: usedMode, analysis, reaction };
}

export function listEmails() {
  return all('SELECT id, from_addr, subject, received_at, source, status, analysis_mode, summary, category, confidence, feedback FROM emails ORDER BY id DESC');
}

export function getEmail(id) {
  const e = get('SELECT * FROM emails WHERE id = ?', id);
  if (!e) throw Object.assign(new Error('Mail nicht gefunden'), { status: 404 });
  return {
    ...e,
    analysis: e.analysis_json ? JSON.parse(e.analysis_json) : null,
    tasks: all('SELECT * FROM tasks WHERE email_id = ? ORDER BY score DESC', id),
    suggestions: all('SELECT * FROM suggestions WHERE email_id = ? ORDER BY id DESC', id),
    // Vorschläge, zu denen diese Mail eine Kundenantwort (Freigabe/Ablehnung) ist
    replied: all("SELECT id, title, status, customer_reply FROM suggestions WHERE customer_reply LIKE ? ORDER BY id DESC", `%"email_id":${id},%`).map((x) => ({ ...x, customer_reply: JSON.parse(x.customer_reply) })),
    // Planungslauf, den diese Mail ausgelöst hat (mit den Änderungen gegenüber vorher)
    plan_run: (() => {
      const r = get('SELECT * FROM plan_runs WHERE trigger LIKE ? ORDER BY id DESC LIMIT 1', `Mail #${id}:%`);
      return r ? { created_at: r.created_at, trigger: r.trigger, summary: JSON.parse(r.summary) } : null;
    })(),
    sender: (() => { const s = identifySender(e.from_addr, { suppliers: all('SELECT * FROM suppliers'), customers: all('SELECT * FROM customers') }); return { type: s.type, name: s.supplier?.name || s.customer?.name || null, alias: !!s.alias }; })(),
    threshold: Number(getSetting('confidence_threshold', 0.6)),
  };
}

export function waitForQueue() {
  return queue;
}
