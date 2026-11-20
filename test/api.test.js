// Ende-zu-Ende-Test der REST-Schnittstelle über einen echten HTTP-Server.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const db = await freshDb();
const { createServer, loadStarter } = await import('../src/app.js');
await loadStarter();
const server = createServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (method, path, body, headers = {}) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
test.after(() => server.close());

test('Startzustand: Dashboard mit Beispielmails und Erstplanung', async () => {
  const { status, data } = await call('GET', '/api/dashboard');
  assert.equal(status, 200);
  assert.equal(data.kpis.orders_total, 10);
  assert.ok(data.kpis.critical_tasks >= 1);
  assert.equal(Object.keys(data.matrix).length, 4);
  assert.ok(data.plan);
  assert.equal((await call('GET', '/api/emails')).data.length, 4);
});

test('Statische Dateien und Schutz vor Pfad-Tricks', async () => {
  const ok = await fetch(base + '/');
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /KI-Produktionsassistent/);
  const bad = await fetch(base + '/..%2f..%2fpackage.json');
  assert.equal(bad.status, 404);
});

test('Mail per JSON einliefern (z. B. aus n8n) und als Rohmail', async () => {
  const r = await call('POST', '/api/emails', { from: 'instandhaltung@musterwerk-metall.example', subject: 'Störung BI-01', body: 'Die BI-01 hat eine Störung, Ausfall voraussichtlich bis 10.11.2026.' });
  assert.equal(r.status, 201);
  assert.equal(r.data.analysis.category, 'Maschinenstörung');
  assert.equal(db.get("SELECT status FROM machines WHERE code = 'BI-01'").status, 'Störung');
  const raw = 'From: einkauf@autowerk-sued.example\r\nSubject: Frage\r\nMessage-ID: <x1@test>\r\n\r\nBitte um Rueckruf bis Freitag.';
  const res = await fetch(base + '/api/emails', { method: 'POST', headers: { 'Content-Type': 'message/rfc822' }, body: raw });
  assert.equal(res.status, 201);
  const bad = await call('POST', '/api/emails', { subject: 'ohne Absender' });
  assert.equal(bad.status, 400);
});

test('Mail-Schnittstelle mit Schlüssel absichern', async () => {
  process.env.INGEST_TOKEN = 'abc';
  try {
    assert.equal((await call('POST', '/api/emails', { from: 'a@b.example', body: 'x' })).status, 401);
    assert.equal((await call('POST', '/api/emails', { from: 'a@b.example', subject: 'Hallo', body: 'Nur ein Gruß.' }, { 'X-Api-Key': 'abc' })).status, 201);
  } finally {
    delete process.env.INGEST_TOKEN;
  }
});

test('ERP-Simulator: Änderungen lösen Neuplanung aus, ungültige Eingaben werden abgelehnt', async () => {
  const pos = (await call('GET', '/api/erp/purchase_orders')).data;
  const be4712 = pos.find((p) => p.number === 'BE-4712');
  const r = await call('PATCH', `/api/erp/purchase_orders/${be4712.id}`, { eta: '2026-12-15' });
  assert.equal(r.status, 200);
  assert.ok(r.data.plan.total >= 10);
  assert.equal((await call('PATCH', `/api/erp/purchase_orders/${be4712.id}`, { eta: '15.12.2026' })).status, 400);
  // Wareneingang bucht Bestand
  const stockBefore = db.get("SELECT stock FROM materials WHERE code = 'S355-30'").stock;
  await call('PATCH', `/api/erp/purchase_orders/${be4712.id}`, { status: 'geliefert' });
  assert.equal(db.get("SELECT stock FROM materials WHERE code = 'S355-30'").stock, stockBefore + 1500);
  const o = await call('POST', '/api/erp/customer_orders', { product_id: 1, qty: 500, due_date: '2026-11-30' });
  assert.equal(o.status, 201);
  assert.match(o.data.number, /^KA-\d+$/);
  assert.equal((await call('PATCH', '/api/erp/machines/1', { status: 'kaputt' })).status, 400);
  assert.equal((await call('GET', '/api/erp/geheim')).status, 404);
});

