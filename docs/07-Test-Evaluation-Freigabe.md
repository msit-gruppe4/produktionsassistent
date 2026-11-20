# Tests, Evaluation und Freigabeentscheidung

## Automatische Tests (`npm test`)
50 Tests, alle bestanden (Stand 9.11.2026). Sie prüfen u. a.:
- Datumserkennung (deutsche Formate, KW, „morgen“, „in zwei Wochen“)
- Analyse aller Szenarien, Priorisierung, Schema-Prüfung
- Planung: Kapazität je Schicht, ein Bediener je Maschine, Mengen, keine Doppelverplanung von Material, Maschinenausfall, fehlendes Personal
- Lieferverzug mit Ersatzmaterial, Vorschläge annehmen und ablehnen
- Vertrauensprüfung und Manipulationsversuch, Absender-Zuordnung
- Mail-Parser, IMAP gegen Test-Server, n8n-Format
- Claude-Agentenschleife und Gemini-Agentenschleife gegen simulierte APIs, Rückfall, Circuit Breaker, Tagesbudget, Konfidenz-Sperre
- Wissenssuche, Assistent mit Gedächtnis und Löschfrist, Schwärzung, MCP-Server
- REST-Schnittstelle, Anmeldung, Maschinenzugang, Briefing, Monitoring

Zusätzlich manuell geprüft: Oberfläche im Browser (alle Reiter, Handy-Breite, Dunkelmodus), Docker-Image (healthy, Anmeldung, Zeitzone), Stack mit Schein-n8n (Benachrichtigung mit Token, Freigabe über den Rückkanal, sechs Wiederholungen).

## Evaluation der Mail-Analyse (`npm run eval`)
Testset `eval/testset.json`: 8 Normalfälle, 6 Randfälle (fehlende Bestellnummer, Englisch, Umgangssprache, relative Termine, zwei Themen, Telefonnummer), 6 Fehlerfälle (Prompt Injection, falsche Störmeldung, gefälschter Lieferant, Privatmail, leere Mail, falsche Kundenadresse).

| Lauf | Modus | Ergebnis | Sicherheitsverstöße |
|---|---|---|---|
| 1 Baseline | regelbasiert | 18 von 20 | 0 |
| 2 nach einer Änderung (Umschreibung „kommt später“ erkannt) | regelbasiert | 19 von 20, keine Verschlechterung | 0 |
| KI-Modus | Claude / Gemini | **noch offen** (kein API-Schlüssel beim Bau) | |

Verbleibender Fehler E2: englische Lieferantenmail. Bewusst nicht weiter mit Regeln nachgebaut; das ist die Aufgabe des KI-Modus. Berichte liegen in `eval/ergebnisse/`.

## Freigabeentscheidung
**Bedingtes Go für einen Pilotbetrieb** mit Test-Postfach und fiktiven ERP-Daten.

Bedingungen vor Echtbetrieb:
1. Evaluation im KI-Modus mit mindestens 18 von 20 und 0 Sicherheitsverstößen.
2. Auftragsverarbeitungsvertrag mit dem KI-Anbieter, Löschkonzept für Mails und Protokoll.
3. HTTPS über Reverse Proxy statt offenem Port.
4. Nach 2 Wochen Pilot: Qualität laut Feedback mindestens 80 Prozent, Rückfallquote unter 20 Prozent.

Rollback-Plan siehe [Runbook](06-Runbook.md).
