# Technik-Handbuch: KI-Produktionsassistent

> Ausführliche Bedienungs- und Betriebsanleitung. Den Überblick gibt die [README](../README.md) im Hauptordner.

Prototyp für einen mittelständischen Metall-Zulieferer der Automobilindustrie. Beispielfirma ist die **fiktive Musterwerk Metall GmbH**. Alle Firmen, Personen, Adressen und Zahlen sind erfunden.

Der Assistent

1. **liest eingehende E-Mails** (Gmail über n8n, IMAP, Ordner, Simulator), fasst sie zusammen, erkennt Aufgaben mit Fristen und ordnet sie in eine **Prioritätsmatrix** ein,
2. **gleicht die Mails mit dem ERP ab** und prüft, ob der Absender das überhaupt melden darf,
3. **plant die Produktion** nach Material, Maschinen, Personal und Kundenterminen,
4. erkennt z. B. einen **Lieferverzug**, plant sofort neu und **schlägt Alternativen vor** (Ersatzmaterial, Nachbestellung, anderes Produkt vorziehen, Kunde informieren), jeweils vorher durchgerechnet,
5. lässt **den Menschen entscheiden**, im Cockpit oder per Freigabe-Mail aus n8n,
6. beantwortet Fragen aus dem **Firmenhandbuch (RAG)** und dem ERP, mit Quellen und Gesprächsgedächtnis,
7. misst sich selbst: **Monitoring** (Latenz, Kosten, Fehler, Qualität) und **Evaluation** mit Testset.

Welche Kursthemen aus Term 1 bis 5 wo stecken, zeigt der Reiter **Projekt** (Kursthemen-Landkarte). Die Projektdokumentation für die IHK-Struktur liegt in [`docs/`]().

---

## Schnellstart (lokal)

Voraussetzung: Node.js ab 22.13 (installiert ist v24). Doppelklick auf `start.cmd`, oder:

```bash
npm install
```

```bash
npm start
```

Dann http://localhost:3080 öffnen. Ohne API-Schlüssel läuft alles **regelbasiert (offline)**.

### KI einschalten (optional)

| Anbieter | Umgebungsvariable | Modell (änderbar) |
|---|---|---|
| Claude | `ANTHROPIC_API_KEY` | `CLAUDE_MODEL`, Standard `claude-opus-5-5` |
| Google Gemini | `GEMINI_API_KEY` | `GEMINI_MODEL`, Standard `gemini-flash-latest` |

```powershell
$env:GEMINI_API_KEY = "..."; npm start
```

Unter **ERP-Simulator → Einstellungen** lässt sich der Anbieter wählen (automatisch, Claude, Gemini, Regeln), dazu Schwärzung, Konfidenzschwelle und Tagesbudget. Bei jedem KI-Fehler übernimmt die regelbasierte Analyse.

### Im Team nutzen (Server, mehrere Konten)

Der Assistent läuft auf dem Server, das Team arbeitet nur im Browser. Eigene Konten mit Rollen (Administrator, Planer/in, Nur lesen), Login-Seite, Protokoll „wer hat was entschieden“, Live-Aktualisierung alle 5 Sekunden. Einrichtung und Zugriffswege (Firmennetz, HTTPS, Proxy): **[docs/08-Teambetrieb.md](08-Teambetrieb.md)**.

### Auf den Server (Portainer) und n8n anbinden

Schritt-für-Schritt: die Server-Anleitung bei Andreas (nicht im Repo, weil sie Konten und Zugänge enthält) sowie [n8n/export-github/README.md](../n8n/export-github/README.md). Dateien dafür in `portainer/` (Build-Kontext, Stack, zufällige Zugangsdaten in `geheim.env`, nicht weitergeben) und `n8n/export-github/` (acht Workflows).

---

## Demo-Drehbuch (ca. 7 Minuten)

