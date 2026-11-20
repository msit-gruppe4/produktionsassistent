// Assistent-Chat über n8n (Workflow 4): Weiterleitung und Rückfall, wenn n8n nicht antwortet.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

await freshDb();
delete process.env.GEMINI_API_KEY;
const { askChat, chatHistory } = await import('../src/ai/assistant.js');

test('Chat geht an n8n, Antwort und Verlauf werden gespeichert', async () => {
  let got = null;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c));
    req.on('end', () => { got = { body: JSON.parse(b), key: req.headers['x-api-key'] }; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ output: 'Antwort aus n8n' })); });
  });
  await new Promise((r) => srv.listen(0, r));
  process.env.N8N_CHAT_URL = `http://127.0.0.1:${srv.address().port}/webhook/test-chat`;
  process.env.N8N_WEBHOOK_TOKEN = 'testtoken';
  try {
    const r = await askChat('chattest_ok1', 'Welche Aufträge sind verspätet?', { name: 'Test', role: 'planer' });
    assert.equal(r.answer, 'Antwort aus n8n');
    assert.match(r.mode, /n8n/);
    assert.equal(got.body.chatInput, 'Welche Aufträge sind verspätet?');
    assert.equal(got.body.sessionId, 'chattest_ok1');
    assert.equal(got.key, 'testtoken');
    assert.equal(chatHistory('chattest_ok1').length, 2);
  } finally { srv.close(); }
});

test('n8n nicht erreichbar: eingebauter Assistent antwortet (Rückfall)', async () => {
  process.env.N8N_CHAT_URL = 'http://127.0.0.1:9/webhook/nicht-da';
  const r = await askChat('chattest_down1', 'Was sagt die Richtlinie zu Ersatzmaterial?');
  assert.match(r.mode, /^Rückfall: eingebauter Assistent/);
  assert.ok(r.answer.length > 10);
  delete process.env.N8N_CHAT_URL;
});
