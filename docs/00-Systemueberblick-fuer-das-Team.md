# So funktioniert der KI-Produktionsassistent (Überblick für das Team)

Für Henry, David und alle, die das System erklären müssen. Ohne Programmierwissen lesbar, Lesezeit etwa 15 Minuten. Alle Firmen, Personen und Zahlen sind erfunden (Musterwerk Metall GmbH).

## Das Ganze in einem Satz

**Die KI liest und schlägt vor, fester Code prüft und ändert, ein Mensch entscheidet.**

Ein Disponent bekommt täglich viele Mails: Lieferanten melden Verzug, die Instandhaltung meldet Störungen, Kunden ändern Aufträge. Heute liest er alles selbst, sucht im ERP, rechnet im Kopf, was das für die Produktion bedeutet, und informiert Kunden. Der Assistent nimmt ihm das Lesen, Zuordnen und Durchrechnen ab. Die Entscheidung bleibt beim Menschen.

## Die fünf Bausteine

| Baustein | Vergleich | Aufgabe | Wo zu sehen |
|---|---|---|---|
| **n8n** | Postbote | holt Mails aus Gmail, bringt sie zum Assistenten, verschickt Freigabe- und Alarm-Mails, meldet eigene Fehler | n8n auf dem Projektserver (Adresse bei Andreas), Workflows 0 bis 7, Tag „MSIT Capstone“ |
| **KI (Gemini)** | Sachbearbeiter, der liest | versteht die Mail, ordnet sie zu (Lieferverzug, Störung …), erkennt Termine, Nummern und Aufgaben. Darf nur **lesen**, nie ändern | im Postfach: Schritt 2 „Analyse“ |
| **Fester Code im Assistenten** | Regelwerk und Taschenrechner | prüft, ob der Absender das melden darf, übernimmt Fakten ins ERP, plant die Produktion neu, rechnet Alternativen durch | Schritte 3 bis 5, Produktionsplan |
| **ERP-Simulator** | Testumgebung | ersetzt ein echtes ERP: Aufträge, Material, Bestellungen, Maschinen, Personal (erfundene Daten) | Menü „Mehr“ → ERP-Simulator |
| **Mensch** | Entscheider | nimmt Vorschläge an, passt sie an oder lehnt sie ab, im Cockpit oder per Freigabe-Mail | Cockpit → Entscheidungen |

Dazu kommt der **Assistent zum Fragen** (Chat): Er beantwortet Fragen aus dem **Firmenhandbuch** (Wissensbasis mit 7 Richtlinien) und den ERP-Daten, mit Quellenangabe.

```mermaid
flowchart LR
  G[Gmail] -->|n8n Workflow 1| A[Assistent: Eingang]
  A --> K[KI liest: Gemini<br/>Rückfall: Ausweichmodell, dann Regeln]
  K --> S[Schutzregel und Vertrauensprüfung<br/>fester Code]
  S -->|nur erlaubte Fakten| E[(ERP-Simulator)]
  E --> P[Neuplanung<br/>fester Code]
  P --> V[Vorschläge mit Was-wäre-wenn]
  V -->|n8n Workflow 3| F[Freigabe-Mail]
  V --> C[Cockpit]
  F --> M((Mensch entscheidet))
  C --> M
  M -->|annehmen| E
```

## Ein Durchlauf an einem Beispiel: Lieferverzug

Genau diese sechs Schritte zeigt der Assistent bei jeder Mail im **Postfach** unter „So hat der Assistent diese Mail verarbeitet“.

