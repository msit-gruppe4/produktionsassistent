// Zentrale KI-Steuerung: Anbieterwahl, Resilienz und Monitoring.
//  - Anbieter: Claude, Gemini oder regelbasiert (offline), einstellbar
//  - Timeout und Wiederholung stecken in den Anbieter-Modulen
//  - Circuit Breaker: nach 3 Fehlern in Folge wird der Anbieter 5 Minuten lang nicht mehr gefragt
//  - Harte Kostengrenze: Tagesbudget, danach nur noch regelbasiert
//  - Rückfall (Fallback) auf die regelbasierte Analyse bei jedem Fehler
//  - Jeder Aufruf landet mit Latenz, Tokens, Kosten und Ergebnis in der Tabelle ai_calls
import { insert, get, getSetting, logEvent } from '../db.js';
import { nowTimestamp, today } from '../dates.js';
import { claudeAvailable, runAgentClaude, CLAUDE_MODEL } from './claude.js';
import { geminiAvailable, runAgentGemini, GEMINI_MODEL } from './gemini.js';

// Preise in US-Dollar je 1 Mio. Tokens (Eingabe, Ausgabe). Claude laut Preisliste, Gemini als Annahme (anpassbar).
const PRICES = {
  claude: [Number(process.env.CLAUDE_PRICE_IN || 4), Number(process.env.CLAUDE_PRICE_OUT || 20)],
  gemini: [Number(process.env.GEMINI_PRICE_IN || 0.1), Number(process.env.GEMINI_PRICE_OUT || 0.4)],
};

export function estimateCost(provider, usage) {
  const p = PRICES[provider];
  if (!p || !usage) return 0;
  return ((usage.input_tokens || 0) * p[0] + (usage.output_tokens || 0) * p[1]) / 1_000_000;
}

// ---------- Circuit Breaker ----------
const BREAKER_LIMIT = 3;
const BREAKER_MS = 5 * 60 * 1000;
const breakers = { claude: { fails: 0, openUntil: 0 }, gemini: { fails: 0, openUntil: 0 } };

export function breakerState() {
  const now = Date.now();
  return Object.fromEntries(Object.entries(breakers).map(([k, b]) => [k, { fails: b.fails, open: b.openUntil > now, openUntil: b.openUntil > now ? new Date(b.openUntil).toISOString() : null }]));
}
export function resetBreakers() {
  for (const b of Object.values(breakers)) Object.assign(b, { fails: 0, openUntil: 0 });
}
function breakerOk(p) {
  const b = breakers[p];
  if (b.openUntil && Date.now() < b.openUntil) return false;
  if (b.openUntil && Date.now() >= b.openUntil) Object.assign(b, { fails: BREAKER_LIMIT - 1, openUntil: 0 }); // halboffen: ein Versuch
  return true;
}
function breakerSuccess(p) {
  Object.assign(breakers[p], { fails: 0, openUntil: 0 });
}
function breakerFail(p) {
  const b = breakers[p];
  b.fails++;
  if (b.fails >= BREAKER_LIMIT) {
    b.openUntil = Date.now() + BREAKER_MS;
    logEvent('fehler', 'Circuit Breaker', `${p} nach ${b.fails} Fehlern für 5 Minuten pausiert, regelbasierte Analyse übernimmt.`);
  }
}

// ---------- Budget ----------
export function spentToday() {
  return get("SELECT COALESCE(SUM(est_cost), 0) AS s FROM ai_calls WHERE substr(ts, 1, 10) = ?", today()).s;
}
export function budgetLimit() {
  return Number(getSetting('daily_budget_usd', Number(process.env.DAILY_BUDGET_USD || 2)));
}

// ---------- Anbieterwahl ----------
export async function providerStatus() {
  const setting = getSetting('ai_mode', 'auto'); // auto | claude | gemini | regeln
  const avail = { claude: await claudeAvailable(), gemini: geminiAvailable() };
  let chosen = 'regeln';
  let reason = '';
  if (setting === 'regeln') reason = 'Modus Regeln eingestellt';
  else if (setting === 'claude' || setting === 'gemini') {
    if (avail[setting]) chosen = setting;
    else reason = `${setting} gewählt, aber kein API-Schlüssel gesetzt`;
  } else if (avail.claude) chosen = 'claude';
  else if (avail.gemini) chosen = 'gemini';
  else reason = 'kein API-Schlüssel gesetzt';
  return { setting, available: avail, chosen, reason, model: chosen === 'claude' ? CLAUDE_MODEL : chosen === 'gemini' ? GEMINI_MODEL : null };
}

// Führt einen Agenten-Lauf mit allen Schutzmechanismen aus.
// Rückgabe: { ok, result?, provider, model, skipped?, error? }
export async function runWithResilience({ purpose, refId = null, sanitized = 0, run }) {
  const st = await providerStatus();
  const p = st.chosen;
  if (p === 'regeln') return { ok: false, provider: 'regeln', skipped: st.reason };
  if (!breakerOk(p)) {
    record({ purpose, refId, provider: p, model: st.model, outcome: 'übersprungen', error: 'Circuit Breaker offen', sanitized });
    return { ok: false, provider: p, skipped: 'Circuit Breaker offen' };
  }
  const spent = spentToday();
  if (spent >= budgetLimit()) {
    record({ purpose, refId, provider: p, model: st.model, outcome: 'übersprungen', error: `Tagesbudget ${budgetLimit()} $ erreicht`, sanitized });
    logEvent('kosten', 'Budget', `Tagesbudget von ${budgetLimit()} $ erreicht (${spent.toFixed(3)} $). KI-Aufrufe pausiert bis morgen.`);
    return { ok: false, provider: p, skipped: 'Tagesbudget erreicht' };
  }
  const t0 = Date.now();
  try {
    const runner = p === 'claude' ? runAgentClaude : runAgentGemini;
    const result = await run(runner);
    breakerSuccess(p);
    const cost = estimateCost(p, result.usage);
    record({ purpose, refId, provider: p, model: result.model || st.model, latency: Date.now() - t0, usage: result.usage, cost, outcome: 'ok', sanitized, confidence: result.final?.confidence });
    return { ok: true, result, provider: p, model: result.model || st.model };
  } catch (err) {
    breakerFail(p);
    record({ purpose, refId, provider: p, model: st.model, latency: Date.now() - t0, outcome: 'fehler', error: err.message, sanitized });
    return { ok: false, provider: p, error: err.message };
  }
}

export function record({ purpose, refId, provider, model, latency = null, usage = null, cost = 0, outcome, error = null, sanitized = 0, confidence = null }) {
  insert('ai_calls', {
    ts: nowTimestamp(), purpose, ref_id: refId, provider, model, latency_ms: latency,
    input_tokens: usage?.input_tokens ?? null, output_tokens: usage?.output_tokens ?? null,
    est_cost: Math.round(cost * 1e6) / 1e6, outcome, error, sanitized, confidence: typeof confidence === 'number' ? confidence : null,
  });
}
