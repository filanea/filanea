#!/usr/bin/env python3
"""Agenda d'un territoire sans saisie des mairies : événements des offices de tourisme (DATAtourisme)
et de l'agenda du site de chaque mairie (iCal, API de The Events Calendar, OpenAgenda ou Concrete CMS : voir agenda_sites.py).

Source : export quotidien « fêtes et manifestations » de DATAtourisme publié par ADN Tourisme sur data.gouv.fr
(Licence Ouverte, sans clé). Sont gardés les événements à moins de AGENDA_RAYON_M d'un arrêt du réseau local,
dans les JOURS_HORIZON jours, en écartant les offres permanentes (visites ouvertes toute l'année).
Une seule occurrence par événement : la prochaine (jours consécutifs regroupés). DATAtourisme ne donne pas
les heures : aucune n'est affichée.

Entrée : <datadir>/network.json (et pois.json pour nommer le lieu) ; sortie : <datadir>/agenda.json,
au format des événements des mairies (contenus/<territoire>/evenements.json) avec la source en plus.
En cas d'échec du téléchargement : dernier export en cache, sinon agenda vide (jamais d'erreur bloquante).
Sites des mairies : adresses lues dans <contenus>/<territoire>/sources-agenda.json (publié par l'espace mairie).
Un événement d'office de tourisme déjà présent dans l'agenda du site de la mairie est écarté (le site donne les heures),
de même qu'un événement du site déjà saisi par la mairie dans son espace (même jour, même titre ou même endroit).

Usage : python3 -I pipeline/build_agenda.py public/data/<territoire> --cache .cache [--contenus public/contenus]
"""
import argparse
import csv
import datetime as dt
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
import urllib.request
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import agenda_sites  # noqa: E402

DATASET = "https://www.data.gouv.fr/api/1/datasets/5b598be088ee387c0c353714/"
RESSOURCE = "datatourisme-fma.csv"
SOURCE = "DATAtourisme (ADN Tourisme, Licence Ouverte)"
AGENDA_RAYON_M = 1500
JOURS_HORIZON = 90
DUREE_MAX_JOURS = 31  # au-delà : offre permanente ou saisonnière, pas un événement
CACHE_HEURES = 20
UA = "Filanea/1.0 (information voyageurs ; pipeline de données)"

# classes DATAtourisme → catégories des événements des mairies (mairie/serveur.py, EVT_CATEGORIES)
CATEGORIES = [
    ({"Market", "SaleEvent", "BricABrac", "GarageSale", "FleaMarket", "ChristmasMarket"}, "marche", "Marché et brocante"),
    ({"SportsEvent", "SportsCompetition", "SportsDemonstration"}, "sport", "Sport"),
    ({"WalkingTour", "Rambling", "NatureEvent", "Hike"}, "nature", "Nature et balade"),
    ({"Concert", "ShowEvent", "TheaterEvent", "CulturalEvent", "VisualArtsEvent", "Exhibition", "Conference",
      "ScreeningEvent", "Festival", "DanceEvent", "Reading"}, "culture", "Culture et spectacle"),
    ({"LocalAnimation", "SocialEvent", "TraditionalCelebration", "Carnival", "Parade", "Fair"}, "fete", "Fête et animation"),
]
ENFANTS = re.compile(r"\b(enfants?|jeune public|famille|bébés?|tout-petits|parent-enfant|kids?)\b", re.I)


def log(msg):
    print(f"[agenda] {msg}", file=sys.stderr)


def haversine(a_lat, a_lon, b_lat, b_lon):
    x = math.radians(b_lon - a_lon) * math.cos(math.radians((a_lat + b_lat) / 2))
    y = math.radians(b_lat - a_lat)
    return 6371000 * math.hypot(x, y)


def sans_certificats(e):
    """Python installé depuis python.org sans certificats racine (macOS) : repli sur curl."""
    return "CERTIFICATE_VERIFY_FAILED" in str(e) and shutil.which("curl")


def lire_url(url, data=None, headers=None, timeout=60):
    """Contenu d'une adresse (POST si data), avec repli sur curl."""
    h = {"User-Agent": UA, **(headers or {})}
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=h), timeout=timeout) as r:
            return r.read()
    except Exception as e:
        if not sans_certificats(e):
            raise
        cmd = ["curl", "-fsSL", "--max-time", str(timeout)] + [x for k, v in h.items() for x in ("-H", f"{k}: {v}")]
        return subprocess.run(cmd + (["--data-binary", "@-"] if data else []) + [url], input=data, capture_output=True, check=True).stdout


