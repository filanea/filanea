#!/usr/bin/env python3
"""Mise en service d'une intercommunalité : à partir de son nom (ou de son SIREN), trouve ses communes membres et le
territoire qui les dessert, puis l'ajoute au registre des intercommunalités (pipeline/agglos.json).

L'intercommunalité a ensuite son espace de gestion (messages de réseau, lieux, couches, événements, travaux) et active
elle-même ses communes. Sans --ecrire, la commande montre seulement ce qu'elle ferait.
Source : API Géo (geo.api.gouv.fr, Licence Ouverte). Il faut la liste des communes de l'application (public/data).

Usage : python3 -I pipeline/nouvelle_agglo.py "Pays de Gex" [--siren 240100750] [--nom "Pays de Gex agglo"] [--ecrire]
"""
import argparse
import collections
import json
import os
import sys
import urllib.parse

ICI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ICI)
from lieux_publics import telecharge  # noqa: E402
from nouvelle_commune import sans_accent, slug  # noqa: E402

REGISTRE = os.path.join(ICI, "agglos.json")
API = "https://geo.api.gouv.fr"


def chercher(nom):
    """Intercommunalités dont le nom ressemble à celui donné : [{nom, code}], la plus proche d'abord."""
    return telecharge(f"{API}/epcis?nom={urllib.parse.quote(nom)}&fields=nom,code")


def membres(siren):
    return sorted(({"insee": c["code"], "nom": c["nom"]} for c in telecharge(f"{API}/epcis/{siren}/communes?fields=nom,code")),
                  key=lambda c: sans_accent(c["nom"]))


def territoire(mb, communes):
    """Territoire qui dessert le plus de communes membres (liste des communes de l'application) ; None si aucun."""
    t = collections.Counter(c[3] for c in communes if c[0] in {m["insee"] for m in mb})
    return t.most_common(1)[0][0] if t else None


def main():
    ap = argparse.ArgumentParser(description="Mise en service d'une intercommunalité (espace agglo).")
    ap.add_argument("nom", help="nom de l'intercommunalité, ou une partie (ex. « Pays de Gex »)")
    ap.add_argument("--siren", help="SIREN, si plusieurs intercommunalités répondent")
    ap.add_argument("--nom", dest="affiche", help="nom affiché aux habitants (par défaut, celui de l'INSEE)")
    ap.add_argument("--ecrire", action="store_true", help="ajoute l'intercommunalité au registre")
    ap.add_argument("--registre", default=REGISTRE, help="registre des intercommunalités (essais : une copie)")
    ap.add_argument("--datadir", default=os.path.join(ICI, "..", "public", "data"))
    a = ap.parse_args()

    trouvees = [e for e in chercher(a.nom) if not a.siren or e["code"] == a.siren]
    if not trouvees:
        sys.exit(f"Aucune intercommunalité ne répond à « {a.nom} ».")
    if len(trouvees) > 1 and not a.siren:
        sys.exit("Plusieurs intercommunalités répondent ; précisez --siren :\n" + "\n".join(f"  {e['code']} {e['nom']}" for e in trouvees))
    siren, nom_insee = trouvees[0]["code"], trouvees[0]["nom"]
    mb = membres(siren)
    with open(os.path.join(a.datadir, "communes.json"), encoding="utf-8") as fh:
        communes = json.load(fh)["communes"]
    t = territoire(mb, communes)
    if not t:
        sys.exit(f"{nom_insee} : aucune de ses {len(mb)} communes n'est desservie par un territoire publié.")
    desservies = {c[0] for c in communes if c[3] == t}
    nom = a.affiche or nom_insee
    # identifiant distinct de celui d'une commune (« pays-de-gex-agglo », pas « gex »)
    ident = slug(nom) if "agglo" in slug(nom) else "agglo-" + slug(nom)
    print(f"{nom} (SIREN {siren}) · territoire {t} · identifiant « {ident} »")
    print(f"{len(mb)} commune(s) membre(s), dont {sum(m['insee'] in desservies for m in mb)} desservie(s) par le territoire :")
    print("".join(f"\n  - {m['nom']} ({m['insee']}){'' if m['insee'] in desservies else ' : hors territoire'}" for m in mb).lstrip("\n"))
    registre = json.load(open(a.registre, encoding="utf-8")) if os.path.exists(a.registre) else {"agglos": []}
    if any(x["slug"] == ident or x.get("siren") == siren for x in registre["agglos"]):
        sys.exit(f"« {ident} » est déjà dans le registre des intercommunalités.")
    if not a.ecrire:
        print("\nRien n'est écrit. Relancez avec --ecrire pour ajouter l'intercommunalité.")
        return
    registre["agglos"].append({"territoire": t, "slug": ident, "nom": nom, "siren": siren, "membres": mb})
    registre.setdefault("_note", "Intercommunalités clientes : espace agglo (pipeline/nouvelle_agglo.py). Membres : API Géo.")
    with open(a.registre + ".part", "w", encoding="utf-8") as fh:
        json.dump({"_note": registre["_note"], "agglos": registre["agglos"]}, fh, ensure_ascii=False, indent=1)
        fh.write("\n")
    os.replace(a.registre + ".part", a.registre)
    print(f"""
Ajoutée au registre. Reste à faire :
  1. Compte de l'espace agglo : ./deploy/mairie-compte.sh ajoute <e-mail> "{nom}" {ident}
  2. Publier : ./deploy/deploy-vps.sh (l'espace agglo s'ouvre aussitôt ; ses communes s'activent depuis la rubrique « Communes »)""")


if __name__ == "__main__":
    main()
