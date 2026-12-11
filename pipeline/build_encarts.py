#!/usr/bin/env python3
"""Construit les encarts de toutes les communes listées dans pipeline/encarts.json, et de celles que leur
intercommunalité a activées depuis son espace (--activees : fichier tenu par le serveur de l'espace mairie).

Une commune activée n'a pas encore de pôles d'arrêt : ils sont choisis ici, comme pour une mise en service
(arrêts situés dans ses limites, les plus desservis ; API Géo). Sans arrêt de bus, de car ou de transport à la demande,
la commune n'a pas d'encart mais garde son espace mairie. Une erreur sur une commune activée n'arrête pas les autres.

Usage : python3 -I pipeline/build_encarts.py public/data [--activees /srv/.../espace/communes-activees.json] [--cache .cache]
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.parse

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)


def construire(datadir, e):
    subprocess.run([sys.executable, "-I", os.path.join(here, "build_widget.py"), os.path.join(datadir, e["territoire"]),
                    "--slug", e["slug"], "--name", e["nom"], "--places", *e["poles"],
                    *(["--commune", e["commune_osm"]] if e.get("commune_osm") else [])], check=True)


def poles_activee(datadir, e, cache):
    from lieux_publics import en_cache, telecharge
    from nouvelle_commune import poles
    contour = en_cache(os.path.join(cache, "contours", f"{e['insee']}.json"), lambda: telecharge(
        f"https://geo.api.gouv.fr/communes/{urllib.parse.quote(e['insee'])}?fields=contour&format=json"), jours=180)["contour"]
    with open(os.path.join(datadir, e["territoire"], "network.json"), encoding="utf-8") as fh:
        return [p for p, _ in poles(json.load(fh), contour)[0]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("datadir", nargs="?", default="public/data")
    ap.add_argument("--activees", help="communes activées par leur intercommunalité (serveur de l'espace mairie)")
    ap.add_argument("--cache", default=os.path.join(here, "..", ".cache"))
    a = ap.parse_args()
    with open(os.path.join(here, "encarts.json"), encoding="utf-8") as fh:
        encarts = json.load(fh)["encarts"]
    for e in encarts:
        construire(a.datadir, e)
    print(f"{len(encarts)} encart(s) construit(s)")
    if not a.activees or not os.path.exists(a.activees):
        return
    with open(a.activees, encoding="utf-8") as fh:
        connus = {e["slug"] for e in encarts}
        activees = [e for e in json.load(fh).get("encarts", []) if e["slug"] not in connus]
    n = 0
    for e in activees:
        if not os.path.isdir(os.path.join(a.datadir, e["territoire"])):
            continue
        try:
            e = dict(e, poles=e.get("poles") or poles_activee(a.datadir, e, a.cache))
            if not e["poles"]:
                print(f"{e['nom']} : aucun arrêt de bus, de car ou de transport à la demande dans la commune, pas d'encart")
                continue
            construire(a.datadir, e)
            n += 1
        except Exception as err:  # une commune activée en défaut ne bloque pas la publication des autres
            print(f"{e['nom']} : encart non construit ({err!r})", file=sys.stderr)
    print(f"{n} encart(s) de commune(s) activée(s) par leur intercommunalité construit(s)")


if __name__ == "__main__":
    main()
