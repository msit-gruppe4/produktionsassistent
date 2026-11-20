// Produktionsplanung: begrenzte Kapazität (Maschinen, Schichten, Personal) und Materialverfügbarkeit.
// Heuristik: Aufträge werden nach Dringlichkeit sortiert und nacheinander in die frühesten freien
// Schichten der passenden Maschine eingeplant (Greedy-Verfahren). Das ist nachvollziehbar und schnell,
// aber kein mathematisches Optimum (siehe README, Grenzen).
import { all, get, insert, run, update, transaction } from '../db.js';
import { today, addWorkdays, workdaysBetween, nowTimestamp, formatDe } from '../dates.js';

export const SHIFTS = ['F', 'S'];
export const SHIFT_LABEL = { F: 'Früh 06–14', S: 'Spät 14–22' };
export const SHIFT_MINUTES = 450; // 8 h minus 30 min Pause
export const HORIZON_DAYS = 20; // Arbeitstage

const PRIO_RANK = { A: 0, B: 1, C: 2 };

// Lädt alle planungsrelevanten Daten aus dem ERP (Datenbank).
export function loadPlanningData() {
  return {
    orders: all(`SELECT o.*, c.name AS customer_name, c.code AS customer_code, c.priority AS customer_priority,
                        p.code AS product_code, p.name AS product_name, p.machine_type, p.cycle_min, p.setup_min
                 FROM customer_orders o JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id
                 WHERE o.status != 'fertig'`),
    bom: all('SELECT * FROM bom'),
    materials: all('SELECT * FROM materials'),
    purchaseOrders: all("SELECT * FROM purchase_orders WHERE status != 'geliefert'"),
    machines: all('SELECT * FROM machines'),
    employees: all('SELECT * FROM employees'),
    absences: all('SELECT * FROM absences'),
    overrides: all('SELECT * FROM order_material_overrides'),
  };
}

