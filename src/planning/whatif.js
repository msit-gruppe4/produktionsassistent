// Was-wäre-wenn-Rechnungen für den Menschen: Bevor jemand eine Menge, einen Termin oder eine Bestellung ändert
// (von Hand oder als angepassten KI-Vorschlag), zeigt das System die Auswirkung auf den Plan. Gespeichert wird hier nichts.
import { get } from '../db.js';
import { formatDe } from '../dates.js';
import { computePlan, loadPlanningData } from './planner.js';

const err = (status, msg) => Object.assign(new Error(msg), { status });
const isIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Eingaben prüfen und vereinheitlichen. Erlaubt sind nur die genannten Felder. */
export function cleanChanges(raw, allowed) {
  const out = {};
  for (const k of allowed) {
    const v = raw?.[k];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'qty') {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || n < 1) throw err(400, 'Menge muss eine Zahl ab 1 sein');
      out.qty = n;
    } else {
      if (!isIso(v)) throw err(400, 'Datum im Format JJJJ-MM-TT angeben');
      out[k] = v;
    }
  }
  return out;
}

function describe(res) {
  if (!res) return 'nicht berechenbar';
  return res.state === 'pünktlich' ? `pünktlich, fertig am ${formatDe(res.end)} auf ${res.machine_code}` : `${res.state}: ${String(res.note || '').replace(/\.+$/, '')}`;
}

// Vergleicht den Plan vorher und nachher und beschreibt die Unterschiede in einem Satz je Wirkung
function compare(before, after, focusId, label) {
  const b = (id) => before.orders.find((x) => x.order_id === id);
  const res = after.orders.find((o) => o.order_id === focusId);
  const worse = after.orders.filter((o) => o.order_id !== focusId && b(o.order_id)?.state === 'pünktlich' && o.state !== 'pünktlich');
  const better = after.orders.filter((o) => o.order_id !== focusId && b(o.order_id) && b(o.order_id).state !== 'pünktlich' && o.state === 'pünktlich');
  const parts = [];
  if (label) parts.push(`${label}: ${describe(res)}.`);
  parts.push(worse.length ? `Dadurch würden verspätet oder blockiert: ${worse.map((w) => w.number).join(', ')}.` : 'Kein anderer Auftrag wird schlechter.');
  if (better.length) parts.push(`Wieder pünktlich würden: ${better.map((w) => w.number).join(', ')}.`);
  parts.push(`Gesamt danach: ${after.summary.on_time} pünktlich, ${after.summary.late} verspätet, ${after.summary.blocked} blockiert (jetzt ${before.summary.on_time}, ${before.summary.late}, ${before.summary.blocked}).`);
  return { ok: (!res || res.state === 'pünktlich') && !worse.length, text: parts.join(' '), state: res?.state || null, end: res?.end || null, worse: worse.map((w) => w.number), better: better.map((w) => w.number) };
}

/** Bestehenden Auftrag ändern (Menge und/oder Termin). */
export function simulateOrderChange(orderId, changes) {
  const data = loadPlanningData();
  const order = data.orders.find((o) => o.id === orderId);
  if (!order) throw err(404, 'Auftrag nicht gefunden oder schon fertig');
  const before = computePlan(data);
  const after = computePlan({ ...data, orders: data.orders.map((o) => (o.id === orderId ? { ...o, ...changes } : o)) });
  return compare(before, after, orderId, `${order.number} mit der Änderung`);
}

/** Zusätzlichen Auftrag anlegen. */
export function simulateNewOrder({ customer_id, product_id, qty, due_date }) {
  const cust = get('SELECT * FROM customers WHERE id = ?', customer_id);
  const prod = get('SELECT * FROM products WHERE id = ?', product_id);
  if (!cust || !prod) throw err(400, 'Kunde oder Artikel unbekannt');
  const data = loadPlanningData();
  const fake = { id: -1, number: 'NEU', customer_id: cust.id, product_id: prod.id, qty, due_date, status: 'offen', priority_boost: 0, customer_name: cust.name, customer_code: cust.code, customer_priority: cust.priority, product_code: prod.code, product_name: prod.name, machine_type: prod.machine_type, cycle_min: prod.cycle_min, setup_min: prod.setup_min };
  return compare(computePlan(data), computePlan({ ...data, orders: [...data.orders, fake] }), -1, 'Neuer Auftrag');
}

/** Zusätzliche Bestellung beim Lieferanten. */
export function simulatePurchase({ material_id, supplier_id, qty, eta }) {
  const data = loadPlanningData();
  const po = { id: -1, number: 'NEU', material_id, supplier_id, qty, eta, original_eta: eta, status: 'bestellt' };
  return compare(computePlan(data), computePlan({ ...data, purchaseOrders: [...data.purchaseOrders, po] }), null, null);
}

/** Was-wäre-wenn für einen offenen Vorschlag mit den (angepassten) Werten des Menschen. */
export function simulateSuggestion(s, raw) {
  const a = JSON.parse(s.action_json || '{}');
  if (a.kind === 'update_order') return simulateOrderChange(a.order_id, { ...a.changes, ...cleanChanges(raw, Object.keys(a.changes || {})) });
  if (a.kind === 'create_order') return simulateNewOrder({ ...a, ...cleanChanges(raw, ['qty', 'due_date']) });
  if (a.kind === 'purchase') return simulatePurchase({ ...a, ...cleanChanges(raw, ['qty', 'eta']) });
  throw err(400, 'Dieser Vorschlag lässt sich nicht anpassen');
}