test('Szenario per API, Vorschläge annehmen und ablehnen, Aufgaben abhaken', async () => {
  const s = await call('POST', '/api/scenarios/lieferverzug');
  assert.equal(s.status, 201);
  const sugs = (await call('GET', '/api/suggestions')).data;
  assert.ok(sugs.length >= 2);
  const rej = await call('POST', `/api/suggestions/${sugs[0].id}/reject`);
  assert.equal(rej.status, 200);
  assert.equal((await call('POST', `/api/suggestions/${sugs[0].id}/reject`)).status, 409);
  const acc = await call('POST', `/api/suggestions/${sugs[1].id}/accept`);
  assert.equal(acc.status, 200);
  const tasks = (await call('GET', '/api/tasks?status=offen')).data;
  assert.equal((await call('PATCH', `/api/tasks/${tasks[0].id}`, { status: 'erledigt' })).status, 200);
  assert.equal((await call('PATCH', `/api/tasks/${tasks[0].id}`, { status: 'egal' })).status, 400);
  assert.ok((await call('GET', '/api/events')).data.some((e) => e.type === 'entscheidung'));
});

test('Einstellungen und Zurücksetzen', async () => {
  assert.equal((await call('PUT', '/api/settings', { ai_mode: 'regeln' })).status, 200);
  assert.equal((await call('GET', '/api/status')).data.mode, 'regeln');
  assert.equal((await call('PUT', '/api/settings', { ai_mode: 'zauberei' })).status, 400);
  assert.equal((await call('POST', '/api/reset')).status, 200);
  assert.equal((await call('GET', '/api/emails')).data.length, 4);
  assert.equal(db.get("SELECT eta FROM purchase_orders WHERE number = 'BE-4711'").eta, db.get("SELECT original_eta FROM purchase_orders WHERE number = 'BE-4711'").original_eta);
});

test('ERP-Navigation: Detailseiten zu jedem Beleg und Stammdatensatz, gefilterte Listen', async () => {
  const lk = (await call('GET', '/api/lookup')).data;
  assert.ok(lk.orders.includes('KA-1009') && lk.machines.includes('PR-01') && lk.materials.includes('HX340-20'));
  const keys = { auftrag: lk.orders, bestellung: lk.purchase_orders, artikel: lk.products, maschine: lk.machines, material: lk.materials, kunde: lk.customers.map((c) => c.code), lieferant: lk.suppliers.map((s) => s.id), mitarbeiter: lk.employees.map((e) => e.id) };
  for (const [kind, list] of Object.entries(keys)) {
    for (const key of list) assert.equal((await call('GET', `/api/detail/${kind}/${encodeURIComponent(key)}`)).status, 200, `${kind} ${key}`);
  }
  const o = (await call('GET', '/api/detail/auftrag/KA-1009')).data;
  assert.equal(o.order.customer_code, 'K3');
  assert.ok(o.bom[0].need > 0 && Array.isArray(o.entries) && Array.isArray(o.history));
  assert.equal((await call('GET', '/api/detail/auftrag/KA-9999')).status, 404);
  assert.equal((await call('GET', '/api/detail/geheim/1')).status, 404);
  const gef = (await call('GET', '/api/list/auftraege?filter=gefaehrdet')).data;
  assert.ok(gef.orders.every((x) => ['verspätet', 'blockiert', 'nicht einplanbar'].includes(x.plan_state)));
  const alle = (await call('GET', '/api/list/auftraege?filter=alle')).data.orders.length;
  assert.ok(alle >= gef.orders.length);
  assert.ok((await call('GET', '/api/list/bestellungen?filter=verspaetet')).data.purchase_orders.every((p) => p.status === 'verspätet'));
});

