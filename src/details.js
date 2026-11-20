// Detailansichten wie in einem ERP: zu jedem Beleg und Stammdatensatz alle verknüpften Daten
// (Auftrag -> Kunde, Artikel, Stückliste, Material, Bestellungen, Maschinenbelegung, Vorschläge, Mails, Verlauf).
import { all, get } from './db.js';
import { planView } from './dashboard.js';
import { listTasks, QUADRANTS } from './tasks.js';
import { today } from './dates.js';
import { noticeStatus } from './customerNotice.js';

const notFound = (what) => Object.assign(new Error(`${what} nicht gefunden`), { status: 404 });
const like = (s) => `%${String(s).replace(/[%_]/g, '')}%`;

// Codes und Namen für automatische Verlinkung in Texten (Zusammenfassungen, Hinweise, Protokoll)
export function lookup() {
  return {
    orders: all('SELECT number FROM customer_orders').map((r) => r.number),
    purchase_orders: all('SELECT number FROM purchase_orders').map((r) => r.number),
    products: all('SELECT code FROM products').map((r) => r.code),
    machines: all('SELECT code FROM machines').map((r) => r.code),
    materials: all('SELECT code FROM materials').map((r) => r.code),
    customers: all('SELECT code, name FROM customers'),
    suppliers: all('SELECT id, name FROM suppliers'),
    employees: all('SELECT id, name FROM employees'),
  };
}

// Verlauf: Protokolleinträge, die den Beleg erwähnen
function history(term, limit = 30) {
  return all('SELECT ts, type, source, actor, message FROM events WHERE message LIKE ? ORDER BY id DESC LIMIT ?', like(term), limit);
}
function mailsMentioning(terms) {
  const t = terms.filter(Boolean);
  if (!t.length) return [];
  return all(`SELECT id, subject, from_addr, received_at, category FROM emails WHERE ${t.map(() => '(subject LIKE ? OR body LIKE ?)').join(' OR ')} ORDER BY id DESC LIMIT 20`, ...t.flatMap((x) => [like(x), like(x)]));
}
function tasksMentioning(terms) {
  const t = terms.filter(Boolean);
  if (!t.length) return [];
  return all(`SELECT id, title, quadrant, score, deadline, status, department FROM tasks WHERE ${t.map(() => '(title LIKE ? OR description LIKE ?)').join(' OR ')} ORDER BY status = 'offen' DESC, score DESC LIMIT 20`, ...t.flatMap((x) => [like(x), like(x)]));
}
function suggestionsFor(pred) {
  return all('SELECT * FROM suggestions ORDER BY id DESC').map((s) => ({ ...s, action: JSON.parse(s.action_json || '{}') })).filter(pred)
    .map(({ action_json, ...s }) => s);
}
const orderSelect = `SELECT o.*, c.code AS customer_code, c.name AS customer_name, c.priority AS customer_priority,
  p.code AS product_code, p.name AS product_name, p.machine_type FROM customer_orders o
  JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id`;
const poSelect = `SELECT po.*, m.code AS material_code, m.name AS material_name, m.unit, s.name AS supplier_name FROM purchase_orders po
  JOIN materials m ON m.id = po.material_id JOIN suppliers s ON s.id = po.supplier_id`;
const entrySelect = `SELECT pe.date, pe.shift, pe.minutes, pe.qty, o.number, o.plan_state, p.code AS product_code, m.code AS machine_code,
  e.id AS employee_id, e.name AS employee_name FROM plan_entries pe
  JOIN plan_runs r ON r.id = pe.run_id AND r.id = (SELECT MAX(id) FROM plan_runs)
  JOIN customer_orders o ON o.id = pe.order_id JOIN products p ON p.id = o.product_id JOIN machines m ON m.id = pe.machine_id
  LEFT JOIN employees e ON e.id = pe.employee_id`;

