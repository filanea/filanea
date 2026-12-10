"""Contrôle avant publication : tout fichier chargé par une page publique (encart, espace mairie) doit être public.

Les pages widget.html et mairie.html sont servies sans mot de passe, mais leurs fichiers JS/CSS (dossier assets/,
noms choisis par Vite) ne le sont que s'ils figurent dans la liste de nginx.conf (location ~ ^/assets/(…)).
Un nouveau découpage de Vite (fichier partagé, import dynamique) oublié dans cette liste bloque la page pour les
mairies et les sites des communes, sans erreur visible pour l'équipe, qui a le mot de passe.

Usage : python3 -I pipeline/check_public.py dist deploy/nginx.conf   (sortie 1 si un fichier n'est pas public)
"""
import os
import re
import sys

PAGES = ("widget.html", "mairie.html")
REF = re.compile(r"""(?:assets/|["'(]\./)([A-Za-z0-9_.-]+\.(?:js|css|woff2))""")


def motif_public(nginx):
    m = re.search(r"location ~ \^/assets/(\([^)]*\)-\[A-Za-z0-9_-\]\+\\\.\([a-z0-9|]+\))\$", open(nginx, encoding="utf-8").read())
    if not m:
        sys.exit(f"{nginx} : liste des fichiers publics (location ~ ^/assets/…) introuvable")
    return re.compile(m.group(1).replace("\\.", r"\."))


def fichiers_charges(dist, page):
    vus, a_lire = set(), [os.path.join(dist, page)]
    while a_lire:
        chemin = a_lire.pop()
        try:
            texte = open(chemin, encoding="utf-8", errors="replace").read()
        except OSError:
            continue
        for nom in REF.findall(texte):
            if nom not in vus:
                vus.add(nom)
                a_lire.append(os.path.join(dist, "assets", nom))
    return vus


def main():
    dist, nginx = sys.argv[1], sys.argv[2]
    public = motif_public(nginx)
    erreurs = 0
    for page in PAGES:
        for nom in sorted(fichiers_charges(dist, page)):
            if not os.path.exists(os.path.join(dist, "assets", nom)):
                continue
            if not public.fullmatch(nom):
                print(f"{page} charge assets/{nom}, qui demande le mot de passe : ajouter son préfixe dans {nginx}")
                erreurs += 1
    if erreurs:
        sys.exit(1)
    print("Fichiers des pages publiques : tous publics")


if __name__ == "__main__":
    main()