test('Eigene Werte: Auftrag von Hand ändern mit Was-wäre-wenn, Vorschlag vor dem Annehmen anpassen', async () => {
  const before = db.get("SELECT * FROM customer_orders WHERE number = 'KA-1008'");
  // Was-wäre-wenn speichert nichts
  const sim = await call('POST', `/api/erp/customer_orders/${before.id}/simulate`, { qty: before.qty + 500, due_date: before.due_date });
  assert.equal(sim.status, 200);
  assert.match(sim.data.text, /KA-1008 mit der Änderung: .*Gesamt danach: \d+ pünktlich/);
  assert.equal(db.get('SELECT qty FROM customer_orders WHERE id = ?', before.id).qty, before.qty);
  assert.equal((await call('POST', `/api/erp/customer_orders/${before.id}/simulate`, { qty: -5 })).status, 400);
  assert.equal((await call('POST', `/api/erp/customer_orders/${before.id}/simulate`, {})).status, 400);
  // Von Hand speichern
  assert.equal((await call('PATCH', `/api/erp/customer_orders/${before.id}`, { qty: before.qty + 500 })).status, 200);
  assert.equal(db.get('SELECT qty FROM customer_orders WHERE id = ?', before.id).qty, before.qty + 500);

  // Kunde bittet um 2.700 Stk, der Mensch nimmt nach Rücksprache mit 3.300 an
  const cust = db.get("SELECT c.email FROM customers c JOIN customer_orders o ON o.customer_id = c.id WHERE o.number = 'KA-1008'");
  const mail = await call('POST', '/api/emails', { from: cust.email, subject: 'Mengenänderung KA-1008', body: 'Bitte reduzieren Sie die Menge im Auftrag KA-1008 (P-110) auf 2.700 Stück.' });
  const sug = db.get("SELECT * FROM suggestions WHERE email_id = ? AND type = 'auftragsaenderung'", mail.data.id);
  assert.ok(sug, JSON.stringify(mail.data.reaction));
  const s2 = await call('POST', `/api/suggestions/${sug.id}/simulate`, { changes: { qty: 3300 } });
  assert.equal(s2.status, 200);
  assert.match(s2.data.text, /Gesamt danach/);
  assert.equal((await call('POST', `/api/suggestions/${sug.id}/simulate`, { changes: { qty: 0 } })).status, 400);
  const acc = await call('POST', `/api/suggestions/${sug.id}/accept`, { changes: { qty: 3300 } });
  assert.equal(acc.status, 200);
  assert.equal(db.get("SELECT qty FROM customer_orders WHERE number = 'KA-1008'").qty, 3300);
  assert.match(db.get('SELECT detail FROM suggestions WHERE id = ?', sug.id).detail, /Vor der Annahme angepasst: Menge 3\.300 statt 2\.700/);
  assert.match(db.get("SELECT message FROM events WHERE type = 'entscheidung' ORDER BY id DESC LIMIT 1").message, /mit Anpassung angenommen \(Menge 3\.300 statt 2\.700\)/);

  // Vorschläge ohne Menge oder Termin (z. B. Ersatzmaterial) lassen sich nicht anpassen, nur annehmen oder ablehnen
  const ers = db.get("SELECT id FROM suggestions WHERE status = 'offen' AND type IN ('ersatzmaterial', 'kundeninfo', 'alternativprodukt') LIMIT 1");
  if (ers) {
    assert.equal((await call('POST', `/api/suggestions/${ers.id}/accept`, { changes: { qty: 5 } })).status, 400);
    assert.equal(db.get('SELECT status FROM suggestions WHERE id = ?', ers.id).status, 'offen');
  }
  // Bestellvorschlag: Menge anpassen
  const po = db.get("SELECT * FROM suggestions WHERE status = 'offen' AND type = 'bestellung' LIMIT 1");
  if (po) {
    const n = db.get('SELECT COUNT(*) AS n FROM purchase_orders').n;
    assert.equal((await call('POST', `/api/suggestions/${po.id}/simulate`, { changes: { qty: 2222 } })).status, 200);
    assert.equal((await call('POST', `/api/suggestions/${po.id}/accept`, { changes: { qty: 2222 } })).status, 200);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM purchase_orders').n, n + 1);
    assert.equal(db.get('SELECT qty FROM purchase_orders ORDER BY id DESC LIMIT 1').qty, 2222);
  }
});

