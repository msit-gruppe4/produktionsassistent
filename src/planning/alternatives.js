// Leitet aus einem Planungsergebnis Handlungsvorschläge ab (Ersatzmaterial, Nachbestellung,
// Kapazität für andere Produkte nutzen, Kunden informieren). Jeder Vorschlag wird vorher mit
// einer Was-wäre-wenn-Planung durchgerechnet, damit nur wirksame Vorschläge erscheinen.
import { all, get } from '../db.js';
import { computePlan, loadPlanningData } from './planner.js';
import { addDays, today, formatDe } from '../dates.js';

function stateRank(r) {
  if (!r) return 99;
  if (r.state === 'pünktlich') return 0;
  if (r.state === 'verspätet') return 1 + r.late_days;
  return 50;
}

function describe(r) {
  if (!r) return 'unbekannt';
  if (r.state === 'pünktlich') return `pünktlich (fertig ${formatDe(r.end)})`;
  if (r.state === 'verspätet') return `${r.late_days} Arbeitstag(e) verspätet (fertig ${formatDe(r.end)})`;
  return r.state;
}

export function buildPlanSuggestions(result) {
  const data = loadPlanningData();
  const problems = result.orders.filter((o) => o.state !== 'pünktlich');
  const out = [];

  for (const o of problems) {
    const order = data.orders.find((x) => x.id === o.order_id);
    let solved = false;

    // 1) Ersatzmaterial
    for (const code of o.limiting_materials) {
      const mat = data.materials.find((m) => m.code === code);
      if (!mat) continue;
      const already = data.overrides.find((x) => x.order_id === o.order_id && x.substitute_id === mat.id);
      if (already) continue;
      const subs = all(
        `SELECT s.*, m.code, m.name, m.unit_cost FROM material_substitutes s JOIN materials m ON m.id = s.substitute_id WHERE s.material_id = ?`,
        mat.id,
      );
      for (const s of subs) {
        const sim = computePlan({
          ...data,
          overrides: [...data.overrides, { order_id: o.order_id, material_id: mat.id, substitute_id: s.substitute_id }],
        });
        const after = sim.orders.find((x) => x.order_id === o.order_id);
        if (stateRank(after) >= stateRank(o)) continue;
        // Nebenwirkungen: verschlechtern sich andere Aufträge?
        const worse = sim.orders.filter((x) => {
          const before = result.orders.find((y) => y.order_id === x.order_id);
          return x.order_id !== o.order_id && stateRank(x) > stateRank(before);
        });
        const bomQty = o.materials.find((x) => x.code === code)?.required || 0;
        const extraCost = Math.round(bomQty * (s.unit_cost - mat.unit_cost));
        out.push({
          type: 'ersatzmaterial',
          title: `${o.number}: ${s.code} statt ${code} einsetzen`,
          detail:
            `Auftrag ${o.number} (${o.product_code} ${o.product_name}, ${o.customer}) ist ${describe(o)}. ` +
            `Mit Ersatzmaterial ${s.code} (${s.name}) wäre er ${describe(after)}. ${s.note} ` +
            `Mehrkosten ca. ${extraCost.toLocaleString('de-DE')} €.` +
            (worse.length ? ` Achtung, dadurch verschlechtern sich: ${worse.map((w) => w.number).join(', ')}.` : ' Keine negativen Auswirkungen auf andere Aufträge.') +
            (s.requires_approval ? ' Vor Umsetzung Abweichungsfreigabe beim Kunden einholen.' : ''),
          action: { kind: 'override', order_id: o.order_id, material_id: mat.id, substitute_id: s.substitute_id, requires_approval: !!s.requires_approval, dedupe: `sub:${o.order_id}:${mat.id}:${s.substitute_id}` },
        });
        if (after.state === 'pünktlich') solved = true;
      }
    }

    // 2) Nachbestellung, wenn Material im Horizont fehlt oder zu spät kommt
    for (const code of o.limiting_materials) {
      const mat = data.materials.find((m) => m.code === code);
      if (!mat) continue;
      const sup = get('SELECT * FROM suppliers WHERE id = ?', mat.supplier_id);
      const need = o.materials.find((x) => x.code === code);
      const shortage = Math.max(need.required - need.free_now, 0) || need.required;
      const qty = Math.ceil(shortage / 500) * 500;
      const eta = addDays(today(), sup.lead_time_days);
      const sim = computePlan({
        ...data,
        purchaseOrders: [...data.purchaseOrders, { id: -1, material_id: mat.id, qty, eta, status: 'bestellt' }],
      });
      const after = sim.orders.find((x) => x.order_id === o.order_id);
      if (stateRank(after) >= stateRank(o)) continue;
      out.push({
        type: 'bestellung',
        title: `${qty.toLocaleString('de-DE')} ${mat.unit} ${code} bei ${sup.name} bestellen`,
        detail:
          `Für ${o.number} fehlen ${shortage.toLocaleString('de-DE')} ${mat.unit} ${code}. Bestellvorschlag ${qty.toLocaleString('de-DE')} ${mat.unit}, ` +
          `Wiederbeschaffungszeit ${sup.lead_time_days} Tage (Eingang ca. ${formatDe(eta)}). Danach wäre ${o.number} ${describe(after)}.`,
        action: { kind: 'purchase', material_id: mat.id, supplier_id: sup.id, qty, eta, dedupe: `po:${mat.id}:${o.order_id}` },
      });
      if (after.state === 'pünktlich') solved = true;
    }

    // 3) Kapazität nutzen: welche Aufträge laufen auf der Maschine, solange auf Material gewartet wird?
    if (o.state === 'verspätet' && o.material_day && o.material_day > result.start) {
      const fillers = result.entries
        .filter((e) => e.date < o.material_day && e.order_id !== o.order_id)
        .filter((e) => {
          const ord = data.orders.find((x) => x.id === e.order_id);
          return ord && ord.machine_type === order.machine_type;
        });
      const byOrder = [...new Set(fillers.map((f) => f.number))];
      if (byOrder.length) {
        const ids = [...new Set(fillers.map((f) => f.order_id))];
        out.push({
          type: 'alternativprodukt',
          title: `Wartezeit auf ${o.limiting_materials.join(', ')} nutzen: ${byOrder.join(', ')} vorziehen`,
          detail:
            `${o.number} kann erst ab ${formatDe(o.material_day)} starten. Bis dahin plant das System auf den ${order.machine_type}-Maschinen ` +
            `stattdessen: ${byOrder.map((n) => { const r = result.orders.find((x) => x.number === n); return `${n} (${r.product_code} ${r.product_name})`; }).join(', ')}. ` +
            `Annehmen fixiert diese Reihenfolge (Vorrang), auch wenn das Material früher eintrifft.`,
          action: { kind: 'boost', order_ids: ids, dedupe: `boost:${o.order_id}:${ids.join('-')}` },
        });
      }
    }

    // 4) Kunde informieren, wenn keine Maßnahme den Termin rettet
    if (!solved) {
      out.push({
        type: 'kundeninfo',
        title: `Kunde ${o.customer} über Terminrisiko ${o.number} informieren`,
        detail: `${o.number} (${o.product_code}, ${o.qty} Stk, Liefertermin ${formatDe(o.due_date)}) ist ${describe(o)}. ${o.note} Kein Vorschlag hält den Termin sicher, daher Kunde vorab informieren und Teillieferung anbieten.`,
        action: { kind: 'task', urgent: true, important: true, critical: o.customer_priority === 'A', department: 'Vertrieb', deadline: today(), dedupe: `info:${o.order_id}:${o.state}:${o.late_days}` },
      });
    }
  }
  return out;
}
