<div align="center">

<img src=".github/images/logo.svg" width="72" height="72" alt="">

# Filanea

La carte d'une commune, tenue par sa mairie, et comment y aller.

<img src=".github/images/apercu.png" alt="Quatre écrans de Filanea sur téléphone : prochains départs autour de soi sur la carte, fiche d'une ligne avec ses horaires, recherche d'itinéraire porte à porte, encart des prochains départs pour le site d'une mairie" width="100%">

</div>

Filanea est une carte que la mairie tient elle-même : les lieux de la commune, son agenda, ses balades et ses
messages. Chaque point de la carte dit comment y aller sans voiture, avec tous les transports du territoire : bus,
cars, transport à la demande, lignes scolaires et trains.

Les horaires viennent des données ouvertes publiées par les réseaux (GTFS). Filanea ne remplace pas leurs
applications : pour les billets, les réservations et le temps réel officiel, il renvoie vers eux.

C'est une page web pensée pour le téléphone, que la commune peut aussi afficher sur son site. Pas d'application à
installer, pas de compte, pas de cookie ni de traceur (sauf si une mairie choisit Google Analytics pour sa
carte : il n'est alors chargé qu'avec l'accord de l'habitant).

Le service tourne sur [carte.filanea.fr](https://carte.filanea.fr), sur invitation pendant la phase pilote (les encarts
et l'espace mairie sont publics). Projet indépendant, sans lien avec les réseaux de transport dont il reprend les
données. Les horaires affichés sont théoriques, tels que les réseaux les publient.

## Ce que ça fait

Pour les habitants et les visiteurs :

- les prochains départs autour de soi, par arrêt ou par ligne ;
- des itinéraires d'une adresse à une autre, calculés dans le navigateur, correspondances et marche comprises ;
- des fiches de ligne lisibles, à la place des fiches PDF ;
- les départs en gare, avec le temps réel quand il est publié ;
- les lieux utiles, ouverts ou fermés selon leurs horaires et les jours fériés, points de vente des titres de transport compris ;
- des couches pratiques à activer dans la légende : défibrillateurs, toilettes, parkings, stationnement vélo, bornes de recharge, aires de jeux, points d'apport (verre, textile…), reprises d'OpenStreetMap sans saisie ;
- l'agenda, filtré par période, jour, type ou mot-clé (la carte suit), et chaque événement à ajouter à l'agenda du téléphone ;
- les balades à pied et à vélo ;
- les travaux et les marchés sur la carte, y compris les arrêtés de circulation publics ;
- les messages de la mairie (travaux, arrêt déplacé) sur les arrêts concernés, et ses alertes en tête de chaque rubrique ;
- ses lieux habituels (domicile, travail, école), gardés sur son propre appareil.

Pour la mairie :

- un espace pour publier messages et alertes, événements, balades, travaux et marchés, et compléter les lieux (badge « Nouveau » compris) ;
- son identité dans l'application : nom, logo, couleur, message d'accueil, carte proposée par défaut ;
- des encarts à coller sur le site de la commune : prochains départs, « comment venir » à un lieu, agenda ;
- un calendrier des événements auquel les habitants peuvent s'abonner ;
- des lieux présents dès le départ, repris d'OpenStreetMap et des annuaires publics ;
- des événements présents dès le départ, repris des offices de tourisme (DATAtourisme), à côté de ceux des mairies ;
- l'agenda du site de la commune repris sans ressaisie : la mairie indique son adresse iCal (WordPress avec The Events Calendar, Events Manager, Modern Events Calendar, Google Agenda) ou l'API de The Events Calendar, puis trie les événements repris ;
- des balades présentes dès le départ : celles des offices de tourisme (DATAtourisme) et les itinéraires balisés d'OpenStreetMap, avec leur tracé quand il est connu ;
- des statistiques d'affichage, sans suivi des visiteurs.

## Démarrer

Il faut Node.js et Python 3. Docker est utile pour avoir des tracés de lignes précis.

```bash
npm install
npm run dev
```

L'application s'ouvre sur http://localhost:5199 (plus parlante en vue mobile). La page d'accueil liste les
territoires ; `?reseau=<territoire>` en ouvre un directement. Chaque territoire est décrit par un fichier de
`pipeline/tenants/`.

Le dépôt contient déjà des données de démonstration. Pour les reconstruire à partir des sources :

```bash
npm run data
```

La commande télécharge les flux déclarés par chaque territoire et en tire des données valables 60 jours. Sans les
moteurs de calcul de trajets (OSRM, sous Docker), elle fonctionne aussi, mais les tracés restent approximatifs. Leur
mise en place, l'éditeur de tracés et le reste de l'exploitation sont décrits dans [EXPLOITATION.md](EXPLOITATION.md).
Pour installer Filanea chez vous, sur votre territoire : [INSTALLER.md](INSTALLER.md).

Autres commandes utiles : `npm run test:router` (vérifie le calcul d'itinéraires sur les vraies données),
`npm run check:data` (prévient avant que des horaires expirent), `npm run test:mairie` et `npm run test:pipeline`
(espace mairie, reprise des agendas des sites), `npm run build` (version statique dans `dist/`).

## Comment ça marche

```
pipeline/tenants/<id>.json       configuration d'un territoire (flux, liens, règles TAD, lacunes)
pipeline/build_network.py        Python standard : téléchargement, contrôle, corrections, réconciliation des arrêts
public/data/tenants.json         registre des territoires (page d'accueil)
public/data/<id>/network.json    réseau complet : lignes, arrêts, pôles, courses, calendriers (1 à 2 Mo, bien moins une fois compressé)
public/data/<id>/lines.geojson   tracés des lignes (2 à 3 Mo)
src/net.ts                       modèle, calendriers, prochains départs
src/router.ts                    calcul d'itinéraires (Connection Scan Algorithm)
src/map.tsx                      MapLibre GL 5 + fond OpenFreeMap
src/views/*                      écrans (Preact)
src/widget.ts                    encarts pour les sites de communes
mairie/serveur.py                espace mairie (connexion, messages, lieux, statistiques)
tempsreel/serveur.py             relais du temps réel des bus (GTFS-RT filtré par territoire)
deploy/                          publication sur un VPS (Docker, nginx, systemd)
```

Pas de serveur applicatif pour les voyageurs : tout tourne dans le navigateur, ce qui est possible parce qu'un petit réseau, trains en correspondance compris, tient en quelques Mo. Seuls l'espace mairie (`mairie/serveur.py`, dont les publications deviennent des fichiers statiques) et le relais du temps réel des bus (`tempsreel/serveur.py`) ont un petit serveur, en Python sans dépendance.

<details>
<summary>Ce que fait la préparation des données</summary>

- télécharge les flux GTFS déclarés par le territoire, en ne gardant que ce qui le concerne ;
- corrige ce qui peut l'être sans risque : temps de parcours négatifs, séquences en double, couleurs de texte illisibles ;
- rapproche les arrêts d'un réseau à l'autre, pour qu'un même lieu n'ait qu'une fiche ;
- calcule les correspondances à pied ;
- recale les tracés sur la chaussée et les voies ferrées quand les réseaux ne publient que des lignes droites d'arrêt
  à arrêt (moteurs OSRM locaux, profils bus et rail) ; un tracé n'est remplacé que si le résultat reste cohérent avec
  l'original ;
- signale les flux qui arrivent à expiration.

</details>

### Ce qui est garanti

- Aucun horaire n'est inventé : chacun vient d'un flux GTFS, et `npm run test:router` le vérifie à chaque étape
  d'itinéraire.
- La mesure d'usage ne garde ni adresse IP ni identifiant. Les lieux enregistrés restent dans le navigateur. Les
  adresses tapées dans la recherche sont envoyées à la Base Adresse Nationale, et à rien d'autre.

<details>
<summary>Écarts assumés par rapport à une architecture « grande ville »</summary>

| Cible | Démonstrateur | Pourquoi |
|---|---|---|
| OpenTripPlanner 2 | CSA en TypeScript dans le navigateur | Un petit réseau tient en quelques Mo : le calcul se fait sans serveur. |
| React Native / Expo | Web (Preact + Vite) | Démo partageable par simple lien |
| Tuiles PMTiles auto-hébergées | OpenFreeMap (gratuit, sans clé) | Rapidité de mise en place |
| Recalage des tracés : instance OSRM/Valhalla auto-hébergée, ou pfaedle (outil de référence pour recaler des GTFS sur OSM) | Moteurs OSRM locaux (Docker, profils bus et rail) ; serveur public en repli hors des zones préparées | Les moteurs tournent sur le poste, pas sur le serveur |
| Tracés réels des trajets | Lignes droites d'arrêt à arrêt sur l'itinéraire (les tracés de ligne, eux, sont réels) | Simplicité |

</details>

<details>
<summary>Sécurité : alerte <code>npm audit</code> sur MapLibre 5</summary>

`npm audit` signale une vulnérabilité critique sur `maplibre-gl` ≤ 6.4.0 ([GHSA-jrc7-96c5-q579](https://github.com/advisories/GHSA-jrc7-96c5-q579)) : contournement du nettoyeur HTML `DOM.sanitize()`, donc risque de XSS.

- Dans MapLibre 5.24, ce nettoyeur n'est appelé qu'à un seul endroit : le contrôle d'attribution, qui affiche le HTML fourni par la source de tuiles (ici OpenFreeMap, un tiers).
- Filanea désactive ce contrôle (`attributionControl: false`) et affiche les crédits OpenStreetMap lui-même, en texte échappé par Preact. Le code vulnérable n'est donc jamais exécuté, et l'application n'utilise aucune popup HTML.
- MapLibre 6.18 (corrigé) a été essayé deux fois : son style ne se charge pas avec Vite 8. À retenter lors d'une prochaine mise à jour de MapLibre ou de Vite. L'alerte disparaîtra alors.

</details>

<details>
<summary>Limites connues</summary>

- Les tracés recalés sur la chaussée sont probables, pas certains : le trajet réel d'un car scolaire ou d'un transport
  à la demande peut différer. Le mieux est que le réseau publie ses vrais tracés.
- Pour les bus et les cars, les horaires sont théoriques tant que le réseau ne publie pas de temps réel.
- Les étapes à pied sont redessinées par un service OSRM piéton public (les coordonnées lui sont envoyées) ; le choix
  des correspondances, lui, part d'une estimation à vol d'oiseau. Une correspondance trop juste par les rues est
  signalée, pas recalculée.
- Côté trains, seuls les trains régionaux entrent dans le calcul d'itinéraires ; les trains grandes lignes
  apparaissent dans les départs en gare.
- Le transport à la demande est traité comme des courses à horaires fixes, et deux trajets à la demande ne
  s'enchaînent pas.
- Le rapprochement automatique des arrêts réunit parfois deux arrêts voisins aux noms différents ; une relecture
  humaine reste prévue.

</details>

## Contribuer

Un horaire faux, un tracé qui passe à côté de la route, un souci d'accessibilité : dites-le dans les
[tickets](../../issues). Pour proposer du code, voir [CONTRIBUTING.md](CONTRIBUTING.md).

Ajouter un territoire revient surtout à écrire un fichier `pipeline/tenants/<id>.json` qui déclare ses flux GTFS :
voir [EXPLOITATION.md](EXPLOITATION.md). Pour faire tourner Filanea sur votre propre serveur, avec vos données :
[INSTALLER.md](INSTALLER.md). Pour une commune ou un réseau intéressé :
[contact@filanea.fr](mailto:contact@filanea.fr).

## Licence

Le code est sous [GNU AGPL v3 ou ultérieure](LICENSE) : un service en ligne fondé sur une version modifiée doit
en publier le code. Les données gardent la licence de leurs sources ; les données générées sont sous ODbL. Détail et
usage du nom : [LICENCE-DONNEES.md](LICENCE-DONNEES.md).

<sub>Données © contributeurs OpenStreetMap et réseaux de transport, voir <a href="LICENCE-DONNEES.md">LICENCE-DONNEES.md</a>.</sub>
