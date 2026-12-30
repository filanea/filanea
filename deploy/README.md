# Mise en ligne privée : carte.filanea.fr

Même schéma que les autres sites statiques du VPS (voir `/srv/sites/README.md` sur le VPS, modèle homecinema) :

- **DNS** (zones OVH) : `carte.filanea.fr`, `app.filanea.fr`, `filanea.fr`, `www.filanea.fr`, `filanea.com` et `www.filanea.com` pointent vers
  l'adresse du VPS. `filanea.fr`, `filanea.com` et `www.filanea.com` renvoient vers le site de présentation www.filanea.fr ;
  l'ancienne adresse `maillage.tuatam.fr` (zone de tuatam.fr, gardée) renvoie définitivement vers la même page sur
  `carte.filanea.fr`. Tout est dans `compose.domain.yml`.
- **carte.filanea.fr** est l'adresse de la carte depuis le 09/12/2026. La première adresse **app.filanea.fr** reste en
  service : ses pages renvoient (301) vers carte.filanea.fr, mais l'encart, les données, les contenus, les calendriers
  et l'API y répondent toujours, pour les encarts déjà collés, les abonnements des habitants et les extensions WordPress
  réglées sur l'ancienne adresse (map `$vers_carte` de `nginx.conf`). Ne jamais la couper.
