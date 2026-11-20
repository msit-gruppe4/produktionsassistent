// Gemeinsame Test-Vorbereitung: festes Datum (Montag), Datenbank im Arbeitsspeicher.
process.env.SIM_DATE = process.env.SIM_DATE || '2026-11-09';
delete process.env.ANTHROPIC_API_KEY;

export async function freshDb() {
  const db = await import('../src/db.js');
  db.openDb(':memory:');
  db.resetDb();
  return db;
}
