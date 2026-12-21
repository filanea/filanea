#!/usr/bin/env python3
"""Liste des communes que l'on peut choisir à l'ouverture de l'application (data/communes.json).

Une commune y figure si sa mairie ou son centre est à moins de 3 km d'un arrêt de bus, de car ou de transport à la demande d'un
territoire publié (registre tenants.json, territoires de pipeline/tenants/ seulement). Les gares seules ne comptent pas,
et la commune doit être dans le cadre du territoire (bbox) : trains et cars régionaux vont bien au-delà.
Sa position est celle de la mairie (point de départ de l'application quand la position n'est pas partagée).
Une commune proche de deux territoires est rattachée à celui qui a le plus d'arrêts autour de son centre.
Source : API Géo (geo.api.gouv.fr, Licence Ouverte). Si elle est injoignable sans cache, l'ancienne liste est gardée.

Usage : python3 -I pipeline/build_communes.py public/data --cache .cache
"""
import argparse
import json
import os
import sys

ici = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ici)
from lieux_publics import communes_proches  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("datadir")
    ap.add_argument("--cache", default=".cache")
    args = ap.parse_args()
    with open(os.path.join(args.datadir, "tenants.json"), encoding="utf-8") as fh:
        tenants = json.load(fh)
    choix = {}
    for t in tenants:
        net_path = os.path.join(args.datadir, t["id"], "network.json")
        if not os.path.exists(net_path) or not os.path.exists(os.path.join(ici, "tenants", t["id"] + ".json")):
            continue
        with open(net_path, encoding="utf-8") as fh:
            net = json.load(fh)
        # arrêts : [nom, lat, lon, flux] ; un arrêt desservi seulement par des trains est écarté
        places = [p for p in net["places"] if any(not f.startswith("train") for f in p[3])]
        lon0, lat0, lon1, lat1 = net["tenant"]["bbox"]
        try:
            communes = communes_proches(places, args.cache)
        except Exception as e:
            print(f"communes de {t['id']} indisponibles ({e}) : ancienne liste gardée", file=sys.stderr)
            return
        # les cars régionaux vont loin (Lyon, Annecy) : seules comptent les communes du cadre du territoire
        communes = [c for c in communes if any(lat0 <= la <= lat1 and lon0 <= lo <= lon1 for lo, la in c["points"])]
        for c in communes:
            if c["code"] not in choix or c["arrets"] > choix[c["code"]]["arrets"]:
                choix[c["code"]] = dict(c, territoire=t["id"])
        print(f"{t['id']} : {len(communes)} communes")
    # format compact : [code INSEE, nom, codes postaux, territoire, lat, lon, population]
    liste = sorted(choix.values(), key=lambda c: c["nom"])
    doc = {"_note": "Communes proposées à l'ouverture de l'application. Source : API Géo (geo.api.gouv.fr, Licence Ouverte).",
           "communes": [[c["code"], c["nom"], c["cp"], c["territoire"], c["lat"], c["lon"], c["population"]] for c in liste]}
    out = os.path.join(args.datadir, "communes.json")
    with open(out + ".part", "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(out + ".part", out)
    print(f"{len(liste)} communes → {out} ({os.path.getsize(out) // 1024} Ko)")


if __name__ == "__main__":
    main()
