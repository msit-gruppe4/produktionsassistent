# Zusammenarbeit im Repo

Kurz und für alle ohne Git-Vorkenntnisse. Wer Fragen hat, meldet sich bei Henry.

## Einrichten (einmalig)

1. [GitHub Desktop](https://desktop.github.com) installieren und mit dem eigenen GitHub-Konto anmelden.
2. *File → Clone repository* → `msit-gruppe4/produktionsassistent` → Ordner auf dem eigenen Rechner wählen. **Nicht** in einen Cloud-Ordner (iCloud „Dokumente“, OneDrive, Dropbox): Die Synchronisation lagert Dateien aus und legt Kopien wie „Datei 2“ an, das beschädigt Git. Gut ist zum Beispiel `C:\Projekte` oder ein eigener Ordner im Benutzerordner.
3. Ab jetzt nur noch in diesem Ordner arbeiten. Eigene Zugangsdaten gehören in eine `.env`-Datei im selben Ordner, die nie hochgeladen wird.

## Jeden Tag

1. **Vor dem Arbeiten:** *Fetch origin*, dann *Pull origin*. So hast du den neuesten Stand.
2. **Arbeiten.**
3. **Prüfen:** In GitHub Desktop links die geänderten Dateien ansehen. Keine `.env`, keine Datenbank, keine Server-Dateien.
4. **Commit:** Unten links eine kurze Notiz, was sich geändert hat, zum Beispiel „Kapitel 5: Evaluation mit Gemini ergänzt“. Dann *Commit to main*.
5. **Push:** *Push origin*.

Lieber oft kleine Commits als einer am Abend.

## Wer arbeitet wo

Damit wir uns nicht gegenseitig Dateien überschreiben:

| Bereich | Ordner | Zuständig |
|---|---|---|
| Code, Oberfläche, n8n, Server | `src/`, `public/`, `n8n/`, `portainer/` | Andreas |
| Projektarbeit, Fachdokumente | `docs/` | alle, je nach Kapitel |
| Evaluation und Tests | `eval/`, `test/` | nach Absprache |
| Repo, README, Abläufe auf GitHub | `README.md`, `.github/` | Henry |

Wer außerhalb des eigenen Bereichs etwas ändern will, sagt kurz in der Gruppe Bescheid.

## Wenn du Code änderst

Vorher und nachher die Tests laufen lassen:

```bash
npm test
```

Die Tests prüfen unter anderem, dass die KI nichts ohne Menschen ändern kann. Schlägt ein Test fehl, ist eine Änderung an der Sicherheitslogik passiert. Dann nicht pushen, sondern gemeinsam ansehen.

## Automatische Prüfungen

Bei jedem Push laufen auf GitHub zwei Prüfungen (Reiter *Actions*):

- **Tests:** alle automatischen Tests mit Node.js 24.
- **Privatsphäre-Check:** sucht nach Schlüsseln, Tokens, lokalen Benutzerpfaden, der Serveradresse und verbotenen Dateien (`.env`, Datenbanken, Schlüsseldateien).

Ein rotes Kreuz heißt: Etwas stimmt nicht. Ist ein Schlüssel hochgeladen worden, hilft Löschen allein nicht, weil die Historie ihn behält. Dann den Schlüssel sofort beim Anbieter neu erzeugen und Henry Bescheid geben.

## Was nie ins Repo gehört

- `.env`, `geheim.env` und alle anderen Dateien mit Zugangsdaten
- `node_modules/`, `data/`, Datenbankdateien
- Server-Dateien mit Hostnamen oder Admin-Zugängen
- echte Mailadressen, Namen oder Kundendaten
- große Videos (über 100 MB): hochladen, wo das Team sie findet, und hier verlinken

## Beitragslog

Jede Person trägt ihre Beiträge selbst in [docs/Beitragslog.md](docs/Beitragslog.md) ein: Datum, Bereich, Aufgabe, Entscheidung mit Begründung, Werkzeuge. Das ist IHK-Pflicht.
