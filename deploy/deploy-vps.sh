#!/usr/bin/env bash
# Publie Filanea sur le VPS OVH (carte.filanea.fr). Le VPS construit et publie lui-même le site
# (deploy/vps/publier.sh) : ce script lui envoie le code puis lance la publication et affiche le journal.
#
#   ./deploy/deploy-vps.sh            code : envoie l'état de travail (même non commité) et republie le site
#                                     avec les données en ligne ; si le pipeline a changé, met aussi à jour les données
#   ./deploy/deploy-vps.sh --donnees  idem + mise à jour forcée des horaires (≈ 10-30 min)
#   ./deploy/deploy-vps.sh --retour   remet en ligne les données de la publication précédente
#   ./deploy/deploy-vps.sh --config   met aussi à jour compose.yml / compose.domain.yml / nginx.conf et relance le conteneur
#
# L'état de travail est envoyé comme un commit temporaire (« git commit-tree ») : ni la branche locale
# ni GitLab ne changent. Les données ne partent plus du Mac : public/data n'est que la copie de développement.
# Première installation sur le VPS : deploy/vps/installer.sh
set -euo pipefail
CONF="$(cd "$(dirname "$0")" && pwd)/config.sh"
[[ -f "$CONF" ]] || { echo "Configuration absente : copier deploy/config.exemple.sh en deploy/config.sh" >&2; exit 1; }
. "$CONF"
HOST="$VPS_HOST"
KEY="$VPS_KEY"
DIR="/srv/sites/maillage"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
SSH=(ssh -i "$KEY" -o BatchMode=yes "$HOST")
MODE="${1:-}"

CONFIG=0; [[ "$MODE" == "--config" ]] && { CONFIG=1; MODE=""; }
case "$MODE" in
  "") UNIT=maillage-publication ;;
  --donnees) UNIT=maillage-maj-donnees ;;
  --retour) UNIT=maillage-retour ;;
  *) echo "usage : $0 [--donnees|--retour|--config]" >&2; exit 1 ;;
esac

