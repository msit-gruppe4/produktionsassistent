// Teambetrieb: Konten, Rollen, Anmeldung per Cookie, Protokoll "wer", Schutz gegen Cross-Site-Anfragen.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DASHBOARD_USER = 'chef';
process.env.DASHBOARD_PASSWORD = 'Start-Passwort-123';
process.env.INGEST_TOKEN = 'maschine';
const db = await freshDb();
const { createServer, loadStarter } = await import('../src/app.js');
await loadStarter();
const server = createServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  delete process.env.DASHBOARD_USER;
  delete process.env.DASHBOARD_PASSWORD;
  delete process.env.INGEST_TOKEN;
});

async function login(username, password) {
  const res = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify({ username, password }) });
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  return { status: res.status, cookie, data: await res.json() };
}
function client(cookie) {
  return async (method, path, body, { csrf = true } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(csrf ? { 'X-Requested-With': 'fetch' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}

let admin, planer, leser, planerId;

test('Erstes Admin-Konto entsteht aus DASHBOARD_USER/DASHBOARD_PASSWORD, Cookie ist HttpOnly und SameSite', async () => {
  const res = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify({ username: 'Chef', password: 'Start-Passwort-123' }) });
  assert.equal(res.status, 200);
  const sc = res.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /SameSite=Strict/);
  admin = client(sc.split(';')[0]);
  const me = await admin('GET', '/api/me');
  assert.equal(me.data.role, 'admin');
  assert.equal(me.data.team, true);
  // Passwort steht nur als scrypt-Hash in der Datenbank
  const row = db.get("SELECT pw_hash FROM users WHERE username = 'chef'");
  assert.match(row.pw_hash, /^scrypt\$/);
  assert.ok(!row.pw_hash.includes('Start-Passwort-123'));
});

test('Admin legt Konten an, schwache Passwörter und doppelte Namen werden abgelehnt', async () => {
  assert.equal((await admin('POST', '/api/users', { username: 'anna', display_name: 'Anna Planer', role: 'planer', password: 'kurz' })).status, 400);
  const a = await admin('POST', '/api/users', { username: 'anna', display_name: 'Anna Planer', role: 'planer', password: 'Anna-Passwort-1' });
  assert.equal(a.status, 201);
  planerId = a.data.id;
  assert.equal((await admin('POST', '/api/users', { username: 'ANNA', role: 'leser', password: 'Noch-ein-Passwort' })).status, 409);
  assert.equal((await admin('POST', '/api/users', { username: 'ben', display_name: 'Ben Leser', role: 'leser', password: 'Ben-Passwort-12' })).status, 201);
  planer = client((await login('anna', 'Anna-Passwort-1')).cookie);
  leser = client((await login('ben', 'Ben-Passwort-12')).cookie);
  const list = (await admin('GET', '/api/users')).data.users;
  assert.equal(list.length, 3);
  assert.ok(list.every((u) => !('pw_hash' in u)), 'Passwort-Hashes verlassen nie den Server');
});

test('Rollen: Leser sieht alles, ändert nichts; Planer entscheidet; nur Admin verwaltet', async () => {
  assert.equal((await leser('GET', '/api/dashboard')).status, 200);
  assert.equal((await leser('POST', '/api/plan/run')).status, 403);
  assert.equal((await leser('PATCH', '/api/erp/machines/1', { status: 'Störung' })).status, 403);
  assert.equal((await leser('GET', '/api/users')).status, 403);
  assert.equal((await planer('GET', '/api/users')).status, 403);
  assert.equal((await planer('PUT', '/api/settings', { ai_mode: 'regeln' })).status, 403);
  assert.equal((await planer('POST', '/api/reset')).status, 403);
  assert.equal((await planer('POST', '/api/plan/run')).status, 200);
  // Leser darf Feedback geben und den Assistenten fragen
  const mail = db.get('SELECT id FROM emails LIMIT 1');
  assert.equal((await leser('POST', `/api/emails/${mail.id}/feedback`, { feedback: 'korrekt' })).status, 200);
});

