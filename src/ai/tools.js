// Werkzeuge (Tools) für die KI-Agenten. Alle Werkzeuge sind nur lesend (Least Privilege):
// Die KI kann nachschlagen, aber nichts verändern. Ändern macht nur eigener, getesteter Code.
import { ANALYSIS_SCHEMA } from './schema.js';
import { erpSnapshot } from './erpContext.js';
import { searchKnowledge } from './knowledge.js';
import { all } from '../db.js';
import { today } from '../dates.js';
import { detail, lookup } from '../details.js';

export const ERP_TOOL = {
  name: 'erp_suchen',
  description:
    'Liest Daten aus dem ERP der Musterwerk Metall GmbH (nur lesend). Nutze das Werkzeug, um Bestellnummern, Materialien, ' +
    'Kundenaufträge (mit Planstatus und geplantem Start/Ende), Maschinen, Mitarbeitende, Kunden, Lieferanten oder Produkte zuzuordnen. ' +
    'abwesenheiten: wer ab heute fehlt (nur Zeitraum). maschinenbelegung: aktueller Produktionsplan je Maschine, Tag und Schicht. ' +
    'suchbegriff filtert per Textsuche über alle Felder; null liefert alle Einträge des Bereichs.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['bereich', 'suchbegriff'],
    properties: {
      bereich: { type: 'string', enum: ['bestellungen', 'materialien', 'kundenauftraege', 'maschinen', 'mitarbeiter', 'kunden', 'lieferanten', 'produkte', 'abwesenheiten', 'maschinenbelegung'] },
      suchbegriff: { type: ['string', 'null'] },
    },
  },
};

export const KNOWLEDGE_TOOL = {
  name: 'wissen_suchen',
  description:
    'Durchsucht das Firmenhandbuch (Richtlinien zu Ersatzmaterial und Freigaben, Reklamation und 8D, Lieferverzug, Schichtmodell, ' +
    'Instandhaltung, Kundenkommunikation, KI-Nutzung). Liefert die passendsten Abschnitte mit Quelle. Nutze es für Regeln, Fristen und Zuständigkeiten.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['frage'],
    properties: { frage: { type: 'string', description: 'Suchanfrage in eigenen Worten' } },
  },
};

// Nur für den Assistenten-Chat: vollständige Auskunft zu genau einem Datensatz mit allen Querverweisen
export const ERP_DETAIL_TOOL = {
  name: 'erp_detail',
  description:
    'Vollständige Auskunft zu genau einem Datensatz aus dem ERP (nur lesend), mit allen Querverweisen. ' +
    'auftrag (z. B. KA-1009): Kunde, Artikel, Materialbedarf gegen Bestand und Zulauf, Maschinenbelegung, offene Vorschläge. ' +
    'artikel (z. B. P-200): Stückliste, Taktzeit, Rüstzeit, geeignete Maschinen, qualifiziertes Personal, Aufträge. ' +
    'maschine (z. B. PR-01): Status, Belegung, qualifiziertes Personal. material (z. B. HX340-20): Bestand, Bedarf, Bestellungen, Ersatz. ' +
    'kunde (Code oder Name), lieferant (Name), mitarbeiter (Name): Stammdaten, Aufträge bzw. Bestellungen bzw. Einsätze und Abwesenheitszeiträume. ' +
    'bestellung (z. B. BE-4711): Liefertermin und betroffene Aufträge.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['art', 'schluessel'],
    properties: {
      art: { type: 'string', enum: ['auftrag', 'bestellung', 'artikel', 'maschine', 'material', 'kunde', 'lieferant', 'mitarbeiter'] },
      schluessel: { type: 'string', description: 'Nummer, Code oder Name, z. B. KA-1009, P-200, PR-01, HX340-20, AutoWerk, Elena Vogt' },
    },
  },
};

// Namen und ungenaue Schreibweisen auf den Schlüssel des Datensatzes abbilden
function resolveKey(art, raw) {
  const q = String(raw || '').trim();
  const low = q.toLowerCase();
  const L = lookup();
  const byCode = (list) => list.find((c) => c.toLowerCase() === low) || list.find((c) => c.toLowerCase().startsWith(low) || low.includes(c.toLowerCase()));
  const byName = (list, key) => list.find((x) => x.name.toLowerCase() === low) || list.find((x) => x.name.toLowerCase().includes(low) || low.includes(x.name.toLowerCase().split(' ')[0]));
  switch (art) {
    case 'auftrag': return byCode(L.orders);
    case 'bestellung': return byCode(L.purchase_orders);
    case 'artikel': return byCode(L.products);
    case 'maschine': return byCode(L.machines);
    case 'material': return byCode(L.materials);
    case 'kunde': return (L.customers.find((c) => c.code.toLowerCase() === low) || byName(L.customers))?.code;
    case 'lieferant': return byName(L.suppliers)?.id;
    case 'mitarbeiter': return (byName(L.employees) || L.employees.find((e) => low.includes(e.name.toLowerCase().split(' ').slice(-1)[0])))?.id;
    default: return null;
  }
}

