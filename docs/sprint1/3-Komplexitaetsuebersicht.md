# 3 · Komplexitätsübersicht je Komponente

*Sprint 1, Entwurf vom 9.11.2026. Regel des Kurses: erst fertiger Node, dann Expression, eigener Code nur mit konkretem Grund.*

Stufen: **N** = fertiger n8n-Node, **E** = Expression, **C** = eigener Code. Weil die Verarbeitung in einer eigenen JavaScript-App läuft (Begründung in [4-Umsetzungsweg](4-Umsetzungsweg.md)), steht bei C entweder „Code Node“ (in n8n) oder „App“ (`src/...`).

## Kernstrecke

| # | Komponente und Zweck | Eingabe → Ausgabe | Stufe | Warum diese Stufe | Wichtigster Randfall | Einzeltest | Wartung |
|---|---|---|---|---|---|---|---|
| 1 | **Gmail Trigger**: neue Mail im Disposition-Postfach (Plus-Adresse `+produktion`) erkennen | Postfach → Mail (Absender, Betreff, Text) | N | Fertiger Node mit OAuth, Polling und Filter | Mail ohne Text oder nur mit Anhang | Testmail senden, Ausführung in n8n prüfen | jede Person mit n8n-Grundkenntnis |
| 2 | **An Assistent übergeben**: Mail an die App schicken | Mail → `POST /api/emails`, Antwort mit Analyse-ID | N + E | HTTP Request Node mit Header-Auth (`X-Api-Key`); Feldzuordnung per Expression reicht | App nicht erreichbar | App stoppen, Fehlerzweig muss greifen | n8n |
| 3 | **Analyse ok?** und **Fehler melden** | HTTP-Status → Weiche, Fehler-Mail an Disposition | N + E | IF Node, Bedingung als Expression | Zeitüberschreitung | wie 2 | n8n |
| 4 | **Intake und Schwärzung**: Mail in einheitliche Form bringen, Telefonnummern, IBAN, Mailadressen im Text schwärzen | Rohmail → bereinigte Mail | C (App `src/mail/pipeline.js`, `src/ai/sanitize.js`) | Vier Eingangswege (n8n, IMAP, Ordner, Simulator) sollen dieselbe Logik nutzen; Muster sind mit Unit-Tests besser abgesichert als in vier Workflows | Text mit Zahlen, die wie IBAN aussehen | `npm test` (Schwärzung) | JavaScript-Kenntnis |
| 5 | **KI-Analyse (Agent)**: Kategorie, Zusammenfassung, Aufgaben, Fristen, Ereignisse erkennen | bereinigte Mail → JSON nach festem Schema | C (App `src/ai/claude.js`, `gemini.js`, `tools.js`) | Agent mit nur lesenden Werkzeugen (`erp_suchen`, `wissen_suchen`), Iterationsgrenze 8, Tagesbudget, Circuit Breaker und Rückfall müssen zusammen getestet werden; siehe Alternative unten | Prompt Injection im Mailtext | `npm test` gegen simulierte APIs; `npm run eval -- claude` | JavaScript plus LLM-Grundwissen |
| 6 | **Schema-Prüfung und Konfidenz-Sperre** | KI-JSON → gültige Analyse oder Ablehnung | C (App `src/ai/schema.js`) | Deterministische Prüfung jedes Felds; kein Node prüft ein eigenes Schema mit Pflichtfeldern | KI liefert ungültiges Datum | Unit-Tests mit kaputtem JSON | JavaScript |
| 7 | **Regel-Rückfall**: Analyse ohne KI | Mail → gleiches JSON-Schema | C (App `src/ai/rules.js`) | Viele deutsche Datumsformen („KW 47“, „in zwei Wochen“) und Synonyme; als Regelwerk mit Tests wartbar, in Expressions unlesbar | englische Mail (bekannte Grenze E2) | `npm run eval` (19/20) | JavaScript |
| 8 | **Vertrauensprüfung und ERP-Abgleich**: Darf dieser Absender das melden? Gibt es Bestellung, Maschine, Kunde? | Analyse + ERP → vertrauenswürdige Ereignisse | C (App `src/agent/reactions.js`) | Mehrere Tabellen und Absender-Zuordnung; Sicherheitslogik soll an einer Stelle liegen | gefälschter Lieferant (F3) | Fehlerfälle F1 bis F6 im Testset | JavaScript |
| 9 | **Priorität**: Quadrant der Eisenhower-Matrix und Punktwert 0 bis 100 | Analyse → Priorität | C (App `src/tasks.js`) | Regel aus Dringlichkeit und Wichtigkeit, aber mit Frist-Abstand und Kategorie gewichtet | Mail mit zwei Themen (E5) | Unit-Tests | JavaScript |
| 10 | **Neuplanung**: Aufträge auf Maschinen und Schichten verteilen | ERP-Stand → Plan, verspätete Aufträge | C (App `src/planning/planner.js`) | Kapazität je Schicht, ein Bediener je Maschine, Material vor Start: in n8n-Nodes nicht sinnvoll abbildbar | Maschine fällt aus, Personal fehlt gleichzeitig | Planungstests in `npm test` | JavaScript, Planungswissen |
| 11 | **Alternativen mit Was-wäre-wenn**: Ersatzmaterial, Nachbestellung, anderes Produkt vorziehen, Kunde informieren | verspäteter Auftrag → Vorschläge mit berechneter Wirkung | C (App `src/planning/alternatives.js`) | Jede Alternative wird auf einer Kopie des Plans durchgerechnet | kein Ersatzmaterial freigegeben | Unit-Tests | JavaScript |
| 12 | **Benachrichtigung an n8n** | Vorschlag → Webhook mit Token | C (App `src/notify.js`) | Nur Vorschläge, die eine Freigabe brauchen, werden gemeldet; Token im Header; 5 s Zeitlimit, Fehler werden protokolliert und stoppen die Verarbeitung nie | n8n nicht erreichbar (Vorschlag bleibt im Cockpit) | Test mit Schein-n8n | JavaScript |
| 13 | **Webhook, Ist Vorschlag?, Freigabe per Gmail (Send and Wait), Freigegeben?, Annehmen/Ablehnen** | Vorschlag → Mail mit Knöpfen → Entscheidung zurück an die App | N + E | Human-in-the-Loop ist eine Stärke von n8n (Send and Wait); keine eigene Logik nötig | Disponent antwortet nicht | Workflow manuell mit Testvorschlag | n8n |
| 14 | **Cockpit**: Matrix, Vorschläge, Plan, Entscheidungen | API → Oberfläche | C (App `public/`) | Kurs erlaubt eigene Oberfläche, n8n übernimmt dann die Verarbeitung im Hintergrund | Handy-Breite | manuell im Browser | HTML/JS |
| 15 | **ERP-Simulator** (SQLite) | Stammdaten, Bestellungen, Aufträge | C (App `src/db.js`, `seed.js`) | Ersatz für ein echtes ERP, klar als synthetisch gekennzeichnet | Neustart setzt Daten zurück | `npm test` | JavaScript, SQL |

