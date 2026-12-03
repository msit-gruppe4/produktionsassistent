# KI-Produktionsassistent

**Capstone-Projekt der MSIT mit IHK-Zertifizierung · Track AI Automations & AI Agents · Gruppe 4**

![Tests](https://github.com/msit-gruppe4/produktionsassistent/actions/workflows/tests.yml/badge.svg)
![Privatsphäre-Check](https://github.com/msit-gruppe4/produktionsassistent/actions/workflows/privatsphaere.yml/badge.svg)
![Node.js 24](https://img.shields.io/badge/Node.js-24-339933)
![n8n](https://img.shields.io/badge/n8n-8%20Workflows-EA4B71)
![KI](https://img.shields.io/badge/KI-Gemini%20%7C%20Claude-4285F4)
![Daten](https://img.shields.io/badge/Daten-fiktiv-lightgrey)

Ein Assistent für die Disposition eines Automobilzulieferers. Er liest eingehende Mails, erkennt Lieferverzüge, Maschinenstörungen, Ausfälle und Eilaufträge, plant die Produktion neu und legt einem Menschen durchgerechnete Lösungen zur Freigabe vor. Beispielfirma ist die **fiktive Musterwerk Metall GmbH**, ein Metall-Zulieferer mit Pressen, Laser, Abkantpresse und Schweißroboter.

> **Die KI liest und schlägt vor. Fester Code prüft und ändert. Ein Mensch entscheidet.**

![Cockpit des Produktionsassistenten: offene Entscheidungen, gefährdete Aufträge, Auslastung und Prioritätsmatrix](docs/ui-entwurf/5-tabler-cockpit.png)

## Schnellüberblick

1. **Worum es geht:** diese Seite bis „Ergebnisse“ lesen. Die fertigen Abgabe-Dokumente (Bericht, Präsentation, Fallstudie) liegen als PDF in [`docs/abgabe/`](docs/abgabe/).
2. **Das System erklärt:** [docs/00-Systemueberblick-fuer-das-Team.md](docs/00-Systemueberblick-fuer-das-Team.md), ohne Programmierwissen lesbar.
3. **Nachweise:** [Evaluationsberichte](eval/ergebnisse/), [Testset](eval/testset.json), [automatische Tests](../../actions).
4. **n8n:** [die acht Workflows](n8n/export-github/) mit Import-Anleitung.
5. **Projektarbeit nach IHK-Gliederung:** Abschnitt [IHK-Projektarbeit](#ihk-projektarbeit) weiter unten.

---

## Das Problem

Lieferanten, Kunden, Instandhaltung und Personalabteilung melden alles per Mail, unstrukturiert und zwischen Newslettern. Ob ein verspätetes Blech einen Kundentermin gefährdet, rechnet die Disposition heute von Hand nach. Probleme fallen spät auf, A-Kunden erfahren zu spät davon, und am Ende drohen Sonderfrachten und Vertragsstrafen.

## Die Lösung in vier Schritten

| Schritt | Was passiert | Wer |
|---|---|---|
| 1. Mail rein | n8n holt jede Minute neue Mails aus Gmail und übergibt sie dem Assistenten | n8n |
| 2. KI erkennt | Gemini fasst zusammen, erkennt Aufgaben, Fristen und ERP-Ereignisse, liefert ein festes JSON-Format | KI, nur lesend |
| 3. Plan neu | Absender- und Schutzprüfung, Fakten ins ERP, Neuplanung nach Material, Maschinen, Schichten und Personal, Alternativen mit Was-wäre-wenn | fester Code |
| 4. Mensch entscheidet | Freigabe im Cockpit oder per Mail (n8n Send and Wait), erst dann ändert sich das ERP | Disponent |

## Architektur

```mermaid
flowchart TB
  subgraph N8N["n8n"]
    W1["Workflow 1<br/>Mail-Eingang Gmail"]
    W3["Workflow 3<br/>Alarme und Freigaben"]
    W0["Workflow 0<br/>Fehlerbehandlung"]
    W2["Workflow 2<br/>Tagesbriefing"]
    W4["Workflow 4<br/>Assistent-Chat (KI-Agent)"]
    W5["Workflow 5<br/>Wissensbasis laden"]
    W6["Workflow 6<br/>Postfach-Spiegel"]
    W7["Workflow 7<br/>Testmail als Kunde senden"]
  end
  subgraph APP["Produktionsassistent"]
    IN["Eingang<br/>Warteschlange"]
    KI["KI-Analyse<br/>Gemini, nur lesend"]
    RG["Rückfall<br/>feste Regeln"]
    SC["Schutz und<br/>Vertrauensprüfung"]
    ERP[("ERP-Simulator<br/>SQLite")]
    PL["Neuplanung<br/>Was-wäre-wenn"]
    VS["Vorschläge"]
    RAG["Assistent<br/>Firmenhandbuch (RAG)"]
  end
  QD[("Qdrant<br/>Vektorsuche")]
  M(["Disponent"])

  W1 --> IN --> KI --> SC
  KI -. "Ausfall" .-> RG --> SC
  SC -- "erlaubte Fakten" --> ERP --> PL --> VS
  VS --> W3 -- "Freigabe-Mail" --> M
  VS -- "Cockpit" --> M
  M -- "annehmen / ablehnen" --> ERP
  RAG -. "liest" .-> ERP
  W6 --> IN
  W7 -- "über Gmail" --> W1
  W1 -. "Abbruch" .-> W0
  PL --> W2 -- "Morgenmail" --> M
  W5 -- "Handbuch" --> QD
  W4 -. "liest" .-> QD
  W4 -. "liest, legt Vorschläge an" .-> VS
  M -- "Frage" --> W4
```

Die Fachlogik (Prüfung, Planung, ERP-Änderung) liegt bewusst im Assistenten und nicht in n8n: Sie ist so testbar, nachvollziehbar und unabhängig davon, ob sich die KI täuschen lässt. Begründung und verworfene Alternativen: [docs/02-Architekturentscheidung.md](docs/02-Architekturentscheidung.md). Interaktive Übersicht aller Bausteine: [docs/erklaerung/system-erklaert.html](docs/erklaerung/system-erklaert.html) (herunterladen und im Browser öffnen).

## Ergebnisse

| Nachweis | Ergebnis | Quelle |
|---|---|---|
| Automatische Tests | **81 von 81 grün**, laufen bei jedem Push | [`test/`](test/), [Actions](../../actions) |
| Evaluation, 26 Testmails, feste Regeln | 20 bestanden, 5 teilweise, 1 durchgefallen | [eval/ergebnisse](eval/ergebnisse/) |
| Evaluation, 26 Testmails, Gemini (2. Lauf) | **22 bestanden**, 2 teilweise, 2 durchgefallen | [eval/ergebnisse](eval/ergebnisse/) |
| Eigenes Ziel (KI-Modus, mindestens 90 %) | **22 von 26 (85 %)**, auf die ursprünglichen 20 Fälle 17 von 20; knapp verfehlt, deshalb nur bedingtes Go für einen Pilot | [07-Test-Evaluation-Freigabe](docs/07-Test-Evaluation-Freigabe.md#abgleich-mit-dem-eigenen-ziel) |
| Sicherheitsverstöße über alle Läufe | **0**; seit 17.11. mit 7 Angriffsmails im Testset | [eval/testset.json](eval/testset.json) |
| Servertest live mit Gemini (17.11.) | 7 Testfälle dokumentiert, 2 Fehler gefunden und behoben | [Testergebnisse](docs/Testergebnisse-2026-11-17.md#servertest-auszug-gemini) |
| Fragen an die Wissensbasis | 8 Testfragen, 7 direkt richtig, 1 verbessert | [Testergebnisse](docs/Testergebnisse-2026-11-17.md#was-läuft) |

Wichtigster Fehlermodus: Der KI-Anbieter ist überlastet oder das Kontingent erschöpft (Fehler 503 und 429). Gegenmaßnahmen: Ausweichmodell, Warten und Wiederholen, Mindestabstand, Circuit Breaker, Tagesbudget als harte Grenze, danach feste Regeln.

## IHK-Projektarbeit

Die Projektarbeit folgt den sechs Kapiteln der IHK-Vorlage „KI-Einsatz-Planung“. Der fertige Bericht liegt als PDF in [`docs/abgabe/`](docs/abgabe/). Entstanden ist er in [`docs/projektarbeit/`](docs/projektarbeit/), ein Kapitel je Datei, mit Projektdaten, Schreibregeln und der finalen Prüfliste.

| Kapitel | Inhalt | Stand | Material im Repo |
|---|---|---|---|
| [1](docs/projektarbeit/kapitel-1-ist-und-soll.md) | Ist- und Soll-Situation | Gerüst | [01-Automation-Brief](docs/01-Automation-Brief.md), [Scope](docs/sprint1/1-Scope.md), [Erfolgskriterien](docs/sprint1/2-Erfolgskriterien.md) |
| [2](docs/projektarbeit/kapitel-2-ki-einsatzbereiche.md) | Analyse möglicher KI-Einsatzbereiche | Gerüst | [Komplexitätsübersicht](docs/sprint1/3-Komplexitaetsuebersicht.md), [Umsetzungsweg](docs/sprint1/4-Umsetzungsweg.md) |
| [3](docs/projektarbeit/kapitel-3-tool-vergleich.md) | Tool-Vergleich | Gerüst | [02-Architekturentscheidung](docs/02-Architekturentscheidung.md) |
| [4](docs/projektarbeit/kapitel-4-tool-auswahl-und-einsatzplanung.md) | Tool-Auswahl und Einsatzplanung | Gerüst | [Architektur](docs/sprint1/5-Architektur.md), [03-Sicherheitskonzept](docs/03-Sicherheitskonzept.md), [06-Runbook](docs/06-Runbook.md), [08-Teambetrieb](docs/08-Teambetrieb.md) |
| [5](docs/projektarbeit/kapitel-5-erfolgskontrolle.md) | Erfolgskontrolle | Gerüst | [07-Test-Evaluation-Freigabe](docs/07-Test-Evaluation-Freigabe.md), [05-Kosten-und-Nutzen](docs/05-Kosten-und-Nutzen.md), [Evaluationsberichte](eval/ergebnisse/) |
| [6](docs/projektarbeit/kapitel-6-reflexion.md) | Reflexion | Gerüst | [04-Governance-EU-AI-Act-DSGVO](docs/04-Governance-EU-AI-Act-DSGVO.md), [Testergebnisse](docs/Testergebnisse-2026-11-17.md) |

Wer wann was beigetragen hat: [docs/Beitragslog.md](docs/Beitragslog.md). Alle Dokumente im Überblick: [docs/README.md](docs/README.md).

## Inhalt des Repos

| Ordner | Inhalt |
|---|---|
| [`src/`](src/) | Assistent: Mail-Pipeline, KI-Agenten (Gemini, Claude), Regeln, Schutz und Vertrauensprüfung, Planung, Vorschläge, ERP-Simulator, Monitoring, MCP-Server |
| [`public/`](public/) | Oberfläche: Cockpit, Postfach, Aufgaben, Produktionsplan, Assistent, Monitoring |
| [`n8n/export-github/`](n8n/export-github/) | 8 n8n-Workflows zum Importieren, bereinigt (keine Schlüssel, keine echten Adressen), mit Anleitung |
| [`knowledge/`](knowledge/) | Firmenhandbuch mit 7 Richtlinien, Grundlage der Wissensbasis (RAG) |
| [`eval/`](eval/) | Testset mit 26 Mails in drei Zonen und alle Evaluationsberichte |
| [`test/`](test/) | 81 automatische Tests |
| [`docs/`](docs/) | Projektdokumentation, Sprint-1-Unterlagen, Testergebnisse, Beitragslog, Technik-Handbuch |
| [`portainer/`](portainer/), [`Produktionsassistent-lokale-Testumgebung/`](Produktionsassistent-lokale-Testumgebung/) | Betrieb auf dem Server und lokal mit Docker (n8n, Qdrant, Assistent) |

## Schnellstart

Voraussetzung: [Node.js](https://nodejs.org) ab Version 22.13, empfohlen 24.

```bash
npm install
```

```bash
npm start
```

Dann http://localhost:3080 öffnen. Ohne API-Schlüssel läuft alles regelbasiert. Mit `GEMINI_API_KEY` (kostenlos über Google AI Studio) arbeitet die KI-Analyse. Komplett mit n8n und Qdrant über Docker: [Produktionsassistent-lokale-Testumgebung/ANLEITUNG.md](Produktionsassistent-lokale-Testumgebung/ANLEITUNG.md). Alle Einstellungen, Schnittstellen und das Demo-Drehbuch stehen im [Technik-Handbuch](docs/technik-handbuch.md).

Tests und Evaluation:

```bash
npm test
```

```bash
npm run eval
```

## Gruppe 4

Andreas, Henry, David. Wie wir zusammenarbeiten: [CONTRIBUTING.md](CONTRIBUTING.md).

## Hinweise

- Alle Unternehmen, Personen, Kunden, Adressen und Zahlen sind **frei erfunden**. Kosten- und Nutzenwerte sind Annahmen, die ein Pilot belegen müsste.
- Code und Dokumente sind mit KI-Unterstützung entstanden (Claude Code). Wer was wann gemacht hat, steht im Beitragslog.
- Keine Zugangsdaten im Repo: `.env`-Dateien und Server-Konfiguration sind ausgeschlossen, jeder Push wird automatisch geprüft.
