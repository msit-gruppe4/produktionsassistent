// Reaktionen auf erkannte Ereignisse: prüft die KI-Angaben gegen das ERP, übernimmt Fakten
// (z. B. neuer Liefertermin) und stößt die Neuplanung mit Alternativvorschlägen an.
import { all, get, insert, update, logEvent, getSetting } from '../db.js';
import { today, formatDe, addWorkdays } from '../dates.js';
import { createTask } from '../tasks.js';
import { addSuggestion, replanAndSuggest } from '../suggestions.js';
import { computePlan, loadPlanningData } from '../planning/planner.js';
import { domainOf, identifySender } from '../ai/erpContext.js';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9äöüß]/g, '');

function findPo(ev, email) {
  if (ev.po_number) {
    const po = get('SELECT * FROM purchase_orders WHERE UPPER(number) = UPPER(?)', ev.po_number.trim());
    if (po) return po;
  }
  if (ev.material_code) {
    const po = get(
      `SELECT po.* FROM purchase_orders po JOIN materials m ON m.id = po.material_id
       WHERE UPPER(m.code) = UPPER(?) AND po.status != 'geliefert' ORDER BY po.eta ASC LIMIT 1`, ev.material_code.trim());
    if (po) return po;
  }
  const sender = senderOf(email);
  if (sender.supplier) {
    const pos = all("SELECT * FROM purchase_orders WHERE status != 'geliefert' AND supplier_id = ?", sender.supplier.id);
    if (pos.length === 1) return pos[0];
  }
  return null;
}

function senderOf(email) {
  return identifySender(email.from_addr, { suppliers: all('SELECT * FROM suppliers'), customers: all('SELECT * FROM customers') });
}

function findEmployee(name) {
  if (!name) return null;
  const emps = all('SELECT * FROM employees');
  const n = norm(name);
  return emps.find((e) => norm(e.name) === n) || emps.find((e) => n.includes(norm(e.name.split(' ').slice(-1)[0]))) || null;
}

// Wendet ein Ereignis auf das ERP an. Rückgabe: { changed, message }
export function applyEvent(ev, email) {
  switch (ev.type) {
    case 'lieferverzug': {
      const po = findPo(ev, email);
      if (!po) return { changed: false, unresolved: true, message: `Lieferverzug konnte keiner Bestellung zugeordnet werden (${ev.po_number || ev.material_code || 'ohne Nummer'}).` };
      if (!ev.new_date) return { changed: false, unresolved: true, message: `Lieferverzug zu ${po.number} ohne erkennbaren neuen Termin.` };
      if (ev.new_date <= po.eta) return { changed: false, message: `${po.number}: Termin ${formatDe(ev.new_date)} liegt nicht nach dem bisherigen (${formatDe(po.eta)}), keine Änderung.` };
      update('purchase_orders', po.id, { eta: ev.new_date, status: 'verspätet', note: `Verzug laut Mail #${email.id}` });
      return { changed: true, message: `${po.number}: Liefertermin von ${formatDe(po.eta)} auf ${formatDe(ev.new_date)} verschoben.` };
    }
    case 'maschinenstoerung': {
      const mc = ev.machine_code && get('SELECT * FROM machines WHERE UPPER(code) = UPPER(?)', ev.machine_code.trim());
      if (!mc) return { changed: false, unresolved: true, message: `Maschine ${ev.machine_code || '?'} nicht im ERP gefunden.` };
      update('machines', mc.id, { status: 'Störung', down_until: ev.until_date, note: ev.note || `laut Mail #${email.id}` });
      return { changed: true, message: `${mc.code} auf Störung gesetzt (${ev.until_date ? `bis ${formatDe(ev.until_date)}` : 'Ende unbekannt'}).` };
    }
    case 'personalausfall': {
      const emp = findEmployee(ev.employee_name);
      if (!emp) return { changed: false, unresolved: true, message: `Mitarbeiter "${ev.employee_name || '?'}" nicht im ERP gefunden.` };
      const until = ev.until_date && ev.until_date >= today() ? ev.until_date : today();
      insert('absences', { employee_id: emp.id, date_from: today(), date_to: until, reason: `laut Mail #${email.id}` });
      return { changed: true, message: `Abwesenheit ${emp.name} bis ${formatDe(until)} eingetragen.` };
    }
    default:
      return { changed: false, message: '' };
  }
}

// Nennt die Mail eine bestehende Auftragsnummer dieses Kunden? Dann ist es eine Änderung, kein neuer Auftrag.
function referencedOrder(email, cust) {
  const text = `${email.subject || ''}\n${email.body || ''}`;
  const numbers = [...new Set((text.match(/\bKA-\d{3,6}\b/gi) || []).map((x) => x.toUpperCase()))];
  for (const nr of numbers) {
    const o = get("SELECT * FROM customer_orders WHERE UPPER(number) = ? AND status != 'fertig'", nr);
    if (o && (!cust || o.customer_id === cust.id)) return o;
  }
  return null;
}

