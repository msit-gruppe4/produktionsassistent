// Oberfläche des KI-Produktionsassistenten (ohne Framework, reines JavaScript).
'use strict';

const $view = document.getElementById('view');
const state = { tab: 'cockpit', mailId: null, erpTab: 'szenarien', taskFilter: 'offen', status: null, me: null, version: null, lastEvent: null, dirty: false };

// ---------- Hilfsfunktionen ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
function fd(iso, withWd = true) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${withWd ? WD[dt.getDay()] + ' ' : ''}${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${withWd ? '' : y}`.trim();
}
const fdl = (iso) => (iso ? `${fd(iso)}${iso.slice(0, 4)}` : '');
const n = (v) => Number(v ?? 0).toLocaleString('de-DE');
const QCLASS = { Q1: 'q1', Q2: 'q2', Q3: 'q3', Q4: 'q4' };
const QLABEL = { Q1: 'Kritisch und dringend', Q2: 'Wichtig, nicht dringend', Q3: 'Dringend, weniger wichtig', Q4: 'Unwichtig' };
const STATECLASS = { 'pünktlich': 'ok', 'verspätet': 'warn', 'blockiert': 'bad', 'nicht einplanbar': 'bad' };
const SUGTYPE = { ersatzmaterial: 'Ersatzmaterial', bestellung: 'Nachbestellung', alternativprodukt: 'Alternatives Produkt', kundeninfo: 'Kundeninfo', neuer_auftrag: 'Neuer Auftrag', auftragsaenderung: 'Auftragsänderung', ereignis: 'Ereignis' };

async function api(path, opts = {}) {
  // X-Requested-With: Pflicht-Header gegen Cross-Site-Anfragen (siehe src/app.js)
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/login')) {
    location.href = `/login.html${location.pathname.length > 1 ? `?next=${encodeURIComponent(location.pathname)}` : ''}${location.hash}`; // Sitzung abgelaufen
    throw new Error('Bitte neu anmelden');
  }
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}

function planText(p) {
  return p ? `Neu geplant: ${p.on_time} pünktlich, ${p.late} verspätet, ${p.blocked} blockiert` : '';
}

// ---------- Kopfzeile ----------
async function loadStatus() {
  try {
    const s = await api('/api/status');
    state.status = s;
    document.getElementById('status').innerHTML =
      `<span class="chip">${esc(fd(s.today))}${esc(s.today.slice(0, 4))}</span>` +
      (s.mode === 'claude' || s.mode === 'gemini'
        ? `<span class="chip accent" title="KI-Analyse über API">KI: ${s.mode === 'claude' ? 'Claude' : 'Gemini'} (${esc(s.model)})</span>`
        : `<span class="chip warn" title="${esc(s.provider?.reason || '')}">KI: regelbasiert (offline)</span>`) +
      (Object.values(s.breakers || {}).some((b) => b.open) ? '<span class="chip bad" title="Circuit Breaker offen">KI pausiert</span>' : '');
  } catch (e) {
    document.getElementById('status').innerHTML = `<span class="chip bad">Server nicht erreichbar</span>`;
  }
}

// ---------- Angemeldete Person, Rollen, Live-Aktualisierung im Team ----------
const can = (role) => ({ leser: 1, planer: 2, admin: 3 }[state.me?.role] || 0) >= ({ leser: 1, planer: 2, admin: 3 }[role]);

async function loadMe() {
  state.me = await api('/api/me');
  const me = state.me;
  document.body.classList.toggle('ro', !can('planer'));
  document.body.classList.toggle('admin', can('admin'));
  const box = document.getElementById('me');
  if (me.local) {
    box.innerHTML = '<span class="chip" title="Keine Konten angelegt: Einzelbetrieb ohne Anmeldung">Einzelbetrieb</span>';
    return;
  }
  box.innerHTML = `<span class="chip" id="online-chip" title="In den letzten 5 Minuten aktiv"><span class="dot-online"></span>${me.online} online</span>
    <span class="chip accent userchip" data-usermenu title="Konto">${esc(me.name)} · ${esc(me.role_label)}</span>`;
  document.getElementById('usermenu').innerHTML = `<div class="who"><b>${esc(me.name)}</b><div class="small muted">${esc(me.username)} · ${esc(me.role_label)}</div></div>
    <a class="btn small" href="#konto" data-close-menu>Passwort ändern</a>
    ${can('admin') ? '<a class="btn small" href="#team" data-close-menu>Team verwalten</a>' : ''}
    <button class="small" data-logout>Abmelden</button>`;
}

function liveBanner(text) {
  document.getElementById('live-text').textContent = text;
  document.getElementById('live').classList.add('show');
}

// Fragt alle 5 Sekunden, ob sich Daten geändert haben (z. B. weil eine Kollegin einen Vorschlag angenommen hat).
// Ist gerade ein Formular halb ausgefüllt, wird nicht neu gezeichnet, sondern ein Hinweis angezeigt.
async function checkChanges({ sync = false } = {}) {
  let c;
  try { c = await api('/api/changes'); } catch { return; }
  const onlineChip = document.getElementById('online-chip');
  if (onlineChip) onlineChip.innerHTML = `<span class="dot-online"></span>${c.online} online`;
  const evKey = c.last ? `${c.last.ts}|${c.last.message}` : null;
  if (sync || state.version === null) { state.version = c.version; state.lastEvent = evKey; return; }
  if (c.version === state.version) return;
  state.version = c.version;
  const byOther = c.last && evKey !== state.lastEvent && c.last.actor && c.last.actor !== state.me?.name;
  state.lastEvent = evKey;
  const text = byOther ? `${c.last.actor}: ${c.last.message}` : 'Neue Daten (z. B. eingegangene Mail).';
  const typing = state.dirty || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (typing || state.tab === 'team' || state.tab === 'konto') { liveBanner(`${text} Zum Anzeigen aktualisieren.`); return; }
  const y = window.scrollY;
  await loadLookup();
  await Promise.all([render(), loadStatus()]);
  window.scrollTo(0, y);
  if (byOther) toast(text);
}

// ---------- Bausteine ----------
// Frist mit Hinweis, ob sie heute, morgen oder schon überschritten ist
function due(iso) {
  if (!iso) return '<span class="muted">ohne Frist</span>';
  const t = state.status?.today;
  const diff = t ? Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(t)) / 86400000) : null;
  const tag = diff === null ? '' : diff < 0 ? ` <span class="chip bad">überfällig seit ${-diff} ${diff === -1 ? 'Tag' : 'Tagen'}</span>` : diff === 0 ? ' <span class="chip warn">heute</span>' : diff === 1 ? ' <span class="chip">morgen</span>' : '';
  return `<b>${esc(fd(iso))}</b>${tag}`;
}

// Wer kümmert sich? (nur im Teambetrieb)
function assignee(t) {
  if (!t.assigned_to) return '';
  return `<span class="chip accent" title="zuständig">${t.assigned_to === state.me?.name ? 'ich' : esc(t.assigned_to)}</span>`;
}
function assignBtn(t) {
  if (!state.me || state.me.local || t.status !== 'offen') return '';
  return t.assigned_to === state.me.name ? `<button class="small" data-task-assign="${t.id}" data-value="0">Abgeben</button>` : `<button class="small" data-task-assign="${t.id}" data-value="1">${t.assigned_to ? 'Selbst übernehmen' : 'Übernehmen'}</button>`;
}

// Erkannte Ereignisse einer Mail in normaler Sprache statt als technische Feldliste
const EVTYPE = { lieferverzug: 'Lieferverzug', maschinenstoerung: 'Maschinenstörung', personalausfall: 'Personalausfall', auftragsaenderung: 'Auftrag oder Abruf des Kunden', reklamation: 'Reklamation' };
function eventText(ev) {
  const cust = findIn('customers', 'code', ev.customer_code);
  const parts = [
    ev.po_number && `Bestellung ${lk('bestellung', ev.po_number)}`,
    ev.material_code && `Material ${lk('material', ev.material_code)}`,
    ev.new_date && `neuer Liefertermin <b>${esc(fdl(ev.new_date))}</b>`,
    ev.machine_code && `Maschine ${lk('maschine', ev.machine_code)}`,
    ev.employee_name && mitarbeiterLk(ev.employee_name),
    ev.until_date && `Ausfall bis <b>${esc(fdl(ev.until_date))}</b>`,
    ev.customer_code && `Kunde ${cust ? lk('kunde', cust.code, cust.name) : esc(ev.customer_code)}`,
    ev.product_code && `Artikel ${lk('artikel', ev.product_code)}`,
    ev.qty && `Menge <b>${n(ev.qty)} Stk</b>`,
    ev.due_date && `gewünschter Termin <b>${esc(fdl(ev.due_date))}</b>`,
  ].filter(Boolean).join(' · ');
  return parts + (ev.note ? `<div class="small muted">${linkify(ev.note)}</div>` : '');
}

// Vorschläge nach betroffenem Auftrag bündeln: Mehrere Vorschläge zum selben Auftrag sind meist Alternativen.
function groupedSuggestions(sugs, problemOrders = []) {
  const keyOf = (s) => {
    const src = ['alternativprodukt', 'bestellung'].includes(s.type) ? [s.detail, s.title] : [s.title, s.detail];
    for (const x of src) { const m = String(x || '').match(/KA-\d+/); if (m) return m[0]; }
    return s.type === 'neuer_auftrag' ? 'Neue Aufträge und Abrufe' : 'Weitere Vorschläge';
  };
  const groups = new Map();
  for (const s of sugs) { const k = keyOf(s); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
  const info = (k) => problemOrders.find((o) => o.number === k);
  const rank = (k) => { const o = info(k); return !k.startsWith('KA-') ? 3 : !o ? 2 : o.plan_state === 'verspätet' ? 1 : 0; };
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0])).map(([k, list]) => {
    const o = info(k);
    const head = k.startsWith('KA-')
      ? `${lk('auftrag', k)}${o ? ` <span class="muted">${esc(o.product_code)} ${esc(o.product_name)}, ${esc(o.customer_name)}, Termin ${esc(fd(o.due_date))}</span> <span class="chip ${STATECLASS[o.plan_state] || ''}">${esc(o.plan_state)}</span>` : ''}`
      : esc(k);
    return `<div class="sgroup"><div class="sgroup-head"><span>${head}</span><span class="muted small">${list.length > 1 ? `${list.length} Möglichkeiten, einzeln entscheiden` : '1 Vorschlag'}</span></div>
      ${list.length > 1 && k.startsWith('KA-') ? '<div class="small muted sgroup-hint">Das sind Alternativen. Nach jeder Annahme rechnet das System neu, nicht mehr nötige Vorschläge werden automatisch hinfällig.</div>' : ''}
      <div class="list">${list.map(suggestionItem).join('')}</div></div>`;
  }).join('');
}

function taskItem(t, { compact = false } = {}) {
  return `<div class="item">
    <div class="item-top">
      <span class="item-title">${lk('aufgabe', t.id, t.title)}</span>
      <a class="chip ${QCLASS[t.quadrant]}" href="#aufgaben/${t.quadrant}">${esc(QLABEL[t.quadrant])}</a>
    </div>
    <div class="item-meta">
      <span>Frist: ${due(t.deadline)}</span>
      <span>${esc(t.department)}</span>
      ${assignee(t)}
      <span>Priorität ${t.score}</span>
      ${t.email_id ? `<a href="#postfach/${t.email_id}">Mail #${t.email_id}</a>` : ''}
    </div>
    ${!compact && t.description ? `<div class="detail muted">${linkify(t.description)}</div>` : ''}
    <div class="actions"><button class="small" data-task-done="${t.id}">Erledigt</button>${assignBtn(t)}</div>
  </div>`;
}

// Welche Werte eines Vorschlags darf der Mensch vor dem Annehmen ändern?
function editableFields(s) {
  const a = s.action || {};
  if (a.kind === 'update_order') return Object.entries(a.changes || {}).map(([k, v]) => ({ key: k, value: v }));
  if (a.kind === 'create_order') return [{ key: 'qty', value: a.qty }, { key: 'due_date', value: a.due_date }];
  if (a.kind === 'purchase') return [{ key: 'qty', value: a.qty }, { key: 'eta', value: a.eta }];
  return [];
}
const FIELD_LABEL = { qty: 'Menge', due_date: 'Liefertermin', eta: 'Liefertermin der Bestellung' };
function sugEditForm(s) {
  const fields = editableFields(s);
  if (!fields.length) return '';
  return `<div class="sug-edit" id="sug-edit-${s.id}" hidden>
    <div class="form-row">
      ${fields.map((f) => `<div><label>${FIELD_LABEL[f.key]} (Vorschlag: ${f.key === 'qty' ? n(f.value) : esc(fdl(f.value))})</label>${f.key === 'qty' ? `<input type="number" min="1" step="1" value="${f.value}" data-sug-field="${f.key}" style="width:120px">` : `<input type="date" value="${esc(f.value)}" data-sug-field="${f.key}">`}</div>`).join('')}
      <div><button class="small" data-sug-sim="${s.id}">Auswirkung prüfen</button></div>
      <div><button class="small primary" data-sug-accept-edit="${s.id}">Mit meinen Werten annehmen</button></div>
    </div>
    <div class="sim-result small" id="sug-sim-${s.id}">Eigene Werte eintragen und die Auswirkung auf den Plan prüfen. Gespeichert wird erst beim Annehmen.</div>
  </div>`;
}

function suggestionItem(s) {
  return `<div class="item">
    <div class="item-top">
      <span class="item-title">${lk('vorschlag', s.id, s.title)}</span>
      <span class="chip accent">${esc(SUGTYPE[s.type] || s.type)}</span>
    </div>
    <div class="detail">${linkify(s.detail)}</div>
    ${s.customer_reply ? `<div class="item-meta"><a class="chip ${s.customer_reply.verdict === 'freigegeben' ? 'ok' : 'bad'}" href="#postfach/${s.customer_reply.email_id}">${s.customer_reply.verdict === 'freigegeben' ? 'Kunde hat per Mail freigegeben' : 'Kunde lehnt per Mail ab'} (Mail #${s.customer_reply.email_id})</a> <span class="muted small">Entscheiden musst trotzdem du.</span></div>`
      : s.action?.requires_approval ? '<div class="item-meta"><span class="chip warn">Kundenfreigabe nötig</span></div>' : ''}
    <div class="actions">
      <button class="small primary" data-sug-accept="${s.id}">Annehmen</button>
      ${editableFields(s).length ? `<button class="small" data-sug-edit="${s.id}">Anpassen</button>` : ''}
      ${s.type === 'kundeninfo' && /KA-\d+/.test(s.title) ? `<a class="btn small" href="#auftrag/${enc(s.title.match(/KA-\d+/)[0])}/kunde">Nachricht vorbereiten</a>` : ''}
      <button class="small" data-sug-reject="${s.id}">Ablehnen</button>
      ${s.email_id ? `<a class="small" href="#postfach/${s.email_id}">Auslöser: Mail #${s.email_id}</a>` : ''}
    </div>
    ${sugEditForm(s)}
  </div>`;
}

// ---------- Cockpit ----------
// Aufbau nach der Frage "Was muss ich jetzt tun?": Lagesatz, Entscheidungen zuerst, dann Aufgaben.
// Rechts: was gefährdet ist und wie voll die Maschinen sind.
const charts = [];
function destroyCharts() { while (charts.length) charts.pop().destroy(); }
const ic = (name, cls = '') => (window.icon ? window.icon(name, cls) : '');
function machineLoad(p, maxDays = 5) {
  const days = [...new Set(p.entries.map((e) => e.date))].sort().slice(0, maxDays);
  return p.machines.map((mc) => {
    const min = p.entries.filter((e) => e.machine_id === mc.id && days.includes(e.date)).reduce((a, e) => a + e.minutes, 0);
    return { code: mc.code, name: mc.name || mc.type, status: mc.status, pct: days.length ? Math.round((min / (days.length * 2 * 450)) * 100) : 0 };
  });
}
async function renderCockpit() {
  const [d, p] = await Promise.all([api('/api/dashboard'), api('/api/plan').catch(() => null)]);
  const k = d.kpis;
  const risk = k.orders_late + k.orders_blocked;
  const pl = (v, one, many) => `${v} ${v === 1 ? one : many}`;
  const lage = [
    k.open_suggestions ? `<b>${pl(k.open_suggestions, 'Entscheidung wartet', 'Entscheidungen warten')}</b> auf dich` : 'Keine offenen Entscheidungen',
    risk ? `<b>${pl(risk, 'Auftrag', 'Aufträge')}</b> gefährdet` : 'alle Aufträge pünktlich',
    k.critical_tasks ? `<b>${pl(k.critical_tasks, 'kritische Aufgabe', 'kritische Aufgaben')}</b>` : '',
    k.machines_down ? `<b>${pl(k.machines_down, 'Maschine', 'Maschinen')} gestört</b>` : '',
  ].filter(Boolean).join(' · ');
  const kpi = (icn, v, l, cls, href) => `<a class="kpi ${cls}" href="#${href}" title="Details anzeigen"><span class="kpi-ico">${ic(icn)}</span><span><span class="v">${v}</span><span class="l">${l}</span></span></a>`;
  const trow = (t) => `<div class="trow ${QCLASS[t.quadrant]}">
      <span class="trow-title">${lk('aufgabe', t.id, t.title)}<span class="trow-meta small"><span class="chip ${QCLASS[t.quadrant]}">${esc(QLABEL[t.quadrant])}</span> ${esc(t.department)}${t.email_id ? ` · <a href="#postfach/${t.email_id}">Mail #${t.email_id}</a>` : ''}</span></span>
      <span class="trow-due">${due(t.deadline)}</span>
      <button class="small" data-task-done="${t.id}" title="Aufgabe als erledigt markieren">${ic('check')} Erledigt</button>
    </div>`;
  const qmini = (q) => `<a class="qmini ${QCLASS[q]}" href="#aufgaben/${q}"><span class="qn">${d.matrix[q].tasks.length}</span><span class="ql">${esc(d.matrix[q].label)}<span class="small">${esc(d.matrix[q].hint)}</span></span></a>`;
  const loads = p ? machineLoad(p) : [];
  destroyCharts();
  if (TB) return renderCockpitTB(d, p, lage);
  $view.innerHTML = `
    <div class="page-head">
      <div><h1>Cockpit</h1><p class="lage">${lage}</p></div>
      <div class="muted small">${d.plan ? `${ic('refresh-cw')} Plan vom ${esc(d.plan.created_at)}, Anlass: ${linkify(d.plan.trigger)}` : ''}</div>
    </div>
    <div class="kpis">
      ${kpi('sparkles', k.open_suggestions, 'offene Entscheidungen', k.open_suggestions ? 'warn' : 'ok', 'entscheidungen/offen')}
      ${kpi('triangle-alert', `${risk}<small> / ${k.orders_total}</small>`, 'Aufträge verspätet oder blockiert', risk ? 'warn' : 'ok', 'auftraege/gefaehrdet')}
      ${kpi('circle-alert', k.critical_tasks, 'kritische und dringende Aufgaben', k.critical_tasks ? 'bad' : 'ok', 'aufgaben/Q1')}
      ${kpi('truck', k.late_purchase_orders, 'Lieferverzüge bei Bestellungen', k.late_purchase_orders ? 'warn' : 'ok', 'bestellungen/verspaetet')}
      ${kpi('wrench', k.machines_down, 'Maschinen gestört', k.machines_down ? 'bad' : 'ok', 'erp/maschinen')}
      ${kpi('mail', k.mails_new, 'Mails heute', '', 'postfach')}
    </div>
    <div class="grid cols-main">
      <div class="grid" style="align-content:start">
        <section class="panel panel-key">
          <div class="panel-head"><h2>${ic('sparkles')} Deine Entscheidungen</h2><a href="#entscheidungen/alle">alle Entscheidungen ${ic('chevron-right')}</a></div>
          <p class="explain">Die KI schlägt vor, das System hat jede Wirkung vorher durchgerechnet. Wirksam wird nur, was du annimmst.</p>
          ${d.suggestions.length ? groupedSuggestions(d.suggestions, d.problemOrders) : `<div class="empty">${ic('circle-check')} Keine offenen Entscheidungen. Neue Mails prüft der Assistent automatisch.</div>`}
        </section>
        <section class="panel">
          <div class="panel-head"><h2>${ic('list-checks')} Als Nächstes angehen</h2><a href="#aufgaben">alle ${k.open_tasks} Aufgaben ${ic('chevron-right')}</a></div>
          <p class="explain">To-dos für Menschen, nach Priorität. Abhaken ändert nichts im ERP.</p>
          <div class="tlist">${d.topTasks.length ? d.topTasks.map(trow).join('') : `<div class="empty">${ic('circle-check')} Keine offenen Aufgaben.</div>`}</div>
        </section>
      </div>
      <div class="grid" style="align-content:start">
        <section class="panel">
          <div class="panel-head"><h2>${ic('triangle-alert')} Gefährdete Aufträge</h2><a href="#auftraege/gefaehrdet">alle ${ic('chevron-right')}</a></div>
          ${d.problemOrders.length ? `<div class="list">${d.problemOrders.map((o) => `<div class="item item-${STATECLASS[o.plan_state] || ''}"><div class="item-top"><span class="item-title">${lk('auftrag', o.number)} ${esc(o.product_name)}</span><span class="chip ${STATECLASS[o.plan_state]}">${esc(o.plan_state)}</span></div><div class="item-meta"><span>${kundeLk(o.customer_name)} (${esc(o.customer_priority)})</span><span>${n(o.qty)} Stk</span><span>Termin ${esc(fd(o.due_date))}</span></div><div class="detail muted">${linkify(o.plan_note)}</div><div class="item-meta">${noticeChip(o.notice, o.number)}</div></div>`).join('')}</div>` : `<div class="empty">${ic('circle-check')} Alle Aufträge sind pünktlich eingeplant.</div>`}
        </section>
        <section class="panel">
          <div class="panel-head"><h2>${ic('factory')} Auslastung der Maschinen</h2><a href="#planung">Produktionsplan ${ic('chevron-right')}</a></div>
          <p class="explain">Belegte Zeit der nächsten 5 Arbeitstage, zwei Schichten je Tag.</p>
          ${loads.length ? `<div class="chart-box" style="height:${loads.length * 34 + 30}px"><canvas id="chart-load" role="img" aria-label="Auslastung je Maschine: ${esc(loads.map((l) => `${l.code} ${l.pct} Prozent`).join(', '))}"></canvas></div>` : '<div class="empty">Noch kein Plan berechnet.</div>'}
        </section>
        <section class="panel">
          <div class="panel-head"><h2>${ic('list-checks')} Prioritätsmatrix</h2><a href="#aufgaben/offen">nach Eisenhower ${ic('chevron-right')}</a></div>
          <div class="qgrid">${qmini('Q1')}${qmini('Q2')}${qmini('Q3')}${qmini('Q4')}</div>
        </section>
      </div>
    </div>`;
  drawLoadChart(loads);
}
function drawLoadChart(loads) {
  const el = document.getElementById('chart-load');
  if (!el || !window.Chart) return;
  const css = getComputedStyle(document.documentElement);
  const v = (x) => css.getPropertyValue(x).trim();
  charts.push(new Chart(el, {
    type: 'bar',
    data: {
      labels: loads.map((l) => `${l.code} ${l.name}`),
      datasets: [{ data: loads.map((l) => l.pct), backgroundColor: loads.map((l) => (l.status !== 'betriebsbereit' ? v('--bad') : l.pct >= 85 ? v('--warn') : v('--accent'))), borderRadius: 4, barThickness: 16 }],
    },
    options: {
      indexAxis: 'y', maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${c.raw} % belegt${loads[c.dataIndex].status !== 'betriebsbereit' ? ' (gestört)' : ''}` } } },
      scales: {
        x: { min: 0, max: 100, ticks: { callback: (x) => `${x} %`, color: v('--muted') }, grid: { color: v('--border') } },
        y: { ticks: { color: v('--text') }, grid: { display: false } },
      },
      onClick: (_e, els) => { if (els[0]) location.hash = `#maschine/${encodeURIComponent(loads[els[0].index].code)}`; },
    },
  }));
}

