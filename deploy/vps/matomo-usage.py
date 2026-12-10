#!/usr/bin/env python3
"""Envoie la mesure d'usage de la carte (usage.log écrit par nginx, sans IP ni cookie) à Matomo.

Rien n'est ajouté dans le navigateur des habitants : c'est le serveur qui relit son journal et transmet chaque ligne
(affichage de l'encart, ouverture de l'application) à l'API de suivi de Matomo, comme une visite à part :
sans identifiant de visiteur, sans compte, sans adresse IP du visiteur (Matomo ne voit que celle du serveur).
Lancé toutes les 10 minutes (maillage-matomo.timer) : Matomo n'accepte une date passée sans jeton d'accès
que jusqu'à 4 heures ; les lignes plus anciennes sont ignorées.

Réglages (variables d'environnement) : MATOMO_URL (…/matomo.php), MATOMO_SITE (numéro du site), USAGE_LOG,
ETAT (fichier de reprise). --essai : affiche ce qui serait envoyé, sans rien envoyer ni retenir.
Python, bibliothèque standard seule.
"""
import json
import os
import secrets
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

MATOMO_URL = os.environ.get('MATOMO_URL', 'https://stats.filanea.fr/matomo.php')
SITE = os.environ.get('MATOMO_SITE', '10')
LOG = os.environ.get('USAGE_LOG', '/srv/sites/maillage/logs/usage.log')
ETAT = os.environ.get('ETAT', os.path.join(os.environ.get('STATE_DIRECTORY', '.'), 'etat.json'))
CARTE = 'https://carte.filanea.fr'
AGE_MAX = timedelta(hours=3, minutes=30)  # marge sous la limite de 4 h de Matomo
PAQUET = 50
# sites d'essai (postes de développement) : pas comptés
REF_IGNOREES = ('localhost', '127.0.0.1', '[::1]')
EVENEMENTS = {'encart': ('/widget.html', 'Encart affiché'), 'appli': ('/', 'Application ouverte')}


def champ(v):
    """Paramètre de requête tel que nginx l'écrit (« valeur- », ou « -- » si absent)."""
    v = v[:-1] if v.endswith('-') else v
    return '' if v == '-' else urllib.parse.unquote(v)[:100]


def requete(ligne, maintenant):
    p = ligne.split()
    if len(p) != 9 or p[1] not in EVENEMENTS:
        return None
    try:
        quand = datetime.fromisoformat(p[0]).astimezone(timezone.utc)
    except ValueError:
        return None
    if maintenant - quand > AGE_MAX:
        return None
    _, evt, _compte, ref, reseau, commune, src, appareil, fmt = p  # le compte d'accès n'est pas transmis
    if ref.endswith(REF_IGNOREES) or ref.endswith(('.local', '.test', '.localhost')):
        return None
    chemin, nom = EVENEMENTS[evt]
    reseau, commune, src, fmt = champ(reseau), champ(commune), champ(src), champ(fmt)
    url = CARTE + chemin + ('?' + urllib.parse.urlencode({'reseau': reseau}) if reseau else '')
    q = {
        'idsite': SITE, 'rec': '1', 'apiv': '1', 'send_image': '0',
        'url': url, 'action_name': nom,
        # une visite par ligne, sans identifiant réutilisé
        'new_visit': '1', '_id': secrets.token_hex(8),
        'ua': 'Filanea (journal du serveur)',
        'cdt': quand.strftime('%Y-%m-%d %H:%M:%S'),
        'dimension1': reseau, 'dimension2': commune, 'dimension3': src, 'dimension4': appareil, 'dimension5': fmt,
    }
    if ref != '-':
        q['urlref'] = f'https://{ref}/'
    return '?' + urllib.parse.urlencode({k: v for k, v in q.items() if v != ''})


def envoyer(requetes):
    corps = json.dumps({'requests': requetes}).encode()
    req = urllib.request.Request(MATOMO_URL, data=corps, headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as r:
        reponse = json.loads(r.read() or b'{}')
    if reponse.get('status') != 'success':
        raise RuntimeError(f'Matomo : {reponse}')
    return reponse.get('tracked', 0)


def main():
    essai = '--essai' in sys.argv
    try:
        st = os.stat(LOG)
    except FileNotFoundError:
        return
    try:
        etat = json.load(open(ETAT))
    except (OSError, ValueError):
        etat = {}
    # journal remplacé ou raccourci : on reprend au début (les lignes trop anciennes sont ignorées)
    debut = etat.get('position', 0) if etat.get('inode') == st.st_ino and etat.get('position', 0) <= st.st_size else 0
    with open(LOG, 'rb') as f:
        f.seek(debut)
        bloc = f.read()
    fin = debut + bloc.rfind(b'\n') + 1 if b'\n' in bloc else debut  # dernière ligne complète
    maintenant = datetime.now(timezone.utc)
    lignes = bloc[:fin - debut].decode('utf-8', 'replace').splitlines()
    requetes = [r for r in (requete(l, maintenant) for l in lignes) if r]
    if essai:
        print(f'{len(lignes)} ligne(s) nouvelle(s), {len(requetes)} à envoyer')
        for r in requetes:
            print(urllib.parse.unquote(r))
        return
    total = 0
    for i in range(0, len(requetes), PAQUET):
        total += envoyer(requetes[i:i + PAQUET])
    tmp = ETAT + '.tmp'
    with open(tmp, 'w') as f:
        json.dump({'inode': st.st_ino, 'position': fin}, f)
    os.replace(tmp, ETAT)
    if requetes:
        print(f'{total} visite(s) envoyée(s) à Matomo sur {len(lignes)} ligne(s)')


if __name__ == '__main__':
    main()
