# TODO: Oberfläche des Produktionsassistenten verbessern

Stand: 18.11.2026. Start erst nach meiner Präsentation am 18.11.

## Ausgangslage

- Oberfläche: `public/index.html`, `public/style.css` (ca. 290 Zeilen), `public/app.js` (ca. 1.360 Zeilen), `public/login.html`, `public/login.js`.
- Reines JavaScript (Vanilla-JS), kein React, kein Build-Schritt.
- Hauptnavigation: Cockpit, Postfach, Produktionsplan, Assistent, Demo. Unter „Mehr“: Aufgaben, ERP-Simulator, Monitoring, Protokoll, Team.
- Funktionsstopp verschoben auf **23.11.2026**. Abgabe 26.11., IHK 3.12.

## Ziel

Optik und Bedienbarkeit verbessern, damit Demo-Video, Präsentation und Prüfer einen professionellen Eindruck bekommen. **Die Logik bleibt unverändert.**

## Umfang (alles umsetzen)

### 1. Design-Skills für Claude
- `anthropics/skills`, darin der Skill `frontend-design` (offizieller Design-Skill von Anthropic).
- `ui-ux-pro-max-skill` (nextlevelbuilder): Stile, Farbpaletten, UX-Regeln für Claude Code.
- Diese Regeln beim Überarbeiten von CSS und HTML anwenden.

### 2. Bausteine ohne Build-Schritt
| Baustein | Einsatz |
|---|---|
| Lucide Icons | Einheitliche Symbole für Navigation und Status |
| Chart.js | Diagramme in Cockpit und Monitoring (Auslastung, Ampeln) |
| Frappe Gantt | Produktionsplan als Balkenplan (Zeitleiste je Auftrag/Maschine) |

### 3. Tabler (tabler/tabler)
- Grundlook für die ganze App: Karten, Tabellen, Status-Badges, Navigation.
- Pico.css entfällt (würde sich mit Tabler doppeln).
- Größerer Umbau der HTML-Ausgabe in `app.js`.

## Rahmenbedingungen

- Alle Bibliotheken **lokal in `public/` ablegen**, nicht per CDN laden (Vorführung funktioniert ohne Internet, keine Datenweitergabe an fremde Server, DSGVO).
- Keine Änderung an Logik, API oder Datenbank.
- Human in the Loop bleibt sichtbar (Vorschläge, Freigaben, Was-wäre-wenn).
- Nur erfundene Testdaten (Musterwerk Metall GmbH) für Screenshots.
- Lizenzen der Bibliotheken (MIT bzw. ISC) im README erwähnen.

## Ablauf

1. Screenshots vom Ist-Stand (Cockpit, Postfach, Produktionsplan, Assistent).
2. Bibliotheken herunterladen und in `public/vendor/` ablegen.
3. Entwurf für Cockpit und Produktionsplan, zum Vergleich mit dem Ist-Stand vorzeigen.
4. Nach Freigabe die restlichen Reiter umstellen.
5. `npm test` (75 Tests müssen grün bleiben).
6. Browser-Screenshots aller Reiter prüfen (Desktop und schmales Fenster).
7. Paket neu bauen: `portainer/build-context.tar.gz` (Dockerfile, .dockerignore, package.json, package-lock.json, src, public, knowledge, eval/testset.json) und `teilen/Produktionsassistent.zip`.
8. Einspielen in Portainer: Images → Build a new image → Name `produktionsassistent:latest` → Upload → Build, danach Stack → Editor → Update the stack.
