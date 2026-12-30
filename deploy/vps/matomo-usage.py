#!/usr/bin/env python3
"""Envoie la mesure d'usage de la carte (usage.log écrit par nginx, sans IP ni cookie) à Matomo.

Rien n'est ajouté dans le navigateur des habitants : c'est le serveur qui relit son journal et transmet chaque ligne
(affichage de l'encart, ouverture de l'application) à l'API de suivi de Matomo, comme une visite à part :
sans identifiant de visiteur, sans compte, sans adresse IP du visiteur (Matomo ne voit que celle du serveur).
Lancé toutes les 10 minutes (maillage-matomo.timer) : Matomo n'accepte une date passée sans jeton d'accès
que jusqu'à 4 heures ; les lignes plus anciennes sont ignorées.

Les communes qui ont choisi Matomo dans l'espace mairie (contenus/<territoire>/identites.json, « mesure ») reçoivent
aussi, dans leur propre Matomo, les ouvertures de leur carte et les affichages de leurs encarts, de la même façon.

Réglages (variables d'environnement) : MATOMO_URL (…/matomo.php), MATOMO_SITE (numéro du site), USAGE_LOG, CONTENUS
(dossier des contenus publiés), ETAT (fichier de reprise). --essai : affiche ce qui serait envoyé, sans rien envoyer ni retenir.
Python, bibliothèque standard seule.
"""
import glob
import ipaddress
import json
import os
import secrets
import socket
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

MATOMO_URL = os.environ.get('MATOMO_URL', 'https://stats.filanea.fr/matomo.php')
SITE = os.environ.get('MATOMO_SITE', '10')
LOG = os.environ.get('USAGE_LOG', '/srv/sites/maillage/logs/usage.log')
CONTENUS = os.environ.get('CONTENUS', '/srv/sites/maillage/contenus')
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


def mairies():
    """Matomo choisi par chaque commune : {(territoire, identifiant ou code INSEE): {url, site}}."""
    out = {}
    for f in glob.glob(os.path.join(CONTENUS, '*', 'identites.json')):
        t = os.path.basename(os.path.dirname(f))
        try:
            communes = json.load(open(f, encoding='utf-8')).get('communes', [])
        except (OSError, ValueError):
            continue
        for c in communes:
            m = c.get('mesure') or {}
            if m.get('outil') == 'matomo' and m.get('url', '').startswith('https://') and m.get('site'):
                for k in (c.get('commune'), c.get('insee')):
                    if k:
                        out[(t, k)] = {'url': m['url'].rstrip('/') + '/matomo.php', 'site': str(m['site'])}
    return out


def hote_public(url):
    """Serveur public seulement (ni local ni réseau privé), vérifié au moment de l'envoi."""
    try:
        hote = urllib.parse.urlsplit(url).hostname or ''
        return bool(hote) and all(ipaddress.ip_address(a[4][0].split('%')[0]).is_global for a in socket.getaddrinfo(hote, 443))
    except (OSError, ValueError):
        return False


def requete(ligne, maintenant, cibles=None):
    """Requête pour le Matomo de Filanea ; avec cibles (Matomo des communes), aussi (clé, requête) pour celui de la
    commune concernée, ou None."""
    p = [v or '-' for v in ligne.rstrip('\n').split(' ')]  # compte vide (12 au 30/12/2026) : « - »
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
    pour_filanea = '?' + urllib.parse.urlencode({k: v for k, v in q.items() if v != ''})
    if cibles is None:
        return pour_filanea
    cible = cibles.get((reseau, commune))
    if not cible:
        return pour_filanea, None
    qm = {k: v for k, v in q.items() if not k.startswith('dimension') and v != ''}
    qm.update(idsite=cible['site'], _id=secrets.token_hex(8),
              url=CARTE + chemin + '?' + urllib.parse.urlencode({'reseau': reseau, 'commune': commune}),
              action_name=nom + (f' ({fmt})' if evt == 'encart' and fmt else ''))
    return pour_filanea, (cible['url'], '?' + urllib.parse.urlencode(qm))


def envoyer(requetes, url=MATOMO_URL):
    corps = json.dumps({'requests': requetes}).encode()
    req = urllib.request.Request(url, data=corps, headers={'Content-Type': 'application/json', 'User-Agent': 'Filanea (mesure de la mairie)'})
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
    cibles = mairies()
    paires = [r for r in (requete(l, maintenant, cibles) for l in lignes) if r]
    requetes = [f for f, _ in paires]
    par_mairie = {}
    for _, m in paires:
        if m:
            par_mairie.setdefault(m[0], []).append(m[1])
    if essai:
        print(f'{len(lignes)} ligne(s) nouvelle(s), {len(requetes)} à envoyer')
        for r in requetes:
            print(urllib.parse.unquote(r))
        for url, rs in par_mairie.items():
            print(f'{len(rs)} pour {url}')
        return
    total = 0
    for i in range(0, len(requetes), PAQUET):
        total += envoyer(requetes[i:i + PAQUET])
    # Matomo des communes : une panne chez l'une n'empêche ni les autres ni la reprise (rien n'est réessayé)
    for url, rs in par_mairie.items():
        if not hote_public(url):
            continue
        try:
            for i in range(0, len(rs), PAQUET):
                envoyer(rs[i:i + PAQUET], url)
        except Exception as e:  # noqa: BLE001
            print(f'Matomo de commune injoignable ({urllib.parse.urlsplit(url).hostname}) : {e}', file=sys.stderr)
    tmp = ETAT + '.tmp'
    with open(tmp, 'w') as f:
        json.dump({'inode': st.st_ino, 'position': fin}, f)
    os.replace(tmp, ETAT)
    if requetes:
        print(f'{total} visite(s) envoyée(s) à Matomo sur {len(lignes)} ligne(s)')


if __name__ == '__main__':
    main()
