// Gemini-Anbieter, Resilienz (Circuit Breaker, Budget), Konfidenz-Sperre und n8n-Benachrichtigung
// gegen simulierte Server (keine echten API-Aufrufe).
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const requests = [];
let script = [];
const gemini = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    requests.push({ url: req.url, headers: req.headers, body: JSON.parse(body || '{}') });
    const step = script.shift() || { status: 500 };
    if (step.status) { res.writeHead(step.status); return res.end('{"error":{"message":"simuliert"}}'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: step.parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 }, modelVersion: 'gemini-test' }));
  });
});
const hooks = [];
const n8n = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => { hooks.push({ headers: req.headers, body: JSON.parse(body) }); res.writeHead(200); res.end('{}'); });
});
await new Promise((r) => gemini.listen(0, '127.0.0.1', r));
await new Promise((r) => n8n.listen(0, '127.0.0.1', r));
process.env.GEMINI_API_KEY = 'g-test';
process.env.GEMINI_MIN_INTERVAL_MS = '0'; // im Test kein Mindestabstand zwischen Anfragen
process.env.GEMINI_BASE_URL = `http://127.0.0.1:${gemini.address().port}`;
process.env.N8N_WEBHOOK_URL = `http://127.0.0.1:${n8n.address().port}/webhook/produktion`;
process.env.N8N_WEBHOOK_TOKEN = 'hook-secret';

const db = await freshDb();
const { ingestEmail } = await import('../src/mail/pipeline.js');
const { buildScenario } = await import('../src/mail/scenarios.js');
const { providerStatus, breakerState, resetBreakers } = await import('../src/ai/llm.js');
const { toGeminiSchema, resetGeminiFallback } = await import('../src/ai/gemini.js');
const { setSetting } = db;

test.after(() => { gemini.close(); n8n.close(); });

const ANALYSIS = (conf) => ({
  summary: 'BE-4711 verschiebt sich.', category: 'Lieferverzug', sender_type: 'Lieferant', confidence: conf,
  tasks: [{ title: 'Eillieferung anfragen', description: '', deadline: null, urgent: true, important: true, critical: false, department: 'Einkauf' }],
  events: [{ type: 'lieferverzug', po_number: 'BE-4711', material_code: 'HX340-20', new_date: '2026-11-18', machine_code: null, until_date: null, employee_name: null, customer_code: null, product_code: null, qty: null, due_date: null, note: '' }],
});

test('Schema-Übersetzung für Gemini', () => {
  const s = toGeminiSchema({ type: 'object', additionalProperties: false, required: ['a'], properties: { a: { type: ['string', 'null'], description: 'x' }, b: { type: 'array', items: { type: 'integer' } } } });
  assert.deepEqual(s, { type: 'OBJECT', properties: { a: { nullable: true, type: 'STRING', description: 'x' }, b: { type: 'ARRAY', items: { type: 'INTEGER' } } }, required: ['a'] });
});

test('Automatische Anbieterwahl: nur Gemini-Schlüssel vorhanden', async () => {
  const st = await providerStatus();
  assert.equal(st.chosen, 'gemini');
});

test('Gemini-Agent: Werkzeug, Ergebnis, Kosten im Monitoring, Benachrichtigung an n8n', async () => {
  script = [
    { parts: [{ functionCall: { name: 'erp_suchen', args: { bereich: 'bestellungen', suchbegriff: 'BE-4711' } } }] },
    { parts: [{ functionCall: { name: 'analyse_speichern', args: ANALYSIS(0.95) } }] },
  ];
  const r = await ingestEmail(buildScenario('lieferverzug'), 'Test');
  assert.match(r.mode, /^Gemini/);
  assert.equal(db.get("SELECT eta FROM purchase_orders WHERE number = 'BE-4711'").eta, '2026-11-18');
  assert.equal(requests[0].headers['x-goog-api-key'], 'g-test');
  assert.match(requests[0].url, /models\/gemini-flash-latest:generateContent/);
  assert.equal(requests[0].body.tools[0].functionDeclarations.length, 3);
  const fr = requests[1].body.contents.at(-1).parts[0].functionResponse;
  assert.equal(fr.name, 'erp_suchen');
  assert.match(JSON.stringify(fr.response), /Stahlhandel Oberrhein/);
  const call = db.get("SELECT * FROM ai_calls WHERE purpose = 'mail' ORDER BY id DESC LIMIT 1");
  assert.equal(call.provider, 'gemini');
  assert.equal(call.input_tokens, 2000);
  assert.ok(call.est_cost > 0);
  // n8n hat Vorschläge (Ersatzmaterial) und kritische Aufgaben bekommen, mit Token
  await new Promise((res) => setTimeout(res, 200));
  assert.ok(hooks.some((h) => h.body.event === 'vorschlag' && h.body.suggestion.type === 'ersatzmaterial'));
  assert.ok(hooks.some((h) => h.body.event === 'kritische_aufgaben'));
  assert.equal(hooks[0].headers['x-api-key'], 'hook-secret');
});

