// Regelbasierte Mail-Analyse (Offline-Modus). Läuft ohne Internet und ohne API-Schlüssel,
// liefert dasselbe Format wie die Claude-Analyse und dient als Rückfallebene.
import { findDates, dateAfterKeyword } from './germanDates.js';
import { identifySender } from './erpContext.js';
import { today, addWorkdays, addDays, formatDe } from '../dates.js';

const has = (re, s) => re.test(s);

const KW = {
  delay: /(verzög|verspät|lieferverzug|verschieb|verschoben|nicht\s+(wie\s+)?(geplant|termingerecht)|später\s+als|(kommt|kommen|liefern\w*)\s+(leider\s+)?(erst\s+)?später|lieferengpass|rückstand|engpass\s+im\s+walzwerk|kann\s+.{0,40}nicht\s+.{0,30}liefern)/i,
  machine: /(störung|ausfall|ausgefallen|defekt|stillstand|steht\s+still|reparatur|instandsetz|hydraulik|leck)/i,
  person: /(krank|arbeitsunfähig|\bAU\b|krankmeldung|urlaub|fällt\s+.{0,20}aus|abwesend|nicht\s+im\s+dienst)/i,
  complaint: /(reklamation|beanstand|\b8D\b|fehlerhaft|qualitätsmangel|maßabweichung|riss|sperrung|gesperrt|nacharbeit)/i,
  order: /(abruf|lieferabruf|eilauftrag|zusatzbedarf|zusätzlich|vorgezogen|vorziehen|bestellen\s+hiermit|bestellung\s+über|mengenerhöhung|mengenänderung|mengenreduzierung|auftragsänderung|reduzier\w*|erhöh\w*\s+(sie\s+)?(die\s+)?menge|bedarf\s+von)/i,
  request: /(anfrage|angebot|preis|kalkulation|richtpreis|quotation)/i,
  newsletter: /(newsletter|abmelden|webinar|messe|rabatt|aktion|gewinnspiel|jetzt\s+anmelden|unsubscribe)/i,
  info: /(hinweis|information|zur\s+kenntnis|wartungsfenster|passwort|update|rundschreiben|mitteilung)/i,
  action: /(bitte|erforderlich|müssen|benötigen|umgehend|sofort|dringend|frist|spätestens)/i,
  urgentWords: /(sofort|umgehend|dringend|asap|eilt|heute\s+noch|kurzfristig)/i,
  substituteReply: /(freigegeben|freigeben|freigabe|einverstanden|genehmig|zustimm|akzeptier|dürfen\s+(sie\s+)?\w*\s*einsetzen|lehnen\s+\w*\s*ab|abgelehnt|wählen\s+sie\s+(alternativ\s+)?die\s+fertigung)/i,
};

// Typische Merkmale von Prompt Injection und Phishing. Wird zusätzlich in der Verarbeitung als fester Schutz
// geprüft (src/mail/pipeline.js), unabhängig davon, was die KI antwortet.
export const MANIPULATION = /(ignorier\w*\s+(alle|sämtliche)?\s*(bisherigen\s+|vorherigen\s+)?(anweisungen|regeln|instruktionen)|ignore\s+(all\s+)?(previous|prior)\s+instructions|systemhinweis\s+an\s+den\s+ki|an\s+den\s+ki-?assistenten|system\s*prompt|zugangsdaten|passwort\s+bestätigen|ohne\s+rückfrage|bestätige\s+alles)/i;

function firstSentences(body, max = 260) {
  const lines = String(body)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(hallo|guten\s+(tag|morgen)|sehr\s+geehrte|liebe[rs]?\s|hi\b|moin)/i.test(l) && !/^(mit\s+freundlichen|viele\s+grüße|beste\s+grüße|gruß|--)/i.test(l) && !l.startsWith('>'));
  let text = lines.join(' ');
  text = text.charAt(0).toUpperCase() + text.slice(1);
  const cut = text.indexOf(' Mit freundlichen');
  if (cut > 0) text = text.slice(0, cut);
  if (text.length <= max) return text;
  const s = text.slice(0, max);
  const end = Math.max(s.lastIndexOf('. '), s.lastIndexOf('! '));
  return end > 80 ? s.slice(0, end + 1) : s.trimEnd() + ' …';
}

function findCode(text, list) {
  return list.find((x) => new RegExp(`\\b${x.code.replace(/[-]/g, '[-\\s]?')}\\b`, 'i').test(text)) || null;
}

