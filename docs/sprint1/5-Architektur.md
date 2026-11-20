# 5 · Architektur

*Sprint 1, Entwurf vom 9.11.2026. Das Diagramm zeigt den Stand des Gebauten und wird vor der Abgabe aktualisiert.*

## Datenflussdiagramm (Kernstrecke)

```mermaid
flowchart LR
  subgraph N8N["n8n (Docker, Portainer)"]
    T["1 Gmail Trigger<br/>Postfach +produktion"] --> H["2 HTTP Request<br/>POST /api/emails"]
    H --> I{"3 Analyse ok?"}
    I -- nein --> FM["Gmail: Fehler melden"]
    W["Webhook vom Assistenten"] --> V{"Ist Vorschlag?"}
    V -- ja --> SW["Gmail Send and Wait<br/>Freigabe-Mail"]
    V -- nein --> AL["Gmail: Alarm"]
    SW --> F{"Freigegeben?"}
    F -- ja --> AN["HTTP: annehmen"]
    F -- nein --> AB["HTTP: ablehnen"]
  end

  subgraph APP["JavaScript-App (Node.js, Port 3080)"]
    IN["4 Intake + Schwärzung"] --> KI["5 KI-Agent<br/>Claude / Gemini<br/>nur lesende Werkzeuge"]
    KI --> SC["6 Schema + Konfidenz"]
    KI -. Fehler, Budget, Timeout .-> RG["7 Regel-Rückfall"]
    RG --> SC
    SC --> VT["8 Vertrauensprüfung<br/>+ ERP-Abgleich"]
    VT --> PR["9 Priorität"]
    VT --> PL["10 Neuplanung"]
    PL --> ALT["11 Alternativen<br/>Was-wäre-wenn"]
    ALT --> NO["12 Benachrichtigung"]
    PR --> CO["14 Cockpit"]
    ALT --> CO
  end

  DB[("15 ERP-Simulator<br/>SQLite, synthetisch")]
  KI -. erp_suchen .-> DB
  VT <--> DB
  PL <--> DB

  H --> IN
  NO -- "Webhook + Token" --> W
  AN --> DB
  AB --> CO
  CO --> M(["Disponent entscheidet"])
  SW --> M
```

Die Nummern entsprechen den Komponenten in [3-Komplexitaetsuebersicht](3-Komplexitaetsuebersicht.md).

## Ein Auslöser vom Anfang bis zum Ende

Beispiel: Lieferant meldet „Bestellung BE-4711 kommt erst in 6 Tagen“.

1. **Gmail Trigger** findet die neue Mail im Postfach `+produktion`.
2. **HTTP Request** schickt Absender, Betreff und Text mit API-Schlüssel an `POST /api/emails`.
3. **Intake** bringt die Mail in die Standardform und **schwärzt** Telefonnummern, IBAN und Mailadressen im Text.
4. **KI-Agent** fragt bei Bedarf `erp_suchen("BE-4711")` ab und liefert über `analyse_speichern`: Kategorie Lieferverzug, Ereignis mit Bestellnummer und neuem Datum, Zusammenfassung, Aufgaben, Konfidenz.
5. **Schema-Prüfung** kontrolliert jedes Feld. Bei KI-Fehler oder ungültigem JSON übernimmt der **Regel-Rückfall** (gleiches Schema).
6. **Vertrauensprüfung**: Ist der Absender als Lieferant dieser Bestellung hinterlegt? Liegt die Konfidenz über der Schwelle (Standard 0,6)? Nur dann wird das Ereignis übernommen und der Liefertermin im Simulator verschoben.
7. **Neuplanung**: Zwei Aufträge, die das Material brauchen, rutschen hinter den Kundentermin.
8. **Alternativen**: Ersatzmaterial HX420 statt HX340, Nachbestellung, anderes Produkt vorziehen, Kunde informieren. Jede Option wird auf einer Kopie des Plans durchgerechnet.
9. **Priorität und Cockpit**: Aufgabe im Quadranten „wichtig und dringend“, Vorschläge mit Wirkung sichtbar.
10. **Benachrichtigung**: Webhook mit Token an n8n, **Gmail Send and Wait** schickt die Freigabe-Mail an den Disponenten.
11. **Mensch entscheidet**: „Freigeben“ ruft über HTTP „annehmen“ auf; der Plan wird angepasst, der Auftrag ist wieder pünktlich, die Aufgabe „Kundenfreigabe für Ersatzmaterial einholen“ entsteht.

**Fehlerwege:** App nicht erreichbar → Fehler-Mail aus n8n. KI nicht verfügbar oder Budget erreicht → Regeln. Unbekannter oder gefälschter Absender → Analyse wird angezeigt, aber **keine ERP-Änderung**, Warnung im Protokoll. Disponent antwortet nicht → Vorschlag bleibt offen im Cockpit.

## Komponentenliste

| # | Komponente | Ort | Art |
|---|---|---|---|
| 1 | Gmail Trigger | n8n Workflow 1 | fertiger Node |
| 2 | An Assistent übergeben | n8n Workflow 1 | HTTP Request Node |
| 3 | Analyse ok? / Fehler melden | n8n Workflow 1 | IF Node, Gmail Node |
| 4 | Intake und Schwärzung | `src/mail/pipeline.js`, `src/ai/sanitize.js` | eigener Code |
| 5 | KI-Agent | `src/ai/claude.js`, `gemini.js`, `tools.js`, `llm.js` | eigener Code mit LLM |
| 6 | Schema und Konfidenz | `src/ai/schema.js` | eigener Code |
| 7 | Regel-Rückfall | `src/ai/rules.js` | eigener Code |
| 8 | Vertrauensprüfung, ERP-Abgleich | `src/agent/reactions.js` | eigener Code |
| 9 | Priorität | `src/tasks.js` | eigener Code |
| 10 | Neuplanung | `src/planning/planner.js` | eigener Code |
| 11 | Alternativen | `src/planning/alternatives.js`, `src/suggestions.js` | eigener Code |
| 12 | Benachrichtigung | `src/notify.js` | eigener Code |
| 13 | Freigabe | n8n Workflow 3 | Webhook, IF, Gmail Send and Wait, HTTP Request |
| 14 | Cockpit | `public/`, `src/dashboard.js` | eigene Oberfläche |
| 15 | ERP-Simulator | `src/db.js`, `src/seed.js` | SQLite, synthetische Daten |

## Deployment

| Variante | Wo | Zweck |
|---|---|---|
| **Lokal** | `start.cmd`, `http://localhost:3080`, Simulator statt Gmail | Entwicklung, Evaluation, Ersatz-Demo |
| **Server** | Docker-Stack in Portainer im selben Netz wie die vorhandene n8n-Instanz; Anmeldung per Basic Auth; n8n spricht die App über den Containernamen an | echte Kernstrecke mit Gmail für die Live-Demo |

Erfolgreiche Ausführung wird gezeigt durch: n8n-Ausführungsprotokoll (Workflow 1 und 3), Protokoll-Reiter der App, Cockpit vorher und nachher. Offen: HTTPS über Reverse Proxy (für den Pilot Bedingung, für die Demo nicht nötig).
