# Accès au serveur de publication. Copier ce fichier en deploy/config.sh (non versionné) et l'adapter :
#   cp deploy/config.exemple.sh deploy/config.sh
VPS_HOST="ubuntu@mon-serveur.example.org"   # compte SSH sur le serveur
VPS_KEY="$HOME/.ssh/id_ed25519"              # clé SSH utilisée pour s'y connecter
VPS_IP="203.0.113.10"                        # adresse IPv4 publique du serveur (vérification du DNS)
# sites des communes autorisés à afficher l'encart (frame-ancestors), séparés par des espaces ;
# appliqué par ./deploy/deploy-vps.sh --config
ENCART_SITES="https://www.ma-commune.fr https://ma-commune.fr"
# lien secret de l'équipe (https://carte.filanea.fr/acces?cle=…) : cookie d'accès de 90 jours, sans identifiant ;
# 32 caractères au moins (openssl rand -base64 32 | tr '+/' '-_' | tr -d '='), vide = pas de lien ; changer la clé
# retire l'accès à tous les appareils qui l'ont ; appliqué par ./deploy/deploy-vps.sh --config
ACCES_CLE=""