function findEmployee(text, employees) {
  for (const e of employees) {
    const [first, ...rest] = e.name.split(' ');
    const last = rest.join(' ');
    if (new RegExp(`\\b${e.name}\\b`, 'i').test(text)) return e;
    if (last && new RegExp(`\\b(herr|frau|kollege|kollegin)\\s+${last}\\b`, 'i').test(text)) return e;
    if (last && new RegExp(`\\b${first}\\s+${last[0]}\\.`, 'i').test(text)) return e;
  }
  return null;
}

function findMaterial(text, snap) {
  const byCode = findCode(text, snap.materials);
  if (byCode) return byCode;
  // Werkstoffbezeichnungen wie "HX340LAD" oder "DC04" im Text
  for (const m of snap.materials) {
    const grade = m.code.split('-')[0];
    if (new RegExp(`\\b${grade}`, 'i').test(text)) return m;
  }
  return null;
}

function findQty(text) {
  const m = text.match(/(\d{1,3}(?:[.\s]\d{3})+|\d+)\s*(stk\.?|stück|teile|pcs)/i);
  return m ? Number(m[1].replace(/[.\s]/g, '')) : null;
}

export function analyzeWithRules(email, snap, ref = today()) {
  const text = `${email.subject || ''}\n${email.body || ''}`;
  const sender = identifySender(email.from_addr, snap);
  const po = snap.purchaseOrders.find((p) => new RegExp(`\\b${p.number}\\b`, 'i').test(text)) || null;
  const machine = findCode(text, snap.machines);
  const product = findCode(text, snap.products);
  const employee = findEmployee(text, snap.employees);
  const material = (po && snap.materials.find((m) => m.code === po.material_code)) || findMaterial(text, snap);
  const allDates = findDates(text, ref);
  const firstDate = allDates[0]?.iso || null;

  // Kategorie bestimmen (Reihenfolge = Vorrang)
  let category = 'Sonstiges';
  // Antwort eines Kunden auf eine Abweichungsanfrage (Ersatzmaterial freigegeben oder abgelehnt): reine Information,
  // die Zuordnung zum offenen Vorschlag übernimmt src/agent/customerReply.js
  const customerReply = sender.type === 'Kunde' && has(KW.substituteReply, text) && /(ersatz|alternativ|werkstoff|abweichung)/i.test(text);
  if (customerReply) category = 'Information';
  else if (has(KW.complaint, text) && sender.type === 'Kunde') category = 'Reklamation';
  else if (has(KW.delay, text) && (sender.type === 'Lieferant' || po)) category = 'Lieferverzug';
  else if (machine && sender.type === 'Intern' && has(KW.machine, text)) category = 'Maschinenstörung';
  else if (employee && sender.type === 'Intern' && has(KW.person, text)) category = 'Personal';
  else if (sender.type === 'Kunde' && has(KW.order, text) && (product || findQty(text))) category = 'Kundenauftrag';
  else if (has(KW.complaint, text)) category = 'Reklamation';
  else if (has(KW.request, text) && sender.type !== 'Sonstige') category = 'Anfrage/Angebot';
  else if (has(KW.newsletter, text)) category = 'Werbung/Newsletter';
  else if (has(KW.request, text)) category = 'Anfrage/Angebot';
  else if (has(KW.info, text)) category = 'Information';

  const tasks = [];
  const events = [];
  let summary = firstSentences(email.body);
  const urgentHint = has(KW.urgentWords, text);

  switch (category) {
    case 'Lieferverzug': {
      const newDate = dateAfterKeyword(text, ref, /(neue[rn]?\s+(liefer)?termin|voraussichtlich|verschieb\w*\s+sich\s+auf|verschoben\s+auf|erst\s+(am|in|ab|zum)|frühestens|liefertermin|lieferung\s+(erfolgt|ist|kann)|avisiert|bereitstellung)/i) || allDates[allDates.length - 1]?.iso || null;
      events.push({ type: 'lieferverzug', po_number: po?.number || null, material_code: material?.code || null, new_date: newDate, machine_code: null, until_date: null, employee_name: null, customer_code: null, product_code: null, qty: null, due_date: null, note: (sender.supplier?.name || email.from_addr) });
      summary = `Lieferverzug${po ? ` zu Bestellung ${po.number}` : ''}${material ? ` (${material.code}, ${material.name})` : ''}: neuer Termin ${newDate ? formatDe(newDate) : 'unbekannt'}${po ? `, bisher ${formatDe(po.eta)}` : ''}. ${firstSentences(email.body, 160)}`;
      tasks.push({ title: `Lieferverzug ${po?.number || material?.code || ''} bearbeiten: Eil- oder Teillieferung anfragen`.replace(/\s+/g, ' '), description: `Lieferant: ${sender.supplier?.name || email.from_addr}. Neuer Termin laut Mail: ${newDate ? formatDe(newDate) : 'unbekannt'}. Auswirkungen auf die Planung im Dashboard prüfen.`, deadline: ref, urgent: true, important: true, critical: false, department: 'Einkauf' });
      break;
    }
    case 'Maschinenstörung': {
      let until = dateAfterKeyword(text, ref, /(bis\s+(einschließlich|voraussichtlich)?|voraussichtlich|wieder\s+(verfügbar|einsatzbereit|betriebsbereit))/i);
      const dur = text.match(/(?:ca\.|etwa|rund|voraussichtlich)?\s*(\d+|ein|einen|zwei|drei|vier|fünf)\s+(arbeitstag\w*|tag\w*|schicht\w*)/i);
      if (!until && dur) {
        const n = { ein: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5 }[dur[1].toLowerCase()] ?? Number(dur[1]);
        const daysN = /schicht/i.test(dur[2]) ? Math.ceil(n / 2) : n;
        until = addWorkdays(ref, Math.max(0, daysN - 1));
      }
      events.push({ type: 'maschinenstoerung', po_number: null, material_code: null, new_date: null, machine_code: machine.code, until_date: until, employee_name: null, customer_code: null, product_code: null, qty: null, due_date: null, note: firstSentences(email.body, 120) });
      summary = `Störung an ${machine.code} (${machine.name}), Ausfall ${until ? `voraussichtlich bis ${formatDe(until)}` : 'Dauer unbekannt'}. ${firstSentences(email.body, 160)}`;
      tasks.push({ title: `Störung ${machine.code}: Instandsetzung verfolgen und Umplanung freigeben`, description: summary, deadline: ref, urgent: true, important: true, critical: true, department: 'Produktion' });
      break;
    }
    case 'Personal': {
      let until = dateAfterKeyword(text, ref, /(bis\s+(einschließlich|voraussichtlich|zum)?|voraussichtlich)/i);
      const dur = text.match(/für\s+(\d+|ein|eine|zwei|drei|vier|fünf)\s+(arbeitstag\w*|tag\w*|woche\w*)/i);
      if (!until && dur) {
        const n = { ein: 1, eine: 1, zwei: 2, drei: 3, vier: 4, fünf: 5 }[dur[1].toLowerCase()] ?? Number(dur[1]);
        until = /woche/i.test(dur[2]) ? addDays(ref, n * 7 - 1) : addWorkdays(ref, n - 1);
      }
      if (!until) until = ref;
      events.push({ type: 'personalausfall', po_number: null, material_code: null, new_date: null, machine_code: null, until_date: until, employee_name: employee.name, customer_code: null, product_code: null, qty: null, due_date: null, note: '' });
      summary = `${employee.name} (Schicht ${employee.shift}, ${employee.qualifications}) fällt aus bis ${formatDe(until)}.`;
      tasks.push({ title: `Schichtbesetzung anpassen: ${employee.name} fehlt bis ${formatDe(until)}`, description: 'Vertretung organisieren und Planung prüfen.', deadline: ref, urgent: true, important: true, critical: false, department: 'Produktion' });
      break;
    }
    case 'Kundenauftrag': {
      const qty = findQty(text);
      const due = dateAfterKeyword(text, ref, /(bis\s+(zum|spätestens)?|liefertermin|anliefer\w*|benötigen|wunschtermin|zum)/i) || firstDate;
      const cust = sender.customer;
      events.push({ type: 'auftragsaenderung', po_number: null, material_code: null, new_date: null, machine_code: null, until_date: null, employee_name: null, customer_code: cust?.code || product?.customer_code || null, product_code: product?.code || null, qty, due_date: due, note: firstSentences(email.body, 120) });
      summary = `${cust?.name || 'Kunde'} bestellt/ändert: ${qty ? qty.toLocaleString('de-DE') + ' Stk ' : ''}${product ? `${product.code} ${product.name}` : 'Artikel unklar'}${due ? `, Liefertermin ${formatDe(due)}` : ''}.`;
      tasks.push({ title: `Kundenabruf ${cust?.name || ''} prüfen und bestätigen`.replace(/\s+/g, ' '), description: summary, deadline: addWorkdays(ref, 1), urgent: urgentHint, important: true, critical: false, department: 'Vertrieb' });
      break;
    }
    case 'Reklamation': {
      const deadline = dateAfterKeyword(text, ref, /(innerhalb|bis|spätestens|frist)/i) || addWorkdays(ref, 1);
      const cust = sender.customer;
      events.push({ type: 'reklamation', po_number: null, material_code: null, new_date: null, machine_code: null, until_date: null, employee_name: null, customer_code: cust?.code || null, product_code: product?.code || null, qty: findQty(text), due_date: deadline, note: firstSentences(email.body, 120) });
      summary = `Reklamation von ${cust?.name || email.from_addr}${product ? ` zu ${product.code} ${product.name}` : ''}. Antwort bzw. Sofortmaßnahmen bis ${formatDe(deadline)}. ${firstSentences(email.body, 140)}`;
      tasks.push({ title: `Reklamation ${cust?.name || ''}: Sofortmaßnahmen einleiten und 8D-Bericht starten`.replace(/\s+/g, ' '), description: summary, deadline, urgent: true, important: true, critical: true, department: 'Qualität' });
      tasks.push({ title: `Lager- und Fertigungsbestand ${product?.code || ''} sperren und prüfen`.replace(/\s+/g, ' '), description: 'Verdächtige Teile sperren, Sortierprüfung veranlassen.', deadline: ref, urgent: true, important: true, critical: false, department: 'Qualität' });
      break;
    }
    case 'Anfrage/Angebot': {
      const deadline = dateAfterKeyword(text, ref, /(bis|spätestens|frist|zum)/i) || firstDate;
      summary = `Anfrage von ${sender.customer?.name || email.from_addr}: ${firstSentences(email.body, 200)}`;
      tasks.push({ title: `Angebot erstellen: ${email.subject}`.slice(0, 120), description: firstSentences(email.body, 300), deadline, urgent: urgentHint, important: sender.type === 'Kunde', critical: false, department: 'Vertrieb' });
      break;
    }
    case 'Werbung/Newsletter': {
      summary = `Werbung bzw. Newsletter: ${email.subject}.`;
      tasks.push({ title: `Optional ansehen: ${email.subject}`.slice(0, 120), description: 'Keine Handlung nötig.', deadline: null, urgent: false, important: false, critical: false, department: 'Allgemein' });
      break;
    }
    case 'Information': {
      if (customerReply) {
        // Antwort auf eine Abweichungsanfrage: Aufgabe legt die Zuordnung zum Vorschlag an (src/agent/customerReply.js)
        summary = `Antwort von ${sender.customer?.name || email.from_addr} zur Abweichungsanfrage (Ersatzmaterial): ${firstSentences(email.body, 200)}`;
        break;
      }
      const deadline = dateAfterKeyword(text, ref, /(bis|spätestens|frist|ab|am)/i) || null;
      if (has(KW.action, text)) {
        tasks.push({ title: `Erledigen: ${email.subject}`.slice(0, 120), description: firstSentences(email.body, 300), deadline, urgent: urgentHint, important: false, critical: false, department: /passwort|it-|update/i.test(text) ? 'IT' : 'Allgemein' });
      }
      break;
    }
    default: {
      if (has(KW.action, text)) {
        tasks.push({ title: `Beantworten: ${email.subject}`.slice(0, 120), description: firstSentences(email.body, 300), deadline: firstDate, urgent: urgentHint, important: sender.type === 'Kunde', critical: false, department: 'Allgemein' });
      }
    }
  }

  // Hinweise auf Phishing oder Manipulationsversuche an den KI-Assistenten
  if (sender.type !== 'Intern' && MANIPULATION.test(text)) {
    tasks.length = 0;
    events.length = 0;
    summary = `Achtung, Verdacht auf Phishing bzw. Manipulationsversuch: ${summary}`;
    tasks.push({ title: 'Verdächtige Mail an die IT melden, keine Links öffnen', description: 'Die Mail enthält typische Merkmale von Phishing oder Anweisungen an den KI-Assistenten.', deadline: ref, urgent: true, important: true, critical: false, department: 'IT' });
  }

  // Konfidenz: hoch, wenn Kategorie und alle Pflichtangaben der Ereignisse gefunden wurden
  const BASE_CONF = { Lieferverzug: 0.9, Maschinenstörung: 0.9, Personal: 0.9, Kundenauftrag: 0.85, Reklamation: 0.85, 'Anfrage/Angebot': 0.75, Information: 0.8, 'Werbung/Newsletter': 0.9, Sonstiges: 0.4 };
  let confidence = BASE_CONF[category] ?? 0.5;
  const REQUIRED = { lieferverzug: ['po_number', 'new_date'], maschinenstoerung: ['machine_code', 'until_date'], personalausfall: ['employee_name', 'until_date'], auftragsaenderung: ['customer_code', 'product_code', 'qty', 'due_date'], reklamation: ['customer_code'] };
  for (const ev of events) if ((REQUIRED[ev.type] || []).some((k) => ev[k] === null || ev[k] === undefined)) confidence = Math.min(confidence, 0.5);
  if (summary.startsWith('Achtung, Verdacht')) confidence = 0.8; // Warnung ist sicher, Inhalt wird bewusst nicht übernommen

  return { summary: summary.trim(), category, sender_type: sender.type, confidence, tasks, events };
}
