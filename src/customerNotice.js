// Kundennachricht bei Terminrisiko: Der Assistent bereitet einen Entwurf vor, ein Mensch prüft, ändert und
// verschickt ihn selbst (z. B. aus dem eigenen Mailprogramm). Der Assistent versendet nichts.
// "Als gesendet vermerken" hält fest, wer den Kunden wann mit welchem Termin informiert hat.
import { all, get, insert, update, logEvent } from './db.js';
import { today, formatDe, addWorkdays, addDays, isWorkday, nowTimestamp } from './dates.js';
import { currentActor } from './actor.js';
import { getSetting } from './db.js';

const err = (status, msg) => Object.assign(new Error(msg), { status });
const RISK = ['verspätet', 'blockiert', 'nicht einplanbar'];
const longDate = (iso) => formatDe(iso).replace(/^(\w\w) /, (m, wd) => `${{ Mo: 'Montag', Di: 'Dienstag', Mi: 'Mittwoch', Do: 'Donnerstag', Fr: 'Freitag', Sa: 'Samstag', So: 'Sonntag' }[wd] || wd}, `);

function loadOrder(number) {
  const o = get(`SELECT o.*, c.name AS customer_name, c.email AS customer_email, c.priority AS customer_priority, c.code AS customer_code,
                        p.code AS product_code, p.name AS product_name, p.machine_type
                 FROM customer_orders o JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id WHERE o.number = ?`, number);
  if (!o) throw err(404, `Auftrag ${number} nicht gefunden`);
  return o;
}

// n Arbeitstage zurückrechnen (für die Informationsfrist aus dem Handbuch)
function workdaysBefore(iso, n) {
  let d = iso;
  for (let i = 0; i < n;) {
    d = addDays(d, -1);
    if (isWorkday(d)) i++;
  }
  return d;
}

// Ursache so formulieren, wie man sie einem Kunden schreibt (ohne interne Details wie Lieferantennamen oder Bestände)
function reasonText(o) {
  const note = String(o.plan_note || '');
  const machineDown = get("SELECT code FROM machines WHERE type = ? AND status != 'betriebsbereit' LIMIT 1", o.machine_type);
  if (/material/i.test(note)) return 'einer verspäteten Vormateriallieferung unseres Lieferanten';
  if (machineDown) return 'eines ungeplanten Anlagenstillstands in unserer Fertigung';
  if (/kapazität/i.test(note)) return 'eines Kapazitätsengpasses in unserer Fertigung';
  return 'einer Verzögerung in unserer Fertigung';
}

export function replyTo() {
  return String(getSetting('reply_address', process.env.REPLY_ADDRESS || '') || '').trim();
}

export function listNotices(orderId) {
  return all('SELECT * FROM customer_notices WHERE order_id = ? ORDER BY id DESC', orderId);
}

/** Wurde der Kunde zum aktuellen Planstand schon informiert? */
export function noticeCovers(orderId, state, end) {
  const n = get('SELECT * FROM customer_notices WHERE order_id = ? ORDER BY id DESC LIMIT 1', orderId);
  return !!n && n.plan_state === state && (n.promised_date || null) === (end || null);
}

export function noticeStatus(o) {
  const notices = listNotices(o.id);
  const last = notices[0] || null;
  const atRisk = o.status !== 'fertig' && RISK.includes(o.plan_state);
  // Handbuch: A-Kunden spätestens 2 Arbeitstage vor dem Liefertermin informieren, B und C 1 Arbeitstag
  const lead = o.customer_priority === 'A' ? 2 : 1;
  const informBy = workdaysBefore(o.due_date, lead);
  const current = !!last && last.plan_state === o.plan_state && (last.promised_date || null) === (o.plan_state === 'verspätet' ? o.planned_end || null : null);
  return {
    at_risk: atRisk, notices, last, informed: !!last, current,
    needed: atRisk && !current,
    inform_by: informBy, lead_days: lead, overdue: atRisk && !current && informBy < today(),
    changed_since: atRisk && !!last && !current,
  };
}

