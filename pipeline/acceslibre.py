#!/usr/bin/env python3
"""Accessibilité des lieux reprise d'acceslibre (ministère de la Transition écologique, Licence Ouverte), pour build_pois.py.

Le fichier national (un établissement par ligne, environ 200 Mo, mis à jour chaque jour) est téléchargé au plus une fois
par semaine et partagé entre territoires ; seuls les établissements des communes desservies sont gardés, résumés en
quelques constats courts (codes traduits par l'application) : entrée de plain-pied ou marches, rampe, stationnement
réservé, toilettes adaptées, accueil des personnes sourdes, personnel formé.
Rien n'est déduit : seul ce que l'établissement ou un contributeur a déclaré est repris, avec le lien vers sa fiche.

Rapprochement avec les lieux de la carte : même nom distinctif tout près, ou, pour une mairie, la mairie de la même commune.
"""
import csv
import json
import os
import re
import time
import unicodedata

from lieux_publics import CACHE_DAYS, CACHE_MAX_DAYS, en_cache, haversine, log, telecharge_fichier

# lien stable vers la dernière version du fichier (data.gouv.fr redirige vers le fichier du jour)
URL = "https://www.data.gouv.fr/api/1/datasets/r/5b0f44f2-e6ea-4a58-874d-6fe364b40342"
FICHE = "https://acceslibre.beta.gouv.fr/uuid/{}/"
SOURCE = "acceslibre (Licence Ouverte)"

GENERIQUES = {"de", "du", "des", "la", "le", "les", "l", "d", "et", "a", "en", "sur", "au", "aux", "saint", "st", "ste",
              "ecole", "primaire", "elementaire", "maternelle", "publique", "privee", "groupe", "scolaire", "college", "lycee",
              "mairie", "pharmacie", "bureau", "poste", "salle", "centre", "maison", "espace", "agence", "prive", "general",
              "technologique", "professionnel", "polyvalent", "polyvalente", "municipal", "municipale", "communal", "communale",
              "intercommunal", "intercommunale", "national", "nationale", "departemental", "departementale", "public", "complexe",
              "sportif", "sportive", "fetes", "pays"}
# activités acceslibre compatibles avec chaque catégorie de la carte (même nom, autre établissement : le gymnase d'un collège,
# la bibliothèque voisine de la police municipale, la clinique vétérinaire du même quartier qu'un supermarché)
FAMILLES = {
    "commerces": r"super|hyper|marche|alimentation|epicerie|boulang|boucher|fruits|primeur|commerce|magasin|bio|traiteur"
                 r"|fromage|poisson|cave|tabac|presse|bricolage|jardinerie|droguerie|surgel",
    "education": r"ecole|college|lycee|scolaire|enseignement|formation|creche|garderie|universit|apprentissage|cfa",
    "sante": r"pharmac|hopital|clinique|sante|ehpad|retraite|medecin|medical|maternelle et infantile|soins|infirm",
    "services": r"mairie|gendarmerie|police|france services|guichet|emploi|finances|impot|tresor|tribunal|justice|allocations"
                r"|assurance maladie|poste|administration|prefecture|communaute|agglomeration|mission locale|social|tourisme|personnes agees",
    "loisirs": r"salle|gymnase|sport|piscine|aquatique|stade|theatre|cinema|musee|biblioth|mediath|cultur|spectacle|loisirs"
               r"|association|patinoire|tennis|jeunesse|mjc|conservatoire|musique|danse|parc|jardin",
    "dechets": r"dechet",
    "transport": r"aeroport|gare",
}


def sans_accent(s):
    return unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode().lower()


def mots(s):
    return {m for m in re.findall(r"[a-z0-9]+", sans_accent(s)) if m not in GENERIQUES and len(m) > 1}


def oui(v):
    return v == "True"


def constats(r):
    """Ce que la fiche acceslibre déclare, en codes courts (l'application les met en phrases) ; [] si elle ne dit rien d'utile."""
    c = []
    if oui(r.get("entree_plain_pied")):
        c.append("plain-pied")
    elif r.get("entree_plain_pied") == "False":
        if oui(r.get("entree_ascenseur")):
            c.append("ascenseur")
        rampe = r.get("entree_marches_rampe")
        if rampe in ("fixe", "amovible"):
            c.append("rampe" if rampe == "fixe" else "rampe-amovible")
        try:
            n = int(float(r.get("entree_marches") or 0))
        except ValueError:
            n = 0
        c.append(f"marches:{n}" if n > 0 else "marches")
    if r.get("cheminement_ext_plain_pied") == "False":
        c.append("chemin-marches")
    if r.get("accueil_cheminement_plain_pied") == "False":
        c.append("accueil-marches")
    try:
        if 0 < float(r.get("entree_largeur_mini") or 0) < 80:
            c.append("porte-etroite")
    except ValueError:
        pass
    if oui(r.get("entree_dispositif_appel")):
        c.append("appel")
    if oui(r.get("stationnement_pmr")):
        c.append("stationnement")
    elif oui(r.get("stationnement_ext_pmr")):
        c.append("stationnement-proche")
    if oui(r.get("sanitaires_adaptes")):
        c.append("toilettes")
    elif oui(r.get("sanitaires_presence")) and r.get("sanitaires_adaptes") == "False":
        c.append("toilettes-non")
    try:
        eq = set(json.loads(r.get("accueil_equipements_malentendants") or "[]"))
    except ValueError:
        eq = set()
    if eq & {"bim", "bmp"}:
        c.append("boucle")
    elif eq:
        c.append("malentendants")
    if r.get("accueil_personnels") == "formés":
        c.append("personnel-forme")
    return c


