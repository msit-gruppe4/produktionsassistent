// npm run reset: setzt die Datenbank auf die Demodaten zurück (Server vorher beenden).
import { openDb, resetDb } from './db.js';
import { loadStarter } from './app.js';

openDb();
resetDb();
await loadStarter();
console.log('Datenbank zurückgesetzt und Beispielmails eingelesen.');
