// Datums-Hilfsfunktionen. Alle Daten werden als ISO-Text 'JJJJ-MM-TT' (lokale Zeit) gespeichert.

export function toIso(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const t = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${t}`;
}

export function fromIso(s) {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

// "Heute" lässt sich für Tests und Demos über die Umgebungsvariable SIM_DATE festlegen.
export function today() {
  if (process.env.SIM_DATE) return process.env.SIM_DATE;
  return toIso(new Date());
}

export function addDays(iso, n) {
  const d = fromIso(iso);
  d.setDate(d.getDate() + n);
  return toIso(d);
}

export function isWorkday(iso) {
  const wd = fromIso(iso).getDay();
  return wd !== 0 && wd !== 6;
}

// Nächster Arbeitstag ab (einschließlich) iso
export function nextWorkday(iso) {
  let d = iso;
  while (!isWorkday(d)) d = addDays(d, 1);
  return d;
}

// n Arbeitstage nach iso (n = 0 liefert den nächsten Arbeitstag ab iso)
export function addWorkdays(iso, n) {
  let d = nextWorkday(iso);
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (isWorkday(d)) left--;
  }
  return d;
}

export function diffDays(a, b) {
  return Math.round((fromIso(b) - fromIso(a)) / 86400000);
}

// Anzahl Arbeitstage von a bis b (b > a positiv)
export function workdaysBetween(a, b) {
  if (a === b) return 0;
  const sign = a < b ? 1 : -1;
  let [from, to] = sign === 1 ? [a, b] : [b, a];
  let n = 0;
  let d = from;
  while (d < to) {
    d = addDays(d, 1);
    if (isWorkday(d)) n++;
  }
  return n * sign;
}

const WOCHENTAGE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

export function formatDe(iso) {
  if (!iso) return '';
  const d = fromIso(iso);
  return `${WOCHENTAGE[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
}

export function nowTimestamp() {
  const d = new Date();
  return `${toIso(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}
