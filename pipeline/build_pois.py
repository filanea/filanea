#!/usr/bin/env python3
"""Lieux utiles du territoire (mairies, écoles, santé, équipements, commerces…) depuis OpenStreetMap,
complétés par les annuaires publics (pipeline/lieux_publics.py : Service-Public.fr, éducation, FINESS, déchèteries
de l'ADEME, offices de tourisme de DATAtourisme) et par l'accessibilité déclarée sur acceslibre (pipeline/acceslibre.py).

Lit <datadir>/network.json (emprise du réseau, arrêts), interroge l'API Overpass et écrit <datadir>/pois.json :
  {"version": 1, "generated_at", "source", "categories": [{id, label, color, pratique?}],
   "pois": [[nom, catégorie, type, commune, lat, lon, {h: horaires, t: tél, w: site, a: fauteuil, s: source publique,
             d: renseignements des couches pratiques, al: [identifiant acceslibre, constats d'accessibilité]}], …]}
Ne garde que les lieux à moins de RADIUS_M d'un arrêt du réseau : ce sont des destinations atteignables.
Couches pratiques (défibrillateurs, toilettes, parkings, vélos, recharge, aires de jeux, points d'apport) : dans un rayon
plus large (RAYON_PRATIQUE_M), marquées « pratique » ; l'application les masque par défaut.

Usage : python3 -I pipeline/build_pois.py public/data/paysdegex --cache .cache
Données © contributeurs OpenStreetMap, ODbL ; annuaires publics sous Licence Ouverte.
"""
import argparse
import datetime as dt
import http.client
import json
import math
import re
import unicodedata
import os
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lieux_publics import SOURCES, communes_desservies, lieux_publics  # noqa: E402
import acceslibre  # noqa: E402

OVERPASS = "https://overpass-api.de/api/interpreter"
RADIUS_M = 1000
CACHE_DAYS = 7
CACHE_MAX_DAYS = 60  # au-delà, un cache périmé ne remplace plus Overpass en panne
ESSAIS = 3

# catégorie → (libellé, couleur sur la carte)
CATEGORIES = {
    "services": ("Mairie et services publics", "#7c3aed"),
    "education": ("Écoles et formation", "#d97706"),
    "sante": ("Santé", "#dc2626"),
    "loisirs": ("Culture, sport et loisirs", "#059669"),
    "commerces": ("Commerces et marchés", "#0284c7"),
    "dechets": ("Déchetteries", "#6b7280"),
    "transport": ("Aéroports", "#1e3a8a"),
    "titres": ("Titres de transport", "#0e7490"),
    # couches pratiques : masquées par défaut sur la carte (activées dans la légende), visibles de plus près
    "defibrillateurs": ("Défibrillateurs", "#15803d"),
    "toilettes": ("Toilettes publiques", "#4338ca"),
    "parkings": ("Parkings", "#1d4ed8"),
    "velos": ("Stationnement vélo", "#4d7c0f"),
    "recharge": ("Bornes de recharge", "#0f766e"),
    "jeux": ("Aires de jeux", "#c2410c"),
    "apport": ("Points d'apport (verre, textile…)", "#854d0e"),
}
PRATIQUES = {"defibrillateurs", "toilettes", "parkings", "velos", "recharge", "jeux", "apport"}
# couches pratiques : gardées dans un rayon plus large (un défibrillateur, des toilettes servent aussi loin d'un arrêt)
RAYON_PRATIQUE_M = 2500
# accès qui ne sont pas publics ; « customers » (clientèle) écarté aussi pour les toilettes, parkings et aires de jeux
ACCES_PRIVES = {"private", "no", "permit", "delivery", "residents", "employees", "staff", "agricultural", "forestry"}
SANS_CLIENTELE = {"toilettes", "parkings", "jeux"}
# rayon des doublons (même nom, même catégorie) ; 150 m pour les autres lieux
DOUBLON_M = {"defibrillateurs": 15, "toilettes": 25, "parkings": 60, "velos": 30, "recharge": 25, "jeux": 30, "apport": 15}
# stationnement le long de la voie, garages et boxes : trop nombreux et sans intérêt pour s'orienter
PARKING_EXCLUS = {"street_side", "lane", "on_kerb", "half_on_kerb", "layby", "garage_boxes", "carports", "garages", "sheds"}

