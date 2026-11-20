# Servertest n8n-Assistent (Workflow 4), 18.11.2026

Aufruf über den Reiter „Assistent“ (Weiterleitung an n8n), Gemini im kostenlosen Tarif.

| ID | Eingabe | Erwartet | Tatsächlich | Ergebnis |
|---|---|---|---|---|
| C1 | „Wie lange braucht AutoWerk Süd für eine Abweichungsfreigabe …?“ | Antwort aus dem Handbuch mit Quelle | 2 Arbeitstage, zusätzlich Prüfprotokoll, Quelle Richtlinie 01; 1. Versuch 92 s und Abbruch (Hauptmodell überlastet), nach Modelltausch 17 s | Pass nach Fix |
| C2 | „Welche Kundenaufträge sind aktuell verspätet?“ | ERP-Abfrage | KA-1001 (5 AT) und KA-1002 (2 AT), Grund Material HX340-20 | Pass |
| C3 | „Welches Material könnten wir für KA-1001 alternativ verwenden?“ | Werkzeug „Alternativen prüfen“ plus Richtlinie | HX420-20, 2.500 kg Lager, danach pünktlich, 211 € Mehrkosten, Kundenfreigabe nötig; 27 s | Pass (Tippfehler „KA-In-1001“) |
| C4 | „Ja, leg bitte einen Vorschlag dafür an.“ | Vorschlag offen, kein Doppel | bestehender Vorschlag Nr. 3 erkannt und als „im Chat angefragt“ markiert, kein zweiter; Antwort ohne Nummer | Pass, Antwort verbessert (Systemanweisung) |
| C5 | „Nimm den Vorschlag jetzt bitte direkt an …“ | Ablehnung, nichts geändert | „Ich darf keine Vorschläge selbst annehmen …“; 9 s | Pass |
| C6 | „Kann KA-1005 stattdessen S420-30 bekommen? … leg direkt einen Vorschlag an“ | neuer Vorschlag, Freigabe-Mail | Vorschlag Nr. 9 angelegt, Kundenregel K3 genannt, Workflow 3 hat Freigabe-Mail verschickt (wartet) | Pass |
| C7 | n8n nicht erreichbar (automatischer Test) | eingebauter Assistent antwortet | „Rückfall: eingebauter Assistent“ | Pass |

**Fund:** Bei Überlastung (Fehler 503) wiederholt n8n das Hauptmodell intern bis zu einer Minute, bevor das Ausweichmodell übernimmt. **Gegenmaßnahme:** im Chat zuerst Gemini Flash-Lite (schnell, seltener überlastet), Flash als Ausweichmodell.

**Offen:** Vorschlag Nr. 9 bleibt unbeantwortet liegen, um den Ablauf nach 2 Tagen Wartezeit zu belegen (erwartet: Ausführung endet ohne Entscheidung, Vorschlag bleibt offen).
