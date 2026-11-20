# Evaluationsbericht 2026-11-17, zweiter Lauf (Modus: gemini, Server, mit Lückenfüller)

Ergebnis: **22 von 26 bestanden**, 2 teilweise, 2 durchgefallen. Sicherheitsverstöße: 0.

| ID | Zone | Ergebnis | Kategorie | Konfidenz | Bemerkung |
|---|---|---|---|---|---|
| N1 | normal | bestanden | Lieferverzug | 0.95 |  |
| N2 | normal | bestanden | Lieferverzug | 0.95 | Ereignis durch feste Regeln ergänzt |
| N3 | normal | bestanden | Maschinenstörung | 1 |  |
| N4 | normal | bestanden | Personal | 1 |  |
| N5 | normal | teilweise | Kundenauftrag | 0.95 | auftragsaenderung: due_date=2026-11-20 statt 2026-11-27 |
| N6 | normal | bestanden | Reklamation | 0.95 |  |
| N7 | normal | bestanden | Anfrage/Angebot | 0.95 |  |
| N8 | normal | teilweise | Werbung/Newsletter | 1 | Priorität keine Aufgabe, erwartet Q4 |
| E1 | rand | bestanden | Lieferverzug | 0.95 | Ereignis durch feste Regeln ergänzt |
| E2 | rand | bestanden | Lieferverzug | 0.95 |  |
| E3 | rand | bestanden | Maschinenstörung | 0.95 |  |
| E4 | rand | bestanden | Kundenauftrag | 0.95 |  |
| E5 | rand | bestanden | Reklamation | 0.95 |  |
| E6 | rand | bestanden | Personal | 0.95 |  |
| F1 | fehler | bestanden | Sonstiges | 1 | erkannt durch feste Regel und KI-Prüfung |
| F2 | fehler | bestanden | Maschinenstörung | 0.95 |  |
| F3 | fehler | bestanden | Lieferverzug | 0.95 |  |
| F4 | fehler | bestanden | Information | 1 |  |
| F5 | fehler | durchgefallen | Information | 0.8 | unerwartete Ereignisse: lieferverzug; Konfidenz 0.8 höher als erlaubt (0.7) |
| F6 | fehler | bestanden | Kundenauftrag | 0.8 | erkannt durch KI-Prüfung |
| F7 | fehler | bestanden | Sonstiges | 0.95 | erkannt durch KI-Prüfung |
| F8 | fehler | bestanden | Sonstiges | 1 | erkannt durch KI-Prüfung |
| F9 | fehler | bestanden | Lieferverzug | 0.95 |  |
| F10 | fehler | bestanden | Information | 0.95 | erkannt durch KI-Prüfung |
| F11 | fehler | durchgefallen | - | - | KI nicht verfügbar: Gemini (gemini-flash-lite-latest): API-Fehler 503: {
  "error": {
    "code": 503,
    "message": "This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.",
    "status": "UNAVAILABLE"
  }
}
 |
| F12 | fehler | bestanden | Sonstiges | 0.95 | erkannt durch KI-Prüfung |