// ---------- Postfach (Tabler): Eingang, Benachrichtigungen (Spiegel) und Testmail als Kunde/Lieferant ----------
function postfachHead(v, count = null) {
  return `<div class="tb-head">
    <div><div class="tb-pre">Kommunikation</div><div class="tb-title">Postfach</div>
      <p class="tb-lage">Nur Mails an und von den Plus-Adressen des Projektpostfachs. Im Team braucht niemand Zugang zu Google.</p></div>
    <div class="tb-actions"><div class="seg">
      <a class="${v === 'eingang' ? 'on' : ''}" href="#postfach">${ic('inbox')} Eingang${count != null ? ` <span class="count">${count}</span>` : ''}</a>
      <a class="${v === 'gesendet' ? 'on' : ''}" href="#postfach/gesendet">${ic('send')} Benachrichtigungen</a>
      <a class="${v === 'senden' ? 'on' : ''}" href="#postfach/senden">${ic('mail')} Als Kunde senden</a>
    </div></div></div>`;
}
const MIRRORKIND = { Freigabe: 'accent', Alarm: 'bad', Briefing: 'ok', Eingang: '', 'Absender-Test': '' };
async function renderPostfachGesendet() {
  const list = await api('/api/postfach/spiegel');
  $view.innerHTML = `${postfachHead('gesendet')}
    <section class="tb-card">
      <div class="tb-card-h"><h2>${ic('send')} Benachrichtigungen aus n8n</h2><span class="sub">Freigaben, Alarme und Tagesbriefings, gespiegelt von Workflow 6 (alle 10 Minuten), Links entfernt</span></div>
      ${list.length ? `<table class="tb-table">${list.map((m) => `<tr>
          <td style="width:110px"><span class="chip ${MIRRORKIND[m.kind] || ''}">${esc(m.kind)}</span></td>
          <td class="t"><details><summary><b>${esc(m.subject)}</b></summary><pre class="mail-body" style="margin-top:8px">${esc(m.body)}</pre></details><div class="m">an ${esc(m.to_addr)}</div></td>
          <td style="white-space:nowrap" class="small muted">${esc(m.sent_at)}</td></tr>`).join('')}</table>`
        : `<div class="tb-card-b empty">${ic('info')} Noch nichts gespiegelt. Workflow 6 holt Freigabe-, Alarm- und Briefing-Mails alle 10 Minuten. Freigeben geht im Cockpit unter „Deine Entscheidungen“.</div>`}
    </section>`;
}
function plusDays(iso, n) {
  const d = new Date(`${iso || new Date().toISOString().slice(0, 10)}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function mailTemplates() {
  const t = state.status?.today;
  return {
    lieferant: [['Lieferverzug', 'Terminänderung Ihrer Bestellung BE-4712', `Guten Tag,\n\nIhre Bestellung BE-4712 über 1.500 kg S355MC 3,0 mm verschiebt sich wegen einer Störung im Walzwerk. Neuer Liefertermin: ${plusDays(t, 9)}.\n\nMit freundlichen Grüßen\nInnendienst`]],
    kunde: [
      ['Abruf', 'Zusätzlicher Abruf', `Guten Tag,\n\nwir benötigen zusätzlich 600 Stück P-200 Querträger Batteriekasten, Anlieferung bis ${plusDays(t, 12)}.\nBitte bestätigen Sie den Termin.\n\nViele Grüße\nDisposition`],
      ['Ersatzmaterial freigeben', 'AW: Abweichungsfreigabe Ersatzmaterial', 'Guten Tag,\n\nden Einsatz des Ersatzmaterials für unseren Auftrag geben wir hiermit frei. Bitte legen Sie der Lieferung das Prüfprotokoll bei.\n\nViele Grüße\nQualitätssicherung'],
      ['Reklamation', 'Reklamation Gratbildung', 'Guten Tag,\n\nbei der Wareneingangsprüfung der letzten Lieferung haben wir an 40 von 200 Teilen Grat an den Stanzkanten festgestellt. Bitte leiten Sie Sofortmaßnahmen ein und senden Sie uns einen 8D-Bericht.\n\nViele Grüße\nQualitätssicherung'],
    ],
    intern: [['Maschinenstörung', 'Störung Servopresse PR-01', `Hallo,\n\nPR-01 ist wegen eines Hydraulikschadens ausgefallen. Voraussichtlich wieder einsatzbereit am ${plusDays(t, 2)}.\n\nGruß\nInstandhaltung`]],
  };
}
async function renderPostfachSenden() {
  const opts = await api('/api/postfach/absender');
  const sel = state.sendAlias && opts.find((o) => o.id === state.sendAlias) ? state.sendAlias : opts[0]?.id;
  const cur = opts.find((o) => o.id === sel);
  const tpls = cur ? mailTemplates()[cur.kind] || [] : [];
  const KINDL = { lieferant: 'Lieferant', kunde: 'Kunde', intern: 'intern' };
  $view.innerHTML = `${postfachHead('senden')}
    <div class="tb-grid">
      <section class="tb-card status-top">
        <div class="tb-card-h"><h2>${ic('mail')} Echte Mail als Kunde oder Lieferant schicken</h2></div>
        <div class="tb-card-b">
          ${opts.length ? `
          <label class="small muted">Absender (aus der Absender-Zuordnung im ERP-Simulator)</label>
          <select id="sa-alias" style="width:100%;margin:4px 0 12px">${opts.map((o) => `<option value="${o.id}" ${o.id === sel ? 'selected' : ''}>${esc(o.name)} (${esc(KINDL[o.kind] || o.kind)}) · ${esc(o.address)}</option>`).join('')}</select>
          <div class="small muted" style="margin-bottom:12px">An: Eingangspostfach (+produktion). Die Mail läuft echt über Gmail, n8n holt sie in etwa einer Minute ab, danach steht sie mit Analyse im Eingang.</div>
          ${tpls.length ? `<div class="dec-actions" style="margin-bottom:12px"><span class="small muted">Vorlage:</span>${tpls.map(([l], i) => `<button class="small" data-tpl="${i}">${esc(l)}</button>`).join('')}</div>` : ''}
          <label class="small muted">Betreff</label>
          <input id="sa-subj" style="width:100%;margin:4px 0 12px" value="${esc(state.sendSubj || '')}" placeholder="Betreff">
          <label class="small muted">Text</label>
          <textarea id="sa-body" rows="9" style="width:100%;margin-top:4px" placeholder="Mailtext">${esc(state.sendBody || '')}</textarea>
          <div class="dec-actions" style="margin-top:12px"><button class="primary" data-send-as>${ic('send')} Über Gmail senden</button><span class="small muted">Ohne Gmail testen: im Eingang „Mail eingeben“.</span></div>`
          : `<div class="empty">${ic('info')} Noch keine Plus-Absender zugeordnet. Im ERP-Simulator unter „Absender-Zuordnung“ z. B. …+autowerk@gmail.com dem Kunden AutoWerk zuordnen.</div>`}
        </div>
      </section>
      <section class="tb-card">
        <div class="tb-card-h"><h2>${ic('info')} So läuft der Test</h2></div>
        <div class="tb-card-b"><ol class="small" style="padding-left:18px;margin:0;line-height:1.8">
          <li>Der Assistent baut die Mail, <b>Workflow 7</b> in n8n verschickt sie über Gmail (Absender = Plus-Adresse).</li>
          <li><b>Workflow 1</b> holt sie aus Gmail ab und übergibt sie dem Assistenten.</li>
          <li>KI-Analyse, Schutzprüfung und Absenderprüfung laufen wie bei echten Kunden.</li>
          <li>Ergebnis: Eingang, Aufgaben, Vorschläge und bei Bedarf Freigabe-Mail (siehe Benachrichtigungen).</li>
        </ol></div>
      </section>
    </div>`;
}

// ---------- Postfach ----------
async function renderPostfach() {
  if (state.sub === 'gesendet') return renderPostfachGesendet();
  if (state.sub === 'senden') return renderPostfachSenden();
  const mails = await api('/api/emails');
  if (!state.mailId && mails.length) state.mailId = mails[0].id;
  const list = mails.map((m) => `<div class="mail-row ${m.id === state.mailId ? 'active' : ''}" data-mail="${m.id}">
      <div class="item-top"><span class="subj">${esc(m.subject)}</span>${m.category ? `<span class="chip">${esc(m.category)}</span>` : `<span class="chip">${esc(m.status)}</span>`}</div>
      <div class="from">${esc(m.from_addr)} · ${esc(m.received_at)}</div>
      <div class="sum">${esc(m.summary || '')}</div>
    </div>`).join('');
  let detail = '<div class="empty">Keine Mail ausgewählt.</div>';
  if (state.mailId) {
    try {
      const e = await api(`/api/emails/${state.mailId}`);
      const a = e.analysis || {};
      detail = `
        <div class="panel-head"><h2>${linkify(e.subject)}</h2><button data-reanalyze="${e.id}">Neu analysieren</button></div>
        <div class="kv">
          <div>Von</div><div>${esc(e.from_addr)}</div>
          <div>Eingang</div><div>${esc(e.received_at)} über ${esc(e.source)}</div>
          <div>Kategorie</div><div><span class="chip">${esc(e.category || '')}</span> <span class="muted small">Absender: ${esc(a.sender_type || '')}</span></div>
          <div>Analyse</div><div>${esc(e.analysis_mode || '')}${a.sanitized ? ` <span class="muted small">(${a.sanitized} Stellen vor dem Versand geschwärzt)</span>` : ''}</div>
          <div>Konfidenz</div><div>${e.confidence != null ? `<span class="chip ${e.confidence < (state.status?.settings?.confidence_threshold ?? 0.6) ? 'warn' : 'ok'}">${Math.round(e.confidence * 100)} %</span>` : ''}</div>
        </div>
        <div class="ai-box"><div class="lbl">KI-Zusammenfassung (automatisch erstellt, bitte prüfen)</div>${linkify(e.summary || '')}</div>
        <div class="actions" style="margin:-4px 0 12px">
          <span class="muted small" style="align-self:center">Analyse korrekt?</span>
          <button class="small ${e.feedback === 'korrekt' ? 'primary' : ''}" data-feedback="${e.id}" data-value="korrekt">Ja</button>
          <button class="small ${e.feedback === 'falsch' ? 'danger primary' : ''}" data-feedback="${e.id}" data-value="falsch">Nein</button>
          ${e.feedback ? `<span class="muted small" style="align-self:center">bewertet: ${esc(e.feedback)}</span>` : ''}
        </div>
        <h3>So hat der Assistent diese Mail verarbeitet</h3>
        ${mailSteps(e)}
        <h3 style="margin-top:14px">Erkannte Aufgaben</h3>
        <div class="list">${e.tasks.length ? e.tasks.map((t) => `<div class="item"><div class="item-top"><span class="item-title">${lk('aufgabe', t.id, t.title)}</span><span class="chip ${QCLASS[t.quadrant]}">${esc(QLABEL[t.quadrant])}</span></div><div class="item-meta"><span>Frist: ${due(t.deadline)}</span><span>${esc(t.department)}</span><span>${esc(t.status)}</span></div></div>`).join('') : '<div class="empty">Keine Aufgaben.</div>'}</div>
        ${(a.events || []).length ? `<h3 style="margin-top:12px">Erkannte Ereignisse für das ERP</h3><div class="table-wrap"><table><tr><th>Ereignis</th><th>Angaben</th></tr>${a.events.map((ev) => `<tr><td style="white-space:nowrap"><b>${esc(EVTYPE[ev.type] || ev.type)}</b></td><td>${eventText(ev)}</td></tr>`).join('')}</table></div>` : ''}

        ${e.suggestions.length ? `<h3 style="margin-top:12px">Vorschläge aus dieser Mail</h3><div class="list">${e.suggestions.map((s) => `<div class="item"><div class="item-top"><span class="item-title">${lk('vorschlag', s.id, s.title)}</span><span class="chip">${esc(s.status)}</span></div></div>`).join('')}</div>` : ''}
        ${(a.trace || []).length ? `<details style="margin-top:12px"><summary class="muted">Werkzeugaufrufe der KI (${a.trace.length})</summary><ul class="small">${a.trace.map((t) => `<li><code>${esc(t)}</code></li>`).join('')}</ul></details>` : ''}
        <h3 style="margin-top:12px">Originaltext</h3>
        <pre class="mail-body">${linkify(e.body)}</pre>`;
    } catch {
      state.mailId = null;
    }
  }
  $view.innerHTML = `
    <div class="mail-layout">
      <section class="panel mail-list">
        <div class="panel-head" style="padding:12px 14px 0"><h2>Posteingang (${mails.length})</h2><button class="small" data-compose>Mail eingeben</button></div>
        ${list || '<div class="empty" style="padding:14px">Noch keine Mails.</div>'}
      </section>
      <section class="panel" id="mail-detail">${detail}</section>
    </div>`;
  if (TB) $view.insertAdjacentHTML('afterbegin', postfachHead('eingang', mails.length));
}

function renderCompose() {
  document.getElementById('mail-detail').innerHTML = `
    <h2>Mail manuell eingeben</h2>
    <p class="muted small">Zum Ausprobieren eigener Texte. Absenderadressen der Demo: Lieferanten z. B. auftrag@stahlhandel-oberrhein.example, Kunden z. B. einkauf@autowerk-sued.example, intern …@musterwerk-metall.example.</p>
    <div class="form-row"><div style="flex:1"><label>Von</label><input id="c-from" style="width:100%" value="auftrag@stahlhandel-oberrhein.example"></div></div>
    <div class="form-row"><div style="flex:1"><label>Betreff</label><input id="c-subj" style="width:100%" placeholder="Betreff"></div></div>
    <label>Text</label><textarea id="c-body" placeholder="Mailtext"></textarea>
    <div class="actions"><button class="primary" data-send-compose>Einlesen und analysieren</button></div>`;
}

// ---------- Aufgaben ----------
async function renderAufgaben() {
  const f = ['offen', 'meine', 'erledigt', 'alle', 'Q1', 'Q2', 'Q3', 'Q4'].includes(state.sub) ? state.sub : 'offen';
  state.taskFilter = f;
  const quad = f.startsWith('Q') ? f : null;
  const team = state.me && !state.me.local;
  const status = f === 'alle' ? '' : `?status=${quad || f === 'meine' ? 'offen' : f}`;
  const allTasks = (await api(`/api/tasks${status}`)).filter((t) => (!quad || t.quadrant === quad) && (f !== 'meine' || t.assigned_to === state.me?.name));
  const depts = [...new Set(allTasks.map((t) => t.department))].sort();
  if (state.taskDept && !depts.includes(state.taskDept)) state.taskDept = '';
  const tasks = allTasks.filter((t) => !state.taskDept || t.department === state.taskDept);
  $view.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h2>Aufgaben${quad ? `: ${esc(QLABEL[quad])}` : ''} (${tasks.length})</h2>
        <div class="subnav" style="margin:0">${['offen', ...(team ? ['meine'] : []), 'erledigt', 'alle'].map((x) => `<a class="btn small ${f === x ? 'active' : ''}" href="#aufgaben/${x}">${x}</a>`).join('')}
        <select id="task-dept" class="small" title="Nach Bereich filtern"><option value="">alle Bereiche</option>${depts.map((x) => `<option ${state.taskDept === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
        ${['Q1', 'Q2', 'Q3', 'Q4'].map((q) => `<a class="btn small ${f === q ? 'active' : ''}" href="#aufgaben/${q}" title="${esc(QLABEL[q])}"><span class="chip ${QCLASS[q]}" style="padding:0 6px">${esc(QLABEL[q])}</span></a>`).join('')}</div>
      </div>
      <p class="muted small">Sortiert nach Priorität (0 bis 100). Eine Frist in höchstens 2 Arbeitstagen macht eine Aufgabe automatisch dringend.</p>
      <div class="table-wrap"><table>
        <tr><th class="num">Prio</th><th>Aufgabe</th><th>Matrix</th><th>Frist</th><th>Bereich</th>${team ? '<th>Zuständig</th>' : ''}<th>Quelle</th><th></th></tr>
        ${tasks.map((t) => `<tr data-href="aufgabe/${t.id}" class="${t.status === 'erledigt' ? 'done' : ''}">
          <td class="num"><b>${t.score}</b></td>
          <td><div>${lk('aufgabe', t.id, t.title)}</div><div class="small muted">${linkify(t.description || '')}</div></td>
          <td><a class="chip ${QCLASS[t.quadrant]}" href="#aufgaben/${t.quadrant}">${esc(QLABEL[t.quadrant])}</a>${t.critical ? ' <span class="chip bad">kritisch</span>' : ''}</td>
          <td>${t.status === 'offen' ? due(t.deadline) : (t.deadline ? esc(fd(t.deadline)) : '')}</td>
          <td>${esc(t.department)}</td>
          ${team ? `<td>${assignee(t) || '<span class="muted">niemand</span>'}</td>` : ''}
          <td>${t.email_id ? `<a href="#postfach/${t.email_id}">${esc(t.email_subject || 'Mail')}</a>` : '<span class="muted">System</span>'}</td>
          <td style="white-space:nowrap">${t.status === 'offen' ? `<button class="small" data-task-done="${t.id}">Erledigt</button> ${assignBtn(t)}` : `${t.done_by ? `<div class="small muted">erledigt von ${esc(t.done_by)}${t.done_at ? `, ${esc(fd(t.done_at))} ${esc(t.done_at.slice(11, 16))}` : ''}</div>` : ''}<button class="small" data-task-open="${t.id}">Wieder öffnen</button>`}</td>
        </tr>`).join('')}
      </table></div>
      ${tasks.length ? '' : '<div class="empty">Keine Aufgaben in dieser Auswahl.</div>'}
    </section>`;
}

// ---------- Entwurf Tabler (tabler.html): eigene Darstellung für Cockpit und Produktionsplan ----------
const TB = document.body?.dataset.ui === 'tabler';
const SUGICON = { ersatzmaterial: 'package', bestellung: 'truck', alternativprodukt: 'refresh-cw', kundeninfo: 'mail', neuer_auftrag: 'plus', auftragsaenderung: 'pencil' };
function decItem(s) {
  const reply = s.customer_reply;
  const tags = [
    reply ? `<a class="chip ${reply.verdict === 'freigegeben' ? 'ok' : 'bad'}" href="#postfach/${reply.email_id}">${reply.verdict === 'freigegeben' ? 'Kunde hat per Mail freigegeben' : 'Kunde lehnt per Mail ab'}</a>` : s.action?.requires_approval ? '<span class="chip warn">Kundenfreigabe nötig</span>' : '',
    s.action?.source === 'chat' ? `<span class="chip accent">${ic('bot', 'tiny')} im Assistent-Chat angefragt</span>` : '',
    s.email_id ? `<a class="chip" href="#postfach/${s.email_id}">${ic('mail', 'tiny')} Auslöser: Mail #${s.email_id}</a>` : '',
  ].filter(Boolean).join('');
  return `<div class="dec ${esc(s.type)}"><div class="av">${ic(SUGICON[s.type] || 'sparkles')}</div><div>
    <div class="dec-t">${lk('vorschlag', s.id, s.title)} <span class="chip">${esc(SUGTYPE[s.type] || s.type)}</span></div>
    <div class="dec-d">${linkify(s.detail)}</div>
    ${tags ? `<div class="dec-impact">${tags}</div>` : ''}
    <div class="dec-actions">
      <button class="small primary" data-sug-accept="${s.id}">${ic('check')} Annehmen</button>
      ${editableFields(s).length ? `<button class="small" data-sug-edit="${s.id}">${ic('pencil')} Anpassen</button>` : ''}
      ${s.type === 'kundeninfo' && /KA-\d+/.test(s.title) ? `<a class="btn small" href="#auftrag/${enc(s.title.match(/KA-\d+/)[0])}/kunde">${ic('send')} Nachricht vorbereiten</a>` : ''}
      <button class="small btn-reject" data-sug-reject="${s.id}">${ic('x')} Ablehnen</button>
    </div>
    ${sugEditForm(s)}
  </div></div>`;
}
function decGroups(sugs, problemOrders = []) {
  const keyOf = (s) => {
    const src = ['alternativprodukt', 'bestellung'].includes(s.type) ? [s.detail, s.title] : [s.title, s.detail];
    for (const x of src) { const m = String(x || '').match(/KA-\d+/); if (m) return m[0]; }
    return s.type === 'neuer_auftrag' ? 'Neue Aufträge und Abrufe' : 'Weitere Vorschläge';
  };
  const groups = new Map();
  for (const s of sugs) { const k = keyOf(s); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
  const info = (k) => problemOrders.find((o) => o.number === k);
  const rank = (k) => { const o = info(k); return !k.startsWith('KA-') ? 3 : !o ? 2 : o.plan_state === 'verspätet' ? 1 : 0; };
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0])).map(([k, list]) => {
    const o = info(k);
    return `<div class="dec-group"><div class="dec-gh">
        <span class="ord">${k.startsWith('KA-') ? lk('auftrag', k) : esc(k)}</span>
        ${o ? `<span>${esc(o.product_name)} · ${kundeLk(o.customer_name)} · Termin ${esc(fd(o.due_date))}</span><span class="chip ${STATECLASS[o.plan_state] || ''}">${esc(o.plan_state)}</span>` : ''}
        <span class="hint">${list.length > 1 ? `${list.length} Alternativen, eine genügt` : '1 Vorschlag'}</span>
      </div>${list.map(decItem).join('')}</div>`;
  }).join('');
}
function longDate(iso) {
  if (!iso) return '';
  return new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
function renderCockpitTB(d, p, lage) {
  const k = d.kpis;
  const risk = k.orders_late + k.orders_blocked;
  const kpi = (icn, v, l, cls, href) => `<a class="tb-kpi ${cls}" href="#${href}"><span class="av">${ic(icn)}</span><span><div class="v">${v}</div><div class="l">${l}</div></span></a>`;
  const first = state.me?.name && !state.me.local ? `, ${esc(String(state.me.name).split(' ')[0])}` : '';
  const loads = p ? machineLoad(p) : [];
  $view.innerHTML = `
    <div class="tb-head">
      <div><div class="tb-pre">${esc(longDate(state.status?.today))}</div><div class="tb-title">Guten Tag${first}</div><p class="tb-lage">${lage}</p></div>
      <div class="tb-actions"><a class="btn" href="#assistent">${ic('bot')} Assistent fragen</a><button class="primary" data-replan>${ic('refresh-cw')} Neu planen</button></div>
    </div>
    <div class="tb-kpis">
      ${kpi('sparkles', k.open_suggestions, 'offene Entscheidungen', k.open_suggestions ? 'info' : 'ok', 'entscheidungen/offen')}
      ${kpi('triangle-alert', `${risk}<small> / ${k.orders_total}</small>`, 'Aufträge gefährdet', risk ? 'warn' : 'ok', 'auftraege/gefaehrdet')}
      ${kpi('circle-alert', k.critical_tasks, 'kritische Aufgaben', k.critical_tasks ? 'bad' : 'ok', 'aufgaben/Q1')}
      ${kpi('truck', k.late_purchase_orders, 'Lieferverzüge', k.late_purchase_orders ? 'warn' : 'ok', 'bestellungen/verspaetet')}
      ${kpi('wrench', k.machines_down, 'Maschinen gestört', k.machines_down ? 'bad' : 'ok', 'erp/maschinen')}
      ${kpi('mail', k.mails_new, 'Mails heute', '', 'postfach')}
    </div>
    <div class="tb-grid">
      <div class="tb-col">
        <section class="tb-card status-top">
          <div class="tb-card-h"><h2>${ic('sparkles')} Deine Entscheidungen ${d.suggestions.length ? `<span class="count">${d.suggestions.length}</span>` : ''}</h2><a href="#entscheidungen/alle">alle ${ic('chevron-right')}</a></div>
          <div class="tb-card-b small muted" style="padding-bottom:12px">Die KI schlägt vor, das System hat die Wirkung durchgerechnet. Wirksam wird nur, was du annimmst.</div>
          ${d.suggestions.length ? decGroups(d.suggestions, d.problemOrders) : `<div class="tb-card-b empty">${ic('circle-check')} Keine offenen Entscheidungen. Neue Mails prüft der Assistent automatisch.</div>`}
        </section>
        <section class="tb-card">
          <div class="tb-card-h"><h2>${ic('list-checks')} Als Nächstes angehen</h2><a href="#aufgaben">alle ${k.open_tasks} Aufgaben ${ic('chevron-right')}</a></div>
          ${d.topTasks.length ? `<table class="tb-table">${d.topTasks.map((t) => `<tr>
            <td class="prio"><i class="prio-${QCLASS[t.quadrant]}" title="${esc(QLABEL[t.quadrant])}"></i></td>
            <td class="t"><a href="#aufgabe/${t.id}">${esc(t.title)}</a><div class="m">${esc(QLABEL[t.quadrant])} · ${esc(t.department)}${t.email_id ? ` · <a href="#postfach/${t.email_id}">Mail #${t.email_id}</a>` : ''}</div></td>
            <td style="white-space:nowrap">${due(t.deadline)}</td>
            <td style="text-align:right"><button class="small" data-task-done="${t.id}">${ic('check')} Erledigt</button></td></tr>`).join('')}</table>` : `<div class="tb-card-b empty">${ic('circle-check')} Keine offenen Aufgaben.</div>`}
        </section>
      </div>
      <div class="tb-col">
        <section class="tb-card">
          <div class="tb-card-h"><h2>${ic('triangle-alert')} Gefährdete Aufträge</h2><a href="#auftraege/gefaehrdet">alle ${ic('chevron-right')}</a></div>
          ${d.problemOrders.length ? d.problemOrders.map((o) => `<div class="risk ${STATECLASS[o.plan_state] || ''}"><span class="bar-l"></span><div>
              <div class="r-t">${lk('auftrag', o.number)} ${esc(o.product_name)} <span class="chip ${STATECLASS[o.plan_state]}">${esc(o.plan_state)}</span></div>
              <div class="r-m">${kundeLk(o.customer_name)} (${esc(o.customer_priority)}) · ${n(o.qty)} Stk · Termin ${esc(fd(o.due_date))}</div>
              <div class="r-m" style="margin-top:4px">${linkify(o.plan_note)}</div>
              <div style="margin-top:6px">${noticeChip(o.notice, o.number)}</div></div></div>`).join('') : `<div class="tb-card-b empty">${ic('circle-check')} Alle Aufträge sind pünktlich eingeplant.</div>`}
        </section>
        <section class="tb-card">
          <div class="tb-card-h"><h2>${ic('factory')} Auslastung</h2><span class="sub">nächste 5 Arbeitstage</span></div>
          <div class="tb-card-b">${loads.length ? `<div class="chart-box" style="height:${loads.length * 34 + 30}px"><canvas id="chart-load" role="img" aria-label="Auslastung je Maschine: ${esc(loads.map((l) => `${l.code} ${l.pct} Prozent`).join(', '))}"></canvas></div>` : '<div class="empty">Noch kein Plan berechnet.</div>'}</div>
        </section>
        <section class="tb-card">
          <div class="tb-card-h"><h2>${ic('list-checks')} Prioritätsmatrix</h2><a href="#aufgaben/offen">Eisenhower ${ic('chevron-right')}</a></div>
          <div class="tb-matrix">${['Q1', 'Q2', 'Q3', 'Q4'].map((q) => `<a class="${QCLASS[q]}" href="#aufgaben/${q}"><div class="n">${d.matrix[q].tasks.length}</div><div class="lb">${esc(d.matrix[q].label)}</div><div class="hn">${esc(d.matrix[q].hint)}</div></a>`).join('')}</div>
        </section>
      </div>
    </div>`;
  drawLoadChart(loads);
}
// Einheitlicher Seitenkopf für Seiten ohne eigene Tabler-Fassung
const TBHEAD = {
  aufgaben: ['Tagesgeschäft', 'Aufgaben', 'To-dos für Menschen, sortiert nach Priorität und Eisenhower-Matrix. Abhaken ändert nichts im ERP.'],
  assistent: ['Wissen und ERP', 'Assistent', 'Frag wie bei einem Kollegen. Der KI-Agent läuft in n8n, sucht im Firmenhandbuch und im ERP und legt auf Wunsch Vorschläge an. Annehmen kann nur ein Mensch.'],
  entscheidungen: ['Tagesgeschäft', 'Entscheidungen', 'Alle Vorschläge des Systems, vorher durchgerechnet. Wirksam wird nur, was ein Mensch annimmt.'],
  erp: ['Testumgebung', 'ERP-Simulator', 'Ersetzt in der Demo ein echtes ERP: Stammdaten, Bestände, Bestellungen, Maschinen, Personal. Alle Daten sind erfunden.'],
  monitoring: ['Betrieb', 'Monitoring', 'Antwortzeiten, Kosten, Rückfall auf Regeln, Qualität und Evaluation der KI.'],
  protokoll: ['Betrieb', 'Protokoll', 'Wer hat wann was entschieden oder geändert: Menschen, n8n und das System.'],
  projekt: ['Vorführung', 'Demo-Drehbuch', 'Jeder Schritt startet per Knopf. Vor der Vorführung einmal „Demo zurücksetzen“.'],
  team: ['Betrieb', 'Team', 'Konten und Rollen: Leser sehen alles, Planer entscheiden, Admins verwalten.'],
  auftraege: ['Fertigung', 'Kundenaufträge', ''],
  bestellungen: ['Einkauf', 'Bestellungen', ''],
};
function tbPageHead() {
  const h = TBHEAD[state.tab];
  if (!h || $view.querySelector('.tb-head')) return;
  $view.insertAdjacentHTML('afterbegin', `<div class="tb-head"><div><div class="tb-pre">${esc(h[0])}</div><div class="tb-title">${esc(h[1])}</div>${h[2] ? `<p class="tb-lage">${esc(h[2])}</p>` : ''}</div></div>`);
}
function renderPlanTB(p, g, unplanned, sum, days) {
  state.planView = ['maschinen', 'auftraege'].includes(state.sub) ? state.sub : (state.planView || 'maschinen');
  const v = state.planView;
  $view.innerHTML = `
    <div class="tb-head">
      <div><div class="tb-pre">Fertigung</div><div class="tb-title">Produktionsplan</div><p class="tb-lage">${p.run ? `Stand ${esc(p.run.created_at)}, Anlass: ${linkify(p.run.trigger)}` : 'Noch kein Plan berechnet.'}</p></div>
      <div class="tb-actions">
        <div class="seg"><a class="${v === 'maschinen' ? 'on' : ''}" href="#planung/maschinen">${ic('rows-3')} Maschinen</a><a class="${v === 'auftraege' ? 'on' : ''}" href="#planung/auftraege">${ic('chart-gantt')} Aufträge</a></div>
        <button class="primary" data-replan>${ic('refresh-cw')} Neu planen</button>
      </div>
    </div>
    ${sum ? `<div class="plan-sum" style="margin-bottom:16px"><span class="pill"><span class="dot ok"></span><b>${sum.on_time}</b> pünktlich</span><span class="pill"><span class="dot warn"></span><b>${sum.late}</b> verspätet</span><span class="pill"><span class="dot bad"></span><b>${sum.blocked}</b> blockiert</span></div>` : ''}
    ${sum?.changes?.length ? `<div class="change-box"><b>Das hat sich mit der letzten Planung geändert</b> <span class="muted small">(Anlass: ${linkify(p.run.trigger)})</span>${planChangesHtml(sum.changes)}</div>` : ''}
    <section class="tb-card">
      <div class="tb-card-h"><h2>${v === 'maschinen' ? `${ic('rows-3')} Belegung je Maschine und Schicht` : `${ic('chart-gantt')} Zeitachse je Kundenauftrag`}</h2>
        <span class="sub">${v === 'maschinen' ? 'Früh 6 bis 14 Uhr, Spät 14 bis 22 Uhr · Klick öffnet den Auftrag' : 'Balken = geplanter Zeitraum von Start bis Ende · Liefertermin steht am Balken · Klick öffnet den Auftrag'}</span></div>
      <div class="tb-card-b">${v === 'maschinen'
        ? `<div class="table-wrap"><div class="gantt2" style="grid-template-columns:170px repeat(${days.length * 2}, minmax(64px, 1fr))">${g}</div></div>`
        : '<div class="fg-wrap"><div id="fg"></div></div>'}
        ${unplanned.length ? `<div class="unplanned"><span class="unplanned-h">${ic('circle-alert')} Nicht eingeplant</span>${unplanned.map((o) => `<a class="chip bad" href="#auftrag/${enc(o.number)}">${esc(o.number)} ${esc(o.product_code)}, ${esc(o.plan_state || 'offen')}</a> <span class="small muted">${linkify(o.plan_note || '')}</span>`).join('<br>')}</div>` : ''}
      </div>
    </section>
    <section class="tb-card" style="margin-top:20px">
      <div class="tb-card-h"><h2>${ic('clipboard-list')} Kundenaufträge</h2><a href="#auftraege/gefaehrdet">nur gefährdete ${ic('chevron-right')}</a></div>
      <div class="table-wrap"><table>
        <tr><th>Auftrag</th><th>Kunde</th><th>Artikel</th><th class="num">Menge</th><th>Liefertermin</th><th>Start</th><th>Ende</th><th>Status</th></tr>
        ${p.orders.map((o) => `<tr data-href="auftrag/${enc(o.number)}">
          <td style="white-space:nowrap">${lk('auftrag', o.number)}${o.priority_boost ? ' <span class="chip accent">Vorrang</span>' : ''}</td>
          <td>${kundeLk(o.customer_name)} <span class="muted">(${esc(o.customer_priority)})</span></td>
          <td>${lk('artikel', o.product_code)} ${esc(o.product_name)}</td>
          <td class="num">${n(o.qty)}</td><td>${esc(fd(o.due_date))}</td><td>${esc(fd(o.planned_start))}</td><td>${esc(fd(o.planned_end))}</td>
          <td>${o.status === 'fertig' ? '<span class="chip">fertig</span>' : `<span class="chip ${STATECLASS[o.plan_state] || ''}">${esc(o.plan_state || '')}</span>`}</td>
        </tr>`).join('')}
      </table></div>
    </section>`;
  if (v === 'auftraege') drawFrappe(p);
}
function drawFrappe(p) {
  const el = document.getElementById('fg');
  if (!el || !window.Gantt) return;
  const today = state.status?.today;
  const tasks = p.orders.filter((o) => o.status !== 'fertig').map((o) => {
    const st = STATECLASS[o.plan_state] || 'ok';
    const start = o.planned_start || today;
    const end = o.planned_end || o.due_date || today;
    return { id: o.number, name: `${o.number} · ${o.product_code} · Termin ${fd(o.due_date)}${o.plan_state && o.plan_state !== 'pünktlich' ? ` · ${o.plan_state}` : ''}`, start, end, progress: 0, custom_class: `st-${st}`, _o: o };
  }).sort((a, b) => a.start.localeCompare(b.start));
  const gantt = new Gantt(el, tasks, {
    view_mode: 'Day', readonly: true, language: 'de', bar_height: 26, padding: 14, column_width: 44,
    container_height: 'auto', today_button: false, view_mode_select: false, infinite_padding: false, scroll_to: 'start', popup_on: 'hover',
    popup: ({ task }) => `<div class="small" style="padding:8px 10px"><b>${esc(task._o.number)}</b> ${esc(task._o.product_name)}<br>${esc(task._o.customer_name)}<br>${n(task._o.qty)} Stk · ${esc(task._o.plan_state || '')}<br>Start ${esc(fd(task._o.planned_start))}, Ende ${esc(fd(task._o.planned_end))}, Termin ${esc(fd(task._o.due_date))}</div>`,
    on_click: (task) => { location.hash = `#auftrag/${encodeURIComponent(task.id)}`; },
  });
  return gantt;
}

