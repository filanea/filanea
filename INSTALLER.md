# Installer Filanea chez vous

Ce guide s'adresse à une commune, une intercommunalité ou un prestataire qui veut faire tourner Filanea sur son propre
serveur, gratuitement, avec ses propres données. Tout le code nécessaire est dans ce dépôt, et les données viennent de
sources publiques : aucun abonnement ni clé d'accès n'est nécessaire.

Ce qu'il faut savoir avant de commencer :

- **L'application voyageurs est un site statique.** Une fois construite, c'est un dossier `dist/` (HTML, JavaScript,
  données JSON) que n'importe quel serveur web peut servir. Il n'y a ni base de données ni compte côté voyageurs.
- **Les données se construisent sur votre machine** avec le pipeline Python (`pipeline/`, bibliothèque standard seule).
  Il télécharge les horaires et les données ouvertes, puis écrit des fichiers JSON dans `public/data/<territoire>/`.
- **L'espace mairie est optionnel.** C'est un petit serveur Python, sans dépendance, qui permet aux agents d'une commune de
  publier messages, lieux, événements et balades. Sans lui, l'application fonctionne avec les seules données publiques.
- **Ce que nous utilisons pour carte.filanea.fr** (`deploy/compose.yml`, `deploy/nginx.conf`, `deploy/vps/`) est donné
  comme exemple. Ces fichiers supposent notre propre serveur (chemins `/srv/sites/maillage`, proxy Coolify, nos moteurs
  de calcul, notre relais d'e-mails) : à adapter, pas à copier tels quels.

Pour le détail de chaque étape, voir [EXPLOITATION.md](EXPLOITATION.md).

## 1. Ce qu'il faut

| Outil | Rôle |
|---|---|
| Node.js 22 et npm | construire l'application (`npm install` une fois) |
| Python 3 | pipeline de données et espace mairie, sans paquet à installer (toujours lancé en `python3 -I`) |
| curl | téléchargements (le pipeline s'en sert quand Python n'a pas ses certificats) |
| Docker (conseillé) | moteurs de calcul OSRM, pour des tracés de lignes qui suivent la route |
| Un serveur web | nginx, Caddy, Apache… pour servir `dist/` et, si besoin, relayer l'espace mairie |

Un petit serveur suffit : le site lui-même pèse quelques dizaines de Mo. La mise à jour des données demande plus de
mémoire pendant quelques minutes (environ 1 Go par moteur OSRM lancé) et quelques Go de disque pour les caches.

```bash
git clone https://github.com/filanea/filanea.git
cd filanea
npm install
npm run dev
```

L'application s'ouvre sur http://localhost:5199 avec les territoires de démonstration fournis.

## 2. Décrire votre territoire

Un territoire est un fichier JSON dans `pipeline/tenants/`. Le plus simple est de partir d'un fichier existant
(`pipeline/tenants/coqueligo.json`) et de le copier sous un nouveau nom, par exemple `pipeline/tenants/macommune.json`.

Champs à renseigner :

| Champ | Contenu |
|---|---|
| `tenant` | identifiant court, en minuscules, sans espace (`macommune`) : il sert de nom de dossier et d'adresse (`?reseau=macommune`) |
| `name`, `territory`, `tagline` | nom affiché, territoire couvert, phrase d'accroche |
| `center`, `bbox` | centre de la carte `[lon, lat]` et rectangle couvert `[lon min, lat min, lon max, lat max]` |
| `default_place` | point de départ proposé par défaut (`name`, `lat`, `lon`) |
| `window_days` | nombre de jours d'horaires gardés (60 par défaut) |
| `feeds` | les réseaux de transport (voir ci-dessous) |
| `links`, `credits`, `data_gaps` | liens utiles (site du réseau, billetterie), mentions des sources, limites connues |

Les autres blocs (`rail_stations`, `rail_timetables`, `snap_to_roads`, `match_to_roads`, `rail_route`) peuvent rester
tels quels : ils valent pour toute la France. `fares_file` (grille tarifaire) est facultatif.

### Trouver les horaires

Les horaires des réseaux français sont publiés au format GTFS sur
[transport.data.gouv.fr](https://transport.data.gouv.fr). Pour chaque réseau qui dessert votre territoire (bus urbains,
cars régionaux, transport à la demande, scolaires), ajoutez une entrée à `feeds` :

```json
{
  "id": "urbain",
  "kind": "urbain",
  "name": "Réseau urbain de Ma Commune",
  "url": "https://…/gtfs.zip",
  "page": "https://transport.data.gouv.fr/datasets/…",
  "licence": "ODbL",
  "credit": "Nom du réseau (transport.data.gouv.fr)"
}
```

- `kind` vaut `urbain`, `scolaire`, `tad`, `region` ou `train` : il décide de l'affichage et des filtres.
- `url` est l'adresse du fichier GTFS (bouton « Télécharger » de la ressource sur transport.data.gouv.fr). Préférez
  l'adresse stable de la ressource (`https://www.data.gouv.fr/api/1/datasets/r/<identifiant>`), qui suit les nouvelles
  versions.
- Un flux régional couvre souvent une région entière : le bloc `extract` (voir `pipeline/tenants/paysdegex.json`) n'en
  garde que les lignes proches de votre territoire.
- Les trains (TER, Intercités) sont déjà pris en charge par `rail_timetables` : inutile de les ajouter.

Aucun horaire n'est inventé : l'application n'affiche que ce que publient les réseaux. Si un réseau ne publie rien,
notez-le dans `data_gaps` pour que les voyageurs le sachent.

### Construire les données

Lancez d'abord les moteurs de calcul, si Docker est installé (voir [EXPLOITATION.md](EXPLOITATION.md), section 2).
Les moteurs fournis couvrent Rhône-Alpes et la région genevoise ; pour une autre région, adaptez l'extrait
OpenStreetMap dans `pipeline/osrm/osrm.sh` et l'adresse `osrm_url` de votre territoire. **Sans moteur, tout fonctionne
quand même**, mais les lignes sont tracées de façon approximative.

Puis, pour votre territoire :

```bash
python3 -I pipeline/build_network.py pipeline/tenants/macommune.json --cache .cache --out public/data/macommune
python3 -I pipeline/build_pois.py public/data/macommune --cache .cache
python3 -I pipeline/build_agenda.py public/data/macommune --cache .cache
python3 -I pipeline/build_balades.py public/data/macommune --cache .cache
python3 -I pipeline/build_travaux.py public/data/macommune --cache .cache
python3 -I pipeline/build_communes.py public/data --cache .cache
```

| Étape | Ce qu'elle produit | Sources |
|---|---|---|
| `build_network.py` | lignes, arrêts, horaires, tracés (`network.json`, `lines.geojson`) et la liste des territoires (`public/data/tenants.json`) | GTFS déclarés dans `feeds`, gares SNCF, OpenStreetMap |
| `build_pois.py` | lieux utiles : mairies, écoles, santé, commerces… (`pois.json`) | OpenStreetMap (Overpass) |
| `build_agenda.py` | agenda des offices de tourisme (`agenda.json`) | DATAtourisme |
| `build_balades.py` | balades et itinéraires balisés, avec dénivelé (`balades.json`) | DATAtourisme, OpenStreetMap, altitudes IGN |
| `build_travaux.py` | travaux et restrictions de circulation temporaires (`travaux.json`) | DiaLog (arrêtés de circulation), Bison Futé |
| `build_communes.py` | contours des communes | OpenStreetMap |

L'agenda, les balades et les travaux sont facultatifs : si leur source ne répond pas, le reste n'est pas touché. Les téléchargements
sont gardés dans `.cache/` pour les fois suivantes.

Vérifiez ensuite :

```bash
npm run check:data
npm run test:router
```

`check:data` signale les flux expirés ou trop courts ; `test:router` vérifie le calcul d'itinéraires sur les vraies
données. Ouvrez enfin http://localhost:5199/?reseau=macommune.

Pour ne garder que votre territoire, supprimez les dossiers de démonstration dans `public/data/` et leurs entrées dans
`public/data/tenants.json`.

## 3. Mettre en ligne

```bash
npm run build
```

Le dossier `dist/` contient tout le site, données comprises. Copiez-le sur votre serveur web, par exemple avec
`rsync -r --delete dist/ serveur:/var/www/filanea/`.

Une configuration nginx minimale :

```nginx
server {
    server_name transports.macommune.fr;
    root /var/www/filanea;

    # contenus publiés par l'espace mairie (dossier tenu par le service, voir section 4)
    location ^~ /contenus/ { alias /srv/filanea/contenus/; }

    # espace mairie (section 4), seulement s'il est installé
    location ^~ /api/mairie/ { proxy_pass http://127.0.0.1:8090; }

    location / { try_files $uri $uri/ /index.html; }
}
```

`deploy/nginx.conf` est notre configuration complète (en-têtes de sécurité, encart, cache des fichiers). Elle contient
aussi une page « Bientôt disponible » réservée à notre équipe : retirez le `if` de `location /` si vous la reprenez.

Sans espace mairie, retirez les deux blocs `/contenus/` et `/api/mairie/` : le site ne contient alors que les données
publiques.

## 4. Espace mairie (facultatif)

Le service `mairie/serveur.py` permet aux agents d'une commune de se connecter par un lien reçu par e-mail (pas de mot
de passe) et de publier :