- **VPS** : `/srv/sites/maillage/` → conteneur `maillage-web` (nginx 1.27 alpine) derrière le proxy Traefik de Coolify
  (réseau Docker `coolify`, certificat Let's Encrypt). Fichiers versionnés ici : `compose.yml`, `compose.domain.yml`, `nginx.conf`.
- **Accès privé** : authentification HTTP gérée par nginx, comptes dans `/srv/sites/maillage/private/htpasswd`
  (root:101 640, hors dossier web). Non indexé : en-tête `X-Robots-Tag`, `robots.txt`, balise `noindex`.
- **Page « Bientôt disponible »** (`public/maintenance.html`) : un visiteur sans identifiant la voit à la place de
  la carte et de ses données, au lieu de la fenêtre de mot de passe. L'équipe ouvre d'abord
  `https://carte.filanea.fr/connexion` (identifiant demandé), puis le navigateur l'envoie pour tout le site.
  Un mauvais identifiant répond toujours 401. Encart, espace mairie, contenus et À propos restent publics.
  Le site de présentation www.filanea.fr est public et indexé depuis le 09/12/2026 (carte toujours privée).
  Ouvrir la carte à tous : passer `$carte_ouverte` à `1` en haut de `nginx.conf` et `APPLI_PUBLIQUE` à `"1"` (service
  `mairie` de `compose.yml` : l'extension WordPress et l'encart affichent alors leurs liens vers la carte), puis
  `./deploy/deploy-vps.sh --config`, qui refuse deux valeurs différentes. Refermer : remettre `0` partout. Côté vitrine (`vitrine/index.html`) :
  retirer `&liens=non` de l'encart de démonstration et remettre le bouton « Explorer la carte d'Annonay »
  (`https://carte.filanea.fr/?reseau=coqueligo&commune=07010`) à la place de « Demander la carte de votre commune ».
- Notes OpenStreetMap (corrections des lieux proposées par les mairies) : `OSM_API` dans le service `mairie` de
  `compose.yml` (vide = envoi désactivé). Elles partent anonymes ; pour les signer du compte OpenStreetMap de
  Filanea, fournir son jeton OAuth 2 (droit « write_notes ») dans `OSM_JETON`, hors du dépôt.

## Publier une mise à jour (depuis le Mac)

```bash
cd demonstrateur && ./deploy/deploy-vps.sh
```

Le Mac envoie le code (dépôt nu `/srv/sites/maillage/depot.git`) ; **le VPS construit et publie** (`deploy/vps/publier.sh`,
unités systemd `maillage-*`), après contrôle des données, tests du calculateur et build. `--donnees` force la mise à jour
des horaires, `--retour` remet les données précédentes, `--config` envoie aussi `compose*.yml` et `nginx.conf` puis relance
le conteneur. Mise à jour automatique chaque matin et e-mails : [../EXPLOITATION.md](../EXPLOITATION.md), section 3.

## Comptes d'accès

Les commandes ci-dessous lisent l'accès au serveur dans `deploy/config.sh` (non versionné, modèle `deploy/config.exemple.sh`) : lancer d'abord `. deploy/config.sh` depuis `demonstrateur/`.

Ajouter un compte (le mot de passe est demandé deux fois au clavier, rien n'est stocké en clair) ; remplacer `demo` par le nom voulu :

```bash
ssh -t -i "$VPS_KEY" "$VPS_HOST" 'h=$(openssl passwd -apr1) && echo "demo:$h" | sudo tee -a /srv/sites/maillage/private/htpasswd >/dev/null && echo "Compte ajouté"'
```

nginx relit le fichier à chaque requête : pas de redémarrage.

Le fichier est monté seul dans le conteneur : Docker suit son inode. Il faut donc le **réécrire sur place**
(`cat … >`), jamais le remplacer (`sed -i`, éditeur, `mv`), sinon le conteneur garde l'ancienne version.

Changer le mot de passe d'un compte (ici `demo`) :

```bash
ssh -t -i "$VPS_KEY" "$VPS_HOST" 'F=/srv/sites/maillage/private/htpasswd; h=$(openssl passwd -apr1) && sudo install -m 600 /dev/null $F.new && { sudo grep -v "^demo:" $F; printf "demo:%s\n" "$h"; } | sudo tee $F.new >/dev/null && sudo sh -c "cat $F.new > $F && rm $F.new" && echo "Mot de passe changé"'
```

Retirer un compte :

```bash
ssh -i "$VPS_KEY" "$VPS_HOST" 'F=/srv/sites/maillage/private/htpasswd; sudo sh -c "grep -v \"^demo:\" $F > $F.new; cat $F.new > $F && rm $F.new" && echo "Compte retiré"'
```

## Limites de l'accès privé

Le site est protégé, mais il appelle des services tiers depuis le navigateur des visiteurs : fond de carte OpenFreeMap,
adresses (Base Adresse Nationale), marche à pied (FOSSGIS), recalage OSRM côté pipeline, temps réel SNCF. Ils ne reçoivent
que des requêtes anonymes (coordonnées de départ et d'arrivée pour la marche). À remplacer par des services hébergés
avant une diffusion large.

## Encart public « prochains départs »

Seuls `/widget.html`, ses fichiers `assets/widget-*` et `assets/modulepreload-polyfill-*`, et les
`data/<territoire>/widget-<commune>.json` sont servis sans mot de passe (voir `nginx.conf`). Tout le reste
demande toujours un compte. Pour qu'une autre commune puisse intégrer l'encart, ajouter son domaine à
`ENCART_SITES` dans `config.sh` (privé) puis lancer `./deploy/deploy-vps.sh --config`.
Code à coller dans le site de la commune : modèle `encart-exemple.html`, ou l'onglet Encart de l'espace mairie.

## Mesure d'usage (sans IP ni cookie)

nginx n'écrit qu'un journal : `/srv/sites/maillage/logs/usage.log`, une ligne par affichage de l'encart et par
ouverture de l'application (date, événement, compte, site d'origine, commune, provenance, type d'appareil).
Ni adresse IP, ni cookie, ni robots. On compte donc des affichages, pas des personnes.

```bash
./deploy/stats.sh        # 30 derniers jours
./deploy/stats.sh 7      # 7 derniers jours
```

Envoi vers Matomo (stats.filanea.fr, site n° 10) : `vps/matomo-usage.py`, toutes les 10 minutes. Installation ou mise à jour des unités :

```bash
ssh … 'sudo cp /srv/sites/maillage/depot/demonstrateur/deploy/vps/maillage-matomo.* /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now maillage-matomo.timer'
```

Essai sans rien envoyer : `python3 -I deploy/vps/matomo-usage.py --essai` (variables `USAGE_LOG`, `ETAT`).

## Alerte d'expiration des données

`check_data.py` contrôle, pour chaque territoire, la fin de validité des flux GTFS, la fin de la fenêtre
d'horaires précalculée et la publication d'une nouvelle version sur data.gouv.fr (alerte à 21 jours).
Le VPS le lance chaque matin sur les données en ligne (`maillage-donnees.timer`, 5 h) : une nouvelle version
déclenche la mise à jour, une échéance sans nouvelle version envoie un e-mail.
Après l'expiration, l'encart affiche « horaires en cours de mise à jour » au lieu de « aucun départ ».

## Sonde de disponibilité

`vps/sonde.sh`, lancée toutes les 5 minutes par `maillage-sonde.timer`, vérifie depuis le VPS :
la vitrine et la carte (réponse 200 et texte « Filanea » ; sans identifiant, la carte répond par sa page d'attente),
l'espace mairie (`/api/mairie/notif/cle`), le relais temps réel (interrogé dans son conteneur), l'état des conteneurs,
l'échéance des certificats (alerte à moins de 14 jours) et le disque (alerte à 90 %).
Un échec est refait 30 s plus tard avant de compter. Un e-mail à l'apparition ou au changement d'une panne,
un à la reprise, rien entre les deux (état dans `/var/lib/maillage-sonde`). Destinataire : celui des autres alertes.
Elle ne voit pas une panne du VPS lui-même : un service externe (UptimeRobot) surveille les deux adresses publiques.

Installation ou mise à jour (après `deploy-vps.sh`, qui envoie le script) :
`sudo cp …/deploy/vps/maillage-sonde.* /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now maillage-sonde.timer`
(chemin complet : `/srv/sites/maillage/depot/demonstrateur/deploy/vps/`).
Essai sans toucher l'état réel, panne simulée par une page absente :
`sudo SONDE_ETAT=/tmp/sonde-essai SONDE_URLS='https://www.filanea.fr/sonde-essai Filanea' ./sonde.sh`
(un e-mail de panne ; relancer avec le seul `SONDE_ETAT` envoie l'e-mail de reprise).