export function erpDetail(input) {
  const key = resolveKey(input?.art, input?.schluessel);
  if (key === undefined || key === null) return { error: `Kein Datensatz "${input?.schluessel}" in ${input?.art} gefunden. Mit erp_suchen die genaue Bezeichnung nachschlagen.` };
  const d = detail(input.art, String(key));
  // Für die KI kürzen: kein Protokollverlauf, keine Mailtexte; bei Personen nie den Abwesenheitsgrund (Datenschutz)
  delete d.history;
  delete d.mails;
  if (d.absences) d.absences = d.absences.map(({ date_from, date_to }) => ({ date_from, date_to }));
  if (d.suggestions) d.suggestions = d.suggestions.filter((s) => s.status === 'offen').map((s) => ({ title: s.title, detail: s.detail, type: s.type }));
  if (d.tasks) d.tasks = d.tasks.filter((t) => t.status === 'offen').map((t) => ({ title: t.title, deadline: t.deadline, department: t.department }));
  return d;
}

export const SUBMIT_TOOL = {
  name: 'analyse_speichern',
  description: 'Speichert das Ergebnis der Mail-Analyse. Rufe dieses Werkzeug genau einmal am Ende auf.',
  input_schema: ANALYSIS_SCHEMA,
};

export function runTool(name, input, snap = null) {
  if (name === 'wissen_suchen') {
    const hits = searchKnowledge(String(input?.frage || ''), 3);
    return { treffer: hits.map((h) => ({ quelle: `${h.title} / ${h.section}`, text: h.text })), anzahl: hits.length };
  }
  if (name === 'erp_detail') {
    try { return erpDetail(input); } catch (err) { return { error: err.message }; }
  }
  if (name !== 'erp_suchen') return { error: `Unbekanntes Werkzeug ${name}` };
  const s = snap || erpSnapshot();
  const map = {
    bestellungen: s.purchaseOrders,
    materialien: s.materials,
    kundenauftraege: s.orders,
    maschinen: s.machines,
    mitarbeiter: s.employees,
    kunden: s.customers,
    lieferanten: s.suppliers,
    produkte: s.products,
    // Abwesenheiten ohne Grund (Datenschutz), nur ab heute
    abwesenheiten: () => all('SELECT e.name, e.shift, e.qualifications, a.date_from, a.date_to FROM absences a JOIN employees e ON e.id = a.employee_id WHERE a.date_to >= ? ORDER BY a.date_from', today()),
    maschinenbelegung: () => all(`SELECT pe.date, pe.shift, m.code AS machine_code, o.number AS order_number, p.code AS product_code, pe.qty, e.name AS employee_name
      FROM plan_entries pe JOIN machines m ON m.id = pe.machine_id JOIN customer_orders o ON o.id = pe.order_id JOIN products p ON p.id = o.product_id
      LEFT JOIN employees e ON e.id = pe.employee_id ORDER BY pe.date, pe.shift, m.code`),
  };
  let rows = map[input?.bereich];
  if (typeof rows === 'function') rows = rows();
  if (!rows) return { error: 'Unbekannter Bereich' };
  // Manche Modelle schicken "null", "alle" oder "*" als Text statt eines leeren Suchbegriffs: als "kein Filter" behandeln
  let q = String(input?.suchbegriff ?? '').toLowerCase().trim();
  if (['null', 'none', 'alle', 'all', '*', 'undefined'].includes(q)) q = '';
  const hits = q ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q)) : rows;
  const out = { treffer: hits.slice(0, 40), anzahl: hits.length };
  // Leere Liste eindeutig deuten, sonst hält das Modell "nichts gefunden" für "keine Daten vorhanden"
  if (!hits.length && input?.bereich === 'abwesenheiten') out.hinweis = q ? `Keine Abwesenheit ab heute passend zu "${q}" eingetragen.` : 'Ab heute ist keine Abwesenheit eingetragen: alle Mitarbeitenden sind laut ERP verfügbar.';
  return out;
}
