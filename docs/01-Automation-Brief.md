# Automation Brief: KI-Produktionsassistent

Fiktives Unternehmen: Musterwerk Metall GmbH, Umformtechnik, Zulieferer der Automobilindustrie (Vorbild: mittelständischer Metallzulieferer im Murgtal, alle Daten erfunden).

## Problem
Die Disposition (2 Personen) verbringt nach eigener Schätzung **3 bis 4 Stunden pro Tag** damit, Mails von Lieferanten, Kunden und internen Abteilungen zu lesen, Wichtiges herauszufiltern und die Produktionsplanung in Excel anzupassen, **weil** Informationen unstrukturiert per Mail kommen und die Auswirkung auf die Planung von Hand nachgerechnet werden muss. **Folge:** Lieferverzüge werden spät erkannt, Kunden spät informiert, Vertragsstrafen und Sonderfrachten drohen. (Zahlen sind Annahmen für den Projektfall.)

Nicht-Ziel: Der Assistent ersetzt weder ERP noch Disponenten und trifft keine Entscheidungen mit Außenwirkung.

## Lösung
| Schritt | Art | Begründung |
|---|---|---|
| Mail abholen (Gmail per n8n, IMAP, Ordner) | Automatik | immer gleich, regelbasiert |
| Zusammenfassen, Kategorie, Aufgaben, Fristen, Ereignisse erkennen | **KI** (Claude oder Gemini, Rückfall Regeln) | Sprache ist vielfältig |
| Priorität (Eisenhower-Matrix) | Regel auf KI-Einschätzung | nachvollziehbar und einheitlich |
| Abgleich mit ERP, Vertrauensprüfung | Logik | Fakten statt Vermutung |
| Neuplanung, Alternativen durchrechnen | Logik (Planungsheuristik) | rechenbar, testbar |
| Ersatzmaterial, Auftrag, Bestellung freigeben | **Mensch** | folgenreich, teils unumkehrbar |
| Kundeninformation | Mensch (Aufgabe vom System) | Beziehung, Haftung |

Werkzeugwahl nach den drei Cs: **Context** (lange Mails und strukturierte Ausgabe: Claude), **Connectivity** (Gmail, Zeitpläne, Freigabe-Mails: n8n), Kosten (Gemini Flash als günstige Alternative, Regeln offline).

## Machbarkeit und Risiko
Datenreife: Stammdaten im ERP vorhanden (hier simuliert). Risiken: falsche Erkennung (Gegenmaßnahme: Konfidenzschwelle, Vertrauensprüfung, Mensch entscheidet), Prompt Injection (nur lesende KI-Werkzeuge), Datenschutz (Schwärzung, AVV), Kosten (Tagesbudget mit harter Grenze).

## Wert und nächste Schritte
Siehe [05 Kosten und Nutzen](05-Kosten-und-Nutzen.md). Erster Schritt: 4 Wochen Pilot mit einem Test-Postfach (Gmail, Plus-Adresse), Messung von Erkennungsqualität (Feedback im Postfach) und Zeitersparnis. Verantwortlich: Projektleitung (Andreas), Start nach Freigabe.