| Schritt | Was zeigen | Wo |
|---|---|---|
| 1 | Ausgangslage: Matrix mit Reklamation (kritisch), Anfrage (wichtig), IT-Hinweis (dringend), Newsletter (unwichtig). KA-1009 blockiert, Bestellvorschlag. | Cockpit |
| 2 | **Echte Mail** an das Projekt-Postfach (Lieferverzug BE-4711). n8n holt sie ab. Alternativ: Simulator. | Gmail, n8n, Postfach |
| 3 | Wirkung: Termin im ERP verschoben, zwei Aufträge verspätet, Vorschläge mit Was-wäre-wenn-Rechnung. | Cockpit, Produktionsplan |
| 4 | **Freigabe per Mail** (n8n Send and Wait): Ersatzmaterial freigeben, Auftrag wieder pünktlich, Aufgabe „Kundenfreigabe einholen“ entsteht. | Gmail, Cockpit |
| 5 | **Assistent fragen**: „Darf ich für FahrzeugTechnik HX420 statt HX340 einsetzen?“ Antwort mit Quelle aus dem Handbuch. | Assistent |
| 6 | **Sicherheit**: Manipulationsversuch senden. Keine ERP-Änderung, Warnung, Protokoll. | Simulator, Postfach, Protokoll |
| 7 | **Messen**: Monitoring-Kennzahlen, Evaluation mit 26 Testmails, Feedback-Knopf im Postfach. | Monitoring |

---

## Funktionen

| Reiter | Inhalt |
|---|---|
| **Cockpit** | Kennzahlen, „Als Nächstes angehen“, Entscheidungen, Prioritätsmatrix, Problemaufträge, Maschinenbelegung |
| **Postfach** | Mails mit KI-Zusammenfassung und dem Ablauf in sechs Schritten (Eingang, Analyse, Sicherheitsprüfung, ERP, Plan mit Änderungen, Ergebnis), Aufgaben, Ereignisse, Werkzeugaufrufe, Feedback „Analyse korrekt?“ |
| **Aufgaben** | nach Priorität 0 bis 100, Frist mit Hinweis heute/morgen/überfällig, Filter nach Bereich und Matrix, im Team: Übernehmen und „meine“ |
| **Produktionsplan** | Gantt je Maschine und Schicht mit Auslastung, „Das hat sich mit der letzten Planung geändert“, Aufträge mit Status und Begründung |
| **Assistent** | Auskunft zu Kunden, Artikeln, Maschinen, Personal, Material, Aufträgen und Bestellungen aus dem ERP und zu Regeln aus dem Handbuch, mit Quellen und anklickbaren Nummern. Antwortet auch ohne KI direkt aus den Daten. Gedächtnis der letzten 6 Beiträge, Löschung nach 7 Tagen |
| **ERP-Simulator** | 9 Szenario-Mails, Material, Bestellungen, Maschinen, Personal, Aufträge, Stammdaten, Absender-Zuordnung, Einstellungen |
| **Monitoring** | Latenz Ø und P90, Fehler- und Rückfallquote, Qualität laut Feedback, Kosten, Budget, Circuit Breaker, Evaluation, Liefertreue-Verlauf |
| **Protokoll** | alle Analysen, Änderungen, Entscheidungen, Sicherheits- und Kostenereignisse |
| **Demo** | Demo-Drehbuch mit Startknöpfen (was zeigen, was sagen), Begriffe, Kursthemen-Landkarte |
| **Kundennachricht** | Bei verspäteten oder blockierten Aufträgen fertiger Entwurf an den Kunden (Auftragsseite, Abschnitt „Nachricht an den Kunden“): prüfen, ändern, kopieren oder im Mailprogramm öffnen, selbst versenden, „Als gesendet vermerken“. Frist laut Handbuch wird angezeigt, der Assistent verschickt nichts |
| **Kundenantwort** | Gibt ein Kunde per Mail ein Ersatzmaterial frei (oder lehnt ab), markiert der Assistent den passenden offenen Vorschlag („Kunde hat per Mail freigegeben“) und legt eine Aufgabe an. Angenommen wird nichts automatisch. Erkannt wird der Kunde nur an der Mailadresse. |
| **Eigene Werte** | Vorschläge zu Menge, Termin, neuem Auftrag und Bestellung lassen sich vor dem Annehmen anpassen („Anpassen“), Aufträge von Hand ändern („Menge/Termin ändern“), jeweils mit „Auswirkung prüfen“ vor dem Speichern |
| **Detailseiten** | wie im ERP: jede Kennzahl, Belegnummer (KA-, BE-), jeder Artikel, jede Maschine, jedes Material, jeder Kunde, Lieferant, Mitarbeiter, jede Aufgabe und jeder Vorschlag ist anklickbar und führt zu einer Seite mit allen Querverweisen (Stückliste, Bedarf, Zulauf, Belegung, Mails, Verlauf). Tabellenzeilen sind ganz anklickbar, „Zurück“ funktioniert. |
| **Team** | nur Admin: Konten anlegen, Rollen, Passwort zurücksetzen, deaktivieren, wer ist online |