// ---------- Listen mit Filtern (Absprung aus den Kennzahlen) ----------
export const ORDER_FILTERS = {
  alle: { label: 'Alle', test: () => true },
  gefaehrdet: { label: 'Gefährdet (verspätet oder blockiert)', test: (o) => o.status !== 'fertig' && ['verspätet', 'blockiert', 'nicht einplanbar'].includes(o.plan_state) },
  verspaetet: { label: 'Verspätet', test: (o) => o.status !== 'fertig' && o.plan_state === 'verspätet' },
  blockiert: { label: 'Blockiert', test: (o) => o.status !== 'fertig' && ['blockiert', 'nicht einplanbar'].includes(o.plan_state) },
  puenktlich: { label: 'Pünktlich', test: (o) => o.status !== 'fertig' && o.plan_state === 'pünktlich' },
  offen: { label: 'Nicht fertig', test: (o) => o.status !== 'fertig' },
  fertig: { label: 'Fertig', test: (o) => o.status === 'fertig' },
};
export function orderList(filter = 'offen') {
  const f = ORDER_FILTERS[filter] || ORDER_FILTERS.offen;
  const p = planView();
  return { filter: ORDER_FILTERS[filter] ? filter : 'offen', filters: Object.fromEntries(Object.entries(ORDER_FILTERS).map(([k, v]) => [k, v.label])), orders: p.orders.filter(f.test), overrides: p.overrides };
}

export const PO_FILTERS = { alle: 'Alle', offen: 'Offen', verspaetet: 'Verspätet', geliefert: 'Geliefert' };
export function purchaseOrderList(filter = 'offen') {
  const where = { alle: '1=1', offen: "po.status != 'geliefert'", verspaetet: "po.status = 'verspätet'", geliefert: "po.status = 'geliefert'" }[filter] || "po.status != 'geliefert'";
  return { filter: PO_FILTERS[filter] ? filter : 'offen', filters: PO_FILTERS, purchase_orders: all(`${poSelect} WHERE ${where} ORDER BY po.eta`) };
}

// ---------- Belege ----------
export function orderDetail(number) {
  const o = get(`${orderSelect} WHERE o.number = ?`, number);
  if (!o) throw notFound(`Auftrag ${number}`);
  const bom = all(`SELECT b.qty_per_piece, m.id AS material_id, m.code, m.name, m.unit, m.stock, m.min_stock FROM bom b JOIN materials m ON m.id = b.material_id WHERE b.product_id = ?`, o.product_id)
    .map((b) => {
      const incoming = all(`${poSelect} WHERE po.material_id = ? AND po.status != 'geliefert' ORDER BY po.eta`, b.material_id);
      // Nachvollziehbare Materialrechnung: Lager + Zulauf − Bedarf der Aufträge, die vor diesem eingeplant sind
      const reserved = all(`SELECT o2.number, o2.planned_start, o2.due_date, ROUND(o2.qty * b2.qty_per_piece, 2) AS need
          FROM customer_orders o2 JOIN bom b2 ON b2.product_id = o2.product_id
          WHERE b2.material_id = ? AND o2.id != ? AND o2.status != 'fertig' AND o2.planned_start IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM order_material_overrides ov WHERE ov.order_id = o2.id AND ov.material_id = b2.material_id)
          ORDER BY o2.planned_start, o2.due_date`, b.material_id, o.id)
        .filter((x) => !o.planned_start || x.planned_start < o.planned_start || (x.planned_start === o.planned_start && x.due_date < o.due_date));
      const inSum = incoming.reduce((a, x) => a + x.qty, 0);
      const resSum = reserved.reduce((a, x) => a + x.need, 0);
      return { ...b, need: Math.round(b.qty_per_piece * o.qty * 100) / 100, incoming, reserved, free_for_order: Math.round((b.stock + inSum - resSum) * 100) / 100, incoming_sum: inSum, reserved_sum: resSum };
    });
  const overrides = all(`SELECT m1.code AS material, m2.code AS substitute, ov.created_at FROM order_material_overrides ov
    JOIN materials m1 ON m1.id = ov.material_id JOIN materials m2 ON m2.id = ov.substitute_id WHERE ov.order_id = ?`, o.id);
  return {
    order: o, bom, overrides,
    entries: all(`${entrySelect} WHERE o.id = ? ORDER BY pe.date, pe.shift`, o.id),
    suggestions: suggestionsFor((s) => s.action.order_id === o.id || (s.action.order_ids || []).includes(o.id) || String(s.title).includes(o.number) || String(s.detail).includes(o.number)),
    tasks: tasksMentioning([o.number]),
    mails: mailsMentioning([o.number]),
    history: history(o.number),
    notice: noticeStatus({ ...o, customer_priority: o.customer_priority }),
  };
}

