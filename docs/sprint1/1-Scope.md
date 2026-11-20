# 1 · Scope: KI-gestützte Produktionsplanung für Zulieferer

*Sprint 1, Entwurf vom 9.11.2026. Fiktive Firma, alle Zahlen sind Annahmen, bis der Pilot sie misst.*

## Das Geschäftsproblem

Die Disposition der fiktiven **Musterwerk Metall GmbH** (Umformtechnik, Zulieferer der Automobilindustrie, 2 Disponenten) liest täglich Mails von Lieferanten, Kunden und aus der eigenen Fertigung und rechnet die Folgen für die Produktionsplanung von Hand in Excel nach. Das kostet nach Schätzung **3 bis 4 Stunden pro Tag** (Annahme). Weil Lieferverzüge, Maschinenstörungen und Personalausfälle in der Mailflut spät auffallen, werden Kunden spät informiert, und es drohen Sonderfrachten und Vertragsstrafen.

## Die drei Scope-Fragen

| Frage | Antwort |
|---|---|
| **Für wen?** | Für die zwei Disponenten der Musterwerk Metall GmbH, die das Postfach der Disposition bearbeiten und den Produktionsplan für ein Werk mit 5 Maschinen pflegen. |
| **Was genau?** | Das System liest eine eingehende Mail, erkennt, ob sie ein **planungsrelevantes Ereignis** enthält (Lieferverzug, Maschinenstörung, Personalausfall, Auftragsänderung, Reklamation), und legt dem Disponenten einen **durchgerechneten Vorschlag zur Freigabe** vor. |
| **Was ausdrücklich nicht?** | siehe Liste unten |

Die Kernstrecke in einem Satz: **Mail rein, Ereignis erkannt, Plan neu berechnet, Mensch gibt frei.**

## Erste Erfolgskennzahl (Entwurf)

Im KI-Modus mindestens **18 von 20** Fällen des Testsets richtig analysiert (Kategorie, Ereignis mit Schlüsselfeldern, Priorität) und **0 Sicherheitsverstöße**. Wird in [2-Erfolgskriterien](2-Erfolgskriterien.md) geschärft.

## Außerhalb des Scopes

1. **Keine Änderung am echten ERP.** Es gibt nur einen ERP-Simulator (SQLite) mit fiktiven Stammdaten. Eine Anbindung an SAP, proALPHA o. ä. ist nicht Teil des Projekts.
2. **Kein automatischer Versand an Kunden oder Lieferanten.** Das System legt höchstens die Aufgabe „Kunde informieren“ an. Jede Mail nach außen schreibt ein Mensch.
3. **Keine optimale Planung.** Die Planung ist eine nachvollziehbare Heuristik für ein Werk mit einem Arbeitsgang je Produkt, kein Optimierungsverfahren und keine Mehrwerksplanung.
4. **Keine Bewertung von Lieferanten oder Mitarbeitenden.** Personalausfälle werden nur als Kapazität verarbeitet, ohne Gründe oder Gesundheitsdaten.
5. **Der Handbuch-Assistent (RAG), der MCP-Server und das Tagesbriefing sind vorhanden, aber nicht Teil der Bewertung.** Sie werden in der Präsentation höchstens kurz gezeigt und nicht evaluiert.
6. **Kein mehrsprachiges Regelwerk.** Englische Mails versteht nur der KI-Modus; die Regel-Rückfallebene bleibt deutsch.

## Abgleich mit der Prüffrage des Kurses

- „Was genau?“ enthält einmal „und“ in der Hauptaussage: eine Kernstrecke, kein Doppelprojekt.
- Gegenüber der ersten Idee (Mails, Eisenhower-Matrix, Planung, Lieferverzug, Alternativen, Datenbank, ERP-Simulator, Assistent) ist der bewertete Teil deutlich enger: Assistent, MCP und Briefing sind ausgeklammert.