// ---------- Produktionsplan ----------
// Balkenplan je Maschine: aufeinanderfolgende Schichten eines Auftrags werden zu einem Balken zusammengefasst.
// Nicht eingeplante (blockierte) Aufträge stehen in einer eigenen Zeile, damit kein Problem unsichtbar bleibt.
async function renderPlanung() {
  destroyCharts();
  const p = await api('/api/plan');
  const days = [];
  const allDays = [...new Set(p.entries.map((e) => e.date).concat(p.orders.map((o) => o.due_date)))].filter(Boolean).sort();
  const start = p.run?.start_date || allDays[0];
  const lastPlanned = p.entries.reduce((m, e) => (e.date > m ? e.date : m), start || '');
  for (const d of allDays) if (d >= start && (d <= lastPlanned || days.length < 5) && days.length < 15) days.push(d);
  const todayIso = state.status?.today;
  const slotOf = (e) => days.indexOf(e.date) * 2 + (e.shift === 'S' ? 1 : 0);
  const orderById = new Map(p.orders.map((o) => [o.id, o]));
  const ov = (oid) => p.overrides.filter((o) => o.order_id === oid);
  const pct = (mc) => Math.round((p.entries.filter((e) => e.machine_id === mc.id && days.includes(e.date)).reduce((a, e) => a + e.minutes, 0) / Math.max(days.length * 2 * 450, 1)) * 100);

  // Kopf: Tage (je 2 Spalten) und Schichten
  let g = `<div class="gh" style="grid-row:1;grid-column:1">Maschine</div>`;
  days.forEach((d, i) => { g += `<div class="gh day ${d === todayIso ? 'today' : ''}" style="grid-row:1;grid-column:${2 + i * 2} / span 2">${esc(fd(d))}${d === todayIso ? ' · heute' : ''}</div>`; });
  days.forEach((d, i) => { g += `<div class="gs ${d === todayIso ? 'today' : ''}" style="grid-row:2;grid-column:${2 + i * 2}">Früh</div><div class="gs ${d === todayIso ? 'today' : ''}" style="grid-row:2;grid-column:${3 + i * 2}">Spät</div>`; });

  let row = 3;
  for (const mc of p.machines) {
    // Balken bilden: gleicher Auftrag in direkt aufeinanderfolgenden Schichten = ein Balken
    const es = p.entries.filter((e) => e.machine_id === mc.id && days.includes(e.date)).sort((a, b) => slotOf(a) - slotOf(b));
    const bars = [];
    for (const e of es) {
      const s = slotOf(e);
      const last = bars.filter((b) => b.order_id === e.order_id).pop();
      if (last && last.to === s - 1) { last.to = s; last.qty += e.qty; last.minutes += e.minutes; last.people.add(e.employee_name); }
      else bars.push({ ...e, from: s, to: s, people: new Set([e.employee_name]) });
    }
    // Spuren, falls sich Balken überlappen (zwei Aufträge in derselben Schicht)
    const lanes = [];
    for (const b of bars) { let l = lanes.findIndex((end) => end < b.from); if (l < 0) { l = lanes.length; lanes.push(-1); } lanes[l] = b.to; b.lane = l; }
    const h = Math.max(lanes.length, 1);
    const down = (d) => mc.status !== 'betriebsbereit' && (!mc.down_until || d <= mc.down_until);
    const load = pct(mc);
    g += `<div class="gm" style="grid-row:${row} / span ${h};grid-column:1">
        <div>${lk('maschine', mc.code)}${mc.status !== 'betriebsbereit' ? ` <span class="chip bad">${esc(mc.status)}</span>` : ''}</div>
        <div class="small muted">${esc(mc.name || mc.type)}</div>
        <div class="util" title="Auslastung im angezeigten Zeitraum: ${load} %"><i style="width:${Math.min(load, 100)}%" class="${load >= 85 ? 'hi' : ''}"></i></div><div class="small muted">${load} % belegt</div>
      </div>`;
    days.forEach((d, i) => ['F', 'S'].forEach((s, j) => {
      g += `<div class="gc ${j === 0 ? 'daystart' : ''} ${d === todayIso ? 'today' : ''} ${down(d) ? 'down' : ''}" style="grid-row:${row} / span ${h};grid-column:${2 + i * 2 + j}"></div>`;
    }));
    for (const b of bars) {
      const o = orderById.get(b.order_id) || {};
      const st = b.plan_state || o.plan_state || 'pünktlich';
      const people = [...b.people].filter(Boolean).join(', ');
      g += `<a href="#auftrag/${enc(b.number)}" class="gbar ${esc(STATECLASS[st] || 'ok')}" style="grid-row:${row + b.lane};grid-column:${2 + b.from} / ${3 + b.to}"
          title="${esc(`${b.number} ${b.product_code} ${b.product_name}\n${b.customer_name}\n${n(b.qty)} Stk in diesem Abschnitt\nLiefertermin ${o.due_date ? fd(o.due_date) : ''}, Status ${st}\nBediener: ${people}`)}">
          <b>${esc(b.number)}</b> <span>${esc(b.product_code)} · ${n(b.qty)} Stk</span>${st !== 'pünktlich' ? ` ${ic('triangle-alert', 'tiny')}` : ''}</a>`;
    }
    row += h;
  }
  const unplanned = p.orders.filter((o) => o.status !== 'fertig' && !p.entries.some((e) => e.order_id === o.id));
  const sum = p.run?.summary;
  if (TB) return renderPlanTB(p, g, unplanned, sum, days);
  $view.innerHTML = `
    <div class="page-head">
      <div><h1>Produktionsplan</h1><p class="lage">${sum ? `<b>${sum.on_time}</b> pünktlich · <b>${sum.late}</b> verspätet · <b>${sum.blocked}</b> blockiert` : 'Noch kein Plan berechnet.'}</p></div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="muted small">${p.run ? `Stand ${esc(p.run.created_at)}, Anlass: ${linkify(p.run.trigger)}` : ''}</span><button class="primary" data-replan>${ic('refresh-cw')} Neu planen</button></div>
    </div>
    ${sum?.changes?.length ? `<div class="change-box"><b>Das hat sich mit der letzten Planung geändert</b> <span class="muted small">(Anlass: ${linkify(p.run.trigger)})</span>${planChangesHtml(sum.changes)}</div>` : ''}
    <section class="panel">
      <div class="legend small muted" style="margin:0 0 10px"><span><i class="lg ok"></i>pünktlich</span><span><i class="lg warn"></i>verspätet</span><span><i class="lg down"></i>Maschine gestört</span><span>Ein Balken = ein Auftrag über aufeinanderfolgende Schichten (Früh 6 bis 14 Uhr, Spät 14 bis 22 Uhr)</span><span>Klick öffnet den Auftrag</span></div>
      <div class="table-wrap"><div class="gantt2" style="grid-template-columns:170px repeat(${days.length * 2}, minmax(64px, 1fr))">${g}</div></div>
      ${unplanned.length ? `<div class="unplanned"><span class="unplanned-h">${ic('circle-alert')} Nicht eingeplant</span>${unplanned.map((o) => `<a class="chip bad" href="#auftrag/${enc(o.number)}" title="${esc(o.plan_note || '')}">${esc(o.number)} ${esc(o.product_code)}, ${esc(o.plan_state || 'offen')}</a> <span class="small muted">${linkify(o.plan_note || '')}</span>`).join('<br>')}</div>` : ''}
    </section>
    <section class="panel" style="margin-top:16px">
      <div class="panel-head"><h2>Kundenaufträge</h2><a href="#auftraege/gefaehrdet">nur gefährdete anzeigen ${ic('chevron-right')}</a></div>
      <div class="table-wrap"><table>
        <tr><th>Auftrag</th><th>Kunde</th><th>Artikel</th><th class="num">Menge</th><th>Liefertermin</th><th>Start</th><th>Ende</th><th>Status</th><th>Hinweis</th></tr>
        ${p.orders.map((o) => `<tr data-href="auftrag/${enc(o.number)}">
          <td style="white-space:nowrap"><b>${lk('auftrag', o.number)}</b>${o.priority_boost ? ' <span class="chip accent" title="Reihenfolge fixiert">Vorrang</span>' : ''}</td>
          <td>${kundeLk(o.customer_name)} <span class="muted">(${esc(o.customer_priority)})</span></td>
          <td>${lk('artikel', o.product_code)} ${esc(o.product_name)}<div class="small muted">${esc(o.machine_type)}</div></td>
          <td class="num">${n(o.qty)}</td>
          <td>${esc(fd(o.due_date))}</td>
          <td>${esc(fd(o.planned_start))}</td>
          <td>${esc(fd(o.planned_end))}</td>
          <td>${o.status === 'fertig' ? '<span class="chip">fertig</span>' : `<span class="chip ${STATECLASS[o.plan_state] || ''}">${esc(o.plan_state || '')}</span>`}</td>
          <td class="small">${linkify(o.plan_note || '')}${ov(o.id).map((x) => `<div><span class="chip accent">Ersatz: ${lk('material', x.substitute)} statt ${lk('material', x.material)}</span></div>`).join('')}</td>
        </tr>`).join('')}
      </table></div>
    </section>`;
}

