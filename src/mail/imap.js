// Mail-Anschluss 2: Abruf eines echten Postfachs per IMAP (z. B. ein eigenes Test-Postfach).
// Minimaler IMAP-Client ohne Zusatzpakete: LOGIN, SELECT, UID SEARCH UNSEEN, UID FETCH, UID STORE.
// Zugangsdaten kommen nur aus Umgebungsvariablen und werden nirgends gespeichert.
import tls from 'node:tls';
import net from 'node:net';
import { parseEml } from './eml.js';
import { ingestEmail } from './pipeline.js';
import { logEvent } from '../db.js';

export function imapConfigFromEnv(env = process.env) {
  if (!env.IMAP_HOST || !env.IMAP_USER || !env.IMAP_PASSWORD) return null;
  return {
    host: env.IMAP_HOST,
    port: Number(env.IMAP_PORT || (env.IMAP_TLS === 'false' ? 143 : 993)),
    tls: env.IMAP_TLS !== 'false',
    user: env.IMAP_USER,
    password: env.IMAP_PASSWORD,
    mailbox: env.IMAP_MAILBOX || 'INBOX',
    intervalSec: Number(env.IMAP_INTERVAL_SEC || 60),
    markSeen: env.IMAP_MARK_SEEN !== 'false',
  };
}

const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

class ImapConnection {
  constructor(cfg) {
    this.cfg = cfg;
    this.buf = Buffer.alloc(0);
    this.waiters = [];
    this.tagNo = 0;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const opts = { host: this.cfg.host, port: this.cfg.port, servername: this.cfg.host };
      this.sock = this.cfg.tls ? tls.connect(opts) : net.connect(opts);
      this.sock.setTimeout(30000, () => this.sock.destroy(new Error('IMAP-Zeitüberschreitung')));
      this.sock.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this.pump(); });
      this.sock.on('error', (e) => { reject(e); this.fail(e); });
      this.sock.on('close', () => this.fail(new Error('IMAP-Verbindung geschlossen')));
      // Begrüßung abwarten
      this.waiters.push({ tag: '*', resolve: (r) => (/^\* (OK|PREAUTH)/i.test(r.lines[0] || '') ? resolve() : reject(new Error('IMAP: unerwartete Begrüßung'))), reject, lines: [], literals: [] });
    });
  }

  fail(err) {
    while (this.waiters.length) this.waiters.shift().reject(err);
  }

  // Liest vollständige Zeilen inkl. Literalen {n} aus dem Puffer
  pump() {
    while (this.waiters.length) {
      const w = this.waiters[0];
      const nl = this.buf.indexOf('\r\n');
      if (nl === -1) return;
      let line = this.buf.subarray(0, nl).toString('latin1');
      const lit = line.match(/\{(\d+)\}$/);
      if (lit) {
        const n = Number(lit[1]);
        if (this.buf.length < nl + 2 + n) return; // Literal noch nicht vollständig
        w.literals.push(this.buf.subarray(nl + 2, nl + 2 + n).toString('latin1'));
        w.lines.push(line);
        this.buf = this.buf.subarray(nl + 2 + n);
        continue;
      }
      this.buf = this.buf.subarray(nl + 2);
      w.lines.push(line);
      if (w.tag === '*' && line.startsWith('* ')) {
        this.waiters.shift();
        w.resolve(w);
      } else if (line.startsWith(`${w.tag} `)) {
        this.waiters.shift();
        if (/^\S+ OK/i.test(line)) w.resolve(w);
        else w.reject(new Error(`IMAP-Fehler: ${line.replace(/LOGIN.*/i, 'LOGIN ***')}`));
      }
    }
  }

  command(cmd) {
    const tag = `A${++this.tagNo}`;
    return new Promise((resolve, reject) => {
      this.waiters.push({ tag, resolve, reject, lines: [], literals: [] });
      this.sock.write(`${tag} ${cmd}\r\n`);
    });
  }

  close() {
    try { this.sock.end(); } catch { /* egal */ }
  }
}

// Holt ungelesene Mails und gibt sie als Liste geparster Mails zurück (mit UID).
export async function fetchUnseen(cfg, { onMail } = {}) {
  const c = new ImapConnection(cfg);
  await c.connect();
  const results = [];
  try {
    await c.command(`LOGIN ${quote(cfg.user)} ${quote(cfg.password)}`);
    await c.command(`SELECT ${quote(cfg.mailbox)}`);
    const search = await c.command('UID SEARCH UNSEEN');
    const line = search.lines.find((l) => /^\* SEARCH/i.test(l)) || '';
    const uids = line.replace(/^\* SEARCH/i, '').trim().split(/\s+/).filter(Boolean).slice(0, 50);
    for (const uid of uids) {
      const r = await c.command(`UID FETCH ${uid} (BODY.PEEK[])`);
      const raw = r.literals[0];
      if (!raw) continue;
      const mail = parseEml(raw);
      if (!mail.message_id) mail.message_id = `imap-${cfg.user}-${uid}`;
      results.push({ uid, mail });
      if (onMail) await onMail(mail);
      if (cfg.markSeen) await c.command(`UID STORE ${uid} +FLAGS (\\Seen)`);
    }
    await c.command('LOGOUT').catch(() => {});
  } finally {
    c.close();
  }
  return results;
}

export function startImapPolling(cfg) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const got = await fetchUnseen(cfg, { onMail: (m) => ingestEmail(m, 'IMAP') });
      if (got.length) logEvent('mail', 'IMAP', `${got.length} neue Mail(s) aus ${cfg.mailbox} abgerufen.`);
    } catch (err) {
      logEvent('fehler', 'IMAP', `Abruf fehlgeschlagen: ${err.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, cfg.intervalSec * 1000);
  tick();
  return () => clearInterval(timer);
}
