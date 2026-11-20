# 4 · Entscheidung zum Umsetzungsweg

*Sprint 1, Entwurf vom 9.11.2026.*

## Gewählter Weg

**Benannter Hybrid: n8n für Auslöser, Integrationen und menschliche Freigabe; eine JavaScript-App (Node.js) für KI-Analyse, Sicherheitsprüfung, Planung und Cockpit.**

| Teil | Wo | Was |
|---|---|---|
| Mail-Eingang, Zeitpläne, Freigabe-Mails, Fehler-Mails | **n8n** (3 Workflows) | Gmail Trigger, HTTP Request, IF, Webhook, Gmail „Send and Wait“, Schedule Trigger |
| KI-Analyse mit Werkzeugen | **App** | Claude oder Gemini, festes JSON-Schema, Rückfall Regeln |
| Prüfung, Priorität, Neuplanung, Alternativen | **App** | deterministischer, getesteter Code |
| Entscheidung | **Mensch** | im Cockpit oder per Freigabe-Mail aus n8n |

Grundsatz: **Die KI liest und schlägt vor, fester Code rechnet und ändert, ein Mensch entscheidet.**

## Begründung nach den fünf Faktoren des Kurses

| Faktor | Bewertung für dieses Problem |
|---|---|
| **Form des Problems** | Ausgelöste Abfolge (neue Mail) mit einem schwierigen Mittelteil: Die Auswirkung eines Ereignisses auf einen Plan mit Kapazität, Schichten, Personal und Material muss **berechnet** werden. Das ist keine Kette aus „abrufen, umformen, senden“, sondern ein kleines Planungsprogramm. Davor und danach (Mail rein, Freigabe raus) ist es klassische n8n-Arbeit. |
| **Integrationen** | Gmail, Zeitpläne und Freigabe-Mails haben fertige n8n-Nodes, deshalb dort. Für das ERP gibt es keinen Connector (es ist ein Simulator), daher liegt es als SQLite-Datenbank direkt bei der Planungslogik. |
| **Deployment** | Lokal per `start.cmd` (für Abschluss und Demo ausreichend) und als Docker-Stack in Portainer neben der vorhandenen n8n-Instanz im selben Netz. Nutzer erreichen das Cockpit im Browser, n8n spricht die App per HTTP mit API-Schlüssel an. |
| **Wartbarkeit in 6 Monaten** | Planungslogik als Code mit 50 Tests ist leichter änderbar als 30 verkettete Code Nodes ohne Tests. Nachteil: Pflege braucht JavaScript-Kenntnis. Ausgleich: n8n-Teil bleibt bewusst einfach (nur fertige Nodes). |
| **Eigene Fähigkeiten** | n8n aus Term 1 bis 4 (Störungsassistent mit Freigabe-Rückkanal), Copilot Studio aus Term 5. JavaScript mit KI-Unterstützung geschrieben: Das ist das größte Umsetzungsrisiko, deshalb Tests vor jeder Änderung und nur Code, den ich erklären kann. |

## Ernsthaft erwogene und verworfene Alternativen

| Alternative | Warum verworfen |
|---|---|
| **Alles in n8n** (AI Agent Node, viele Code Nodes, Daten in Google Sheets) | Planung mit Kapazität, Personal-Matching und Was-wäre-wenn wäre auf viele Code Nodes verteilt und kaum testbar. Der Kurs sagt: Code Node nur, wenn die Logik sonst unklar oder nicht testbar wird. Hier trifft das auf den Kern zu. |
| **KI-Analyse im n8n AI Agent Node, Planung in der App** | Ernsthaftester Gegenkandidat, weil n8n dann wirklich den KI-Teil trägt. Verworfen, weil Rückfall auf Regeln, Tagesbudget, Circuit Breaker, Schwärzung und die Evaluation mit demselben Code in der App zusammen getestet werden. **Plan B**, falls die Lehrkraft n8n als Kern verlangt: AI Agent Node in Workflow 1, Werkzeuge `erp_suchen` und `wissen_suchen` als HTTP-Tools zur App, Ergebnis per HTTP an die App. |
| **Copilot Studio** (wie Term 5) | Kein Microsoft 365 im Pilot, Gmail und n8n sind vorhanden; Kosten je Credit; Planungslogik müsste trotzdem extern laufen. |
| **Ohne KI, nur Regeln** | Erreicht schon 19 von 20 im Testset. Scheitert aber an englischen Mails und an freien Formulierungen, die nicht im Regelwerk stehen. Bleibt deshalb als Rückfallebene erhalten, nicht als Hauptweg. |
| **KI schreibt direkt ins ERP** | Prompt Injection könnte Termine ändern. Schreiben nur durch Code nach Prüfung und durch Freigabe. |

## Offene Frage an die Lehrkraft (LS1)

Die Lektionen nennen n8n als Kernplattform, die Abgabeseite erlaubt „n8n, bestehende AI-Tools, Python, JavaScript oder eine passende Kombination“. Dieser Hybrid nutzt die zweite Regel. Wenn die Lehrkraft die KI-Analyse in n8n sehen will, wird Plan B umgesetzt (Aufwand geschätzt 1 bis 2 Tage).

## Stresstest (Gegenargument)

*Stärkstes Argument für einen anderen Weg:* „Das ist eine Node-App mit n8n als Postbote. Ein Bewerter des n8n-Capstones sieht wenig n8n.“ Antwort: Die n8n-Teile tragen genau das, was n8n gut kann und was für den Nutzen entscheidend ist (echter Mail-Eingang, Freigabe durch den Menschen per Mail). Das Gegenargument bleibt teilweise berechtigt; deshalb gibt es Plan B und die Frage in LS1.