export function purchaseOrderDetail(number) {
  const po = get(`${poSelect} WHERE po.number = ?`, number);
  if (!po) throw notFound(`Bestellung ${number}`);
  const affected = all(`${orderSelect} JOIN bom b ON b.product_id = o.product_id WHERE b.material_id = ? AND o.status != 'fertig' ORDER BY o.due_date`, po.material_id);
  return { purchase_order: po, affected_orders: affected, mails: mailsMentioning([po.number]), tasks: tasksMentioning([po.number]), history: history(po.number) };
}

// ---------- Stammdaten ----------
export function productDetail(code) {
  const p = get('SELECT p.*, c.code AS customer_code, c.name AS customer_name FROM products p JOIN customers c ON c.id = p.customer_id WHERE p.code = ?', code);
  if (!p) throw notFound(`Artikel ${code}`);
  const bom = all(`SELECT b.qty_per_piece, m.code, m.name, m.unit, m.stock, m.min_stock FROM bom b JOIN materials m ON m.id = b.material_id WHERE b.product_id = ?`, p.id);
  return {
    product: p, bom,
    machines: all('SELECT * FROM machines WHERE type = ? ORDER BY code', p.machine_type),
    employees: all("SELECT id, name, shift FROM employees WHERE ',' || qualifications || ',' LIKE ? ORDER BY shift, name", `%,${p.machine_type},%`),
    orders: all(`${orderSelect} WHERE o.product_id = ? ORDER BY o.status = 'fertig', o.due_date`, p.id),
    substitutes: all(`SELECT s.*, m1.code AS material_code, m2.code AS substitute_code FROM material_substitutes s JOIN materials m1 ON m1.id = s.material_id
      JOIN materials m2 ON m2.id = s.substitute_id WHERE s.material_id IN (SELECT material_id FROM bom WHERE product_id = ?)`, p.id),
    tasks: tasksMentioning([p.code]),
    mails: mailsMentioning([p.code]),
  };
}

export function machineDetail(code) {
  const m = get('SELECT * FROM machines WHERE code = ?', code);
  if (!m) throw notFound(`Maschine ${code}`);
  return {
    machine: m,
    entries: all(`${entrySelect} WHERE m.id = ? ORDER BY pe.date, pe.shift`, m.id),
    products: all('SELECT p.*, c.name AS customer_name FROM products p JOIN customers c ON c.id = p.customer_id WHERE p.machine_type = ? ORDER BY p.code', m.type),
    employees: all("SELECT id, name, shift FROM employees WHERE ',' || qualifications || ',' LIKE ? ORDER BY shift, name", `%,${m.type},%`),
    tasks: tasksMentioning([m.code]),
    mails: mailsMentioning([m.code]),
    history: history(m.code),
  };
}

export function materialDetail(code) {
  const m = get('SELECT m.*, s.name AS supplier_name FROM materials m LEFT JOIN suppliers s ON s.id = m.supplier_id WHERE m.code = ?', code);
  if (!m) throw notFound(`Material ${code}`);
  const used = all('SELECT p.code, p.name, b.qty_per_piece FROM bom b JOIN products p ON p.id = b.product_id WHERE b.material_id = ? ORDER BY p.code', m.id);
  const orders = all(`${orderSelect} JOIN bom b ON b.product_id = o.product_id WHERE b.material_id = ? AND o.status != 'fertig' ORDER BY o.due_date`, m.id)
    .map((o) => ({ ...o, need: Math.round(o.qty * all('SELECT qty_per_piece FROM bom WHERE product_id = ? AND material_id = ?', o.product_id, m.id)[0].qty_per_piece * 100) / 100 }));
  return {
    material: m, used_in: used, orders,
    demand: orders.reduce((s, o) => s + o.need, 0),
    purchase_orders: all(`${poSelect} WHERE po.material_id = ? ORDER BY po.eta`, m.id),
    substitutes: all(`SELECT s.*, m1.code AS material_code, m2.code AS substitute_code FROM material_substitutes s JOIN materials m1 ON m1.id = s.material_id
      JOIN materials m2 ON m2.id = s.substitute_id WHERE s.material_id = ? OR s.substitute_id = ?`, m.id, m.id),
    history: history(m.code),
  };
}