// Reine Berechnung ohne Datenbankzugriff, damit sich "Was-wäre-wenn"-Varianten simulieren lassen.
export function computePlan(data, opts = {}) {
  const start = addWorkdays(opts.startDate || today(), 0);
  const H = opts.horizon || HORIZON_DAYS;
  const days = Array.from({ length: H }, (_, i) => addWorkdays(start, i));
  const dayIndex = (iso) => {
    // Index des ersten Planungstags >= iso; null, wenn außerhalb des Horizonts
    if (!iso) return null;
    if (iso <= days[0]) return 0;
    const i = days.findIndex((d) => d >= iso);
    return i === -1 ? null : i;
  };

  // ---------- Material: Bestand + Zugänge - Verbrauch je Tag ----------
  const matById = new Map(data.materials.map((m) => [m.id, m]));
  const arrivals = new Map(data.materials.map((m) => [m.id, new Array(H).fill(0)]));
  const alloc = new Map(data.materials.map((m) => [m.id, new Array(H).fill(0)]));
  for (const po of data.purchaseOrders) {
    const i = dayIndex(po.eta);
    if (i !== null && arrivals.has(po.material_id)) arrivals.get(po.material_id)[i] += po.qty;
  }
  function balances(matId) {
    const m = matById.get(matId);
    const arr = arrivals.get(matId);
    const al = alloc.get(matId);
    const out = new Array(H);
    let b = m.stock;
    for (let d = 0; d < H; d++) {
      b += arr[d] - al[d];
      out[d] = b;
    }
    return out;
  }
  // Frühester Tag, ab dem req verfügbar ist, ohne spätere Reservierungen zu gefährden
  function earliestMaterialDay(matId, req) {
    const b = balances(matId);
    const suffixMin = new Array(H);
    let mn = Infinity;
    for (let d = H - 1; d >= 0; d--) {
      mn = Math.min(mn, b[d]);
      suffixMin[d] = mn;
    }
    for (let d = 0; d < H; d++) if (suffixMin[d] >= req - 1e-9) return d;
    return null;
  }
  function freeQty(matId, d = 0) {
    const b = balances(matId);
    let mn = Infinity;
    for (let i = d; i < H; i++) mn = Math.min(mn, b[i]);
    return Math.max(0, mn);
  }

  // ---------- Maschinen ----------
  const machineAvailable = (mc, d) => {
    if (mc.status === 'betriebsbereit') return true;
    if (!mc.down_until) return false; // Störung ohne bekanntes Ende
    return days[d] > mc.down_until;
  };
  const used = new Map(data.machines.map((mc) => [mc.id, Array.from({ length: H }, () => ({ F: 0, S: 0 }))]));

  // ---------- Personal: je Schicht eine Zuordnung Maschine -> Mitarbeiter (bipartites Matching) ----------
  const absent = (emp, iso) => data.absences.some((a) => a.employee_id === emp.id && a.date_from <= iso && a.date_to >= iso);
  const machineById = new Map(data.machines.map((mc) => [mc.id, mc]));
  const slots = new Map(); // key d|s -> { m2e: Map, e2m: Map }
  function slot(d, s) {
    const key = `${d}|${s}`;
    if (!slots.has(key)) slots.set(key, { m2e: new Map(), e2m: new Map() });
    return slots.get(key);
  }
  function candidates(d, s, machineId) {
    const type = machineById.get(machineId).type;
    return data.employees
      .filter((e) => e.shift === s && e.qualifications.split(',').map((q) => q.trim()).includes(type) && !absent(e, days[d]))
      .sort((a, b) => a.qualifications.split(',').length - b.qualifications.split(',').length);
  }
  // Kuhn-Algorithmus: versucht der Maschine einen Bediener zu geben, ggf. durch Umsetzen anderer
  function augment(d, s, machineId, m2e, e2m, visited) {
    for (const e of candidates(d, s, machineId)) {
      if (visited.has(e.id)) continue;
      visited.add(e.id);
      const other = e2m.get(e.id);
      if (other === undefined || augment(d, s, other, m2e, e2m, visited)) {
        m2e.set(machineId, e.id);
        e2m.set(e.id, machineId);
        return true;
      }
    }
    return false;
  }
  function hasOperator(d, s, machineId, commit) {
    const sl = slot(d, s);
    if (sl.m2e.has(machineId)) return true;
    const m2e = new Map(sl.m2e);
    const e2m = new Map(sl.e2m);
    const ok = augment(d, s, machineId, m2e, e2m, new Set());
    if (ok && commit) {
      sl.m2e = m2e;
      sl.e2m = e2m;
    }
    return ok;
  }

  // ---------- Reihenfolge der Aufträge ----------
  const orders = [...data.orders].sort(
    (a, b) =>
      (b.priority_boost || 0) - (a.priority_boost || 0) ||
      a.due_date.localeCompare(b.due_date) ||
      (PRIO_RANK[a.customer_priority] ?? 3) - (PRIO_RANK[b.customer_priority] ?? 3) ||
      a.number.localeCompare(b.number),
  );

  const entries = [];
  const results = [];

  for (const o of orders) {
    const minutesTotal = o.setup_min + o.qty * o.cycle_min;
    const res = {
      order_id: o.id, number: o.number, customer: o.customer_name, customer_priority: o.customer_priority,
      product_code: o.product_code, product_name: o.product_name, machine_type: o.machine_type, qty: o.qty,
      due_date: o.due_date, minutes: Math.round(minutesTotal), state: null, start: null, end: null,
      late_days: 0, machine_code: null, material_day: 0, materials: [], limiting_materials: [], note: '',
      priority_boost: o.priority_boost || 0,
    };

    // Materialbedarf (mit Ersatzmaterial, falls für den Auftrag freigegeben)
    const reqs = data.bom
      .filter((b) => b.product_id === o.product_id)
      .map((b) => {
        const ov = data.overrides.find((x) => x.order_id === o.id && x.material_id === b.material_id);
        const matId = ov ? ov.substitute_id : b.material_id;
        return { material_id: matId, original_material_id: b.material_id, substituted: !!ov, qty: b.qty_per_piece * o.qty };
      });
    let matDay = 0;
    let blockedByMaterial = false;
    for (const r of reqs) {
      const mat = matById.get(r.material_id);
      const d = earliestMaterialDay(r.material_id, r.qty);
      const info = { material_id: r.material_id, code: mat.code, name: mat.name, unit: mat.unit, required: Math.round(r.qty), free_now: Math.round(freeQty(r.material_id, 0)), available_day: d === null ? null : days[d], substituted: r.substituted };
      res.materials.push(info);
      if (d === null) blockedByMaterial = true;
      else matDay = Math.max(matDay, d);
    }
    res.limiting_materials = res.materials.filter((x) => x.available_day === null || (matDay > 0 && x.available_day === days[matDay])).map((x) => x.code);
    res.material_day = blockedByMaterial ? null : days[matDay];

    if (blockedByMaterial) {
      res.state = 'blockiert';
      res.note = `Material fehlt im Planungshorizont: ${res.materials.filter((x) => x.available_day === null).map((x) => `${x.code} (Bedarf ${x.required} ${x.unit}, frei ${x.free_now})`).join(', ')}`;
      results.push(res);
      continue;
    }

    // Beste Maschine: frühestes Fertigstellungsdatum
    let best = null;
    for (const mc of data.machines.filter((x) => x.type === o.machine_type)) {
      let left = minutesTotal;
      const plan = [];
      for (let d = matDay; d < H && left > 0.01; d++) {
        if (!machineAvailable(mc, d)) continue;
        for (const s of SHIFTS) {
          if (left <= 0.01) break;
          const cap = SHIFT_MINUTES - used.get(mc.id)[d][s];
          if (cap < 15) continue; // Restkapazität unter 15 min lohnt nicht
          if (!hasOperator(d, s, mc.id, false)) continue;
          const take = Math.min(cap, left);
          plan.push({ d, s, minutes: take });
          left -= take;
        }
      }
      if (left > 0.01) continue;
      const last = plan[plan.length - 1];
      const endKey = last.d * 2 + SHIFTS.indexOf(last.s);
      if (!best || endKey < best.endKey) best = { mc, plan, endKey };
    }

    if (!best) {
      res.state = 'nicht einplanbar';
      res.note = `Keine ausreichende Kapazität (Maschine ${o.machine_type} oder Personal) im Horizont von ${H} Arbeitstagen.`;
      results.push(res);
      continue;
    }

    // Einplanung festschreiben
    const productionMinutes = minutesTotal - o.setup_min;
    let qtyLeft = o.qty;
    let setupLeft = o.setup_min;
    best.plan.forEach((p, idx) => {
      hasOperator(p.d, p.s, best.mc.id, true);
      used.get(best.mc.id)[p.d][p.s] += p.minutes;
      const setupHere = Math.min(setupLeft, p.minutes);
      setupLeft -= setupHere;
      let q = idx === best.plan.length - 1 ? qtyLeft : Math.round(((p.minutes - setupHere) / productionMinutes) * o.qty);
      q = Math.min(q, qtyLeft);
      qtyLeft -= q;
      entries.push({
        order_id: o.id, number: o.number, product_code: o.product_code, machine_id: best.mc.id, machine_code: best.mc.code,
        employee_id: null, dayIdx: p.d, date: days[p.d], shift: p.s, minutes: Math.round(p.minutes), qty: q,
      });
    });
    const startDay = best.plan[0].d;
    for (const r of reqs) alloc.get(r.material_id)[startDay] += r.qty;

    const endDate = days[best.plan[best.plan.length - 1].d];
    res.start = days[startDay];
    res.end = endDate;
    res.machine_code = best.mc.code;
    if (endDate > o.due_date) {
      res.state = 'verspätet';
      res.late_days = workdaysBetween(o.due_date, endDate);
      const waits = matDay > 0 ? `wartet auf Material (${res.limiting_materials.join(', ')}) bis ${formatDe(days[matDay])}` : 'Kapazitätsengpass';
      res.note = `Fertig ${formatDe(endDate)}, ${res.late_days} Arbeitstag(e) nach Liefertermin: ${waits}.`;
    } else {
      res.state = 'pünktlich';
      res.note = matDay > 0 ? `Startet nach Materialeingang (${res.limiting_materials.join(', ')}) am ${formatDe(days[matDay])}.` : '';
    }
    results.push(res);
  }

  // Bediener erst jetzt eintragen: das Matching kann Personen beim Einplanen späterer Aufträge umgesetzt haben
  for (const e of entries) {
    e.employee_id = slot(e.dayIdx, e.shift).m2e.get(e.machine_id) ?? null;
    delete e.dayIdx;
  }

  // Auslastung je Maschine (erste 5 Tage)
  const utilization = data.machines.map((mc) => {
    const u = used.get(mc.id);
    const n = Math.min(5, H);
    let sum = 0;
    for (let d = 0; d < n; d++) sum += u[d].F + u[d].S;
    return { machine_id: mc.id, code: mc.code, name: mc.name, type: mc.type, status: mc.status, down_until: mc.down_until, utilization_5d: Math.round((sum / (n * 2 * SHIFT_MINUTES)) * 100) };
  });

  const materialFree = data.materials.map((m) => ({ material_id: m.id, code: m.code, free: Math.round(freeQty(m.id, 0)) }));

  const summary = {
    total: results.length,
    on_time: results.filter((r) => r.state === 'pünktlich').length,
    late: results.filter((r) => r.state === 'verspätet').length,
    blocked: results.filter((r) => r.state === 'blockiert' || r.state === 'nicht einplanbar').length,
  };
  return { start, days, entries, orders: results, utilization, materialFree, summary };
}

