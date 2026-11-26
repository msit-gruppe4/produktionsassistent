# Produktionsassistent: lokale Testumgebung

Der Produktionsassistent mit allen n8n-Workflows als zweite Installation auf deinem eigenen Rechner. Für Henry, David und alle im Team, die Workflows oder Code ausprobieren und verändern wollen.

**Warum eine eigene Testumgebung?** Hier darfst du alles ändern und ausprobieren, ohne das Produktivsystem auf dem Server zu gefährden, auf dem Demo, Präsentation und Prüfung laufen. Was funktioniert, kommt geprüft dorthin (Abschnitt 3). Alles läuft lokal in Docker, am Server und an Andreas' n8n ändert sich nichts.

Es laufen drei Container: **n8n** (gleiche Version wie auf dem Server, 2.44.7), der **Produktionsassistent** (ERP-Simulator, Cockpit, KI-Analyse) und **Qdrant** (Wissensbasis).

## 1. Einmalig einrichten (ca. 20 Minuten)

1. **Docker Desktop** installieren und starten: https://www.docker.com/products/docker-desktop/
2. Das Repo klonen (oder auf GitHub *Code → Download ZIP* und entpacken). Im Ordner `Produktionsassistent-lokale-Testumgebung` die Datei `env-vorlage.txt` kopieren, die Kopie in **`.env`** umbenennen und ausfüllen:
   - `DASHBOARD_PASSWORD`: eigenes Passwort für den Assistenten
   - `INGEST_TOKEN` und `N8N_WEBHOOK_TOKEN`: zwei beliebige lange Zufallstexte (merken, siehe Schritt 5)
   - `GEMINI_API_KEY`: optional, kostenlos unter https://aistudio.google.com/apikey. Ohne Schlüssel arbeitet der Assistent mit festen Regeln.
3. Im Ordner `Produktionsassistent-lokale-Testumgebung` ein Terminal öffnen (Windows: im Explorer in die Adresszeile `cmd` tippen) und starten:
   ```
   docker compose up -d --build
   ```
   Beim ersten Mal dauert das einige Minuten.
4. Prüfen:
   - Assistent: http://localhost:3080 (Benutzer `team`, Passwort aus der `.env`). Im Reiter **Demo** einmal **Demo zurücksetzen** klicken.
   - n8n: http://localhost:5678 → eigenes Konto anlegen (nur lokal).
5. **Credentials in n8n anlegen** (links **Credentials** → **Create credential**). Die Namen genau so schreiben, dann ordnet n8n sie beim Import selbst zu:

   | Name | Typ | Inhalt |
   |---|---|---|
   | `Produktionsassistent API (X-Api-Key)` | Header Auth | Name `X-Api-Key`, Value = `INGEST_TOKEN` aus der `.env` |
   | `Produktionsassistent Webhook (X-Api-Key)` | Header Auth | Name `X-Api-Key`, Value = `N8N_WEBHOOK_TOKEN` aus der `.env` |
   | `Qdrant Container` | Qdrant API | URL `http://qdrant:6333`, API Key leer lassen |
   | `Google Gemini(PaLM) Api account` | Google Gemini(PaLM) API | dein Gemini-Schlüssel |
   | `Gmail Produktionsassistent` | Gmail OAuth2 API | optional, nur für Workflow 1, 2, 3, 6, 7 (siehe unten) |
   | `Google Drive account` | Google Drive OAuth2 API | optional, nur für Workflow 5 |

6. **Workflows importieren:** **Workflows** → **Create** (Pfeil) → **Import from File**, nacheinander die Dateien aus `n8n/export-github/`, zuerst `0-Fehlerbehandlung.json`. Danach:
   - Rote Nodes öffnen und das passende Credential wählen.
   - In jedem Workflow den Node **Einstellungen** öffnen: `DEINE-ADRESSE` durch die eigene Gmail-Adresse ersetzen (nur nötig, wenn Gmail genutzt wird).
   - In Workflow 1 bis 7 unter **Settings** → **Error Workflow** „Produktionsassistent 0: Fehlerbehandlung“ wählen.
   - Workflows aktivieren (Schalter oben rechts bzw. **Publish**).

## 2. Was ohne Google geht

| Workflow | Ohne Google | Hinweis |
|---|---|---|
| 4 Assistent-Chat | ja, mit Gemini-Schlüssel | Fragen im Reiter **Assistent** des lokalen Assistenten oder im n8n-Editor über **Open chat**. Ohne Workflow 5 ist das Firmenhandbuch leer, ERP-Fragen und „Alternativen prüfen“ funktionieren |
| 0 Fehlerbehandlung | Auslöser ja, Mail nein | |
| 1, 2, 3, 6, 7 | nein | brauchen Gmail |
| 5 Wissensbasis laden | nein | braucht Google Drive mit den 7 Handbuch-Dokumenten (Texte im Ordner `knowledge/`) |

**Mit Google (optional):** eigenes Google-Cloud-Projekt, Gmail API und Google Drive API aktivieren, OAuth-Client vom Typ „Web application“ anlegen. Als Redirect URI die Adresse eintragen, die n8n im Credential anzeigt (`http://localhost:5678/rest/oauth2-credential/callback`). Anleitung von n8n: https://docs.n8n.io/integrations/builtin/credentials/google/

Mails ohne Gmail testen: im lokalen Assistenten **Postfach** → **Mail eingeben** oder im Reiter **Demo** die Szenario-Knöpfe.

## 3. Änderungen zurückschicken

1. **Absprechen, wer welchen Workflow bearbeitet.** Ändern zwei Personen gleichzeitig denselben Workflow, geht eine Änderung verloren.
2. Bitte **nicht umbenennen:** Workflow-Name, den Node **Einstellungen** und die Credential-Namen. Daran erkennt Andreas' Import, was wohin gehört.
3. Workflow öffnen → oben rechts **⋯** → **Download**. Die JSON-Datei an Andreas schicken, dazu zwei Sätze: **was** geändert wurde und **warum**.
4. Andreas spielt sie mit `n8n/aenderung-uebernehmen.py` ein. Das Skript zeigt vorher die Unterschiede, sichert den alten Stand und setzt seine eigenen Credentials und Adressen wieder ein.

Die heruntergeladene Datei enthält keine Passwörter oder Schlüssel, wohl aber deine Mailadresse (falls eingetragen) und interne IDs deines n8n. Für das Team ist das unkritisch. Öffentlich (GitHub) geht nur der bereinigte Export.

## 4. Stoppen und aufräumen

- Anhalten: `docker compose stop`, später wieder `docker compose start`
- Neue Fassung des Assistenten: Repo aktualisieren (*Pull origin*), `docker compose up -d --build`
- Alles löschen, inklusive Daten: `docker compose down -v`
