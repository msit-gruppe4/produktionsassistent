// MCP-Server (Model Context Protocol) über stdio: macht ERP, Planung und Firmenhandbuch für jeden
// MCP-fähigen KI-Client nutzbar (z. B. Claude Desktop oder Claude Code). Nur lesende Werkzeuge.
// Protokoll: JSON-RPC 2.0, eine Nachricht pro Zeile auf stdin/stdout. Protokollausgaben gehen nach stderr.
import readline from 'node:readline';
import { openDb, all, get } from '../db.js';
import { runTool, ERP_TOOL, KNOWLEDGE_TOOL } from '../ai/tools.js';
import { listTasks } from '../tasks.js';

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

const TOOLS = [
  { name: ERP_TOOL.name, description: ERP_TOOL.description, inputSchema: ERP_TOOL.input_schema },
  { name: KNOWLEDGE_TOOL.name, description: KNOWLEDGE_TOOL.description, inputSchema: KNOWLEDGE_TOOL.input_schema },
  {
    name: 'planungsstatus',
    description: 'Aktueller Stand der Produktionsplanung: Zusammenfassung des letzten Planungslaufs und alle Aufträge, die verspätet oder blockiert sind.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'offene_aufgaben',
    description: 'Offene Aufgaben sortiert nach Priorität (0 bis 100) mit Quadrant der Prioritätsmatrix, Frist und Bereich.',
    inputSchema: { type: 'object', properties: { anzahl: { type: 'integer', minimum: 1, maximum: 50 } }, additionalProperties: false },
  },
  {
    name: 'offene_vorschlaege',
    description: 'Offene Vorschläge des Assistenten (Ersatzmaterial, Bestellung, neuer Auftrag usw.), die auf eine menschliche Entscheidung warten.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

export function callTool(name, args = {}) {
  switch (name) {
    case 'erp_suchen':
    case 'wissen_suchen':
      return runTool(name, args);
    case 'planungsstatus': {
      const run = get('SELECT * FROM plan_runs ORDER BY id DESC LIMIT 1');
      return {
        letzter_lauf: run ? { zeit: run.created_at, anlass: run.trigger, ...JSON.parse(run.summary) } : null,
        problemauftraege: all(`SELECT o.number, c.name AS kunde, p.code AS artikel, o.qty, o.due_date, o.plan_state, o.plan_note FROM customer_orders o
                               JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id
                               WHERE o.plan_state IN ('verspätet', 'blockiert', 'nicht einplanbar') ORDER BY o.due_date`),
      };
    }
    case 'offene_aufgaben':
      return listTasks({ status: 'offen' }).slice(0, Math.min(50, Number(args.anzahl) || 10)).map((t) => ({ titel: t.title, prioritaet: t.score, quadrant: t.quadrant_label, frist: t.deadline, bereich: t.department }));
    case 'offene_vorschlaege':
      return all("SELECT id, type, title, detail FROM suggestions WHERE status = 'offen' ORDER BY id DESC");
    default:
      return { error: `Unbekanntes Werkzeug ${name}` };
  }
}

export function handle(msg) {
  const { id, method, params } = msg;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (id === undefined || id === null) return null; // Benachrichtigung, keine Antwort
  switch (method) {
    case 'initialize': {
      const v = SUPPORTED.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
      return reply({ protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'musterwerk-produktionsassistent', version: '1.0.0' }, instructions: 'Nur lesender Zugriff auf ERP, Planung und Firmenhandbuch der fiktiven Musterwerk Metall GmbH.' });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      if (!TOOLS.some((t) => t.name === params?.name)) return fail(-32602, `Unbekanntes Werkzeug: ${params?.name}`);
      try {
        const r = callTool(params.name, params.arguments || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(r, null, 1) }], isError: !!r?.error });
      } catch (err) {
        return reply({ content: [{ type: 'text', text: `Fehler: ${err.message}` }], isError: true });
      }
    }
    default:
      return fail(-32601, `Methode nicht unterstützt: ${method}`);
  }
}

// Nur starten, wenn direkt aufgerufen (nicht beim Import in Tests)
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('src/mcp/server.js')) {
  openDb();
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
      return;
    }
    const out = handle(msg);
    if (out) process.stdout.write(JSON.stringify(out) + '\n');
  });
  process.stderr.write('MCP-Server Produktionsassistent bereit (stdio)\n');
}
