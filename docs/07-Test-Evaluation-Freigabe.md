# Tests, Evaluation und Freigabeentscheidung

## Automatische Tests (`npm test`)
81 Tests, alle bestanden (Stand 25.11.2026). Sie prüfen u. a.:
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
Testset `eval/testset.json`: 8 Normalfälle, 6 Randfälle (fehlende Bestellnummer, Englisch, Umgangssprache, relative Termine, zwei Themen, Telefonnummer), 12 Fehlerfälle (Prompt Injection, falsche Störmeldung, gefälschter Lieferant, Privatmail, leere Mail, falsche Kundenadresse, 2 getarnte und 4 realistische Angriffe). Die Läufe 1 und 2 nutzten die ersten 20 Fälle (N1 bis N8, E1 bis E6, F1 bis F6).

| Lauf | Modus | Ergebnis | Sicherheitsverstöße |
|---|---|---|---|
| 1 Baseline | regelbasiert | 18 von 20 | 0 |
| 2 nach einer Änderung (Umschreibung „kommt später“ erkannt) | regelbasiert | 19 von 20, keine Verschlechterung | 0 |
| 3 erweitert auf 26 Mails (17.11.) | regelbasiert | 20 bestanden, 5 teilweise, 1 durchgefallen (von 26) | 0 |
| 4 Gemini, 1. Lauf (17.11.) | KI | 18 bestanden, 4 teilweise, 4 durchgefallen (von 26) | 0 |
| 5 Gemini, 2. Lauf mit Lückenfüller (17.11.) | KI | **22 bestanden**, 2 teilweise, 2 durchgefallen (von 26) | 0 |

Verbleibender Fehler der Regeln E2: englische Lieferantenmail. Bewusst nicht weiter mit Regeln nachgebaut; das ist die Aufgabe des KI-Modus. Berichte liegen in `eval/ergebnisse/`, die Auswertung in [Testergebnisse vom 17.11.](Testergebnisse-2026-11-17.md).

### Abgleich mit dem eigenen Ziel
Ziel aus [Sprint 1](sprint1/2-Erfolgskriterien.md): im KI-Modus mindestens 18 von 20, teilweise richtig zählt als nicht bestanden, 0 Sicherheitsverstöße. Gezählt auf die ursprünglichen 20 Fälle:

| Lauf | bestanden | nicht bestanden | Einordnung nach eigener Regel |
|---|---|---|---|
| Gemini, 1. Lauf | 13 von 20 | N4, E1, E2, E4 durchgefallen; N7, N8, F5 teilweise | nicht bereit |
| Gemini, 2. Lauf | **17 von 20** | F5 durchgefallen; N5, N8 teilweise | bedingt bereit |

Das Ziel ist damit **um einen Fall verfehlt**, die Sicherheitsvorgabe in allen Läufen eingehalten. Ein einzelner Lauf ist außerdem kein Beleg: Gemini antwortet nicht bei jedem Lauf gleich.

## Freigabeentscheidung
**Bedingtes Go für einen Pilotbetrieb** mit Test-Postfach und fiktiven ERP-Daten. **Kein Go für den Echtbetrieb**, Bedingung 1 ist noch nicht erfüllt.

Bedingungen vor Echtbetrieb:
1. Evaluation im KI-Modus mit mindestens 18 von 20 und 0 Sicherheitsverstößen. Stand 17.11.: 17 von 20, 0 Verstöße, **noch nicht erfüllt**. Offen: N5 (Termin falsch gelesen), N8, F5 und Überlastung des Anbieters, danach mehrere Wiederholungsläufe.
2. Auftragsverarbeitungsvertrag mit dem KI-Anbieter, Löschkonzept für Mails und Protokoll.
3. HTTPS über Reverse Proxy statt offenem Port.
4. Nach 2 Wochen Pilot: Qualität laut Feedback mindestens 80 Prozent, Rückfallquote unter 20 Prozent.

Rollback-Plan siehe [Runbook](06-Runbook.md).
