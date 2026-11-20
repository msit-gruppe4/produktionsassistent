#!/usr/bin/env python3
"""Privatsphäre-Check für alle Dateien im Repo (git ls-files).

Rot wird:
- verbotene Dateitypen: .env-Dateien, Datenbanken, Schlüsseldateien
- lokale Benutzerpfade (/Users/name, C:\\Users\\name, /home/name)
- Mailadressen, die weder Testadressen (example.com, .example, .test ...) noch
  bekannte Platzhalter sind (Liste unten). Neue Platzhalter hier ergänzen.
Ausgabe nur Datei und Art des Fundes, nie der Wert selbst.
"""
import re
import subprocess
import sys

VERBOTEN = re.compile(r"(^|/)(\.env(\..*)?|geheim\.env)$|\.(db|sqlite|sqlite3|pem|key|p12|pfx)$", re.I)
ERLAUBT_ENV = re.compile(r"\.env\.example$", re.I)
PFAD = re.compile(r"/Users/[a-z][\w.-]+/|[A-Za-z]:\\\\?Users\\\\?[\w.-]+|/home/(?!node/)[a-z][\w.-]+/")
MAIL = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+")
TESTDOMAIN = re.compile(r"@([\w.-]+\.)?(example\.(com|org|net)|[\w-]+\.(example|test|invalid|localhost))$", re.I)
# Platzhalter in Anleitungen und n8n-Workflows (lokaler Teil vor dem +)
PLATZHALTER = ("deine-adresse", "projekt.test", "vorname.name", "name", "fremd", "noreply")
SONST_ERLAUBT = re.compile(r"(users\.noreply\.github\.com|anthropic\.com)$", re.I)


def mail_erlaubt(adresse):
    if TESTDOMAIN.search(adresse) or SONST_ERLAUBT.search(adresse):
        return True
    lokal = adresse.split("@", 1)[0].lower()
    basis = lokal.split("+", 1)[0]
    return basis in PLATZHALTER or basis == "" or basis.isdigit()


def main():
    dateien = subprocess.run(["git", "ls-files", "-z"], capture_output=True, check=True).stdout.decode().split("\0")
    funde = []
    for datei in filter(None, dateien):
        if VERBOTEN.search(datei) and not ERLAUBT_ENV.search(datei):
            funde.append(f"{datei}: verbotener Dateityp")
            continue
        if datei.startswith(".github/scripts/"):
            continue
        try:
            with open(datei, "rb") as f:
                roh = f.read()
        except OSError:
            continue
        if b"\0" in roh[:4096]:
            continue  # Binärdatei
        text = roh.decode("utf-8", errors="ignore")
        if PFAD.search(text):
            funde.append(f"{datei}: lokaler Benutzerpfad")
        for treffer in MAIL.finditer(text):
            if not mail_erlaubt(treffer.group(0)):
                funde.append(f"{datei}: Mailadresse ({treffer.group(0)[:3]}***)")
                break
    print(f"{len([d for d in dateien if d])} Dateien geprüft.")
    for f in funde:
        print("FUND", f)
    print("Alles sauber." if not funde else f"{len(funde)} Fund(e): bitte entfernen.")
    return 1 if funde else 0


if __name__ == "__main__":
    sys.exit(main())
