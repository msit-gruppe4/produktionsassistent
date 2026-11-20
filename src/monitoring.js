// Monitoring: Kennzahlen aus den Protokollen mit Schwellenwerten (Alarm, wenn überschritten).
// Leichte Signale kommen automatisch aus den Logs (Latenz, Kosten, Fehler), Qualität braucht menschliches Feedback.
import { all, get, getSetting } from './db.js';
import { today, addDays } from './dates.js';
import { breakerState, spentToday, budgetLimit, providerStatus } from './ai/llm.js';

function p90(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)];
}

export const DEFAULT_THRESHOLDS = { latency_p90_ms: 30000, error_rate: 0.1, fallback_rate: 0.2, quality_min: 0.8, low_conf_rate: 0.3, budget_warn: 0.8 };

export async function monitoring(days = 7) {
  const from = addDays(today(), -days + 1);
  const th = { ...DEFAULT_THRESHOLDS, ...getSetting('thresholds', {}) };
  const calls = all('SELECT * FROM ai_calls WHERE substr(ts, 1, 10) >= ? ORDER BY id', from);
  const mailCalls = calls.filter((c) => c.purpose === 'mail');
  const llmCalls = calls.filter((c) => c.provider === 'claude' || c.provider === 'gemini');
  const okLlm = llmCalls.filter((c) => c.outcome === 'ok');
  const lat = okLlm.map((c) => c.latency_ms).filter((x) => x !== null);
  const mailsAnalyzed = mailCalls.filter((c) => c.outcome === 'ok' || c.outcome === 'rückfall').length || 0;
  const fallbacks = mailCalls.filter((c) => c.outcome === 'rückfall').length;
  const errors = llmCalls.filter((c) => c.outcome === 'fehler').length;
  const cost = calls.reduce((a, c) => a + (c.est_cost || 0), 0);
  const conf = all('SELECT confidence FROM emails WHERE confidence IS NOT NULL AND substr(received_at, 1, 10) >= ?', from).map((r) => r.confidence);
  const fb = get("SELECT SUM(feedback = 'korrekt') AS ok, SUM(feedback = 'falsch') AS bad FROM emails WHERE feedback IS NOT NULL");
  const rated = (fb.ok || 0) + (fb.bad || 0);
  const sug = get("SELECT SUM(status = 'angenommen') AS a, SUM(status = 'abgelehnt') AS r, SUM(status = 'offen') AS o FROM suggestions");
  const runs = all('SELECT id, created_at, trigger, summary FROM plan_runs ORDER BY id DESC LIMIT 20').reverse().map((r) => {
    const s = JSON.parse(r.summary);
    return { id: r.id, created_at: r.created_at, on_time_rate: s.total ? s.on_time / s.total : null, ...s };
  });
  const spent = spentToday();
  const limit = budgetLimit();

  const metric = (key, label, value, unit, { warn = null, bad = null, higherIsBetter = false, note = '' } = {}) => {
    let status = 'ok';
    if (value === null || value === undefined || Number.isNaN(value)) status = 'keine Daten';
    else if (higherIsBetter ? bad !== null && value < bad : bad !== null && value > bad) status = 'alarm';
    else if (higherIsBetter ? warn !== null && value < warn : warn !== null && value > warn) status = 'warnung';
    return { key, label, value, unit, status, note };
  };

  const metrics = [
    metric('latency_avg', 'Latenz KI, Durchschnitt', lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null, 'ms'),
    metric('latency_p90', 'Latenz KI, 90. Perzentil', p90(lat), 'ms', { bad: th.latency_p90_ms, note: `Schwelle ${th.latency_p90_ms} ms` }),
    metric('error_rate', 'Fehlerquote KI-Aufrufe', llmCalls.length ? errors / llmCalls.length : null, '%', { bad: th.error_rate, note: `Schwelle ${th.error_rate * 100} %` }),
    metric('fallback_rate', 'Rückfall auf Regeln (Mails)', mailsAnalyzed ? fallbacks / mailsAnalyzed : null, '%', { bad: th.fallback_rate, note: `Schwelle ${th.fallback_rate * 100} %` }),
    metric('low_conf_rate', 'Anteil unsicherer Analysen', conf.length ? conf.filter((c) => c < Number(getSetting('confidence_threshold', 0.6))).length / conf.length : null, '%', { warn: th.low_conf_rate, note: `Warnung ab ${th.low_conf_rate * 100} %` }),
    metric('quality', 'Qualität laut Feedback (korrekt)', rated ? (fb.ok || 0) / rated : null, '%', { bad: th.quality_min, higherIsBetter: true, note: `${rated} bewertete Mails, Ziel ab ${th.quality_min * 100} %` }),
    metric('cost_period', `Kosten KI (${days} Tage)`, Math.round(cost * 10000) / 10000, '$'),
    metric('cost_per_mail', 'Kosten je Mail', mailsAnalyzed ? Math.round((mailCalls.reduce((a, c) => a + (c.est_cost || 0), 0) / mailsAnalyzed) * 10000) / 10000 : null, '$'),
    metric('budget', 'Tagesbudget verbraucht', limit ? spent / limit : null, '%', { warn: th.budget_warn, bad: 1, note: `${spent.toFixed(4)} $ von ${limit} $ (harte Grenze)` }),
    metric('suggest_accept', 'Vorschläge angenommen', (sug.a || 0) + (sug.r || 0) ? (sug.a || 0) / ((sug.a || 0) + (sug.r || 0)) : null, '%', { note: `${sug.a || 0} angenommen, ${sug.r || 0} abgelehnt, ${sug.o || 0} offen` }),
    metric('on_time', 'Liefertreue laut Plan', runs.length ? runs[runs.length - 1].on_time_rate : null, '%', { warn: 0.9, bad: 0.8, higherIsBetter: true, note: 'Anteil pünktlich eingeplanter Aufträge' }),
  ];

  return {
    period: { from, to: today(), days },
    provider: await providerStatus(),
    breakers: breakerState(),
    metrics,
    calls: { total: calls.length, mail: mailCalls.length, chat: calls.filter((c) => c.purpose === 'chat').length, eval: calls.filter((c) => c.purpose === 'eval').length, tokens_in: calls.reduce((a, c) => a + (c.input_tokens || 0), 0), tokens_out: calls.reduce((a, c) => a + (c.output_tokens || 0), 0) },
    recentCalls: calls.slice(-25).reverse(),
    planTrend: runs,
    evalRuns: all('SELECT * FROM eval_runs ORDER BY id DESC LIMIT 10').map((r) => ({ ...r, summary: JSON.parse(r.summary || '{}') })),
    thresholds: th,
  };
}
