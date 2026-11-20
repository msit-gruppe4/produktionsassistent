// Auskunft aus dem ERP ohne Sprachmodell: erkennt in der Frage Belege, Stammdaten und typische Anliegen
// (verspätete Aufträge, gestörte Maschinen, wer fehlt, wer kann was bedienen, Bestand) und antwortet direkt
// aus den Daten. So bleibt der Assistent auch dann auskunftsfähig, wenn die KI nicht erreichbar ist.
// Datenschutz: Bei Personen nur Zeitraum der Abwesenheit, nie der Grund.
import { all } from '../db.js';
import { today, formatDe, addWorkdays } from '../dates.js';
import { lookup, detail, orderList, purchaseOrderList } from '../details.js';
import { listTasks } from '../tasks.js';
import { listSuggestions } from '../suggestions.js';

const nf = (v) => Number(v ?? 0).toLocaleString('de-DE');
const d = (iso) => (iso ? formatDe(iso) : 'offen');
const shift = (s) => (s === 'F' ? 'Frühschicht' : 'Spätschicht');
const norm = (s) => String(s || '').toLowerCase();
const state = (o) => (o.status === 'fertig' ? 'fertig' : o.plan_state || o.status);

const MACHINE_WORDS = [
  [/laser/i, 'Laser'],
  [/schwei(ß|ss)/i, 'Schweißroboter'],
  [/(biege|abkant)/i, 'Biegemaschine'],
  [/(presse|stanz)/i, 'Presse'],
];
// Fragen nach Regeln und Vorgehen gehören ins Handbuch, nicht ins ERP
const RULE_WORDS = /\b(darf|dürfen|muss ich|müssen wir|was tun|was mache|wie gehe|vorgehen|regel|richtlinie|freigabe nötig|wann muss|pflicht|vertragsstrafe|8d)\b/i;

function orderLine(o) {
  return `${o.number} (${o.product_code}, ${nf(o.qty)} Stk, ${o.customer_name}), Liefertermin ${d(o.due_date)}: ${state(o)}${o.plan_note ? `. ${o.plan_note}` : ''}`;
}