def telecharge(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    tmp = dest + ".part"
    try:
        with urllib.request.urlopen(req, timeout=300) as r, open(tmp, "wb") as fh:
            while True:
                b = r.read(1 << 20)
                if not b:
                    break
                fh.write(b)
    except Exception as e:
        if not sans_certificats(e):
            raise
        subprocess.run(["curl", "-fsSL", "--retry", "3", "-A", UA, "-o", tmp, url], check=True, timeout=900)
    os.replace(tmp, dest)


def export_csv(cache, ressource=RESSOURCE):
    """Chemin de l'export (téléchargé au plus une fois toutes les CACHE_HEURES heures), None si indisponible."""
    path = os.path.join(cache, ressource)
    if os.path.exists(path) and time.time() - os.path.getmtime(path) < CACHE_HEURES * 3600:
        log(f"cache {path}")
        return path
    try:
        meta = json.loads(lire_url(DATASET))
        url = next(x["url"] for x in meta["resources"] if x["title"] == ressource)
        log(f"téléchargement {url}")
        telecharge(url, path)
        return path
    except Exception as e:
        if os.path.exists(path):
            log(f"export indisponible ({e}) : dernier export en cache utilisé")
            return path
        log(f"export indisponible ({e}) : agenda vide")
        return None


def prochaine(periodes, today):
    """Prochaine occurrence (début, fin) : périodes à venir, jours consécutifs regroupés ; None s'il n'y en a pas."""
    ps = []
    for p in periodes.split("|"):
        a, _, b = p.partition("<->")
        try:
            d0, d1 = dt.date.fromisoformat(a[:10]), dt.date.fromisoformat(b[:10])
        except ValueError:
            continue
        if d1 >= today and d1 >= d0:
            ps.append((d0, d1))
    if not ps:
        return None
    ps.sort()
    d0, d1 = ps[0]
    for a, b in ps[1:]:
        if a <= d1 + dt.timedelta(days=1):
            d1 = max(d1, b)
        else:
            break
    return d0, d1


def lire_json(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def mots(s):
    """Mots distinctifs (sans accents, 4 lettres et plus) : « Médiathèque Le Châtelard » → médiathèque, châtelard."""
    s = unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()
    return [m for m in re.findall(r"[a-z0-9]+", s) if len(m) >= 4 and m not in {"rue", "route", "chemin", "place", "avenue"}]


# DATAtourisme met bout à bout les lignes de l'adresse : « 62 rue de l'Eglise Maison Chez Brice »,
# « Quartier Tine Rodet n°8 07340 CHAMPAGNE Cave Saint Désirat ». On sépare la rue du nom du lieu.
DEBUT_RUE = re.compile(r"^(\d+\s*(bis|ter)?,?\s+)?(rue|allée|allee|chemin|quartier|place|avenue|av\.|route|impasse|boulevard|bd|"
                       r"lieu-dit|lieudit|montée|montee|quai|cours|passage|square|sentier|hameau|lotissement|za|zi|zac)\b", re.I)
MOTS_LIEU = {"salle", "maison", "orangerie", "château", "chateau", "cave", "centre", "église", "eglise", "chapelle", "théâtre",
             "theatre", "médiathèque", "mediatheque", "bibliothèque", "espace", "musée", "musee", "domaine", "halle", "halles",
             "gymnase", "stade", "parc", "ferme", "auberge", "restaurant", "cinéma", "cinema", "foyer", "complexe", "mairie",
             "office", "jardin", "jardins", "abbaye", "temple", "moulin", "grange", "manoir", "base", "camping", "piscine",
             "école", "ecole", "collège", "college", "lycée", "lycee", "pavillon", "relais", "bar", "café", "cafe", "hôtel", "hotel"}
LIAISONS = {"de", "du", "des", "la", "le", "les", "d", "l", "à", "au", "aux", "en", "sur"}


def separer_adresse(adresse, cp="", commune=""):
    """(nom du lieu, rue) à partir d'une adresse DATAtourisme ; nom vide quand rien ne le distingue de la rue.
    Le code postal et la commune répétés en majuscules au milieu (« 07340 CHAMPAGNE ») sont retirés."""
    mots_ = adresse.split()
    propres, k = [], 0
    while k < len(mots_):
        w = mots_[k]
        if re.fullmatch(r"\d{5}", w) and (not cp or w == cp):
            k += 1
            while k < len(mots_) and len(mots_[k]) > 1 and mots_[k].upper() == mots_[k] and any(c.isalpha() for c in mots_[k]):
                k += 1
            continue
        propres.append(w)
        k += 1
    adresse = " ".join(propres)
    if not DEBUT_RUE.match(adresse):
        return "", adresse
    mots_ = adresse.split()
    for i in range(2, len(mots_)):
        w, avant = mots_[i], mots_[i - 1].lower().rstrip("'’")
        # un mot seul (« … Badaboum Théâtre », « Square Jean Moulin ») ne suffit pas à nommer le lieu
        if w[:1].isupper() and w.lower().strip(",") in MOTS_LIEU and avant not in LIAISONS and i < len(mots_) - 1:
            nom = " ".join(mots_[i:])
            return (nom[0] + nom[1:].lower() if nom.isupper() else nom), " ".join(mots_[:i]).rstrip(" ,")
    return "", adresse


def categorie(classes, titre):
    noms = {c.rsplit("#", 1)[-1].rsplit("/", 1)[-1] for c in classes.split("|")}
    if ENFANTS.search(titre):
        return "enfants", "Enfants et familles"
    cat, label = next(((c, l) for ens, c, l in CATEGORIES if noms & ens), ("autre", "Autre"))
    # « Sport » démenti par le titre (« Les échappées culturelles » publiées en SportsEvent), ou pas de classe
    # reconnue : le titre l'emporte s'il désigne une autre catégorie. Les autres classes restent (une « Visite
    # thématique : l'art de cultiver son jardin » est bien culturelle).
    if cat in ("sport", "autre"):
        mot, mot_label = agenda_sites.categorie(titre, "")
        sport = next(m for m, c, _ in agenda_sites.MOTS_CATEGORIES if c == "sport")
        if mot not in ("autre", cat) and not re.search(sport, titre, re.I):
            return mot, mot_label
    return cat, label


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("datadir")
    ap.add_argument("--cache", default=".cache")
    ap.add_argument("--contenus", default="", help="dossier des contenus des mairies (sources-agenda.json, evenements.json)")
    args = ap.parse_args()
    os.makedirs(args.cache, exist_ok=True)

    with open(os.path.join(args.datadir, "network.json"), encoding="utf-8") as fh:
        net = json.load(fh)
    tenant = net["tenant"]["tenant"]
    # arrêts du réseau local seulement (comme pour les lieux utiles)
    kind_of = {f["id"]: f["kind"] for f in net.get("feeds", [])}
    places = [(p[1], p[2]) for p in net["places"] if {"urbain", "tad", "scolaire"} & {kind_of.get(f, f) for f in p[3]}]
    try:
        with open(os.path.join(args.datadir, "pois.json"), encoding="utf-8") as fh:
            lieux = json.load(fh)
        # couches pratiques (parkings, défibrillateurs…) : jamais le lieu d'un événement
        pratiques = {c["id"] for c in lieux.get("categories", []) if c.get("pratique")}
        pois = [p for p in lieux["pois"] if p[1] not in pratiques]
    except (OSError, ValueError, KeyError):
        pois = []

    today = dt.datetime.now(ZoneInfo("Europe/Paris")).date()
    horizon = today + dt.timedelta(days=JOURS_HORIZON)
    evts, ecartes = [], {"passés ou lointains": 0, "permanents": 0, "loin du réseau": 0, "doublons": 0}
    path = export_csv(args.cache)
    if path and places:
        m = AGENDA_RAYON_M / 111000
        la0, la1 = min(p[0] for p in places) - m, max(p[0] for p in places) + m
        lo0, lo1 = min(p[1] for p in places) - 1.5 * m, max(p[1] for p in places) + 1.5 * m
        cell = 0.02
        grid = {}
        for la, lo in places:
            grid.setdefault((int(la / cell), int(lo / cell)), []).append((la, lo))

        def pres_du_reseau(la, lo):
            gi, gj = int(la / cell), int(lo / cell)
            return any(haversine(la, lo, a, b) <= AGENDA_RAYON_M
                       for di in (-1, 0, 1) for dj in (-1, 0, 1) for a, b in grid.get((gi + di, gj + dj), ()))

        vus = set()
        csv.field_size_limit(1 << 24)
        with open(path, encoding="utf-8", newline="") as fh:
            for r in csv.DictReader(fh):
                try:
                    la, lo = float(r["Latitude"]), float(r["Longitude"])
                except (TypeError, ValueError):
                    continue
                if not (la0 <= la <= la1 and lo0 <= lo <= lo1):
                    continue
                if not pres_du_reseau(la, lo):
                    ecartes["loin du réseau"] += 1
                    continue
                occ = prochaine(r.get("Periodes_regroupees") or "", today)
                if not occ or occ[0] > horizon:
                    ecartes["passés ou lointains"] += 1
                    continue
                d0, d1 = occ
                if (d1 - d0).days > DUREE_MAX_JOURS:
                    ecartes["permanents"] += 1
                    continue
                titre = re.sub(r"\s+", " ", (r.get("Nom_du_POI") or "").strip().strip('"«» '))
                if not titre:
                    continue
                cle = (titre.lower(), d0, round(la, 3), round(lo, 3))
                if cle in vus:
                    ecartes["doublons"] += 1
                    continue
                vus.add(cle)
                cp, _, commune = (r.get("Code_postal_et_commune") or "").partition("#")
                adresse = re.sub(r"\s+", " ", (r.get("Adresse_postale") or "").strip())
                nom_lieu, adresse = separer_adresse(adresse, cp, commune)
                # lieu : un lieu utile proche dont le nom figure dans l'adresse (« Médiathèque Le Châtelard »),
                # sinon l'adresse telle quelle (la proximité seule ferait d'une école voisine la salle du marché de Noël)
                adr = set(mots(adresse))
                candidats = []
                for p in pois:
                    d = haversine(la, lo, p[4], p[5])
                    if d > 200:
                        continue
                    w = set(mots(p[6].get("n") or p[0] if len(p) > 6 else p[0])) - set(mots(commune))
                    # « place de la Mairie », « rue de l'Église » : ces mots-là ne désignent pas à eux seuls le lieu
                    commun = w & adr
                    if w and len(commun) * 2 >= len(w) and commun - {"mairie", "eglise", "ecole", "gare", "poste", "marche"}:
                        candidats.append((d, p))
                lieu = nom_lieu or (min(candidats, key=lambda x: x[0])[1][0] if candidats else (adresse or commune))
                lien = next((c for c in (r.get("Contacts_du_POI") or "").split("#") if c.startswith(("http://", "https://"))), "")
                cat, cat_label = categorie(r.get("Categories_de_POI") or "", titre)
                uri = r.get("URI_ID_du_POI") or ""
                evts.append({
                    "id": "dt-" + (uri.rstrip("/").rsplit("/", 1)[-1] or f"{len(evts)}"),
                    "titre": titre[:140], "texte": re.sub(r"\s+", " ", (r.get("Description") or "").strip())[:1500],
                    "cat": cat, "cat_label": cat_label, "debut": d0.isoformat(), "fin": d1.isoformat(),
                    "heure_debut": "", "heure_fin": "",  # DATAtourisme ne donne pas les heures : rien n'est inventé
                    "lieu": lieu[:140], "adresse": " ".join(x for x in (adresse if lieu != adresse else "", cp, commune) if x)[:200],
                    "lat": round(la, 6), "lon": round(lo, 6), "prix": "", "lien": lien[:300], "commune_nom": commune,
                    "source": (r.get("Createur_de_la_donnee") or "").strip()[:120],
                })
    # agendas des sites des mairies : ils priment sur DATAtourisme (heures publiées), et cèdent la place
    # aux événements que la mairie a saisis elle-même dans son espace
    sites, etats = [], []
    sources = agenda_sites.lire_sources(args.contenus, tenant) if args.contenus else []
    if sources:
        centre = net["tenant"].get("center") or [0, 0]
        sites, etats = agenda_sites.evenements_des_sites(sources, args.cache, today, horizon, (centre[1], centre[0]), pois)
        mairie = [e for e in (lire_json(os.path.join(args.contenus, tenant, "evenements.json")) or {}).get("evenements", [])
                  if isinstance(e, dict) and not e.get("source")]
        n = len(sites)
        sites = [e for e in sites if not any(m.get("commune") == e["commune"] and agenda_sites.meme_evenement(m, e) for m in mairie)]
        ecartes["déjà saisis par la mairie"] = n - len(sites)
        n = len(evts)
        evts = [e for e in evts if not any(agenda_sites.meme_evenement(e, s) for s in sites)]
        ecartes["aussi sur le site de la mairie"] = n - len(evts)
    evts += sites
    evts.sort(key=lambda e: (e["debut"], e["titre"]))
    doc = {"version": 1, "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
           "source": SOURCE, "evenements": evts}
    if etats:
        doc["sites"] = etats
    out = os.path.join(args.datadir, "agenda.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    log(f"{tenant} : {len(evts)} événements (dont {len(sites)} des sites des mairies) ; écartés : " + ", ".join(f"{k} {v}" for k, v in ecartes.items()) + f" → {out}")


if __name__ == "__main__":
    main()
