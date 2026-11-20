# 7 · Peer-Review: Paket zum Austausch

*Sprint 1, Entwurf vom 9.11.2026. Die Review-Paare teilt die Lehrkraft ein. Diese Seite ist zum Weitergeben gedacht.*

## Design-Briefing auf einen Blick

| | |
|---|---|
| **Problem** | Zwei Disponenten eines fiktiven Metall-Zulieferers verlieren täglich 3 bis 4 Stunden (Annahme) mit Mails und dem Nachrechnen der Planung; Lieferverzüge fallen zu spät auf. |
| **Kernstrecke** | Mail rein, planungsrelevantes Ereignis erkannt, Plan neu berechnet, durchgerechneter Vorschlag zur Freigabe an den Menschen. |
| **Nicht** | kein echtes ERP, kein Versand nach außen, keine optimale Planung, keine Personenbewertung; Assistent und MCP nicht bewertet. |
| **Erfolg** | KI-Modus mindestens 18 von 20 im Testset, 0 Sicherheitsverstöße; nicht bereit unter 16 von 20 oder bei einem Verstoß. |
| **Weg** | Hybrid: n8n für Gmail, Freigabe-Mail und Zeitpläne; JavaScript-App für KI-Analyse, Prüfung und Planung. |
| **Plan** | W2 Kernstrecke live und KI-Evaluation, W3 Abgabepaket bis Do 26.11., W4 Präsentation. Größtes Risiko: Server und Gmail. |

Dokumente: [1-Scope](1-Scope.md) · [2-Erfolgskriterien](2-Erfolgskriterien.md) · [3-Komplexitaetsuebersicht](3-Komplexitaetsuebersicht.md) · [4-Umsetzungsweg](4-Umsetzungsweg.md) · [5-Architektur](5-Architektur.md) · [6-Build-Plan](6-Build-Plan.md)

## Bitte an die prüfende Person

Lies das Briefing so, als müsstest du morgen selbst bauen. Besonders hilfreich:

1. **Scope:** Ist klar, was bewertet wird und was nur „vorhanden“ ist? Wirkt die Kernstrecke immer noch zu breit?
2. **Architektur:** Kannst du die Beispielmail „BE-4711 kommt 6 Tage später“ ohne Lücke vom Gmail Trigger bis zur Freigabe verfolgen? Wo musstest du raten?
3. **Umsetzungsweg:** Überzeugt die Begründung, warum die Planung nicht in n8n liegt? Was ist dein stärkstes Gegenargument?
4. **Build-Plan:** Sind die Meilensteine prüfbar? Ist der Puffer realistisch, obwohl die IHK-Arbeit dieselbe Frist hat?
5. **Eine echte Frage**, die du allein aus dem Briefing nicht beantworten kannst.
6. **Blinder Zusatztest (optional, sehr wertvoll):** Schreib 5 kurze Mails, wie sie eine Disposition bekommen könnte, und notiere vorher, was das System erkennen sollte (Kategorie, Ereignis, Datum). Ich lasse sie durchlaufen und vergleiche.

## Mein Feedback an mein Review-Paar (Vorlage)

| Bereich | Beobachtung (konkret) | Vorschlag |
|---|---|---|
| Scope: Für wen, was, was nicht, Zahl in der Kennzahl? | | |
| Architektur: ein Auslöser bis zur Ausgabe ohne Lücke? | | |
| Build-Plan: prüfbare Meilensteine, Abhängigkeiten, Risiko? | | |
| **Meine offene Frage** | | |

## Meine Reaktion auf das erhaltene Feedback (Vorlage)

| Feedbackpunkt | übernehmen? | wie bzw. warum nicht |
|---|---|---|
| | ja / nein / später | |

„Verstanden, aber nicht jetzt“ ist eine zulässige Antwort, wenn die Änderung den Scope in vier Wochen sprengen würde. Was sich ändert, wird sofort in den Dokumenten 1 bis 6 nachgetragen.

## Selbsttest vorab (Stresstest mit KI)

Vor dem Austausch einmal durchführen und die Antworten hier festhalten:

- „Hier ist mein Scope. Was ist mehrdeutig? Was müsste ein Entwickler noch wissen?“
- „Hier ist meine Architektur. Geh eine Mail vom Trigger bis zur Ausgabe durch. Wo bricht es?“
- „Was ist das stärkste Argument für einen anderen Umsetzungsweg?“

Keine Zugangsdaten, Tokens oder echten Firmendaten in den Prompt geben.