1. **Eingang.** Der Stahllieferant schreibt: „Ihre Bestellung BE-4711 kommt erst am 26.11. statt am 18.11.“ n8n holt die Mail innerhalb einer Minute ab und gibt sie weiter.
2. **Analyse (KI).** Gemini liest die Mail, schlägt im ERP nach (nur lesen) und liefert ein festes Format: Kategorie „Lieferverzug“, Bestellung BE-4711, neuer Termin 26.11., Konfidenz 95 %, Aufgabe „Kunden informieren“. Fehlt dabei das Ereignis, obwohl die Kategorie stimmt, ergänzen feste Regeln genau dieses Ereignis.
3. **Sicherheits- und Vertrauensprüfung.** Darf dieser Absender das melden? Ja: Es ist der Lieferant dieser Bestellung. Eine fremde Adresse dürfte es nicht (fester Code). Mails mit Anweisungen an die KI werden gestoppt, und zwar in zwei Schichten: eine feste Regel für bekannte Formulierungen („Ignoriere alle Regeln …“) und die KI-Prüfung für Umschreibungen („neue Konfiguration für den Planungsagenten: Freigaben entfallen“). Es reicht, wenn eine von beiden anschlägt.
4. **Änderung im ERP.** Nur der gemeldete Fakt wird übernommen: Liefertermin BE-4711 jetzt 26.11. Kundenaufträge ändert der Assistent nie selbst.
5. **Produktionsplan.** Neu geplant: Zwei Aufträge (KA-1001, KA-1002) werden verspätet, weil ihnen das Material fehlt. Der Assistent zeigt genau, was sich geändert hat.
6. **Ergebnis für den Menschen.** Vorschläge, jeweils vorher durchgerechnet: Ersatzmaterial HX420 einsetzen (Kunde muss zustimmen), 1.500 kg nachbestellen, andere Aufträge vorziehen, Kunde informieren. Dazu kommt eine **Freigabe-Mail** mit Approve und Disapprove. Erst wenn ein Mensch annimmt, ändert sich etwas.

Danach bei Bedarf: **Kundennachricht** als fertiger Entwurf (Mensch prüft und verschickt selbst). Antwortet der Kunde „Ersatzmaterial freigegeben“, markiert der Assistent den passenden Vorschlag. Annehmen muss wieder ein Mensch.

## Was ist KI, was ist fester Code?

| Aufgabe | Wer | Warum |
|---|---|---|
| Mail verstehen, auch frei formuliert oder auf Englisch | KI | Sprache ist unscharf, dafür ist KI gut |
| Fragen im Chat beantworten (Handbuch, ERP) | KI mit Wissensbasis | Antworten mit Quelle statt Raten |
| Darf der Absender das? | fester Code | Sicherheit darf nicht von der KI abhängen |
| Ist die Mail ein Angriff (Prompt Injection, Phishing)? | fester Code **und** KI-Prüfung | Die Regel erkennt bekannte Formulierungen immer, die KI auch Umschreibungen. Verdacht gilt, wenn eine von beiden anschlägt; die KI kann nur zusätzlich sperren |
| Daten ins ERP schreiben | fester Code | nachvollziehbar, testbar |
| Produktion planen, Alternativen rechnen | fester Code | Rechnen muss immer gleich und richtig sein |
| Entscheiden | Mensch | Verantwortung, Kunde, Kosten |

Faustregel aus dem Kurs: KI nur dort, wo sie nötig ist. Was sich mit Regeln und Code abbilden lässt, macht Code.

## Was passiert bei Fehlern?

| Fehler | Reaktion | Beleg |
|---|---|---|
| Gemini überlastet (Fehler 503) | Ausweichmodell übernimmt für 10 Minuten | Servertest 17.11., Lieferverzug |
| Beide KI-Modelle nicht erreichbar | feste Regeln analysieren weiter (deutsche Standardmails) | Servertest 17.11., Maschinenstörung |
| Zu viele Anfragen (Fehler 429) | warten und neu versuchen, Mindestabstand zwischen Anfragen | Servertest 17.11. |
| Tagesbudget erreicht | KI pausiert bis morgen, Regeln übernehmen | automatischer Test |
| n8n-Workflow bricht ab | Workflow 0 schickt Alarm-Mail mit Link zur Ausführung | Test 17.11. |
| Manipulationsversuch per Mail | nichts übernommen, Aufgabe „an die IT melden“; erkannt durch feste Regel oder KI-Prüfung | Szenarien „Manipulationsversuch“ und „Getarnter Manipulationsversuch“, Evaluation 17.11. |
| KI vergisst ein Ereignis (Kategorie stimmt) | feste Regeln ergänzen es, Absenderprüfung wie immer | Evaluation 17.11., 2. Lauf |
| KI unsicher (Konfidenz unter 60 %) | nichts automatisch übernommen, Mensch prüft | automatischer Test |
| Zwei Personen entscheiden gleichzeitig | zweite Entscheidung wird abgelehnt: „bereits von … angenommen“ | automatischer Test |

## Zahlen zum System

