# Beitragslog Gruppe 4 (KI-Produktionsassistent)

Pflicht laut IHK-Vorgabe (Live-Session 11.11.2026): Wer hat wann was gemacht und welche Entscheidung getroffen. Jede Person trägt ihre eigenen Beiträge ein. Werkzeuge ehrlich angeben (der Einsatz von KI-Assistenten wie Claude ist laut Minh erlaubt).

| Datum | Person | Kapitel / Bereich | Aufgabe | Entscheidung und Begründung | Werkzeuge |
|---|---|---|---|---|---|
| 09.11.2026 | Andreas | Sprint 1 | Scope, Erfolgskriterien, Komplexitätsübersicht, Umsetzungsweg, Architektur, Build-Plan, Peer-Review-Paket (docs/sprint1) | Thema „KI-gestützte Produktionsplanung für Zulieferer“; Umsetzung hybrid: Fachlogik im eigenen Assistenten, n8n für Eingang und Freigabe | Claude Code |
| 09.11.2026 | Andreas | Kernsystem | Prototyp: Mail-Analyse (KI und Regeln), ERP-Simulator, Planung mit Alternativen, Wissensbasis, MCP-Server, 50 Tests, Testset mit 20 Mails | Fester Code prüft und ändert, KI darf nur lesen (Sicherheit, Testbarkeit) | Claude Code, Node.js |
| 13.11.2026 | Andreas | Betrieb | Teambetrieb (Konten, Rollen, Protokoll mit Namen), Deployment als Docker-Container in Portainer | Server statt lokal, damit das Team gemeinsam arbeiten kann | Claude Code, Portainer |
| 13.11.2026 | Andreas | Oberfläche | ERP-Detailseiten, Verlinkung aller Belege, gefilterte Listen | Planer muss von jeder Kennzahl zu den Details kommen | Claude Code |
| 16.11.2026 | Andreas | Integration | Gmail-Anbindung über n8n (Plus-Adressen, Freigabe per Mail), Gemini aktiviert, Ausweichmodell bei Überlastung | Plus-Adressen, damit nur Testmails verarbeitet werden | n8n, Gemini, Claude Code |
| 16.11.2026 | Andreas | Human in the Loop | Auftragsänderungen nur als einzelne Vorschläge, eigene Werte vor dem Annehmen, Kundennachricht als Entwurf | KI ändert nie selbst Aufträge, jede Änderung einzeln freigeben | Claude Code |
| 16.11.2026 | Andreas, Henry, David | Organisation | Gruppe 4 gebildet, Use Case in der Session vorgestellt | Gruppenprojekt statt Einzelprojekt (IHK-Vorgabe) | Zoom |
| 17.11.2026 | Andreas | Evaluation | Servertest mit Gemini: 6 Szenarien, 8 Prüferfragen; Fehler gefunden und behoben (Prompt Injection ohne Warnung, Fehler 429) | Schutzregel gegen Manipulation als fester Code, unabhängig von der KI | Claude Code |
| 17.11.2026 | Andreas | n8n | Sticky Notes in allen Workflows, Time Saved je Workflow, Error-Workflow mit Alarm-Mail (getestet) | Vorgaben aus Campus und Live-Session 16.11. | n8n, Claude Code |
| 17.11.2026 | Andreas | Scope | Navigation auf den Kern reduziert, Kern und Ausbau getrennt, Funktionsstopp | Umfang muss für das Team erklärbar bleiben | Claude Code |
| 17.11.2026 | Andreas | Doku | Systemüberblick für das Team, Statuspapier für den Check am 18.11. | Henry und David sollen das System ohne Programmierwissen verstehen | Claude Code |
| 13.11.2026 | Henry | Analyse, Evaluation | Prototyp vollständig durchgesehen, Analyse mit Verbesserungen (Navigation, Rollen, HTTPS, n8n-Webhook 404, Governance); Baseline-Evaluation regelbasiert in der App gestartet (19 von 20) | Erst Betrieb und Nachweise, Umbau der Oberfläche nur mit geringem Risiko | Claude |
| 14.11.2026 | Henry | Oberfläche | Klickbarer UI-Entwurf: Navigation nach Arbeitsbereichen, Entscheidungen zuerst, Demo-Modus | Gliederung nach Arbeitsablauf des Disponenten statt nach Technik | Claude |
| 18.11.2026 | Henry | Evaluation | Plan für die KI-Evaluation: Fehlalarm-Testfälle, Wiederholungsläufe, Go/No-Go-Schwellen | Neben der Trefferquote auch Fehlalarme und Schwankung messen | Claude |
| 18.11.2026 | Henry | GitHub | Organisation `msit-gruppe4` und privates Repo angelegt, Team eingeladen | Organisation statt Privatkonto, damit das Projekt nicht an einer Person hängt | GitHub |
| 20.11.2026 | Henry | GitHub | Projektstand eingepflegt; README mit Architektur, Ergebnissen und IHK-Kapiteln; Doku-Übersicht, CONTRIBUTING; automatische Tests und Privatsphäre-Check bei jedem Push | Jeder Push wird geprüft, damit `main` immer vorzeigbar ist und keine Zugangsdaten hochgeladen werden | Claude Code, GitHub Actions |
| | David | | | | |
