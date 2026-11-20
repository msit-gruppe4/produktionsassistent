// Mail-Analyse: KI-Agent (Claude oder Gemini) mit Rückfall auf die regelbasierte Analyse.
import { getSetting, logEvent } from '../db.js';
import { analyzeWithRules } from './rules.js';
import { erpSnapshot } from './erpContext.js';
import { normalizeAnalysis } from './schema.js';
import { fillMissingEvents } from './fillEvents.js';
import { sanitizeText } from './sanitize.js';
import { mailSystemPrompt, mailUserMessage } from './prompts.js';
import { ERP_TOOL, KNOWLEDGE_TOOL, SUBMIT_TOOL, runTool } from './tools.js';
import { runWithResilience, record } from './llm.js';

const LABEL = { claude: 'Claude', gemini: 'Gemini' };

/** opts.rulesOnly: ohne KI analysieren (z. B. Beispielmails beim Zurücksetzen: sofort, kostenlos, immer gleich). */
export async function analyzeEmail(email, opts = {}) {
  const snap = erpSnapshot();
  if (opts.rulesOnly) {
    const t0 = Date.now();
    const analysis = normalizeAnalysis(analyzeWithRules(email, snap));
    record({ purpose: 'mail', refId: email.id, provider: 'regeln', model: 'regelbasiert', latency: Date.now() - t0, outcome: 'ok', confidence: analysis.confidence });
    return { analysis, mode: 'regelbasiert', trace: null, sanitized: 0, provider: 'regeln' };
  }
  const sanitize = getSetting('sanitize_pii', true);
  const { text: body, count: sanitized } = sanitize ? sanitizeText(email.body) : { text: email.body, count: 0 };

  const r = await runWithResilience({
    purpose: 'mail',
    refId: email.id,
    sanitized,
    run: (runner) =>
      runner({
        system: mailSystemPrompt(),
        messages: [{ role: 'user', content: mailUserMessage(email, body) }],
        tools: [ERP_TOOL, KNOWLEDGE_TOOL, SUBMIT_TOOL],
        finalTool: 'analyse_speichern',
        maxTurns: 8,
        executeTool: (name, input) => runTool(name, input, snap),
      }),
  });

  if (r.ok) {
    return { analysis: fillMissingEvents(email, normalizeAnalysis(r.result.final), snap), mode: `${LABEL[r.provider]} (${r.model})`, trace: r.result.trace, sanitized, provider: r.provider };
  }
  // Rückfall: regelbasierte Analyse (immer verfügbar)
  const t0 = Date.now();
  const analysis = normalizeAnalysis(analyzeWithRules(email, snap));
  record({ purpose: 'mail', refId: email.id, provider: 'regeln', model: 'regelbasiert', latency: Date.now() - t0, outcome: r.provider === 'regeln' ? 'ok' : 'rückfall', error: r.error || r.skipped || null, confidence: analysis.confidence });
  if (r.provider !== 'regeln') {
    const why = r.error ? `${LABEL[r.provider]}-Analyse fehlgeschlagen: ${r.error}` : `${LABEL[r.provider]} übersprungen: ${r.skipped}`;
    logEvent('fehler', 'KI-Assistent', `${why}. Regelbasierte Analyse übernimmt (Mail #${email.id}).`, { email_id: email.id });
    return { analysis, mode: 'regelbasiert (Rückfall)', trace: null, sanitized: 0, provider: 'regeln' };
  }
  return { analysis, mode: 'regelbasiert', trace: null, sanitized: 0, provider: 'regeln' };
}
