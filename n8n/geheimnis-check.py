#!/usr/bin/env python3
"""Prüft vor dem Hochladen auf GitHub, ob Geheimnisse in Dateien stehen, die ins Repo kämen.

1. Vergleicht alle Werte aus portainer/geheim.env mit dem Inhalt jeder Datei (Werte werden nie ausgegeben).
2. Sucht private Begriffe aus n8n/privat-begriffe.txt (nicht im Repo), z. B. eigene Mailadressen.
3. Sucht typische Schlüsselmuster (Google-API-Schlüssel, Anthropic-Schlüssel, private Schlüssel, Bearer-Token).
Ausgabe: nur Dateiname und Art des Fundes. Aufruf im Projektordner: python3 n8n/geheimnis-check.py
"""
import fnmatch, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATTERNS = {
    'Google-API-Schlüssel': r'AIza[0-9A-Za-z_-]{30,}',
    'Anthropic-Schlüssel': r'sk-ant-[0-9A-Za-z_-]{20,}',
    'privater Schlüssel': r'-----BEGIN [A-Z ]*PRIVATE KEY-----',
    'Bearer-Token': r'Bearer\s+[0-9A-Za-z._-]{20,}',
}

def ignored(rel, rules):
    for r in rules:
        if r.endswith('/') and (rel + '/').startswith(r): return True
        if fnmatch.fnmatch(rel, r) or fnmatch.fnmatch(os.path.basename(rel), r): return True
    return False

def main():
    rules = [l.strip() for l in open(os.path.join(ROOT, '.gitignore'), encoding='utf-8') if l.strip() and not l.startswith('#')]
    secrets = []
    env = os.path.join(ROOT, 'portainer', 'geheim.env')
    if os.path.exists(env):
        for line in open(env, encoding='utf-8'):
            if '=' in line and not line.lstrip().startswith('#'):
                k, v = line.strip().split('=', 1)
                v = v.strip().strip('"\'')
                if len(v) >= 8: secrets.append((k, v))
    private = []
    pf = os.path.join(ROOT, 'n8n', 'privat-begriffe.txt')  # nicht im Repo, eine Zeile je Begriff
    if os.path.exists(pf):
        private = [l.strip().lower() for l in open(pf, encoding='utf-8') if l.strip() and not l.startswith('#')]
    finds, count = [], 0
    for dirpath, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d != '.git' and not ignored(os.path.relpath(os.path.join(dirpath, d), ROOT), rules)]
        for f in files:
            rel = os.path.relpath(os.path.join(dirpath, f), ROOT)
            if ignored(rel, rules): continue
            try: text = open(os.path.join(dirpath, f), encoding='utf-8', errors='ignore').read()
            except OSError: continue
            count += 1
            for k, v in secrets:
                if v in text: finds.append(f'{rel}: Wert von {k} aus geheim.env')
            low = text.lower()
            for i, b in enumerate(private):
                if b in low: finds.append(f'{rel}: privater Begriff Nr. {i + 1} aus privat-begriffe.txt')
            for name, pat in PATTERNS.items():
                if re.search(pat, text): finds.append(f'{rel}: {name}')
    print(f'{count} Dateien geprüft, {len(secrets)} Werte aus geheim.env verglichen.')
    for x in finds: print('FUND', x)
    print('Keine Geheimnisse gefunden.' if not finds else f'{len(finds)} Fund(e): vor dem Hochladen entfernen!')
    return 1 if finds else 0

if __name__ == '__main__':
    sys.exit(main())
