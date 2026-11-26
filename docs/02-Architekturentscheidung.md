# Architecture Decision Brief

## Kontext
Mails sind unstrukturiert, ERP-Daten und Planung sind strukturiert. Fehler der KI dürfen nie unbemerkt ins ERP oder zum Kunden gelangen.

## Entscheidung
**Ein Agent mit Werkzeugen plus fester Workflow** (Muster „Workflow plus Agent“):

1. **Eingang** (n8n, IMAP, Ordner, Simulator) bringt jede Mail in dieselbe Form (Intake).
2. **Agent** (Claude oder Gemini) mit nur lesenden Werkzeugen `erp_suchen` und `wissen_suchen` liefert über `analyse_speichern` ein festes JSON (Vertrag/Schema). Iterationsgrenze 8 im Code.
3. **Router:** Die erkannte Kategorie bestimmt den weiteren Weg (Lieferverzug, Störung, Abruf, Reklamation ...).
4. **Evaluator (deterministisch):** Schema-Prüfung, Konfidenzschwelle, ERP-Abgleich und Vertrauensprüfung des Absenders.
5. **Planung und Alternativen** sind fester, getesteter Code mit Was-wäre-wenn-Rechnung.
6. **Mensch** entscheidet im Cockpit oder per Freigabe-Mail (n8n).

Gemeinsames Ausgabeformat für Claude, Gemini und Regeln (`src/ai/schema.js`), damit jeder Weg austauschbar ist und die Rückfallebene immer funktioniert.

## Verworfene Alternativen
| Alternative | Warum verworfen |
|---|---|
| Multi-Agenten-System (je Kategorie ein Spezialist) | Kein belegter Bedarf: ein gut beschriebener Agent schafft alle Kategorien (Evaluation). Mehr Kosten, mehr Latenz, schwerer zu debuggen. |
| KI schreibt direkt ins ERP (Werkzeug „Termin ändern“) | Prompt Injection könnte das ERP verändern. Schreibende Werkzeuge nur mit Freigabe, daher Code statt KI. |
| Alles in n8n (LLM-Node + Code-Nodes) | Planung mit Kapazität, Personal-Matching und Was-wäre-wenn ist in Code besser testbar (81 automatische Tests). n8n übernimmt, was es gut kann: Trigger, Gmail, Zeitpläne, Freigaben. |
| Copilot Studio | Gute Wahl bei Microsoft 365. Hier fehlt M365, Gmail und n8n sind vorhanden; zudem Kosten pro Credit. |
| Nur Vektordatenbank mit Embeddings für RAG | Für 7 Handbuchdokumente überdimensioniert. Der eingebaute Assistent nutzt BM25: lokal, kostenlos, erklärbar, auch ohne KI-Anbieter verfügbar. Grenze: Synonyme, teils durch Synonymliste ausgeglichen. Ergänzt wurde später der n8n-Chat (Workflow 4 und 5) mit Qdrant, um den Weg über Embeddings zu zeigen; die Kernstrecke hängt nicht davon ab. |

## Kipp-Kriterien (wann neu entscheiden?)
- Erkennungsqualität laut Feedback dauerhaft unter 80 Prozent in einer Kategorie: Spezialisierten Agenten oder Few-Shot-Beispiele je Kategorie prüfen.
- Wissensbasis über 100 Dokumente oder viele Treffer-Lücken im Assistenten: Embedding-Suche (Qdrant, im n8n-Chat schon vorhanden) auch im eingebauten Assistenten einsetzen.
- Mehr als ein Werk oder mehrstufige Arbeitspläne: Optimierungsverfahren statt Heuristik.

## Zustand und Gedächtnis
| Was | Art | Lebensdauer | Wer schreibt |
|---|---|---|---|
| Planungsläufe, Vorschläge, Aufgaben | Zustand | bis erledigt | Code, Mensch |
| Chatverlauf Assistent | Kurzzeitgedächtnis je Session-ID | 7 Tage, Fenster 6 Beiträge | Nutzer, Assistent |
| Protokoll (events), KI-Aufrufe (ai_calls) | Audit | dauerhaft (Löschkonzept offen) | System |
| Firmenhandbuch | Wissensbasis | versioniert als Dateien | Fachabteilung |