test('Kundennachricht bei Terminrisiko: Entwurf, manuell versenden, vermerken, nicht doppelt vorschlagen', async () => {
  // Lieferverzug erzeugen, damit Aufträge verspätet sind
  db.run("UPDATE purchase_orders SET eta = '2026-12-04', status = 'verspätet' WHERE number IN ('BE-4711', 'BE-4716')");
  await call('POST', '/api/plan/run');
  const dash = (await call('GET', '/api/dashboard')).data;
  const late = dash.problemOrders.find((o) => o.plan_state === 'verspätet');
  assert.ok(late, 'es gibt einen verspäteten Auftrag');
  assert.equal(late.notice.needed, true);

  const draft = (await call('GET', `/api/kundennachricht/${late.number}`)).data;
  assert.match(draft.to, /@/);
  assert.match(draft.subject, new RegExp(`Terminänderung zu Ihrem Auftrag ${late.number}`));
  assert.match(draft.body, /Sehr geehrte Damen und Herren/);
  assert.match(draft.body, new RegExp(late.number));
  assert.match(draft.body, /Teillieferung/);
  assert.match(draft.body, /fertiggestellt und versandbereit/);
  assert.ok(!/Stahlhandel|Bestand|BE-47/.test(draft.body), 'keine internen Details (Lieferant, Bestände, Bestellnummern) an den Kunden');
  assert.equal(draft.promised_date, late.planned_end);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM customer_notices').n, 0, 'Entwurf abrufen sendet und speichert nichts');

  // Aufgabe "Kunde informieren" über den Vorschlag anlegen, dann als gesendet vermerken
  const info = db.get("SELECT id FROM suggestions WHERE status = 'offen' AND type = 'kundeninfo' AND title LIKE ?", `%${late.number}%`);
  if (info) await call('POST', `/api/suggestions/${info.id}/accept`);
  const sent = await call('POST', `/api/kundennachricht/${late.number}`, { subject: draft.subject, body: draft.body + '\nPS: von Hand ergänzt.' });
  assert.equal(sent.status, 201);
  const n = db.get('SELECT * FROM customer_notices ORDER BY id DESC LIMIT 1');
  assert.equal(n.promised_date, late.planned_end);
  assert.match(n.body, /von Hand ergänzt/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM tasks WHERE status = 'offen' AND title LIKE ? AND title LIKE '%informieren%'", `%${late.number}%`).n, 0, 'Aufgabe erledigt');
  assert.ok(db.get("SELECT id FROM events WHERE type = 'kundeninfo' AND message LIKE ?", `%${late.number}%`));

  // Zum selben Stand wird nicht erneut vorgeschlagen, der Auftrag gilt als informiert
  await call('POST', '/api/plan/run');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM suggestions WHERE status = 'offen' AND type = 'kundeninfo' AND title LIKE ?", `%${late.number}%`).n, 0);
  const det = (await call('GET', `/api/detail/auftrag/${late.number}`)).data;
  assert.equal(det.notice.current, true);
  assert.equal(det.notice.needed, false);

  // Ändert sich der Termin danach erneut, muss der Kunde neu informiert werden
  db.run("UPDATE purchase_orders SET eta = '2026-12-09' WHERE number IN ('BE-4711', 'BE-4716')");
  await call('POST', '/api/plan/run');
  const det2 = (await call('GET', `/api/detail/auftrag/${late.number}`)).data;
  if (det2.order.planned_end !== late.planned_end) {
    assert.equal(det2.notice.changed_since, true);
    assert.equal(det2.notice.needed, true);
  }
  // Blockierter Auftrag: Entwurf ohne festen Termin
  const blocked = (await call('GET', '/api/dashboard')).data.problemOrders.find((o) => o.plan_state === 'blockiert');
  if (blocked) {
    const d2 = (await call('GET', `/api/kundennachricht/${blocked.number}`)).data;
    assert.match(d2.subject, /Terminrisiko/);
    assert.match(d2.body, /verbindlichen neuen Termin können wir Ihnen im Moment noch nicht nennen/);
    assert.equal(d2.promised_date, null);
  }
  assert.equal((await call('GET', '/api/kundennachricht/KA-9999')).status, 404);
});

test('Werkzeuge für den Assistent-Chat (n8n): lesen, Alternativen prüfen, Vorschlag nur anlegen', async () => {
  const s = await call('GET', '/api/tools/erp_suchen?bereich=kundenauftraege&suchbegriff=KA-1001');
  assert.equal(s.status, 200);
  assert.ok(JSON.stringify(s.data).includes('KA-1001'));
  const d = await call('GET', '/api/tools/erp_detail?art=auftrag&schluessel=KA-1001');
  assert.equal(d.status, 200);
  const a = await call('GET', '/api/tools/alternativen?auftrag=KA-1001');
  assert.equal(a.status, 200);
  const hx = a.data.materialien.find((m) => m.material === 'HX340-20');
  assert.ok(hx, 'Material HX340-20 im Auftrag');
  const sub = hx.ersatzmaterialien.find((e) => e.ersatz === 'HX420-20');
  assert.equal(sub.kundenfreigabe_noetig, true);
  // unzulässiger Ersatz wird abgelehnt
  const bad = await call('POST', '/api/tools/vorschlag_ersatzmaterial', { auftrag: 'KA-1001', material: 'HX340-20', ersatz: 'S420-30' });
  assert.match(bad.data.error, /kein zulässiger Ersatz/);
  // zulässiger Ersatz: offener Vorschlag, ERP unverändert
  const before = db.all('SELECT * FROM order_material_overrides').length;
  const p = await call('POST', '/api/tools/vorschlag_ersatzmaterial', { auftrag: 'KA-1001', material: 'HX340-20', ersatz: 'HX420-20', begruendung: 'Test' });
  assert.equal(p.status, 200);
  assert.equal(p.data.status, 'offen');
  assert.equal(db.all('SELECT * FROM order_material_overrides').length, before);
  const row = db.get('SELECT * FROM suggestions WHERE id = ?', p.data.vorschlag_id);
  assert.equal(row.status, 'offen');
  assert.equal(JSON.parse(row.action_json).source, 'chat');
  // zweimal anfragen legt keinen zweiten Vorschlag an
  const again = await call('POST', '/api/tools/vorschlag_ersatzmaterial', { auftrag: 'KA-1001', material: 'HX340-20', ersatz: 'HX420-20' });
  assert.equal(again.data.vorschlag_id, p.data.vorschlag_id);
  // Neuplanung verwirft den angefragten Vorschlag nicht
  await call('POST', '/api/plan/run', {});
  assert.equal(db.get('SELECT status FROM suggestions WHERE id = ?', p.data.vorschlag_id).status, 'offen');
});

test('Assistent-Chat: Frage geht an n8n, bei Ausfall antwortet der eingebaute Assistent', async () => {
  const http = await import('node:http');
  let got = null;
  const fake = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got = { key: req.headers['x-api-key'], body: JSON.parse(b) }; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ output: 'Antwort aus n8n [ERP: Aufträge]' })); });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  process.env.N8N_CHAT_URL = `http://127.0.0.1:${fake.address().port}/webhook/produktionsassistent-chat`;
  process.env.N8N_WEBHOOK_TOKEN = 'geheim-test';
  try {
    const ok = await call('POST', '/api/assistant', { session_id: 'testsitzung1', question: 'Welche Aufträge sind verspätet?' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.answer, 'Antwort aus n8n [ERP: Aufträge]');
    assert.match(ok.data.mode, /n8n AI Agent/);
    assert.equal(got.key, 'geheim-test');
    assert.equal(got.body.chatInput, 'Welche Aufträge sind verspätet?');
    fake.close();
    process.env.N8N_CHAT_URL = 'http://127.0.0.1:9/nicht-da';
    const fb = await call('POST', '/api/assistant', { session_id: 'testsitzung1', question: 'Welche Aufträge sind verspätet?' });
    assert.equal(fb.status, 200);
    assert.match(fb.data.mode, /Rückfall/);
    assert.ok(fb.data.answer.length > 10);
  } finally {
    delete process.env.N8N_CHAT_URL;
    delete process.env.N8N_WEBHOOK_TOKEN;
    fake.close();
  }
});
