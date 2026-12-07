#!/bin/sh
# E-mails de Filanea (exécuté en root par systemd : msmtp lit /etc/msmtprc, relais commun du VPS).
#   alerte.sh echec <unité>   échec d'une publication : dernières lignes du journal
#                             (code 4 : données à jour, mais un flux expire bientôt → e-mail distinct)
#   alerte.sh changements     nouvelles données publiées : résumé, puis effacement de a-signaler.txt ;
#                             espace mairie : lieux à revoir et changements de la veille (mairie-a-signaler.txt), e-mail à part
# Destinataire : /srv/sites/maillage/private/alerte.conf (une ligne : l'adresse), hors dépôt.
set -eu
BASE=/srv/sites/maillage
DEST=$(head -1 "$BASE/private/alerte.conf")
case "${1:-}" in
  echec)
    unite="${2:-maillage-donnees}"
    # code 4 (publier.sh --quotidien) : la mise à jour a réussi, seul le contrôle des échéances alerte
    if [ "$(systemctl show -p ExecMainStatus --value "$unite" 2>/dev/null)" = 4 ]; then
      { echo "Subject: [Filanea] Flux d'horaires bientôt expiré"; echo "To: $DEST"; echo "Content-Type: text/plain; charset=utf-8"; echo
        echo "Le site et les données en ligne sont à jour : rien à relancer."
        echo "Mais au moins un flux d'horaires expire bientôt sans nouvelle version publiée par le réseau."
        echo "Il sera repris automatiquement dès que le réseau publiera la suivante."; echo
        journalctl -u "$unite" -n 400 --no-pager -o cat | awk '/^Contrôle des données Filanea/ { b = "" } { b = b $0 "\n" } END { printf "%s", b }'; } | msmtp "$DEST"
      # la tâche a échoué pour systemd : le résumé des nouvelles données n'est pas parti, on l'envoie ici
      "$0" changements
      exit 0
    fi
    { echo "Subject: [Filanea] Échec : $unite"; echo "To: $DEST"; echo "Content-Type: text/plain; charset=utf-8"; echo
      echo "Le site et les données en ligne n'ont pas été modifiés."
      echo "Relancer à la main sur le VPS : sudo systemctl start $unite"; echo
      echo "Dernières lignes du journal :"; echo
      journalctl -u "$unite" -n 60 --no-pager -o cat; } | msmtp "$DEST" ;;
  changements)
    if [ -s "$BASE/a-signaler.txt" ]; then
      { echo "Subject: [Filanea] Nouvelles données publiées"; echo "To: $DEST"; echo "Content-Type: text/plain; charset=utf-8"; echo
        echo "La mise à jour automatique a publié de nouvelles données :"; echo
        cat "$BASE/a-signaler.txt"; echo
        echo "En cas de problème, revenir à la version précédente : sudo systemctl start maillage-retour"; } | msmtp "$DEST"
      rm -f "$BASE/a-signaler.txt"
    fi
    if [ -s "$BASE/mairie-a-signaler.txt" ]; then
      { echo "Subject: [Filanea] Espace mairie : lieux de la veille"; echo "To: $DEST"; echo "Content-Type: text/plain; charset=utf-8"; echo
        cat "$BASE/mairie-a-signaler.txt"; echo
        echo "Détail dans l'espace mairie, onglet Lieux de la commune."; } | msmtp "$DEST"
      rm -f "$BASE/mairie-a-signaler.txt"
    fi ;;
  *) echo "usage : $0 echec <unité> | changements" >&2; exit 1 ;;
esac
