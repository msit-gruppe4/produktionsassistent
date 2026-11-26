# Sicherheitskonzept (Safety Design)

## 1. Guardrails
| Ort | Maßnahme | Datei |
|---|---|---|
| Eingang | Phishing- und Injection-Muster erkennen, Fremdinhalt in `<email>`-Tags, Sicherheitsregel im System-Prompt | `src/ai/rules.js`, `src/ai/prompts.js` |
| Eingang | Schwärzung von Telefon, IBAN, Mailadressen vor dem Versand an externe KI | `src/ai/sanitize.js` |
| Ausgang | Strukturprüfung: strict JSON-Schema, `normalizeAnalysis` verwirft ungültige Werte | `src/ai/schema.js` |
| Ausgang | Codes werden gegen das ERP geprüft, erfundene Nummern führen zu einer Prüfaufgabe | `src/agent/reactions.js` |
| Verhalten | KI-Werkzeuge nur lesend (Least Privilege), Iterationsgrenze im Code | `src/ai/tools.js` |
| Verhalten | Vertrauensprüfung: Störung und Krankmeldung nur intern, Lieferverzug nur vom Lieferanten der Bestellung, Abruf nur von der Kundenadresse | `checkTrust` |

## 2. Fallback und Eskalation
- Jeder KI-Fehler führt zur regelbasierten Analyse (nichts geht verloren), Protokolleintrag.
- Konfidenz unter der Schwelle (Standard 60 Prozent): keine automatische ERP-Übernahme, Vorschlag plus Aufgabe „KI unsicher“.
- Circuit Breaker nach 3 Fehlern, 5 Minuten Pause.

## 3. Menschliche Aufsicht
Drei Fragen (Reversibilität, Tragweite, Mehrdeutigkeit):
| Aktion | Umkehrbar | Tragweite | Mehrdeutig | Ergebnis |
|---|---|---|---|---|
| Liefertermin aus Lieferantenmail übernehmen | ja | mittel | gering | automatisch, protokolliert (abschaltbar) |
| Ersatzmaterial einsetzen | nein (Teile gefertigt) | hoch | mittel | **Mensch**, ggf. Kundenfreigabe |
| Neuen Auftrag anlegen | ja | hoch | mittel | **Mensch** |
| Bestellung auslösen | teilweise | Kosten | gering | **Mensch** |
| Kunde informieren | nein | hoch | hoch | Aufgabe für den Menschen |

Freigabe im Cockpit oder per Gmail-Freigabe (n8n „Send and Wait“). Audit: Tabelle `events` mit Vorschlag, Entscheidung, Zeit und Quelle.

## 4. Deployment und Zugriff
- Lokal: nur `127.0.0.1`. Server: Teambetrieb mit eigenen Konten und Rollen (Admin, Planer/in, Nur lesen), Passwort-Hash scrypt, Sitzungs-Cookie HttpOnly/SameSite=Strict, Sperre nach 5 Fehlversuchen, Rechteprüfung auf dem Server. Erstes Admin-Konto aus `DASHBOARD_PASSWORD`, Warnung im Log, wenn vergessen. Details: [08-Teambetrieb](08-Teambetrieb.md).
- n8n spricht die API nur mit `X-Api-Key` (INGEST_TOKEN) und nur ausgewählte Endpunkte (Mail-Eingang, Briefing, Vorschläge annehmen/ablehnen).
- Webhook zu n8n mit eigenem Token (`N8N_WEBHOOK_TOKEN`, n8n Header Auth).
- Schlüssel nur in Umgebungsvariablen. Rotation: neuen Wert in Portainer setzen, Container neu starten, n8n-Credential anpassen.
- Container läuft als Benutzer `node` (nicht root), Healthcheck, Zeitzone Europe/Berlin.

## 5. Kosten
Tagesbudget in Dollar als **harte Grenze** (nicht nur Alarm). Danach regelbasiert bis zum nächsten Tag. Kosten je Aufruf im Monitoring.

## Ehrliche Grenzen
1. Die Schwärzung erkennt keine Namen und keine Gesundheitsangaben im Fließtext (z. B. „ist krankgeschrieben“).
2. Ohne HTTPS gehen Passwort und Sitzungs-Cookie lesbar durchs Netz. Für Zugriff außerhalb des Firmennetzes: Reverse Proxy mit HTTPS (`portainer/stack-mit-https.yml`, dann `COOKIE_SECURE=1`).
3. Absender lassen sich fälschen (Spoofing). Die Vertrauensprüfung prüft nur die Adresse, nicht SPF/DKIM.
4. Rollen sind grob (Admin, Planer/in, Nur lesen): Jede Person mit der Rolle Planer/in darf alles freigeben, ein Vier-Augen-Prinzip gibt es nicht.