# (clé, valeur) OSM → (catégorie, type affiché, nom par défaut si le lieu n'en a pas ; None = nom obligatoire)
TYPES = {
    ("amenity", "townhall"): ("services", "Mairie", "Mairie"),
    ("amenity", "post_office"): ("services", "Bureau de poste", "Bureau de poste"),
    ("amenity", "police"): ("services", "Police, gendarmerie", None),
    ("amenity", "courthouse"): ("services", "Tribunal", None),
    ("amenity", "school"): ("education", "École, collège, lycée", None),
    ("amenity", "kindergarten"): ("education", "Crèche, maternelle", None),
    ("amenity", "college"): ("education", "Formation", None),
    ("amenity", "university"): ("education", "Université", None),
    ("amenity", "hospital"): ("sante", "Hôpital", None),
    ("amenity", "clinic"): ("sante", "Clinique, centre de santé", None),
    ("healthcare", "centre"): ("sante", "Centre de santé", None),
    ("amenity", "pharmacy"): ("sante", "Pharmacie", "Pharmacie"),
    ("amenity", "library"): ("loisirs", "Médiathèque, bibliothèque", "Bibliothèque"),
    ("amenity", "theatre"): ("loisirs", "Théâtre", None),
    ("amenity", "cinema"): ("loisirs", "Cinéma", None),
    ("amenity", "arts_centre"): ("loisirs", "Centre culturel", None),
    ("amenity", "community_centre"): ("loisirs", "Salle, maison de quartier", None),
    ("leisure", "sports_centre"): ("loisirs", "Équipement sportif", None),
    ("leisure", "swimming_pool"): ("loisirs", "Piscine", None),
    ("leisure", "stadium"): ("loisirs", "Stade", None),
    ("shop", "supermarket"): ("commerces", "Supermarché", None),
    ("shop", "mall"): ("commerces", "Centre commercial", None),
    ("amenity", "marketplace"): ("commerces", "Marché", "Marché"),
    ("amenity", "recycling"): ("dechets", "Déchetterie", "Déchetterie"),
    ("aeroway", "aerodrome"): ("transport", "Aéroport", None),
    # où acheter ses titres : distributeurs, agences (shop=ticket, filtré plus bas) et commerces qui en vendent (tabac, presse)
    ("vending", "public_transport_tickets"): ("titres", "Distributeur de titres", "Distributeur de titres"),
    ("shop", "ticket"): ("titres", "Agence, point de vente de titres", None),
    ("tickets:public_transport", "yes"): ("titres", "Vente de titres (commerce)", None),
    # couches pratiques (le point d'apport est un amenity=recycling sans recycling_type=centre, voir plus bas)
    ("emergency", "defibrillator"): ("defibrillateurs", "Défibrillateur", "Défibrillateur"),
    ("amenity", "toilets"): ("toilettes", "Toilettes publiques", "Toilettes publiques"),
    ("amenity", "parking"): ("parkings", "Parking", "Parking"),
    ("amenity", "bicycle_parking"): ("velos", "Stationnement vélo", "Stationnement vélo"),
    ("amenity", "charging_station"): ("recharge", "Borne de recharge", "Borne de recharge"),
    ("leisure", "playground"): ("jeux", "Aire de jeux", "Aire de jeux"),
}
# ce que reçoit un point d'apport (recycling:<clé>=yes) : libellés courts, dans cet ordre
APPORTS = [("glass_bottles", "verre"), ("glass", "verre"), ("clothes", "textile"), ("shoes", "textile"), ("paper", "papier"),
           ("cardboard", "papier"), ("plastic_packaging", "emballages"), ("plastic", "emballages"), ("cans", "emballages"),
           ("batteries", "piles"), ("organic", "biodéchets"), ("food_waste", "biodéchets"), ("green_waste", "déchets verts"),
           ("cooking_oil", "huile de cuisine"), ("books", "livres")]
# prises des bornes de recharge (socket:<clé>)
PRISES = [("type2_combo", "Combo CCS"), ("chademo", "CHAdeMO"), ("type2", "Type 2"), ("type2_cable", "Type 2 (câble attaché)"),
          ("type3c", "Type 3c"), ("typee", "domestique (E)"), ("schuko", "domestique (Schuko)"), ("type1", "Type 1")]
VELO_TYPES = {"stands": "Arceaux", "wall_loops": "Pince-roues", "rack": "Râtelier", "shed": "Abri", "building": "Local vélos",
              "lockers": "Consignes individuelles", "two-tier": "Râtelier à deux niveaux", "bollard": "Potelets"}


