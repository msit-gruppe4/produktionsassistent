// Postfach im ERP ohne Google-Zugang für das Team:
// 1. Spiegel: n8n (Workflow 6) liefert Mails an die Plus-Adressen (+freigabe, +alarm, +briefing) ins ERP.
// 2. Testmail senden: Mitarbeitende schicken im ERP eine echte Mail als Kunde oder Lieferant (Plus-Adresse)
//    an das Eingangspostfach; n8n (Workflow 7) verschickt sie über Gmail.
// Der Assistent kennt keine Google-Zugangsdaten. Angezeigt werden ausschließlich Plus-Adressen des Projektpostfachs.
import { all, get, insert, run, logEvent } from './db.js';
import { nowTimestamp, today, addDays } from './dates.js';
import { replyTo } from './customerNotice.js';

const httpErr = (status, msg) => Object.assign(new Error(msg), { status });
export const addrOf = (s) => (String(s || '').match(/<([^>]+)>/)?.[1] || String(s || '')).trim().toLowerCase();
export function baseOf(addr) {
  const m = addrOf(addr).match(/^([^+@\s]+)\+[a-z0-9._-]+@([a-z0-9.-]+)$/i);
  return m ? `${m[1]}@${m[2]}` : null;
}
const projectBase = () => baseOf(replyTo());
/** Gehört die Adresse zum Projektpostfach und hat einen Plus-Zusatz? Nur solche Mails zeigt das ERP. */
export function isProjectPlus(addr) {
  const b = projectBase();
  return !!b && baseOf(addr) === b;
}
const KIND = { freigabe: 'Freigabe', alarm: 'Alarm', briefing: 'Briefing', produktion: 'Eingang' };
const tagOf = (addr) => addrOf(addr).match(/\+([^@]+)@/)?.[1] || '';
const stripLinks = (t) => String(t || '').replace(/https?:\/\/\S+/g, '[Link entfernt]');
const text = (v) => (v && typeof v === 'object' ? v.text || '' : String(v || ''));

export function mirrorMails(list) {
  let added = 0; let skipped = 0;
  for (const m of Array.isArray(list) ? list : [list]) {
    const to = text(m?.to); const from = text(m?.from);
    const tos = to.split(',').map((x) => x.trim()).filter(Boolean);
    const plusTo = tos.find(isProjectPlus);
    const id = String(m?.message_id || m?.id || '');
    if (!id || (!plusTo && !isProjectPlus(from))) { skipped++; continue; }
    const when = m.date ? new Date(m.date) : null;
    // Zeit in deutscher Ortszeit speichern (Gmail liefert UTC)
    const local = when && !Number.isNaN(+when) ? when.toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).slice(0, 19) : null;
    const known = get('SELECT id, sent_at FROM mirror_mails WHERE message_id = ?', id);
    if (known) { if (local && known.sent_at !== local) run('UPDATE mirror_mails SET sent_at = ? WHERE id = ?', local, known.id); continue; }
    insert('mirror_mails', {
      message_id: id.slice(0, 200), from_addr: from.slice(0, 200), to_addr: to.slice(0, 300), subject: String(m.subject || '').slice(0, 300),
      body: stripLinks(m.text || m.snippet || '').slice(0, 8000),
      sent_at: local || nowTimestamp(),
      kind: KIND[tagOf(plusTo || '')] || (isProjectPlus(from) ? 'Absender-Test' : 'Sonstige'), created_at: nowTimestamp(),
    });
    added++;
  }
  run('DELETE FROM mirror_mails WHERE substr(sent_at, 1, 10) < ?', addDays(today(), -30));
  return { added, skipped };
}

export function listMirror(kind = '') {
  return kind
    ? all('SELECT * FROM mirror_mails WHERE kind = ? ORDER BY sent_at DESC LIMIT 200', kind)
    : all('SELECT * FROM mirror_mails ORDER BY sent_at DESC LIMIT 200');
}

export function senderOptions() {
  return all(`SELECT a.id, a.address, a.kind, COALESCE(s.name, c.name, 'Musterwerk intern') AS name
              FROM sender_aliases a LEFT JOIN suppliers s ON a.kind = 'lieferant' AND s.id = a.ref_id
              LEFT JOIN customers c ON a.kind = 'kunde' AND c.id = a.ref_id ORDER BY a.kind, name`)
    .filter((a) => isProjectPlus(a.address));
}

const encWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf-8').toString('base64')}?=`);
/** Fertige Mail im RFC-822-Format, base64url-kodiert, wie sie die Gmail-API zum Senden erwartet. */
export function buildRaw({ from, fromName, to, subject, body }) {
  const lines = [
    `From: ${fromName ? `${encWord(fromName)} <${from}>` : from}`, `To: ${to}`, `Subject: ${encWord(subject)}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(body, 'utf-8').toString('base64').replace(/.{76}/g, '$&\r\n'),
  ];
  return Buffer.from(lines.join('\r\n'), 'utf-8').toString('base64url');
}

export function sendUrl() {
  if (process.env.N8N_SEND_URL) return process.env.N8N_SEND_URL;
  return process.env.N8N_WEBHOOK_URL ? `${process.env.N8N_WEBHOOK_URL}-senden` : '';
}

export async function sendAs({ alias_id, subject, body } = {}, actorName = '') {
  const a = senderOptions().find((x) => x.id === Number(alias_id));
  if (!a) throw httpErr(400, 'Absender unbekannt (nur Plus-Adressen aus der Absender-Zuordnung)');
  const to = replyTo();
  if (!isProjectPlus(to)) throw httpErr(409, 'Antwortadresse (Eingangspostfach) ist nicht eingestellt');
  const subj = String(subject || '').trim().slice(0, 200);
  const txt = String(body || '').trim().slice(0, 5000);
  if (!subj || !txt) throw httpErr(400, 'Betreff und Text sind Pflicht');
  const url = sendUrl();
  if (!url) throw httpErr(409, 'n8n ist nicht angebunden (N8N_WEBHOOK_URL fehlt)');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(process.env.N8N_WEBHOOK_TOKEN ? { 'X-Api-Key': process.env.N8N_WEBHOOK_TOKEN } : {}) },
      body: JSON.stringify({ raw: buildRaw({ from: a.address, fromName: a.name, to, subject: subj, body: txt }), from: a.address, to, subject: subj }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`n8n antwortet mit HTTP ${res.status}`);
  } catch (err) {
    logEvent('fehler', 'Postfach', `Testmail als ${a.name} konnte nicht verschickt werden: ${err.name === 'AbortError' ? 'Zeitüberschreitung' : err.message}`);
    throw httpErr(502, `Versand über n8n fehlgeschlagen: ${err.name === 'AbortError' ? 'Zeitüberschreitung' : err.message}`);
  } finally { clearTimeout(timer); }
  logEvent('mail', 'Postfach', `Testmail als ${a.name} über Gmail verschickt: "${subj}"${actorName ? ` (ausgelöst von ${actorName})` : ''}. n8n holt sie in etwa einer Minute ab.`);
  return { ok: true, from: a.address, name: a.name, to };
}