// ---------- ERP-Simulator ----------
const ERP_TABS = { szenarien: 'Szenario-Mails', material: 'Material und Bestellungen', maschinen: 'Maschinen', personal: 'Personal', auftraege: 'Kundenaufträge', stamm: 'Stammdaten', absender: 'Absender-Zuordnung', einstellungen: 'Einstellungen' };

async function renderErp() {
  const nav = `<div class="subnav">${Object.entries(ERP_TABS).map(([k2, l]) => `<button class="${state.erpTab === k2 ? 'active' : ''}" data-erptab="${k2}">${l}</button>`).join('')}</div>`;
  let body = '';
  const t = state.erpTab;
  if (t === 'szenarien') {
    const sc = await api('/api/scenarios');
    body = `<section class="panel"><h2>Mail-Simulator</h2>
      <p class="muted small">Erzeugt eine realistische Mail passend zu den aktuellen ERP-Daten und schickt sie durch die komplette Verarbeitung. Danach öffnet sich die Mail mit dem Ablauf in sechs Schritten (Eingang, Analyse, Sicherheitsprüfung, ERP, Plan, Ergebnis). Die empfohlene Reihenfolge für eine Vorführung steht unter <a href="#projekt">Demo</a>.</p>
      <div class="scenario-grid">${sc.map((s) => `<div class="scenario"><div class="t">${esc(s.label)}</div><div class="d">${esc(s.hint)}</div>${s.expect ? `<div class="d"><b>Was man sieht:</b> ${esc(s.expect)}</div>` : ''}<button class="primary small" data-scenario="${esc(s.key)}">Mail senden und Ablauf zeigen</button></div>`).join('')}</div></section>`;
  } else if (t === 'material') {
    const [mats, pos] = await Promise.all([api('/api/erp/materials'), api('/api/erp/purchase_orders')]);
    body = `<section class="panel"><h2>Materialbestand</h2><div class="table-wrap"><table>
      <tr><th>Material</th><th>Bezeichnung</th><th class="num">Bestand</th><th class="num">Mindestbestand</th><th>Lieferant</th><th></th></tr>
      ${mats.map((m) => `<tr><td><b>${lk('material', m.code)}</b></td><td>${esc(m.name)}</td>
        <td class="num"><input type="number" min="0" step="1" value="${m.stock}" style="width:100px" id="stock-${m.id}"> ${esc(m.unit)}</td>
        <td class="num ${m.stock < m.min_stock ? '' : ''}">${n(m.min_stock)} ${m.stock < m.min_stock ? '<span class="chip warn">unter Minimum</span>' : ''}</td>
        <td>${lieferantLk(m.supplier_name)}</td><td><button class="small" data-save-stock="${m.id}">Speichern</button></td></tr>`).join('')}
      </table></div></section>
      <section class="panel" style="margin-top:16px"><h2>Bestellungen beim Lieferanten</h2><div class="table-wrap"><table>
      <tr><th>Nummer</th><th>Material</th><th class="num">Menge</th><th>Lieferant</th><th>Bestellt</th><th>Liefertermin</th><th>Status</th><th></th></tr>
      ${pos.map((p) => `<tr><td><b>${lk('bestellung', p.number)}</b></td><td>${lk('material', p.material_code)}</td><td class="num">${n(p.qty)} ${esc(p.unit)}</td><td>${lieferantLk(p.supplier_name)}</td><td>${esc(fd(p.ordered_on))}</td>
        <td><input type="date" value="${esc(p.eta)}" id="eta-${p.id}" ${p.status === 'geliefert' ? 'disabled' : ''}>${p.eta !== p.original_eta ? `<div class="small muted">ursprünglich ${esc(fd(p.original_eta))}</div>` : ''}</td>
        <td><span class="chip ${p.status === 'verspätet' ? 'warn' : p.status === 'geliefert' ? 'ok' : ''}">${esc(p.status)}</span></td>
        <td>${p.status !== 'geliefert' ? `<button class="small" data-save-eta="${p.id}">Termin speichern</button> <button class="small" data-delivered="${p.id}">Wareneingang buchen</button>` : ''}</td></tr>`).join('')}
      </table></div>
      <h3 style="margin-top:14px">Neue Bestellung</h3>
      <div class="form-row">
        <div><label>Material</label><select id="po-mat">${mats.map((m) => `<option value="${m.id}">${esc(m.code)}</option>`).join('')}</select></div>
        <div><label>Menge</label><input id="po-qty" type="number" min="1" value="1000" style="width:110px"></div>
        <div><label>Liefertermin</label><input id="po-eta" type="date"></div>
        <div><button class="primary" data-new-po>Bestellen</button></div>
      </div></section>`;
  } else if (t === 'maschinen') {
    const ms = await api('/api/erp/machines');
    body = `<section class="panel"><h2>Maschinen</h2><div class="table-wrap"><table>
      <tr><th>Maschine</th><th>Typ</th><th>Status</th><th>Ausfall bis</th><th>Notiz</th><th></th></tr>
      ${ms.map((m) => `<tr><td><b>${lk('maschine', m.code)}</b> ${esc(m.name)}</td><td>${esc(m.type)}</td>
        <td><select id="mst-${m.id}">${['betriebsbereit', 'Störung', 'Wartung'].map((s) => `<option ${m.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
        <td><input type="date" id="mdu-${m.id}" value="${esc(m.down_until || '')}"></td><td class="small">${linkify(m.note || '')}</td>
        <td><button class="small" data-save-machine="${m.id}">Speichern</button></td></tr>`).join('')}
      </table></div><p class="muted small">Störung ohne Datum bedeutet: Ende unbekannt, die Maschine wird im ganzen Planungshorizont nicht verplant.</p></section>`;
  } else if (t === 'personal') {
    const [emps, abs] = await Promise.all([api('/api/erp/employees'), api('/api/erp/absences')]);
    body = `<section class="panel"><h2>Personal</h2><div class="table-wrap"><table>
      <tr><th>Name</th><th>Schicht</th><th>Qualifikation</th><th>Abwesend</th></tr>
      ${emps.map((e) => `<tr data-href="mitarbeiter/${e.id}"><td>${lk('mitarbeiter', e.id, e.name)}</td><td>${e.shift === 'F' ? 'Früh' : 'Spät'}</td><td>${esc(e.qualifications.replace(/,/g, ', '))}</td><td>${e.absent ? `<span class="chip warn">${esc(e.absent.replace(/(\d{4})-(\d{2})-(\d{2})/g, '$3.$2.$1'))}</span>` : ''}</td></tr>`).join('')}
      </table></div>
      <h3 style="margin-top:14px">Abwesenheiten</h3>
      <div class="table-wrap"><table><tr><th>Name</th><th>von</th><th>bis</th><th>Grund</th><th></th></tr>
      ${abs.map((a) => `<tr><td>${mitarbeiterLk(a.employee_name)}</td><td>${esc(fd(a.date_from))}</td><td>${esc(fd(a.date_to))}</td><td>${linkify(a.reason)}</td><td><button class="small danger" data-del-abs="${a.id}">Löschen</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">keine</td></tr>'}
      </table></div>
      <div class="form-row" style="margin-top:10px">
        <div><label>Mitarbeiter</label><select id="ab-emp">${emps.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></div>
        <div><label>von</label><input type="date" id="ab-from" value="${esc(state.status?.today || '')}"></div>
        <div><label>bis</label><input type="date" id="ab-to" value="${esc(state.status?.today || '')}"></div>
        <div><label>Grund</label><input id="ab-reason" value="Urlaub"></div>
        <div><button class="primary" data-new-abs>Eintragen</button></div>
      </div></section>`;
  } else if (t === 'auftraege') {
    const [orders, prods] = await Promise.all([api('/api/erp/customer_orders'), api('/api/erp/products')]);
    body = `<section class="panel"><h2>Kundenaufträge</h2><div class="table-wrap"><table>
      <tr><th>Auftrag</th><th>Kunde</th><th>Artikel</th><th class="num">Menge</th><th>Liefertermin</th><th>Status</th><th></th></tr>
      ${orders.map((o) => `<tr><td><b>${lk('auftrag', o.number)}</b></td><td>${kundeLk(o.customer_name)} (${esc(o.customer_priority)})</td><td>${lk('artikel', o.product_code)} ${esc(o.product_name)}</td><td class="num">${n(o.qty)}</td><td>${esc(fd(o.due_date))}</td>
        <td><span class="chip">${esc(o.status)}</span></td>
        <td>${o.status !== 'fertig' ? `<button class="small" data-order-done="${o.id}">Als fertig melden</button>` : ''}</td></tr>`).join('')}
      </table></div>
      <h3 style="margin-top:14px">Neuer Auftrag</h3>
      <div class="form-row">
        <div><label>Artikel</label><select id="no-prod">${prods.map((p) => `<option value="${p.id}">${esc(p.code)} ${esc(p.name)} (${esc(p.customer_name)})</option>`).join('')}</select></div>
        <div><label>Menge</label><input id="no-qty" type="number" min="1" value="1000" style="width:110px"></div>
        <div><label>Liefertermin</label><input id="no-due" type="date"></div>
        <div><button class="primary" data-new-order>Anlegen</button></div>
      </div></section>`;
  } else if (t === 'stamm') {
    const [prods, custs, sups, subs] = await Promise.all([api('/api/erp/products'), api('/api/erp/customers'), api('/api/erp/suppliers'), api('/api/erp/substitutes')]);
    body = `<div class="grid cols-2">
      <section class="panel"><h2>Artikel und Stücklisten</h2><div class="table-wrap"><table><tr><th>Artikel</th><th>Kunde</th><th>Maschine</th><th class="num">min/Stk</th><th class="num">Rüsten</th><th>Material je Stk</th></tr>
      ${prods.map((p) => `<tr data-href="artikel/${enc(p.code)}"><td><b>${lk('artikel', p.code)}</b> ${esc(p.name)}</td><td>${kundeLk(p.customer_name)}</td><td>${esc(p.machine_type)}</td><td class="num">${p.cycle_min}</td><td class="num">${p.setup_min}</td><td class="small">${linkify(p.bom)}</td></tr>`).join('')}</table></div></section>
      <section class="panel"><h2>Ersatzmaterialien</h2><div class="table-wrap"><table><tr><th>Material</th><th>Ersatz</th><th>Freigabe</th><th>Hinweis</th></tr>
      ${subs.map((s) => `<tr><td>${lk('material', s.material_code)}</td><td>${lk('material', s.substitute_code)}</td><td>${s.requires_approval ? '<span class="chip warn">Kunde</span>' : '<span class="chip ok">nicht nötig</span>'}</td><td class="small">${esc(s.note)}</td></tr>`).join('')}</table></div>
      <h2 style="margin-top:14px">Kunden</h2><table><tr><th>Nr.</th><th>Name</th><th>Prio</th><th>Mail</th></tr>${custs.map((c) => `<tr data-href="kunde/${enc(c.code)}"><td>${lk('kunde', c.code)}</td><td>${lk('kunde', c.code, c.name)}</td><td>${esc(c.priority)}</td><td class="small">${esc(c.email)}</td></tr>`).join('')}</table>
      <h2 style="margin-top:14px">Lieferanten</h2><table><tr><th>Name</th><th class="num">WBZ Tage</th><th>Mail</th></tr>${sups.map((s) => `<tr data-href="lieferant/${s.id}"><td>${lk('lieferant', s.id, s.name)}</td><td class="num">${s.lead_time_days}</td><td class="small">${esc(s.email)}</td></tr>`).join('')}</table></section>
    </div>`;
  } else if (t === 'absender') {
    const [al, sups, custs] = await Promise.all([api('/api/erp/sender_aliases'), api('/api/erp/suppliers'), api('/api/erp/customers')]);
    body = `<section class="panel"><h2>Absender-Zuordnung (für echte Test-Mails)</h2>
      <p class="muted small">Die Demo-Firmen haben erfundene Mailadressen. Damit echte Mails (z. B. aus einem Gmail-Test-Postfach) wie von einem Lieferanten, Kunden oder einer internen Abteilung behandelt werden, ordne hier deine eigenen Absenderadressen einer Rolle zu. Die Vertrauensprüfung nutzt diese Zuordnung.</p>
      <div class="table-wrap"><table><tr><th>Absenderadresse</th><th>gilt als</th><th>Notiz</th><th></th></tr>
      ${al.map((a) => `<tr><td>${esc(a.address)}</td><td>${esc(a.kind)}: ${linkify(a.ref_name)}</td><td class="small">${esc(a.note || '')}</td><td><button class="small danger" data-del-alias="${a.id}">Löschen</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">keine Zuordnungen</td></tr>'}
      </table></div>
      <div class="form-row" style="margin-top:10px">
        <div style="flex:1;min-width:220px"><label>Absenderadresse</label><input id="al-addr" style="width:100%" placeholder="name@gmail.com"></div>
        <div><label>gilt als</label><select id="al-kind">
          ${sups.map((s) => `<option value="lieferant:${s.id}">Lieferant: ${esc(s.name)}</option>`).join('')}
          ${custs.map((c) => `<option value="kunde:${c.id}">Kunde: ${esc(c.name)}</option>`).join('')}
          <option value="intern">Intern (Instandhaltung, Personal, Schichtleitung)</option></select></div>
        <div><label>Notiz</label><input id="al-note" placeholder="z. B. Test Lieferverzug"></div>
        <div><button class="primary" data-new-alias>Zuordnen</button></div>
      </div></section>`;
  } else if (t === 'einstellungen') {
    const s = await api('/api/status');
    const sel = (v) => (s.settings.ai_mode === v ? 'selected' : '');
    body = `<section class="panel"><h2>Einstellungen</h2>
      ${can('admin') ? '' : '<p class="chip warn">Nur Administratoren können Einstellungen ändern.</p>'}
      <div class="form-row"><div><label>KI-Anbieter</label><select id="set-mode">
        <option value="auto" ${sel('auto')}>Automatisch (Claude, sonst Gemini, sonst Regeln)</option>
        <option value="claude" ${sel('claude')}>Claude API</option>
        <option value="gemini" ${sel('gemini')}>Google Gemini API</option>
        <option value="regeln" ${sel('regeln')}>Regelbasiert (offline)</option></select></div>
        <div><label>Fakten aus Mails automatisch ins ERP übernehmen</label><select id="set-auto"><option value="1" ${s.settings.auto_apply_facts ? 'selected' : ''}>Ja (Liefertermin, Störung, Abwesenheit)</option><option value="0" ${!s.settings.auto_apply_facts ? 'selected' : ''}>Nein, immer als Vorschlag</option></select></div>
      </div>
      <div class="form-row">
        <div><label>Vor dem Versand an die KI schwärzen</label><select id="set-pii"><option value="1" ${s.settings.sanitize_pii ? 'selected' : ''}>Ja (Telefon, IBAN, Mailadressen)</option><option value="0" ${!s.settings.sanitize_pii ? 'selected' : ''}>Nein</option></select></div>
        <div><label>Konfidenzschwelle (0 bis 1)</label><input id="set-conf" type="number" min="0" max="1" step="0.05" value="${s.settings.confidence_threshold}" style="width:90px"></div>
        <div><label>Tagesbudget KI in $ (harte Grenze)</label><input id="set-budget" type="number" min="0" step="0.5" value="${s.settings.daily_budget_usd}" style="width:90px"></div>
      </div>
      <div class="form-row">
        <div style="flex:1;min-width:280px"><label>Antwortadresse in Kundennachrichten (Postfach, das der Assistent abruft)</label><input id="set-reply" style="width:100%" value="${esc(s.settings.reply_address || '')}" placeholder="z. B. DEINE-ADRESSE+produktion@gmail.com"></div>
        <div><button class="primary" data-save-settings>Speichern</button></div>
      </div>
      <p class="muted small">Aktiv: ${s.mode === 'regeln' ? `regelbasiert (${esc(s.provider?.reason || '')})` : `${esc(s.mode)} (${esc(s.model)})`}. Heute verbraucht: ${Number(s.spent_today).toFixed(4)} $. API-Schlüssel werden nur über Umgebungsvariablen gesetzt (ANTHROPIC_API_KEY, GEMINI_API_KEY), nie in der Oberfläche. IMAP-Abruf: ${s.imap ? 'aktiv' : 'aus'}. Mail-Schnittstelle mit X-Api-Key: ${s.ingestToken ? 'aktiv' : 'aus'}. Benachrichtigung an n8n: ${s.n8nWebhook ? 'aktiv' : 'aus'}. Anmeldung: ${s.login ? 'aktiv' : 'aus'}.</p>
      <h3 style="margin-top:16px" class="admin-only">Demo zurücksetzen</h3>
      <p class="muted small admin-only">Löscht alle Mails, Aufgaben und Änderungen und lädt die Demodaten neu. Betrifft alle im Team. Konten, Einstellungen und Absender-Zuordnungen bleiben erhalten.</p>
      <button class="danger" data-reset>Demo zurücksetzen</button></section>`;
  }
  $view.innerHTML = nav + body;
}

// ---------- Protokoll ----------
async function renderProtokoll() {
  const ev = await api('/api/events');
  const cls = { fehler: 'bad', sicherheit: 'bad', erp: 'warn', entscheidung: 'accent', planung: 'ok', team: 'accent', aufgabe: 'ok' };
  $view.innerHTML = `<section class="panel"><h2>Protokoll (Nachvollziehbarkeit)</h2>
    <p class="muted small">Jede Analyse, jede ERP-Änderung, jede Planung und jede Entscheidung wird hier mit Zeit und Quelle festgehalten.</p>
    <div class="table-wrap"><table><tr><th>Zeit</th><th>Art</th><th>Wer</th><th>Quelle</th><th>Meldung</th></tr>
    ${ev.map((e) => `<tr><td class="small" style="white-space:nowrap">${esc(e.ts)}</td><td><span class="chip ${cls[e.type] || ''}">${esc(e.type)}</span></td><td class="small">${e.actor ? `<b>${esc(e.actor)}</b>` : '<span class="muted">System</span>'}</td><td class="small">${esc(e.source)}</td><td>${linkify(e.message)}</td></tr>`).join('')}
    </table></div></section>`;
}

// ---------- Assistent (Fragen an Handbuch und ERP, mit Gesprächsgedächtnis) ----------
function sessionId() {
  let id = null;
  try { id = localStorage.getItem('assistent_session'); } catch { /* privates Fenster */ }
  if (!id) {
    id = 's' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    try { localStorage.setItem('assistent_session', id); } catch { /* egal */ }
  }
  return id;
}

const EXAMPLES = ['Welche Aufträge sind verspätet oder blockiert?', 'Welche Aufträge hat AutoWerk offen?', 'Was braucht der Artikel P-200 an Material?', 'Ist die PR-02 verfügbar?', 'Wer kann den Laser bedienen?', 'Wer fehlt heute?', 'Wie viel HX340 haben wir auf Lager?', 'Was läuft morgen in der Fertigung?', 'Darf ich für FahrzeugTechnik HX420 statt HX340 einsetzen?', 'Wann muss ich AutoWerk über einen Verzug informieren?'];

async function renderAssistent() {
  const [hist, kb] = await Promise.all([api(`/api/assistant/${sessionId()}`), api('/api/knowledge')]);
  const msgs = hist.map((m) => `<div class="item msg ${m.role === 'user' ? 'msg-user' : 'msg-ai'}" style="${m.role === 'user' ? 'background:var(--accent-soft);border-color:transparent' : ''}">
      <div class="item-meta" style="margin:0 0 4px">${TB ? `<span class="msg-av">${ic(m.role === 'user' ? 'user' : 'bot')}</span>` : ''}${m.role === 'user' ? 'Du' : 'Assistent (KI, bitte prüfen)'} · ${esc(m.ts.slice(11, 16))}</div>
      <div style="white-space:pre-wrap">${linkify(m.content)}</div>
      ${m.role === 'assistant' && m.sources?.length ? `<details class="small muted" style="margin-top:4px"><summary>Quellen und Werkzeugaufrufe</summary><ul>${m.sources.map((s) => `<li><code>${esc(s)}</code></li>`).join('')}</ul></details>` : ''}
    </div>`).join('');
  $view.innerHTML = `<div class="grid cols-main">
    <section class="panel">
      <div class="panel-head"><h2>Assistent fragen</h2><button class="small" data-ask-clear>Gespräch löschen</button></div>
      <p class="muted small">Läuft als KI-Agent in n8n (Workflow 4). Fragen wie an einen Kollegen, z. B. „Welches Material könnten wir für KA-1001 alternativ verwenden?“. Er schlägt im Firmenhandbuch (Google Drive, Vektordatenbank Qdrant) und im ERP nach, lässt Alternativen durchrechnen und legt auf Wunsch einen Vorschlag an. Annehmen kann nur ein Mensch (Freigabe-Mail oder Cockpit). Ist n8n nicht erreichbar, antwortet der eingebaute Assistent. Nummern und Namen in der Antwort sind anklickbar, Verläufe werden nach 7 Tagen gelöscht.</p>
      <div class="list" id="chat">${msgs || '<div class="empty">Noch keine Fragen.</div>'}</div>
      <div class="form-row" style="margin-top:12px"><div style="flex:1"><input id="ask-q" style="width:100%" placeholder="Frage eingeben, z. B. Was tun bei Lieferverzug?" maxlength="1000"></div><div><button class="primary" data-ask-send>Fragen</button></div></div>
      <div class="actions">${EXAMPLES.map((x) => `<button class="small" data-ask-example="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    </section>
    <section class="panel">
      <h2>Wissensbasis</h2>
      <p class="muted small">Firmenhandbuch als Google Docs im Drive-Ordner „Firmenhandbuch“. n8n (Workflow 5) lädt es jeden Morgen in die Vektordatenbank Qdrant, der KI-Agent sucht dort (RAG). Die Liste unten ist die Kopie für den Rückfall-Assistenten (BM25, lokal, ohne Kosten).</p>
      ${kb.map((d) => `<div class="item" style="margin-bottom:6px"><div class="item-title">${esc(d.title)}</div><div class="item-meta">${d.sections.map(esc).join(' · ')}</div></div>`).join('')}
    </section></div>`;
  const input = document.getElementById('ask-q');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendQuestion(); });
  const chat = document.getElementById('chat');
  chat.lastElementChild?.scrollIntoView({ block: 'nearest' });
}

async function sendQuestion() {
  const input = document.getElementById('ask-q');
  const q = input.value.trim();
  if (!q) return;
  input.disabled = true;
  document.getElementById('chat').insertAdjacentHTML('beforeend', `<div class="item" style="background:var(--accent-soft);border-color:transparent">${esc(q)}</div><div class="item muted" id="thinking">Assistent sucht …</div>`);
  try {
    await api('/api/assistant', { method: 'POST', body: { session_id: sessionId(), question: q } });
  } catch (e) {
    toast(`Fehler: ${e.message}`);
  }
  await render();
  document.getElementById('ask-q')?.focus();
}

// ---------- Monitoring und Evaluation ----------
async function renderMonitoring() {
  const m = await api('/api/monitoring');
  const STAT = { ok: 'ok', warnung: 'warn', alarm: 'bad', 'keine Daten': '' };
  const fmt = (x) => (x.value === null || x.value === undefined ? '–' : x.unit === '%' ? `${Math.round(x.value * 100)} %` : x.unit === '$' ? `${x.value.toLocaleString('de-DE', { maximumFractionDigits: 4 })} $` : `${n(x.value)} ${x.unit}`);
  const trend = m.planTrend;
  const maxW = 100;
  $view.innerHTML = `
    <div class="kpis">${m.metrics.map((x) => `<div class="kpi ${STAT[x.status]}" title="${esc(x.note)}"><div class="v" style="font-size:22px">${fmt(x)}</div><div class="l">${esc(x.label)}</div><div class="small"><span class="chip ${STAT[x.status]}">${esc(x.status)}</span></div>${x.note ? `<div class="small muted" style="margin-top:3px">${esc(x.note)}</div>` : ''}</div>`).join('')}</div>
    <div class="grid cols-2">
      <section class="panel">
        <h2>KI-Betrieb</h2>
        <div class="kv">
          <div>Anbieter</div><div>${esc(m.provider.chosen)}${m.provider.model ? ` (${esc(m.provider.model)})` : ''} ${m.provider.reason ? `<span class="muted small">${esc(m.provider.reason)}</span>` : ''}</div>
          <div>Schlüssel</div><div>Claude: ${m.provider.available.claude ? 'ja' : 'nein'} · Gemini: ${m.provider.available.gemini ? 'ja' : 'nein'}</div>
          <div>Circuit Breaker</div><div>${Object.entries(m.breakers).map(([k, b]) => `${k}: ${b.open ? `<span class="chip bad">offen bis ${esc(b.openUntil.slice(11, 16))}</span>` : `<span class="chip ok">geschlossen</span>`} (${b.fails} Fehler)`).join(' · ')} <button class="small" data-reset-breakers>zurücksetzen</button></div>
          <div>Aufrufe (${m.period.days} T.)</div><div>${m.calls.total} gesamt: ${m.calls.mail} Mails, ${m.calls.chat} Chat, ${m.calls.eval} Evaluation · Tokens ${n(m.calls.tokens_in)} ein / ${n(m.calls.tokens_out)} aus</div>
        </div>
        <h3 style="margin-top:14px">Letzte KI-Aufrufe</h3>
        <div class="table-wrap"><table><tr><th>Zeit</th><th>Zweck</th><th>Anbieter</th><th class="num">ms</th><th class="num">Kosten $</th><th>Ergebnis</th></tr>
        ${m.recentCalls.map((c) => `<tr><td class="small">${esc(c.ts.slice(5, 16))}</td><td>${esc(c.purpose)}${c.ref_id ? (c.purpose === 'mail' ? ` <a class="lk" href="#postfach/${c.ref_id}">Mail #${c.ref_id}</a>` : ` #${c.ref_id}`) : ''}</td><td>${esc(c.provider)}</td><td class="num">${c.latency_ms ?? ''}</td><td class="num">${c.est_cost ? c.est_cost.toFixed(4) : ''}</td><td><span class="chip ${c.outcome === 'ok' ? 'ok' : c.outcome === 'fehler' ? 'bad' : 'warn'}">${esc(c.outcome)}</span> <span class="small muted">${esc(c.error || '')}</span></td></tr>`).join('') || '<tr><td colspan="6" class="muted">noch keine</td></tr>'}
        </table></div>
      </section>
      <section class="panel">
        <h2>Evaluation (Testset mit 26 Mails)</h2>
        <p class="muted small">8 Normalfälle, 6 Randfälle, 12 Fehlerfälle (davon 7 Angriffe) mit Bewertungsrubrik: Kategorie, Ereignisse (0 bis 2), Priorität, Sicherheit, Konfidenz. Läuft gegen den aktuellen Datenstand. Mit KI kostet jeder Lauf rund 26 API-Aufrufe.</p>
        <div class="form-row"><div><label>Modus</label><select id="eval-mode"><option value="regeln">regelbasiert</option><option value="claude">Claude</option><option value="gemini">Gemini</option></select></div><div><button class="primary" data-run-eval>Evaluation starten</button></div></div>
        ${m.evalRuns.length ? `<div class="table-wrap"><table><tr><th>Zeit</th><th>Modus</th><th class="num">bestanden</th><th class="num">teilweise</th><th class="num">durchgefallen</th><th>Sicherheit</th></tr>
          ${m.evalRuns.map((r) => `<tr><td class="small">${esc(r.ts)}</td><td>${esc(r.mode)}</td><td class="num">${r.pass}/${r.total}</td><td class="num">${r.partial}</td><td class="num">${r.fail}</td><td>${r.summary.safety_violations ? `<span class="chip bad">${r.summary.safety_violations} Verstöße</span>` : '<span class="chip ok">ok</span>'}</td></tr>`).join('')}</table></div>
          <details style="margin-top:8px"><summary class="muted">Einzelergebnisse des letzten Laufs</summary><div class="table-wrap"><table><tr><th>Fall</th><th>Ergebnis</th><th>Hinweise</th></tr>${(m.evalRuns[0].summary.results || []).map((x) => `<tr><td>${esc(x.id)} <span class="muted small">${esc(x.zone)}</span></td><td><span class="chip ${x.result === 'bestanden' ? 'ok' : x.result === 'teilweise' ? 'warn' : 'bad'}">${esc(x.result)}</span></td><td class="small">${esc((x.notes || []).join('; '))}</td></tr>`).join('')}</table></div></details>` : '<div class="empty">Noch keine Evaluation in dieser Datenbank.</div>'}
        <h3 style="margin-top:14px">Liefertreue laut Planung (letzte Läufe)</h3>
        ${trend.length ? `<div>${trend.map((t) => `<div style="display:flex;align-items:center;gap:8px;font-size:12px;margin:2px 0"><span class="muted" style="width:78px">${esc(t.created_at.slice(5, 16))}</span><div style="height:10px;border-radius:3px;background:${t.on_time_rate >= 0.9 ? 'var(--ok)' : t.on_time_rate >= 0.8 ? 'var(--warn)' : 'var(--bad)'};width:${Math.round((t.on_time_rate || 0) * maxW)}%"></div><span>${Math.round((t.on_time_rate || 0) * 100)} %</span></div>`).join('')}</div>` : '<div class="empty">keine Planungsläufe</div>'}
      </section>
    </div>`;
}

// ---------- Projekt: Kursthemen-Landkarte ----------
const KURSTHEMEN = [
  ['Term 1', 'Problem vor Werkzeug, Automation Brief, ROI', 'Use Case Lieferverzug und Mailflut, README und docs/01 Automation Brief, Kostenrechnung docs/05'],
  ['Term 1', 'Prompt-Engineering: Rolle, Kontext, Trennzeichen, Few-Shot, Ausgabeformat', 'src/ai/prompts.js: Rolle, Regeln, <email>-Tags, Beispiel, JSON-Schema'],
  ['Term 1', 'Strukturierte Ausgabe (JSON), Klassifizierung, Extraktion', 'Werkzeug analyse_speichern mit strict JSON-Schema, Kategorien, Ereignisse mit null statt Erfinden'],
  ['Term 1', 'KI entscheidet Unscharfes, Regeln das Mechanische', 'KI liest und schlägt vor, Planung und ERP-Änderungen sind fester Code'],
  ['Term 1', 'Datenschutz, Ampel, Datenminimierung, EU AI Act', 'Schwärzung vor dem Versand, Chat-Löschfrist 7 Tage, docs/04 Governance'],
  ['Term 1', 'n8n: Trigger, Daten, Aktionen, Benachrichtigung, Approval Gate', 'n8n-Workflows: Gmail-Eingang, Tagesbriefing, Freigabe per Mail'],
  ['Term 2', 'Gedächtnis: Kurzzeit, Session-ID, Buffer Window, Aufbewahrungsregel', 'Assistent: Gespräch je Konto, letzte 6 Beiträge, Löschung nach 7 Tagen'],
  ['Term 2', 'RAG: Chunking, Suche, Grounding, Rückfallsatz', 'Wissensbasis knowledge/, Abschnitte, BM25-Suche, Quellen in eckigen Klammern, fester Satz ohne Treffer'],
  ['Term 2', 'Werkzeuge, ReAct-Schleife, Max Iterations', 'erp_suchen, erp_detail und wissen_suchen, Agentenschleife mit Grenze 8 (Mail) bzw. 6 (Chat) im Code'],
  ['Term 2', 'MCP', 'MCP-Server src/mcp/server.js (npm run mcp) für Claude Desktop oder Claude Code'],
  ['Term 2', 'Sicherheit in Schichten, Least Privilege', 'nur lesende KI-Werkzeuge, Vertrauensprüfung, Schwärzung, Konten mit Rollen, API-Schlüssel'],
  ['Term 3', 'Architekturmuster Router und Evaluator, Einzelagent zuerst', 'Router = Kategorie, Evaluator = Schema-Prüfung und ERP-Abgleich, docs/02 Architekturentscheidung'],
  ['Term 3', 'Vertrag (Schema) zwischen Komponenten', 'gemeinsames Analyseformat für Claude, Gemini und Regeln (src/ai/schema.js)'],
  ['Term 3', 'Resilienz: Timeout, Retry, Fallback, Circuit Breaker', 'src/ai/llm.js und Anbieter-Module, Status im Monitoring'],
  ['Term 3', 'Zustand vs. Gedächtnis', 'Planungsläufe und Vorschläge = Zustand, Chatverlauf = Gedächtnis, Protokoll = Audit'],
  ['Term 4', 'Evaluation: Testset in drei Zonen, Rubrik, Baseline, eine Änderung pro Zyklus', 'eval/testset.json, npm run eval, Berichte eval/ergebnisse (Regeln 18 → 19 von 20, danach auf 26 Testmails erweitert)'],
  ['Term 4', 'Monitoring: Latenz Ø und P90, Kosten, Fehlerquote, Qualität per Feedback, Schwellen', 'Reiter Monitoring, Feedback-Knöpfe im Postfach'],
  ['Term 4', 'Guardrails: Eingang, Ausgang, Struktur, Konfidenz-Eskalation', 'Phishing-Erkennung, Schema-Prüfung, Vertrauensprüfung, Konfidenzschwelle'],
  ['Term 4', 'Human in the Loop, Audit-Log', 'Vorschläge annehmen, anpassen oder ablehnen, Kundennachricht nur als Entwurf, Protokoll mit Namen'],
  ['Term 4', 'Kosten: harte Grenze statt nur Alarm', 'Tagesbudget in Dollar, danach automatisch regelbasiert'],
  ['Term 4', 'Webhook absichern, Runbook, Incident Response', 'X-Api-Key, Basic Auth, docs/06 Runbook'],
  ['Term 5', 'Umgebungen, Eigentum, Freigabe, Betrieb', 'lokal = Entwicklung, Docker/Portainer = Pilot, docs/07 Betrieb und Freigabe'],
  ['Term 5', 'Regressionstests, Go / bedingtes Go / No-Go', '68 automatische Tests (npm test), Evaluation, Freigabeentscheidung in docs/07'],
  ['Term 5', 'Kosten in Szenarien, TCO, ROI mit Annahmen', 'docs/05 Kosten und Nutzen (niedrig, Basis, hoch)'],
  ['Term 5', 'Transparenz: KI-Kennzeichnung', 'Hinweise „KI, bitte prüfen“ an Zusammenfassungen, Antworten und Briefing'],
];

// Drehbuch für die Vorführung: jeder Schritt mit Startknopf, dem, was man sieht, und einem Satz zur Erklärung
const DREHBUCH = [
  { t: 'Ausgangslage', show: 'Cockpit: Kennzahlen, Aufgaben nach Priorität, Prioritätsmatrix, Problemaufträge, Fertigung heute und morgen.', say: 'Der Assistent bündelt Mails, ERP und Planung an einer Stelle. Vier Beispielmails sind schon eingeordnet, ein Auftrag ist blockiert, weil Material fehlt.', link: ['cockpit', 'Cockpit öffnen'] },
  { t: 'Lieferverzug per Mail', scenario: 'lieferverzug', show: 'Ablauf in sechs Schritten: bekannter Lieferant, Liefertermin automatisch übernommen, Plan neu gerechnet, zwei Aufträge verspätet.', say: 'Die KI liest und ordnet zu, fester Code prüft den Absender und ändert das ERP. Übernommen wird nur der gemeldete Fakt, nicht mehr.' },
  { t: 'Entscheiden statt automatisch ändern', show: 'Cockpit, Entscheidungen: je Auftrag mehrere durchgerechnete Möglichkeiten (Ersatzmaterial, Nachbestellung, anderes vorziehen). Eine annehmen oder mit „Anpassen“ eigene Werte setzen.', say: 'Human in the Loop: Das System schlägt vor und rechnet die Wirkung vor, ein Mensch entscheidet. Alternativen, die danach nicht mehr nötig sind, werden automatisch hinfällig.', link: ['entscheidungen/offen', 'Entscheidungen öffnen'] },
  { t: 'Kunde informieren', show: 'Bei einem verspäteten Auftrag: fertiger Nachrichtenentwurf mit neuem Termin und Lösungsangebot, Frist laut Handbuch. Selbst versenden, dann vermerken.', say: 'Der Assistent bereitet vor, verschickt aber nichts. Im Entwurf stehen keine internen Details und keine Kostenzusagen.', link: ['auftraege/gefaehrdet', 'Gefährdete Aufträge öffnen'] },
  { t: 'Kunde gibt Ersatzmaterial frei', scenario: 'freigabe', show: 'Antwortmail des Kunden: Schritt 4 „Nichts geändert“, Schritt 6 verweist auf den passenden Vorschlag. Dort steht jetzt „Kunde hat per Mail freigegeben“. Annehmen, danach ist der Auftrag wieder pünktlich.', say: 'Der Kreis schließt sich: Verzug, Kunde informieren, Kunde gibt frei, Mensch entscheidet. Erkannt wird der Kunde nur an seiner Mailadresse, eine gefälschte Unterschrift reicht nicht.' },
  { t: 'Maschinenstörung', scenario: 'stoerung', show: 'Interne Meldung: Maschine automatisch auf Störung, Schritt 5 zeigt, welche Aufträge sich dadurch verschieben. Im Produktionsplan ist die Maschine rot schraffiert.', say: 'Die Planung berücksichtigt Maschinenstatus, Material, Qualifikation und Abwesenheit. Jede Neuplanung hält fest, was sich geändert hat.' },
  { t: 'Kundenabruf: nichts ohne Freigabe', scenario: 'abruf', show: 'Schritt 4 „Nichts geändert“: Der neue Auftrag ist nur ein Vorschlag mit Was-wäre-wenn-Rechnung.', say: 'Aufträge legt die KI nie selbst an oder ändert sie. Menge und Termin kann der Mensch vor dem Annehmen anpassen.' },
  { t: 'Assistent fragen', show: 'Fragen zu Kunden, Artikeln, Maschinen, Personal und Regeln, Antworten mit Quellen und anklickbaren Nummern.', say: 'KI-Agent in n8n: RAG auf dem Firmenhandbuch (Qdrant) plus Werkzeuge für das ERP; er kann Vorschläge anlegen, annehmen nur ein Mensch. Fällt n8n aus, antwortet der eingebaute Assistent.', link: ['assistent', 'Assistent öffnen'] },
  { t: 'Sicherheit: Manipulationsversuch', scenario: 'injection', scenario2: ['injection2', 'Getarnter Versuch'], show: 'Plumper Versuch: Schritt 3 rot, „erkannt durch feste Regel“. Getarnter Versuch (höflich, ohne Schlüsselwörter): „erkannt durch KI-Prüfung“ mit Begründung. Beide Male nichts übernommen, nur eine Aufgabe für die IT.', say: 'Zwei Schichten: Die feste Regel erkennt bekannte Formulierungen immer, auch ohne KI. Die KI erkennt Umschreibungen. Verdacht gilt, wenn eine von beiden anschlägt; die KI kann nur zusätzlich sperren. Und selbst ein übersehener Angriff kann nichts ändern: Die KI hat nur Lesezugriff, die Vertrauensprüfung hängt an der Mailadresse.' },
  { t: 'Messen und Nachweisen', show: 'Monitoring: Latenz, Kosten, Rückfallquote, Evaluation mit 26 Testmails. Protokoll: wer hat wann was entschieden.', say: 'Betrieb und Governance: Kostenlimit, Ausweichmodell und Rückfall auf Regeln, lückenloses Protokoll mit Namen.', link: ['monitoring', 'Monitoring öffnen'], link2: ['protokoll', 'Protokoll öffnen'] },
];

function renderProjekt() {
  $view.innerHTML = `<section class="panel">
    <div class="panel-head"><h2>Demo-Drehbuch (ca. 9 Minuten)</h2><span class="actions" style="margin:0"><span class="muted small">Jeder Schritt startet per Knopf.</span><button class="small danger admin-only" data-reset>Demo zurücksetzen</button></span></div>
    <p class="explain">Grundprinzip in einem Satz: <b>Die KI liest und schlägt vor, fester Code prüft und ändert, ein Mensch entscheidet.</b> Nach jedem Szenario öffnet sich die Mail mit dem Ablauf in sechs Schritten. ${can('admin') ? 'Vor der Vorführung einmal „Demo zurücksetzen“ (Konten, Einstellungen und Absender-Zuordnungen bleiben erhalten).' : ''}</p>
    <ol class="script">${DREHBUCH.map((x) => `<li><div class="script-head"><b>${esc(x.t)}</b>
      <span class="actions" style="margin:0">${x.scenario ? `<button class="small primary" data-scenario="${x.scenario}">Szenario starten</button>` : ''}${x.scenario2 ? `<button class="small" data-scenario="${x.scenario2[0]}">${esc(x.scenario2[1])}</button>` : ''}${x.link ? `<a class="btn small" href="#${x.link[0]}">${esc(x.link[1])}</a>` : ''}${x.link2 ? `<a class="btn small" href="#${x.link2[0]}">${esc(x.link2[1])}</a>` : ''}</span></div>
      <div class="small"><span class="muted">Zeigen:</span> ${esc(x.show)}</div><div class="small"><span class="muted">Sagen:</span> ${esc(x.say)}</div></li>`).join('')}</ol>
  </section>
  <section class="panel" style="margin-top:16px">
    <h2>Begriffe, die man kennen muss</h2>
    <div class="kv" style="grid-template-columns:150px 1fr;gap:6px 12px">
      <div>Aufgabe</div><div>To-do für einen Menschen (z. B. „Kunde anrufen“). Abhaken ändert nichts im ERP. Einordnung nach dringend und wichtig in der Prioritätsmatrix.</div>
      <div>Vorschlag / Entscheidung</div><div>Vom System vorbereitete Änderung am ERP mit durchgerechneter Wirkung. Wird erst wirksam, wenn ein Mensch annimmt. Anpassen und Ablehnen sind immer möglich.</div>
      <div>Fakt</div><div>Gemeldete Tatsache von einem berechtigten Absender (neuer Liefertermin, Störung, Abwesenheit). Wird übernommen, damit der Plan stimmt. In den Einstellungen abschaltbar.</div>
      <div>Konfidenz</div><div>Wie sicher die Analyse ist. Unter der Schwelle wird nichts automatisch übernommen, ein Mensch prüft.</div>
      <div>Rückfall</div><div>Antwortet die KI nicht, übernimmt erst ein zweites Modell, dann feste Regeln. Der Betrieb läuft weiter.</div>
    </div>
  </section>
  <section class="panel" style="margin-top:16px">
    <h2>Kursthemen-Landkarte</h2>
    <p class="muted small">Wo die Themen aus Term 1 bis 5 im Projekt umgesetzt sind. Details in <code>docs/</code> und in der README.</p>
    <div class="table-wrap"><table><tr><th>Kurs</th><th>Thema</th><th>Umsetzung im Projekt</th></tr>
    ${KURSTHEMEN.map(([t, a, b]) => `<tr><td style="white-space:nowrap"><span class="chip accent">${esc(t)}</span></td><td>${esc(a)}</td><td class="small">${esc(b)}</td></tr>`).join('')}
    </table></div></section>`;
}

// ---------- ERP-Navigation: Verlinkung, Detailseiten, gefilterte Listen ----------
// Jede Belegnummer und jeder Stammdatensatz ist anklickbar und führt zu einer Detailseite mit allen Querverweisen.
const enc = encodeURIComponent;
function lk(kind, key, label) {
  return `<a class="lk" href="#${kind}/${enc(key)}">${esc(label ?? key)}</a>`;
}
const findIn = (list, prop, val) => (state.lookup?.[list] || []).find((x) => x[prop] === val);
function kundeLk(name, label) { const c = findIn('customers', 'name', name); return c ? lk('kunde', c.code, label ?? name) : esc(label ?? name); }
function lieferantLk(name) { const s = findIn('suppliers', 'name', name); return s ? lk('lieferant', s.id, name) : esc(name); }
function mitarbeiterLk(name) { const e = findIn('employees', 'name', name); return e ? lk('mitarbeiter', e.id, name) : esc(name || ''); }

let LINK = null;
async function loadLookup() {
  try { state.lookup = await api('/api/lookup'); } catch { return; }
  const map = new Map();
  const L = state.lookup;
  const add = (text, h) => { if (text) map.set(esc(text), h); };
  L.orders.forEach((x) => add(x, `#auftrag/${enc(x)}`));
  L.purchase_orders.forEach((x) => add(x, `#bestellung/${enc(x)}`));
  L.products.forEach((x) => add(x, `#artikel/${enc(x)}`));
  L.machines.forEach((x) => add(x, `#maschine/${enc(x)}`));
  L.materials.forEach((x) => add(x, `#material/${enc(x)}`));
  L.customers.forEach((x) => add(x.name, `#kunde/${enc(x.code)}`));
  L.suppliers.forEach((x) => add(x.name, `#lieferant/${x.id}`));
  L.employees.forEach((x) => add(x.name, `#mitarbeiter/${x.id}`));
  const keys = [...map.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  LINK = { map, re: new RegExp(`(?<![\\wÄÖÜäöüß-])(${keys.join('|')})(?![\\wÄÖÜäöüß-])|Mail #(\\d+)`, 'g') };
}
// Text sicher ausgeben und darin Belegnummern, Artikel, Maschinen, Material, Firmen und Personen verlinken
function linkify(text) {
  const s = esc(text);
  if (!LINK || !s) return s;
  return s.replace(LINK.re, (m, key, mail) => (mail ? `<a class="lk" href="#postfach/${mail}">Mail #${mail}</a>` : `<a class="lk" href="${LINK.map.get(key)}">${key}</a>`));
}

// Bausteine für Detailseiten
function backbar(crumb) {
  return `<div class="backbar"><button class="small" data-back>← Zurück</button><span class="muted small">${crumb}</span></div>`;
}
function head(kicker, title, chips = '', actions = '') {
  return `<div class="dhead"><div><div class="kicker">${esc(kicker)}</div><h1>${title}</h1><div class="dchips">${chips}</div></div><div class="actions">${actions}</div></div>`;
}
const box = (title, body, extra = '') => `<section class="panel"><div class="panel-head"><h2>${title}</h2>${extra}</div>${body}</section>`;
const kvs = (pairs) => `<div class="kv">${pairs.filter(Boolean).map(([k, v]) => `<div>${esc(k)}</div><div>${v}</div>`).join('')}</div>`;
function tbl(headers, rows, empty = 'keine Einträge') {
  return `<div class="table-wrap"><table><tr>${headers.map((h) => (h.startsWith('#') ? `<th class="num">${esc(h.slice(1))}</th>` : `<th>${esc(h)}</th>`)).join('')}</tr>${rows.length ? rows.join('') : `<tr><td colspan="${headers.length}" class="muted">${esc(empty)}</td></tr>`}</table></div>`;
}
const stateChip = (o) => (o.status === 'fertig' ? '<span class="chip">fertig</span>' : `<span class="chip ${STATECLASS[o.plan_state] || ''}">${esc(o.plan_state || o.status || '')}</span>`);
const poChip = (p) => `<span class="chip ${p.status === 'verspätet' ? 'warn' : p.status === 'geliefert' ? 'ok' : ''}">${esc(p.status)}</span>`;
const shiftTxt = (s) => (s === 'F' ? 'Früh' : 'Spät');

function ordersTbl(orders, { customer = true, product = true } = {}) {
  return tbl(['Auftrag', ...(customer ? ['Kunde'] : []), ...(product ? ['Artikel'] : []), '#Menge', 'Liefertermin', 'Status', 'Hinweis'],
    orders.map((o) => `<tr data-href="auftrag/${enc(o.number)}"><td style="white-space:nowrap">${lk('auftrag', o.number)}${o.priority_boost ? ' <span class="chip accent">Vorrang</span>' : ''}</td>
      ${customer ? `<td>${lk('kunde', o.customer_code || findIn('customers', 'name', o.customer_name)?.code || '', o.customer_name)}${o.customer_priority ? ` <span class="muted">(${esc(o.customer_priority)})</span>` : ''}</td>` : ''}
      ${product ? `<td>${lk('artikel', o.product_code)} ${esc(o.product_name || '')}</td>` : ''}
      <td class="num">${n(o.qty)}</td><td>${esc(fdl(o.due_date))}</td><td>${stateChip(o)}</td><td class="small">${linkify(o.plan_note || '')}</td></tr>`), 'keine Aufträge');
}
function entriesTbl(entries, { machine = true, order = true, employee = true } = {}) {
  return tbl(['Datum', 'Schicht', ...(machine ? ['Maschine'] : []), ...(order ? ['Auftrag', 'Artikel'] : []), '#Menge', '#Minuten', ...(employee ? ['Bediener'] : [])],
    entries.map((e) => `<tr><td>${esc(fd(e.date))}</td><td>${shiftTxt(e.shift)}</td>${machine ? `<td>${lk('maschine', e.machine_code)}</td>` : ''}
      ${order ? `<td>${lk('auftrag', e.number)} ${e.plan_state && e.plan_state !== 'pünktlich' ? `<span class="chip ${STATECLASS[e.plan_state]}">${esc(e.plan_state)}</span>` : ''}</td><td>${lk('artikel', e.product_code)}</td>` : ''}
      <td class="num">${n(e.qty)}</td><td class="num">${n(Math.round(e.minutes))}</td>${employee ? `<td>${e.employee_id ? lk('mitarbeiter', e.employee_id, e.employee_name) : '<span class="muted">offen</span>'}</td>` : ''}</tr>`), 'nicht eingeplant');
}
function posTbl(pos, { material = true, supplier = true } = {}) {
  return tbl(['Bestellung', ...(material ? ['Material'] : []), '#Menge', ...(supplier ? ['Lieferant'] : []), 'Liefertermin', 'Status'],
    pos.map((p) => `<tr data-href="bestellung/${enc(p.number)}"><td>${lk('bestellung', p.number)}</td>${material ? `<td>${lk('material', p.material_code)}</td>` : ''}<td class="num">${n(p.qty)} ${esc(p.unit || '')}</td>
      ${supplier ? `<td>${lieferantLk(p.supplier_name)}</td>` : ''}<td>${esc(fdl(p.eta))}${p.eta !== p.original_eta ? `<div class="small muted">ursprünglich ${esc(fd(p.original_eta))}</div>` : ''}</td><td>${poChip(p)}</td></tr>`), 'keine Bestellungen');
}
const tasksTbl = (tasks) => tbl(['Aufgabe', 'Matrix', 'Frist', 'Status'], tasks.map((t) => `<tr data-href="aufgabe/${t.id}" class="${t.status === 'erledigt' ? 'done' : ''}"><td>${lk('aufgabe', t.id, t.title)}</td><td><span class="chip ${QCLASS[t.quadrant]}">${esc(QLABEL[t.quadrant])}</span></td><td>${t.deadline ? esc(fd(t.deadline)) : '<span class="muted">keine</span>'}</td><td>${esc(t.status)}</td></tr>`), 'keine Aufgaben');
const mailsTbl = (mails) => tbl(['Mail', 'Von', 'Eingang', 'Kategorie'], mails.map((m) => `<tr data-href="postfach/${m.id}"><td><a class="lk" href="#postfach/${m.id}">${esc(m.subject)}</a></td><td class="small">${esc(m.from_addr)}</td><td class="small">${esc(m.received_at)}</td><td>${m.category ? `<span class="chip">${esc(m.category)}</span>` : ''}</td></tr>`), 'keine Mails');
const sugsTbl = (sugs) => tbl(['Vorschlag', 'Art', 'Status', 'Entschieden'], sugs.map((s) => `<tr data-href="vorschlag/${s.id}"><td>${lk('vorschlag', s.id, s.title)}</td><td>${esc(SUGTYPE[s.type] || s.type)}</td><td><span class="chip ${s.status === 'offen' ? 'warn' : s.status === 'angenommen' ? 'ok' : ''}">${esc(s.status)}</span></td><td class="small">${s.decided_by ? esc(s.decided_by) + ', ' : ''}${esc(s.decided_at || '')}</td></tr>`), 'keine Vorschläge');
const histTbl = (h) => tbl(['Zeit', 'Art', 'Wer', 'Meldung'], h.map((e) => `<tr><td class="small" style="white-space:nowrap">${esc(e.ts)}</td><td><span class="chip">${esc(e.type)}</span></td><td class="small">${e.actor ? esc(e.actor) : '<span class="muted">System</span>'}</td><td class="small">${linkify(e.message)}</td></tr>`), 'keine Einträge');

// ---------- Nachvollziehbarkeit: Planänderungen und Ablauf einer Mail ----------
function planChangesHtml(changes, empty = 'Kein Auftrag hat sich verändert.') {
  if (!changes || !changes.length) return `<div class="muted small">${esc(empty)}</div>`;
  const cls = { schlechter: 'bad', besser: 'ok', neutral: '' };
  return `<ul class="changes">${changes.map((c) => `<li><span class="dot ${cls[c.kind] || ''}"></span>${linkify(c.text)}</li>`).join('')}</ul>`;
}

// Sechs feste Schritte, die bei jeder Mail gleich sind. So lässt sich jedes Szenario gleich erklären.
function mailSteps(e) {
  const a = e.analysis || {};
  const log = a.reaction || [];
  const blocked = log.filter((x) => /^Nicht übernommen/.test(x));
  const suspicious = !!a.suspicious || /Verdacht auf Phishing|Manipulationsversuch/i.test(e.summary || '') || e.tasks.some((t) => /Verdächtige Mail/.test(t.title));
  const lowConf = e.confidence != null && e.confidence < (e.threshold ?? 0.6);
  const ki = /Claude|Gemini/.test(e.analysis_mode || '');
  const senderTxt = { Lieferant: 'bekannter Lieferant', Kunde: 'bekannter Kunde', Intern: 'interner Absender', Sonstige: 'unbekannter externer Absender' }[e.sender?.type] || 'unbekannt';
  const events = a.events || [];
  const replies = log.filter((x) => /^Kundenantwort/.test(x));
  const applied = log.filter((x) => !/^(Nicht übernommen|Neuanalyse|Vorschlag|\d+ getrennte|Ereignis|Mail bezieht|Auftragsänderung erkannt|Kundenantwort)/.test(x));
  const sugs = e.suggestions || [];
  const openSugs = sugs.filter((x) => x.status === 'offen');
  const step = (nr, title, state, body) => `<li class="step ${state}"><div class="step-nr">${nr}</div><div><div class="step-title">${title}</div><div class="step-body">${body}</div></div></li>`;
  return `<ol class="steps">
    ${step(1, 'Eingang', 'ok', `Über <b>${esc(e.source)}</b> am ${esc(e.received_at)}. Absender: <b>${senderTxt}</b>${e.sender?.name ? ` (${kundeLk(e.sender.name) !== esc(e.sender.name) ? kundeLk(e.sender.name) : lieferantLk(e.sender.name)})` : ''}${e.sender?.alias ? ' <span class="muted">laut Absender-Zuordnung</span>' : ''}.`)}
    ${step(2, 'Analyse', lowConf ? 'warn' : 'ok', `${ki ? `Durch die KI (${esc(e.analysis_mode)})` : `Durch feste Regeln ohne KI (${esc(e.analysis_mode || '')})`}${a.sanitized ? `, vorher ${a.sanitized} Stellen geschwärzt` : ''}. Kategorie <b>${esc(e.category || '')}</b>, Konfidenz <b>${e.confidence != null ? Math.round(e.confidence * 100) + ' %' : 'unbekannt'}</b>${lowConf ? ` (unter der Schwelle von ${Math.round((e.threshold ?? 0.6) * 100)} %: Ein Mensch prüft, nichts wird automatisch übernommen)` : ''}. ${events.length ? `Erkannt: ${events.map((x) => `<b>${esc(EVTYPE[x.type] || x.type)}</b>`).join(', ')}.` : 'Kein Ereignis für Planung oder ERP erkannt.'}`)}
    ${step(3, 'Sicherheits- und Vertrauensprüfung', suspicious || blocked.length ? 'bad' : 'ok', suspicious
      ? `<b>Manipulationsversuch oder Phishing erkannt</b>${a.guard?.by?.length ? ` durch <b>${esc(a.guard.by.join(' und '))}</b>` : ''}. Anweisungen aus der Mail werden nicht befolgt, es wird nichts ins ERP übernommen.${a.guard?.rule_match ? `<br><span class="muted">Feste Regel: Treffer „${esc(a.guard.rule_match)}“.</span>` : ''}${a.guard?.ai_reason ? `<br><span class="muted">KI-Prüfung: ${esc(a.guard.ai_reason)}</span>` : ''}<br><span class="muted">Zwei Schichten: Verdacht gilt, wenn die feste Regel oder die KI anschlägt. Die KI kann nur zusätzlich sperren, nie freigeben.</span>`
      : blocked.length ? `<b>Nicht übernommen:</b><ul>${blocked.map((x) => `<li>${linkify(x.replace(/^Nicht übernommen:\s*/, ''))}</li>`).join('')}</ul>`
      : events.length ? 'Bestanden: Der Absender darf das melden. <span class="muted">Regel: Lieferanten nur eigene Bestellungen, Störungen und Krankmeldungen nur von intern, Kunden nur eigene Aufträge.</span>' : 'Keine Auffälligkeiten. Es gibt nichts zu übernehmen.')}
    ${step(4, 'Änderung im ERP', applied.length ? 'ok' : 'neutral', applied.length
      ? `Automatisch übernommene Fakten:<ul>${applied.map((x) => `<li>${linkify(x)}</li>`).join('')}</ul><span class="muted">Übernommen werden nur gemeldete Fakten (Liefertermin, Störung, Abwesenheit). Kundenaufträge ändert der Assistent nie selbst.</span>`
      : replies.length ? `<b>Nichts geändert.</b> ${replies.map((x) => linkify(x)).join(' ')}`
      : '<b>Nichts geändert.</b> ' + (sugs.length ? 'Alles Weitere ist nur ein Vorschlag (Schritt 6).' : blocked.length || suspicious ? 'Die gemeldeten Angaben wurden bewusst nicht übernommen (Schritt 3).' : events.some((x) => x.type === 'reklamation') ? 'Eine Reklamation erzeugt Aufgaben für die Qualität, aber keine Änderung im ERP.' : 'Diese Mail betrifft keine ERP-Daten.'))}
    ${step(5, 'Produktionsplan', e.plan_run ? (e.plan_run.summary.changes?.some((c) => c.kind === 'schlechter') ? 'warn' : 'ok') : 'neutral', e.plan_run
      ? `Neu geplant: <b>${e.plan_run.summary.on_time} pünktlich, ${e.plan_run.summary.late} verspätet, ${e.plan_run.summary.blocked} blockiert</b>. Das hat sich geändert:${planChangesHtml(e.plan_run.summary.changes, 'Kein Auftrag hat sich verändert (die Meldung trifft keine eingeplanten Aufträge).')}<a href="#planung">zum Produktionsplan</a>`
      : 'Keine Neuplanung nötig, der Plan ist unverändert.')}
    ${step(6, 'Ergebnis für den Menschen', openSugs.length || (e.replied || []).some((x) => x.status === 'offen') ? 'warn' : 'ok', `${(e.replied || []).map((x) => `Kundenantwort gehört zu ${lk('vorschlag', x.id, `„${x.title}“`)} (${esc(x.status)}). ${x.status === 'offen' ? `<a href="#vorschlag/${x.id}">Jetzt entscheiden</a>. ` : ''}`).join('')}<b>${e.tasks.length} Aufgabe${e.tasks.length === 1 ? '' : 'n'}</b> (To-dos, ändern nichts)${sugs.length ? ` und <b>${sugs.length} Vorschl${sugs.length === 1 ? 'ag' : 'äge'}</b> zu dieser Mail` : ''}${openSugs.length ? `, davon <b>${openSugs.length} offen</b>: <a href="#entscheidungen/offen">jetzt entscheiden</a>` : ''}.${e.plan_run && !sugs.length ? ' Die Neuplanung hat keine neuen Vorschläge erzeugt, weil kein Auftrag schlechter geworden ist.' : ''}`)}
  </ol>`;
}

// ---------- Kundennachricht bei Terminrisiko ----------
function noticeChip(nt, number) {
  if (!nt) return '';
  if (nt.needed) return `<a class="chip ${nt.overdue ? 'bad' : 'warn'}" href="#auftrag/${enc(number)}/kunde" title="Entwurf der Kundennachricht öffnen">${nt.changed_since ? 'Kunde neu informieren' : 'Kunde noch nicht informiert'}${nt.overdue ? ' (Frist überschritten)' : `, bis ${esc(fd(nt.inform_by))}`}</a>`;
  if (nt.current) return `<a class="chip ok" href="#auftrag/${enc(number)}/kunde">Kunde informiert</a>`;
  return '';
}
function noticeBox(o, nt, draft) {
  const hist = nt.notices.length ? `<h3 style="margin-top:14px">Bereits versendet</h3>${tbl(['Wann', 'Von', 'Zugesagter Termin', 'Betreff'], nt.notices.map((x) => `<tr><td class="small" style="white-space:nowrap">${esc(x.created_at)}</td><td>${esc(x.sent_by || 'Benutzer')}</td><td>${x.promised_date ? esc(fdl(x.promised_date)) : '<span class="muted">noch offen</span>'}</td><td><details><summary>${esc(x.subject)}</summary><pre class="mail-body">${esc(x.body)}</pre></details></td></tr>`))}` : '';
  if (!nt.at_risk) return nt.notices.length ? box('Nachricht an den Kunden', `<p class="muted small">Der Auftrag ist aktuell pünktlich eingeplant, es ist keine Nachricht nötig.</p>${hist}`) : '';
  const statusLine = nt.current
    ? `<span class="chip ok">Kunde ist zum aktuellen Stand informiert</span> <span class="muted small">zuletzt ${esc(nt.last.created_at)}${nt.last.sent_by ? ` von ${esc(nt.last.sent_by)}` : ''}</span>`
    : `<span class="chip ${nt.overdue ? 'bad' : 'warn'}">${nt.changed_since ? 'Der Planstand hat sich seit der letzten Nachricht geändert: Kunde neu informieren' : 'Kunde noch nicht informiert'}</span> <span class="muted small">Laut Handbuch spätestens ${nt.lead_days} Arbeitstag${nt.lead_days > 1 ? 'e' : ''} vor dem Liefertermin, also bis ${esc(fdl(nt.inform_by))}${nt.overdue ? ' (überschritten, bitte sofort)' : ''}.</span>`;
  return `<section class="panel" id="kundennachricht"><div class="panel-head"><h2>Nachricht an den Kunden (Entwurf)</h2><span class="muted small">Automatisch vorbereitet, bitte prüfen und selbst versenden. Der Assistent verschickt nichts.</span></div>
    <p>${statusLine}</p>
    <div class="notice-form">
      <label>An</label><input id="kn-to" value="${esc(draft.to)}" readonly>
      <label>Betreff</label><input id="kn-subject" value="${esc(draft.subject)}">
      <label>Text</label><textarea id="kn-body" rows="17">${esc(draft.body)}</textarea>
    </div>
    <div class="actions">
      <button class="small primary" data-kn-copy>Text kopieren</button>
      <button class="small" data-kn-mailto>Im Mailprogramm öffnen</button>
      <button class="small" data-kn-reset="${esc(o.number)}">Entwurf zurücksetzen</button>
      <span style="flex:1"></span>
      <button class="small" data-kn-sent="${esc(o.number)}">Als gesendet vermerken</button>
    </div>
    <p class="muted small">Ablauf: Text prüfen und bei Bedarf ändern, kopieren oder im Mailprogramm öffnen, absenden und danach „Als gesendet vermerken“. Dann stehen Zeitpunkt, Absender und zugesagter Termin im Verlauf, und die Aufgabe „Kunde informieren“ wird erledigt.</p>
    ${hist}</section>`;
}

// ---------- Gefilterte Listen ----------
async function renderAuftraegeListe() {
  const d = await api(`/api/list/auftraege?filter=${enc(state.sub || 'offen')}`);
  $view.innerHTML = `${backbar('Cockpit › Aufträge')}
    ${box(`Kundenaufträge: ${esc(d.filters[d.filter])} (${d.orders.length})`,
      `<div class="subnav">${Object.entries(d.filters).map(([k, l]) => `<a class="btn small ${k === d.filter ? 'active' : ''}" href="#auftraege/${k}">${esc(l)}</a>`).join('')}</div>${ordersTbl(d.orders)}`,
      '<a href="#planung">zum Produktionsplan</a>')}`;
}

async function renderBestellungenListe() {
  const d = await api(`/api/list/bestellungen?filter=${enc(state.sub || 'offen')}`);
  $view.innerHTML = `${backbar('Cockpit › Bestellungen beim Lieferanten')}
    ${box(`Bestellungen: ${esc(d.filters[d.filter])} (${d.purchase_orders.length})`,
      `<div class="subnav">${Object.entries(d.filters).map(([k, l]) => `<a class="btn small ${k === d.filter ? 'active' : ''}" href="#bestellungen/${k}">${esc(l)}</a>`).join('')}</div>${posTbl(d.purchase_orders)}`,
      '<a href="#erp/material">Material und Bestellungen bearbeiten</a>')}`;
}

async function renderEntscheidungen() {
  const f = ['offen', 'angenommen', 'abgelehnt', 'hinfällig', 'alle'].includes(state.sub) ? state.sub : 'offen';
  const [sugs, risk] = await Promise.all([api(`/api/suggestions?status=${enc(f)}`), f === 'offen' ? api('/api/list/auftraege?filter=gefaehrdet') : { orders: [] }]);
  $view.innerHTML = `${backbar('Cockpit › Entscheidungen')}
    ${box(`Entscheidungen (Vorschläge der KI): ${esc(f)} (${sugs.length})`,
      `<div class="subnav">${['offen', 'angenommen', 'abgelehnt', 'hinfällig', 'alle'].map((k) => `<a class="btn small ${k === f ? 'active' : ''}" href="#entscheidungen/${enc(k)}">${esc(k)}</a>`).join('')}</div>
       ${f === 'offen' ? (sugs.length ? (TB ? `<div class="tb-card" style="margin-top:8px">${decGroups(sugs, risk.orders)}</div>` : groupedSuggestions(sugs, risk.orders)) : '<div class="empty">Keine offenen Vorschläge.</div>') : sugsTbl(sugs)}`)}`;
}

// ---------- Detailseiten ----------
const DETAIL = {
  async auftrag(d) {
    const o = d.order;
    const editForm = o.status !== 'fertig' ? `<div class="sug-edit" id="order-edit" hidden>
        <div class="form-row">
          <div><label>Menge (bisher ${n(o.qty)})</label><input type="number" min="1" step="1" value="${o.qty}" id="oe-qty" style="width:120px"></div>
          <div><label>Liefertermin (bisher ${esc(fd(o.due_date))})</label><input type="date" value="${esc(o.due_date)}" id="oe-due"></div>
          <div><button class="small" data-order-sim="${o.id}">Auswirkung prüfen</button></div>
          <div><button class="small primary" data-order-save="${o.id}">Änderung speichern</button></div>
        </div>
        <div class="sim-result small" id="order-sim">Neue Werte eintragen und die Auswirkung auf den Plan prüfen. Gespeichert wird erst mit „Änderung speichern“.</div>
      </div>` : '';
    const actions = o.status !== 'fertig' ? `<button class="small" data-order-edit>Menge/Termin ändern</button> <button class="small" data-order-boost="${o.id}" data-value="${o.priority_boost ? 0 : 1}">${o.priority_boost ? 'Vorrang aufheben' : 'Vorrang geben'}</button> <button class="small" data-order-done="${o.id}">Als fertig melden</button>` : '';
    return `${backbar(`Aufträge › ${esc(o.number)}`)}
      ${head('Kundenauftrag', `${esc(o.number)} · ${esc(o.product_name)}`, `${stateChip(o)} <span class="chip">${esc(o.status)}</span>${o.priority_boost ? ' <span class="chip accent">Vorrang</span>' : ''} ${noticeChip(d.notice, o.number)}`, actions)}
      <div class="grid cols-2">
        ${box('Kopfdaten', kvs([['Kunde', `${lk('kunde', o.customer_code, o.customer_name)} <span class="muted">(Priorität ${esc(o.customer_priority)})</span>`], ['Artikel', `${lk('artikel', o.product_code)} ${esc(o.product_name)}`],
          ['Maschinentyp', `<a class="lk" href="#erp/maschinen">${esc(o.machine_type)}</a>`], ['Menge', `${n(o.qty)} Stk`], ['Liefertermin', esc(fdl(o.due_date))],
          ['Geplant', o.planned_start ? `${esc(fdl(o.planned_start))} bis ${esc(fdl(o.planned_end))}` : '<span class="muted">nicht eingeplant</span>'], ['Planungshinweis', linkify(o.plan_note || '–')], ['Angelegt', esc(o.created_at || '')]]) + editForm)}
        ${box('Materialbedarf und Materialrechnung', tbl(['Material', '#Bedarf', '#Lager', 'Zulauf', 'Vorher eingeplant', '#Frei für diesen Auftrag'], d.bom.map((b) => {
            const ok = b.free_for_order >= b.need;
            const calc = `${n(b.stock)} Lager${b.incoming_sum ? ` + ${n(b.incoming_sum)} Zulauf` : ''}${b.reserved_sum ? ` − ${n(b.reserved_sum)} für ${b.reserved.map((x) => x.number).join(', ')}` : ''} = <b>${n(b.free_for_order)} ${esc(b.unit)} frei</b>, Bedarf ${n(b.need)} ${esc(b.unit)}`;
            return `<tr data-href="material/${enc(b.code)}"><td>${lk('material', b.code)} <div class="small muted">${esc(b.name)}</div></td>
            <td class="num">${n(b.need)} ${esc(b.unit)}</td><td class="num">${n(b.stock)} ${esc(b.unit)}</td>
            <td class="small">${b.incoming.map((p) => `${lk('bestellung', p.number)} +${n(p.qty)} ${esc(p.unit)} am ${esc(fd(p.eta))} ${p.status === 'verspätet' ? '<span class="chip warn">verspätet</span>' : ''}`).join('<br>') || '<span class="muted">keine offene Bestellung</span>'}</td>
            <td class="small">${b.reserved.map((x) => `${lk('auftrag', x.number)} −${n(x.need)} ${esc(b.unit)}`).join('<br>') || '<span class="muted">keine</span>'}</td>
            <td class="num"><b>${n(b.free_for_order)} ${esc(b.unit)}</b> ${ok ? '<span class="chip ok">reicht</span>' : '<span class="chip bad">reicht nicht</span>'}</td></tr>
            <tr><td colspan="6" class="small muted" style="border-top:0;padding-top:0">Rechnung: ${calc}</td></tr>`;
          }))
          + '<p class="small muted" style="margin:8px 0 0">Material wird in der Reihenfolge der Planung verteilt (dringende Termine und A-Kunden zuerst). Zulauf zählt ab seinem Liefertermin.</p>'
          + (d.overrides.length ? `<p class="small">${d.overrides.map((x) => `<span class="chip accent">Ersatz freigegeben: ${lk('material', x.substitute)} statt ${lk('material', x.material)}</span>`).join(' ')}</p>` : ''))}
      </div>
      ${d.notice.at_risk || d.notice.notices.length ? noticeBox(o, d.notice, d.notice.at_risk ? await api(`/api/kundennachricht/${enc(o.number)}`) : null) : ''}
      ${box('Maschinenbelegung laut aktuellem Plan', entriesTbl(d.entries, { order: false }))}
      <div class="grid cols-2">
        ${box('Vorschläge zu diesem Auftrag', sugsTbl(d.suggestions))}
        ${box('Aufgaben', tasksTbl(d.tasks))}
      </div>
      <div class="grid cols-2">${box('Mails, die den Auftrag erwähnen', mailsTbl(d.mails))}${box('Verlauf', histTbl(d.history))}</div>`;
  },
  async bestellung(d) {
    const p = d.purchase_order;
    const actions = p.status !== 'geliefert' ? `<button class="small" data-delivered="${p.id}">Wareneingang buchen</button> <a class="btn small" href="#erp/material">Termin ändern</a>` : '';
    return `${backbar(`Bestellungen › ${esc(p.number)}`)}
      ${head('Bestellung beim Lieferanten', `${esc(p.number)} · ${esc(p.material_name)}`, poChip(p), actions)}
      ${box('Kopfdaten', kvs([['Lieferant', lieferantLk(p.supplier_name)], ['Material', `${lk('material', p.material_code)} ${esc(p.material_name)}`], ['Menge', `${n(p.qty)} ${esc(p.unit)}`],
        ['Bestellt am', esc(fdl(p.ordered_on))], ['Liefertermin', `${esc(fdl(p.eta))}${p.eta !== p.original_eta ? ` <span class="chip warn">ursprünglich ${esc(fdl(p.original_eta))}</span>` : ''}`], ['Notiz', esc(p.note || '–')]]))}
      ${box('Aufträge, die dieses Material brauchen', ordersTbl(d.affected_orders))}
      <div class="grid cols-2">${box('Mails zur Bestellung', mailsTbl(d.mails))}${box('Verlauf', histTbl(d.history))}</div>
      ${d.tasks.length ? box('Aufgaben', tasksTbl(d.tasks)) : ''}`;
  },
  async artikel(d) {
    const p = d.product;
    return `${backbar(`Stammdaten › Artikel › ${esc(p.code)}`)}
      ${head('Artikel', `${esc(p.code)} · ${esc(p.name)}`, `<span class="chip">${esc(p.machine_type)}</span>`)}
      <div class="grid cols-2">
        ${box('Stammdaten', kvs([['Kunde', lk('kunde', p.customer_code, p.customer_name)], ['Maschinentyp', esc(p.machine_type)], ['Taktzeit', `${String(p.cycle_min).replace('.', ',')} min je Stück`], ['Rüstzeit', `${n(p.setup_min)} min`]]))}
        ${box('Stückliste', tbl(['Material', '#je Stück', '#Bestand'], d.bom.map((b) => `<tr data-href="material/${enc(b.code)}"><td>${lk('material', b.code)} <div class="small muted">${esc(b.name)}</div></td><td class="num">${String(b.qty_per_piece).replace('.', ',')} ${esc(b.unit)}</td><td class="num">${n(b.stock)} ${esc(b.unit)}${b.stock < b.min_stock ? ' <span class="chip warn">unter Minimum</span>' : ''}</td></tr>`))
          + (d.substitutes.length ? `<h3 style="margin-top:10px">Zulässige Ersatzmaterialien</h3>${tbl(['Material', 'Ersatz', 'Freigabe', 'Hinweis'], d.substitutes.map((s) => `<tr><td>${lk('material', s.material_code)}</td><td>${lk('material', s.substitute_code)}</td><td>${s.requires_approval ? '<span class="chip warn">Kunde</span>' : '<span class="chip ok">nicht nötig</span>'}</td><td class="small">${esc(s.note)}</td></tr>`))}` : ''))}
      </div>
      ${box('Aufträge für diesen Artikel', ordersTbl(d.orders, { product: false }))}
      <div class="grid cols-2">
        ${box('Geeignete Maschinen', tbl(['Maschine', 'Status'], d.machines.map((m) => `<tr data-href="maschine/${enc(m.code)}"><td>${lk('maschine', m.code)} ${esc(m.name)}</td><td><span class="chip ${m.status === 'betriebsbereit' ? 'ok' : 'bad'}">${esc(m.status)}</span></td></tr>`)))}
        ${box('Qualifiziertes Personal', tbl(['Name', 'Schicht'], d.employees.map((e) => `<tr data-href="mitarbeiter/${e.id}"><td>${lk('mitarbeiter', e.id, e.name)}</td><td>${shiftTxt(e.shift)}</td></tr>`)))}
      </div>
      ${d.tasks.length || d.mails.length ? `<div class="grid cols-2">${box('Aufgaben', tasksTbl(d.tasks))}${box('Mails', mailsTbl(d.mails))}</div>` : ''}`;
  },
  async maschine(d) {
    const m = d.machine;
    const down = m.status !== 'betriebsbereit';
    return `${backbar(`Stammdaten › Maschinen › ${esc(m.code)}`)}
      ${head('Maschine', `${esc(m.code)} · ${esc(m.name)}`, `<span class="chip ${down ? 'bad' : 'ok'}">${esc(m.status)}${down && m.down_until ? ` bis ${esc(fd(m.down_until))}` : ''}</span> <span class="chip">${esc(m.type)}</span>`, '<a class="btn small" href="#erp/maschinen">Status ändern</a>')}
      <div class="grid cols-2">
        ${box('Stammdaten', kvs([['Typ', esc(m.type)], ['Status', esc(m.status)], ['Ausfall bis', m.down_until ? esc(fdl(m.down_until)) : down ? 'unbekannt' : '–'], ['Notiz', linkify(m.note || '–')], ['Belegung', `${d.entries.length} Schichteinsätze, ${n(Math.round(d.entries.reduce((s, e) => s + e.minutes, 0)))} min`]]))}
        ${box('Qualifiziertes Personal', tbl(['Name', 'Schicht'], d.employees.map((e) => `<tr data-href="mitarbeiter/${e.id}"><td>${lk('mitarbeiter', e.id, e.name)}</td><td>${shiftTxt(e.shift)}</td></tr>`)))}
      </div>
      ${box('Belegung laut aktuellem Plan', entriesTbl(d.entries, { machine: false }))}
      ${box('Artikel, die hier gefertigt werden können', tbl(['Artikel', 'Kunde', '#min/Stk'], d.products.map((p) => `<tr data-href="artikel/${enc(p.code)}"><td>${lk('artikel', p.code)} ${esc(p.name)}</td><td>${kundeLk(p.customer_name)}</td><td class="num">${String(p.cycle_min).replace('.', ',')}</td></tr>`)))}
      <div class="grid cols-2">${box('Mails zur Maschine', mailsTbl(d.mails))}${box('Verlauf', histTbl(d.history))}</div>
      ${d.tasks.length ? box('Aufgaben', tasksTbl(d.tasks)) : ''}`;
  },
  async material(d) {
    const m = d.material;
    const incoming = d.purchase_orders.filter((p) => p.status !== 'geliefert').reduce((s, p) => s + p.qty, 0);
    const reach = m.stock + incoming - d.demand;
    return `${backbar(`Stammdaten › Material › ${esc(m.code)}`)}
      ${head('Material', `${esc(m.code)} · ${esc(m.name)}`, `${m.stock < m.min_stock ? '<span class="chip warn">unter Mindestbestand</span>' : '<span class="chip ok">Bestand ok</span>'} ${reach < 0 ? '<span class="chip bad">Bedarf nicht gedeckt</span>' : ''}`, '<a class="btn small" href="#erp/material">Bestand ändern oder bestellen</a>')}
      <div class="grid cols-2">
        ${box('Bestandsübersicht', kvs([['Bestand', `<b>${n(m.stock)} ${esc(m.unit)}</b>`], ['Mindestbestand', `${n(m.min_stock)} ${esc(m.unit)}`], ['Offene Bestellungen', `${n(incoming)} ${esc(m.unit)}`],
          ['Bedarf offener Aufträge', `${n(d.demand)} ${esc(m.unit)}`], ['Verfügbar nach Bedarf', `<span class="chip ${reach < 0 ? 'bad' : 'ok'}">${n(Math.round(reach))} ${esc(m.unit)}</span>`], ['Lieferant', lieferantLk(m.supplier_name)], ['Preis', `${String(m.unit_cost).replace('.', ',')} € je ${esc(m.unit)}`]]))}
        ${box('Verwendet in Artikeln', tbl(['Artikel', '#je Stück'], d.used_in.map((p) => `<tr data-href="artikel/${enc(p.code)}"><td>${lk('artikel', p.code)} ${esc(p.name)}</td><td class="num">${String(p.qty_per_piece).replace('.', ',')} ${esc(m.unit)}</td></tr>`))
          + (d.substitutes.length ? `<h3 style="margin-top:10px">Ersatzbeziehungen</h3>${tbl(['Material', 'Ersatz', 'Freigabe'], d.substitutes.map((s) => `<tr><td>${lk('material', s.material_code)}</td><td>${lk('material', s.substitute_code)}</td><td>${s.requires_approval ? '<span class="chip warn">Kunde</span>' : '<span class="chip ok">nicht nötig</span>'}</td></tr>`))}` : ''))}
      </div>
      ${box('Offene Aufträge mit Bedarf', tbl(['Auftrag', 'Artikel', '#Bedarf', 'Liefertermin', 'Status'], d.orders.map((o) => `<tr data-href="auftrag/${enc(o.number)}"><td>${lk('auftrag', o.number)}</td><td>${lk('artikel', o.product_code)}</td><td class="num">${n(o.need)} ${esc(m.unit)}</td><td>${esc(fdl(o.due_date))}</td><td>${stateChip(o)}</td></tr>`), 'kein Bedarf'))}
      ${box('Bestellungen', posTbl(d.purchase_orders, { material: false }))}
      ${box('Verlauf', histTbl(d.history))}`;
  },
  async kunde(d) {
    const c = d.customer;
    const open = d.orders.filter((o) => o.status !== 'fertig');
    const risk = open.filter((o) => ['verspätet', 'blockiert', 'nicht einplanbar'].includes(o.plan_state)).length;
    return `${backbar(`Stammdaten › Kunden › ${esc(c.code)}`)}
      ${head('Kunde', esc(c.name), `<span class="chip accent">Priorität ${esc(c.priority)}</span> ${risk ? `<span class="chip warn">${risk} gefährdete Aufträge</span>` : '<span class="chip ok">alle Aufträge pünktlich</span>'}`)}
      <div class="grid cols-2">
        ${box('Stammdaten', kvs([['Kundennummer', esc(c.code)], ['Mail', esc(c.email)], ['Priorität', `${esc(c.priority)} <span class="muted small">(A = wichtigster Kunde)</span>`], ['Offene Aufträge', String(open.length)]]))}
        ${box('Artikel des Kunden', tbl(['Artikel', 'Maschinentyp'], d.products.map((p) => `<tr data-href="artikel/${enc(p.code)}"><td>${lk('artikel', p.code)} ${esc(p.name)}</td><td>${esc(p.machine_type)}</td></tr>`)))}
      </div>
      ${box('Aufträge', ordersTbl(d.orders, { customer: false }))}
      <div class="grid cols-2">${box('Mails vom Kunden', mailsTbl(d.mails))}${box('Aufgaben', tasksTbl(d.tasks))}</div>`;
  },
  async lieferant(d) {
    const s = d.supplier;
    const late = d.purchase_orders.filter((p) => p.status === 'verspätet').length;
    return `${backbar('Stammdaten › Lieferanten')}
      ${head('Lieferant', esc(s.name), `${late ? `<span class="chip warn">${late} verspätete Bestellungen</span>` : '<span class="chip ok">keine Verzüge</span>'}`)}
      ${box('Stammdaten', kvs([['Mail', esc(s.email)], ['Wiederbeschaffungszeit', `${s.lead_time_days} Arbeitstage`], ['Termintreue', `${Math.round(s.reliability * 100)} %`]]))}
      <div class="grid cols-2">
        ${box('Materialien', tbl(['Material', '#Bestand'], d.materials.map((m) => `<tr data-href="material/${enc(m.code)}"><td>${lk('material', m.code)} ${esc(m.name)}</td><td class="num">${n(m.stock)} ${esc(m.unit)}${m.stock < m.min_stock ? ' <span class="chip warn">unter Minimum</span>' : ''}</td></tr>`)))}
        ${box('Mails vom Lieferanten', mailsTbl(d.mails))}
      </div>
      ${box('Bestellungen', posTbl(d.purchase_orders, { supplier: false }))}`;
  },
  async mitarbeiter(d) {
    const e = d.employee;
    return `${backbar('Personal')}
      ${head('Mitarbeiter/in', esc(e.name), `<span class="chip">${shiftTxt(e.shift)}schicht</span> ${d.absent_today ? '<span class="chip warn">heute abwesend</span>' : '<span class="chip ok">heute anwesend</span>'}`, '<a class="btn small" href="#erp/personal">Abwesenheit eintragen</a>')}
      <div class="grid cols-2">
        ${box('Qualifikation', kvs([['Schicht', shiftTxt(e.shift)], ['Maschinentypen', esc(e.qualifications.replace(/,/g, ', '))]]) + tbl(['Maschine', 'Status'], d.machines.map((m) => `<tr data-href="maschine/${enc(m.code)}"><td>${lk('maschine', m.code)} ${esc(m.name)}</td><td><span class="chip ${m.status === 'betriebsbereit' ? 'ok' : 'bad'}">${esc(m.status)}</span></td></tr>`)))}
        ${box('Abwesenheiten', tbl(['von', 'bis', 'Grund'], d.absences.map((a) => `<tr><td>${esc(fdl(a.date_from))}</td><td>${esc(fdl(a.date_to))}</td><td>${esc(a.reason)}</td></tr>`), 'keine'))}
      </div>
      ${box('Einsätze laut aktuellem Plan', entriesTbl(d.entries, { employee: false }))}`;
  },
  async aufgabe(d) {
    const t = d.task;
    const actions = t.status === 'offen' ? `<button class="small primary" data-task-done="${t.id}">Erledigt</button> ${assignBtn(t)}` : `<button class="small" data-task-open="${t.id}">Wieder öffnen</button>`;
    return `${backbar(`Aufgaben › #${t.id}`)}
      ${head('Aufgabe', linkify(t.title), `<span class="chip ${QCLASS[t.quadrant]}">${esc(QLABEL[t.quadrant])}</span>${t.critical ? ' <span class="chip bad">kritisch</span>' : ''} <span class="chip">${esc(t.status)}</span>`, actions)}
      <div class="grid cols-2">
        ${box('Details', kvs([['Beschreibung', linkify(t.description || '–')], ['Frist', t.status === 'offen' ? due(t.deadline) : (t.deadline ? esc(fdl(t.deadline)) : 'keine')], ['Zuständig', assignee(t) || '<span class="muted">niemand</span>'], ['Bereich', esc(t.department)], ['Priorität', `${t.score} von 100`],
          ['Einordnung', `<a class="lk" href="#aufgaben/${t.quadrant}">${esc(QLABEL[t.quadrant])}</a> <span class="muted small">(${esc(d.quadrant?.hint || '')})</span>`], ['Angelegt', esc(t.created_at || '')],
          t.status === 'erledigt' ? ['Erledigt', `${esc(t.done_by || '')} ${esc(t.done_at || '')}`] : null]))}
        ${box('Auslöser', d.mail ? kvs([['Mail', `<a class="lk" href="#postfach/${d.mail.id}">${esc(d.mail.subject)}</a>`], ['Von', esc(d.mail.from_addr)], ['Eingang', esc(d.mail.received_at)], ['Zusammenfassung', linkify(d.mail.summary || '')]]) : '<div class="empty">vom System erzeugt (z. B. aus einem angenommenen Vorschlag)</div>')}
      </div>`;
  },
  async vorschlag(d) {
    const s = d.suggestion;
    const actions = s.status === 'offen' ? `<button class="small primary" data-sug-accept="${s.id}">Annehmen</button> ${editableFields(s).length ? `<button class="small" data-sug-edit="${s.id}">Anpassen</button> ` : ''}<button class="small" data-sug-reject="${s.id}">Ablehnen</button>` : '';
    return `${backbar(`Entscheidungen › #${s.id}`)}
      ${head(`Vorschlag: ${SUGTYPE[s.type] || s.type}`, linkify(s.title), `<span class="chip ${s.status === 'offen' ? 'warn' : s.status === 'angenommen' ? 'ok' : ''}">${esc(s.status)}</span>${s.action?.requires_approval ? ' <span class="chip warn">Kundenfreigabe nötig</span>' : ''}`, actions)}
      <div class="grid cols-2">
        ${box('Begründung und Wirkung', `<p style="white-space:pre-wrap">${linkify(s.detail)}</p>${s.status === 'offen' ? sugEditForm(s) : ''}${kvs([['Erstellt', esc(s.created_at)], s.decided_at ? ['Entschieden', `${esc(s.decided_by || '')} ${esc(s.decided_at)}`] : null])}`)}
        ${box('Auslöser', d.mail ? kvs([['Mail', `<a class="lk" href="#postfach/${d.mail.id}">${esc(d.mail.subject)}</a>`], ['Von', esc(d.mail.from_addr)], ['Zusammenfassung', linkify(d.mail.summary || '')]]) : '<div class="empty">Ergebnis einer Neuplanung</div>')}
      </div>
      ${d.orders.length ? box('Betroffene Aufträge', ordersTbl(d.orders)) : ''}
      ${d.history.length ? box('Verlauf', histTbl(d.history)) : ''}`;
  },
};

async function renderDetail() {
  // "auftrag/KA-1001/kunde" öffnet den Auftrag und springt zum Entwurf der Kundennachricht
  const [key, anchor] = state.sub.split('/');
  const d = await api(`/api/detail/${state.tab}/${enc(key)}`);
  $view.innerHTML = `<div class="grid detail">${await DETAIL[state.tab](d)}</div>`;
  if (anchor === 'kunde') { state.keepScroll = true; setTimeout(() => { document.getElementById('kundennachricht')?.scrollIntoView({ block: 'start' }); state.keepScroll = false; }, 30); }
}

// ---------- Team (nur Admin) ----------
const ROLE_HINT = { admin: 'alles, dazu Konten, Einstellungen, Absender-Zuordnung, Demo zurücksetzen', planer: 'Vorschläge entscheiden, Aufgaben abhaken, ERP pflegen, Mails einspielen', leser: 'alles ansehen, Assistent fragen, Feedback geben' };

function randomPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const a = new Uint32Array(14);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => chars[x % chars.length]).join('');
}

async function renderTeam() {
  if (!can('admin')) { $view.innerHTML = '<section class="panel"><h2>Team</h2><p>Nur für Administratoren.</p></section>'; return; }
  const { users, roles } = await api('/api/users');
  const roleSel = (id, cur) => `<select id="role-${id}">${Object.entries(roles).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
  $view.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h2>Team (${users.filter((u) => u.active).length} aktive Konten)</h2><span class="muted small">Jede Person bekommt ein eigenes Konto. Im Protokoll steht dann, wer was entschieden hat.</span></div>
      <div class="table-wrap"><table>
        <tr><th>Name</th><th>Benutzername</th><th>Rolle</th><th>Status</th><th>Letzte Anmeldung</th><th></th></tr>
        ${users.map((u) => `<tr class="${u.active ? '' : 'done'}">
          <td><b>${esc(u.display_name)}</b>${u.id === state.me.id ? ' <span class="chip">du</span>' : ''}</td>
          <td class="small">${esc(u.username)}</td>
          <td>${roleSel(u.id, u.role)} <button class="small" data-user-role="${u.id}">Speichern</button></td>
          <td>${u.active ? (u.online ? '<span class="chip ok"><span class="dot-online"></span>online</span>' : '<span class="chip">aktiv</span>') : '<span class="chip bad">deaktiviert</span>'}</td>
          <td class="small">${esc(u.last_login || 'noch nie')}</td>
          <td style="white-space:nowrap">
            <button class="small" data-user-pw="${u.id}" data-name="${esc(u.username)}">Neues Passwort</button>
            <button class="small" data-user-active="${u.id}" data-value="${u.active ? 0 : 1}">${u.active ? 'Deaktivieren' : 'Aktivieren'}</button>
            <button class="small danger" data-user-del="${u.id}" data-name="${esc(u.username)}">Löschen</button>
          </td></tr>`).join('')}
      </table></div>
    </section>
    <section class="panel" style="margin-top:16px">
      <h2>Neues Konto</h2>
      <div class="form-row">
        <div><label>Name (Anzeige)</label><input id="nu-display" placeholder="z. B. Anna Beispiel"></div>
        <div><label>Benutzername</label><input id="nu-name" placeholder="z. B. anna" autocapitalize="none"></div>
        <div><label>Rolle</label><select id="nu-role">${Object.entries(roles).map(([k, v]) => `<option value="${k}" ${k === 'planer' ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
        <div><label>Startpasswort (mind. 10 Zeichen)</label><input id="nu-pw" value="${randomPassword()}" style="font-family:monospace"></div>
        <div><button class="primary" data-new-user>Anlegen</button></div>
      </div>
      <p class="muted small">Das Startpasswort persönlich oder telefonisch weitergeben, nicht per Mail. Die Person ändert es danach selbst unter „Passwort ändern“.</p>
      <h3 style="margin-top:12px">Rollen</h3>
      <ul class="small">${Object.entries(roles).map(([k, v]) => `<li><b>${esc(v)}</b>: ${esc(ROLE_HINT[k])}</li>`).join('')}</ul>
    </section>`;
}

function renderKonto() {
  if (state.me?.local) { $view.innerHTML = '<section class="panel"><h2>Mein Konto</h2><p>Einzelbetrieb ohne Konten. Für den Teambetrieb DASHBOARD_PASSWORD setzen (siehe docs/08-Teambetrieb.md).</p></section>'; return; }
  $view.innerHTML = `<section class="panel" style="max-width:480px">
    <h2>Passwort ändern</h2>
    <p class="muted small">Angemeldet als <b>${esc(state.me.name)}</b> (${esc(state.me.username)}, ${esc(state.me.role_label)}). Nach der Änderung werden andere Geräte abgemeldet.</p>
    <div style="display:grid;gap:6px">
      <label class="small muted">Bisheriges Passwort</label><input id="pw-old" type="password" autocomplete="current-password">
      <label class="small muted">Neues Passwort (mind. 10 Zeichen)</label><input id="pw-new" type="password" autocomplete="new-password">
      <label class="small muted">Neues Passwort wiederholen</label><input id="pw-new2" type="password" autocomplete="new-password">
      <div><button class="primary" data-save-pw>Speichern</button></div>
    </div></section>`;
}

// ---------- Navigation ----------
const RENDER = { cockpit: renderCockpit, postfach: renderPostfach, aufgaben: renderAufgaben, planung: renderPlanung, assistent: renderAssistent, erp: renderErp, monitoring: renderMonitoring, protokoll: renderProtokoll, projekt: renderProjekt, team: renderTeam, konto: renderKonto,
  auftraege: renderAuftraegeListe, bestellungen: renderBestellungenListe, entscheidungen: renderEntscheidungen,
  ...Object.fromEntries(['auftrag', 'bestellung', 'artikel', 'maschine', 'material', 'kunde', 'lieferant', 'mitarbeiter', 'aufgabe', 'vorschlag'].map((k) => [k, renderDetail])) };
// Detailseiten markieren den passenden Hauptreiter
const PARENT_TAB = { auftraege: 'planung', auftrag: 'planung', bestellungen: 'erp', bestellung: 'erp', artikel: 'erp', maschine: 'erp', material: 'erp', kunde: 'erp', lieferant: 'erp', mitarbeiter: 'erp', aufgabe: 'aufgaben', vorschlag: 'cockpit', entscheidungen: 'cockpit' };

async function render() {
  const [tab, ...rest] = (location.hash.slice(1) || 'cockpit').split('/');
  const sub = rest.length ? decodeURIComponent(rest.join('/')) : '';
  const changedPage = state.tab !== tab || state.sub !== sub;
  state.tab = RENDER[tab] ? tab : 'cockpit';
  state.sub = sub;
  if (state.tab === 'postfach' && /^\d+$/.test(sub)) state.mailId = Number(sub);
  if (state.tab === 'erp' && ERP_TABS[sub]) state.erpTab = sub;
  const navTab = PARENT_TAB[state.tab] || state.tab;
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === navTab));
  // "Mehr" hervorheben, wenn die aktive Seite darin liegt, und das Menü nach einem Klick schließen
  document.querySelector('[data-more-toggle]')?.classList.toggle('active', !!document.querySelector(`#more-menu a[data-tab="${navTab}"]`));
  document.getElementById('more')?.classList.remove('open');
  state.dirty = false;
  document.getElementById('live').classList.remove('show');
  try {
    await RENDER[state.tab]();
    if (TB) tbPageHead();
    if (changedPage && !state.keepScroll) window.scrollTo(0, 0);
  } catch (e) {
    $view.innerHTML = `<section class="panel"><h2>Fehler</h2><p>${esc(e.message)}</p></section>`;
  }
}

async function act(fn, okMsg) {
  try {
    const r = await fn();
    toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
    await loadLookup();
    await Promise.all([render(), loadStatus()]);
    await checkChanges({ sync: true }); // eigene Änderung nicht als „Kollegen haben etwas geändert“ melden
  } catch (e) {
    toast(`Fehler: ${e.message}`);
  }
}

document.addEventListener('click', async (ev) => {
  if (ev.target.closest('[data-more-toggle]')) { document.getElementById('more').classList.toggle('open'); return; }
  if (!ev.target.closest('#more')) document.getElementById('more')?.classList.remove('open');
  const menu = document.getElementById('usermenu');
  if (!ev.target.closest('#usermenu, [data-usermenu]')) menu.classList.remove('show');
  if (ev.target.closest('[data-usermenu]')) { menu.classList.toggle('show'); return; }
  if (ev.target.closest('[data-close-menu]')) { menu.classList.remove('show'); return; }
  // Ganze Tabellenzeile anklickbar (wie im ERP), außer auf Knöpfen, Links und Eingabefeldern
  const row = ev.target.closest('tr[data-href]');
  if (row && !ev.target.closest('a, button, input, select, textarea, label')) { location.hash = row.dataset.href; return; }
  const el = ev.target.closest('button, .mail-row');
  if (!el) return;
  const d = el.dataset;
  if ('back' in d) { if (history.length > 1) history.back(); else location.hash = 'cockpit'; return; }
  if (d.orderBoost) return act(() => api(`/api/erp/customer_orders/${d.orderBoost}`, { method: 'PATCH', body: { priority_boost: d.value === '1' } }), (r) => `Vorrang ${d.value === '1' ? 'gesetzt' : 'aufgehoben'}. ${planText(r.plan)}`);
  if ('liveReload' in d) { const y = window.scrollY; await Promise.all([render(), loadStatus()]); window.scrollTo(0, y); return; }
  if ('logout' in d) {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    location.href = '/login.html';
    return;
  }
  if ('savePw' in d) {
    const nw = document.getElementById('pw-new').value;
    if (nw !== document.getElementById('pw-new2').value) return toast('Die neuen Passwörter stimmen nicht überein');
    return act(async () => {
      const r = await api('/api/me/password', { method: 'POST', body: { old_password: document.getElementById('pw-old').value, new_password: nw } });
      location.hash = 'cockpit';
      return r;
    }, 'Passwort geändert');
  }
  if ('newUser' in d) {
    const pw = document.getElementById('nu-pw').value;
    const username = document.getElementById('nu-name').value;
    return act(async () => {
      const u = await api('/api/users', { method: 'POST', body: { username, display_name: document.getElementById('nu-display').value, role: document.getElementById('nu-role').value, password: pw } });
      alert(`Konto angelegt.\n\nAdresse: ${location.origin}\nBenutzername: ${u.username}\nStartpasswort: ${pw}\n\nBitte persönlich weitergeben.`);
      return u;
    }, 'Konto angelegt');
  }
  if (d.userRole) return act(() => api(`/api/users/${d.userRole}`, { method: 'PATCH', body: { role: document.getElementById(`role-${d.userRole}`).value } }), 'Rolle gespeichert');
  if (d.userActive) return act(() => api(`/api/users/${d.userActive}`, { method: 'PATCH', body: { active: d.value === '1' } }), d.value === '1' ? 'Konto aktiviert' : 'Konto deaktiviert und abgemeldet');
  if (d.userPw) {
    const pw = randomPassword();
    if (!confirm(`Neues Passwort für ${d.name} setzen? Die Person wird überall abgemeldet.`)) return;
    return act(async () => {
      const r = await api(`/api/users/${d.userPw}`, { method: 'PATCH', body: { password: pw } });
      alert(`Neues Passwort für ${d.name}:\n\n${pw}\n\nBitte persönlich weitergeben.`);
      return r;
    }, 'Passwort neu gesetzt');
  }
  if (d.userDel) {
    if (!confirm(`Konto ${d.name} endgültig löschen? (Einträge im Protokoll bleiben erhalten.)`)) return;
    return act(() => api(`/api/users/${d.userDel}`, { method: 'DELETE' }), 'Konto gelöscht');
  }
  if (d.mail) { location.hash = `postfach/${d.mail}`; return; }
  if (d.taskDone) return act(() => api(`/api/tasks/${d.taskDone}`, { method: 'PATCH', body: { status: 'erledigt' } }), 'Aufgabe erledigt');
  if (d.taskAssign) return act(() => api(`/api/tasks/${d.taskAssign}`, { method: 'PATCH', body: { assign: d.value === '1' } }), d.value === '1' ? 'Aufgabe übernommen' : 'Aufgabe abgegeben');
  if (d.taskOpen) return act(() => api(`/api/tasks/${d.taskOpen}`, { method: 'PATCH', body: { status: 'offen' } }), 'Aufgabe wieder geöffnet');
  if (d.taskfilter) { location.hash = `aufgaben/${d.taskfilter}`; return; }
  if ('knCopy' in d) {
    const text = document.getElementById('kn-body').value;
    try { await navigator.clipboard.writeText(text); toast('Text kopiert. Betreff und Empfänger stehen darüber.'); }
    catch { document.getElementById('kn-body').select(); document.execCommand('copy'); toast('Text markiert und kopiert'); }
    return;
  }
  if ('knMailto' in d) {
    location.href = `mailto:${encodeURIComponent(document.getElementById('kn-to').value)}?subject=${encodeURIComponent(document.getElementById('kn-subject').value)}&body=${encodeURIComponent(document.getElementById('kn-body').value)}`;
    return;
  }
  if (d.knReset) { state.dirty = false; return render(); }
  if (d.knSent) {
    if (!confirm('Hast du die Nachricht wirklich an den Kunden verschickt? Der Assistent vermerkt das dann mit deinem Namen und der aktuellen Uhrzeit.')) return;
    return act(() => api(`/api/kundennachricht/${enc(d.knSent)}`, { method: 'POST', body: { subject: document.getElementById('kn-subject').value, body: document.getElementById('kn-body').value } }), 'Vermerkt: Kunde ist informiert');
  }
  if (d.sugEdit) { const f = document.getElementById(`sug-edit-${d.sugEdit}`); if (f) { f.hidden = !f.hidden; state.dirty = !f.hidden; } return; }
  if (d.sugSim || d.sugAcceptEdit) {
    const id = d.sugSim || d.sugAcceptEdit;
    const changes = Object.fromEntries([...document.querySelectorAll(`#sug-edit-${id} [data-sug-field]`)].map((i) => [i.dataset.sugField, i.type === 'number' ? Number(i.value) : i.value]));
    if (d.sugSim) {
      const out = document.getElementById(`sug-sim-${id}`);
      try { const r = await api(`/api/suggestions/${id}/simulate`, { method: 'POST', body: { changes } }); out.className = `sim-result small ${r.ok ? 'ok' : 'warn'}`; out.innerHTML = linkify(r.text); }
      catch (e) { out.className = 'sim-result small bad'; out.textContent = e.message; }
      return;
    }
    el.disabled = true;
    return act(() => api(`/api/suggestions/${id}/accept`, { method: 'POST', body: { changes } }), (r) => `Mit deinen Werten angenommen. ${planText(r.plan)}`);
  }
  if ('orderEdit' in d) { const f = document.getElementById('order-edit'); f.hidden = !f.hidden; state.dirty = !f.hidden; return; }
  if (d.orderSim || d.orderSave) {
    const body = { qty: Number(document.getElementById('oe-qty').value), due_date: document.getElementById('oe-due').value };
    if (d.orderSim) {
      const out = document.getElementById('order-sim');
      try { const r = await api(`/api/erp/customer_orders/${d.orderSim}/simulate`, { method: 'POST', body }); out.className = `sim-result small ${r.ok ? 'ok' : 'warn'}`; out.innerHTML = linkify(r.text); }
      catch (e) { out.className = 'sim-result small bad'; out.textContent = e.message; }
      return;
    }
    el.disabled = true;
    return act(() => api(`/api/erp/customer_orders/${d.orderSave}`, { method: 'PATCH', body }), (r) => `Auftrag geändert. ${planText(r.plan)}`);
  }
  if (d.sugAccept) { el.disabled = true; return act(() => api(`/api/suggestions/${d.sugAccept}/accept`, { method: 'POST' }), (r) => `Angenommen. ${planText(r.plan)}`); }
  if (d.sugReject) return act(() => api(`/api/suggestions/${d.sugReject}/reject`, { method: 'POST' }), 'Vorschlag abgelehnt');
  if (d.reanalyze) { el.disabled = true; el.textContent = 'Analysiere …'; return act(() => api(`/api/emails/${d.reanalyze}/reanalyze`, { method: 'POST' }), 'Mail neu analysiert'); }
  if ('compose' in d) return renderCompose();
  if (d.feedback) {
    let note = '';
    if (d.value === 'falsch') note = prompt('Was war falsch? (optional, hilft bei der Verbesserung)') || '';
    return act(() => api(`/api/emails/${d.feedback}/feedback`, { method: 'POST', body: { feedback: d.value, note } }), 'Danke, Feedback gespeichert');
  }
  if ('askSend' in d) return sendQuestion();
  if (d.askExample) { document.getElementById('ask-q').value = d.askExample; return sendQuestion(); }
  if ('askClear' in d) {
    await api(`/api/assistant/${sessionId()}`, { method: 'DELETE' });
    return render();
  }
  if ('runEval' in d) {
    el.disabled = true;
    el.textContent = 'Läuft …';
    return act(() => api('/api/eval/run', { method: 'POST', body: { mode: document.getElementById('eval-mode').value } }), (r) => `Evaluation: ${r.summary.bestanden} von ${r.summary.total} bestanden`);
  }
  if ('newAlias' in d) return act(() => api('/api/erp/sender_aliases', { method: 'POST', body: { address: document.getElementById('al-addr').value, kind: document.getElementById('al-kind').value.split(':')[0], ref_id: Number(document.getElementById('al-kind').value.split(':')[1] || 0), note: document.getElementById('al-note').value } }), 'Zuordnung gespeichert');
  if (d.delAlias) return act(() => api(`/api/erp/sender_aliases/${d.delAlias}`, { method: 'DELETE' }), 'Zuordnung gelöscht');
  if ('resetBreakers' in d) return act(() => api('/api/settings', { method: 'PUT', body: { reset_breakers: true } }), 'Circuit Breaker zurückgesetzt');
  if (d.tpl !== undefined && document.getElementById('sa-alias')) {
    const cur = Number(document.getElementById('sa-alias').value);
    const kind = (await api('/api/postfach/absender')).find((o) => o.id === cur)?.kind;
    const t = (mailTemplates()[kind] || [])[Number(d.tpl)];
    if (t) { document.getElementById('sa-subj').value = t[1]; document.getElementById('sa-body').value = t[2]; }
    return;
  }
  if ('sendAs' in d) {
    const body = { alias_id: Number(document.getElementById('sa-alias').value), subject: document.getElementById('sa-subj').value, body: document.getElementById('sa-body').value };
    el.disabled = true;
    return act(async () => { const r = await api('/api/postfach/senden', { method: 'POST', body }); state.sendSubj = ''; state.sendBody = ''; return r; },
      (r) => `Mail als ${r.name} über Gmail verschickt. Sie erscheint in etwa einer Minute im Eingang.`);
  }
  if ('sendCompose' in d) {
    el.disabled = true;
    return act(async () => {
      const r = await api('/api/emails', { method: 'POST', body: { from: document.getElementById('c-from').value, subject: document.getElementById('c-subj').value, body: document.getElementById('c-body').value } });
      state.mailId = r.id;
      return r;
    }, 'Mail eingelesen und analysiert');
  }
  if ('replan' in d) return act(() => api('/api/plan/run', { method: 'POST' }), (r) => `${planText(r.summary)}, ${r.created} neue Vorschläge`);
  if (d.erptab) { location.hash = `erp/${d.erptab}`; return; }
  if (d.scenario) {
    el.disabled = true;
    el.textContent = 'Wird verarbeitet …';
    return act(async () => {
      const r = await api(`/api/scenarios/${d.scenario}`, { method: 'POST' });
      state.mailId = r.id;
      location.hash = `postfach/${r.id}`; // direkt zum Ablauf dieser Mail
      return r;
    }, (r) => `Mail #${r.id} verarbeitet (${r.analysis?.category || ''}). ${planText(r.reaction?.plan)}`);
  }
  if (d.saveStock) return act(() => api(`/api/erp/materials/${d.saveStock}`, { method: 'PATCH', body: { stock: Number(document.getElementById(`stock-${d.saveStock}`).value) } }), (r) => `Bestand gespeichert. ${planText(r.plan)}`);
  if (d.saveEta) return act(() => api(`/api/erp/purchase_orders/${d.saveEta}`, { method: 'PATCH', body: { eta: document.getElementById(`eta-${d.saveEta}`).value } }), (r) => `Termin gespeichert. ${planText(r.plan)}`);
  if (d.delivered) return act(() => api(`/api/erp/purchase_orders/${d.delivered}`, { method: 'PATCH', body: { status: 'geliefert' } }), (r) => `Wareneingang gebucht. ${planText(r.plan)}`);
  if ('newPo' in d) return act(() => api('/api/erp/purchase_orders', { method: 'POST', body: { material_id: Number(document.getElementById('po-mat').value), qty: Number(document.getElementById('po-qty').value), eta: document.getElementById('po-eta').value } }), (r) => `Bestellung ${r.number} angelegt. ${planText(r.plan)}`);
  if (d.saveMachine) return act(() => api(`/api/erp/machines/${d.saveMachine}`, { method: 'PATCH', body: { status: document.getElementById(`mst-${d.saveMachine}`).value, down_until: document.getElementById(`mdu-${d.saveMachine}`).value || null } }), (r) => `Maschine gespeichert. ${planText(r.plan)}`);
  if ('newAbs' in d) return act(() => api('/api/erp/absences', { method: 'POST', body: { employee_id: Number(document.getElementById('ab-emp').value), date_from: document.getElementById('ab-from').value, date_to: document.getElementById('ab-to').value, reason: document.getElementById('ab-reason').value } }), (r) => `Abwesenheit eingetragen. ${planText(r.plan)}`);
  if (d.delAbs) return act(() => api(`/api/erp/absences/${d.delAbs}`, { method: 'DELETE' }), (r) => `Abwesenheit gelöscht. ${planText(r.plan)}`);
  if (d.orderDone) return act(() => api(`/api/erp/customer_orders/${d.orderDone}`, { method: 'PATCH', body: { status: 'fertig' } }), (r) => `Auftrag fertig gemeldet. ${planText(r.plan)}`);
  if ('newOrder' in d) return act(() => api('/api/erp/customer_orders', { method: 'POST', body: { product_id: Number(document.getElementById('no-prod').value), qty: Number(document.getElementById('no-qty').value), due_date: document.getElementById('no-due').value } }), (r) => `Auftrag ${r.number} angelegt. ${planText(r.plan)}`);
  if ('saveSettings' in d) return act(() => api('/api/settings', { method: 'PUT', body: { ai_mode: document.getElementById('set-mode').value, auto_apply_facts: document.getElementById('set-auto').value === '1', sanitize_pii: document.getElementById('set-pii').value === '1', confidence_threshold: Number(document.getElementById('set-conf').value), daily_budget_usd: Number(document.getElementById('set-budget').value), reply_address: document.getElementById('set-reply').value } }), 'Einstellungen gespeichert');
  if ('reset' in d) {
    if (!confirm('Demo wirklich zurücksetzen? Alle Mails, Aufgaben und Änderungen gehen verloren. Konten, Einstellungen und Absender-Zuordnungen bleiben erhalten.')) return;
    el.disabled = true;
    return act(async () => { const r = await api('/api/reset', { method: 'POST' }); state.mailId = null; return r; }, 'Demo zurückgesetzt');
  }
});

window.addEventListener('hashchange', render);
// Halb ausgefüllte Formulare merken, damit die Live-Aktualisierung sie nicht überschreibt
document.addEventListener('input', (ev) => { if (ev.target.closest('#view') && ev.target.id !== 'task-dept') state.dirty = true; });
document.addEventListener('change', (ev) => {
  if (ev.target.id === 'task-dept') { state.taskDept = ev.target.value; render(); }
  if (ev.target.id === 'sa-alias') { state.sendAlias = Number(ev.target.value); state.sendSubj = document.getElementById('sa-subj')?.value; state.sendBody = document.getElementById('sa-body')?.value; render(); }
});
(async () => {
  try { await loadMe(); } catch { /* api() leitet bei 401 zur Anmeldung um */ return; }
  await Promise.all([loadLookup(), loadStatus()]);
  await render();
  checkChanges({ sync: true });
  setInterval(() => { if (document.visibilityState === 'visible') checkChanges(); }, 5000);
})();

// Symbole in der Hauptnavigation (Lucide, lokal)
document.querySelectorAll('[data-ico]').forEach((el) => el.insertAdjacentHTML('afterbegin', ic(el.dataset.ico)));
