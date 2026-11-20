// Postfach im ERP: Spiegel nur für Plus-Adressen des Projektpostfachs, Testmail als Kunde über n8n.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const db = await freshDb();
db.setSetting('reply_address', 'projekt.test+produktion@gmail.com');
db.run("INSERT INTO sender_aliases (address, kind, ref_id, note) VALUES ('projekt.test+autowerk@gmail.com', 'kunde', 1, 'Test')");
db.run("INSERT INTO sender_aliases (address, kind, ref_id, note) VALUES ('privat@freemail.example', 'kunde', 2, 'kein Plus')");
const mb = await import('../src/mailbox.js');

test('Spiegel übernimmt nur Plus-Adressen des Projektpostfachs und entfernt Links', () => {
  const r = mb.mirrorMails([
    { id: 'm1', to: 'projekt.test+freigabe@gmail.com', from: 'projekt.test@gmail.com', subject: 'Freigabe nötig', text: 'Approve: https://n8n.example/webhook/abc', date: '2026-11-18T10:00:00Z' },
    { id: 'm2', to: 'projekt.test@gmail.com', from: 'bank@example.com', subject: 'Privat', text: 'geheim' },
    { id: 'm3', to: 'fremd+alarm@gmail.com', from: 'x@example.com', subject: 'Fremdes Plus', text: 'nein' },
    { id: 'm1', to: 'projekt.test+freigabe@gmail.com', subject: 'doppelt' },
  ]);
  assert.deepEqual(r, { added: 1, skipped: 2 });
  const list = mb.listMirror();
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'Freigabe');
  assert.doesNotMatch(list[0].body, /https?:/);
  assert.match(list[0].body, /Link entfernt/);
  assert.equal(list[0].sent_at, '2026-11-18 11:00:00'); // UTC 10:00 = 11:00 deutsche Zeit
});

test('Absenderliste enthält nur Plus-Adressen; Mail wird korrekt gebaut und an n8n übergeben', async () => {
  const opts = mb.senderOptions();
  assert.equal(opts.length, 1);
  assert.equal(opts[0].address, 'projekt.test+autowerk@gmail.com');
  let got = null;
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got = { body: JSON.parse(b), key: req.headers['x-api-key'] }; res.end('{"ok":true}'); }); });
  await new Promise((r) => srv.listen(0, r));
  process.env.N8N_SEND_URL = `http://127.0.0.1:${srv.address().port}/webhook/senden`;
  process.env.N8N_WEBHOOK_TOKEN = 'tok';
  try {
    await assert.rejects(mb.sendAs({ alias_id: 999, subject: 'x', body: 'y' }), /Absender unbekannt/);
    const r = await mb.sendAs({ alias_id: opts[0].id, subject: 'Abruf über 2.000 Stück', body: 'Bitte liefern Sie bis Freitag.' });
    assert.equal(r.to, 'projekt.test+produktion@gmail.com');
    assert.equal(got.key, 'tok');
    const raw = Buffer.from(got.body.raw, 'base64url').toString('utf-8');
    assert.match(raw, /^From: .*<projekt\.test\+autowerk@gmail\.com>/m);
    assert.match(raw, /^To: projekt\.test\+produktion@gmail\.com/m);
    assert.match(raw, /^Subject: =\?UTF-8\?B\?/m);
    const bodyB64 = raw.split('\r\n\r\n')[1].replace(/\r\n/g, '');
    assert.equal(Buffer.from(bodyB64, 'base64').toString('utf-8'), 'Bitte liefern Sie bis Freitag.');
  } finally { srv.close(); delete process.env.N8N_SEND_URL; }
});
