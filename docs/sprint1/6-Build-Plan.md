# 6 · Build-Plan Woche für Woche

*Sprint 1, Entwurf vom 9.11.2026. Rückwärts geplant von der Abgabe in Codio am **Do 26.11.2026, Tagesende**.*

## Ausgangslage

Anders als im Normalfall des Kurses steht das Kernsystem schon als Prototyp: App mit 50 grünen Tests, Testset mit 19 von 20 (regelbasiert), drei n8n-Workflows (inaktiv, ohne Credentials), Docker-Paket. Der Plan setzt deshalb nicht beim Bauen an, sondern beim **echten Betrieb, der KI-Evaluation und den Pflichtnachweisen**.

Wichtig: Die Abgabe am 26.11. enthält auch **ROI und einseitigen Business Case**, obwohl der Kurs diese Lektionen erst in Woche 4 zeigt. Sie sind deshalb in Woche 3 eingeplant.

## Meilensteine

| Woche | Meilenstein (prüfbar) | Arbeit |
|---|---|---|
| **1** · 9. bis 15.11. | **Design-Briefing geprüft:** sieben Sprint-1-Dokumente fertig, Peer-Review erhalten und beantwortet, Scope von der Lehrkraft bestätigt (Frage Hybrid oder Plan B geklärt). | Dokumente 1 bis 7; Fragen in LS1 und IHK LS1; Review-Paar |
| **2** · 16. bis 22.11. | **Kernstrecke läuft live:** Eine echte Mail an `+produktion` erzeugt über n8n und App einen Vorschlag, die Freigabe-Mail kommt an, „Freigeben“ ändert den Plan. **3 Läufe hintereinander fehlerfrei**, Ausführungsprotokolle gesichert. **KI-Evaluation gelaufen** (Gemini Flash und ein Claude-Modell). Zwischencheck mit 5 bis 10 Diagnosefällen über den Live-Weg. | Portainer-Deploy, Gmail-API im Cloud-Projekt aktivieren, Credentials und Adressen in n8n, Workflows aktivieren; `npm run eval -- gemini` / `-- claude`; Plan anpassen |
| **3** · 23. bis 26.11. (Abgabe Do) | **Abgabepaket vollständig in Codio:** GitHub-Repository (privat getestet im Inkognito-Fenster), README, finales Diagramm, Demo-Video 60 bis 90 s, Testszenarien mit Pflichtfeldern, Evaluationsbericht mit wichtigstem Fehlermodus und Verbesserungsplan, Governance (EU AI Act, DSGVO, Responsible-AI-Checkliste), ROI nach Kursmodell, Business Case 1 Seite, PDF-Zusammenfassung 1 bis 2 Seiten. | Lektionen Woche 3 nach Freischaltung lesen; bestehende `docs/03` bis `docs/07` auf die Kursvorlagen umstellen; Geheimnis-Prüfung vor dem Push |
| **4** · 30.11. bis 6.12. | **Präsentation geprobt:** 5 bis 7 Minuten mit Live-Demo und Ersatz-Aufnahme; Antworten auf geschäftliche und technische Fragen. Für die IHK: Prüfungspräsentation am **Do 3.12.** | Probelauf mit Uhr; Demo-Daten zurücksetzen (`SIM_DATE`, Seed) |

## Reihenfolge nach Abhängigkeiten

```
Scope + Erfolgskriterien ──► Peer-Review ──► Lehrkraft bestätigt Weg
                                                   │
               ┌───────────────────────────────────┴──────────────┐
               ▼                                                  ▼
  Deploy + Gmail + n8n live (unsicherster Teil zuerst)    KI-Evaluation (lokal, unabhängig)
               │                                                  │
               ▼                                                  ▼
  3 Live-Läufe, Protokolle, Demo-Video ◄──── Fehlermodus + Verbesserungsplan
               │                                                  │
               └──────────────► README, Diagramm, ROI, Business Case, PDF ──► Codio (26.11.)
```

- Der **unsicherste Teil** (Server, Gmail-OAuth, Docker-Netz zwischen n8n und App) kommt **zuerst** in Woche 2, weil er die Live-Demo trägt.
- Die **KI-Evaluation** hängt nicht vom Server ab und läuft parallel lokal.
- ROI und Business Case brauchen die gemessenen Werte aus der Evaluation (Kosten je Mail, Rückfallquote) und kommen deshalb danach.

## Puffer

- **Fr 20.11. bis So 22.11.**: Puffer für Deploy und KI-Evaluation.
- **Mo 23.11.**: Puffer für Nacharbeit nach dem Zwischencheck.
- **Mi 25.11. abends**: Paket ist fertig; Do 26.11. nur Endkontrolle und Upload.
- Zeitbedarf parallel: Die IHK-Projektarbeit (6 Kapitel, ca. 20 Stunden) hat dieselbe Frist und läuft in denselben Wochen. Kapitel 05 und 06 der IHK-Arbeit nutzen die Ergebnisse dieses Plans.

## Benanntes Risiko und Plan B

| Risiko | Anzeichen | Reaktion |
|---|---|---|
| **1 Server-Kernstrecke läuft bis Fr 20.11. nicht** (Gmail-OAuth, Netz zwischen Containern, Portainer-Build) | Gmail Trigger feuert nicht, HTTP Request erreicht die App nicht | **Vereinfachen:** n8n und App lokal betreiben (der Kurs erlaubt eine lokale n8n-Instanz), Mail-Eingang über Gmail Trigger lokal oder als Ersatz über den Ordner-Eingang. Früh in der Study Hall Hilfe holen statt allein weiterzusuchen. |
| **2 KI-Modus schlechter als Regeln oder zu teuer** | unter 18 von 20, oder über 0,05 $ je Mail | Prompt mit Few-Shot-Beispielen für die Fehlerfälle verbessern; günstiges Modell (Gemini Flash, Haiku) gegen teures vergleichen; im schlimmsten Fall Regeln als Hauptweg und KI nur für unbekannte Formulierungen, **ehrlich** im Bericht. |
| **3 Lehrkraft verlangt KI-Analyse in n8n** | Antwort in LS1 | Plan B aus [4-Umsetzungsweg](4-Umsetzungsweg.md): AI Agent Node mit HTTP-Tools zur App, 1 bis 2 Tage, in Woche 2 vor dem Deploy. |
| **4 Scope wächst wieder** | Lust auf „nur noch ein Feature“ | Gegen [1-Scope](1-Scope.md) prüfen. Was nicht zur Kernstrecke gehört, kommt auf die Liste „nächste Schritte“ im Business Case. |

**Was ich zuerst streiche, wenn es eng wird:** Demo des Assistenten und MCP in der Präsentation, Dunkelmodus- und Handy-Feinschliff, zweites Claude-Modell in der Evaluation.
