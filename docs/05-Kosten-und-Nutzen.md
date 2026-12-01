# Kosten und Nutzen

Alle Zahlen sind **Annahmen** für den Projektfall, markiert nach Beweiskraft: **gemessen** (aus dem Prototyp), **geschätzt** (begründete Annahme), **unbewiesen** (muss der Pilot zeigen). Formel: Tokens je Lauf mal Läufe je Monat mal Preis.

## KI-Kosten je Mail
Annahme je Mail-Analyse (Agent mit 2 bis 3 Runden, Werkzeugergebnisse, Schema): **12.000 Eingabe-Tokens, 1.500 Ausgabe-Tokens** (geschätzt; im Betrieb im Reiter Monitoring **gemessen** ablesbar).

| Modell | Preis je 1 Mio. Tokens (Ein/Aus) | Kosten je Mail |
|---|---|---|
| Claude Opus 5.5 | 4 $ / 20 $ | 0,078 $ |
| Claude Sonnet 5.5 | 2 $ / 10 $ | 0,039 $ |
| Claude Haiku 5.5 | 0,10 $ / 0,50 $ | 0,002 $ |
| Gemini Flash (Preis im Code als Annahme hinterlegt) | 0,10 $ / 0,40 $ | 0,002 $ |

## Drei Szenarien (21 Arbeitstage je Monat)
| Szenario | relevante Mails je Tag | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 |
|---|---|---|---|---|
| niedrig | 50 | 82 $ | 41 $ | 2 $ |
| **Basis** | **150** | **246 $** | **123 $** | **6 $** |
| hoch | 400 | 655 $ | 328 $ | 17 $ |

Dazu Assistent (Chat): 30 Fragen je Tag, ca. 0,03 $ je Frage mit Opus, rund 20 $ im Monat. Das Modell ist der größte Kostenhebel. Empfehlung: Evaluation mit Haiku oder Gemini Flash laufen lassen; wenn das Testset gleich gut besteht, das günstige Modell nehmen (Entscheidung nach Belegen, nicht nach Gefühl).

## Gesamtkosten (TCO), Basis-Szenario mit Sonnet 5.5
| Posten | einmalig | monatlich |
|---|---|---|
| Umsetzung und Integration an echtes ERP (20 Personentage zu 600 €) | 12.000 € | |
| Schulung und Einführung | 1.000 € | |
| KI-Kosten (Mail + Chat) | | 125 € |
| Betrieb und Pflege (2 Stunden je Woche zu 45 €) | | 390 € |
| Hosting (vorhandener Server) | | 20 € |
| **Summe** | **13.000 €** | **535 €** |

## Nutzen (geschätzt bzw. unbewiesen)
| Nutzen | Annahme | je Monat |
|---|---|---|
| Zeitersparnis Disposition | 1 Minute je Mail, 150 Mails, 21 Tage, 45 €/h (unbewiesen) | 2.363 € |
| Vermiedene Sonderfracht | 1 früh erkannter Lieferverzug je Monat, 800 € (unbewiesen) | 800 € |
| **Summe** | | **3.163 €** |

## ROI über 3 Jahre
- Nutzen: 36 × 3.162,50 € = 113.850 €
- Kosten: 13.000 € + 36 × 535 € = 32.260 €
- **ROI = (Nutzen minus Kosten) geteilt durch Kosten = 253 %**, Gewinnschwelle nach etwa **5 Monaten** (13.000 € / 2.628 € Überschuss je Monat).

## Sensitivität
Die Zeitersparnis je Mail verschiebt das Ergebnis am stärksten: bei 0,5 Minuten sinkt der Überschuss auf rund 1.445 € je Monat, Gewinnschwelle nach 9 Monaten. Bei Opus statt Sonnet steigen die Kosten um rund 125 € je Monat, die Gewinnschwelle verschiebt sich kaum. Deshalb misst der Pilot zuerst die Zeitersparnis (Stichprobe: Bearbeitungszeit je Mail vorher und nachher).

## Kapazitätsplan
| Schwelle | Aktion | verantwortlich |
|---|---|---|
| Tagesbudget 80 Prozent erreicht | Warnung im Monitoring | Betrieb |
| Tagesbudget erreicht | automatisch regelbasiert bis Mitternacht (harte Grenze) | System |
| Kosten je Mail über 0,10 $ | Ursache prüfen (Schleife, Prompt, Modell) | Betrieb |
