// Tagesbriefing (z. B. von n8n jeden Morgen per Mail verschickt): das Wichtigste auf einen Blick.
import { dashboard } from './dashboard.js';
import { formatDe, today } from './dates.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function briefing() {
  const d = dashboard();
  const k = d.kpis;
  const lines = [];
  lines.push(`Tagesbriefing Musterwerk Metall GmbH, ${formatDe(today())}`);
  lines.push('');
  lines.push(`Kritische Aufgaben: ${k.critical_tasks} | Offene Entscheidungen: ${k.open_suggestions} | Aufträge verspätet/blockiert: ${k.orders_late + k.orders_blocked} von ${k.orders_total} | Maschinen gestört: ${k.machines_down} | Lieferverzüge: ${k.late_purchase_orders}`);
  lines.push('');
  lines.push('Als Nächstes angehen:');
  for (const t of d.topTasks.slice(0, 5)) lines.push(`- ${t.title}${t.deadline ? ` (Frist ${formatDe(t.deadline)})` : ''} [${t.quadrant_label}]`);
  if (d.suggestions.length) {
    lines.push('');
    lines.push('Offene Entscheidungen:');
    for (const s of d.suggestions.slice(0, 5)) lines.push(`- ${s.title}`);
  }
  if (d.problemOrders.length) {
    lines.push('');
    lines.push('Problemaufträge:');
    for (const o of d.problemOrders) lines.push(`- ${o.number} ${o.product_code} (${o.customer_name}): ${o.plan_state}. ${o.plan_note || ''}`);
  }
  const text = lines.join('\n');
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1c2230">
<h2 style="margin:0 0 8px">Tagesbriefing ${esc(formatDe(today()))}</h2>
<p>Kritische Aufgaben: <b>${k.critical_tasks}</b> · Offene Entscheidungen: <b>${k.open_suggestions}</b> · Aufträge verspätet/blockiert: <b>${k.orders_late + k.orders_blocked}</b> von ${k.orders_total} · Maschinen gestört: <b>${k.machines_down}</b> · Lieferverzüge: <b>${k.late_purchase_orders}</b></p>
<h3>Als Nächstes angehen</h3><ul>${d.topTasks.slice(0, 5).map((t) => `<li>${esc(t.title)}${t.deadline ? ` <i>(Frist ${esc(formatDe(t.deadline))})</i>` : ''}</li>`).join('')}</ul>
${d.suggestions.length ? `<h3>Offene Entscheidungen</h3><ul>${d.suggestions.slice(0, 5).map((s) => `<li>${esc(s.title)}</li>`).join('')}</ul>` : ''}
${d.problemOrders.length ? `<h3>Problemaufträge</h3><ul>${d.problemOrders.map((o) => `<li>${esc(o.number)} ${esc(o.product_code)} (${esc(o.customer_name)}): ${esc(o.plan_state)}</li>`).join('')}</ul>` : ''}
<p style="color:#667085;font-size:12px">Automatisch erstellt vom KI-Produktionsassistenten. Inhalte sind KI-gestützt und vor Entscheidungen zu prüfen.</p></div>`;
  return { subject: `Tagesbriefing ${formatDe(today())}: ${k.critical_tasks} kritisch, ${k.open_suggestions} Entscheidungen offen`, text, html, kpis: k };
}
