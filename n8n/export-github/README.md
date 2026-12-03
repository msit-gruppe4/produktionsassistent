# n8n-Workflows des Produktionsassistenten

Acht Workflows, bereinigt für die Weitergabe: keine Schlüssel, keine IDs, keine echten Mailadressen.

| Datei | Startet durch | Aufgabe |
|---|---|---|
| `0-Fehlerbehandlung.json` | Error Trigger | Alarm-Mail, wenn ein anderer Workflow abbricht |
| `1-Mail-Eingang-Gmail.json` | Gmail Trigger (jede Minute) | Mail an den Assistenten übergeben, bei Fehler Alarm |
| `2-Tagesbriefing.json` | Zeitplan Mo bis Fr 6:30 | Tagesübersicht holen und mailen |
| `3-Alarme-und-Freigaben.json` | Webhook vom Assistenten; zweiter Webhook bei Entscheidung im Cockpit | Freigabe-Mail (Send and Wait), Annehmen/Ablehnen, Alarme. Zweiter Strang: löst bei einer Entscheidung im Cockpit den passenden Knopf in der wartenden Freigabe-Mail aus und vermerkt sie in Gmail. Braucht zusätzlich ein Credential vom Typ **n8n API** (eigener API-Schlüssel, Base URL `http://localhost:5678/api/v1`) |
| `4-Assistent-Chat.json` | Webhook aus dem Reiter „Assistent“ und Chat Trigger (Test im Editor) | KI-Agent (Gemini) mit Gedächtnis, Firmenhandbuch aus Qdrant und ERP-Werkzeugen; legt höchstens Vorschläge an |
| `6-Postfach-Spiegel.json` | alle 10 Minuten | Freigabe-, Alarm- und Briefing-Mails (nur Plus-Adressen) ins ERP-Postfach spiegeln, Links entfernt |
| `7-Mail-als-Kunde-senden.json` | Webhook aus dem Postfach des Assistenten | Testmail als Kunde oder Lieferant (Plus-Adresse) über die Gmail-API an +produktion senden |
| `5-Wissensbasis-laden.json` | täglich 5:30, Webhook oder von Hand | Handbuch aus Google Drive lesen, mit Gemini einbetten, in Qdrant speichern |

## Importieren

1. **Credentials zuerst anlegen**, mit genau diesen Namen und euren eigenen Zugangsdaten (Credentials → Add credential):

   | Name | Typ | Inhalt |
   |---|---|---|
   | `Gmail Produktionsassistent` | Gmail OAuth2 API | euer Gmail-Konto |
   | `Produktionsassistent API (X-Api-Key)` | Header Auth | Name `X-Api-Key`, Wert = `INGEST_TOKEN` eures Assistenten |
   | `Produktionsassistent Webhook (X-Api-Key)` | Header Auth | Name `X-Api-Key`, Wert = `N8N_WEBHOOK_TOKEN` eures Assistenten |
   | `Google Gemini(PaLM) Api account` | Google Gemini(PaLM) API | euer Gemini-Schlüssel (kostenloser Tarif reicht) |
   | `Qdrant Container` | Qdrant API | URL eures Qdrant, z. B. `http://qdrant:6333` |
   | `Google Drive account` | Google Drive OAuth2 API | Konto mit dem Handbuch-Ordner |

   Die Workflows enthalten nur diese Namen. Gibt es beim Import ein Credential mit passendem Namen und Typ, ordnet n8n es in der Regel selbst zu. Nodes, bei denen das nicht klappt, sind rot markiert: Node öffnen und das Credential auswählen.
2. **Workflows importieren:** Workflows → Import from File, die acht Dateien nacheinander.
3. **Einstellungen ausfüllen:** Jeder Workflow hat direkt nach dem Auslöser einen Node **Einstellungen** mit `adresse_alarm`, `adresse_freigabe`, `adresse_briefing` und `assistent_url`. Dort `DEINE-ADRESSE` durch die eigene Gmail-Adresse ersetzen (Plus-Adressen wie `+alarm` funktionieren in Gmail ohne Einrichtung). Alle anderen Nodes lesen die Werte von dort. In Workflow 5 zusätzlich `ordner_id` (ID eures Drive-Ordners mit dem Handbuch). Einzige Ausnahme: der Filter im Gmail Trigger von Workflow 1 (`to:DEINE-ADRESSE+produktion@gmail.com`), weil ein Trigger noch keine Werte lesen kann.
4. **Fehlerbehandlung eintragen:** In Workflow 1 bis 7 unter Settings → Error Workflow „Produktionsassistent 0: Fehlerbehandlung“ wählen. Workflow 0 vorher aktivieren.
5. **Adresse des Assistenten:** `assistent_url` steht auf `http://produktionsassistent:3080` (Containername im selben Docker-Netz). Läuft der Assistent woanders, nur diesen Wert ändern.
6. Workflows aktivieren.

## Neu erzeugen

Im Projektordner: `python3 n8n/export-github.py` (liest die Workflows nur aus n8n, ändert nichts), danach `python3 n8n/geheimnis-check.py` vor jedem Hochladen.
