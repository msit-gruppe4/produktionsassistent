// Werkzeuge für den Assistent-Chat in n8n (AI Agent). n8n ruft sie per HTTP mit dem n8n-Schlüssel auf.
// Lesen: ERP suchen, ERP-Detail, Alternativen (Ersatzmaterial) prüfen.
// Schreiben: nur einen OFFENEN Vorschlag anlegen. Annehmen kann ausschließlich ein Mensch
// (Freigabe-Mail in n8n Workflow 3 oder Cockpit). Prüfung und Rechnung macht fester Code, nicht die KI.
import { all, get, update } from '../db.js';
import { computePlan, loadPlanningData } from '../planning/planner.js';
import { formatDe } from '../dates.js';
import { addSuggestion } from '../suggestions.js';

const rank = (r) => (!r ? 99 : r.state === 'pünktlich' ? 0 : r.state === 'verspätet' ? 1 + r.late_days : 50);
const describe = (r) =>
  !r ? 'unbekannt'
    : r.state === 'pünktlich' ? `pünktlich (fertig ${formatDe(r.end)})`
    : r.state === 'verspätet' ? `${r.late_days} Arbeitstag(e) verspätet (fertig ${formatDe(r.end)})`
    : r.state;

function findOrder(nr) {
  const n = String(nr || '').trim().toUpperCase().replace(/^KA(\d)/, 'KA-$1');
  return get(`SELECT o.*, p.code AS product_code, p.name AS product_name, c.name AS customer_name, c.code AS customer_code
    FROM customer_orders o JOIN products p ON p.id = o.product_id JOIN customers c ON c.id = o.customer_id WHERE UPPER(o.number) = ?`, n);
}

// Simuliert einen Ersatz und liefert Wirkung auf den Auftrag und Nebenwirkungen auf andere Aufträge
function simulate(data, base, order, materialId, substituteId) {
  const sim = computePlan({ ...data, overrides: [...data.overrides, { order_id: order.id, material_id: materialId, substitute_id: substituteId }] });
  const before = base.orders.find((x) => x.order_id === order.id);
  const after = sim.orders.find((x) => x.order_id === order.id);
  const worse = sim.orders.filter((x) => x.order_id !== order.id && rank(x) > rank(base.orders.find((y) => y.order_id === x.order_id))).map((x) => x.number);
  return { before, after, worse, improves: rank(after) < rank(before) };
}

/** Welche Ersatzmaterialien sind für einen Auftrag zulässig, und was würden sie bewirken? Nur lesend. */
export function alternativesForOrder(nr) {
  const order = findOrder(nr);
  if (!order) return { error: `Auftrag "${nr}" nicht gefunden. Nummern haben die Form KA-1001.` };
  const data = loadPlanningData();
  const base = computePlan(data);
  const res = base.orders.find((x) => x.order_id === order.id);
  const bom = all('SELECT b.material_id, b.qty_per_piece, m.code, m.name, m.unit, m.unit_cost FROM bom b JOIN materials m ON m.id = b.material_id WHERE b.product_id = ?', order.product_id);
  const materials = bom.map((b) => {
    const used = data.overrides.find((x) => x.order_id === order.id && x.material_id === b.material_id);
    const info = res?.materials.find((m) => m.material_id === (used ? used.substitute_id : b.material_id));
    const subs = all('SELECT s.*, m.code, m.name, m.unit_cost FROM material_substitutes s JOIN materials m ON m.id = s.substitute_id WHERE s.material_id = ?', b.material_id);
    return {
      material: b.code, name: b.name, bedarf: Math.round(b.qty_per_piece * order.qty), einheit: b.unit,
      frei_im_lager: info?.free_now ?? null, verfuegbar_ab: info?.available_day ? formatDe(info.available_day) : 'nicht im Planungshorizont',
      engpass: !!res?.limiting_materials.includes(b.code),
      bereits_ersetzt_durch: used ? get('SELECT code FROM materials WHERE id = ?', used.substitute_id)?.code : null,
      ersatzmaterialien: subs.map((s) => {
        const sim = simulate(data, base, order, b.material_id, s.substitute_id);
        return {
          ersatz: s.code, name: s.name, kundenfreigabe_noetig: !!s.requires_approval, hinweis: s.note,
          lagerbestand: Math.round(get('SELECT stock FROM materials WHERE id = ?', s.substitute_id)?.stock ?? 0), mehrkosten_eur: Math.round(b.qty_per_piece * order.qty * (s.unit_cost - b.unit_cost)),
          auftrag_danach: describe(sim.after), verbessert: sim.improves,
          verschlechtert_andere: sim.worse,
        };
      }),
    };
  });
  return {
    auftrag: order.number, kunde: `${order.customer_name} (${order.customer_code})`, artikel: `${order.product_code} ${order.product_name}`,
    menge: order.qty, liefertermin: formatDe(order.due_date), status_heute: describe(res), materialien: materials,
    hinweis: 'Werte sind vom Planungssystem berechnet. Ein Vorschlag wird erst wirksam, wenn ein Mensch ihn annimmt.',
  };
}

