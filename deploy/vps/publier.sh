#!/bin/sh
# Publication de Filanea sur le VPS : le VPS est le SEUL à construire et publier le site.
#
#   publier.sh              code seul : reconstruit le site avec les données déjà en ligne
#                           (bascule d'elle-même en mise à jour des données si le pipeline a changé)
#   publier.sh --donnees    met à jour les horaires (téléchargement des flux, tracés, lieux, encarts)
#   publier.sh --quotidien  tâche du matin : met à jour les données si un flux (hors trains, repris chaque
#                           semaine) a publié une nouvelle version, si la dernière mise à jour date de 7 jours
#                           ou si le pipeline a changé ; sinon relit seulement les agendas (offices de tourisme,
#                           sites des mairies) et les travaux (--contenus) ; puis vérifie qu'aucun flux n'expire
#                           bientôt (e-mail à la première alerte, puis rappels 7 jours et 1 jour avant l'échéance)
#   publier.sh --contenus   relit agendas et travaux sur les données en ligne, sans toucher aux horaires
#   publier.sh --retour     revient aux données de la publication précédente
#
# Lancé par systemd (deploy/vps/*.service ; journal : journalctl -u maillage-publication -u maillage-donnees)
# ou depuis le Mac par deploy/deploy-vps.sh. Chaque étape est contrôlée AVANT de toucher au site en ligne :
# contrôle des données (pipeline/controle_publication.py), tests du calculateur, build. En cas d'échec,
# le site et les données en ligne restent tels quels et systemd envoie un e-mail (maillage-alerte@).
#
# Arborescence (BASE=/srv/sites/maillage) :
#   depot.git/  dépôt nu, alimenté par « git push vps » depuis le Mac
#   depot/      copie de travail (jamais modifiée à la main) ; depot/demonstrateur/.cache → ../../cache
#   cache/      graphes OSRM (préparés sur le Mac) et caches du pipeline
#   donnees/    données en ligne · donnees.prec/ : publication précédente (--retour)
#   donnees.pipeline  version du pipeline des données en ligne (sa date = dernière mise à jour)
#   a-signaler.txt    changements notables de la dernière mise à jour, envoyés par e-mail puis effacés (alerte.sh)
#   mairie-a-signaler.txt  lieux corrigés à revoir et changements de lieux des mairies de la veille (idem, e-mail à part)
#   echeances-signalees.json  alertes d'échéance déjà envoyées (pas de nouvel e-mail avant le rappel suivant)
#   site/       servi par nginx (conteneur maillage-web)
#   private/openagenda.cle  clé publique de lecture OpenAgenda (une ligne, oa_pk_…, droits 600, utilisateur ubuntu)
set -eu
BASE="${BASE:-/srv/sites/maillage}"
DEPOT="$BASE/depot"
APP="$DEPOT/demonstrateur"
NODE_IMAGE="${NODE_IMAGE:-node:22-bookworm}"
# même image que celle qui a préparé les graphes sur le Mac (format des fichiers .osrm)
OSRM_IMAGE="${OSRM_IMAGE:-ghcr.io/project-osrm/osrm-backend@sha256:e1929ae2818226284d7ef007329098a30851c11528ab3712bc9c8d68da78278b}"
MODE="${1:-code}"
h() { date "+%Y-%m-%d %H:%M:%S"; }
log() { echo "[$(h)] $*"; }

# Le pull peut modifier ce script pendant qu'il s'exécute : on se relance une fois sur la version à jour
if [ -z "${MAILLAGE_A_JOUR:-}" ]; then
  exec 9>"$BASE/.publication.lock"
  flock -w 3600 9 || { echo "une autre publication est en cours" >&2; exit 1; }
  log "Début ($MODE)"
  cd "$DEPOT"
  git fetch -q origin
  git reset -q --hard origin/main
  MAILLAGE_A_JOUR=1 exec "$APP/deploy/vps/publier.sh" "$@"
fi