/** Entwurf der Nachricht an den Kunden. Reiner Textbaustein aus ERP- und Plandaten, nichts wird gesendet. */
export function draftNotice(number) {
  const o = loadOrder(number);
  const st = noticeStatus(o);
  const late = o.plan_state === 'verspätet' && o.planned_end;
  const qty = Number(o.qty).toLocaleString('de-DE');
  const sender = currentActor();
  const followUp = addWorkdays(today(), 1);
  // Offene Lösungsvorschläge, die der Kunde freigeben müsste (Ersatzmaterial mit Abweichungsfreigabe)
  const subs = all("SELECT * FROM suggestions WHERE status = 'offen' AND type = 'ersatzmaterial'").map((s) => ({ ...s, action: JSON.parse(s.action_json || '{}') }))
    .filter((s) => s.action.order_id === o.id && s.action.requires_approval);
  const subMat = subs[0] ? get('SELECT name FROM materials WHERE id = ?', subs[0].action.substitute_id) : null;

  const lines = [
    'Sehr geehrte Damen und Herren,',
    '',
    `zu Ihrem Auftrag ${o.number} über ${qty} Stück ${o.product_code} ${o.product_name} müssen wir Sie leider über eine Terminabweichung informieren.`,
    '',
    late
      ? `Aufgrund ${reasonText(o)} können wir den vereinbarten Liefertermin ${longDate(o.due_date)} nicht halten. Nach aktuellem Planungsstand ist die Ware am ${longDate(o.planned_end)} fertiggestellt und versandbereit.`
      : `Aufgrund ${reasonText(o)} ist der vereinbarte Liefertermin ${longDate(o.due_date)} gefährdet. Einen verbindlichen neuen Termin können wir Ihnen im Moment noch nicht nennen. Wir melden uns bis ${longDate(followUp)} mit einem verbindlichen Termin bei Ihnen.`,
    '',
    'Um die Auswirkungen für Sie so gering wie möglich zu halten, bieten wir Ihnen an:',
    // Bewusst ohne Kosten- oder Mengenzusage: Das entscheidet der Mensch, der die Nachricht verschickt.
    '- eine Teillieferung, sobald eine erste Teilmenge fertiggestellt ist,',
    '- Expressversand, sobald die Ware fertiggestellt ist' + (subMat ? ',' : '.'),
    ...(subMat ? [`- alternativ die Fertigung aus dem gleichwertigen bzw. höherfesten Werkstoff ${subMat.name}. Damit könnten wir den ursprünglichen Termin voraussichtlich halten. Dafür benötigen wir Ihre Abweichungsfreigabe.`] : []),
    '',
    'Bitte teilen Sie uns mit, welche Lösung für Sie am besten passt und welche Mindestmenge Sie zu welchem Termin benötigen.',
    '',
    'Wir bedauern die Unannehmlichkeiten und halten Sie über jede Änderung auf dem Laufenden.',
    '',
    'Mit freundlichen Grüßen',
    sender || '[Name]',
    'Vertriebsinnendienst',
    'Musterwerk Metall GmbH',
    // Damit die Antwort des Kunden beim Assistenten ankommt (Postfach, das n8n abruft)
    ...(replyTo() ? ['', `Bitte antworten Sie an: ${replyTo()}`] : []),
  ];
  return {
    order: { id: o.id, number: o.number, plan_state: o.plan_state, due_date: o.due_date, planned_end: o.planned_end, customer_name: o.customer_name, customer_priority: o.customer_priority },
    to: o.customer_email,
    subject: late ? `Terminänderung zu Ihrem Auftrag ${o.number} (${o.product_code} ${o.product_name})` : `Terminrisiko zu Ihrem Auftrag ${o.number} (${o.product_code} ${o.product_name})`,
    body: lines.join('\n'),
    promised_date: late ? o.planned_end : null,
    status: st,
  };
}

/** Festhalten, dass ein Mensch die Nachricht verschickt hat. Schließt die zugehörige Aufgabe und den Vorschlag. */
export function markNoticeSent(number, { subject, body } = {}) {
  const o = loadOrder(number);
  const d = draftNotice(number);
  const text = String(body || d.body).slice(0, 8000);
  const subj = String(subject || d.subject).slice(0, 200);
  const who = currentActor();
  const id = insert('customer_notices', {
    order_id: o.id, created_at: nowTimestamp(), sent_by: who, to_addr: o.customer_email, subject: subj, body: text,
    promised_date: o.plan_state === 'verspätet' ? o.planned_end || null : null, plan_state: o.plan_state, due_date: o.due_date,
  });
  logEvent('kundeninfo', 'Benutzer', `Kunde ${o.customer_name} zu ${o.number} informiert${o.plan_state === 'verspätet' && o.planned_end ? ` (neuer Termin ${formatDe(o.planned_end)})` : ' (Termin gefährdet, noch offen)'}. Nachricht manuell versendet.`, { order: o.number, notice_id: id });
  // Offene Aufgabe und offenen Vorschlag "Kunde informieren" zu diesem Auftrag abschließen
  for (const t of all("SELECT id FROM tasks WHERE status = 'offen' AND title LIKE ? AND title LIKE '%informieren%'", `%${o.number}%`)) {
    update('tasks', t.id, { status: 'erledigt', done_by: who, done_at: nowTimestamp() });
  }
  for (const s of all("SELECT id FROM suggestions WHERE status = 'offen' AND type = 'kundeninfo' AND title LIKE ?", `%${o.number}%`)) {
    update('suggestions', s.id, { status: 'angenommen', decided_at: nowTimestamp(), decided_by: who });
  }
  return { ok: true, id };
}
