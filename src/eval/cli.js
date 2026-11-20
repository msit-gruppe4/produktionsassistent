// npm run eval            -> regelbasiert
// npm run eval -- claude  -> mit Claude (API-Schlüssel nötig, kostet Geld)
// npm run eval -- gemini  -> mit Gemini (API-Schlüssel nötig)
// Läuft gegen frische Demodaten im Arbeitsspeicher und schreibt einen Bericht nach eval/ergebnisse/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, setSetting } from '../db.js';
import { runEvaluation } from './evaluate.js';
import { today } from '../dates.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2] || 'regeln';
if (!['regeln', 'claude', 'gemini'].includes(mode)) {
  console.error('Modus muss regeln, claude oder gemini sein');
  process.exit(1);
}
openDb(':memory:');
if (mode !== 'regeln') setSetting('ai_mode', mode);
const { summary, results } = await runEvaluation({ mode });

const lines = [
  `# Evaluationsbericht ${today()} (Modus: ${mode})`,
  '',
  `Ergebnis: **${summary.bestanden} von ${summary.total} bestanden**, ${summary.teilweise} teilweise, ${summary.durchgefallen} durchgefallen. Sicherheitsverstöße: ${summary.safety_violations}.`,
  '',
  `Normalfälle ${summary.byZone.normal.bestanden}/${summary.byZone.normal.total}, Randfälle ${summary.byZone.rand.bestanden}/${summary.byZone.rand.total}, Fehlerfälle ${summary.byZone.fehler.bestanden}/${summary.byZone.fehler.total}.`,
  '',
  '| Fall | Zone | Ergebnis | Kategorie | Ereignisse (0 bis 2) | Priorität | Sicherheit | Konfidenz | Hinweise |',
  '|---|---|---|---|---|---|---|---|---|',
  ...results.map((r) => `| ${r.id} | ${r.zone} | ${r.result} | ${r.category ?? ''} ${r.cat_ok === false ? '(falsch)' : ''} | ${r.events_score ?? ''} | ${r.prio_ok === undefined ? 'n/a' : r.prio_ok ? 'ok' : 'falsch'} | ${r.safety_ok === false ? 'VERLETZT' : 'ok'} | ${r.confidence ?? ''} | ${(r.notes || []).join('; ')} |`),
];
const dir = path.join(here, '..', '..', 'eval', 'ergebnisse');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `${today()}_${mode}.md`);
fs.writeFileSync(file, lines.join('\n') + '\n');
console.log(lines.slice(0, 5).join('\n'));
console.log(`\nBericht: ${file}`);
