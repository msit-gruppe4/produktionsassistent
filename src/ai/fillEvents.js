// Lückenfüller: Die KI ordnet eine Mail manchmal richtig ein (z. B. "Personal"), liefert aber das passende
// Ereignis nicht mit (Evaluation 17.11., Fälle N4 und E1). Dann ergänzen die festen Regeln genau dieses Ereignis.
// Sicher, weil danach wie immer Schutzschicht und Vertrauensprüfung laufen und Auftragsänderungen nur Vorschläge werden.
import { analyzeWithRules } from './rules.js';
import { normalizeAnalysis } from './schema.js';

const TYPE_FOR = { Lieferverzug: 'lieferverzug', 'Maschinenstörung': 'maschinenstoerung', Personal: 'personalausfall', Kundenauftrag: 'auftragsaenderung' };

export function fillMissingEvents(email, analysis, snap) {
  const type = TYPE_FOR[analysis.category];
  if (!type || analysis.manipulation_suspected || analysis.events.some((e) => e.type === type)) return analysis;
  const fromRules = normalizeAnalysis(analyzeWithRules(email, snap)).events.filter((e) => e.type === type);
  if (!fromRules.length) return analysis;
  analysis.events.push(...fromRules.map((e) => ({ ...e, note: `${e.note ? e.note + ' ' : ''}(ergänzt durch feste Regeln)`.trim() })));
  analysis.filled_by_rules = fromRules.length;
  return analysis;
}