- des messages (travaux, fermetures, alertes) ;
- des lieux et des événements, publiés aussi en calendrier `.ics` ;
- des balades dessinées sur la carte.

### Déclarer les communes

Chaque commune qui a un espace est déclarée dans `pipeline/encarts.json`, sur le modèle des entrées existantes :
territoire, identifiant (`slug`), nom et pôles d'arrivée. Ce fichier sert aussi à l'encart à poser sur le site de la
commune (voir [EXPLOITATION.md](EXPLOITATION.md), section 6). Après modification :

```bash
python3 -I pipeline/build_encarts.py public/data
```

### Lancer le service

```bash
ORIGIN=https://transports.macommune.fr \
ESPACE_DIR=/srv/filanea/espace \
CONTENUS_DIR=/srv/filanea/contenus \
DONNEES_DIR=/var/www/filanea/data \
MAIL=smtp SMTP_HOST=smtp.macommune.fr SMTP_PORT=25 \
python3 -I mairie/serveur.py
```

| Variable | Rôle | Défaut |
|---|---|---|
| `ORIGIN` | adresse publique du site (liens envoyés par e-mail, contrôle des requêtes) | `http://localhost:5199` |
| `ESPACE_DIR` | comptes et base de l'espace (`comptes.json`, `espace.db`) | `mairie/espace` |
| `CONTENUS_DIR` | contenus publiés, servis sous `/contenus/` | `mairie/contenus` |
| `DONNEES_DIR` | données construites (arrêts, lignes) | `public/data` |
| `ENCARTS_FILE` | communes déclarées | `pipeline/encarts.json` |
| `BRAND_FILE` | nom et contact du service | `brand.json` |
| `MAIL` | `console` (affiche les liens, pour essayer), `smtp` ou `msmtp` | `console` |
| `SMTP_HOST`, `SMTP_PORT` | relais d'envoi pour `MAIL=smtp`, sans authentification ni chiffrement : pour un relais authentifié, utilisez `MAIL=msmtp` avec un fichier `/etc/msmtprc` | `localhost`, `1025` |
| `PORT` | port d'écoute | `8090` |
| `CHEMINS` | moteurs OSRM à pied et à vélo par territoire, pour dessiner les balades | serveurs publics |

