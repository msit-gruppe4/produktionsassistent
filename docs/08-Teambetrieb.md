# Teambetrieb: mehrere Personen arbeiten gleichzeitig auf dem Server

Der Assistent läuft komplett auf dem Server (Container in Portainer). Kolleginnen und Kollegen brauchen nur einen Browser, keine Installation. Alle sehen dieselben Daten: dasselbe Postfach, dieselben Aufgaben, denselben Produktionsplan.

## Was neu ist

| Funktion | Wirkung |
|---|---|
| **Eigene Konten** | Jede Person meldet sich mit eigenem Benutzernamen und Passwort an (Login-Seite statt Browser-Passwortfenster). |
| **Rollen** | **Administrator**: alles, dazu Konten, Einstellungen, Absender-Zuordnung, Demo zurücksetzen, Evaluation. **Planer/in**: Vorschläge annehmen oder ablehnen, Aufgaben abhaken, ERP pflegen, Mails einspielen, neu planen. **Nur lesen**: alles ansehen, Assistent fragen, Feedback zu Analysen geben. |
| **Wer hat was gemacht** | Protokoll mit Spalte „Wer“. Vorschläge speichern, wer entschieden hat, Aufgaben, wer sie erledigt hat. Mail-Analysen laufen als „System“. |
| **Gleichzeitiges Arbeiten** | Hat eine Kollegin einen Vorschlag schon angenommen, bekommt die zweite Person „Vorschlag wurde bereits von Anna … angenommen“ statt einer Doppelbuchung. |
| **Live-Aktualisierung** | Jeder Browser fragt alle 5 Sekunden nach Änderungen und zeichnet die Ansicht neu, mit Hinweis „Anna: Vorschlag angenommen …“. Wer gerade ein Formular ausfüllt, wird nicht gestört, sondern bekommt einen Knopf „Aktualisieren“. |
| **Wer ist online** | Kopfzeile zeigt, wie viele Personen in den letzten 5 Minuten aktiv waren; im Reiter **Team** je Person. |
| **Eigener Assistenten-Chat** | Das Gesprächsgedächtnis des Assistenten ist je Konto getrennt. |
| **Demo zurücksetzen** | nur Admin, Konten bleiben erhalten. |

## Einrichten (einmalig)

1. **Neues Image bauen**: in Portainer unter **Images → Build a new image** die neue `portainer/build-context.tar.gz` hochladen, Name `produktionsassistent:latest`.
2. **Stack aktualisieren**: Stack `produktionsassistent` öffnen, **Editor**, Inhalt von `portainer/stack.yml` übernehmen (Platzhalter wie beim ersten Mal ersetzen), **Update the stack**.
3. **Anmelden** unter `http://SERVER:3080` mit dem bisherigen Benutzer (`DASHBOARD_USER`, meist `admin`) und dem bisherigen Passwort (`DASHBOARD_PASSWORD` aus `geheim.env`). Beim ersten Start mit der neuen Version wird daraus automatisch das erste Admin-Konto. Die vorhandenen Daten (Mails, Aufgaben, ERP) bleiben erhalten.
4. Reiter **Team** → **Neues Konto**: Name, Benutzername, Rolle. Das Startpasswort wird zufällig vorgeschlagen. Persönlich oder telefonisch weitergeben, nicht per Mail.
5. Die Person meldet sich an und ändert ihr Passwort über ihren Namen oben rechts → **Passwort ändern**.

n8n braucht keine Änderung: Mail-Eingang, Tagesbriefing und Freigaben laufen weiter über `X-Api-Key`. Freigaben per Mail stehen im Protokoll als „n8n (Freigabe-Mail)“.

## Wie kommen die Kollegen an den Server?

