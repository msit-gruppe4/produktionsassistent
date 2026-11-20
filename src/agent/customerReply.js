// Antwort eines Kunden auf eine Abweichungsanfrage erkennen (z. B. "Ersatzmaterial S420 freigegeben").
// Der Assistent nimmt dabei nichts selbst an: Er markiert den passenden offenen Vorschlag mit
// "Kunde hat per Mail freigegeben" bzw. "Kunde lehnt ab" und legt eine Aufgabe an. Annehmen muss ein Mensch.
// Absender werden nur über die Mailadresse erkannt (nie über die Unterschrift), damit niemand eine Freigabe fälschen kann.
import { all, get, update, logEvent } from '../db.js';
import { today, nowTimestamp } from '../dates.js';
import { createTask } from '../tasks.js';
import { identifySender } from '../ai/erpContext.js';

const APPROVE = /(freigegeben|freigeben|freigabe\s+(erteilt|erteilen|ist\s+erteilt)|geben\s+(wir\s+)?(das|die|den|hiermit)?\s*\w*\s*frei|einverstanden|genehmig\w*|stimmen\s+\w*\s*zu|zustimmung|akzeptier\w*|dürfen\s+(sie\s+)?\w*\s*einsetzen|können\s+(sie\s+)?\w*\s*einsetzen|wählen\s+sie\s+(alternativ\s+)?die\s+fertigung|approved?|we\s+agree|go\s+ahead)/i;
const REJECT = /(nicht\s+freigegeben|keine\s+freigabe|lehnen\s+\w*\s*ab|abgelehnt|nicht\s+einverstanden|nicht\s+zulässig|nicht\s+akzeptier\w*|not\s+approved|reject\w*|nicht\s+einsetzen)/i;
const MATERIAL_WORD = /(ersatz|alternativ|werkstoff|material|abweichung|s420|hx420|dc05|substitut)/i;

function textOf(email) {
  return `${email.subject || ''}\n${email.body || ''}`;
}

// Erwähnt die Mail ein anderes Material als das vorgeschlagene Ersatzmaterial? Dann nicht zuordnen.
function mentionsOtherSubstitute(text, sub) {
  const codes = all('SELECT code, name FROM materials').filter((m) => m.code !== sub.code);
  const mentions = (m) => new RegExp(`\\b${m.code.split('-')[0]}\\b`, 'i').test(text);
  const ownMentioned = new RegExp(`\\b${sub.code.split('-')[0]}\\b`, 'i').test(text) || text.toLowerCase().includes(String(sub.name).split(',')[0].toLowerCase());
  return !ownMentioned && codes.some((m) => mentions(m) && /(statt|anstelle|ersatz|alternativ)/i.test(text));
}

/** Prüft eine eingegangene Mail auf Kundenfreigabe oder -ablehnung. Gibt Meldungen für den Ablauf zurück. */
export function handleCustomerReply(email) {
  const text = textOf(email);
  if (!MATERIAL_WORD.test(text)) return [];
  const rejected = REJECT.test(text);
  const approved = !rejected && APPROVE.test(text);
  if (!approved && !rejected) return [];
  const sender = identifySender(email.from_addr, { suppliers: all('SELECT * FROM suppliers'), customers: all('SELECT * FROM customers') });
  if (sender.type !== 'Kunde') return []; // nur echte Kundenadressen dürfen freigeben

  // Offene Ersatzmaterial-Vorschläge zu Aufträgen genau dieses Kunden, die eine Kundenfreigabe brauchen
  const open = all("SELECT * FROM suggestions WHERE status = 'offen' AND type = 'ersatzmaterial'")
    .map((s) => ({ ...s, action: JSON.parse(s.action_json || '{}') }))
    .filter((s) => s.action.requires_approval)
    .map((s) => ({ ...s, order: get('SELECT * FROM customer_orders WHERE id = ?', s.action.order_id), sub: get('SELECT * FROM materials WHERE id = ?', s.action.substitute_id) }))
    .filter((s) => s.order && s.order.customer_id === sender.customer.id && s.sub);
  if (!open.length) return [`Kundenantwort zum Ersatzmaterial erkannt, aber für ${sender.customer.name} ist kein Ersatzmaterial-Vorschlag offen.`];

  // Zuordnung: genannte Auftragsnummer, sonst der einzige offene Vorschlag dieses Kunden
  const numbers = (text.match(/\bKA-\d{3,6}\b/gi) || []).map((x) => x.toUpperCase());
  let matches = numbers.length ? open.filter((s) => numbers.includes(s.order.number)) : open.length === 1 ? open : [];
  matches = matches.filter((s) => !mentionsOtherSubstitute(text, s.sub));
  if (!matches.length) {
    createTask({ email_id: email.id, title: `Antwort von ${sender.customer.name} zum Ersatzmaterial zuordnen`, description: 'Die Mail enthält eine Freigabe oder Ablehnung, lässt sich aber keinem offenen Vorschlag eindeutig zuordnen (Auftragsnummer fehlt oder mehrere Vorschläge offen).', deadline: today(), urgent: true, important: true, critical: false, department: 'Vertrieb' });
    return [`Kundenantwort zum Ersatzmaterial erkannt, aber nicht eindeutig zuzuordnen. Aufgabe zur Prüfung angelegt.`];
  }

  const verdict = rejected ? 'abgelehnt' : 'freigegeben';
  const log = [];
  for (const s of matches) {
    update('suggestions', s.id, { customer_reply: JSON.stringify({ verdict, email_id: email.id, ts: nowTimestamp(), customer: sender.customer.name }) });
    logEvent('kundeninfo', 'Kundenantwort', `${sender.customer.name} hat das Ersatzmaterial ${s.sub.code} für ${s.order.number} per Mail #${email.id} ${verdict}.`, { suggestion_id: s.id, email_id: email.id });
    createTask({
      email_id: email.id,
      title: verdict === 'freigegeben' ? `Kundenfreigabe liegt vor: Vorschlag „${s.title}“ jetzt entscheiden` : `Kunde lehnt Ersatzmaterial ab: Vorschlag „${s.title}“ ablehnen und Alternative prüfen`,
      description: `${sender.customer.name} hat per Mail #${email.id} ${verdict}. Der Vorschlag ist noch offen und muss im Cockpit angenommen bzw. abgelehnt werden.`,
      deadline: today(), urgent: true, important: true, critical: false, department: 'Disposition',
    });
    log.push(`Kundenantwort zugeordnet: ${sender.customer.name} hat ${s.sub.code} statt ${get('SELECT code FROM materials WHERE id = ?', s.action.material_id).code} für ${s.order.number} ${verdict}. Der Vorschlag bleibt offen, bis ein Mensch entscheidet.`);
  }
  return log;
}