## Außerhalb der Bewertung (vorhanden)

| Komponente | Stufe | Hinweis |
|---|---|---|
| Tagesbriefing: Schedule Trigger (Mo bis Fr 6:30), HTTP Request, Gmail | N | reiner n8n-Workflow, kein eigener Code |
| Handbuch-Assistent (BM25-Suche, Gesprächsgedächtnis) | C | Scope-Punkt 5 |
| MCP-Server | C | Scope-Punkt 5 |
| Monitoring | C | liefert die sekundären Kennzahlen |

## Zusätzlicher Aufwand durch eigenen Code (ehrlich)

- 11 der 15 Kernkomponenten sind eigener Code. Das ist deutlich mehr, als der Kurs als Normalfall annimmt.
- Abgesichert durch 50 automatische Tests und das Testset mit 20 Fällen. Ohne diese Tests wäre die Lösung nicht wartbar.
- Wer das System übernimmt, braucht JavaScript- und Node.js-Kenntnisse, nicht nur n8n. Das ist das größte Wartungsrisiko und muss im Business Case als Kostenpunkt (Pflege) stehen.
- Abhängigkeit mit Risiko: Gmail-OAuth im Google-Cloud-Projekt und die Erreichbarkeit der App aus n8n im selben Docker-Netz sind noch nicht live geprüft.
