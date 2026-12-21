#!/bin/sh
# Sonde de disponibilité de Filanea, lancée toutes les 5 minutes par maillage-sonde.timer (en root : docker, /etc/msmtprc).
# Vérifie les pages publiques (réponse 200 et texte attendu), l'espace mairie, le relais temps réel, les conteneurs,
# l'échéance des certificats (alerte à moins de 14 jours) et la place sur le disque (alerte à 90 %).
# Un contrôle en échec est refait 30 s plus tard : seul ce qui échoue deux fois compte (redémarrage, coupure brève).
# Un e-mail quand une panne apparaît ou change, un quand tout est rétabli ; rien tant que l'état ne bouge pas.
# Destinataire : /srv/sites/maillage/private/alerte.conf, comme alerte.sh.
# Essai sans toucher la production ni l'état réel (une page inexistante simule une panne) :
#   sudo SONDE_ETAT=/tmp/sonde-essai SONDE_URLS='https://www.filanea.fr/sonde-essai Filanea' ./sonde.sh
#   (la carte répond 200 à toute adresse sans identifiant : page d'attente)
set -u
BASE=/srv/sites/maillage
ETAT=${SONDE_ETAT:-${STATE_DIRECTORY:-/var/lib/maillage-sonde}}
DEST=$(head -1 "$BASE/private/alerte.conf")
# expéditeur : alertes@filanea.fr dès que son compte est installé (/srv/sites/_mail/msmtprc-alertes, hors dépôt),
# sinon le relais commun du VPS (/etc/msmtprc)
envoi() { if [ -s /srv/sites/_mail/msmtprc-alertes ]; then msmtp -C /srv/sites/_mail/msmtprc-alertes "$@"; else msmtp "$@"; fi; }
# une ligne par page : adresse, puis texte attendu dans la réponse
URLS=${SONDE_URLS:-"https://www.filanea.fr/ Filanea
https://carte.filanea.fr/ Filanea
https://carte.filanea.fr/api/mairie/notif/cle cle"}
CONTENEURS=${SONDE_CONTENEURS:-"maillage-web maillage-mairie maillage-tempsreel maillage-chemins-pied maillage-chemins-velo"}
DOMAINES=${SONDE_DOMAINES:-"www.filanea.fr carte.filanea.fr app.filanea.fr"}
mkdir -p "$ETAT"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT

# Chaque contrôle écrit une ligne par problème, toujours le même texte pour le même problème
# (sinon chaque passage enverrait un e-mail) ; rien si tout va bien.
page() {
  code=$(curl -s -o "$T/corps" -w '%{http_code}' --max-time 15 "$1")
  e=$?
  case $e in
    0) ;;
    6) echo "$1 : nom de domaine introuvable"; return ;;
    7) echo "$1 : connexion refusée"; return ;;
    28) echo "$1 : pas de réponse en 15 s"; return ;;
    35|51|58|60) echo "$1 : erreur de certificat ou de chiffrement (curl $e)"; return ;;
    *) echo "$1 : pas de réponse (curl $e)"; return ;;
  esac
  [ "$code" = 200 ] || { echo "$1 : réponse $code au lieu de 200"; return; }
  grep -q "$2" "$T/corps" || echo "$1 : page incomplète (« $2 » absent)"
}

controles() {
  printf '%s\n' "$URLS" | while read -r url mot; do [ -n "$url" ] && page "$url" "$mot"; done
  for c in $CONTENEURS; do
    s=$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null) || s=absent
    [ "$s" = running ] || echo "Conteneur $c : $s"
  done
  # relais temps réel : derrière l'accès privé, donc interrogé dans son conteneur (toute réponse HTTP suffit)
  if [ "$(docker inspect -f '{{.State.Status}}' maillage-tempsreel 2>/dev/null)" = running ]; then
    timeout 20 docker exec maillage-tempsreel python3 -I -c "import http.client as h; c = h.HTTPConnection('127.0.0.1', 8091, timeout=10); c.request('GET', '/api/tr/sonde.json'); c.getresponse()" >/dev/null 2>&1 \
      || echo "Relais temps réel : ne répond pas"
  fi
  for d in $DOMAINES; do
    timeout 15 openssl s_client -connect "$d:443" -servername "$d" </dev/null 2>/dev/null | openssl x509 >"$T/cert" 2>/dev/null \
      || { echo "Certificat de $d : illisible"; continue; }
    openssl x509 -in "$T/cert" -noout -checkend $((14 * 86400)) >/dev/null \
      || echo "Certificat de $d : expire le $(openssl x509 -in "$T/cert" -noout -enddate | sed 's/^notAfter=//') (renouvellement automatique en échec ?)"
  done
  p=$(df -P / | awk 'NR == 2 { sub("%", "", $5); print $5 }')
  if [ "$p" -ge 95 ]; then echo "Disque du VPS plein à plus de 95 %"
  elif [ "$p" -ge 90 ]; then echo "Disque du VPS plein à plus de 90 %"; fi
}

controles | sort >"$T/essai1"
if [ -s "$T/essai1" ]; then
  sleep 30
  controles | sort >"$T/essai2"
  comm -12 "$T/essai1" "$T/essai2" >"$T/pannes"
else
  : >"$T/pannes"
fi
[ -f "$ETAT/pannes" ] || : >"$ETAT/pannes"
cat "$T/pannes"
cmp -s "$T/pannes" "$ETAT/pannes" && exit 0

maintenant=$(date '+%d/%m/%Y à %H:%M')
comm -23 "$ETAT/pannes" "$T/pannes" >"$T/resolu"
if [ -s "$T/pannes" ]; then
  n=$(wc -l <"$T/pannes")
  if [ "$n" -gt 1 ]; then sujet="[Filanea] Panne : $n problèmes"; else sujet="[Filanea] Panne : $(head -1 "$T/pannes")"; fi
  { echo "Subject: $sujet"; echo "To: $DEST"; echo "Content-Type: text/plain; charset=utf-8"; echo
    echo "Contrôle du $maintenant depuis le VPS (refait 30 s plus tard, même résultat) :"; echo
    sed 's/^/- /' "$T/pannes"
    if [ -s "$T/resolu" ]; then echo; echo "Rétabli depuis le dernier e-mail :"; echo; sed 's/^/- /' "$T/resolu"; fi
    echo; echo "Pas d'autre e-mail tant que la situation ne change pas ; un e-mail à la reprise."
    echo "Sur le VPS : sudo docker ps -a ; journal de la sonde : journalctl -u maillage-sonde"; } >"$T/mail"
  [ -s "$ETAT/debut" ] || echo "$maintenant" >"$T/debut"
else
  { echo "Subject: [Filanea] Rétabli : tout répond"; echo "To: $DEST"; echo "Content-Type: text/plain; charset=utf-8"; echo
    echo "Contrôle du $maintenant depuis le VPS : tout répond de nouveau."
    [ -s "$ETAT/debut" ] && echo "Premier signalement : le $(cat "$ETAT/debut")."
    echo; echo "Problèmes résolus :"; echo; sed 's/^/- /' "$T/resolu"; } >"$T/mail"
fi
# l'état n'avance que si l'e-mail est parti : sinon, nouvel essai au passage suivant
envoi "$DEST" <"$T/mail" || { echo "Envoi de l'e-mail impossible" >&2; exit 1; }
cp "$T/pannes" "$ETAT/pannes"
if [ -s "$T/pannes" ]; then [ -f "$T/debut" ] && cp "$T/debut" "$ETAT/debut"; else rm -f "$ETAT/debut"; fi
exit 0
