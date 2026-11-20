// Startpunkt: npm start
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createServer, loadStarter } from './app.js';
import { startFolderWatcher } from './mail/folderWatcher.js';
import { imapConfigFromEnv, startImapPolling } from './mail/imap.js';
import { providerStatus } from './ai/llm.js';
import { loadKnowledge } from './ai/knowledge.js';
import { bootstrapAdmin, teamMode, userCount } from './auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3080);
const HOST = process.env.HOST || '127.0.0.1';
const INBOX_DIR = process.env.INBOX_DIR || path.join(here, '..', 'mail-eingang');

openDb();
const firstAdmin = bootstrapAdmin();
const kb = loadKnowledge();
await loadStarter();
startFolderWatcher(INBOX_DIR);
const imap = imapConfigFromEnv();
if (imap) startImapPolling(imap);

createServer().listen(PORT, HOST, async () => {
  const st = await providerStatus();
  console.log(`KI-Produktionsassistent läuft: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`KI: ${st.chosen === 'regeln' ? `regelbasiert (${st.reason})` : `${st.chosen} (${st.model})`}`);
  console.log(`Wissensbasis: ${kb.chunks.length} Abschnitte`);
  console.log(`Eingangsordner für .eml-Dateien: ${INBOX_DIR}`);
  console.log(`IMAP-Abruf: ${imap ? `${imap.user} @ ${imap.host}` : 'aus'}`);
  console.log(`n8n-Benachrichtigung: ${process.env.N8N_WEBHOOK_URL ? 'an' : 'aus'} | Teambetrieb: ${teamMode() ? `an (${userCount()} aktive Konten)` : 'aus, Einzelbetrieb ohne Anmeldung (nur lokal betreiben!)'}`);
  if (firstAdmin) console.log(`Erstes Admin-Konto "${firstAdmin}" angelegt. Weitere Konten im Reiter "Team".`);
  if (HOST === '0.0.0.0' && !teamMode()) console.warn('WARNUNG: Server ist von außen erreichbar, aber es gibt keine Konten. DASHBOARD_PASSWORD setzen!');
});