test('Protokoll und Vorschläge zeigen, wer entschieden hat; zweite Entscheidung nennt die Kollegin', async () => {
  await planer('POST', '/api/scenarios/lieferverzug');
  const sug = (await planer('GET', '/api/suggestions')).data[0];
  assert.ok(sug);
  assert.equal((await planer('POST', `/api/suggestions/${sug.id}/accept`)).status, 200);
  assert.equal(db.get('SELECT decided_by FROM suggestions WHERE id = ?', sug.id).decided_by, 'Anna Planer');
  const again = await admin('POST', `/api/suggestions/${sug.id}/reject`);
  assert.equal(again.status, 409);
  assert.match(again.data.error, /bereits von Anna Planer .*angenommen/);
  const ev = db.get("SELECT actor FROM events WHERE type = 'entscheidung' ORDER BY id DESC LIMIT 1");
  assert.equal(ev.actor, 'Anna Planer');
  // Mail-Analyse ist eine Systemhandlung, kein Benutzer
  assert.equal(db.get("SELECT actor FROM events WHERE type = 'analyse' ORDER BY id DESC LIMIT 1").actor, null);
  // Aufgabe erledigt: mit Name
  const task = db.get("SELECT id FROM tasks WHERE status = 'offen' LIMIT 1");
  await planer('PATCH', `/api/tasks/${task.id}`, { status: 'erledigt' });
  assert.equal(db.get('SELECT done_by FROM tasks WHERE id = ?', task.id).done_by, 'Anna Planer');
  // Aufgabe übernehmen und wieder abgeben; Leser dürfen das nicht
  const open = db.get("SELECT id FROM tasks WHERE status = 'offen' LIMIT 1");
  assert.equal((await planer('PATCH', `/api/tasks/${open.id}`, { assign: true })).status, 200);
  assert.equal(db.get('SELECT assigned_to, status FROM tasks WHERE id = ?', open.id).assigned_to, 'Anna Planer');
  assert.equal(db.get('SELECT status FROM tasks WHERE id = ?', open.id).status, 'offen', 'Übernehmen ändert den Status nicht');
  assert.equal((await leser('PATCH', `/api/tasks/${open.id}`, { assign: true })).status, 403);
  assert.equal((await planer('PATCH', `/api/tasks/${open.id}`, { assign: false })).status, 200);
  assert.equal(db.get('SELECT assigned_to FROM tasks WHERE id = ?', open.id).assigned_to, null);
});

test('Live-Aktualisierung: Änderungszähler steigt bei Änderungen, nicht beim Lesen', async () => {
  const v1 = (await leser('GET', '/api/changes')).data.version;
  await leser('GET', '/api/dashboard');
  assert.equal((await leser('GET', '/api/changes')).data.version, v1);
  await planer('POST', '/api/plan/run');
  const c = (await leser('GET', '/api/changes')).data;
  assert.notEqual(c.version, v1);
  assert.equal(c.last.actor, 'Anna Planer');
  assert.ok(c.online >= 3);
});

test('Assistent: jedes Konto hat sein eigenes Gesprächsgedächtnis', async () => {
  const sid = 'gleicheSessionId1';
  await planer('POST', '/api/assistant', { session_id: sid, question: 'Was tun bei Gratbildung?' });
  assert.equal((await planer('GET', `/api/assistant/${sid}`)).data.length, 2);
  assert.equal((await leser('GET', `/api/assistant/${sid}`)).data.length, 0, 'Ben sieht Annas Chat nicht');
});

