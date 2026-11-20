// Wissensbasis (RAG, Retrieval-Augmented Generation): Markdown-Dokumente werden an den Überschriften in
// Abschnitte (Chunks) geteilt und per BM25 durchsucht. BM25 ist eine bewährte Stichwortsuche mit Gewichtung
// seltener Wörter. Sie läuft lokal, kostet nichts und braucht kein Embedding-Modell (Grenze: Synonyme,
// deshalb ergänzt eine kleine Synonymliste typische Begriffe).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const KNOWLEDGE_DIR = process.env.KNOWLEDGE_DIR || path.join(here, '..', '..', 'knowledge');

const STOP = new Set('der die das und oder ein eine einer eines einem einen ist sind wird werden wurde zu zum zur im in am an auf aus bei mit von vom für fur über nach vor bis als auch nicht nur noch wie was wer wo wann dann wenn ob es er sie wir ihr ich du man sich dass daß den dem des so da hat haben hatte kann können darf dürfen muss müssen soll sollen gibt welche welcher welches dieser diese dieses bitte'.split(' '));

// Kleine Synonymliste gegen die "Vokabular-Lücke" (Kunde sagt anders als das Handbuch)
const SYNONYMS = {
  ersatz: ['ersatzmaterial', 'alternativ', 'abweichung'],
  alternativ: ['ersatz', 'ersatzmaterial'],
  verspätung: ['verzug', 'lieferverzug'],
  verzug: ['verspätung', 'lieferverzug'],
  krank: ['ausfall', 'vertretung', 'besetzung'],
  ausfall: ['störung', 'krank'],
  kaputt: ['störung', 'defekt'],
  defekt: ['störung'],
  reklamation: ['8d', 'beanstandung'],
  beschwerde: ['reklamation'],
  strafe: ['vertragsstrafe'],
  freigabe: ['abweichungsfreigabe', 'genehmigung'],
  genehmigung: ['freigabe'],
  samstag: ['samstagsschichten', 'sonderschicht'],
  überstunden: ['samstagsschichten', 'schichtmodell'],
  spät: ['verzug', 'lieferverzug', 'terminrisiko'],
  krankheit: ['ausfall', 'vertretung', 'besetzung'],
  vertritt: ['vertretung'],
  informieren: ['informationspflicht', 'information'],
  bescheid: ['informationspflicht', 'information'],
};

function stem(w) {
  return w.replace(/(ungen|ung|en|er|es|em|e|n|s)$/u, '').slice(0, 14);
}

export function tokenize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9äöüß\- ]+/g, ' ')
    .split(/[\s\-]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

let INDEX = null;

export function loadKnowledge(dir = KNOWLEDGE_DIR) {
  const chunks = [];
  if (!fs.existsSync(dir)) return (INDEX = { chunks, df: new Map(), avgLen: 1 });
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
    const raw = fs.readFileSync(path.join(dir, file), 'utf-8').replace(/\r\n/g, '\n');
    const title = (raw.match(/^# (.+)$/m) || [null, file])[1].trim();
    const intro = raw.split(/\n## /)[0].replace(/^# .+$/m, '').trim();
    const sections = raw.split(/\n## /).slice(1);
    if (intro) chunks.push({ id: `${file}#0`, file, title, section: 'Allgemein', text: intro });
    sections.forEach((s, i) => {
      const [head, ...rest] = s.split('\n');
      chunks.push({ id: `${file}#${i + 1}`, file, title, section: head.trim(), text: rest.join('\n').trim() });
    });
  }
  const df = new Map();
  for (const c of chunks) {
    c.tokens = tokenize(`${c.title} ${c.section} ${c.section} ${c.text}`);
    for (const t of new Set(c.tokens)) df.set(t, (df.get(t) || 0) + 1);
  }
  const avgLen = chunks.reduce((a, c) => a + c.tokens.length, 0) / Math.max(1, chunks.length);
  INDEX = { chunks, df, avgLen };
  return INDEX;
}

function expand(tokens) {
  const out = [...tokens];
  for (const t of tokens) for (const [k, syns] of Object.entries(SYNONYMS)) if (stem(k) === t) out.push(...syns.map(stem));
  return out;
}

// BM25-Suche. Rückgabe: beste Abschnitte mit Quelle und Punktzahl.
export function searchKnowledge(query, k = 3, minScore = 1.0) {
  if (!INDEX) loadKnowledge();
  const { chunks, df, avgLen } = INDEX;
  const q = expand(tokenize(query));
  const N = chunks.length;
  const k1 = 1.4;
  const b = 0.75;
  const scored = chunks.map((c) => {
    let score = 0;
    for (const t of new Set(q)) {
      // exakte Treffer zählen voll, Wortanfänge (z. B. 'information' in 'informationspflicht') halb
      const f = c.tokens.filter((x) => x === t).length + 0.5 * c.tokens.filter((x) => x !== t && t.length >= 5 && x.length >= 5 && (x.startsWith(t) || t.startsWith(x))).length;
      if (!f) continue;
      const idf = Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * c.tokens.length) / avgLen)));
    }
    return { id: c.id, file: c.file, title: c.title, section: c.section, text: c.text, score: Math.round(score * 100) / 100 };
  });
  return scored.filter((s) => s.score >= minScore).sort((a, b2) => b2.score - a.score).slice(0, k);
}

export function knowledgeOverview() {
  if (!INDEX) loadKnowledge();
  const byFile = new Map();
  for (const c of INDEX.chunks) {
    if (!byFile.has(c.file)) byFile.set(c.file, { file: c.file, title: c.title, sections: [] });
    byFile.get(c.file).sections.push(c.section);
  }
  return [...byFile.values()];
}