def nombre(v):
    """Nombre entier d'une valeur OSM (« 12 », « 12;4 » → 12), sinon None."""
    m = re.match(r"\s*(\d{1,5})\s*$", v or "")
    return int(m.group(1)) if m else None


def payant(tags):
    return {"yes": "Payant", "no": "Gratuit"}.get(tags.get("fee", ""))


def details(cat, tags):
    """Renseignements utiles d'un élément des couches pratiques, tels que donnés par OpenStreetMap (rien n'est déduit)."""
    d = []
    if cat == "defibrillateurs":
        ou = tags.get("defibrillator:location:fr") or tags.get("defibrillator:location")
        if ou:
            d.append(f"Emplacement : {ou[:1].upper()}{ou[1:160]}")
        if tags.get("indoor") == "yes":
            d.append("À l'intérieur du bâtiment : accessible aux heures d'ouverture")
        elif tags.get("indoor") == "no":
            d.append("À l'extérieur")
        if tags.get("access") == "customers":
            d.append("Dans un établissement : accessible pendant ses heures d'ouverture")
    elif cat == "toilettes":
        d += [x for x in (payant(tags),) if x]
        if tags.get("changing_table") == "yes":
            d.append("Table à langer")
        if tags.get("drinking_water") == "yes":
            d.append("Point d'eau potable")
    elif cat == "parkings":
        if tags.get("park_ride") not in (None, "no") or tags.get("parking") == "park_and_ride":
            d.append("Parking relais : se garer et continuer en transports en commun")
        genre = {"multi-storey": "Parking à étages", "underground": "Parking souterrain", "rooftop": "Parking sur le toit"}.get(tags.get("parking", ""))
        if genre:
            d.append(genre)
        n, h = nombre(tags.get("capacity")), tags.get("capacity:disabled", "")
        if n:
            d.append(f"{n} place{'s' if n > 1 else ''}")
        if nombre(h):
            d.append(f"{nombre(h)} place{'s' if nombre(h) > 1 else ''} pour personnes handicapées")
        elif h == "yes":
            d.append("Places pour personnes handicapées")
        d += [x for x in (payant(tags),) if x]
        if tags.get("access") == "customers":
            d.append("Réservé à la clientèle")
    elif cat == "velos":
        if VELO_TYPES.get(tags.get("bicycle_parking", "")):
            d.append(VELO_TYPES[tags["bicycle_parking"]])
        n = nombre(tags.get("capacity"))
        if n:
            d.append(f"{n} place{'s' if n > 1 else ''}")
        if tags.get("covered") == "yes":
            d.append("Abrité")
        d += [x for x in (payant(tags),) if x]
    elif cat == "recharge":
        prises = [(lib, tags.get(f"socket:{k}")) for k, lib in PRISES if tags.get(f"socket:{k}") not in (None, "no", "0")]
        if prises:
            d.append("Prises : " + ", ".join(f"{lib} ({nombre(v)})" if nombre(v) else lib for lib, v in prises))
        n = nombre(tags.get("capacity"))
        if n:
            d.append(f"{n} point{'s' if n > 1 else ''} de charge")
        if tags.get("network") or tags.get("operator"):
            d.append(f"Réseau : {(tags.get('network') or tags.get('operator'))[:60]}")
        d += [x for x in (payant(tags),) if x]
        if tags.get("access") == "customers":
            d.append("Réservé à la clientèle")
    elif cat == "jeux":
        a, b = nombre(tags.get("min_age")), nombre(tags.get("max_age"))
        if a is not None and b:
            d.append(f"De {a} à {b} ans")
        elif b:
            d.append(f"Jusqu'à {b} ans")
        elif a:
            d.append(f"À partir de {a} ans")
    elif cat == "apport":
        recu = apports(tags)
        if recu:
            d.append("Reçoit : " + ", ".join(recu))
    return d


def apports(tags):
    out = []
    for k, lib in APPORTS:
        if tags.get(f"recycling:{k}") == "yes" and lib not in out:
            out.append(lib)
    return out
# un shop=ticket vend aussi des places de spectacle : gardé s'il vend des titres de transport
AGENCE_TRANSPORT = re.compile(r"(?i)agence|boutique|mobilit|bus|tram|car\b|gare|sncf|ter\b|tpg|transport|réseau|reseau")