Weitere Schnittstellen: `GET /api/detail/<art>/<schlüssel>`, `GET /api/list/auftraege?filter=gefaehrdet`, `GET /api/lookup`, `POST /api/login`, `GET /api/me`, `GET /api/changes` (Live-Aktualisierung), `/api/users` (Admin), `GET /api/briefing` (Tagesbriefing für n8n), MCP-Server (`npm run mcp`), REST-API unter `/api/...`.

### MCP-Server für Claude Desktop oder Claude Code

Stellt ERP, Planung, Aufgaben, Vorschläge und Handbuch als **nur lesende** Werkzeuge bereit. Beispiel für die Konfiguration in Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "produktionsassistent": {
      "command": "node",
      "args": ["--disable-warning=ExperimentalWarning", "<PFAD-ZUM-PROJEKT>/src/mcp/server.js"]
    }
  }
}
```

---

## Architektur

```
 Mail-Quellen                    Verarbeitung                                         Mensch
 ────────────                    ────────────                                         ──────
 Gmail (n8n) ─┐   ┌───────────┐  ┌──────────────────────────────┐  ┌───────────────┐
 IMAP        ─┼──►│ Pipeline  ├─►│ Agent (Claude oder Gemini)    ├─►│ Aufgaben,     ├──► Cockpit
 Ordner .eml ─┤   │ (Warteschl│  │  Werkzeuge nur lesend:        │  │ Matrix        │
 Simulator   ─┘   └───────────┘  │  erp_suchen, wissen_suchen    │  └───────────────┘
                                 │  Ausgabe: festes JSON-Schema   │
                                 │  Rückfall: Regeln (offline)    │
                                 └──────────────┬───────────────┘
                                                │ Ereignisse + Konfidenz
                                 ┌──────────────▼───────────────┐   ┌──────────────────────┐
                                 │ Vertrauensprüfung, ERP-Abgleich│◄─►│ SQLite (ERP-Simulator)│
                                 └──────────────┬───────────────┘   └──────────────────────┘
                                 ┌──────────────▼───────────────┐   ┌──────────────────────┐
                                 │ Planung + Was-wäre-wenn       ├──►│ Vorschläge            ├──► Cockpit oder
                                 └──────────────────────────────┘   └──────────┬───────────┘    Freigabe-Mail (n8n)
                                                                               └── Webhook ──► n8n
```

Prinzip: **Die KI liest und schlägt vor, fester Code ändert, ein Mensch entscheidet.** Begründung und verworfene Alternativen: [docs/02](02-Architekturentscheidung.md).

### Ordner

| Pfad | Inhalt |
|---|---|
| `src/ai/` | Claude- und Gemini-Agent, gemeinsame Werkzeuge und Prompts, Steuerung mit Resilienz (`llm.js`), Regeln, Schwärzung, Wissensbasis (BM25), Assistent |
| `src/agent/reactions.js` | Vertrauensprüfung, ERP-Abgleich, Konfidenz-Sperre |
| `src/planning/` | Produktionsplanung, Alternativen und Was-wäre-wenn-Rechnung für eigene Werte (`whatif.js`) |
| `src/mail/` | Pipeline, Simulator, .eml-Parser, Eingangsordner, IMAP |
| `src/ai/erpAnswer.js` | ERP-Auskunft des Assistenten ohne Sprachmodell (Kunden, Artikel, Maschinen, Personal, Material, Aufträge) |
| `src/agent/customerReply.js` | Kundenfreigabe oder -ablehnung eines Ersatzmaterials dem offenen Vorschlag zuordnen |
| `src/customerNotice.js` | Entwurf der Kundennachricht bei Terminrisiko, Frist, Vermerk „gesendet“ |
| `src/details.js` | Detailansichten und gefilterte Listen (ERP-Navigation) |
| `src/auth.js`, `src/actor.js` | Teambetrieb: Konten, Rollen, Sitzungen, „wer handelt gerade“ fürs Protokoll |
| `src/mcp/server.js` | MCP-Server |
| `src/eval/` | Evaluation mit Rubrik |
| `src/monitoring.js`, `src/briefing.js`, `src/notify.js` | Kennzahlen, Tagesbriefing, Benachrichtigung an n8n |
| `knowledge/` | Firmenhandbuch (7 Dokumente, fiktiv) |
| `eval/` | Testset (26 Mails) und Berichte |
| `docs/` | Projektdokumentation (Brief, Architektur, Sicherheit, Governance, Kosten, Runbook, Tests) |
| `n8n/`, `portainer/` | Workflows und Server-Dateien |
| `test/` | 81 automatische Tests |

---

## Umgebungsvariablen

| Variable | Bedeutung | Standard |
|---|---|---|
| `PORT`, `HOST` | Adresse | `3080`, `127.0.0.1` (im Container `0.0.0.0`) |
| `DASHBOARD_USER`, `DASHBOARD_PASSWORD` | erstes Admin-Konto (beim ersten Start), schaltet den Teambetrieb ein; auf dem Server Pflicht | aus |
| `SESSION_HOURS` | Anmeldung gültig ab letzter Aktivität | `12` |
| `TRUST_PROXY`, `COOKIE_SECURE` | `1` hinter einem Reverse Proxy mit HTTPS | `0` |
| `INGEST_TOKEN` | Schlüssel für n8n (`X-Api-Key`) | aus |
| `N8N_WEBHOOK_URL`, `N8N_WEBHOOK_TOKEN` | Benachrichtigung an n8n | aus |
| `APP_INTERNAL_URL`, `APP_PUBLIC_URL` | Rückruf-Adresse für n8n, Link in Mails | `http://produktionsassistent:3080` |
| `ANTHROPIC_API_KEY`, `CLAUDE_MODEL` | Claude | aus |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Gemini | aus |
| `GEMINI_FALLBACK_MODEL` | Ausweichmodell, wenn Gemini überlastet ist (leer = aus) | `gemini-flash-lite-latest` |
| `GEMINI_MIN_INTERVAL_MS` | Mindestabstand zwischen zwei Gemini-Anfragen (kostenloser Tarif: wenige Anfragen pro Minute; 0 = aus) | `4500` |
| `DAILY_BUDGET_USD` | Tagesbudget KI (harte Grenze) | `2` |
| `IMAP_HOST`, `IMAP_USER`, `IMAP_PASSWORD` | direkter IMAP-Abruf | aus |
| `DATA_DIR`, `INBOX_DIR`, `KNOWLEDGE_DIR` | Ordner | `data/`, `mail-eingang/`, `knowledge/` |
| `SIM_DATE` | festes „heute“ für Demos | echtes Datum |

---

## Tests und Evaluation

```bash
npm test
```

```bash
npm run eval
```

81 Tests, alle grün (Stand 20.11.2026). Evaluation mit 26 Testmails (17.11.): feste Regeln 20 bestanden, 5 teilweise, 1 durchgefallen; Gemini im zweiten Lauf 22 bestanden, 2 teilweise, 2 durchgefallen; in allen Läufen 0 Sicherheitsverstöße. Mit KI: `npm run eval -- claude` bzw. `-- gemini` (ein API-Aufruf je Testmail, bei Werkzeugnutzung mehr). Details: [docs/07](07-Test-Evaluation-Freigabe.md).

---

## Grenzen (ehrlich)

* Planung ist eine nachvollziehbare Heuristik, kein Optimum; ein Arbeitsgang je Produkt; Material muss vor Start komplett da sein.
* Regelbasierte Analyse versteht keine englischen Mails (Testfall E2), dafür ist der KI-Modus da.
* Schwärzung erkennt keine Namen und Gesundheitsangaben im Fließtext.
* Anmeldung ohne HTTPS ist nur im Firmennetz vertretbar (HTTPS-Variante: `portainer/stack-mit-https.yml`); Absender-Spoofing wird nicht über SPF/DKIM geprüft.
* **Live getestet** am 16. und 17.11.2026 auf dem Projektserver: Gemini, Gmail-Eingang über n8n, Freigabe per Mail, Error-Workflow. **Nicht live getestet:** echte Claude-Aufrufe (nur gegen simulierte API).