cd "$APP"
# clé de lecture OpenAgenda de Filanea (agendas des mairies publiés sur OpenAgenda) : hors dépôt, facultative
if [ -r "$BASE/private/openagenda.cle" ]; then OPENAGENDA_CLE=$(head -1 "$BASE/private/openagenda.cle"); export OPENAGENDA_CLE; fi
commit=$(git rev-parse --short HEAD)
# empreinte du CONTENU du pipeline (code, configuration des territoires, corrections de tracés, encarts) :
# ne change pas d'un envoi à l'autre tant que ces fichiers ne changent pas
pipeline=$(git rev-parse --short HEAD:demonstrateur/pipeline)
TRAVAIL="$BASE/travail"
rm -rf "$TRAVAIL"; mkdir -p "$TRAVAIL"

if [ "$MODE" = "--quotidien" ]; then
  raison=""
  if [ ! -f "$BASE/donnees.pipeline" ]; then raison="première mise à jour"
  elif [ "$(cat "$BASE/donnees.pipeline")" != "$pipeline" ]; then raison="pipeline modifié"
  elif [ -n "$(find "$BASE/donnees.pipeline" -mtime +6)" ]; then raison="dernière mise à jour il y a 7 jours"
  else
    rc=0; python3 -I pipeline/check_data.py "$BASE/donnees" --nouveautes > "$TRAVAIL/nouveautes.txt" || rc=$?
    cat "$TRAVAIL/nouveautes.txt"
    [ "$rc" = 3 ] && raison="nouvelle version publiée"
  fi
  if [ -n "$raison" ]; then
    log "Mise à jour des données : $raison"
    MODE=--donnees
  else
    # horaires inchangés : les agendas et les travaux, eux, bougent chaque jour
    log "Horaires à jour : relecture des agendas et des travaux"
    MODE=--contenus
  fi
elif [ "$MODE" = "code" ] && [ "$(cat "$BASE/donnees.pipeline" 2>/dev/null)" != "$pipeline" ]; then
  log "Le pipeline a changé depuis la dernière mise à jour des données : mise à jour complète"
  MODE=--donnees
fi