def log(msg):
    print(f"[lieux] {msg}", file=sys.stderr)


def haversine(a_lat, a_lon, b_lat, b_lon):
    r = 6371000
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = p2 - p1, math.radians(b_lon - a_lon)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def overpass_telecharge(query):
    body = urllib.parse.urlencode({"data": query}).encode()
    try:
        req = urllib.request.Request(OVERPASS, data=body, headers={"User-Agent": "filanea-pipeline/0.1"})  # sans client nommé : 406
        with urllib.request.urlopen(req, timeout=300) as r:
            raw = r.read()
    except Exception as e:
        # Python installé depuis python.org sans certificats racine (macOS) : repli sur curl
        if "CERTIFICATE_VERIFY_FAILED" not in str(e) or not shutil.which("curl"):
            raise
        raw = subprocess.run(["curl", "-fsS", "--retry", "3", "--retry-all-errors", "-A", "filanea-pipeline/0.1",
                              "--data-urlencode", f"data={query}", OVERPASS], capture_output=True, check=True, timeout=400).stdout
    data = json.loads(raw)
    # dépassement de temps côté serveur : réponse 200, mais partielle
    if "error" in str(data.get("remark", "")).lower() or not data.get("elements"):
        raise ValueError(f"réponse Overpass incomplète ({data.get('remark') or 'vide'})")
    return data


def overpass(query, cache_path):
    en_cache = os.path.exists(cache_path)
    if en_cache and time.time() - os.path.getmtime(cache_path) < CACHE_DAYS * 86400:
        with open(cache_path, encoding="utf-8") as fh:
            data = json.load(fh)
        # cache d'une autre requête (types de lieux ajoutés) : à refaire, mais gardé en secours si Overpass est en panne
        if data.get("_requete") == query:
            log(f"cache {cache_path}")
            return data
        log(f"cache {cache_path} : requête changée, nouvel appel")
    for essai in range(1, ESSAIS + 1):
        try:
            data = overpass_telecharge(query)
            break
        except (OSError, http.client.HTTPException, ValueError, subprocess.SubprocessError) as e:
            log(f"Overpass, essai {essai}/{ESSAIS} : {e}")
            if essai < ESSAIS:
                time.sleep(30 * essai)
                continue
            # les lieux changent peu : mieux vaut un cache ancien que bloquer la mise à jour des horaires.
            # Le fichier garde sa date : nouvel essai à la prochaine construction.
            if not en_cache or time.time() - os.path.getmtime(cache_path) > CACHE_MAX_DAYS * 86400:
                raise
            log(f"Overpass indisponible : cache ancien {cache_path}")
            with open(cache_path, encoding="utf-8") as fh:
                return json.load(fh)
    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
    # écriture atomique : une coupure ne laisse jamais un cache tronqué
    with open(cache_path + ".part", "w", encoding="utf-8") as fh:
        json.dump({**data, "_requete": query}, fh)
    os.replace(cache_path + ".part", cache_path)
    return data


def osm_communes(points, bbox, cache_dir, tenant):
    """Commune (limite administrative OSM de niveau 8, France comme Suisse) de chaque point.
    Une requête pour les contours des communes de l'emprise, puis test « point dans polygone » local
    (règle pair-impair sur l'ensemble des segments du contour : pas besoin de reconstituer les anneaux).
    Renvoie une liste alignée sur points (None si hors de toute commune connue)."""
    data = overpass(f"[out:json][timeout:240];rel[boundary=administrative][admin_level=8]({bbox});out geom;",
                    os.path.join(cache_dir, f"osm-communes-{tenant}.json"))
    shapes = []
    for rel in data["elements"]:
        segs = []
        for mem in rel.get("members", []):
            if mem.get("type") == "way" and mem.get("role") in ("outer", "inner", "") and mem.get("geometry"):
                g = mem["geometry"]
                segs.extend((g[i]["lat"], g[i]["lon"], g[i + 1]["lat"], g[i + 1]["lon"]) for i in range(len(g) - 1))
        if segs:
            name = rel.get("tags", {}).get("name:fr") or rel.get("tags", {}).get("name")
            la = [s[0] for s in segs] + [s[2] for s in segs]
            lo = [s[1] for s in segs] + [s[3] for s in segs]
            shapes.append((name, min(la), max(la), min(lo), max(lo), segs))
    log(f"{len(shapes)} communes dans l'emprise")

    def inside(la, lo, segs):
        c = False
        for a_la, a_lo, b_la, b_lo in segs:
            if (a_la > la) != (b_la > la) and lo < a_lo + (la - a_la) * (b_lo - a_lo) / (b_la - a_la):
                c = not c
        return c

    out = []
    for la, lo in points:
        out.append(next((n for n, la0, la1, lo0, lo1, segs in shapes
                         if la0 <= la <= la1 and lo0 <= lo <= lo1 and inside(la, lo, segs)), None))
    return out