test('Niedrige Konfidenz: keine ERP-Änderung, nur Vorschlag und Prüfaufgabe', async () => {
  db.run("UPDATE purchase_orders SET eta = original_eta, status = 'bestellt' WHERE number = 'BE-4711'");
  script = [{ parts: [{ functionCall: { name: 'analyse_speichern', args: ANALYSIS(0.3) } }] }];
  const r = await ingestEmail({ ...buildScenario('lieferverzug'), subject: 'unsicher' }, 'Test');
  assert.equal(db.get("SELECT eta FROM purchase_orders WHERE number = 'BE-4711'").eta, db.get("SELECT original_eta FROM purchase_orders WHERE number = 'BE-4711'").original_eta);
  assert.ok(db.get("SELECT * FROM suggestions WHERE email_id = ? AND type = 'ereignis'", r.id));
  assert.ok(db.get("SELECT * FROM tasks WHERE email_id = ? AND title LIKE 'KI unsicher%'", r.id));
});

test('Hauptmodell überlastet: Ausweichmodell übernimmt', async () => {
  resetBreakers();
  db.run("UPDATE purchase_orders SET eta = original_eta, status = 'bestellt' WHERE number = 'BE-4711'");
  const before = requests.length;
  script = [{ status: 503 }, { status: 503 }, { parts: [{ functionCall: { name: 'analyse_speichern', args: ANALYSIS(0.9) } }] }];
  const r = await ingestEmail({ ...buildScenario('lieferverzug'), subject: 'Ausweichmodell' }, 'Test');
  assert.match(r.mode, /Gemini/);
  const urls = requests.slice(before).map((x) => x.url);
  assert.match(urls[0], /gemini-flash-latest/);
  assert.match(urls[2], /gemini-flash-lite-latest/);
  // Danach bleibt der Assistent beim Ausweichmodell, statt wieder auf das überlastete Modell zu warten
  const mid = requests.length;
  script = [{ parts: [{ functionCall: { name: 'analyse_speichern', args: ANALYSIS(0.9) } }] }];
  await ingestEmail({ ...buildScenario('newsletter'), subject: 'direkt Ausweichmodell' }, 'Test');
  assert.match(requests[mid].url, /gemini-flash-lite-latest/);
  resetGeminiFallback();
});

test('Circuit Breaker: nach 3 Fehlern wird Gemini übersprungen, Regeln übernehmen', async () => {
  resetBreakers();
  script = [];
  for (let i = 0; i < 3; i++) {
    const r = await ingestEmail({ ...buildScenario('newsletter'), subject: `Fehler ${i}` }, 'Test');
    assert.equal(r.mode, 'regelbasiert (Rückfall)');
  }
  assert.equal(breakerState().gemini.open, true);
  const before = requests.length;
  const r = await ingestEmail({ ...buildScenario('newsletter'), subject: 'nach Breaker' }, 'Test');
  assert.equal(r.mode, 'regelbasiert (Rückfall)');
  assert.equal(requests.length, before, 'kein weiterer Aufruf bei offenem Breaker');
  assert.ok(db.get("SELECT * FROM ai_calls WHERE outcome = 'übersprungen' AND error = 'Circuit Breaker offen'"));
});

test('Harte Kostengrenze: Tagesbudget 0 stoppt KI-Aufrufe', async () => {
  resetBreakers();
  setSetting('daily_budget_usd', 0);
  const before = requests.length;
  const r = await ingestEmail({ ...buildScenario('newsletter'), subject: 'Budget' }, 'Test');
  assert.equal(r.mode, 'regelbasiert (Rückfall)');
  assert.equal(requests.length, before);
  assert.ok(db.get("SELECT * FROM events WHERE type = 'kosten'"));
  setSetting('daily_budget_usd', 2);
});

test('Absender-Zuordnung: private Adresse gilt als Lieferant', async () => {
  resetBreakers();
  db.run("INSERT INTO sender_aliases (address, kind, ref_id, note) VALUES ('tester@gmail.example', 'lieferant', (SELECT id FROM suppliers WHERE name LIKE 'Stahlhandel%'), 'Test')");
  db.run("UPDATE purchase_orders SET eta = original_eta, status = 'bestellt' WHERE number = 'BE-4711'");
  setSetting('ai_mode', 'regeln');
  const mail = { ...buildScenario('lieferverzug'), from: 'Andreas Test <Tester@gmail.example>' };
  const r = await ingestEmail(mail, 'Test');
  assert.equal(r.analysis.sender_type, 'Lieferant');
  assert.equal(db.get("SELECT status FROM purchase_orders WHERE number = 'BE-4711'").status, 'verspätet');
  setSetting('ai_mode', 'auto');
});
