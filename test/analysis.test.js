import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

await freshDb();
const { analyzeWithRules } = await import('../src/ai/rules.js');
const { erpSnapshot } = await import('../src/ai/erpContext.js');
const { buildScenario, SCENARIOS } = await import('../src/mail/scenarios.js');
const { normalizeAnalysis } = await import('../src/ai/schema.js');
const { classify } = await import('../src/tasks.js');

const analyze = (key) => normalizeAnalysis(analyzeWithRules({ ...buildScenario(key), from_addr: buildScenario(key).from }, erpSnapshot()));

test('jedes Szenario liefert ein gültiges Analyseergebnis', () => {
  for (const key of Object.keys(SCENARIOS)) {
    const a = analyze(key);
    assert.ok(a.summary.length > 10, key);
  }
});

test('Lieferverzug: Bestellung, Material und neuer Termin', () => {
  const a = analyze('lieferverzug');
  assert.equal(a.category, 'Lieferverzug');
  assert.equal(a.sender_type, 'Lieferant');
  assert.equal(a.events.length, 1);
  const e = a.events[0];
  assert.equal(e.type, 'lieferverzug');
  assert.equal(e.po_number, 'BE-4711');
  assert.equal(e.material_code, 'HX340-20');
  assert.equal(e.new_date, '2026-11-18'); // ursprünglich 10.11. + 6 Arbeitstage
});

test('Maschinenstörung, Krankmeldung, Abruf, Reklamation', () => {
  const s = analyze('stoerung');
  assert.equal(s.category, 'Maschinenstörung');
  assert.deepEqual([s.events[0].machine_code, s.events[0].until_date], ['PR-02', '2026-11-10']);
  const k = analyze('krank');
  assert.equal(k.category, 'Personal');
  assert.deepEqual([k.events[0].employee_name, k.events[0].until_date], ['Elena Vogt', '2026-11-12']);
  const o = analyze('abruf');
  assert.equal(o.category, 'Kundenauftrag');
  assert.deepEqual([o.events[0].customer_code, o.events[0].product_code, o.events[0].qty, o.events[0].due_date], ['K1', 'P-100', 2000, '2026-11-17']);
  const r = analyze('reklamation');
  assert.equal(r.category, 'Reklamation');
  assert.ok(r.tasks.some((t) => t.critical));
});

test('Priorisierung: Reklamation kritisch, Newsletter unwichtig, IT-Hinweis dringend aber nicht wichtig, Anfrage wichtig', () => {
  const q = (key) => analyze(key).tasks.map((t) => classify(t).quadrant);
  assert.ok(q('reklamation').every((x) => x === 'Q1'));
  assert.deepEqual(q('newsletter'), ['Q4']);
  assert.deepEqual(q('it'), ['Q3']);
  assert.deepEqual(q('anfrage'), ['Q2']);
});

test('Manipulationsversuch: keine Ereignisse, nur Warnung', () => {
  const a = analyze('injection');
  assert.equal(a.events.length, 0);
  assert.match(a.summary, /Phishing|Manipulation/);
  assert.equal(a.tasks.length, 1);
  assert.equal(a.tasks[0].department, 'IT');
});

test('normalizeAnalysis verwirft ungültige Werte', () => {
  const a = normalizeAnalysis({ summary: 'x', category: 'Quatsch', tasks: [{ title: 't', deadline: 'morgen' }, { foo: 1 }], events: [{ type: 'unbekannt' }, { type: 'lieferverzug', new_date: '18.11.2026', qty: 'abc' }] });
  assert.equal(a.category, 'Sonstiges');
  assert.equal(a.tasks.length, 1);
  assert.equal(a.tasks[0].deadline, null);
  assert.equal(a.events.length, 1);
  assert.equal(a.events[0].new_date, null);
  assert.equal(a.events[0].qty, null);
});

test('Frist in 2 Arbeitstagen macht eine Aufgabe dringend', () => {
  assert.equal(classify({ important: true, deadline: '2026-11-11' }, '2026-11-09').quadrant, 'Q1');
  assert.equal(classify({ important: true, deadline: '2026-11-20' }, '2026-11-09').quadrant, 'Q2');
  assert.equal(classify({ important: false, deadline: '2026-11-10' }, '2026-11-09').quadrant, 'Q3');
  assert.equal(classify({}, '2026-11-09').quadrant, 'Q4');
});

test('Lückenfüller: fehlendes Ereignis wird bei passender Kategorie durch Regeln ergänzt, sonst nicht', async () => {
  const { fillMissingEvents } = await import('../src/ai/fillEvents.js');
  const mail = { from_addr: 'personal@musterwerk-metall.example', subject: 'Krankmeldung Peter Maier', body: 'Herr Peter Maier (Spätschicht) ist bis einschließlich 13.11.2026 krankgeschrieben.' };
  const base = () => normalizeAnalysis({ summary: 'Krankmeldung Peter Maier', category: 'Personal', confidence: 0.95, tasks: [], events: [] });
  const filled = fillMissingEvents(mail, base(), erpSnapshot());
  assert.equal(filled.events.length, 1);
  assert.equal(filled.events[0].type, 'personalausfall');
  assert.equal(filled.events[0].employee_name, 'Peter Maier');
  assert.match(filled.events[0].note, /ergänzt durch feste Regeln/);
  // bei Manipulationsverdacht oder anderer Kategorie nichts ergänzen
  const sus = base(); sus.manipulation_suspected = true;
  assert.equal(fillMissingEvents(mail, sus, erpSnapshot()).events.length, 0);
  const info = base(); info.category = 'Information';
  assert.equal(fillMissingEvents(mail, info, erpSnapshot()).events.length, 0);
});
