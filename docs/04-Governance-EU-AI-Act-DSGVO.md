# Governance: EU AI Act und DSGVO

Hinweis: Einschätzung im Rahmen eines Lernprojekts, keine Rechtsberatung. Vor echtem Einsatz Prüfung durch Datenschutz und Recht.

## Faktentabelle
| Merkmal | Ausprägung |
|---|---|
| Zweck | Mails zusammenfassen und priorisieren, Produktionsplanung unterstützen |
| Nutzer | Disposition, Einkauf, Vertrieb, Qualität (intern) |
| Betroffene | Absender der Mails, Mitarbeitende (Schichtplanung) |
| Daten | Geschäftsdaten, Kontaktdaten, Abwesenheiten (ohne Grund) |
| Kanal | Web-Oberfläche intern, Mail (n8n) |
| Entscheidungen | nur Vorschläge, Menschen entscheiden |

## EU AI Act
- **Rolle:** Musterwerk ist **Betreiber** (Deployer). Anbieter der Modelle: Anthropic bzw. Google (GPAI-Pflichten dort). Da Musterwerk das System selbst zusammenbaut, ist zu prüfen, ob es für das Gesamtsystem auch Anbieterpflichten trägt (Prüfpunkt Recht).
- **Risikoklasse:** keine verbotene Praxis, nicht in Anhang III (keine Entscheidungen über Beschäftigte, Kredit, Zugang). Die Schichtplanung nutzt Abwesenheiten, bewertet aber keine Personen. Einordnung: **minimales Risiko**, der Chat-Assistent mit **Transparenzpflicht** (Nutzer müssen wissen, dass sie mit einer KI sprechen).
- **Umgesetzt:** KI-Kennzeichnung an Zusammenfassungen, Assistentenantworten, Briefing und Freigabe-Mails. KI-Kompetenz (Art. 4): Kurzschulung im Pilot.

## DSGVO
| Thema | Umsetzung | Offen |
|---|---|---|
| Rechtsgrundlage | berechtigtes Interesse (Art. 6 Abs. 1 f), Beschäftigtendaten § 26 BDSG | Abwägung dokumentieren |
| Zweckbindung | nur Disposition und Planung | |
| Datenminimierung | Schwärzung vor KI-Versand, Abwesenheit ohne Grund, Plus-Adresse filtert Testmails | Namen werden nicht geschwärzt |
| **Gesundheitsdaten (Art. 9)** | Abwesenheit wird ohne Grund gespeichert | Mailtext einer Krankmeldung enthält „krank“: Personalabteilung soll nur „abwesend bis“ schreiben; Löschfrist für Mails festlegen |
| Aufbewahrung | Chat 7 Tage | Mails und Protokoll: Löschkonzept (Vorschlag 90 Tage) |
| Auftragsverarbeitung | | AVV mit Anthropic oder Google vor Echtbetrieb, Datenregion prüfen |
| DPIA-Screening | kein Profiling, keine automatisierten Entscheidungen mit Rechtswirkung | Ergebnis: voraussichtlich keine volle DSFA nötig, Begründung dokumentieren |

## Eigentümer-Matrix
| Rolle | Person (Projekt) | Aufgabe |
|---|---|---|
| Fachlicher Eigentümer | Leitung Disposition | Zweck, Freigabe von Änderungen |
| Technischer Betrieb | IT / Projektleitung | Container, Schlüssel, Updates, Runbook |
| Wissensbasis | Qualität und Einkauf | Handbuch aktuell halten |
| Datenschutz | DSB | AVV, Löschkonzept |

## Risikoregister (Auszug)
| Risiko | Kontrolle | Rest |
|---|---|---|
| Falsche Erkennung führt zu falschem Plan | Konfidenzschwelle, ERP-Abgleich, Feedback, Evaluation | einzelne Fehler bei Randfällen |
| Prompt Injection | lesende Werkzeuge, Vertrauensprüfung | Social Engineering an Menschen bleibt |
| Abhängigkeit vom KI-Anbieter | Rückfall auf Regeln, zweiter Anbieter (Gemini/Claude) | Qualität offline geringer |
| Kostenexplosion | Tagesbudget hart | Budget zu niedrig bremst Nutzen |
| Automatisierungsgläubigkeit | Kennzeichnung „bitte prüfen“, Vorschläge statt Aktionen | Schulung nötig |
