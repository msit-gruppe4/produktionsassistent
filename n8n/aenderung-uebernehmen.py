#!/usr/bin/env python3
"""Übernimmt einen von Kolleginnen oder Kollegen geänderten Workflow (n8n-Download als JSON) in das eigene n8n.

Ablauf:
  1. passenden Workflow im eigenen n8n über den Namen finden (z. B. "Produktionsassistent 4: …")
  2. alten Stand sichern (~/n8n-backup-pa/vor-aenderung-<Zeit>/)
  3. eigene Credentials (je Typ), eigene Werte im Node "Einstellungen", eigenen Gmail-Filter,
     Webhook-IDs und Workflow-Einstellungen (Error Workflow) wieder einsetzen
  4. Unterschiede anzeigen; erst mit --anwenden wird gespeichert

Aufruf:  python3 n8n/aenderung-uebernehmen.py <datei.json>            (nur anzeigen)
         python3 n8n/aenderung-uebernehmen.py <datei.json> --anwenden  (übernehmen)
Der API-Schlüssel wird aus ~/.n8n_api_key gelesen und nie ausgegeben, die Adresse aus ~/.n8n_url.
"""
import copy, datetime, json, os, re, sys, urllib.request

# Adresse der n8n-API aus ~/.n8n_url (steht bewusst nicht im Code)
BASE = open(os.path.expanduser('~/.n8n_url')).read().strip()
KEY = open(os.path.expanduser('~/.n8n_api_key')).read().strip()
PROJECT_IDS = ['XolkhRQa8UPfLvR0', '4jTATCZhwwYQmlgB', 'OL39ICjoeKu4IUED', 'LT9LUYxdoo69CtsC',
               'EVk3ECRp8lNxWpw9', 'hnXRuB6SBUYU4Vb4', 'xZeLqcUvlq9uQyA7', 'R3BRAtLz6j1vcWu4']

def api(method, path, body=None):
    req = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode() or '{}')

def comparable(n):
    return json.dumps({k: v for k, v in n.items() if k not in ('id', 'position', 'credentials', 'webhookId')}, sort_keys=True, ensure_ascii=False)

def main():
    if len(sys.argv) < 2:
        print(__doc__); return 1
    apply = '--anwenden' in sys.argv
    inc = json.load(open(sys.argv[1], encoding='utf-8'))
    name = inc.get('name', '')
    current = {i: api('GET', f'/workflows/{i}') for i in PROJECT_IDS}
    target = next((w for w in current.values() if w['name'] == name), None)
    if not target:
        m = re.match(r'Produktionsassistent (\d+):', name)
        target = next((w for w in current.values() if m and w['name'].startswith(f'Produktionsassistent {m.group(1)}:')), None)
    if not target:
        print(f'Kein passender Projekt-Workflow für "{name}" gefunden. Neue Workflows bitte von Hand importieren.'); return 1
    print(f'Ziel: {target["name"]} ({target["id"]})')

    # eigene Credentials je Typ (aus dem Ziel, sonst aus allen Projekt-Workflows)
    creds = {}
    for w in [target] + list(current.values()):
        for n in w['nodes']:
            for t, c in (n.get('credentials') or {}).items():
                creds.setdefault(t, {'id': c['id'], 'name': c['name']})
    known_types = {(n['type'], n.get('typeVersion')) for w in current.values() for n in w['nodes']}
    old_by_name = {n['name']: n for n in target['nodes']}

    nodes = copy.deepcopy(inc['nodes'])
    warn = []
    for n in nodes:
        old = old_by_name.get(n['name'])
        for t in list((n.get('credentials') or {}).keys()):
            if t in creds: n['credentials'][t] = creds[t]
            else: warn.append(f'Node "{n["name"]}": Credential-Typ {t} gibt es bei dir noch nicht, bitte danach von Hand zuweisen'); del n['credentials'][t]
        if old and n['type'].endswith('.set') and n['name'] == 'Einstellungen':
            mine = {a['name']: a['value'] for a in old['parameters'].get('assignments', {}).get('assignments', [])}
            for a in n['parameters'].get('assignments', {}).get('assignments', []):
                if a['name'] in mine: a['value'] = mine[a['name']]
                else: warn.append(f'Einstellungen: neues Feld "{a["name"]}" = "{a["value"]}" (prüfen)')
        if old and n['type'].endswith('gmailTrigger'):
            n['parameters']['filters'] = old['parameters'].get('filters', n['parameters'].get('filters'))
        if old and old.get('webhookId'): n['webhookId'] = old['webhookId']
        if (n['type'], n.get('typeVersion')) not in known_types and not n['type'].endswith('stickyNote'):
            warn.append(f'Node "{n["name"]}": {n["type"]} Version {n.get("typeVersion")} kam bisher nicht vor (Import prüfen)')
        if re.search(r'[\w.-]+\+[\w-]+@', json.dumps(n.get('parameters', {}))) and n['type'].endswith('stickyNote') is False and n['name'] != 'Einstellungen':
            warn.append(f'Node "{n["name"]}": enthält eine fest eingetragene Mailadresse, besser über Einstellungen lösen')

    st = {k: v for k, v in (target.get('settings') or {}).items() if k in ('executionOrder', 'timeSavedPerExecution', 'errorWorkflow')}
    if (inc.get('settings') or {}).get('timeSavedPerExecution') is not None:
        st['timeSavedPerExecution'] = inc['settings']['timeSavedPerExecution']

    # Unterschiede
    new_by_name = {n['name']: n for n in nodes}
    added = [k for k in new_by_name if k not in old_by_name]
    removed = [k for k in old_by_name if k not in new_by_name]
    changed = [k for k in new_by_name if k in old_by_name and comparable(new_by_name[k]) != comparable(old_by_name[k])]
    print('Neu:', ', '.join(added) or '-')
    print('Entfernt:', ', '.join(removed) or '-')
    print('Geändert:', ', '.join(changed) or '-')
    print('Verbindungen geändert:', 'ja' if json.dumps(inc['connections'], sort_keys=True) != json.dumps(target['connections'], sort_keys=True) else 'nein')
    for w in warn: print('Hinweis:', w)
    if not apply:
        print('\nNur angezeigt. Zum Übernehmen mit --anwenden erneut aufrufen.'); return 0

    d = os.path.expanduser(f'~/n8n-backup-pa/vor-aenderung-{datetime.datetime.now():%Y%m%d-%H%M%S}')
    os.makedirs(d, exist_ok=True)
    json.dump(target, open(f'{d}/{target["id"]}.json', 'w'), ensure_ascii=False)
    res = api('PUT', f'/workflows/{target["id"]}', {'name': target['name'], 'nodes': nodes, 'connections': inc['connections'], 'settings': st})
    print(f'\nÜbernommen: {res.get("name")} (aktiv: {res.get("active")}). Sicherung: {d}')
    return 0

if __name__ == '__main__':
    sys.exit(main())
