// Erkennt deutsche Datumsangaben in Freitext und rechnet sie in ISO-Daten um.
import { addDays, addWorkdays, fromIso, toIso } from '../dates.js';

const MONTHS = {
  januar: 1, jan: 1, februar: 2, feb: 2, märz: 3, maerz: 3, mär: 3, april: 4, apr: 4, mai: 5, juni: 6, jun: 6,
  juli: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9, oktober: 10, okt: 10, november: 11, nov: 11, dezember: 12, dez: 12,
};
const WEEKDAYS = { sonntag: 0, montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6 };
const NUMWORDS = { ein: 1, eine: 1, einen: 1, einer: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, zehn: 10, vierzehn: 14 };

function valid(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getMonth() !== m - 1) return null;
  return toIso(dt);
}

// Datum ohne Jahr: liegt es mehr als 60 Tage zurück, ist das nächste Jahr gemeint
function withYear(m, d, ref) {
  const y = fromIso(ref).getFullYear();
  let iso = valid(y, m, d);
  if (iso && iso < addDays(ref, -60)) iso = valid(y + 1, m, d);
  return iso;
}

function isoWeekDay(year, week, weekday /* 1 = Mo ... 5 = Fr */) {
  const jan4 = new Date(year, 0, 4);
  const monday = new Date(jan4);
  monday.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + (week - 1) * 7);
  monday.setDate(monday.getDate() + weekday - 1);
  return toIso(monday);
}

function nextWeekday(ref, wd, strictlyAfter = true) {
  let d = strictlyAfter ? addDays(ref, 1) : ref;
  while (fromIso(d).getDay() !== wd) d = addDays(d, 1);
  return d;
}

function num(s) {
  const n = Number(s);
  if (Number.isFinite(n)) return n;
  return NUMWORDS[String(s).toLowerCase()] ?? null;
}

// Liefert alle gefundenen Daten mit Textposition, sortiert nach Position.
export function findDates(text, ref) {
  const found = [];
  const push = (index, raw, iso) => { if (iso) found.push({ index, raw, iso }); };
  let m;

  const reIso = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  while ((m = reIso.exec(text))) push(m.index, m[0], valid(+m[1], +m[2], +m[3]));

  const reNum = /(?<![\d.,])(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?(?![\d,])/g;
  while ((m = reNum.exec(text))) {
    const d = +m[1], mo = +m[2];
    let iso;
    if (m[3]) {
      const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      iso = valid(y, mo, d);
    } else iso = withYear(mo, d, ref);
    push(m.index, m[0], iso);
  }

  const reName = new RegExp(`(?<!\\d)(\\d{1,2})\\.\\s*(${Object.keys(MONTHS).join('|')})\\.?(?:\\s+(\\d{4}))?`, 'gi');
  while ((m = reName.exec(text))) {
    const mo = MONTHS[m[2].toLowerCase()];
    push(m.index, m[0], m[3] ? valid(+m[3], mo, +m[1]) : withYear(mo, +m[1], ref));
  }

  const reKw = /\bKW\s*(\d{1,2})\b/gi;
  while ((m = reKw.exec(text))) {
    const w = +m[1];
    const y = fromIso(ref).getFullYear();
    let iso = isoWeekDay(y, w, 5);
    if (iso < addDays(ref, -60)) iso = isoWeekDay(y + 1, w, 5);
    push(m.index, m[0], iso);
  }

  const reRel = /\b(übermorgen|morgen|heute)\b/gi;
  while ((m = reRel.exec(text))) {
    const w = m[1].toLowerCase();
    push(m.index, m[0], w === 'heute' ? ref : w === 'morgen' ? addWorkdays(addDays(ref, 1), 0) : addWorkdays(addDays(ref, 2), 0));
  }

  const reWd = /\b(?:(nächsten|kommenden)\s+)?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)\b/gi;
  while ((m = reWd.exec(text))) {
    let d = nextWeekday(ref, WEEKDAYS[m[2].toLowerCase()]);
    push(m.index, m[0], d);
  }

  const reIn = /\bin\s+(\d+|ein|einer|zwei|drei|vier|fünf|sechs|sieben|acht|zehn|vierzehn)\s+(arbeitstag(?:en)?|werktag(?:en)?|tag(?:en)?|woche(?:n)?)\b/gi;
  while ((m = reIn.exec(text))) {
    const n = num(m[1]);
    const unit = m[2].toLowerCase();
    if (n === null) continue;
    let iso;
    if (unit.startsWith('woche')) iso = addDays(ref, n * 7);
    else if (unit.startsWith('arbeitstag') || unit.startsWith('werktag')) iso = addWorkdays(ref, n);
    else iso = addDays(ref, n);
    push(m.index, m[0], iso);
  }

  const reHours = /\binnerhalb\s+(?:von\s+)?(\d+)\s*(stunden|std\.?|h)\b/gi;
  while ((m = reHours.exec(text))) push(m.index, m[0], addWorkdays(addDays(ref, Math.max(1, Math.ceil(+m[1] / 24))), 0));

  const reEnd = /\bende\s+(dieser|der|nächster|kommender)\s+woche\b/gi;
  while ((m = reEnd.exec(text))) {
    const fri = nextWeekday(ref, 5, false);
    push(m.index, m[0], /nächster|kommender/i.test(m[1]) ? addDays(fri, 7) : fri);
  }

  found.sort((a, b) => a.index - b.index);
  // Doppelte Treffer an gleicher Stelle entfernen (z. B. "12.11." und "12. November")
  return found.filter((f, i) => i === 0 || f.index !== found[i - 1].index);
}

// Wählt das Datum, das am nächsten hinter einem der Schlüsselwörter steht.
export function dateAfterKeyword(text, ref, keywordRe, maxDistance = 140) {
  const dates = findDates(text, ref);
  const re = new RegExp(keywordRe.source, keywordRe.flags.includes('g') ? keywordRe.flags : keywordRe.flags + 'g');
  let m;
  let best = null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const cand = dates.find((d) => d.index >= m.index && d.index - end <= maxDistance);
    if (cand && (!best || cand.index < best.index)) best = cand;
  }
  return best ? best.iso : null;
}
