// Vorschläge (Human in the Loop): Das System schlägt vor, ein Mensch entscheidet.
// Erst beim Annehmen wird das ERP verändert und neu geplant.
import { all, get, insert, update, logEvent, transaction } from './db.js';
import { nowTimestamp, today } from './dates.js';
import { createTask } from './tasks.js';
import { runPlanning } from './planning/planner.js';
import { buildPlanSuggestions } from './planning/alternatives.js';
import { applyEvent } from './agent/reactions.js';
import { notifySuggestion } from './notify.js';
import { currentActor } from './actor.js';
import { cleanChanges } from './planning/whatif.js';
import { noticeCovers } from './customerNotice.js';

// Nächste freie Belegnummer, z. B. BE-4717
export function nextNumber(table, prefix, first) {
  const nums = all(`SELECT number FROM ${table}`).map((r) => Number(String(r.number).replace(prefix, ''))).filter(Number.isFinite);
  return `${prefix}${Math.max(first - 1, ...nums) + 1}`;
}

export function addSuggestion({ email_id = null, type, title, detail, action }) {
  const dedupe = action?.dedupe;
  if (dedupe) {
    const open = all("SELECT id, action_json FROM suggestions WHERE status = 'offen'");
    const dup = open.find((s) => JSON.parse(s.action_json || '{}').dedupe === dedupe);
    if (dup) {
      // Gleicher Vorschlag existiert schon: Text an den aktuellen Planstand anpassen
      update('suggestions', dup.id, { title, detail, action_json: JSON.stringify(action) });
      return null;
    }
  }
  const id = insert('suggestions', { created_at: nowTimestamp(), email_id, type, title, detail, action_json: JSON.stringify(action || {}), status: 'offen' });
  notifySuggestion(id);
  return id;
}

export function listSuggestions(status = 'offen') {
  const rows = status === 'alle'
    ? all('SELECT * FROM suggestions ORDER BY id DESC')
    : all('SELECT * FROM suggestions WHERE status = ? ORDER BY id DESC', status);
  return rows.map((r) => ({ ...r, action: JSON.parse(r.action_json || '{}'), customer_reply: r.customer_reply ? JSON.parse(r.customer_reply) : null }));
}

// Plant neu, legt neue Vorschläge an und erklärt Vorschläge für hinfällig, deren Problem gelöst ist.
export function replanAndSuggest(trigger, email_id = null) {
  const result = runPlanning(trigger);
  // Wurde der Kunde zum aktuellen Planstand schon informiert, wird "Kunde informieren" nicht erneut vorgeschlagen
  const fresh = buildPlanSuggestions(result).filter((s) => {
    if (s.type !== 'kundeninfo') return true;
    const orderId = Number(String(s.action?.dedupe || '').split(':')[1]);
    const res = result.orders.find((o) => o.order_id === orderId);
    return !(res && noticeCovers(orderId, res.state, res.state === 'verspätet' ? res.end : null));
  });
  const freshKeys = new Set(fresh.map((s) => s.action.dedupe));
  // Offene Planungsvorschläge, die nicht mehr erzeugt werden, sind hinfällig
  for (const s of listSuggestions('offen')) {
    // Vorschläge aus dem Assistent-Chat hat ein Mensch angefragt: nicht automatisch verwerfen
    if (['ersatzmaterial', 'bestellung', 'alternativprodukt', 'kundeninfo'].includes(s.type) && s.action.source !== 'chat' && !freshKeys.has(s.action.dedupe)) {
      update('suggestions', s.id, { status: 'hinfällig', decided_at: nowTimestamp() });
    }
  }
  let created = 0;
  for (const s of fresh) if (addSuggestion({ ...s, email_id })) created++;
  logEvent('planung', 'Planer', `Neu geplant (${trigger}): ${result.summary.on_time} pünktlich, ${result.summary.late} verspätet, ${result.summary.blocked} blockiert. ${created} neue Vorschläge.`, result.summary);
  return { result, created };
}

// Im Team kann eine Kollegin schneller gewesen sein: klar sagen, wer schon entschieden hat.
function notOpen(s) {
  const who = s.decided_by ? ` von ${s.decided_by}` : '';
  const when = s.decided_at ? ` am ${s.decided_at.slice(8, 10)}.${s.decided_at.slice(5, 7)}. um ${s.decided_at.slice(11, 16)}` : '';
  const msg = s.status === 'hinfällig' ? 'Vorschlag ist hinfällig (Problem inzwischen gelöst)' : `Vorschlag wurde bereits${who}${when} ${s.status}`;
  return Object.assign(new Error(msg), { status: 409 });
}

export function rejectSuggestion(id) {
  const s = get('SELECT * FROM suggestions WHERE id = ?', id);
  if (!s) throw Object.assign(new Error('Vorschlag nicht gefunden'), { status: 404 });
  if (s.status !== 'offen') throw notOpen(s);
  update('suggestions', id, { status: 'abgelehnt', decided_at: nowTimestamp(), decided_by: currentActor() });
  logEvent('entscheidung', 'Benutzer', `Vorschlag abgelehnt: ${s.title}`);
  return { ok: true };
}

