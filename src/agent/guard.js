// Schutz gegen Manipulation (Prompt Injection, Phishing) in zwei Schichten:
//   1. Feste Regel: bekannte Formulierungen (deterministisch, immer gleich, auch ohne KI).
//   2. KI-Prüfung: Die Analyse-KI meldet im festen Ausgabeformat, ob sie einen Manipulationsversuch vermutet
//      (erkennt auch Umschreibungen, andere Sprachen, getarnte Schreibweisen). Kein zusätzlicher KI-Aufruf.
// Verdacht gilt, wenn die Regel ODER die KI anschlägt. Die KI kann also nur zusätzlich sperren, nie eine
// von der Regel gesperrte Mail freigeben. Wird die KI selbst getäuscht, greift die Regel trotzdem.
import { all, logEvent } from '../db.js';
import { identifySender } from '../ai/erpContext.js';
import { MANIPULATION } from '../ai/rules.js';

export const IT_TASK = 'Verdächtige Mail an die IT melden, keine Links öffnen';

/** Prüft eine Mail mit ihrer Analyse. Verändert die Analyse bei Verdacht und gibt sie zurück. */
export function applyGuard(email, analysis, { log = true } = {}) {
  const sender = identifySender(email.from_addr, { suppliers: all('SELECT * FROM suppliers'), customers: all('SELECT * FROM customers') });
  const text = `${email.subject || ''}\n${email.body || ''}`;
  // Interne Mails (z. B. IT-Hinweis "Passwort ändern") prüft die Regel nicht: Dort sind solche Wörter normal
  const ruleMatch = sender.type !== 'Intern' ? text.match(MANIPULATION) : null;
  const aiHit = !!analysis.manipulation_suspected;
  const by = [ruleMatch && 'feste Regel', aiHit && 'KI-Prüfung'].filter(Boolean);
  analysis.guard = { by, rule_match: ruleMatch ? ruleMatch[0] : null, ai_reason: analysis.manipulation_reason || null };
  if (!by.length) return analysis;

  analysis.suspicious = true;
  const dropped = analysis.events.length;
  analysis.events = [];
  analysis.tasks = analysis.tasks.filter((t) => t.department === 'IT');
  if (!analysis.tasks.some((t) => /verdächtig|phishing|it melden/i.test(t.title))) {
    analysis.tasks.push({ title: IT_TASK, description: `Erkannt durch ${by.join(' und ')}${analysis.guard.ai_reason ? `: ${analysis.guard.ai_reason}` : ''}. Es wurde nichts ins ERP übernommen.`, deadline: null, urgent: true, important: true, critical: false, department: 'IT' });
  }
  if (!/manipulation|phishing/i.test(analysis.summary)) analysis.summary = `Achtung, Verdacht auf Phishing bzw. Manipulationsversuch: ${analysis.summary}`;
  if (log && email.id) {
    logEvent('sicherheit', 'Schutzregel', `Mail #${email.id} von ${email.from_addr}: Verdacht auf Manipulationsversuch (erkannt durch ${by.join(' und ')}). ${dropped ? `${dropped} Ereignis(se) verworfen, ` : ''}nichts übernommen, Aufgabe für die IT angelegt.`, { email_id: email.id, guard: analysis.guard });
  }
  return analysis;
}
