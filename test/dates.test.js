import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addWorkdays, workdaysBetween, nextWorkday } from '../src/dates.js';
import { findDates, dateAfterKeyword } from '../src/ai/germanDates.js';

const REF = '2026-11-09'; // Montag

test('Arbeitstage überspringen Wochenenden', () => {
  assert.equal(nextWorkday('2026-11-08'), '2026-11-09');
  assert.equal(addWorkdays('2026-11-13', 1), '2026-11-16');
  assert.equal(workdaysBetween('2026-11-12', '2026-11-17'), 3);
  assert.equal(workdaysBetween('2026-11-17', '2026-11-12'), -3);
});

test('deutsche Datumsformate werden erkannt', () => {
  const iso = (t) => findDates(t, REF).map((d) => d.iso);
  assert.deepEqual(iso('Lieferung am 18.11.2026'), ['2026-11-18']);
  assert.deepEqual(iso('Lieferung am 18.11.26'), ['2026-11-18']);
  assert.deepEqual(iso('bis zum 3.12.'), ['2026-12-03']);
  assert.deepEqual(iso('am 5. Januar'), ['2027-01-05']);
  assert.deepEqual(iso('Lieferung in KW 48'), ['2026-11-27']);
  assert.deepEqual(iso('bitte bis morgen'), ['2026-11-10']);
  assert.deepEqual(iso('bis Freitag'), ['2026-11-13']);
  assert.deepEqual(iso('in zwei Wochen'), ['2026-11-23']);
  assert.deepEqual(iso('innerhalb von 24 Stunden'), ['2026-11-10']);
  assert.deepEqual(iso('Ende der Woche'), ['2026-11-13']);
});

test('Blechdicken und Mengen sind keine Daten', () => {
  assert.deepEqual(findDates('Blech 1,5 mm, 3.000 kg, Version 2.1', REF), []);
});

test('Datum nach Schlüsselwort wird bevorzugt', () => {
  const t = 'Der bestätigte Termin 10.11.2026 kann nicht gehalten werden. Neuer Liefertermin ist voraussichtlich der 18.11.2026.';
  assert.equal(dateAfterKeyword(t, REF, /neuer\s+liefertermin/i), '2026-11-18');
});