// Welche Werte darf ein Mensch vor dem Annehmen anpassen?
const fmtVal = (k, v) => (k === 'qty' ? Number(v).toLocaleString('de-DE') : `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)}`);
const LABEL = { qty: 'Menge', due_date: 'Termin', eta: 'Liefertermin' };
function applyOverrides(a, raw) {
  if (!raw || !Object.keys(raw).length) return [];
  const target = a.kind === 'update_order' ? a.changes : a;
  const allowed = a.kind === 'update_order' ? Object.keys(a.changes || {}) : a.kind === 'create_order' ? ['qty', 'due_date'] : a.kind === 'purchase' ? ['qty', 'eta'] : [];
  if (!allowed.length) throw Object.assign(new Error('Dieser Vorschlag lässt sich nicht anpassen'), { status: 400 });
  const ch = cleanChanges(raw, allowed);
  const notes = [];
  for (const [k, v] of Object.entries(ch)) {
    if (target[k] === v) continue;
    notes.push(`${LABEL[k]} ${fmtVal(k, v)} statt ${fmtVal(k, target[k])}`);
    target[k] = v;
  }
  return notes;
}

/** overrides: vom Menschen angepasste Werte (z. B. { qty: 3500 }), nur für Mengen und Termine des Vorschlags. */
export function acceptSuggestion(id, overrides = null) {
  const s = get('SELECT * FROM suggestions WHERE id = ?', id);
  if (!s) throw Object.assign(new Error('Vorschlag nicht gefunden'), { status: 404 });
  if (s.status !== 'offen') throw notOpen(s);
  const a = JSON.parse(s.action_json || '{}');
  const adjusted = applyOverrides(a, overrides);
  let replan = true;
  transaction(() => {
    switch (a.kind) {
      case 'override':
        insert('order_material_overrides', { order_id: a.order_id, material_id: a.material_id, substitute_id: a.substitute_id, created_at: nowTimestamp() });
        // Hat der Kunde schon per Mail freigegeben, muss die Freigabe nicht mehr eingeholt werden
        if (a.requires_approval && JSON.parse(s.customer_reply || 'null')?.verdict !== 'freigegeben') {
          const o = get('SELECT o.number, c.name FROM customer_orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?', a.order_id);
          createTask({ email_id: s.email_id, title: `Abweichungsfreigabe für ${o.number} bei ${o.name} einholen`, description: s.title, deadline: today(), urgent: true, important: true, critical: false, department: 'Qualität' });
        }
        break;
      case 'purchase': {
        insert('purchase_orders', { number: nextNumber('purchase_orders', 'BE-', 4711), supplier_id: a.supplier_id, material_id: a.material_id, qty: a.qty, ordered_on: today(), eta: a.eta, original_eta: a.eta, status: 'bestellt', note: 'Aus Vorschlag angelegt' });
        break;
      }
      case 'boost':
        for (const oid of a.order_ids) update('customer_orders', oid, { priority_boost: 1 });
        break;
      case 'update_order': {
        const o = get('SELECT * FROM customer_orders WHERE id = ?', a.order_id);
        if (!o) throw Object.assign(new Error('Auftrag existiert nicht mehr'), { status: 409 });
        const ch = {};
        if (a.changes?.qty) ch.qty = Math.round(a.changes.qty);
        if (a.changes?.due_date) ch.due_date = a.changes.due_date;
        update('customer_orders', o.id, ch);
        logEvent('erp', 'Benutzer', `Auftrag ${o.number} geändert: ${JSON.stringify(ch)}`, ch);
        createTask({ email_id: s.email_id, title: `Änderung von ${o.number} dem Kunden bestätigen`, description: s.title, deadline: today(), urgent: true, important: true, critical: false, department: 'Vertrieb' });
        break;
      }
      case 'create_order': {
        insert('customer_orders', { number: nextNumber('customer_orders', 'KA-', 1001), customer_id: a.customer_id, product_id: a.product_id, qty: a.qty, due_date: a.due_date, status: 'offen', priority_boost: 0, created_at: nowTimestamp() });
        break;
      }
      case 'apply_event': {
        const email = get('SELECT * FROM emails WHERE id = ?', s.email_id) || { id: s.email_id, from_addr: '' };
        const r = applyEvent(a.event, email);
        if (!r.changed) replan = false;
        if (r.message) logEvent('erp', 'Benutzer', r.message, a.event);
        break;
      }
      case 'task':
        createTask({ email_id: s.email_id, title: s.title, description: s.detail, deadline: a.deadline, urgent: a.urgent, important: a.important, critical: a.critical, department: a.department });
        replan = false;
        break;
      default:
        replan = false;
    }
    update('suggestions', id, {
      status: 'angenommen', decided_at: nowTimestamp(), decided_by: currentActor(),
      ...(adjusted.length ? { detail: `${s.detail}\nVor der Annahme angepasst${currentActor() ? ` von ${currentActor()}` : ''}: ${adjusted.join(', ')}.`, action_json: JSON.stringify(a) } : {}),
    });
  });
  logEvent('entscheidung', 'Benutzer', `Vorschlag ${adjusted.length ? `mit Anpassung angenommen (${adjusted.join(', ')})` : 'angenommen'}: ${s.title}`, a);
  const plan = replan ? replanAndSuggest(`Vorschlag angenommen: ${s.title}`, s.email_id) : null;
  return { ok: true, plan: plan?.result.summary };
}