// Je geänderter Angabe (Menge, Termin) ein eigener Vorschlag: Ein Mensch gibt jede Änderung einzeln frei.
// Am Kundenauftrag selbst ändert sich erst etwas, wenn der Vorschlag angenommen wird.
function changeSuggestion(order, ev, email) {
  const prod = get('SELECT * FROM products WHERE id = ?', order.product_id);
  const cust = get('SELECT * FROM customers WHERE id = ?', order.customer_id);
  const changes = [];
  if (ev.qty && ev.qty !== order.qty) changes.push({ ch: { qty: ev.qty }, text: `Menge ${order.qty.toLocaleString('de-DE')} → ${ev.qty.toLocaleString('de-DE')} Stk` });
  if (ev.due_date && ev.due_date !== order.due_date) changes.push({ ch: { due_date: ev.due_date }, text: `Termin ${formatDe(order.due_date)} → ${formatDe(ev.due_date)}` });
  if (!changes.length) {
    return { created: false, message: `Mail bezieht sich auf ${order.number}, aber Menge und Termin sind unverändert. Bitte Anliegen manuell prüfen.` };
  }
  const data = loadPlanningData();
  const before = computePlan(data);
  for (const { ch, text } of changes) {
    // Was-wäre-wenn: Plan nur mit dieser einen Änderung rechnen
    const after = computePlan({ ...data, orders: data.orders.map((o) => (o.id === order.id ? { ...o, ...ch } : o)) });
    const res = after.orders.find((o) => o.order_id === order.id);
    const worse = after.orders.filter((o) => {
      const b = before.orders.find((x) => x.order_id === o.order_id);
      return o.order_id !== order.id && b && b.state === 'pünktlich' && o.state !== 'pünktlich';
    });
    const resText = !res ? 'nicht berechenbar' : res.state === 'pünktlich' ? `machbar, fertig am ${formatDe(res.end)} auf ${res.machine_code}` : `${res.state}: ${res.note}`;
    addSuggestion({
      email_id: email.id,
      type: 'auftragsaenderung',
      title: `${order.number} ändern: ${text} (${prod.code}, ${cust.name})`,
      detail: `Wunsch des Kunden laut Mail. Simulation nur mit dieser Änderung: ${resText}.` + (worse.length ? ` Dadurch würden verspätet: ${worse.map((w) => w.number).join(', ')}.` : ' Keine anderen Aufträge werden verspätet.') + ' Erst nach Freigabe wird der Auftrag geändert, danach dem Kunden bestätigen.',
      action: { kind: 'update_order', order_id: order.id, changes: ch, dedupe: `change:${email.id}:${order.id}:${Object.keys(ch)[0]}` },
    });
  }
  return { created: true, message: `${changes.length === 1 ? 'Vorschlag' : `${changes.length} getrennte Vorschläge`} zur Änderung von ${order.number} erstellt (${changes.map((c) => c.text).join('; ')}). Der Auftrag bleibt bis zur Freigabe unverändert.` };
}

function orderSuggestion(ev, email) {
  const cust = ev.customer_code && get('SELECT * FROM customers WHERE UPPER(code) = UPPER(?)', ev.customer_code.trim());
  const existing = referencedOrder(email, cust);
  if (existing) return changeSuggestion(existing, ev, email);
  const prod = ev.product_code && get('SELECT * FROM products WHERE UPPER(code) = UPPER(?)', ev.product_code.trim());
  if (!cust || !prod || !ev.qty || !ev.due_date) {
    return { created: false, message: 'Auftragsänderung erkannt, aber Kunde, Artikel, Menge oder Termin unklar. Bitte manuell prüfen.' };
  }
  // Was-wäre-wenn: Wie wirkt der zusätzliche Auftrag auf den Plan?
  const data = loadPlanningData();
  const fake = { id: -1, number: 'NEU', customer_id: cust.id, product_id: prod.id, qty: ev.qty, due_date: ev.due_date, status: 'offen', priority_boost: 0, customer_name: cust.name, customer_code: cust.code, customer_priority: cust.priority, product_code: prod.code, product_name: prod.name, machine_type: prod.machine_type, cycle_min: prod.cycle_min, setup_min: prod.setup_min };
  const before = computePlan(data);
  const after = computePlan({ ...data, orders: [...data.orders, fake] });
  const res = after.orders.find((o) => o.order_id === -1);
  const worse = after.orders.filter((o) => {
    const b = before.orders.find((x) => x.order_id === o.order_id);
    return b && b.state === 'pünktlich' && o.state !== 'pünktlich';
  });
  const resText = res.state === 'pünktlich' ? `machbar, fertig am ${formatDe(res.end)} auf ${res.machine_code}` : `${res.state}: ${res.note}`;
  addSuggestion({
    email_id: email.id,
    type: 'neuer_auftrag',
    title: `Auftrag anlegen: ${ev.qty.toLocaleString('de-DE')} Stk ${prod.code} für ${cust.name} bis ${formatDe(ev.due_date)}`,
    detail: `Simulation: ${resText}.` + (worse.length ? ` Dadurch würden verspätet: ${worse.map((w) => w.number).join(', ')}.` : ' Keine anderen Aufträge werden verspätet.'),
    action: { kind: 'create_order', customer_id: cust.id, product_id: prod.id, qty: ev.qty, due_date: ev.due_date, dedupe: `order:${email.id}:${prod.id}:${ev.qty}` },
  });
  return { created: true, message: 'Vorschlag für neuen Auftrag erstellt.' };
}