// Plant neu, speichert das Ergebnis und schreibt den Planstatus in die Kundenaufträge.
// Was hat sich gegenüber dem vorherigen Plan geändert? Für die Nachvollziehbarkeit (Mail-Ablauf, Produktionsplan).
function planChanges(data, result) {
  const before = new Map(all("SELECT id, number, plan_state, planned_end FROM customer_orders WHERE status != 'fertig'").map((o) => [o.id, o]));
  if (![...before.values()].some((o) => o.plan_state)) return []; // Erstplanung: nichts zu vergleichen
  const oldEntries = all(`SELECT pe.order_id, m.code AS machine_code, e.name AS employee_name FROM plan_entries pe
                          JOIN machines m ON m.id = pe.machine_id LEFT JOIN employees e ON e.id = pe.employee_id`);
  const empName = new Map(data.employees.map((e) => [e.id, e.name]));
  const setOf = (rows, id, key) => [...new Set(rows.filter((r) => r.order_id === id).map(key).filter(Boolean))].sort();
  const rank = (s) => (s === 'pünktlich' ? 0 : s === 'verspätet' ? 1 : 2);
  const out = [];
  for (const r of result.orders) {
    const b = before.get(r.order_id);
    if (!b || !b.plan_state) { out.push({ number: r.number, kind: r.state === 'pünktlich' ? 'neutral' : 'schlechter', text: `${r.number}: neu eingeplant, ${r.state}${r.end ? `, fertig ${formatDe(r.end)}` : ''}` }); continue; }
    const mB = setOf(oldEntries, r.order_id, (x) => x.machine_code);
    const mA = setOf(result.entries, r.order_id, (x) => x.machine_code);
    const sB = setOf(oldEntries, r.order_id, (x) => x.employee_name);
    const sA = setOf(result.entries, r.order_id, (x) => empName.get(x.employee_id));
    const endTxt = r.end && b.planned_end && r.end !== b.planned_end ? ` (fertig ${formatDe(r.end)} statt ${formatDe(b.planned_end)})` : r.end && !b.planned_end ? ` (fertig ${formatDe(r.end)})` : '';
    if (b.plan_state !== r.state) {
      out.push({ number: r.number, kind: rank(r.state) > rank(b.plan_state) ? 'schlechter' : 'besser', text: `${r.number}: ${b.plan_state} → ${r.state}${endTxt}` });
    } else if ((r.end || null) !== (b.planned_end || null)) {
      out.push({ number: r.number, kind: (r.end || '9') > (b.planned_end || '9') ? 'schlechter' : 'besser', text: `${r.number}: bleibt ${r.state}, fertig ${r.end ? formatDe(r.end) : 'offen'} statt ${b.planned_end ? formatDe(b.planned_end) : 'offen'}` });
    } else if (mA.join() !== mB.join() && mA.length) {
      out.push({ number: r.number, kind: 'neutral', text: `${r.number}: läuft jetzt auf ${mA.join(', ')} statt ${mB.join(', ') || 'nicht eingeplant'}, Termin unverändert` });
    } else if (sA.join() !== sB.join() && sA.length) {
      out.push({ number: r.number, kind: 'neutral', text: `${r.number}: Besetzung geändert (${sA.join(', ')} statt ${sB.join(', ') || 'offen'}), Termin unverändert` });
    }
  }
  // Wichtiges zuerst: Verschlechterungen, dann Verbesserungen, dann reine Umbesetzungen
  const order = { schlechter: 0, besser: 1, neutral: 2 };
  return out.sort((x, y) => order[x.kind] - order[y.kind]);
}

export function runPlanning(trigger = 'manuell', opts = {}) {
  const data = loadPlanningData();
  const result = computePlan(data, opts);
  result.summary.changes = planChanges(data, result);
  const runId = transaction(() => {
    const id = insert('plan_runs', { created_at: nowTimestamp(), trigger, start_date: result.start, summary: JSON.stringify(result.summary) });
    run('DELETE FROM plan_entries');
    for (const e of result.entries) {
      insert('plan_entries', { run_id: id, order_id: e.order_id, machine_id: e.machine_id, employee_id: e.employee_id, date: e.date, shift: e.shift, minutes: e.minutes, qty: e.qty });
    }
    for (const r of result.orders) {
      update('customer_orders', r.order_id, { plan_state: r.state, planned_start: r.start, planned_end: r.end, plan_note: r.note });
    }
    run('DELETE FROM plan_runs WHERE id NOT IN (SELECT id FROM plan_runs ORDER BY id DESC LIMIT 50)');
    return id;
  });
  return { runId, ...result };
}

export function latestPlanRun() {
  return get('SELECT * FROM plan_runs ORDER BY id DESC LIMIT 1');
}
