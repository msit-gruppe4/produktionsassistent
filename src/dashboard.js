// Kennzahlen und Übersichten für das Cockpit.
import { all, get } from './db.js';
import { listTasks, QUADRANTS } from './tasks.js';
import { listSuggestions } from './suggestions.js';
import { today } from './dates.js';
import { SHIFT_LABEL } from './planning/planner.js';
import { noticeStatus } from './customerNotice.js';

export function planView() {
  const runRow = get('SELECT * FROM plan_runs ORDER BY id DESC LIMIT 1');
  const entries = all(`SELECT pe.*, o.number, o.qty AS order_qty, p.code AS product_code, p.name AS product_name, c.name AS customer_name,
                              m.code AS machine_code, e.name AS employee_name, o.plan_state
                       FROM plan_entries pe JOIN customer_orders o ON o.id = pe.order_id JOIN products p ON p.id = o.product_id
                       JOIN customers c ON c.id = o.customer_id JOIN machines m ON m.id = pe.machine_id LEFT JOIN employees e ON e.id = pe.employee_id
                       ORDER BY pe.date, pe.shift, m.code`);
  const orders = all(`SELECT o.*, c.name AS customer_name, c.priority AS customer_priority, p.code AS product_code, p.name AS product_name, p.machine_type
                      FROM customer_orders o JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id
                      ORDER BY CASE o.plan_state WHEN 'blockiert' THEN 0 WHEN 'nicht einplanbar' THEN 0 WHEN 'verspätet' THEN 1 ELSE 2 END, o.due_date`);
  const overrides = all(`SELECT ov.order_id, m1.code AS material, m2.code AS substitute FROM order_material_overrides ov
                         JOIN materials m1 ON m1.id = ov.material_id JOIN materials m2 ON m2.id = ov.substitute_id`);
  const machines = all('SELECT * FROM machines ORDER BY code');
  const dates = [...new Set(entries.map((e) => e.date))].sort();
  return { run: runRow ? { ...runRow, summary: JSON.parse(runRow.summary) } : null, entries, orders, overrides, machines, dates, shiftLabels: SHIFT_LABEL };
}

export function dashboard() {
  const tasks = listTasks({ status: 'offen' });
  const suggestions = listSuggestions('offen');
  const plan = planView();
  const t = today();
  const matrix = Object.fromEntries(Object.keys(QUADRANTS).map((q) => [q, { ...QUADRANTS[q], tasks: tasks.filter((x) => x.quadrant === q) }]));

  const firstDays = plan.dates.slice(0, 2);
  const nextProduction = plan.machines.map((mc) => ({
    machine: mc,
    slots: plan.entries.filter((e) => e.machine_id === mc.id && firstDays.includes(e.date)),
  }));

  const materials = all('SELECT * FROM materials ORDER BY code');
  const latePOs = all(`SELECT po.*, m.code AS material_code, s.name AS supplier_name FROM purchase_orders po
                       JOIN materials m ON m.id = po.material_id JOIN suppliers s ON s.id = po.supplier_id WHERE po.status = 'verspätet'`);

  return {
    today: t,
    kpis: {
      critical_tasks: matrix.Q1.tasks.length,
      open_tasks: tasks.length,
      open_suggestions: suggestions.length,
      orders_late: plan.orders.filter((o) => o.plan_state === 'verspätet').length,
      orders_blocked: plan.orders.filter((o) => ['blockiert', 'nicht einplanbar'].includes(o.plan_state)).length,
      orders_total: plan.orders.filter((o) => o.status !== 'fertig').length,
      machines_down: plan.machines.filter((m) => m.status !== 'betriebsbereit').length,
      materials_below_min: materials.filter((m) => m.stock < m.min_stock).length,
      late_purchase_orders: latePOs.length,
      mails_new: get("SELECT COUNT(*) AS n FROM emails WHERE substr(received_at, 1, 10) = ?", t).n,
    },
    topTasks: tasks.slice(0, 6),
    matrix,
    suggestions,
    nextProduction,
    firstDays,
    plan: plan.run,
    problemOrders: plan.orders.filter((o) => o.status !== 'fertig' && o.plan_state && o.plan_state !== 'pünktlich').map((o) => {
      const n = noticeStatus(o);
      return { ...o, notice: { needed: n.needed, current: n.current, informed: n.informed, inform_by: n.inform_by, overdue: n.overdue, changed_since: n.changed_since } };
    }),
    latePOs,
  };
}
