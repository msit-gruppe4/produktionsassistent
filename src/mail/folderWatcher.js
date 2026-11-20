// Mail-Anschluss 1: Eingangsordner. Jede .eml-Datei (z. B. aus Outlook/Thunderbird per Drag & Drop
// gespeichert) wird eingelesen, analysiert und danach nach "verarbeitet/" verschoben.
import fs from 'node:fs';
import path from 'node:path';
import { parseEml } from './eml.js';
import { ingestEmail } from './pipeline.js';
import { logEvent } from '../db.js';

export function startFolderWatcher(dir, intervalMs = 5000) {
  const done = path.join(dir, 'verarbeitet');
  fs.mkdirSync(done, { recursive: true });
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!/\.(eml|txt)$/i.test(f)) continue;
        const full = path.join(dir, f);
        try {
          const raw = fs.readFileSync(full, 'latin1');
          const mail = parseEml(raw);
          if (!mail.message_id) mail.message_id = `datei-${f}`;
          await ingestEmail(mail, 'Eingangsordner');
          fs.renameSync(full, path.join(done, `${Date.now()}_${f}`));
        } catch (err) {
          logEvent('fehler', 'Eingangsordner', `Datei ${f} konnte nicht verarbeitet werden: ${err.message}`);
          fs.renameSync(full, path.join(done, `FEHLER_${Date.now()}_${f}`));
        }
      }
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  tick();
  return () => clearInterval(timer);
}