def lieu_osm(tags, la, lo, cat, label, default, skipped):
    """Nom, catégorie et type affichés d'un objet OSM, ou None s'il n'a pas sa place sur la carte."""
    acces = tags.get("access", "")
    if acces in ACCES_PRIVES or (acces == "customers" and cat in SANS_CLIENTELE) or "disused" in tags.get("lifecycle", ""):
        skipped["privé"] += 1
        return None
    if cat == "dechets" and tags.get("recycling_type") != "centre":
        # conteneurs : couche des points d'apport ; leur nom dit ce qu'ils reçoivent
        recu = apports(tags)
        cat, label, default = "apport", "Point d'apport", "Point d'apport" + (f" : {', '.join(recu)}" if recu else "")
    if cat == "transport" and not tags.get("iata"):
        return None
    if cat == "parkings" and (tags.get("parking") in PARKING_EXCLUS or tags.get("parking_space")):
        skipped["stationnement en voirie"] += 1
        return None
    if cat == "parkings" and (tags.get("park_ride") not in (None, "no") or tags.get("parking") == "park_and_ride"):
        label = default = "Parking relais"
    if (tags.get("shop") == "ticket" and tags.get("tickets:public_transport") != "yes" and tags.get("tickets:railway") != "yes"
            and not AGENCE_TRANSPORT.search(" ".join(tags.get(k, "") for k in ("name", "operator", "network", "brand")))):
        return None
    if cat == "titres" and tags.get("vending") == "public_transport_tickets":
        # distributeur : nom de l'exploitant ou du réseau quand il est connu (« Distributeur de titres TPG »)
        qui = tags.get("network") or tags.get("operator") or ""
        default = f"{default} {qui}".strip()[:90]
    name = tags.get("name:fr") or tags.get("name") or default
    if cat == "defibrillateurs":
        # « DAE salle des fêtes », ou le nom du bâtiment qui le porte : « Défibrillateur, salle des fêtes »
        ou = re.sub(r"(?i)^\s*(dae|aed|d[ée]fibrillateur)\b[\s:–-]*", "", tags.get("name:fr") or tags.get("name") or "").strip()
        name = f"Défibrillateur, {ou[:70]}" if ou else default
    if not name:
        skipped["sans nom"] += 1
        return None
    if name == default and cat == "services" and tags.get("addr:city"):
        name = f"{default} de {tags['addr:city']}"
    # centre de formation saisi comme école (« CFA de la Lombardière ») : c'est une formation
    if label == "École, collège, lycée" and re.search(r"\b(CFA|formation)\b", name, re.I):
        label = "Formation"
    return name, cat, label


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("datadir")
    ap.add_argument("--cache", default=".cache")
    args = ap.parse_args()

    with open(os.path.join(args.datadir, "network.json"), encoding="utf-8") as fh:
        net = json.load(fh)
    tenant = net["tenant"]["tenant"]
    # pôles d'arrêt du réseau local ([nom, lat, lon, flux]) : les arrêts des seuls cars Région ou trains,
    # parfois à 50 km (Annecy, Bellegarde), élargiraient l'emprise sans apporter de destinations de proximité
    LOCAL = {"urbain", "tad", "scolaire"}
    kind_of = {f["id"]: f["kind"] for f in net.get("feeds", [])}  # identifiant de flux → type de ligne
    places = [(p[0], p[1], p[2]) for p in net["places"] if LOCAL & {kind_of.get(f, f) for f in p[3]}]
    lats, lons = [p[1] for p in places], [p[2] for p in places]
    m = 0.012
    bbox = f"{min(lats) - m},{min(lons) - m},{max(lats) + m},{max(lons) + m}"

    keys = sorted({k for k, _ in TYPES})
    parts = []
    for k in keys:
        vals = "|".join(sorted(v for kk, v in TYPES if kk == k))
        parts.append(f'nwr["{k}"~"^({vals})$"]({bbox});')
    query = f"[out:json][timeout:240];({''.join(parts)});out center tags;"
    data = overpass(query, os.path.join(args.cache, f"osm-pois-{tenant}.json"))
    log(f"{len(data['elements'])} objets OSM dans l'emprise {bbox}")

    # grille simple pour la distance au plus proche arrêt
    cell = 0.01
    grid = {}
    for i, (_, la, lo) in enumerate(places):
        grid.setdefault((int(la / cell), int(lo / cell)), []).append(i)

    def nearest(la, lo):
        best, bd = None, 1e18
        gi, gj = int(la / cell), int(lo / cell)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for i in grid.get((gi + di, gj + dj), ()):
                    d = haversine(la, lo, places[i][1], places[i][2])
                    if d < bd:
                        best, bd = i, d
        return best, bd

    out, seen = [], {}
    skipped = {"sans nom": 0, "loin du réseau": 0, "privé": 0, "doublon": 0, "stationnement en voirie": 0}
    for el in data["elements"]:
        tags = el.get("tags", {})
        la = el.get("lat", el.get("center", {}).get("lat"))
        lo = el.get("lon", el.get("center", {}).get("lon"))
        if la is None:
            continue
        typ = next((TYPES[(k, tags[k])] for k in keys if (k, tags.get(k)) in TYPES), None)
        if not typ:
            continue
        types = [typ]
        # défibrillateur décrit sur le bâtiment qui l'abrite (mairie, pharmacie) : le lieu, et aussi le défibrillateur
        if tags.get("emergency") == "defibrillator" and typ[0] != "defibrillateurs":
            types.append(TYPES[("emergency", "defibrillator")])
        for cat, label, default in types:
            ligne = lieu_osm(tags, la, lo, cat, label, default, skipped)
            if not ligne:
                continue
            name, cat, label = ligne
            pi, d = nearest(la, lo)
            if pi is None or d > (RAYON_PRATIQUE_M if cat in PRATIQUES else RADIUS_M):
                skipped["loin du réseau"] += 1
                continue
            # même nom, même catégorie, tout près : un seul lieu (point et bâtiment saisis tous les deux). Couches pratiques :
            # quelques dizaines de mètres seulement (deux défibrillateurs voisins sont deux défibrillateurs)
            r = DOUBLON_M.get(cat, 150)
            gi, gj = int(la / 0.002), int(lo / 0.002)
            proches = [q for di in (-1, 0, 1) for dj in (-1, 0, 1) for q in seen.get((name, cat, gi + di, gj + dj), ())]
            if any(haversine(la, lo, q[0], q[1]) < r for q in proches):
                skipped["doublon"] += 1
                continue
            seen.setdefault((name, cat, gi, gj), []).append((la, lo))
            stop_name = places[pi][0]
            commune = stop_name.split(",")[0].strip() if "," in stop_name else (tags.get("addr:city") or "")
            # élément d'origine (« node/123 ») : les corrections des mairies peuvent y renvoyer (notes OpenStreetMap)
            extra = {"o": f"{el['type']}/{el['id']}"} if el.get("type") and el.get("id") else {}
            if tags.get("opening_hours"):
                extra["h"] = tags["opening_hours"][:200]
            if cat != "defibrillateurs" and (tags.get("phone") or tags.get("contact:phone")):
                extra["t"] = (tags.get("phone") or tags.get("contact:phone"))[:40]
            web = tags.get("website") or tags.get("contact:website")
            if web and web.startswith(("http://", "https://")) and cat != "defibrillateurs":
                extra["w"] = web[:200]
            if tags.get("wheelchair") in ("yes", "limited", "no"):
                extra["a"] = tags["wheelchair"]
            if cat in PRATIQUES:
                d = details(cat, tags)
                if d:
                    extra["d"] = d
            out.append([name, cat, label, commune, round(la, 6), round(lo, 6), extra])

    # annuaires publics : un lieu déjà présent dans OSM (même type, tout près) garde son nom et sa position
    # (clés de masquage des mairies, lieux nommés dans les encarts) et reçoit les horaires, le téléphone et le site
    # officiels ; les autres sont ajoutés. Même règle de distance au réseau que pour OSM.
    publics = {"enrichis": 0, "ajoutés": 0, "loin du réseau": 0}
    GENERIQUES = {"ecole", "primaire", "elementaire", "maternelle", "publique", "privee", "groupe", "scolaire", "intercommunale",
                  "mairie", "pharmacie", "college", "lycee", "de", "du", "des", "la", "le", "les", "l", "d", "et", "a", "en", "sur"}

    def sans_accent(s):
        return unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode().lower()

    def mots(s):
        return {m for m in re.findall(r"[a-z0-9]+", sans_accent(s)) if m not in GENERIQUES and len(m) > 1}

    def meme_lieu(nom, label, commune, la, lo, p):
        """Le lieu public est-il ce lieu OSM ? Les adresses officielles sont parfois géolocalisées à plusieurs centaines
        de mètres du bâtiment : au-delà de la proximité immédiate, il faut le même nom ou, pour une mairie, la même commune."""
        d = haversine(la, lo, p[4], p[5])
        meme_commune = not commune or not p[3] or sans_accent(commune) == sans_accent(p[3])
        if label == "Mairie":
            # une mairie par commune : le nom OSM cite la commune (« Mairie de Ferney-Voltaire »)
            return d < 1500 and (bool(commune) and sans_accent(commune) in sans_accent(p[0]) or d < 150)
        if label == "Déchetterie":
            # noms trop variables (« Déchèterie Ornex », « Déchetterie d'Ornex ») : la position suffit, mais pas pour une
            # ressourcerie ou un centre de tri voisins, rangés dans la même catégorie par OpenStreetMap
            return d < 600 and "dech" in sans_accent(p[0])
        a, b = mots(nom) - mots(commune), mots(p[0]) - mots(commune)
        commun = len(a & b) if a and b else 0
        # même nom distinctif : dans la même commune, ou sans ambiguïté (deux mots en commun au moins)
        if commun >= max(1, min(len(a), len(b)) // 2) and d < 1200 and (meme_commune or commun >= 2):
            return True
        return d < (400 if label == "Pharmacie" else 150)
    sources_vues = set()
    publics_liste = lieux_publics(places, args.cache, tenant)
    # commune où tombe chaque fiche officielle : une mairie placée hors de sa commune a une position fausse
    # (« Mairie - Peaugres » géolocalisée dans Annonay) ; ailleurs l'écart peut être réel (service au bord d'une commune)
    try:
        ou = osm_communes([(x[3], x[4]) for x in publics_liste], bbox, args.cache, tenant)
    except Exception as e:
        log(f"limites communales indisponibles ({e}) : position des mairies non contrôlée")
        ou = [None] * len(publics_liste)
    publics["mairie mal placée"] = 0
    for (nom, cat, label, la, lo, extra, src, commune), tombe in zip(publics_liste, ou):
        pi, d = nearest(la, lo)
        if pi is None or d > RADIUS_M:
            publics["loin du réseau"] += 1
            continue
        if label == "Mairie" and commune and tombe and sans_accent(commune) != sans_accent(tombe):
            # la mairie OSM qui cite la commune, où qu'elle soit, reçoit les horaires officiels ; sinon rien plutôt qu'un faux point
            osm = next((p for p in out if p[2] == "Mairie" and sans_accent(commune) in sans_accent(p[0])), None)
            if osm:
                for k in ("h", "t", "w"):
                    if extra.get(k):
                        osm[6][k] = extra[k]
                if extra.get("h"):
                    osm[6]["hs"] = src  # horaires venus de l'annuaire (sans « hs » : OpenStreetMap)
                osm[6]["s"] = osm[6].get("s") or src
                publics["enrichis"] += 1
                sources_vues.add(src)
            publics["mairie mal placée"] += 1
            continue
        proche = min((p for p in out if p[1] == cat and p[2] == label and meme_lieu(nom, label, commune, la, lo, p)),
                     key=lambda p: haversine(la, lo, p[4], p[5]), default=None)
        if proche:
            x = proche[6]
            for k in ("h", "t", "w", "d"):
                # services publics : la fiche officielle fait foi ; ailleurs, elle comble seulement les manques
                if extra.get(k) and (cat == "services" or not x.get(k)):
                    x[k] = extra[k]
                    if k == "h":
                        x["hs"] = src
            x["s"] = x.get("s") or src
            publics["enrichis"] += 1
        else:
            if label == "Pharmacie" and nom == "Pharmacie" and commune:
                nom = f"Pharmacie, {commune}"
            out.append([nom, cat, label, commune, round(la, 6), round(lo, 6), dict(extra, s=src)])
            publics["ajoutés"] += 1
        sources_vues.add(src)
    log("annuaires publics : " + ", ".join(f"{k} {v}" for k, v in publics.items()))

    # commune : limites administratives OSM (l'arrêt le plus proche porte parfois le nom d'un hameau
    # plutôt que celui de la commune) ; à défaut, nom de l'arrêt le plus proche
    try:
        communes = osm_communes([(p[4], p[5]) for p in out], bbox, args.cache, tenant)
        for p, c in zip(out, communes):
            if c:
                p[3] = c
        log(f"communes OSM : {sum(1 for c in communes if c)} / {len(out)}")
    except Exception as e:
        log(f"limites communales indisponibles ({e}) : communes déduites des arrêts")

    # accessibilité déclarée sur acceslibre (entrée, stationnement, toilettes…) : jamais bloquante
    al_source = False
    try:
        etabs = acceslibre.etablissements(set(communes_desservies(places, args.cache)), args.cache, tenant)
        n = acceslibre.rapprocher([p for p in out if p[1] not in PRATIQUES], etabs)
        al_source = n > 0
        log(f"acceslibre : {n} lieux décrits ({len(etabs)} établissements renseignés dans les communes desservies)")
    except Exception as e:
        log(f"acceslibre indisponible ({e}) : lieux sans renseignements d'accessibilité")

    # nom générique (« Crèche », « Salle polyvalente ») ou porté par plusieurs lieux de communes différentes
    # (« École primaire ») : on précise la commune, sauf pour les enseignes (« Lidl » se comprend seul)
    GENERIQUE = {"creche", "micro creche", "halte garderie", "ecole", "ecole primaire", "ecole maternelle", "ecole elementaire",
                 "groupe scolaire", "college", "lycee", "mairie", "bibliotheque", "mediatheque", "salle polyvalente", "salle des fetes",
                 "gymnase", "stade", "piscine", "pharmacie", "poste", "la poste", "bureau de poste", "police municipale",
                 "gendarmerie", "gendarmerie nationale", "dechetterie", "decheterie", "marche", "cimetiere", "maison de sante",
                 "centre medical", "cabinet medical", "salle communale", "foyer rural", "maison des associations"}
    communes_par_nom = {}
    for p in out:
        communes_par_nom.setdefault(p[0], set()).add(p[3])
    precises = 0
    for p in out:
        generique = " ".join(re.findall(r"[a-z0-9]+", sans_accent(p[0]))) in GENERIQUE
        if p[1] in PRATIQUES:
            continue  # « Parking », « Toilettes publiques » : le type et la commune s'affichent déjà sous le nom
        if p[3] and (generique or (p[1] != "commerces" and len(communes_par_nom[p[0]]) > 1)) and sans_accent(p[3]) not in sans_accent(p[0]):
            p[6]["n"] = p[0]  # nom d'origine : clé des lieux masqués par les mairies
            p[0] = f"{p[0]}, {p[3]}"
            precises += 1
    log(f"noms génériques précisés par la commune : {precises}")

    out.sort(key=lambda p: (p[1], p[3], p[0]))
    doc = {
        "version": 1,
        # source des horaires marquée lieu par lieu (« hs ») : sans marque, ils viennent d'OpenStreetMap
        "horaires_sources": True,
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "source": " · ".join(["© contributeurs OpenStreetMap (ODbL)"] + [SOURCES[s] for s in sorted(sources_vues)]
                             + ([acceslibre.SOURCE] if al_source else [])),
        # toutes les catégories : la mairie peut ajouter un lieu d'une catégorie encore vide (tabac qui vend des titres) ;
        # l'application n'affiche dans sa légende que celles qui ont des lieux
        # couches pratiques marquées : l'application les masque par défaut et ne les montre que de près
        "categories": [{"id": k, "label": v[0], "color": v[1], **({"pratique": True} if k in PRATIQUES else {})} for k, v in CATEGORIES.items()],
        "pois": out,
    }
    path = os.path.join(args.datadir, "pois.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    by = {}
    for p in out:
        by[p[1]] = by.get(p[1], 0) + 1
    print(f"[lieux] {tenant} : {len(out)} lieux ({', '.join(f'{k} {v}' for k, v in sorted(by.items()))}) ; "
          f"écartés : {', '.join(f'{k} {v}' for k, v in skipped.items())} → {path} ({os.path.getsize(path) // 1024} Ko)")


if __name__ == "__main__":
    main()