def etablissements(codes, cache, tenant):
    """Établissements acceslibre des communes (codes INSEE) qui déclarent quelque chose : {i, n, a, c, la, lo, x}."""
    gros = os.path.join(cache, "acceslibre.csv")

    def charger():
        if not os.path.exists(gros) or time.time() - os.path.getmtime(gros) > CACHE_DAYS * 86400:
            try:
                # copie précédente gardée tant que le nouveau fichier n'est pas reconnu (page d'erreur, format changé)
                telecharge_fichier(URL, gros + ".neuf")
                with open(gros + ".neuf", encoding="utf-8", errors="replace") as fh:
                    if "code_insee" not in fh.readline().split(","):
                        raise ValueError("fichier inattendu (pas de colonne code_insee)")
                os.replace(gros + ".neuf", gros)
            except Exception as e:
                if not os.path.exists(gros) or time.time() - os.path.getmtime(gros) > CACHE_MAX_DAYS * 86400:
                    raise
                log(f"acceslibre : fichier national indisponible ({e}), copie ancienne")
        out = []
        with open(gros, encoding="utf-8", newline="") as fh:
            lecteur = csv.reader(fh)
            entete = next(lecteur)
            k = entete.index("code_insee")
            for ligne in lecteur:
                if len(ligne) != len(entete) or ligne[k] not in codes:
                    continue
                r = dict(zip(entete, ligne))
                x = constats(r)
                nom = (r.get("name") or "").strip()
                if not x or len(nom) < 2:
                    continue
                try:
                    la, lo = float(r["latitude"]), float(r["longitude"])
                except ValueError:
                    continue
                out.append({"i": r["id"], "n": nom[:120], "a": r.get("activite") or "", "c": r.get("commune") or "",
                            "la": round(la, 6), "lo": round(lo, 6), "x": x})
        return out

    csv.field_size_limit(10 ** 7)
    return en_cache(os.path.join(cache, f"acceslibre-{tenant}.json"), charger)


def meme_etablissement(p, e):
    """Le lieu de la carte p ([nom, cat, type, commune, lat, lon, extra]) est-il l'établissement acceslibre e ?"""
    d = haversine(p[4], p[5], e["la"], e["lo"])
    if p[2] == "Mairie":
        # une mairie par commune ; la fiche acceslibre est parfois placée à l'adresse postale, loin du bâtiment : au-delà
        # de 300 m, le nom de la mairie doit citer la commune de la fiche (« Mairie de Vinzieux »)
        if e["a"] != "Mairie" or sans_accent(e["c"]) != sans_accent(p[3]) and sans_accent(e["c"]) not in sans_accent(p[0]):
            return False
        # « Mairie de Vinzieux » rangée dans une autre commune : le nom de la fiche l'emporte
        autres = mots(e["n"]) - mots(p[0]) - mots(p[3])
        if autres:
            return False
        return d < 300 or (d < 1500 and sans_accent(e["c"]) in sans_accent(p[6].get("n") or p[0]))
    if d > 300 or p[2] == "Marché":  # marché en plein air : pas de bâtiment à décrire
        return False
    niveaux = {m for m in ("maternelle", "elementaire") if m in sans_accent(p[0])}, \
        {m for m in ("maternelle", "elementaire") if m in sans_accent(e["n"])}
    if all(niveaux) and not niveaux[0] & niveaux[1]:  # école maternelle et école élémentaire voisines
        return False
    famille = FAMILLES.get(p[1])
    activite = sans_accent(e["a"])
    if famille and (not re.search(famille, activite) or re.search(r"laboratoire|therapeute|veterinaire", activite)):
        return False
    commune = mots(p[3])
    a, b = mots(p[6].get("n") or p[0]) - commune, mots(e["n"]) - commune
    commun = len(a & b) if a and b else 0
    # même nom distinctif (la moitié des mots du nom le plus court au moins), et tout près si un seul mot en commun
    return commun >= max(1, min(len(a), len(b)) // 2) and (commun >= 2 or d < 150)


def rapprocher(pois, etabs):
    """Ajoute à chaque lieu reconnu extra["al"] = [identifiant acceslibre, constats] ; renvoie le nombre de lieux enrichis.
    Un établissement ne sert qu'à un lieu (le plus proche) ; un lieu prend l'établissement le plus proche, le plus renseigné à égalité."""
    grille = {}
    for e in etabs:
        grille.setdefault((int(e["la"] / 0.02), int(e["lo"] / 0.02)), []).append(e)
    pris = {}
    for p in pois:
        gi, gj = int(p[4] / 0.02), int(p[5] / 0.02)
        proches = [e for di in (-1, 0, 1) for dj in (-1, 0, 1) for e in grille.get((gi + di, gj + dj), ())]
        cands = [e for e in proches if meme_etablissement(p, e)]
        if not cands:
            continue
        e = min(cands, key=lambda e: (round(haversine(p[4], p[5], e["la"], e["lo"]) / 30), -len(e["x"])))
        d = haversine(p[4], p[5], e["la"], e["lo"])
        if e["i"] in pris and pris[e["i"]][1] <= d:
            continue
        if e["i"] in pris:
            pris[e["i"]][0][6].pop("al", None)
        pris[e["i"]] = (p, d)
        p[6]["al"] = [e["i"], e["x"]]
    return sum(1 for p in pois if "al" in p[6])
