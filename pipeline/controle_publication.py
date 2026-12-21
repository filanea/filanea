#!/usr/bin/env python3
"""Contrôle des données AVANT publication (deploy/vps/publier.sh).

Compare les données fraîchement construites à celles en ligne et refuse la publication si
quelque chose cloche : fichier manquant ou illisible, horaires qui ne couvrent pas les jours à venir,
réseau qui perd brutalement des lignes, des arrêts ou des courses (flux tronqué, mauvais fichier publié…),
encart de commune absent. Les données en ligne restent alors inchangées.

Usage : python3 -I pipeline/controle_publication.py <nouvelles données> [<données en ligne>] [--changements fichier.txt]
Code de sortie 1 en cas de refus. Avec --changements, écrit un résumé lisible des différences
(nouvelles versions de flux, nombre de lignes, d'arrêts, de courses), envoyé par e-mail (deploy/vps/alerte.sh).
Il reste vide, donc sans e-mail, si rien de notable n'a changé : seuls comptent une ligne de bus ou de car
ajoutée ou supprimée et une nouvelle version d'un flux autre que les trains (la SNCF republie chaque jour,
et ses variations de courses ou d'arrêts ne demandent aucune action).
"""
import argparse
import datetime as dt
import json
import os
import sys
from zoneinfo import ZoneInfo

# baisse tolérée par rapport à la version en ligne (au-delà : refus)
MAX_BAISSE = 0.2
# les horaires doivent couvrir au moins ces jours à partir d'aujourd'hui
JOURS_MIN = 7
# service comparé jour par jour et par type (bus, car, train…) sur ces jours à partir d'aujourd'hui
JOURS_COMPARES = 7
# en dessous, un type de transport est trop rare ce jour-là pour juger d'une baisse
MIN_COURSES_JOUR = 20
FICHIERS = ["network.json", "lines.geojson", "lines-display.geojson", "oneway.geojson", "pois.json"]


