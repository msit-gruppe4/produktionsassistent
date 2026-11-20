// Schwärzung vor dem Versand an einen externen KI-Dienst (Datenminimierung nach DSGVO Art. 5).
// Musterbasiert, ohne Modellaufruf: Telefonnummern, IBAN und Mailadressen im Text werden ersetzt.
// Grenze: Namen und Gesundheitsangaben in normalem Text erkennt ein Muster nicht zuverlässig.

const RULES = [
  { label: '[IBAN]', re: /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?\b/g },
  { label: '[E-Mail]', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { label: '[Telefon]', re: /(?<![\w.,])(?:\+\d{2}|0)(?:[\s/()-]*\d){6,14}(?![\w.,]?\d)/g },
];

export function sanitizeText(text) {
  let out = String(text || '');
  let count = 0;
  for (const r of RULES) {
    out = out.replace(r.re, () => {
      count++;
      return r.label;
    });
  }
  return { text: out, count };
}
