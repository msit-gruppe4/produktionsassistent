// Prüft die Agentenschleife gegen eine simulierte Claude-API (kein echter API-Aufruf, keine Kosten).
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const requests = [];
let script = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const json = JSON.parse(body);
    requests.push({ url: req.url, headers: req.headers, body: json });
    const step = script.shift();
    if (!step) { res.writeHead(500); return res.end('{}'); }
    if (step.status) { res.writeHead(step.status, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: json.model, stop_reason: step.stop_reason, stop_sequence: null, content: step.content, usage: { input_tokens: 10, output_tokens: 10 } }));
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
process.env.ANTHROPIC_API_KEY = 'test-key';
process.env.CLAUDE_BASE_URL = `http://127.0.0.1:${server.address().port}`;

const db = await freshDb();
const { ingestEmail } = await import('../src/mail/pipeline.js');
const { providerStatus } = await import('../src/ai/llm.js');
const { buildScenario } = await import('../src/mail/scenarios.js');

const ANALYSIS = {
  summary: 'Stahlhandel Oberrhein verschiebt BE-4711 (HX340-20) auf den 18.11.2026.',
  category: 'Lieferverzug',
  sender_type: 'Lieferant',
  confidence: 0.95,
  tasks: [{ title: 'Eillieferung anfragen', description: 'BE-4711', deadline: '2026-11-09', urgent: true, important: true, critical: false, department: 'Einkauf' }],
  events: [{ type: 'lieferverzug', po_number: 'BE-4711', material_code: 'HX340-20', new_date: '2026-11-18', machine_code: null, until_date: null, employee_name: null, customer_code: null, product_code: null, qty: null, due_date: null, note: '' }],
};

test.after(() => server.close());

test('Modus ist Claude, wenn ein API-Schlüssel gesetzt ist', async () => {
  assert.equal((await providerStatus()).chosen, 'claude');
});

test('Agentenschleife: ERP-Werkzeug, dann strukturierte Analyse', async () => {
  script = [
    { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Ich prüfe die Bestellung.' }, { type: 'tool_use', id: 'tu_1', name: 'erp_suchen', input: { bereich: 'bestellungen', suchbegriff: 'BE-4711' } }] },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_2', name: 'analyse_speichern', input: ANALYSIS }] },
  ];
  const r = await ingestEmail(buildScenario('lieferverzug'), 'Test');
  assert.match(r.mode, /^Claude/);
  assert.equal(r.analysis.events[0].new_date, '2026-11-18');
  assert.equal(db.get("SELECT eta FROM purchase_orders WHERE number = 'BE-4711'").eta, '2026-11-18');

  assert.equal(requests.length, 2);
  const first = requests[0];
  assert.match(first.url, /\/v1\/messages/);
  // Das SDK sendet den Schlüssel je nach Version als x-api-key oder als Bearer-Token
  assert.ok(first.headers['x-api-key'] === 'test-key' || first.headers.authorization === 'Bearer test-key');
  assert.match(first.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
  assert.equal(first.body.model, 'claude-opus-5-5');
  assert.equal(first.body.fallbacks, 'default');
  assert.deepEqual(first.body.thinking, { type: 'adaptive' });
  assert.deepEqual(first.body.tool_choice, { type: 'auto' });
  assert.deepEqual(first.body.tools.map((t) => t.name), ['erp_suchen', 'wissen_suchen', 'analyse_speichern']);
  assert.ok(first.body.tools.every((t) => t.strict === true));
  assert.match(first.body.messages[0].content, /<email>[\s\S]*BE-4711[\s\S]*<\/email>/);
  // Zweiter Aufruf enthält das Werkzeugergebnis mit echten ERP-Daten
  const toolResult = requests[1].body.messages[2].content[0];
  assert.equal(toolResult.type, 'tool_result');
  assert.equal(toolResult.tool_use_id, 'tu_1');
  assert.match(toolResult.content, /Stahlhandel Oberrhein/);
});

test('API-Fehler: Rückfall auf die regelbasierte Analyse', async () => {
  requests.length = 0;
  script = [{ status: 401 }];
  const r = await ingestEmail(buildScenario('reklamation'), 'Test');
  assert.equal(r.mode, 'regelbasiert (Rückfall)');
  assert.equal(r.analysis.category, 'Reklamation');
  assert.ok(db.get("SELECT * FROM events WHERE type = 'fehler' AND message LIKE '%API-Schlüssel ungültig%'"));
});

test('KI meldet erfundene Bestellnummer: keine ERP-Änderung, Prüfaufgabe', async () => {
  script = [{ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_3', name: 'analyse_speichern', input: { ...ANALYSIS, events: [{ ...ANALYSIS.events[0], po_number: 'BE-9999', material_code: 'XYZ', new_date: '2026-12-01' }] } }] }];
  const before = JSON.stringify(db.all('SELECT number, eta FROM purchase_orders'));
  const mail = { ...buildScenario('lieferverzug'), subject: 'Verzug unbekannte Bestellung' };
  const r = await ingestEmail(mail, 'Test');
  assert.equal(JSON.stringify(db.all('SELECT number, eta FROM purchase_orders')), before);
  assert.ok(db.get("SELECT * FROM tasks WHERE email_id = ? AND title LIKE 'KI-Ergebnis prüfen%'", r.id));
});
