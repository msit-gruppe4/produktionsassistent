#!/usr/bin/env python3
"""Holt die vier n8n-Workflows (nur lesend) und speichert eine bereinigte Fassung für GitHub.

Entfernt: Projekt- und Besitzerangaben, Versions- und Workflow-IDs, Credential-IDs (der Name bleibt,
damit n8n beim Import gleichnamige Credentials zuordnen kann), Testdaten (pinData), statische Daten.
Ersetzt: alle Mailadressen durch Platzhalter, z. B. name+alarm@gmail.com -> DEINE-ADRESSE+alarm@gmail.com.

Aufruf im Projektordner: python3 n8n/export-github.py
"""
import json, os, re, subprocess, sys

WORKFLOWS = {
    'XolkhRQa8UPfLvR0': '0-Fehlerbehandlung.json',
    '4jTATCZhwwYQmlgB': '1-Mail-Eingang-Gmail.json',
    'OL39ICjoeKu4IUED': '2-Tagesbriefing.json',
    'LT9LUYxdoo69CtsC': '3-Alarme-und-Freigaben.json',
    'EVk3ECRp8lNxWpw9': '4-Assistent-Chat.json',
    'hnXRuB6SBUYU4Vb4': '5-Wissensbasis-laden.json',
    'xZeLqcUvlq9uQyA7': '6-Postfach-Spiegel.json',
    'R3BRAtLz6j1vcWu4': '7-Mail-als-Kunde-senden.json',
}
# Neutrale Credential-Namen je Typ fürs Teilen (so legen Kolleginnen und Kollegen ihre eigenen an)
CRED_BY_TYPE = {'gmailOAuth2': 'Gmail Produktionsassistent'}
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'export-github')
LESEN = os.path.expanduser('~/.local/bin/n8n-lesen')

def mask_mail(text):
    text = re.sub(r'[\w.-]+\+([\w-]+)@gmail\.com', r'DEINE-ADRESSE+\1@gmail.com', text)
    return re.sub(r'(?<![\w+.-])(?!DEINE-ADRESSE)[\w.-]+@[\w-]+\.[\w.]+', 'DEINE-ADRESSE@gmail.com', text)

def clean(o):
    if isinstance(o, dict): return {k: clean(v) for k, v in o.items()}
    if isinstance(o, list): return [clean(v) for v in o]
    if isinstance(o, str): return mask_mail(o)
    return o

def main():
    os.makedirs(OUT, exist_ok=True)
    for wid, fname in WORKFLOWS.items():
        subprocess.run([LESEN, 'workflow', wid], check=True, stdout=subprocess.DEVNULL)
        w = json.load(open(f'/tmp/n8n-lesen/wf_{wid}.json', encoding='utf-8'))
        nodes = []
        for n in w['nodes']:
            n = {k: v for k, v in n.items() if k != 'id'}
            if n.get('credentials'):
                n['credentials'] = {t: {'name': CRED_BY_TYPE.get(t, c['name'])} for t, c in n['credentials'].items()}
            if n['type'].endswith('.set'):  # eigene Drive-Ordner-ID nicht veröffentlichen
                for a in n['parameters'].get('assignments', {}).get('assignments', []):
                    if a.get('name') == 'ordner_id': a['value'] = 'ID-DEINES-DRIVE-ORDNERS'
            nodes.append(n)
        settings = {k: v for k, v in (w.get('settings') or {}).items() if k in ('executionOrder', 'timeSavedPerExecution')}
        out = clean({'name': w['name'], 'nodes': nodes, 'connections': w['connections'], 'settings': settings})
        with open(os.path.join(OUT, fname), 'w', encoding='utf-8') as f:
            json.dump(out, f, ensure_ascii=False, indent=2)
            f.write('\n')
        print(f'{fname}: {len(nodes)} Nodes')

if __name__ == '__main__':
    sys.exit(main())