Le service doit pouvoir écrire dans `ESPACE_DIR` et `CONTENUS_DIR`. Pour le garder lancé, utilisez une unité systemd ou
le `Dockerfile` de `mairie/` (voir le service `mairie` de `deploy/compose.yml`).

### Ouvrir des comptes

Les comptes autorisés sont listés dans `comptes.json`, dans `ESPACE_DIR` :

```json
{"comptes": [{"email": "agent@macommune.fr", "nom": "Mairie de Ma Commune", "communes": ["macommune"]}]}
```

`communes` reprend les `slug` de `pipeline/encarts.json` (`*` donne accès à toutes). Le fichier est relu à chaque
requête : pas besoin de relancer le service. `deploy/mairie-compte.sh` fait la même chose sur notre serveur, par SSH.

Pour essayer en local : `npm run mairie` (avec un faux serveur d'e-mails comme Mailpit sur le port 1025), puis
http://localhost:5199/mairie.html.

## 5. Tenir les horaires à jour

Les réseaux publient de nouveaux horaires plusieurs fois par an, et l'application ne garde que `window_days` jours
d'horaires. Il faut donc reconstruire les données régulièrement, au moins une fois par semaine.

Une tâche planifiée suffit, par exemple un script lancé chaque nuit par cron :

```sh
#!/bin/sh
set -e
cd /srv/filanea/depot
git pull -q
T=macommune
python3 -I pipeline/build_network.py pipeline/tenants/$T.json --cache .cache --out public/data/$T
python3 -I pipeline/build_pois.py public/data/$T --cache .cache
python3 -I pipeline/build_agenda.py public/data/$T --cache .cache || true
python3 -I pipeline/build_balades.py public/data/$T --cache .cache || true
python3 -I pipeline/build_travaux.py public/data/$T --cache .cache || true
python3 -I pipeline/build_encarts.py public/data
python3 -I pipeline/build_communes.py public/data --cache .cache
npm ci
npm run test:router
npm run build
rsync -r --delete dist/ /var/www/filanea/
# après la publication : alerte si un flux expire dans moins de 21 jours sans nouvelle version
python3 -I pipeline/check_data.py public/data --days 21
```

Grâce à `set -e`, si une étape échoue avant `rsync`, le site en ligne n'est pas modifié. Le contrôle des échéances vient
après la publication : un flux qui expire bientôt ne doit pas bloquer la mise à jour des autres. Faites envoyer par cron
un e-mail en cas d'échec (variable `MAILTO`), pour être prévenu quand un flux expire ou disparaît : il faut alors
chercher sa nouvelle adresse sur transport.data.gouv.fr ou prévenir le réseau.

Notre version de ce script, `deploy/vps/publier.sh`, fait davantage : elle ne met à jour que si un flux a changé, garde la
publication précédente pour revenir en arrière (`--retour`), lance les moteurs OSRM le temps de la mise à jour et compare
les nouvelles données aux anciennes (`pipeline/controle_publication.py`). Ses unités systemd sont dans `deploy/vps/`.
Elle suppose notre arborescence : servez-vous-en comme modèle.

## 6. Vos obligations

- **Code sous licence AGPL** : si vous modifiez l'application et la mettez en ligne, publiez vos modifications sous la
  même licence (un lien vers votre dépôt depuis la page À propos suffit).
- **Données sous ODbL** : les données construites restent ouvertes, et les sources doivent être citées (le pipeline
  écrit les mentions, l'application les affiche).
- **Un autre nom que Filanea** : votre service doit porter son propre nom. Changez `brand.json` (nom et contact) : les
  écrans, les pages et l'espace mairie le reprennent. Voir [LICENCE-DONNEES.md](LICENCE-DONNEES.md).
- **Votre propre contact** : `brand.json` indique à qui les voyageurs signalent un problème. Ce doit être vous.

Une question, un réseau qui ne s'importe pas bien : ouvrez un ticket sur le dépôt.