test('Schutz: ohne Sicherheits-Header kein Ändern, ohne Anmeldung kein Zugriff, Sperre nach Fehlversuchen', async () => {
  assert.equal((await planer('POST', '/api/plan/run', undefined, { csrf: false })).status, 403);
  assert.equal((await fetch(base + '/api/dashboard')).status, 401);
  const page = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(page.status, 302);
  // Nach der Anmeldung zurück zur aufgerufenen Seite, aber nur zu eigenen .html-Seiten
  const sub = await fetch(base + '/tabler.html', { redirect: 'manual' });
  assert.equal(sub.headers.get('location'), '/login.html?next=%2Ftabler.html');
  assert.equal((await fetch(base + '/vendor/icons.js', { redirect: 'manual' })).headers.get('location'), '/login.html');
  // Maschinenzugang (n8n) nur für freigegebene Endpunkte, im Protokoll als n8n
  const ok = await fetch(base + '/api/briefing', { headers: { 'X-Api-Key': 'maschine' } });
  assert.equal(ok.status, 200);
  assert.equal((await fetch(base + '/api/erp/materials', { headers: { 'X-Api-Key': 'maschine' } })).status, 401);
  // Assistent-Chat in n8n: Werkzeuge mit dem Schlüssel erreichbar, Annehmen nicht über diese Werkzeuge
  assert.equal((await fetch(base + '/api/tools/alternativen?auftrag=KA-1001', { headers: { 'X-Api-Key': 'maschine' } })).status, 200);
  assert.equal((await fetch(base + '/api/tools/erp_suchen?bereich=maschinen', { headers: { 'X-Api-Key': 'maschine' } })).status, 200);
  assert.equal((await fetch(base + '/api/tools/alternativen?auftrag=KA-1001', { headers: { 'X-Api-Key': 'falsch' } })).status, 401);
  assert.equal((await fetch(base + '/api/erp/customer_orders/1', { method: 'PATCH', headers: { 'X-Api-Key': 'maschine', 'Content-Type': 'application/json' }, body: '{"qty":1}' })).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await login('ben', 'falsch')).status, 401);
  assert.equal((await login('ben', 'Ben-Passwort-12')).status, 429, 'nach 5 Fehlversuchen gesperrt');
  assert.ok(db.get("SELECT COUNT(*) AS n FROM events WHERE type = 'sicherheit' AND source = 'Anmeldung'").n >= 5);
});

test('Konten: letzter Admin bleibt, Deaktivieren meldet ab, Passwort ändern, Abmelden', async () => {
  const me = (await admin('GET', '/api/me')).data;
  assert.equal((await admin('PATCH', `/api/users/${me.id}`, { role: 'leser' })).status, 409);
  assert.equal((await admin('DELETE', `/api/users/${me.id}`)).status, 409);
  assert.equal((await admin('PATCH', `/api/users/${planerId}`, { active: false })).status, 200);
  assert.equal((await planer('GET', '/api/dashboard')).status, 401, 'deaktiviertes Konto ist sofort abgemeldet');
  assert.equal((await admin('PATCH', `/api/users/${planerId}`, { active: true })).status, 200);
  const anna = client((await login('anna', 'Anna-Passwort-1')).cookie);
  assert.equal((await anna('POST', '/api/me/password', { old_password: 'falsch', new_password: 'Neues-Passwort-9' })).status, 403);
  assert.equal((await anna('POST', '/api/me/password', { old_password: 'Anna-Passwort-1', new_password: 'Neues-Passwort-9' })).status, 200);
  assert.equal((await login('anna', 'Neues-Passwort-9')).status, 200);
  assert.equal((await anna('POST', '/api/logout')).status, 200);
  assert.equal((await anna('GET', '/api/dashboard')).status, 401);
});

test('Demo zurücksetzen (nur Admin) behält die Konten', async () => {
  await admin('PUT', '/api/settings', { ai_mode: 'regeln', reply_address: 'antwort+produktion@example.org' });
  db.run("INSERT INTO sender_aliases (address, kind, ref_id, note) VALUES ('reset+test@example.org', 'intern', NULL, 'bleibt') ON CONFLICT(address) DO NOTHING");
  assert.equal((await admin('POST', '/api/reset')).status, 200);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM users').n, 3);
  assert.equal(JSON.parse(db.get("SELECT value FROM settings WHERE key = 'reply_address'").value), 'antwort+produktion@example.org', 'Einstellungen bleiben');
  assert.ok(db.get("SELECT id FROM sender_aliases WHERE address = 'reset+test@example.org'"), 'Absender-Zuordnungen bleiben');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM emails').n, 4, 'Beispielmails sind neu geladen');
  assert.equal((await admin('GET', '/api/me')).status, 200, 'Admin bleibt angemeldet');
});
