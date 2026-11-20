# Runbook: Betrieb, Störungen, Rollback

Für Personen, die den Bau nicht kennen. Zugang: Portainer (Container `produktionsassistent`), n8n (Workflows „Produktionsassistent 1 bis 3“), Oberfläche mit Passwort.

## Täglich (2 Minuten)
1. Reiter **Monitoring**: alle Kennzahlen grün? Rote Werte siehe unten.
2. Reiter **Protokoll**: Einträge der Art „fehler“ oder „sicherheit“ seit gestern?
3. n8n: Executions der drei Workflows ohne Fehler?

## Störung A: KI antwortet nicht, Rückfallquote steigt
- **Erkennen:** Monitoring „Rückfall auf Regeln“ über 20 Prozent, Kopfzeile „KI pausiert“, Protokoll „Analyse fehlgeschlagen“.
- **Sofort:** nichts tun müssen, die regelbasierte Analyse läuft weiter. Bei Dauerfehler im ERP-Simulator unter Einstellungen „Regelbasiert“ wählen.
- **Beheben:** Fehlertext im Protokoll lesen. „API-Schlüssel ungültig“: Schlüssel in Portainer (Stack, Environment variables) erneuern, Stack aktualisieren. „Ratenlimit“ oder 5xx: abwarten, Circuit Breaker im Monitoring zurücksetzen.

## Störung B: Kosten steigen
- **Erkennen:** Monitoring „Tagesbudget verbraucht“ gelb (80 Prozent) oder rot, Kosten je Mail über 0,10 $.
- **Sofort:** Budget greift automatisch hart. Bei Verdacht auf Schleife: Einstellungen „Regelbasiert“.
- **Beheben:** Monitoring „Letzte KI-Aufrufe“: viele Aufrufe je Mail? Lange Mails? Günstigeres Modell (`CLAUDE_MODEL=claude-haiku-5-5` oder Gemini) per Umgebungsvariable, danach Evaluation laufen lassen und vergleichen.

## Störung C: Mails kommen nicht an
- **Erkennen:** Postfach bleibt leer, n8n Workflow 1 mit Fehlern oder ohne Ausführungen.
- **Prüfen:** `http://SERVER:3080/api/health` liefert `ok`? Container in Portainer „healthy“? n8n-Credential „Gmail Produktionsassistent“ gültig (Google-Anmeldung abgelaufen)?
- **Beheben:** Container neu starten (Portainer, Restart). Gmail-Credential in n8n neu verbinden („Sign in with Google“). Fehlende Mails per Ordner `mail-eingang` oder Mail-Eingabe nachreichen.

## Störung D: Falsche Änderung im ERP durch eine Mail
- **Erkennen:** Protokoll, Art „erp“, Quelle „KI-Assistent“ mit falschem Inhalt.
- **Sofort:** im ERP-Simulator den Wert korrigieren (Liefertermin, Maschine, Abwesenheit). Planung rechnet automatisch neu. Unter Einstellungen „Fakten automatisch übernehmen: Nein“ setzen, bis die Ursache klar ist.
- **Beheben:** Mail im Postfach mit „Analyse korrekt? Nein“ markieren und Grund notieren, Fall ins Testset `eval/testset.json` aufnehmen, Regel oder Prompt anpassen, Evaluation erneut laufen lassen (eine Änderung pro Zyklus).

## Konten (Teambetrieb)
- **Passwort vergessen:** Admin → Reiter **Team** → **Neues Passwort**, persönlich weitergeben.
- **Person verlässt das Team:** **Deaktivieren** (sofort abgemeldet, Protokolleinträge bleiben lesbar).
- **Viele „sicherheit“-Einträge „Fehlgeschlagene Anmeldung“:** Jemand rät Passwörter. Sperre greift automatisch (15 Minuten). Port 3080 nicht ins Internet öffnen, HTTPS-Variante nutzen.
- **Admin-Passwort verloren und kein zweiter Admin:** In Portainer Container-Konsole: `node -e "import('./src/db.js').then(d=>{d.openDb();d.run('DELETE FROM users WHERE role=?','admin')})"`, danach Container neu starten: das Admin-Konto entsteht neu aus `DASHBOARD_USER`/`DASHBOARD_PASSWORD`, sofern keine anderen Konten mehr existieren. Sonst einem anderen Konto per SQL die Rolle `admin` geben.

## Update einspielen
1. Neuen Build-Kontext (`portainer/build-context.tar.gz`) in Portainer unter Images bauen, Tag `produktionsassistent:latest`.
2. Vorher Sicherung: Volume `produktionsassistent-daten` (Datei `produktion.db`) kopieren.
3. Stack „Update the stack“ mit „Re-pull image“ aus, damit das lokal gebaute Image genommen wird.

## Rollback
Altes Image vorher als `produktionsassistent:vorher` taggen. Bei Problemen im Stack `image: produktionsassistent:vorher` eintragen, Stack aktualisieren, Datenbank-Sicherung zurückspielen. Prüfen: `/api/health`, Cockpit lädt, eine Testmail über den Simulator.

## Eskalation
Fachlich: Leitung Disposition. Technisch: Projektleitung. Datenschutzvorfall (falsche Weitergabe von Daten): sofort Datenschutzbeauftragten informieren (72-Stunden-Frist).
