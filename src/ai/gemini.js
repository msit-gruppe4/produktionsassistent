// Anbieter Google Gemini über die REST-Schnittstelle (generateContent mit Function Calling).
// Gleiche Werkzeuge und gleiche Agentenschleife wie bei Claude, damit sich beide vergleichen lassen.

export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
// Ausweichmodell, wenn das Hauptmodell überlastet ist (503, Zeitüberschreitung). Leer setzen = kein Ausweichen.
export const GEMINI_FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL ?? 'gemini-flash-lite-latest';
const BASE = () => process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com';
const TIMEOUT_MS = 60_000;

export function geminiAvailable() {
  return !!process.env.GEMINI_API_KEY;
}

// JSON-Schema in das Schema-Format von Gemini übersetzen (Typen groß, nullable statt Typ-Liste, keine additionalProperties)
export function toGeminiSchema(s) {
  if (!s || typeof s !== 'object') return s;
  const out = {};
  let type = s.type;
  if (Array.isArray(type)) {
    const nonNull = type.filter((t) => t !== 'null');
    if (type.includes('null')) out.nullable = true;
    type = nonNull[0];
  }
  if (type) out.type = String(type).toUpperCase();
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum;
  if (s.properties) {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
    if (s.required) out.required = s.required;
  }
  if (s.items) out.items = toGeminiSchema(s.items);
  return out;
}

// Mindestabstand zwischen zwei Anfragen an Gemini. Der kostenlose Tarif erlaubt nur wenige Anfragen pro Minute;
// ohne Abstand lösen gleichzeitige Mails und Chatfragen sofort Fehler 429 aus. 0 = kein Abstand (bezahlter Tarif).
const MIN_INTERVAL_MS = Number(process.env.GEMINI_MIN_INTERVAL_MS ?? 4500);
let slot = Promise.resolve();
let lastCall = 0;
function throttle() {
  const p = slot.then(async () => {
    const wait = lastCall + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
  });
  slot = p.catch(() => {});
  return p;
}

// Aus der Fehlermeldung bei 429 lesen, wie lange Google warten möchte und welches Kontingent erschöpft ist
function quotaInfo(text) {
  try {
    const d = JSON.parse(text);
    const details = d?.error?.details || [];
    const retry = details.find((x) => String(x['@type'] || '').includes('RetryInfo'))?.retryDelay;
    const quota = details.find((x) => String(x['@type'] || '').includes('QuotaFailure'))?.violations?.[0]?.quotaId || '';
    return { retrySec: retry ? parseFloat(retry) : null, quota, perDay: /PerDay/i.test(quota) };
  } catch {
    return { retrySec: null, quota: '', perDay: false };
  }
}

// Erst das Hauptmodell, bei vorübergehenden Störungen (Überlastung, Zeitüberschreitung) das Ausweichmodell
// Nach einer Störung des Hauptmodells 10 Minuten direkt das Ausweichmodell nehmen. Sonst würde jede Runde
// der Agentenschleife erneut auf das überlastete Modell warten (mehrere Minuten pro Mail).
const PRIMARY_PAUSE_MS = 10 * 60_000;
let primaryDownUntil = 0;
export function resetGeminiFallback() {
  primaryDownUntil = 0;
}

async function call(body) {
  const usePrimary = !GEMINI_FALLBACK_MODEL || Date.now() >= primaryDownUntil;
  const models = [...new Set([usePrimary ? GEMINI_MODEL : null, GEMINI_FALLBACK_MODEL].filter(Boolean))];
  let lastErr;
  for (const model of models) {
    try {
      return await callModel(model, body);
    } catch (err) {
      lastErr = err;
      if (err.permanent) throw err; // z. B. falscher Schlüssel: Ausweichen hilft nicht
      if (model === GEMINI_MODEL) primaryDownUntil = Date.now() + PRIMARY_PAUSE_MS;
    }
  }
  throw lastErr;
}

async function callModel(model, body) {
  const url = `${BASE()}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  for (let attempt = 0; attempt < 2; attempt++) {
    await throttle();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: JSON.stringify(body), signal: ctrl.signal });
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 0) continue; // einmal wiederholen (Netzwerk, Zeitüberschreitung)
      throw new Error(`Gemini (${model}): keine Antwort (${err.name === 'AbortError' ? 'Zeitüberschreitung' : err.message})`);
    }
    clearTimeout(timer);
    if (res.ok) return res.json();
    const text = await res.text();
    // Kontingent pro Minute überschritten: so lange warten, wie Google angibt (höchstens 30 s), dann noch einmal
    if (res.status === 429 && attempt === 0) {
      const q = quotaInfo(text);
      if (!q.perDay) {
        await new Promise((r) => setTimeout(r, Math.min(30, Math.max(2, q.retrySec ?? 10)) * 1000));
        continue;
      }
      throw Object.assign(new Error(`Gemini (${model}): Tageskontingent erschöpft (${q.quota || '429'})`), { permanent: false });
    }
    // Nur vorübergehende Fehler wiederholen (Retry), dauerhafte sofort melden
    if ([500, 502, 503, 504].includes(res.status) && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    // 404 (Modell unbekannt) beim Ausweichmodell soll nicht als Schlüsselfehler gelten
    throw Object.assign(new Error(`Gemini (${model}): API-Fehler ${res.status}: ${text.slice(0, 200)}`), { permanent: res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 404 });
  }
  throw new Error(`Gemini (${model}): keine Antwort`);
}

// history: [{ role: 'user'|'assistant', content: string }]
export async function runAgentGemini({ system, messages: history, tools, finalTool = null, maxTurns = 8, executeTool }) {
  const contents = history.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.content) }] }));
  const trace = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  const functionDeclarations = tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.input_schema) }));
  let reminded = false;

  for (let turn = 0; turn < maxTurns; turn++) {
    const data = await call({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      tools: [{ functionDeclarations }],
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      generationConfig: { temperature: 0.2 },
    });
    usage.input_tokens += data.usageMetadata?.promptTokenCount || 0;
    usage.output_tokens += (data.usageMetadata?.candidatesTokenCount || 0) + (data.usageMetadata?.thoughtsTokenCount || 0);
    const cand = data.candidates?.[0];
    if (!cand?.content) throw new Error(`Gemini: leere Antwort (${cand?.finishReason || data.promptFeedback?.blockReason || 'unbekannt'})`);
    contents.push(cand.content); // unverändert zurückgeben (enthält ggf. thoughtSignature)
    const parts = cand.content.parts || [];
    const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);

    if (finalTool) {
      const final = calls.find((c) => c.name === finalTool);
      if (final) {
        trace.push(finalTool);
        return { final: final.args || {}, trace, usage, model: data.modelVersion || GEMINI_MODEL };
      }
    }
    if (calls.length) {
      contents.push({
        role: 'user',
        parts: calls.map((c) => {
          trace.push(`${c.name}(${JSON.stringify(c.args || {})})`);
          const r = executeTool(c.name, c.args || {});
          return { functionResponse: { ...(c.id ? { id: c.id } : {}), name: c.name, response: { result: r } } };
        }),
      });
      continue;
    }
    const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('\n').trim();
    if (!finalTool) return { text, trace, usage, model: data.modelVersion || GEMINI_MODEL };
    if (reminded) break;
    reminded = true;
    contents.push({ role: 'user', parts: [{ text: `Bitte gib das Ergebnis jetzt über die Funktion ${finalTool} ab.` }] });
  }
  throw new Error('Gemini: Iterationsgrenze erreicht, kein Ergebnis.');
}