/** Legt einen offenen Ersatzmaterial-Vorschlag an. Ändert nichts am ERP. */
export function proposeSubstitute({ auftrag, material, ersatz, begruendung } = {}) {
  const order = findOrder(auftrag);
  if (!order) return { error: `Auftrag "${auftrag}" nicht gefunden.` };
  if (['fertig', 'erledigt', 'storniert'].includes(order.status)) return { error: `Auftrag ${order.number} ist ${order.status}.` };
  const mat = get('SELECT * FROM materials WHERE UPPER(code) = UPPER(?)', String(material || '').trim());
  const sub = get('SELECT * FROM materials WHERE UPPER(code) = UPPER(?)', String(ersatz || '').trim());
  if (!mat || !sub) return { error: 'Material oder Ersatzmaterial nicht gefunden. Codes wie HX340-20 verwenden (siehe alternativen_pruefen).' };
  if (!get('SELECT 1 AS x FROM bom WHERE product_id = ? AND material_id = ?', order.product_id, mat.id)) return { error: `${mat.code} wird für ${order.number} nicht verwendet.` };
  const rule = get('SELECT * FROM material_substitutes WHERE material_id = ? AND substitute_id = ?', mat.id, sub.id);
  if (!rule) return { error: `${sub.code} ist laut ERP kein zulässiger Ersatz für ${mat.code}. Kein Vorschlag angelegt.` };
  const data = loadPlanningData();
  if (data.overrides.find((x) => x.order_id === order.id && x.material_id === mat.id)) return { error: `Für ${order.number} ist ${mat.code} bereits ersetzt.` };
  const base = computePlan(data);
  const sim = simulate(data, base, order, mat.id, sub.id);
  const qty = all('SELECT qty_per_piece FROM bom WHERE product_id = ? AND material_id = ?', order.product_id, mat.id)[0].qty_per_piece * order.qty;
  const extra = Math.round(qty * (sub.unit_cost - mat.unit_cost));
  const title = `${order.number}: ${sub.code} statt ${mat.code} einsetzen`;
  const detail =
    `Angefragt im Assistent-Chat${begruendung ? ` (${String(begruendung).slice(0, 200)})` : ''}. Auftrag ${order.number} (${order.product_code}, ${order.customer_name}) ist ${describe(sim.before)}. ` +
    `Mit ${sub.code} (${sub.name}) wäre er ${describe(sim.after)}. ${rule.note || ''} Mehrkosten ca. ${extra.toLocaleString('de-DE')} €.` +
    (sim.worse.length ? ` Achtung, dadurch verschlechtern sich: ${sim.worse.join(', ')}.` : ' Keine negativen Auswirkungen auf andere Aufträge.') +
    (rule.requires_approval ? ' Vor Umsetzung Abweichungsfreigabe beim Kunden einholen.' : '');
  const dedupe = `sub:${order.id}:${mat.id}:${sub.id}`;
  const open = all("SELECT id, title, action_json FROM suggestions WHERE status = 'offen'").find((s) => JSON.parse(s.action_json || '{}').dedupe === dedupe);
  if (open) {
    // Gleicher Vorschlag (z. B. von der Neuplanung) wartet schon: als im Chat angefragt markieren, damit er nicht automatisch verfällt
    update('suggestions', open.id, { action_json: JSON.stringify({ ...JSON.parse(open.action_json || '{}'), source: 'chat' }) });
    return { vorschlag_id: open.id, titel: open.title, status: 'offen', hinweis: 'Dieser Vorschlag existiert bereits und wartet auf Freigabe (Freigabe-Mail oder Cockpit). Es wurde kein zweiter angelegt.' };
  }
  const id = addSuggestion({
    type: 'ersatzmaterial', title, detail,
    action: { kind: 'override', order_id: order.id, material_id: mat.id, substitute_id: sub.id, requires_approval: !!rule.requires_approval, dedupe, source: 'chat' },
  });
  return {
    vorschlag_id: id, titel: title, beschreibung: detail, status: 'offen',
    hinweis: 'Vorschlag angelegt, aber NICHT umgesetzt. Eine Freigabe-Mail mit Approve/Disapprove ist unterwegs; annehmen kann nur ein Mensch (Mail oder Cockpit → Entscheidungen).',
  };
}