if [ "$MODE" != "aucun" ]; then
  # point de départ : données en ligne (ou précédentes pour --retour ; ou celles du dépôt la première fois)
  SRC="$BASE/donnees"
  [ "$MODE" = "--retour" ] && SRC="$BASE/donnees.prec"
  [ -d "$SRC" ] || { [ "$MODE" = "--retour" ] && { echo "aucune publication précédente" >&2; exit 1; }; SRC="$APP/public/data"; }
  cp -a "$SRC" "$TRAVAIL/data"

  if [ "$MODE" = "--donnees" ]; then
    arreter_osrm() { docker rm -f maillage-osrm-bus maillage-osrm-rail maillage-osrm-genf >/dev/null 2>&1 || true; }
    trap arreter_osrm EXIT
    arreter_osrm
    # moteurs de calcul d'itinéraires, le temps de la mise à jour seulement (≈ 1,2 Go de mémoire)
    for m in bus:5055:rhone-alpes rail:5056:rhone-alpes-rail genf:5057:genf; do
      n=${m%%:*}; r=${m#*:}; port=${r%%:*}; graphe=${r#*:}
      docker run -d --rm --name "maillage-osrm-$n" -p "127.0.0.1:$port:5000" -v "$BASE/cache/osrm:/data:ro" "$OSRM_IMAGE" \
        osrm-routed --algorithm mld --max-matching-size 2000 --max-viaroute-size 2000 "/data/$graphe.osrm" >/dev/null
    done
    for port in 5055 5056 5057; do
      k=0; until curl -fs "http://127.0.0.1:$port/nearest/v1/driving/6.1,46.2" >/dev/null; do
        k=$((k + 1)); [ $k -gt 90 ] && { echo "moteur OSRM $port injoignable" >&2; exit 1; }; sleep 2
      done
    done
    log "Moteurs OSRM prêts"
    for cfg in pipeline/tenants/*.json; do
      case "$cfg" in *-corrections.json|*.fares.json) continue ;; esac
      t=$(basename "$cfg" .json)
      log "Territoire $t"
      python3 -I pipeline/build_network.py "$cfg" --cache .cache --out "$TRAVAIL/data/$t"
      python3 -I pipeline/build_pois.py "$TRAVAIL/data/$t" --cache .cache
      python3 -I pipeline/build_agenda.py "$TRAVAIL/data/$t" --cache .cache --contenus "$BASE/contenus" || log "Agenda (offices de tourisme, sites des mairies) non construit ($t)"
      python3 -I pipeline/build_balades.py "$TRAVAIL/data/$t" --cache .cache || log "Balades des sources publiques non construites ($t)"
      python3 -I pipeline/build_travaux.py "$TRAVAIL/data/$t" --cache .cache || log "Travaux des arrêtés de circulation non construits ($t)"
    done
    python3 -I pipeline/build_encarts.py "$TRAVAIL/data" --cache .cache --activees "$BASE/espace/communes-activees.json"
    python3 -I pipeline/build_communes.py "$TRAVAIL/data" --cache .cache
    arreter_osrm
  elif [ "$MODE" = "--contenus" ]; then
    # sans moteur OSRM ni téléchargement des flux : seulement ce qui change d'un jour à l'autre
    for cfg in pipeline/tenants/*.json; do
      case "$cfg" in *-corrections.json|*.fares.json) continue ;; esac
      t=$(basename "$cfg" .json)
      [ -d "$TRAVAIL/data/$t" ] || continue
      python3 -I pipeline/build_agenda.py "$TRAVAIL/data/$t" --cache .cache --contenus "$BASE/contenus" || log "Agenda (offices de tourisme, sites des mairies) non relu ($t)"
      python3 -I pipeline/build_travaux.py "$TRAVAIL/data/$t" --cache .cache || log "Travaux des arrêtés de circulation non relus ($t)"
    done
    # communes activées la veille par leur intercommunalité : leur encart sans attendre une mise à jour des horaires
    python3 -I pipeline/build_encarts.py "$TRAVAIL/data" --cache .cache --activees "$BASE/espace/communes-activees.json" || log "Encarts non reconstruits"
  fi

  log "Contrôle des données"
  ONLINE="$BASE/donnees"; [ -d "$ONLINE" ] || ONLINE=""
  python3 -I pipeline/controle_publication.py "$TRAVAIL/data" $ONLINE --changements "$TRAVAIL/changements.txt"

  log "Tests du calculateur et construction du site ($commit)"
  # les données à publier remplacent public/data dans le conteneur (le dépôt n'est pas modifié)
  docker run --rm -u "$(id -u):$(id -g)" \
    -v "$DEPOT:/app" -v "$TRAVAIL/data:/app/demonstrateur/public/data:ro" -w /app/demonstrateur \
    -e HOME=/tmp -e npm_config_cache=/app/demonstrateur/.npm "$NODE_IMAGE" sh -ec '
      npm ci --no-audit --no-fund --loglevel=error
      npm run -s test:router > /tmp/test-router.log || { tail -40 /tmp/test-router.log; exit 1; }
      tail -1 /tmp/test-router.log
      npm run -s build > /tmp/build.log 2>&1 || { tail -40 /tmp/build.log; exit 1; }
    '
  [ -s dist/index.html ] && [ -s dist/widget.html ] && [ -s dist/data/tenants.json ] || { echo "site construit incomplet" >&2; exit 1; }
  # encart et espace mairie : chaque fichier qu'ils chargent doit être public dans le nginx en service
  python3 -I pipeline/check_public.py dist "$BASE/nginx.conf" || exit 1

  # --delay-updates : les fichiers changés n'apparaissent qu'en fin de copie (jamais de site à moitié publié)
  rsync -rl --delete --delay-updates --checksum dist/ "$BASE/site/"
  log "Site publié ($commit)"

  case "$MODE" in
    --donnees)
      rm -rf "$BASE/donnees.prec"
      [ -d "$BASE/donnees" ] && mv "$BASE/donnees" "$BASE/donnees.prec"
      mv "$TRAVAIL/data" "$BASE/donnees"
      printf '%s\n' "$pipeline" > "$BASE/donnees.pipeline"
      if [ -s "$TRAVAIL/changements.txt" ]; then cp "$TRAVAIL/changements.txt" "$BASE/a-signaler.txt"; fi
      log "Nouvelles données en ligne (précédentes gardées pour « publier.sh --retour »)" ;;
    --contenus)
      # même bascule que --donnees, sans changer la date de la dernière mise à jour des horaires ni envoyer d'e-mail
      rm -rf "$BASE/donnees.prec"
      [ -d "$BASE/donnees" ] && mv "$BASE/donnees" "$BASE/donnees.prec"
      mv "$TRAVAIL/data" "$BASE/donnees"
      log "Agendas et travaux relus et publiés" ;;
    --retour)
      mv "$BASE/donnees" "$BASE/donnees.annulees" && mv "$BASE/donnees.prec" "$BASE/donnees" && mv "$BASE/donnees.annulees" "$BASE/donnees.prec"
      log "Données précédentes remises en ligne" ;;
    *)
      [ -d "$BASE/donnees" ] || mv "$TRAVAIL/data" "$BASE/donnees" ;;
  esac
  printf '{"date": "%s", "mode": "%s", "commit": "%s", "pipeline": "%s"}\n' "$(h)" "$MODE" "$commit" "$pipeline" > "$BASE/etat.json"
fi

# espace mairie : le code est monté depuis le dépôt, on relance le service quand il a changé
mairie=$(git rev-parse --short HEAD:demonstrateur/mairie 2>/dev/null || true)
if [ -n "$mairie" ] && [ "$(cat "$BASE/mairie.version" 2>/dev/null)" != "$mairie" ] && [ -n "$(docker ps -q -f name=^maillage-mairie$)" ]; then
  log "Espace mairie modifié : redémarrage du service"
  # « up » ne recrée pas un conteneur inchangé : le code monté ne serait pas relu sans redémarrage
  (cd "$BASE" && docker compose -f compose.yml -f compose.domain.yml up -d --build --quiet-pull mairie) && docker restart maillage-mairie >/dev/null
  printf '%s\n' "$mairie" > "$BASE/mairie.version"
fi
# relais du temps réel : même principe
tr=$(git rev-parse --short HEAD:demonstrateur/tempsreel 2>/dev/null || true)
if [ -n "$tr" ] && [ "$(cat "$BASE/tempsreel.version" 2>/dev/null)" != "$tr" ] && [ -n "$(docker ps -q -f name=^maillage-tempsreel$)" ]; then
  log "Relais temps réel modifié : redémarrage du service"
  (cd "$BASE" && docker compose -f compose.yml -f compose.domain.yml up -d --quiet-pull tempsreel) && docker restart maillage-tempsreel >/dev/null
  printf '%s\n' "$tr" > "$BASE/tempsreel.version"
fi

if [ "${1:-}" = "--quotidien" ]; then
  # espace mairie : lieux corrigés à revoir et changements de lieux de la veille (envoyés par alerte.sh, à part)
  if [ -n "$(docker ps -q -f name=^maillage-mairie$)" ]; then
    docker exec maillage-mairie python3 -I /app/serveur.py --resume > "$BASE/mairie-a-signaler.txt" || rm -f "$BASE/mairie-a-signaler.txt"
  fi
  # flux qui expirent sans nouvelle version, fenêtre d'horaires trop courte : échec → e-mail
  log "Contrôle des échéances"
  # code 4 : site et données à jour, mais un flux expire bientôt (alerte.sh envoie alors un e-mail distinct)
  python3 -I pipeline/check_data.py "$BASE/donnees" --days 21 --offline --etat "$BASE/echeances-signalees.json" || exit 4
fi
log "Terminé"