// ---------- Auskünfte zu einem bestimmten Datensatz ----------
const ENTITY = {
  auftrag(key) {
    const x = detail('auftrag', key);
    const o = x.order;
    const lines = [`Auftrag ${o.number}: ${nf(o.qty)} Stk ${o.product_code} ${o.product_name} für ${o.customer_name} (Priorität ${o.customer_priority}). Liefertermin ${d(o.due_date)}, Status: ${state(o)}.`];
    if (o.plan_note) lines.push(`Planungshinweis: ${o.plan_note}`);
    lines.push(o.planned_start ? `Geplant von ${d(o.planned_start)} bis ${d(o.planned_end)}${x.entries.length ? ` auf ${[...new Set(x.entries.map((e) => e.machine_code))].join(', ')}` : ''}.` : 'Aktuell nicht eingeplant.');
    for (const b of x.bom) {
      lines.push(`Material ${b.code}: Bedarf ${nf(b.need)} ${b.unit}, Bestand ${nf(b.stock)} ${b.unit} (${b.stock >= b.need ? 'reicht' : 'reicht nicht'})${b.incoming.length ? `, Zulauf ${b.incoming.map((p) => `${p.number} ${nf(p.qty)} ${p.unit} am ${d(p.eta)}`).join('; ')}` : ''}.`);
    }
    const open = x.suggestions.filter((s) => s.status === 'offen');
    if (open.length) lines.push(`Offene Vorschläge: ${open.map((s) => s.title).join('; ')}.`);
    return { text: lines.join('\n'), source: 'ERP: Kundenaufträge, Planung, Material' };
  },
  bestellung(key) {
    const x = detail('bestellung', key);
    const p = x.purchase_order;
    return {
      text: `Bestellung ${p.number}: ${nf(p.qty)} ${p.unit} ${p.material_code} (${p.material_name}) bei ${p.supplier_name}. Liefertermin ${d(p.eta)}${p.eta !== p.original_eta ? ` (ursprünglich ${d(p.original_eta)})` : ''}, Status: ${p.status}.` +
        (x.affected_orders.length ? `\nBetroffene offene Aufträge: ${x.affected_orders.map((o) => `${o.number} (${state(o)})`).join(', ')}.` : ''),
      source: 'ERP: Bestellungen',
    };
  },
  artikel(key) {
    const x = detail('artikel', key);
    const p = x.product;
    const open = x.orders.filter((o) => o.status !== 'fertig');
    return {
      text: [
        `Artikel ${p.code} ${p.name}: Kunde ${p.customer_name}, Fertigung auf ${p.machine_type} (${x.machines.map((m) => `${m.code} ${m.status}`).join(', ')}), Taktzeit ${String(p.cycle_min).replace('.', ',')} min je Stück, Rüstzeit ${nf(p.setup_min)} min.`,
        `Stückliste je Stück: ${x.bom.map((b) => `${String(b.qty_per_piece).replace('.', ',')} ${b.unit} ${b.code} (Bestand ${nf(b.stock)} ${b.unit})`).join('; ')}.`,
        x.substitutes.length ? `Ersatzmaterial: ${x.substitutes.map((s) => `${s.substitute_code} statt ${s.material_code} (${s.requires_approval ? 'Kundenfreigabe nötig' : 'ohne Freigabe'})`).join('; ')}.` : null,
        open.length ? `Offene Aufträge: ${open.map((o) => `${o.number} ${nf(o.qty)} Stk bis ${d(o.due_date)} (${state(o)})`).join('; ')}.` : 'Keine offenen Aufträge.',
      ].filter(Boolean).join('\n'),
      source: 'ERP: Artikel, Stücklisten',
    };
  },
  maschine(key) {
    const x = detail('maschine', key);
    const m = x.machine;
    const down = m.status !== 'betriebsbereit';
    const next = x.entries.slice(0, 6);
    return {
      text: [
        `Maschine ${m.code} ${m.name} (${m.type}): ${m.status}${down ? (m.down_until ? `, voraussichtlich bis ${d(m.down_until)}` : ', Ende unbekannt') : ''}.`,
        next.length ? `Nächste Belegung: ${next.map((e) => `${d(e.date)} ${shift(e.shift)} ${e.number} (${e.product_code}, ${nf(e.qty)} Stk${e.employee_name ? `, ${e.employee_name}` : ''})`).join('; ')}.` : 'Aktuell keine Aufträge eingeplant.',
        `Qualifiziertes Personal: ${x.employees.map((e) => `${e.name} (${shift(e.shift)})`).join(', ')}.`,
      ].join('\n'),
      source: 'ERP: Maschinen, Planung, Personal',
    };
  },
  material(key) {
    const x = detail('material', key);
    const m = x.material;
    const openPos = x.purchase_orders.filter((p) => p.status !== 'geliefert');
    const incoming = openPos.reduce((s, p) => s + p.qty, 0);
    return {
      text: [
        `Material ${m.code} (${m.name}): Bestand ${nf(m.stock)} ${m.unit}, Mindestbestand ${nf(m.min_stock)} ${m.unit}${m.stock < m.min_stock ? ' (unter Minimum)' : ''}. Lieferant: ${m.supplier_name}.`,
        `Bedarf offener Aufträge: ${nf(x.demand)} ${m.unit}${x.orders.length ? ` (${x.orders.map((o) => `${o.number} ${nf(o.need)}`).join(', ')})` : ''}. Verfügbar nach Bedarf und Zulauf: ${nf(Math.round(m.stock + incoming - x.demand))} ${m.unit}.`,
        openPos.length ? `Offene Bestellungen: ${openPos.map((p) => `${p.number} ${nf(p.qty)} ${m.unit} am ${d(p.eta)} (${p.status})`).join('; ')}.` : 'Keine offene Bestellung.',
        x.substitutes.length ? `Ersatz: ${x.substitutes.map((s) => `${s.substitute_code} statt ${s.material_code} (${s.requires_approval ? 'Kundenfreigabe nötig' : 'ohne Freigabe'})`).join('; ')}.` : null,
      ].filter(Boolean).join('\n'),
      source: 'ERP: Material, Bestellungen',
    };
  },
  kunde(key) {
    const x = detail('kunde', key);
    const c = x.customer;
    const open = x.orders.filter((o) => o.status !== 'fertig');
    return {
      text: [
        `Kunde ${c.name} (${c.code}): Priorität ${c.priority}, Kontakt ${c.email}. Artikel: ${x.products.map((p) => `${p.code} ${p.name}`).join(', ')}.`,
        open.length ? `Offene Aufträge (${open.length}): ${open.map((o) => `${o.number} ${nf(o.qty)} Stk ${o.product_code} bis ${d(o.due_date)} (${state(o)})`).join('; ')}.` : 'Keine offenen Aufträge.',
      ].join('\n'),
      source: 'ERP: Kunden, Kundenaufträge',
    };
  },
  lieferant(key) {
    const x = detail('lieferant', key);
    const s = x.supplier;
    const open = x.purchase_orders.filter((p) => p.status !== 'geliefert');
    return {
      text: [
        `Lieferant ${s.name}: Wiederbeschaffungszeit ${s.lead_time_days} Arbeitstage, Termintreue ${Math.round(s.reliability * 100)} %, Kontakt ${s.email}. Liefert: ${x.materials.map((m) => m.code).join(', ')}.`,
        open.length ? `Offene Bestellungen: ${open.map((p) => `${p.number} ${nf(p.qty)} ${p.unit} ${p.material_code} am ${d(p.eta)} (${p.status})`).join('; ')}.` : 'Keine offenen Bestellungen.',
      ].join('\n'),
      source: 'ERP: Lieferanten, Bestellungen',
    };
  },
  mitarbeiter(key) {
    const x = detail('mitarbeiter', key);
    const e = x.employee;
    const upcoming = x.absences.filter((a) => a.date_to >= today());
    return {
      text: [
        `${e.name}: ${shift(e.shift)}, qualifiziert für ${e.qualifications.replace(/,/g, ', ')} (${x.machines.map((m) => m.code).join(', ')}).`,
        upcoming.length ? `Abwesend: ${upcoming.map((a) => `${d(a.date_from)} bis ${d(a.date_to)}`).join('; ')}.` : 'Keine Abwesenheit eingetragen.',
        x.entries.length ? `Einsätze laut Plan: ${x.entries.slice(0, 6).map((p) => `${d(p.date)} ${p.machine_code} ${p.number}`).join('; ')}.` : 'Aktuell nicht eingeplant.',
      ].join('\n'),
      source: 'ERP: Personal, Planung',
    };
  },
};

