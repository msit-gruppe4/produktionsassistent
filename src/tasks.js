// Aufgaben: Einordnung in die Prioritätsmatrix (nach Eisenhower) und Sortierwert.
import { all, insert, update, get, logEvent } from './db.js';
import { currentActor } from './actor.js';
import { today, workdaysBetween, nowTimestamp } from './dates.js';

export const QUADRANTS = {
  Q1: { label: 'Kritisch und dringend', hint: 'Sofort selbst erledigen' },
  Q2: { label: 'Wichtig, nicht dringend', hint: 'Fest einplanen' },
  Q3: { label: 'Dringend, weniger wichtig', hint: 'Schnell erledigen oder delegieren' },
  Q4: { label: 'Unwichtig', hint: 'Später oder ablegen' },
};

// Die KI liefert Einschätzungen (dringend/wichtig/kritisch). Diese Regeln machen das Ergebnis
// nachvollziehbar und einheitlich: eine Frist in höchstens 2 Arbeitstagen ist immer dringend.
export function classify(t, refDate = today()) {
  let urgent = !!t.urgent;
  const important = !!t.important || !!t.critical;
  const critical = !!t.critical;
  let daysLeft = null;
  if (t.deadline) {
    daysLeft = workdaysBetween(refDate, t.deadline);
    if (t.deadline < refDate) daysLeft = -Math.abs(daysLeft);
    if (daysLeft <= 2) urgent = true;
  }
  let quadrant;
  if (critical || (urgent && important)) quadrant = 'Q1';
  else if (important) quadrant = 'Q2';
  else if (urgent) quadrant = 'Q3';
  else quadrant = 'Q4';

  const base = { Q1: 80, Q2: 55, Q3: 35, Q4: 10 }[quadrant];
  let bonus = 0;
  if (critical) bonus += 10;
  if (daysLeft !== null) bonus += Math.max(0, 10 - Math.max(daysLeft, 0) * 2);
  if (daysLeft !== null && daysLeft < 0) bonus += 5; // überfällig
  return { urgent, important, critical, quadrant, score: Math.min(100, base + bonus) };
}

export function createTask({ email_id = null, title, description = '', deadline = null, urgent, important, critical, department = 'Allgemein' }) {
  const c = classify({ deadline, urgent, important, critical });
  return insert('tasks', {
    email_id, title, description, deadline, urgent: c.urgent, important: c.important, critical: c.critical,
    quadrant: c.quadrant, score: c.score, department, status: 'offen', created_at: nowTimestamp(),
  });
}

// Dringlichkeit verändert sich mit der Zeit: vor jeder Anzeige neu berechnen.
export function refreshTaskScores() {
  for (const t of all("SELECT * FROM tasks WHERE status = 'offen'")) {
    const c = classify(t);
    if (c.quadrant !== t.quadrant || c.score !== t.score || c.urgent !== !!t.urgent) {
      update('tasks', t.id, { quadrant: c.quadrant, score: c.score, urgent: c.urgent });
    }
  }
}

export function listTasks({ status } = {}) {
  refreshTaskScores();
  const rows = status
    ? all(`SELECT t.*, e.subject AS email_subject, e.from_addr AS email_from FROM tasks t LEFT JOIN emails e ON e.id = t.email_id WHERE t.status = ? ORDER BY t.score DESC, COALESCE(t.deadline, '9999') ASC, t.id ASC`, status)
    : all(`SELECT t.*, e.subject AS email_subject, e.from_addr AS email_from FROM tasks t LEFT JOIN emails e ON e.id = t.email_id ORDER BY (t.status = 'offen') DESC, t.score DESC, COALESCE(t.deadline, '9999') ASC, t.id ASC`);
  return rows.map((r) => ({ ...r, urgent: !!r.urgent, important: !!r.important, critical: !!r.critical, quadrant_label: QUADRANTS[r.quadrant]?.label }));
}

export function setTaskStatus(id, status) {
  const t = get('SELECT id, title, status FROM tasks WHERE id = ?', id);
  if (!t) throw Object.assign(new Error('Aufgabe nicht gefunden'), { status: 404 });
  if (!['offen', 'erledigt'].includes(status)) throw Object.assign(new Error('Ungültiger Status'), { status: 400 });
  if (t.status === status) return;
  const done = status === 'erledigt';
  update('tasks', id, { status, done_by: done ? currentActor() : null, done_at: done ? nowTimestamp() : null });
  logEvent('aufgabe', 'Benutzer', `Aufgabe ${done ? 'erledigt' : 'wieder geöffnet'}: ${t.title}`);
}

// Im Team: Wer kümmert sich? Eine Aufgabe kann übernommen und wieder abgegeben werden.
export function setTaskAssignee(id, assign) {
  const t = get('SELECT id, title, assigned_to FROM tasks WHERE id = ?', id);
  if (!t) throw Object.assign(new Error('Aufgabe nicht gefunden'), { status: 404 });
  const who = currentActor();
  if (assign && !who) throw Object.assign(new Error('Übernehmen geht nur mit eigenem Konto (Teambetrieb)'), { status: 400 });
  if (assign && t.assigned_to && t.assigned_to !== who) logEvent('aufgabe', 'Benutzer', `Aufgabe von ${t.assigned_to} übernommen: ${t.title}`);
  else logEvent('aufgabe', 'Benutzer', `Aufgabe ${assign ? 'übernommen' : 'abgegeben'}: ${t.title}`);
  update('tasks', id, { assigned_to: assign ? who : null });
}