def lire(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def lignes_hors_train(net):
    return {(r[0], r[1]) for r in net["routes"] if len(r) > 4 and r[4] != "train"}


def actives(net, debut):
    """Courses qui roulent au moins un jour à partir de « debut » : celles d'un service déjà terminé
    (changement d'horaires passé) ne comptent pas dans la comparaison avec la version en ligne."""
    w0 = dt.date.fromisoformat(net["window_start"])
    j = max(0, (debut - w0).days)
    services = [("1" in s[j:]) for s in net["services"]]
    return [t for t in net["trips"] if services[t[1]]]


def chiffres(net, debut):
    trips = actives(net, debut)
    return {"lignes": len({t[0] for t in trips}), "arrêts": len(net["stops"]), "courses": len(trips)}


def service_du_jour(net, jour):
    """Nombre de courses par type de transport (urbain, région, train…) qui roulent ce jour-là."""
    j = (jour - dt.date.fromisoformat(net["window_start"])).days
    compte = {}
    if not 0 <= j < net["window_days"]:
        return compte
    for t in net["trips"]:
        if net["services"][t[1]][j] == "1":
            kind = net["routes"][t[0]][4] if len(net["routes"][t[0]]) > 4 else "?"
            compte[kind] = compte.get(kind, 0) + 1
    return compte


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("nouveau")
    ap.add_argument("en_ligne", nargs="?")
    ap.add_argument("--changements")
    ap.add_argument("--jour", help="date du contrôle (AAAA-MM-JJ), pour les essais ; par défaut aujourd'hui")
    args = ap.parse_args()

    today = dt.date.fromisoformat(args.jour) if args.jour else dt.datetime.now(ZoneInfo("Europe/Paris")).date()
    refus, changements = [], []
    notable = False
    try:
        tenants = lire(os.path.join(args.nouveau, "tenants.json"))
    except Exception as e:
        sys.exit(f"REFUS : registre des territoires illisible ({e})")
    old_ids = set()
    if args.en_ligne and os.path.exists(os.path.join(args.en_ligne, "tenants.json")):
        old_ids = {t["id"] for t in lire(os.path.join(args.en_ligne, "tenants.json"))}
    if old_ids - {t["id"] for t in tenants}:
        refus.append(f"territoire(s) disparu(s) : {', '.join(sorted(old_ids - {t['id'] for t in tenants}))}")

    for t in tenants:
        tid, name = t["id"], t["name"]
        d = os.path.join(args.nouveau, tid)
        try:
            docs = {f: lire(os.path.join(d, f)) for f in FICHIERS}
        except Exception as e:
            refus.append(f"{name} : fichier manquant ou illisible ({e})")
            continue
        net = docs["network.json"]
        start = dt.date.fromisoformat(net["window_start"])
        end = start + dt.timedelta(days=net["window_days"] - 1)
        if start > today:
            refus.append(f"{name} : les horaires commencent le {start:%d/%m/%Y}, après aujourd'hui")
        if (end - today).days < JOURS_MIN:
            refus.append(f"{name} : horaires seulement jusqu'au {end:%d/%m/%Y} (moins de {JOURS_MIN} jours)")
        if not docs["lines-display.geojson"].get("features"):
            refus.append(f"{name} : aucun tracé de ligne")
        new = chiffres(net, today)
        print(f"{name} : {new['lignes']} lignes, {new['arrêts']} arrêts, {new['courses']} courses, horaires du {start:%d/%m} au {end:%d/%m/%Y}")

        old_path = os.path.join(args.en_ligne, tid, "network.json") if args.en_ligne else None
        if old_path and os.path.exists(old_path):
            old_net = lire(old_path)
            old = chiffres(old_net, today)
            for k in new:
                if old[k] and new[k] < old[k] * (1 - MAX_BAISSE):
                    refus.append(f"{name} : {k} en forte baisse ({old[k]} → {new[k]})")
                elif new[k] != old[k]:
                    changements.append(f"{name} : {k} {old[k]} → {new[k]}")
            # jour par jour : un flux source à trou (un jour sans trains…) ne doit pas effacer le service en ligne
            for i in range(JOURS_COMPARES):
                jour = today + dt.timedelta(days=i)
                avant_j, apres_j = service_du_jour(old_net, jour), service_du_jour(net, jour)
                for kind, n in sorted(avant_j.items()):
                    if n >= MIN_COURSES_JOUR and apres_j.get(kind, 0) < n * (1 - MAX_BAISSE):
                        refus.append(f"{name} : {kind}, {jour:%d/%m} en forte baisse ({n} → {apres_j.get(kind, 0)} courses)")
            avant, apres = lignes_hors_train(old_net), lignes_hors_train(net)
            for nom, ens in (("ligne ajoutée", apres - avant), ("ligne supprimée", avant - apres)):
                for court, long_ in sorted(ens):
                    changements.append(f"{name} : {nom} {court} ({long_})")
                    notable = True
            # flux à trou comblé par sa version précédente : publié, mais signalé par e-mail
            for f in net.get("feeds", []):
                if f.get("trous"):
                    jours = ", ".join(dt.date.fromisoformat(j).strftime("%d/%m") for j in f["trous"])
                    changements.append(f"{name} : le flux « {f.get('name', f['id'])} » est vide ou presque le(s) {jours} ; "
                                       "ces jours-là sont repris de sa version précédente")
                    notable = True
            old_feeds = {f["id"]: f for f in old_net.get("feeds", [])}
            for f in net.get("feeds", []):
                o = old_feeds.get(f["id"])
                if o and (o.get("last_modified"), o.get("end")) != (f.get("last_modified"), f.get("end")):
                    fin = f" (valable jusqu'au {dt.date.fromisoformat(f['end']):%d/%m/%Y})" if f.get("end") else ""
                    changements.append(f"{name} : nouvelle version du flux « {f.get('name', f['id'])} »{fin}")
                    notable = notable or f.get("kind") != "train"

    # encarts des communes : chaque encart déclaré doit avoir été construit
    reg = os.path.join(os.path.dirname(os.path.abspath(__file__)), "encarts.json")
    for e in lire(reg)["encarts"]:
        p = os.path.join(args.nouveau, e["territoire"], f"widget-{e['slug']}.json")
        if not os.path.exists(p):
            refus.append(f"encart {e['nom']} absent ({p})")

    if args.changements:
        with open(args.changements, "w", encoding="utf-8") as fh:
            fh.write("".join(c + "\n" for c in changements) if notable else "")
    if changements:
        print("Changements par rapport à la version en ligne" + ("" if notable else " (rien de notable : pas d'e-mail)") + " :")
        for c in changements:
            print("  -", c)
    if refus:
        print(f"\nREFUS de publication ({len(refus)} problème(s)) — les données en ligne ne changent pas :")
        for r in refus:
            print("  -", r)
        sys.exit(1)
    print("Contrôle avant publication : ok")


if __name__ == "__main__":
    main()