| Weg | Wann sinnvoll | Was tun |
|---|---|---|
| **A. Im Firmennetz oder per VPN** | Alle sitzen im selben Netz oder haben VPN. Einfachster Weg. | Adresse `http://SERVER-IP:3080` weitergeben. Port 3080 nur im internen Netz freigeben. |
| **B. Eigene Adresse mit HTTPS (Caddy)** | Zugriff von unterwegs, Server hat eine öffentliche IP, Ports 80/443 sind frei. | Statt `stack.yml` die Datei `portainer/stack-mit-https.yml` nehmen, `APP_DOMAIN` setzen, DNS-Eintrag auf den Server. Zertifikat kommt automatisch. |
| **C. Vorhandener Reverse Proxy** | Für n8n läuft schon Nginx Proxy Manager, Traefik oder Caddy. | Dort einen Proxy-Host `produktion.deine-domain.de` → `produktionsassistent:3080` anlegen (gleiches Docker-Netz), SSL einschalten. Im Stack `TRUST_PROXY=1` und `COOKIE_SECURE=1` setzen. Port-Zeile `3080:3080` danach entfernen. |
| **D. Tailscale / Cloudflare Tunnel** | Kein offener Port gewünscht. | Tunnel auf `produktionsassistent:3080` zeigen lassen, sonst wie C. |

**Empfehlung:** Für den Pilot im Team Weg A. Sobald jemand von außerhalb zugreift: B oder C, denn ohne HTTPS gehen Passwort und Sitzungs-Cookie unverschlüsselt durchs Netz.

## Sicherheit (Umsetzung)

- Passwörter nur als **scrypt-Hash** mit eigenem Salz je Konto, mindestens 10 Zeichen.
- Sitzung als Cookie `HttpOnly`, `SameSite=Strict`, mit HTTPS zusätzlich `Secure`. In der Datenbank liegt nur der SHA-256-Hash des Cookies. Ablauf 12 Stunden nach der letzten Aktivität (`SESSION_HOURS`).
- **Sperre nach 5 Fehlversuchen** je Benutzer und IP für 15 Minuten, jeder Fehlversuch steht im Protokoll (Art „sicherheit“).
- **Schutz vor Cross-Site-Anfragen**: ändernde Anfragen aus dem Browser brauchen den Header `X-Requested-With: fetch`, den fremde Webseiten nicht setzen können.
- Rechte prüft der **Server** bei jeder Anfrage (die Oberfläche blendet Knöpfe nur zusätzlich aus).
- Es bleibt immer mindestens ein aktives Admin-Konto; das eigene Konto kann man nicht löschen oder deaktivieren.
- Deaktivieren oder neues Passwort meldet die Person sofort auf allen Geräten ab.
- Skripte dürfen weiterhin **Basic Auth** mit einem Konto nutzen (z. B. `curl -u anna:… http://SERVER:3080/api/dashboard`).

## Grenzen

- Ein Server-Prozess mit SQLite: für ein Team von 5 bis 30 Personen ausreichend. Für mehrere Standorte oder hunderte Nutzer: PostgreSQL und mehrere Instanzen.
- Keine Anmeldung über Microsoft/Google-Konto (SSO). Lässt sich über einen vorgeschalteten Proxy (z. B. Authelia, Cloudflare Access) ergänzen.
- Die Live-Aktualisierung fragt alle 5 Sekunden nach (Polling); bei sehr vielen gleichzeitigen Nutzern wäre eine Push-Verbindung (WebSocket/SSE) sparsamer.
- Rechte sind global je Rolle, nicht je Bereich (z. B. „nur Einkauf“).

## Tests

`test/team.test.js` (9 Tests): erstes Admin-Konto, Konten anlegen, Rollenrechte, „wer hat entschieden“, Konflikt bei Doppelentscheidung, Live-Zähler, getrennter Chat, Schutz-Header, Sperre nach Fehlversuchen, letzter Admin, Abmelden, Reset behält Konten. Gesamt jetzt 59 Tests, alle grün. Zusätzlich im Browser durchgespielt: Admin legt Planerin und Leser an, Planerin nimmt einen Vorschlag an, beim Admin aktualisiert sich das Cockpit innerhalb von 5 Sekunden mit Hinweis, der Leser sieht keine Entscheidungsknöpfe.
