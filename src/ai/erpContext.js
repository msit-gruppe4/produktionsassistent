// Lesezugriffe auf das ERP für die Mail-Analyse (die KI darf nur lesen, nie direkt schreiben).
import { all, get } from '../db.js';

export const INTERNAL_DOMAIN = 'musterwerk-metall.example';

export function erpSnapshot() {
  return {
    customers: all('SELECT id, code, name, email, priority FROM customers'),
    suppliers: all('SELECT id, name, email, lead_time_days FROM suppliers'),
    materials: all('SELECT id, code, name, unit, stock, min_stock, supplier_id FROM materials'),
    machines: all('SELECT id, code, name, type, status, down_until FROM machines'),
    employees: all('SELECT id, name, shift, qualifications FROM employees'),
    products: all('SELECT p.id, p.code, p.name, p.machine_type, c.code AS customer_code FROM products p JOIN customers c ON c.id = p.customer_id'),
    purchaseOrders: all(`SELECT po.id, po.number, po.qty, po.eta, po.status, m.code AS material_code, s.name AS supplier_name, s.email AS supplier_email
                         FROM purchase_orders po JOIN materials m ON m.id = po.material_id JOIN suppliers s ON s.id = po.supplier_id`),
    orders: all(`SELECT o.id, o.number, o.qty, o.due_date, o.status, o.plan_state, o.planned_start, o.planned_end, o.plan_note,
                        c.code AS customer_code, c.name AS customer_name, p.code AS product_code, p.name AS product_name
                 FROM customer_orders o JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id`),
  };
}

export const domainOf = (addr) => String(addr || '').toLowerCase().replace(/.*<|>.*/g, '').split('@')[1]?.trim() || '';

export const addressOf = (addr) => {
  const s = String(addr || '').toLowerCase();
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim();
};

// Absender bestimmen: zuerst die Absender-Zuordnung (für echte Test-Postfächer), dann die Domain.
export function identifySender(fromAddr, snap) {
  const alias = get('SELECT * FROM sender_aliases WHERE address = ?', addressOf(fromAddr));
  if (alias) {
    if (alias.kind === 'intern') return { type: 'Intern', alias: true };
    if (alias.kind === 'lieferant') {
      const supplier = snap.suppliers.find((s) => s.id === alias.ref_id);
      if (supplier) return { type: 'Lieferant', supplier, alias: true };
    }
    if (alias.kind === 'kunde') {
      const customer = snap.customers.find((c) => c.id === alias.ref_id);
      if (customer) return { type: 'Kunde', customer, alias: true };
    }
  }
  const dom = domainOf(fromAddr);
  if (!dom) return { type: 'Sonstige' };
  if (dom === INTERNAL_DOMAIN) return { type: 'Intern' };
  const sup = snap.suppliers.find((s) => domainOf(s.email) === dom);
  if (sup) return { type: 'Lieferant', supplier: sup };
  const cust = snap.customers.find((c) => domainOf(c.email) === dom);
  if (cust) return { type: 'Kunde', customer: cust };
  return { type: 'Sonstige' };
}
