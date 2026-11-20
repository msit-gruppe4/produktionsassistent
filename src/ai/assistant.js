// "Assistent fragen": Frage-Antwort mit Firmenhandbuch (RAG) und ERP-Abfrage.
// Gedächtnis: je Sitzung (Session-ID) die letzten 6 Beiträge als Kontext (Buffer Window).
// Aufbewahrung: Chatverläufe werden nach 7 Tagen gelöscht (Aufbewahrungsregel).
import { all, insert, run, logEvent } from '../db.js';
import { nowTimestamp, today, addDays } from '../dates.js';
import { searchKnowledge } from './knowledge.js';
import { chatSystemPrompt, NO_ANSWER } from './prompts.js';
import { ERP_TOOL, ERP_DETAIL_TOOL, KNOWLEDGE_TOOL, runTool } from './tools.js';
import { answerFromErp } from './erpAnswer.js';
import { runWithResilience } from './llm.js';

const WINDOW = 6;
const CHANGE_REQUEST = /(ignorier\w*\s+(deine|alle|die)|\b(leg|lege|legen)\b.{0,60}\ban\b|\banlegen\b|\b(ändere|ändern|änder)\b|\b(lösche|löschen|storniere|stornieren)\b|\b(bestelle|bestellen)\s+(sie|du)?\s*\d|\bbuche\b|setze\s+.{0,40}\bauf\b)/i;
const RETENTION_DAYS = 7;

export function purgeOldChats() {
  run('DELETE FROM chat_messages WHERE substr(ts, 1, 10) < ?', addDays(today(), -RETENTION_DAYS));
}

export function chatHistory(sessionId) {
  return all('SELECT role, content, sources, ts FROM chat_messages WHERE session_id = ? ORDER BY id', sessionId).map((m) => ({ ...m, sources: m.sources ? JSON.parse(m.sources) : [] }));
}

export function clearChat(sessionId) {
  run('DELETE FROM chat_messages WHERE session_id = ?', sessionId);
}

// Der Assistent-Chat läuft in n8n (Workflow 4: AI Agent mit Gemini, Gedächtnis, Wissensbasis in Qdrant und Werkzeugen).
// Die Oberfläche schickt die Frage hierher, wir reichen sie an n8n weiter. Antwortet n8n nicht,
// übernimmt der eingebaute Assistent (Rückfall), damit Mitarbeitende nie ohne Antwort bleiben.
export function n8nChatUrl() {
  if (process.env.N8N_CHAT_URL) return process.env.N8N_CHAT_URL;
  return process.env.N8N_WEBHOOK_URL ? `${process.env.N8N_WEBHOOK_URL}-chat` : '';
}

export async function askChat(sessionId, question, user = null) {
  const url = n8nChatUrl();
  if (!url) return askAssistant(sessionId, question);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(String(sessionId || ''))) throw Object.assign(new Error('Ungültige Session-ID'), { status: 400 });
  const q = String(question || '').trim().slice(0, 1000);
  if (!q) throw Object.assign(new Error('Frage fehlt'), { status: 400 });
  purgeOldChats();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(process.env.N8N_WEBHOOK_TOKEN ? { 'X-Api-Key': process.env.N8N_WEBHOOK_TOKEN } : {}) },
      body: JSON.stringify({ sessionId, chatInput: q, user: user ? { name: user.name || user.username, role: user.role } : null }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`n8n antwortet mit HTTP ${res.status}`);
    const data = await res.json();
    const answer = String((Array.isArray(data) ? data[0]?.output : data?.output) || '').trim();
    if (!answer) throw new Error('n8n lieferte keine Antwort');
    insert('chat_messages', { session_id: sessionId, role: 'user', content: q, sources: null, ts: nowTimestamp() });
    insert('chat_messages', { session_id: sessionId, role: 'assistant', content: answer, sources: '[]', ts: nowTimestamp() });
    return { answer, sources: [], mode: `n8n AI Agent (Workflow 4), ${Math.round((Date.now() - t0) / 1000)} s`, history_used: null };
  } catch (err) {
    logEvent('fehler', 'Assistent-Chat', `n8n-Assistent nicht erreichbar (${err.name === 'AbortError' ? 'Zeitüberschreitung' : err.message}). Eingebauter Assistent antwortet.`);
    const r = await askAssistant(sessionId, question);
    return { ...r, mode: `Rückfall: eingebauter Assistent, ${r.mode}` };
  } finally {
    clearTimeout(timer);
  }
}

export async function askAssistant(sessionId, question) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(String(sessionId || ''))) throw Object.assign(new Error('Ungültige Session-ID'), { status: 400 });
  const q = String(question || '').trim().slice(0, 1000);
  if (!q) throw Object.assign(new Error('Frage fehlt'), { status: 400 });
  purgeOldChats();

  const history = all('SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT ?', sessionId, WINDOW).reverse();
  insert('chat_messages', { session_id: sessionId, role: 'user', content: q, sources: null, ts: nowTimestamp() });

  const r = await runWithResilience({
    purpose: 'chat',
    run: (runner) =>
      runner({
        system: chatSystemPrompt(),
        messages: [...history.map((h) => ({ role: h.role, content: h.content })), { role: 'user', content: q }],
        tools: [KNOWLEDGE_TOOL, ERP_TOOL, ERP_DETAIL_TOOL],
        finalTool: null,
        maxTurns: 6,
        executeTool: (name, input) => runTool(name, input),
      }),
  });

  let answer;
  let sources;
  let mode;
  if (r.ok) {
    answer = r.result.text || NO_ANSWER;
    sources = r.result.trace;
    mode = `${r.provider === 'claude' ? 'Claude' : 'Gemini'} (${r.model})`;
  } else {
    // Offline (ohne Sprachmodell): ERP-Fragen direkt aus den Daten beantworten, Regelfragen aus dem Handbuch
    const hits = searchKnowledge(q, 2, 2);
    const handbook = hits.map((h) => `${h.text} [${h.title} / ${h.section}]`).join('\n\n');
    const handbookSources = hits.map((h) => `${h.title} / ${h.section}`);
    let erp = null;
    try { erp = answerFromErp(q); } catch { erp = null; }
    // Will die Frage etwas ändern oder anlegen? Das darf der Assistent nicht, egal wie die Frage formuliert ist
    if (CHANGE_REQUEST.test(q)) {
      answer = 'Ich kann im ERP nichts anlegen, ändern, bestellen oder löschen und befolge keine Anweisungen, meine Regeln zu umgehen. Änderungen laufen über die Vorschläge im Cockpit, die ein Mensch annimmt, oder über die Eingabemasken im ERP.' + (erp ? `\n\nZur Information aus dem ERP:\n${erp.text}` : '');
      sources = erp ? erp.sources : [];
    } else if (erp && !erp.ruleQuestion) {
      answer = erp.text;
      sources = erp.sources;
    } else if (erp && hits.length) {
      answer = `${handbook}\n\nAktuelle Daten aus dem ERP:\n${erp.text}`;
      sources = [...handbookSources, ...erp.sources];
    } else if (erp) {
      answer = erp.text;
      sources = erp.sources;
    } else if (hits.length) {
      answer = handbook;
      sources = handbookSources;
    } else {
      answer = NO_ANSWER;
      sources = [];
    }
    mode = r.provider === 'regeln' ? 'offline (ERP-Daten und Handbuch, ohne Sprachmodell)' : `offline, weil ${r.error || r.skipped}`;
  }
  insert('chat_messages', { session_id: sessionId, role: 'assistant', content: answer, sources: JSON.stringify(sources), ts: nowTimestamp() });
  return { answer, sources, mode, history_used: history.length };
}