if [[ "$UNIT" != maillage-retour ]]; then
  # espaces insécables des pages fixes (application et vitrine)
  (cd "$SRC" && pages=(*.html public/*.html); for p in ../vitrine/*.html; do [[ -f "$p" ]] && pages+=("$p"); done
    python3 -I scripts/typographie.py "${pages[@]}") || { echo "Corriger avec : python3 -I scripts/typographie.py --corriger <pages>" >&2; exit 1; }
  # instantané de l'état de travail (fichiers suivis et nouveaux, hors .gitignore) sans toucher à l'index ni à la branche
  cd "$(git -C "$SRC" rev-parse --show-toplevel)"
  idx=$(mktemp); cp "$(git rev-parse --git-path index)" "$idx"
  GIT_INDEX_FILE="$idx" git add -A
  tree=$(GIT_INDEX_FILE="$idx" git write-tree); rm -f "$idx"
  if [[ "$tree" == "$(git rev-parse 'HEAD^{tree}')" ]]; then rev=$(git rev-parse HEAD); etat="commit $(git rev-parse --short HEAD)"
  else rev=$(git commit-tree "$tree" -p HEAD -m "Publication depuis le Mac (état de travail non commité)"); etat="état de travail non commité (sur $(git rev-parse --short HEAD))"
  fi
  GIT_SSH_COMMAND="ssh -i $KEY -o BatchMode=yes" git push -q --force "ssh://$HOST$DIR/depot.git" "$rev:refs/heads/main"
  echo "Code envoyé au VPS : $etat"
fi

if [[ $CONFIG == 1 ]]; then
  # ouverture au public : nginx (accès) et l'espace mairie (liens de l'extension WordPress) doivent dire la même chose
  ouverte=$(sed -nE 's/^map "" \$carte_ouverte \{ default ([01]); \}.*/\1/p' "$SRC/deploy/nginx.conf")
  appli=$(sed -nE 's/^ *APPLI_PUBLIQUE: "([01])".*/\1/p' "$SRC/deploy/compose.yml")
  [[ -n "$ouverte" && "$ouverte" == "$appli" ]] \
    || { echo "Ouverture incohérente : \$carte_ouverte=${ouverte:-?} (nginx.conf), APPLI_PUBLIQUE=${appli:-?} (compose.yml)" >&2; exit 1; }
  # --inplace : nginx.conf est monté seul dans le conteneur, qui suit l'inode du fichier (un remplacement ne serait pas vu)
  rsync -az --inplace -e "ssh -i $KEY -o BatchMode=yes" "$SRC/deploy/compose.yml" "$SRC/deploy/compose.domain.yml" "$SRC/deploy/nginx.conf" "$HOST:$DIR/"
  # sans fichier de comptes, le montage Docker échouerait : on crée un fichier vide (nginx refuse alors tout accès)
  # copie de travail à jour avant la construction des conteneurs (le service « mairie » est construit depuis le dépôt)
  "${SSH[@]}" "cd $DIR/depot && git fetch -q origin && git reset -q --hard origin/main"
  "${SSH[@]}" "mkdir -p $DIR/espace $DIR/contenus && { [ -f $DIR/espace/comptes.json ] || echo '{\"comptes\": []}' > $DIR/espace/comptes.json; }"
  "${SSH[@]}" "[ -f $DIR/private/htpasswd ] || { sudo touch $DIR/private/htpasswd; sudo chown root:101 $DIR/private/htpasswd; sudo chmod 640 $DIR/private/htpasswd; }"
  # sites autorisés à afficher l'encart : ENCART_SITES (deploy/config.sh, privé) ; écrit en place (même inode,
  # le fichier étant monté seul dans le conteneur) et avant « compose up » (sinon Docker créerait un dossier)
  [[ "${ENCART_SITES:-}" =~ ^[a-zA-Z0-9.:/\ -]*$ ]] || { echo "ENCART_SITES : caractère non autorisé" >&2; exit 1; }
  printf 'add_header Content-Security-Policy "frame-ancestors %s" always;\n' "'self' ${ENCART_SITES:-}" \
    | "${SSH[@]}" "sudo tee $DIR/private/encart-sites.conf >/dev/null && sudo chmod 644 $DIR/private/encart-sites.conf"
  # lien secret de l'équipe : ACCES_CLE (deploy/config.sh, privé ; vide = pas de lien), envoyée par l'entrée standard
  [[ "${ACCES_CLE:-}" =~ ^[A-Za-z0-9_-]*$ ]] || { echo "ACCES_CLE : lettres, chiffres, - et _ seulement" >&2; exit 1; }
  [[ -z "${ACCES_CLE:-}" || ${#ACCES_CLE} -ge 32 ]] || { echo "ACCES_CLE : 32 caractères au moins" >&2; exit 1; }
  { if [[ -n "${ACCES_CLE:-}" ]]; then
      printf 'map $cookie_filanea_equipe $acces_equipe { default 0; "%s" 1; }\nmap $arg_cle $cle_equipe { default 0; "%s" 1; }\n' "$ACCES_CLE" "$ACCES_CLE"
    else printf 'map $cookie_filanea_equipe $acces_equipe { default 0; }\nmap $arg_cle $cle_equipe { default 0; }\n'; fi; } \
    | "${SSH[@]}" "sudo tee $DIR/private/acces-equipe.conf >/dev/null && sudo chown root:101 $DIR/private/acces-equipe.conf && sudo chmod 640 $DIR/private/acces-equipe.conf"
  # compose.domain.yml renvoie les anciennes adresses vers carte.filanea.fr : sans DNS, le site deviendrait injoignable
  if [[ "$(dig +short carte.filanea.fr A | tail -1)" != "$VPS_IP" ]]; then
    echo "carte.filanea.fr ne pointe pas encore sur le VPS ($VPS_IP) : rien n'est relancé" >&2; exit 1
  fi
  "${SSH[@]}" "cd $DIR && sudo docker compose -f compose.yml -f compose.domain.yml up -d --build"
  "${SSH[@]}" "sudo docker exec maillage-web nginx -t && sudo docker exec maillage-web nginx -s reload"
fi

debut=$(date +%s)
echo "Publication sur le VPS ($UNIT)…"
if "${SSH[@]}" "sudo systemctl start $UNIT"; then ok=1; else ok=0; fi
"${SSH[@]}" "journalctl -u $UNIT --since @$debut -o cat --no-pager | grep -v '^\$' | tail -40"
if [[ $ok == 1 ]]; then echo "Publié : https://carte.filanea.fr/"; else echo "ÉCHEC : le site en ligne n'a pas changé (journal ci-dessus)" >&2; exit 1; fi