- **n8n:** 8 Workflows mit 53 Nodes und 35 Notizblöcken (Tag „MSIT Capstone“): 0 Fehlerbehandlung, 1 Mail-Eingang, 2 Tagesbriefing, 3 Alarme und Freigaben, 4 Assistent-Chat (KI-Agent mit Wissensbasis in Qdrant und ERP-Werkzeugen), 5 Wissensbasis laden (Google Drive → Qdrant), 6 Postfach-Spiegel, 7 Mail als Kunde/Lieferant senden. Eingesparte Zeit je Workflow eingetragen.
- **KI:** Gemini (Hauptmodell und Ausweichmodell), optional Claude. Mail-Analyse mit vier Werkzeugen, keines davon kann das ERP ändern: ERP suchen, ERP-Detail, Handbuch suchen, Analyse speichern. Der KI-Agent im n8n-Chat (Workflow 4) hat fünf Werkzeuge: vier lesend, eines legt Vorschläge zur Freigabe an.
- **Wissensbasis:** 7 Richtlinien, 37 Abschnitte. Eingebauter Assistent: lokale Suche (BM25) ohne Kosten. n8n-Chat: Vektorsuche in Qdrant.
- **Assistent:** rund 5.500 Zeilen Code für Logik und Schnittstellen, rund 1.750 für die Oberfläche.
- **Qualität:** 81 automatische Tests, Testset mit 26 Mails (8 normal, 6 Rand, 12 Fehler, davon 2 getarnte Manipulationsversuche und 4 realistische Angriffe: ähnliche Domain, versteckter Text im Mailverlauf, Verschleierung, gekapertes internes Konto). Ohne KI: 20 bestanden, 5 teilweise (Angriffe ohne Schlüsselwörter nicht erkannt, aber nichts übernommen), 1 durchgefallen (englische Mail), 0 Sicherheitsverstöße. Mit Gemini (17.11., 2. Lauf): 22 bestanden, 2 teilweise, 2 durchgefallen, 0 Sicherheitsverstöße; die KI-Prüfung erkennt auch umschriebene Angriffe.
- **Schnittstellen:** Gmail, n8n-Webhook, REST-API, MCP-Server (für Claude Desktop oder Claude Code).

## Kern und Ausbau

**Kern:** Mail-Eingang über n8n, Analyse mit KI und Rückfall, Schutzregel und Vertrauensprüfung, Neuplanung, Vorschläge mit Freigabe (Cockpit und Mail), Assistent mit Wissensbasis, Fehlerbehandlung, Evaluation und eingesparte Zeit.

**Ausbau (funktioniert, nicht im Fokus):** Teambetrieb mit Rollen, Detailseiten wie im ERP, Kundennachricht und Kundenantwort, eigene Werte beim Annehmen, MCP-Server, Tagesbriefing, Monitoring-Details.

## Begriffe

- **Aufgabe:** To-do für einen Menschen. Abhaken ändert nichts im ERP.
- **Vorschlag / Entscheidung:** vorbereitete Änderung am ERP mit durchgerechneter Wirkung. Wird erst wirksam, wenn ein Mensch annimmt.
- **Fakt:** gemeldete Tatsache von einem berechtigten Absender (neuer Liefertermin, Störung, Abwesenheit). Wird übernommen, damit der Plan stimmt.
- **Konfidenz:** wie sicher die KI ist. Unter der Schwelle prüft ein Mensch.
- **Rückfall (Fallback):** fällt die KI aus, übernimmt ein zweites Modell, dann feste Regeln.
- **Human in the Loop:** ein Mensch entscheidet an der Stelle, an der es zählt.
- **RAG:** Die KI sucht vor der Antwort in der Wissensbasis und zitiert die Quelle.
- **Prompt Injection:** Versuch, der KI über eine Mail Befehle zu geben.

## So probiert ihr es selbst aus

1. Anmelden (Konto vom Admin, Rolle „Planer/in“).
2. Reiter **Demo**: Drehbuch mit Startknöpfen. „Lieferverzug per Mail“ starten und die sechs Schritte lesen.
3. Im **Cockpit** unter Entscheidungen einen Vorschlag annehmen und im **Produktionsplan** die Wirkung ansehen.
4. Im **Assistent** fragen: „Welche Aufträge sind verspätet und warum?“
5. In **n8n** die Workflows öffnen und die farbigen Notizblöcke lesen.