export function customerDetail(code) {
  const c = get('SELECT * FROM customers WHERE code = ?', code);
  if (!c) throw notFound(`Kunde ${code}`);
  const domain = String(c.email || '').split('@')[1];
  return {
    customer: c,
    orders: all(`${orderSelect} WHERE o.customer_id = ? ORDER BY o.status = 'fertig', o.due_date`, c.id),
    products: all('SELECT * FROM products WHERE customer_id = ? ORDER BY code', c.id),
    mails: domain ? all('SELECT id, subject, from_addr, received_at, category FROM emails WHERE from_addr LIKE ? ORDER BY id DESC LIMIT 20', like(domain)) : [],
    tasks: tasksMentioning([c.name.split(' ')[0]]),
  };
}

export function supplierDetail(id) {
  const s = get('SELECT * FROM suppliers WHERE id = ?', id);
  if (!s) throw notFound('Lieferant');
  const domain = String(s.email || '').split('@')[1];
  return {
    supplier: s,
    materials: all('SELECT * FROM materials WHERE supplier_id = ? ORDER BY code', s.id),
    purchase_orders: all(`${poSelect} WHERE po.supplier_id = ? ORDER BY po.eta`, s.id),
    mails: domain ? all('SELECT id, subject, from_addr, received_at, category FROM emails WHERE from_addr LIKE ? ORDER BY id DESC LIMIT 20', like(domain)) : [],
  };
}

export function employeeDetail(id) {
  const e = get('SELECT * FROM employees WHERE id = ?', id);
  if (!e) throw notFound('Mitarbeiter');
  const quals = e.qualifications.split(',');
  return {
    employee: e,
    machines: all(`SELECT * FROM machines WHERE type IN (${quals.map(() => '?').join(',')}) ORDER BY code`, ...quals),
    absences: all('SELECT * FROM absences WHERE employee_id = ? ORDER BY date_from', e.id),
    entries: all(`${entrySelect} WHERE e.id = ? ORDER BY pe.date, pe.shift`, e.id),
    absent_today: !!get('SELECT id FROM absences WHERE employee_id = ? AND date_from <= ? AND date_to >= ?', e.id, today(), today()),
  };
}

// ---------- Aufgaben und Vorschläge ----------
export function taskDetail(id) {
  const t = listTasks().find((x) => x.id === id);
  if (!t) throw notFound('Aufgabe');
  return { task: t, quadrant: QUADRANTS[t.quadrant], mail: t.email_id ? get('SELECT id, subject, from_addr, received_at, summary FROM emails WHERE id = ?', t.email_id) : null };
}

export function suggestionDetail(id) {
  const s = get('SELECT * FROM suggestions WHERE id = ?', id);
  if (!s) throw notFound('Vorschlag');
  const action = JSON.parse(s.action_json || '{}');
  const orderIds = [action.order_id, ...(action.order_ids || [])].filter(Boolean);
  const orders = orderIds.length ? all(`${orderSelect} WHERE o.id IN (${orderIds.map(() => '?').join(',')})`, ...orderIds) : [];
  const { action_json, ...rest } = s;
  return {
    suggestion: { ...rest, action }, orders,
    mail: s.email_id ? get('SELECT id, subject, from_addr, received_at, summary FROM emails WHERE id = ?', s.email_id) : null,
    history: history(s.title, 10),
  };
}

export function detail(kind, key) {
  switch (kind) {
    case 'auftrag': return orderDetail(key);
    case 'bestellung': return purchaseOrderDetail(key);
    case 'artikel': return productDetail(key);
    case 'maschine': return machineDetail(key);
    case 'material': return materialDetail(key);
    case 'kunde': return customerDetail(key);
    case 'lieferant': return supplierDetail(Number(key));
    case 'mitarbeiter': return employeeDetail(Number(key));
    case 'aufgabe': return taskDetail(Number(key));
    case 'vorschlag': return suggestionDetail(Number(key));
    default: throw Object.assign(new Error('Unbekannte Ansicht'), { status: 404 });
  }
}
