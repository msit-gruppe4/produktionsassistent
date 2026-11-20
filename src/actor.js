// Wer handelt gerade? Jede Web-Anfrage läuft in einem eigenen Kontext mit dem angemeldeten Benutzer.
// So schreibt das Protokoll automatisch mit, wer eine Entscheidung oder ERP-Änderung ausgelöst hat,
// ohne dass jede Funktion den Benutzer als Parameter durchreichen muss.
import { AsyncLocalStorage } from 'node:async_hooks';

export const actorCtx = new AsyncLocalStorage();

/** Anzeigename des handelnden Benutzers oder null (System, Mail-Eingang, Planung). */
export function currentActor() {
  return actorCtx.getStore()?.name ?? null;
}

/** Ohne Benutzerkontext ausführen (z. B. Hintergrundverarbeitung von Mails). */
export function asSystem(fn) {
  return actorCtx.exit(fn);
}