// Welche Datensätze nennt die Frage? (Nummern, Codes, Namen; Material auch ohne Dicke, z. B. "HX340")
function findEntities(q) {
  const L = lookup();
  const low = norm(q);
  const found = [];
  const has = (code) => new RegExp(`(^|[^a-z0-9äöüß])${code.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9äöüß]|$)`).test(low);
  for (const x of L.orders) if (has(x)) found.push(['auftrag', x]);
  for (const x of L.purchase_orders) if (has(x)) found.push(['bestellung', x]);
  for (const x of L.products) if (has(x)) found.push(['artikel', x]);
  for (const x of L.machines) if (has(x)) found.push(['maschine', x]);
  for (const x of L.materials) if (has(x) || has(x.split('-')[0])) found.push(['material', x]);
  for (const c of L.customers) if (low.includes(norm(c.name)) || has(c.name.split(' ')[0]) || has(c.code)) found.push(['kunde', c.code]);
  for (const s of L.suppliers) if (low.includes(norm(s.name)) || has(s.name.split(' ')[0])) found.push(['lieferant', s.id]);
  for (const e of L.employees) if (low.includes(norm(e.name)) || has(e.name.split(' ').slice(-1)[0])) found.push(['mitarbeiter', e.id]);
  return found;
}

// ---------- Auskünfte ohne bestimmten Datensatz ----------
function general(q) {
  const t = today();
  const machineType = MACHINE_WORDS.find(([re]) => re.test(q))?.[1];

  if (/(wer|welche[rn]?\s+(mitarbeiter|kolleg|bediener|person))/i.test(q) && /(bedien|kann|qualifi|fahren|darf\s+an|einsetzbar|vertret)/i.test(q) && machineType) {
    const emps = all("SELECT * FROM employees WHERE ',' || qualifications || ',' LIKE ? ORDER BY shift, name", `%,${machineType},%`);
    const absent = new Set(all('SELECT employee_id FROM absences WHERE date_from <= ? AND date_to >= ?', t, t).map((a) => a.employee_id));
    return { text: `Für ${machineType} qualifiziert: ${emps.map((e) => `${e.name} (${shift(e.shift)}${absent.has(e.id) ? ', heute abwesend' : ''})`).join(', ')}.`, source: 'ERP: Personal' };
  }
  if (/(wer|welche[rn]?\s+(mitarbeiter|kolleg))/i.test(q) && /(fehlt|fehlen|abwesend|krank|urlaub|nicht da|ausfall|ausgefallen)/i.test(q) || /(abwesenheit|personalausfall)/i.test(q)) {
    const abs = all('SELECT a.date_from, a.date_to, e.name, e.shift, e.qualifications FROM absences a JOIN employees e ON e.id = a.employee_id WHERE a.date_to >= ? ORDER BY a.date_from', t);
    if (!abs.length) return { text: 'Aktuell ist keine Abwesenheit eingetragen.', source: 'ERP: Personal' };
    return { text: `Abwesenheiten ab heute: ${abs.map((a) => `${a.name} (${shift(a.shift)}, ${a.qualifications.replace(/,/g, ', ')}) von ${d(a.date_from)} bis ${d(a.date_to)}${a.date_from <= t ? ', fehlt heute' : ''}`).join('; ')}.`, source: 'ERP: Personal' };
  }
  if (/(heute|morgen|aktuell|gerade|als nächstes|diese woche)/i.test(q) && /(produzier|gefertigt|fertig(t|en)|läuft|laufen|plan|belegung|eingeplant)/i.test(q) && !/(gestört|störung|defekt|verfügbar|status|betriebsbereit)/i.test(q)) {
    const day = /morgen/i.test(q) ? addWorkdays(t, 1) : t;
    const rows = all(`SELECT pe.date, pe.shift, pe.qty, o.number, p.code AS product_code, m.code AS machine_code, e.name AS employee_name FROM plan_entries pe
      JOIN customer_orders o ON o.id = pe.order_id JOIN products p ON p.id = o.product_id JOIN machines m ON m.id = pe.machine_id LEFT JOIN employees e ON e.id = pe.employee_id
      WHERE pe.date = ? ORDER BY m.code, pe.shift`, day);
    return { text: rows.length ? `Plan für ${d(day)}:\n${rows.map((r) => `${r.machine_code} ${shift(r.shift)}: ${r.number} (${r.product_code}, ${nf(r.qty)} Stk${r.employee_name ? `, ${r.employee_name}` : ''})`).join('\n')}` : `Für ${d(day)} ist nichts eingeplant.`, source: 'ERP: Planung' };
  }
  if (/(maschine|anlage|presse|laser|roboter)/i.test(q) && /(gestört|störung|defekt|ausgefallen|steht|verfügbar|status|betriebsbereit|wartung|läuft)/i.test(q)) {
    const ms = all('SELECT * FROM machines ORDER BY code').filter((m) => !machineType || m.type === machineType);
    const down = ms.filter((m) => m.status !== 'betriebsbereit');
    return {
      text: (down.length ? `Nicht verfügbar: ${down.map((m) => `${m.code} ${m.name} (${m.status}${m.down_until ? ` bis ${d(m.down_until)}` : ', Ende unbekannt'})`).join('; ')}. ` : 'Keine Maschine ist gestört. ') +
        `Betriebsbereit: ${ms.filter((m) => m.status === 'betriebsbereit').map((m) => m.code).join(', ') || 'keine'}.`,
      source: 'ERP: Maschinen',
    };
  }
  if (/(auftr[aä]g|lieferung|termin)/i.test(q) && /(verspätet|verspätung|gefährdet|blockiert|kritisch|problem|verzug|zu spät|risiko)/i.test(q)) {
    const list = orderList('gefaehrdet').orders;
    return { text: list.length ? `Gefährdete Aufträge (${list.length}):\n${list.map(orderLine).join('\n')}` : 'Alle offenen Aufträge sind pünktlich eingeplant.', source: 'ERP: Kundenaufträge, Planung' };
  }
  if (/(bestellung|lieferant|wareneingang|zulauf)/i.test(q) && /(verspätet|verzug|offen|unterwegs|wann)/i.test(q) || /lieferverz/i.test(q)) {
    const late = purchaseOrderList('verspaetet').purchase_orders;
    const open = purchaseOrderList('offen').purchase_orders;
    return {
      text: (late.length ? `Verspätete Bestellungen: ${late.map((p) => `${p.number} ${p.material_code} von ${p.supplier_name}, neuer Termin ${d(p.eta)} (ursprünglich ${d(p.original_eta)})`).join('; ')}. ` : 'Keine Bestellung ist verspätet. ') +
        `Offene Bestellungen insgesamt: ${open.map((p) => `${p.number} ${nf(p.qty)} ${p.unit} ${p.material_code} am ${d(p.eta)}`).join('; ') || 'keine'}.`,
      source: 'ERP: Bestellungen',
    };
  }
  if (/(material|bestand|lager|blech|vorrat)/i.test(q) && /(knapp|fehlt|mindest|minimum|niedrig|reicht|engpass|unter|nachbestell)/i.test(q)) {
    const mats = all('SELECT * FROM materials ORDER BY code');
    const low = mats.filter((m) => m.stock < m.min_stock);
    return { text: low.length ? `Unter Mindestbestand: ${low.map((m) => `${m.code} (${nf(m.stock)} von mindestens ${nf(m.min_stock)} ${m.unit})`).join('; ')}.` : 'Kein Material liegt unter dem Mindestbestand.', source: 'ERP: Material' };
  }
  if (/(entscheidung|vorschl[aä]g|freigabe)/i.test(q) && /(offen|welche|anstehend|wie viele|gibt es)/i.test(q)) {
    const s = listSuggestions('offen');
    return { text: s.length ? `Offene Entscheidungen (${s.length}):\n${s.map((x) => `${x.title}`).join('\n')}` : 'Es gibt keine offenen Entscheidungen.', source: 'Assistent: Vorschläge' };
  }
  if (/(aufgabe|to-?do|zu tun|ansteht|erledigen|priorit)/i.test(q)) {
    const tasks = listTasks({ status: 'offen' }).slice(0, 8);
    return { text: tasks.length ? `Offene Aufgaben nach Priorität:\n${tasks.map((x) => `${x.title} (${x.department}${x.deadline ? `, Frist ${d(x.deadline)}` : ''}, ${x.quadrant_label})`).join('\n')}` : 'Es gibt keine offenen Aufgaben.', source: 'Assistent: Aufgaben' };
  }
  return null;
}

/** Antwort aus dem ERP oder null, wenn die Frage nichts Erkennbares enthält. */
export function answerFromErp(question) {
  const q = String(question || '');
  const ents = findEntities(q);
  const parts = [];
  const sources = [];
  const push = (r) => { if (r && !parts.includes(r.text)) { parts.push(r.text); sources.push(r.source); } };
  // Erst das allgemeine Anliegen (z. B. "wer kann Laser bedienen"), dann bis zu drei genannte Datensätze
  const g = general(q);
  const specific = ents.filter(([k]) => !(g && k === 'mitarbeiter' && /abwesen|fehlt/i.test(q)));
  if (g && !specific.length) push(g);
  const seen = new Set();
  for (const [kind, key] of specific) {
    const id = `${kind}:${key}`;
    if (seen.has(id) || seen.size >= 3) continue;
    seen.add(id);
    try { push(ENTITY[kind](String(key))); } catch { /* Datensatz nicht (mehr) vorhanden */ }
  }
  if (g && specific.length && !parts.length) push(g);
  if (!parts.length) return null;
  return { text: parts.join('\n\n'), sources: [...new Set(sources)], ruleQuestion: RULE_WORDS.test(q) };
}
