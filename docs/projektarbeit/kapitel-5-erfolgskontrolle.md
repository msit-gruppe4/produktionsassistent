# Kapitel 5: Erfolgskontrolle

## Evaluation

*Welche mindestens zehn unterschiedlichen Fälle wurden geprüft? Was war der wichtigste Fehler und welche Verbesserung folgt daraus?*

> Material: [Testset mit 26 Mails](../../eval/testset.json), [Evaluationsberichte](../../eval/ergebnisse/), [07-Test-Evaluation-Freigabe](../07-Test-Evaluation-Freigabe.md), [Testergebnisse vom 17.11.](../Testergebnisse-2026-11-17.md), [Abgleich mit dem eigenen Ziel](../07-Test-Evaluation-Freigabe.md#abgleich-mit-dem-eigenen-ziel) (17 von 20 statt 18)

Belegte Zahlen zum Übernehmen (Stand 17.11.2026, [gemessen]):

| Lauf | bestanden | teilweise | durchgefallen | Sicherheitsverstöße |
|---|---|---|---|---|
| Feste Regeln | 20 | 5 | 1 | 0 |
| Gemini, 1. Lauf | 18 | 4 | 4 | 0 |
| Gemini, 2. Lauf mit Lückenfüller | 22 | 2 | 2 | 0 |

Wichtigster Fehlermodus: KI-Anbieter überlastet oder Kontingent erschöpft (503, 429). Verbesserung: Ausweichmodell, Warten, Mindestabstand, Circuit Breaker, Rückfall auf Regeln.

_offen: Testprotokoll mit den acht Pflichtfeldern, ausformulierte Auswertung_

## Monitoring

*Welche Kennzahlen, Datenquellen, Intervalle und Schwellenwerte gelten nach dem Projekt? Wer reagiert bei einer Abweichung?*

> Material: Reiter Monitoring der App (Latenz Ø und P90 mit Schwelle 30 s, Fehlerquote 10 %, Rückfallquote 20 %, unsichere Analysen 30 %, Qualität laut Feedback ab 80 %, Tagesbudget), [06-Runbook › Täglich](../06-Runbook.md#täglich-2-minuten), [06-Runbook › Eskalation](../06-Runbook.md#eskalation)

| Kennzahl | Quelle | Intervall | Schwelle | Wer reagiert |
|---|---|---|---|---|
| _offen_ | | | | |

## Kosten und Nutzen

*Welche einmaligen und laufenden Kosten entstehen? Welcher Nutzen ist gemessen oder geschätzt? Welche Unsicherheit hat den größten Einfluss?*

> Material: [05-Kosten-und-Nutzen](../05-Kosten-und-Nutzen.md) (KI-Kosten je Mail, drei Szenarien, TCO, ROI über 3 Jahre, Sensitivität), Time Saved aus den n8n-Workflows. Nutzen klar als [geschätzt] oder [Annahme] kennzeichnen.

_offen_
