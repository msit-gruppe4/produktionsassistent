import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const db = await freshDb();
const { computePlan, loadPlanningData, SHIFT_MINUTES } = await import('../src/planning/planner.js');
const { buildPlanSuggestions } = await import('../src/planning/alternatives.js');

const plan = (mod = (d) => d) => computePlan(mod(loadPlanningData()));
const byNo = (r, n) => r.orders.find((o) => o.number === n);

test('Grundplan: alle Aufträge außer KA-1009 (Materialmangel) pünktlich', () => {
  const r = plan();
  assert.equal(r.start, '2026-11-09');
  assert.deepEqual(r.summary, { total: 10, on_time: 9, late: 0, blocked: 1 });
  assert.equal(byNo(r, 'KA-1009').state, 'blockiert');
});

test('Kapazitätsgrenzen werden eingehalten', () => {
  const r = plan();
  const load = {};
  const ops = {};
  for (const e of r.entries) {
    const k = `${e.machine_id}|${e.date}|${e.shift}`;
    load[k] = (load[k] || 0) + e.minutes;
    assert.ok(e.employee_id, 'jede Schicht braucht einen Bediener');
    const ok = `${e.employee_id}|${e.date}|${e.shift}`;
    ops[ok] = ops[ok] || new Set();
    ops[ok].add(e.machine_id);
  }
  for (const v of Object.values(load)) assert.ok(v <= SHIFT_MINUTES + 0.5);
  for (const s of Object.values(ops)) assert.equal(s.size, 1, 'ein Bediener bedient pro Schicht nur eine Maschine');
});

test('jede eingeplante Menge entspricht der Auftragsmenge', () => {
  const r = plan();
  for (const o of r.orders.filter((x) => x.start)) {
    const sum = r.entries.filter((e) => e.order_id === o.order_id).reduce((a, e) => a + e.qty, 0);
    assert.equal(sum, o.qty, o.number);
  }
});

test('Material wird nicht doppelt verplant', () => {
  const data = loadPlanningData();
  const r = computePlan(data);
  for (const m of data.materials) {
    const used = r.orders.filter((o) => o.start).flatMap((o) => o.materials).filter((x) => x.material_id === m.id).reduce((a, x) => a + x.required, 0);
    const supply = m.stock + data.purchaseOrders.filter((p) => p.material_id === m.id && p.eta <= r.days[r.days.length - 1]).reduce((a, p) => a + p.qty, 0);
    assert.ok(used <= supply + 1, `${m.code}: ${used} > ${supply}`);
  }
});

test('Lieferverzug HX340 macht KA-1001 und KA-1002 zu spät, Ersatzmaterial rettet KA-1001', () => {
  db.run("UPDATE purchase_orders SET eta = '2026-11-18', status = 'verspätet' WHERE number = 'BE-4711'");
  const r = plan();
  assert.equal(byNo(r, 'KA-1001').state, 'verspätet');
  assert.equal(byNo(r, 'KA-1002').state, 'verspätet');
  const sugs = buildPlanSuggestions(r);
  const sub = sugs.find((s) => s.type === 'ersatzmaterial' && s.title.startsWith('KA-1001'));
  assert.ok(sub, 'Ersatzmaterial-Vorschlag erwartet');
  assert.equal(sub.action.requires_approval, true);
  assert.ok(sugs.some((s) => s.type === 'alternativprodukt'));
  // Vorschlag durchspielen
  const after = plan((d) => ({ ...d, overrides: [{ order_id: sub.action.order_id, material_id: sub.action.material_id, substitute_id: sub.action.substitute_id }] }));
  assert.equal(byNo(after, 'KA-1001').state, 'pünktlich');
});

test('Maschinenausfall verschiebt Arbeit auf die zweite Presse', () => {
  db.run("UPDATE purchase_orders SET eta = original_eta, status = 'bestellt'");
  const pr01 = db.get("SELECT id FROM machines WHERE code = 'PR-01'").id;
  const r = plan((d) => ({ ...d, machines: d.machines.map((m) => (m.code === 'PR-01' ? { ...m, status: 'Störung', down_until: '2026-11-11' } : m)) }));
  assert.ok(!r.entries.some((e) => e.machine_id === pr01 && e.date <= '2026-11-11'));
});

test('ohne qualifiziertes Personal keine Laserfertigung', () => {
  const r = plan((d) => ({ ...d, employees: d.employees.filter((e) => !e.qualifications.includes('Laser')) }));
  for (const o of r.orders.filter((x) => x.machine_type === 'Laser')) assert.ok(['nicht einplanbar', 'blockiert'].includes(o.state), o.number);
});
