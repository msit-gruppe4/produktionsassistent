// Demodaten für die fiktive "Musterwerk Metall GmbH" (Umformtechnik, Zulieferer der Automobilindustrie).
// Alle Firmen, Personen und Adressen sind erfunden. Termine werden relativ zum heutigen Datum erzeugt,
// damit die Demo an jedem Tag funktioniert.
import { today, addWorkdays, addDays, nowTimestamp } from './dates.js';

export function seed(db) {
  const base = addWorkdays(today(), 0); // nächster Arbeitstag (heute, falls Werktag)
  const wd = (n) => addWorkdays(base, n);
  const ins = (table, obj) => {
    const keys = Object.keys(obj);
    return Number(
      db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
        .run(...keys.map((k) => obj[k] ?? null)).lastInsertRowid,
    );
  };

  db.exec('BEGIN');
  try {
    // Kunden
    const k = {};
    for (const c of [
      ['K1', 'AutoWerk Süd AG', 'einkauf@autowerk-sued.example', 'A'],
      ['K2', 'FahrzeugTechnik Rhein GmbH', 'disposition@fahrzeugtechnik-rhein.example', 'A'],
      ['K3', 'Nutzfahrzeuge Nord GmbH', 'beschaffung@nfz-nord.example', 'B'],
      ['K4', 'Landmaschinen Kraichgau KG', 'einkauf@lm-kraichgau.example', 'C'],
    ]) k[c[0]] = ins('customers', { code: c[0], name: c[1], email: c[2], priority: c[3] });

    // Lieferanten
    const s = {};
    for (const x of [
      ['stahl', 'Stahlhandel Oberrhein GmbH', 'auftrag@stahlhandel-oberrhein.example', 8, 0.86],
      ['alu', 'Alu-Service Baden GmbH', 'vertrieb@alu-service-baden.example', 6, 0.95],
      ['kalt', 'Kaltband Union GmbH', 'innendienst@kaltband-union.example', 10, 0.92],
      ['weber', 'Schweißtechnik Weber KG', 'shop@schweisstechnik-weber.example', 3, 0.98],
    ]) s[x[0]] = ins('suppliers', { name: x[1], email: x[2], lead_time_days: x[3], reliability: x[4] });

    // Materialien
    const m = {};
    for (const x of [
      ['DC04-15', 'Kaltband DC04, 1,5 mm', 'kg', 4200, 1500, 1.15, 'kalt'],
      ['DC05-15', 'Kaltband DC05, 1,5 mm (höherwertig)', 'kg', 1800, 500, 1.32, 'kalt'],
      ['HX340-20', 'Feinblech HX340LAD+Z, 2,0 mm, verzinkt', 'kg', 300, 1000, 1.48, 'stahl'],
      ['HX420-20', 'Feinblech HX420LAD+Z, 2,0 mm, verzinkt', 'kg', 2500, 500, 1.61, 'stahl'],
      ['S355-30', 'Blech S355MC, 3,0 mm', 'kg', 900, 800, 1.05, 'stahl'],
      ['S420-30', 'Blech S420MC, 3,0 mm', 'kg', 2600, 500, 1.19, 'stahl'],
      ['ALU-20', 'Aluminiumblech EN AW-5754 (AlMg3), 2,0 mm', 'kg', 700, 400, 3.9, 'alu'],
      ['SD-G3SI1', 'Schweißdraht G3Si1, 1,0 mm', 'kg', 250, 80, 2.4, 'weber'],
      ['SM-M8', 'Schweißmutter M8', 'Stk', 12000, 3000, 0.04, 'weber'],
    ]) m[x[0]] = ins('materials', { code: x[0], name: x[1], unit: x[2], stock: x[3], min_stock: x[4], unit_cost: x[5], supplier_id: s[x[6]] });

    // Ersatzmaterialien (laut Zeichnung bzw. nach Kundenfreigabe)
    for (const x of [
      ['DC04-15', 'DC05-15', 0, 'Zeichnung erlaubt "DC04 oder höherwertig", keine Freigabe nötig, ca. 15 % teurer.'],
      ['HX340-20', 'HX420-20', 1, 'Höhere Festigkeit, Rückfederung prüfen. Abweichungsfreigabe des Kunden erforderlich.'],
      ['S355-30', 'S420-30', 1, 'Höhere Festigkeit, Biegeradius prüfen. Abweichungsfreigabe des Kunden erforderlich.'],
    ]) ins('material_substitutes', { material_id: m[x[0]], substitute_id: m[x[1]], requires_approval: x[2], note: x[3] });

    // Bestellungen beim Lieferanten (offen)
    for (const x of [
      ['BE-4711', 'stahl', 'HX340-20', 3000, -6, 1],
      ['BE-4712', 'stahl', 'S355-30', 1500, -5, 3],
      ['BE-4713', 'alu', 'ALU-20', 2000, -4, 2],
      ['BE-4715', 'kalt', 'DC04-15', 3000, -8, 4],
      ['BE-4716', 'stahl', 'HX340-20', 2000, -2, 8],
    ]) {
      const eta = wd(x[5]);
      ins('purchase_orders', {
        number: x[0], supplier_id: s[x[1]], material_id: m[x[2]], qty: x[3],
        ordered_on: addDays(base, x[4]), eta, original_eta: eta, status: 'bestellt',
      });
    }

    // Maschinen
    for (const x of [
      ['PR-01', 'Servopresse 400 t', 'Presse'],
      ['PR-02', 'Exzenterpresse 250 t', 'Presse'],
      ['LA-01', 'Faserlaser 6 kW', 'Laser'],
      ['BI-01', 'Abkantpresse 160 t', 'Biegemaschine'],
      ['SR-01', 'Schweißroboterzelle', 'Schweißroboter'],
    ]) ins('machines', { code: x[0], name: x[1], type: x[2], status: 'betriebsbereit' });

    // Produkte (Zykluszeit in Minuten pro Stück, Rüstzeit in Minuten) und Stücklisten
    const p = {};
    for (const x of [
      ['P-100', 'Halter Sitzschiene', 'K1', 'Presse', 0.3, 45, [['DC04-15', 0.62]]],
      ['P-110', 'Verstärkung B-Säule', 'K1', 'Presse', 0.4, 60, [['DC04-15', 1.1]]],
      ['P-200', 'Querträger Batteriekasten', 'K2', 'Laser', 1.2, 30, [['HX340-20', 1.8]]],
      ['P-210', 'Abdeckblech Batteriekasten', 'K2', 'Presse', 0.5, 60, [['HX340-20', 0.9]]],
      ['P-300', 'Konsole Achsträger', 'K3', 'Laser', 1.5, 30, [['S355-30', 2.4]]],
      ['P-400', 'Hitzeschutzblech Abgasanlage', 'K1', 'Presse', 0.25, 45, [['ALU-20', 0.35]]],
      ['P-500', 'Lagerbock Mähwerk', 'K4', 'Biegemaschine', 0.8, 40, [['S355-30', 1.2]]],
      ['P-600', 'Längsträger-Baugruppe', 'K2', 'Schweißroboter', 2.5, 30, [['S420-30', 3.1], ['SD-G3SI1', 0.05], ['SM-M8', 4]]],
    ]) {
      p[x[0]] = ins('products', { code: x[0], name: x[1], customer_id: k[x[2]], machine_type: x[3], cycle_min: x[4], setup_min: x[5] });
      for (const [mat, q] of x[6]) ins('bom', { product_id: p[x[0]], material_id: m[mat], qty_per_piece: q });
    }

    // Mitarbeitende (fiktiv): Schicht F = Frühschicht, S = Spätschicht
    for (const x of [
      ['Hans Brenner', 'F', 'Presse,Biegemaschine'],
      ['Aylin Kaya', 'F', 'Presse'],
      ['Marco Totti', 'F', 'Laser,Presse'],
      ['Svetlana Roth', 'F', 'Schweißroboter,Laser'],
      ['Jonas Wolf', 'F', 'Biegemaschine,Presse'],
      ['Peter Maier', 'S', 'Presse'],
      ['Elena Vogt', 'S', 'Laser'],
      ['Tobias Hertel', 'S', 'Presse,Schweißroboter'],
      ['Lukas Seitz', 'S', 'Biegemaschine,Laser'],
    ]) ins('employees', { name: x[0], shift: x[1], qualifications: x[2] });

    // Kundenaufträge
    const created = nowTimestamp();
    for (const x of [
      ['KA-1001', 'K2', 'P-200', 900, 3],
      ['KA-1002', 'K2', 'P-210', 1500, 5],
      ['KA-1003', 'K1', 'P-100', 4000, 4],
      ['KA-1004', 'K1', 'P-400', 6000, 6],
      ['KA-1005', 'K3', 'P-300', 500, 7],
      ['KA-1006', 'K4', 'P-500', 800, 8],
      ['KA-1007', 'K2', 'P-600', 300, 6],
      ['KA-1008', 'K1', 'P-110', 2500, 9],
      ['KA-1009', 'K3', 'P-300', 400, 12],
      ['KA-1010', 'K2', 'P-200', 600, 11],
    ]) ins('customer_orders', { number: x[0], customer_id: k[x[1]], product_id: p[x[2]], qty: x[3], due_date: wd(x[4]), status: 'offen', priority_boost: 0, created_at: created });

    ins('events', { ts: created, type: 'system', source: 'Seed', message: `Demodaten angelegt (Planungsbeginn ${base}).`, payload: null });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