// Vertrauensprüfung (unabhängig von der KI): Wer darf welches Ereignis auslösen?
// Schützt davor, dass eine fremde Mail per Prompt Injection das ERP verändert.
export function checkTrust(ev, email) {
  const sender = senderOf(email);
  const who = sender.supplier?.name || sender.customer?.name || domainOf(email.from_addr) || 'unbekannt';
  if (ev.type === 'maschinenstoerung' || ev.type === 'personalausfall') {
    return sender.type === 'Intern' ? null : `Meldung "${ev.type}" kommt von externem Absender (${who}) und wird nicht automatisch übernommen.`;
  }
  if (ev.type === 'lieferverzug') {
    if (!sender.supplier) return `Lieferverzug von ${who}, der kein bekannter Lieferant ist.`;
    const po = findPo(ev, email);
    if (po && po.supplier_id !== sender.supplier.id) return `Bestellung ${po.number} gehört nicht zum Absender ${sender.supplier.name}.`;
    return null;
  }
  if (ev.type === 'auftragsaenderung') {
    const cust = ev.customer_code && get('SELECT * FROM customers WHERE UPPER(code) = UPPER(?)', ev.customer_code.trim());
    if (!cust || sender.customer?.id !== cust.id) return `Auftrag/Abruf kommt nicht von der hinterlegten Adresse des Kunden (${who}).`;
    return null;
  }
  return null;
}

// Verarbeitet alle Ereignisse einer analysierten Mail.
export function handleEvents(events, email, { forceSuggest = false } = {}) {
  const autoApply = getSetting('auto_apply_facts', true);
  const log = [];
  let changed = false;
  for (const ev of events) {
    const distrust = checkTrust(ev, email);
    if (distrust) {
      log.push(`Nicht übernommen: ${distrust}`);
      logEvent('sicherheit', 'Vertrauensprüfung', distrust, { email_id: email.id, event: ev });
      createTask({ email_id: email.id, title: 'Verdächtige Mail prüfen (nicht automatisch übernommen)', description: distrust, deadline: today(), urgent: true, important: true, critical: false, department: 'IT' });
      continue;
    }
    if (ev.type === 'auftragsaenderung') {
      log.push(orderSuggestion(ev, email).message);
      continue;
    }
    if (ev.type === 'reklamation') continue; // nur Aufgaben, keine ERP-Änderung
    if (!autoApply || forceSuggest) {
      addSuggestion({ email_id: email.id, type: 'ereignis', title: `Ereignis übernehmen: ${ev.type} ${ev.po_number || ev.machine_code || ev.employee_name || ''}`, detail: JSON.stringify(ev), action: { kind: 'apply_event', event: ev, dedupe: `ev:${email.id}:${ev.type}` } });
      log.push(forceSuggest ? 'Ereignis wegen niedriger Konfidenz nur als Vorschlag angelegt.' : 'Ereignis als Vorschlag angelegt (automatische Übernahme ist ausgeschaltet).');
      continue;
    }
    const r = applyEvent(ev, email);
    if (r.message) log.push(r.message);
    if (r.changed) {
      changed = true;
      logEvent('erp', 'KI-Assistent', r.message, { email_id: email.id, event: ev });
    }
    if (r.unresolved) {
      createTask({ email_id: email.id, title: 'KI-Ergebnis prüfen: Zuordnung zum ERP fehlt', description: r.message, deadline: addWorkdays(today(), 0), urgent: true, important: true, critical: false, department: 'Allgemein' });
    }
  }
  let plan = null;
  if (changed) plan = replanAndSuggest(`Mail #${email.id}: ${email.subject}`, email.id).result.summary;
  return { log, changed, plan };
}
