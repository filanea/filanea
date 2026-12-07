#!/usr/bin/env python3
"""Balades d'un territoire sans saisie des mairies : offices de tourisme (DATAtourisme) et itinéraires balisés d'OpenStreetMap.

Sources, toutes publiques et sans clé :
- DATAtourisme (ADN Tourisme, Licence Ouverte), export quotidien des itinéraires : nom, description, lien et point
  de départ, mais pas le tracé ;
- OpenStreetMap (ODbL) : relations « route » de randonnée, de promenade et de vélo, avec leur tracé complet ;
- altitudes de l'IGN (Géoplateforme) pour le profil, la montée et la descente, quand le service répond.

Une balade d'office de tourisme reçoit le tracé de l'itinéraire OSM de même nom qui passe près de son départ.
Sans correspondance, elle reste un simple point de départ (« Aller au départ ») : aucun tracé n'est inventé.
Les itinéraires OSM sans équivalent touristique s'ajoutent ; les très longs (GR, véloroutes) sont réduits à leur
tronçon local. On ne garde que ce qui passe près d'un arrêt du réseau local.

Entrée : <datadir>/network.json ; sortie : <datadir>/balades.json, au format des parcours des mairies
(contenus/<territoire>/parcours.json) avec la source en plus. Jamais d'erreur bloquante : en cas de panne,
derniers fichiers en cache, sinon ce qui a pu être construit.

Usage : python3 -I pipeline/build_balades.py public/data/<territoire> --cache .cache
"""
import argparse
import csv
import datetime as dt
import hashlib
import json
import math
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_agenda import export_csv, haversine, lire_url, mots  # noqa: E402
from build_pois import osm_communes, overpass  # noqa: E402

RESSOURCE = "datatourisme-tour.csv"
RAYON_DEPART_M = 2000      # départ d'une balade touristique : à moins de 2 km d'un arrêt local
RAYON_TRACE_M = 800        # itinéraire OSM : passe à moins de 800 m d'un arrêt local
APPARIEMENT_M = 1000       # départ touristique à moins de 1 km du tracé OSM de même nom
LONG_M = 40000             # au-delà : grand itinéraire, réduit à son tronçon local
TRONCON_MIN_M = 2000
TRONCON_PIED_MAX_M = 20000  # au-delà, un tronçon de GR à pied n'est plus une balade
LONGUEUR_MAX_PROFIL_M = 60000
SIMPLIFICATION_M = 6
USAGE_OSM = {"hiking": "pied", "foot": "pied", "walking": "pied", "bicycle": "velo", "mtb": "velo"}
VELO = re.compile(r"\b(vtt|vttae|v[ée]lo|cyclo\w*|vae|gravel|cyclable)\b", re.I)
# hors sujet pour une balade depuis le bus : neige, cheval, eau, véhicules à moteur
ECARTE = re.compile(r"\b(raquettes?|ski|skating|[ée]questres?|cheval|chevaux|cano[ëe]|kayak|paddle|moto|quad|4x4|via ferrata|voiture|automobile)\b", re.I)
GENERIQUES = {"circuit", "sentier", "boucle", "balade", "rando", "randonnee", "parcours", "promenade", "chemin", "tour",
              "decouverte", "itineraire", "pedestre", "vttae", "velo", "petit", "grand", "boucles", "sentiers", "circuits"}
ALTIMETRIE = "https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json"
UA = "Filanea/1.0 (information voyageurs ; pipeline de données)"


def log(msg):
    print(f"[balades] {msg}", file=sys.stderr)


def longueur(cs):
    return sum(haversine(a[1], a[0], b[1], b[0]) for a, b in zip(cs, cs[1:]))


def simplifie(cs, tol=SIMPLIFICATION_M):
    """Douglas-Peucker en mètres (projection locale) : quelques centaines de points au lieu de milliers."""
    if len(cs) < 3:
        return cs
    lat0 = math.radians(cs[0][1])
    xy = [(math.radians(x) * math.cos(lat0) * 6371000, math.radians(y) * 6371000) for x, y in cs]
    garde = [False] * len(cs)
    garde[0] = garde[-1] = True
    pile = [(0, len(cs) - 1)]
    while pile:
        i, j = pile.pop()
        (ax, ay), (bx, by) = xy[i], xy[j]
        dx, dy = bx - ax, by - ay
        n = math.hypot(dx, dy) or 1e-9
        k, dmax = -1, tol
        for m in range(i + 1, j):
            px, py = xy[m]
            d = abs(dy * (px - ax) - dx * (py - ay)) / n if n > 1e-6 else math.hypot(px - ax, py - ay)
            if d > dmax:
                k, dmax = m, d
        if k >= 0:
            garde[k] = True
            pile += [(i, k), (k, j)]
    return [c for c, g in zip(cs, garde) if g]


def enchaine(segments, tol=60):
    """Relie les chemins d'une relation bout à bout (sens retourné si besoin) ; renvoie la plus longue chaîne."""
    reste = [s for s in segments if len(s) >= 2]
    chaines = []
    while reste:
        ch = list(reste.pop(0))
        progres = True
        while progres and reste:
            progres = False
            best = None
            for k, s in enumerate(reste):
                for bout, inv, d in ((ch[-1], False, haversine(ch[-1][1], ch[-1][0], s[0][1], s[0][0])),
                                     (ch[-1], True, haversine(ch[-1][1], ch[-1][0], s[-1][1], s[-1][0]))):
                    if d <= tol and (best is None or d < best[0]):
                        best = (d, k, inv, "fin")
                for d, inv in ((haversine(ch[0][1], ch[0][0], s[-1][1], s[-1][0]), False),
                               (haversine(ch[0][1], ch[0][0], s[0][1], s[0][0]), True)):
                    if d <= tol and (best is None or d < best[0]):
                        best = (d, k, inv, "debut")
            if best:
                _, k, inv, cote = best
                s = reste.pop(k)
                s = s[::-1] if inv else s
                ch = ch + s[1:] if cote == "fin" else s[:-1] + ch
                progres = True
        chaines.append(ch)
    return max(chaines, key=longueur) if chaines else []


def troncon_local(cs, dedans):
    """Plus longue portion continue dont les points sont dans l'emprise du réseau."""
    best, cur = [], []
    for c in cs:
        if dedans(c):
            cur.append(c)
        else:
            if longueur(cur) > longueur(best):
                best = cur
            cur = []
    return cur if longueur(cur) > longueur(best) else best


def forme(cs):
    return "boucle" if haversine(cs[0][1], cs[0][0], cs[-1][1], cs[-1][0]) < 200 else "simple"


ALTI_EN_PANNE = []  # après un échec, plus d'appel à l'IGN pendant cette construction


def profil_altitude(coords, cache):
    """Profil [[mètres depuis le départ, altitude], …], montée et descente (même calcul que l'espace mairie),
    mis en cache par tracé : le service de l'IGN n'est appelé que pour un tracé nouveau ou modifié."""
    cle = hashlib.sha1(json.dumps(coords).encode()).hexdigest()[:16]
    if cle in cache:
        return cache[cle]
    cumul = [0.0]
    for a, b in zip(coords, coords[1:]):
        cumul.append(cumul[-1] + haversine(a[1], a[0], b[1], b[0]))
    total = cumul[-1]
    if total < 50 or total > LONGUEUR_MAX_PROFIL_M or ALTI_EN_PANNE:
        return None
    pas = max(25.0, total / 149)
    points, j, d = [], 0, 0.0
    while d <= total + 0.1:
        while j < len(coords) - 2 and cumul[j + 1] < d:
            j += 1
        t = 0 if cumul[j + 1] == cumul[j] else min(1, max(0, (d - cumul[j]) / (cumul[j + 1] - cumul[j])))
        a, b = coords[j], coords[j + 1]
        points.append((d, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
        d += pas
    if points[-1][0] < total - 1:
        points.append((total, *coords[-1]))
    corps = json.dumps({"lon": "|".join(f"{x:.6f}" for _, x, _ in points), "lat": "|".join(f"{y:.6f}" for _, _, y in points),
                        "resource": "ign_rge_alti_wld", "zonly": "true", "delimiter": "|"}).encode()
    try:
        z = json.loads(lire_url(ALTIMETRIE, data=corps, headers={"Content-Type": "application/json"}, timeout=30))["elevations"]
        if len(z) != len(points) or any(not isinstance(v, (int, float)) or v < -100 or v > 5000 for v in z):
            raise ValueError("altitudes incohérentes")
    except Exception as e:  # noqa: BLE001 — le profil est un plus, jamais bloquant
        log(f"altitudes indisponibles ({e}) : balades sans profil")
        ALTI_EN_PANNE.append(1)
        return None
    montee = descente = 0.0
    ref = z[0]
    for v in z[1:]:
        if v - ref >= 3:
            montee, ref = montee + v - ref, v
        elif ref - v >= 3:
            descente, ref = descente + ref - v, v
    res = {"profil": [[round(d), round(v, 1)] for (d, _, _), v in zip(points, z)], "montee": round(montee), "descente": round(descente)}
    cache[cle] = res
    return res


def distinctifs(nom):
    return set(mots(nom)) - GENERIQUES


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("datadir")
    ap.add_argument("--cache", default=".cache")
    args = ap.parse_args()
    os.makedirs(args.cache, exist_ok=True)

    with open(os.path.join(args.datadir, "network.json"), encoding="utf-8") as fh:
        net = json.load(fh)
    tenant = net["tenant"]["tenant"]
    kind_of = {f["id"]: f["kind"] for f in net.get("feeds", [])}
    places = [(p[1], p[2]) for p in net["places"] if {"urbain", "tad", "scolaire"} & {kind_of.get(f, f) for f in p[3]}]
    if not places:
        log(f"{tenant} : aucun arrêt local, rien à construire")
        return
    m = RAYON_DEPART_M / 111000
    la0, la1 = min(p[0] for p in places) - m, max(p[0] for p in places) + m
    lo0, lo1 = min(p[1] for p in places) - 1.5 * m, max(p[1] for p in places) + 1.5 * m
    cell = 0.02
    grid = {}
    for la, lo in places:
        grid.setdefault((int(la / cell), int(lo / cell)), []).append((la, lo))

    def pres(la, lo, r):
        gi, gj = int(la / cell), int(lo / cell)
        return any(haversine(la, lo, a, b) <= r for di in (-1, 0, 1) for dj in (-1, 0, 1) for a, b in grid.get((gi + di, gj + dj), ()))

    def dans_emprise(c):
        return la0 <= c[1] <= la1 and lo0 <= c[0] <= lo1

    # --- itinéraires OpenStreetMap ---
    osm = []
    try:
        bbox = f"{la0},{lo0},{la1},{lo1}"
        data = overpass(f'[out:json][timeout:240];rel[type=route][route~"^(hiking|foot|walking|bicycle|mtb)$"]({bbox});out geom;',
                        os.path.join(args.cache, f"osm-balades-{tenant}.json"))
        elements = data["elements"]
    except Exception as e:  # noqa: BLE001 — jamais bloquant : sans OSM, les balades restent des points de départ
        log(f"OpenStreetMap indisponible ({e}) : balades sans tracé")
        elements = []
    ecartes = {"sans nom": 0, "loin du réseau": 0, "trop court": 0, "grand itinéraire à pied": 0, "variante": 0}
    for rel in elements:
        t = rel.get("tags", {})
        nom = (t.get("name") or "").strip()
        if not nom:
            ecartes["sans nom"] += 1
            continue
        segs = [[(round(g["lon"], 6), round(g["lat"], 6)) for g in mb["geometry"]] for mb in rel.get("members", [])
                if mb.get("type") == "way" and mb.get("geometry") and mb.get("role", "") in ("", "main", "forward", "backward")]
        cs = enchaine(segs)
        local = False
        if longueur(cs) > LONG_M and not all(dans_emprise(c) for c in cs):
            cs = troncon_local(cs, dans_emprise)
            local = True
        if longueur(cs) < (TRONCON_MIN_M if local else 1500):
            ecartes["trop court"] += 1
            continue
        if local and USAGE_OSM[t["route"]] == "pied" and longueur(cs) > TRONCON_PIED_MAX_M:
            ecartes["grand itinéraire à pied"] += 1
            continue
        if not any(pres(c[1], c[0], RAYON_TRACE_M) for c in cs[::5] + [cs[-1]]):
            ecartes["loin du réseau"] += 1
            continue
        cs = simplifie(cs)
        osm.append({"id": f"osm-{rel['id']}", "nom": nom + (" (tronçon local)" if local else ""), "nom_osm": nom, "coords": cs,
                    "usage": USAGE_OSM[t["route"]], "texte": (t.get("description") or "").strip()[:600], "local": local})
    # variantes de même nom (« Via Fluvia », « Via Fluvia (traversée temporaire …) ») : la plus longue seulement
    base = lambda o: (re.sub(r"\s*\(.*?\)\s*", " ", o["nom_osm"]).strip().lower(), o["usage"])
    plus_longue = {}
    for o in osm:
        k = base(o)
        if k not in plus_longue or longueur(o["coords"]) > longueur(plus_longue[k]["coords"]):
            plus_longue[k] = o
    ecartes["variante"] = len(osm) - len(plus_longue)
    osm = list(plus_longue.values())
    log(f"OpenStreetMap : {len(osm)} itinéraires ; écartés : " + ", ".join(f"{k} {v}" for k, v in ecartes.items()))

    # --- balades des offices de tourisme ---
    tourisme = []
    path = export_csv(args.cache, RESSOURCE)
    if path:
        vus = set()
        csv.field_size_limit(1 << 24)
        with open(path, encoding="utf-8", newline="") as fh:
            for r in csv.DictReader(fh):
                try:
                    la, lo = float(r["Latitude"]), float(r["Longitude"])
                except (TypeError, ValueError):
                    continue
                if not (la0 <= la <= la1 and lo0 <= lo <= lo1) or not pres(la, lo, RAYON_DEPART_M):
                    continue
                nom = re.sub(r"\s+", " ", (r.get("Nom_du_POI") or "").strip().strip('"«» '))
                texte = re.sub(r"\s+", " ", (r.get("Description") or "").strip())
                if not nom or ECARTE.search(nom) or ECARTE.search(texte[:300]):
                    continue
                cle = (nom.lower(), round(la, 3), round(lo, 3))
                if cle in vus:
                    continue
                vus.add(cle)
                _, _, commune = (r.get("Code_postal_et_commune") or "").partition("#")
                lien = next((c for c in (r.get("Contacts_du_POI") or "").split("#") if c.startswith(("http://", "https://"))), "")
                uri = (r.get("URI_ID_du_POI") or "").rstrip("/").rsplit("/", 1)[-1]
                tourisme.append({"id": f"dt-{uri or len(tourisme)}", "nom": nom[:120], "texte": texte[:1500], "lat": la, "lon": lo,
                                 "usage": "velo" if VELO.search(nom) else "pied", "commune_nom": commune, "lien": lien[:300],
                                 "source": (r.get("Createur_de_la_donnee") or "").strip()[:120]})

    # --- appariement : même usage, nom en commun, départ près du tracé ---
    pris = set()
    for b in tourisme:
        w = distinctifs(b["nom"]) - distinctifs(b["commune_nom"])
        best = None
        for o in osm:
            if o["id"] in pris or o["usage"] != b["usage"] or o["local"]:
                continue
            wo = distinctifs(o["nom_osm"])
            commun = w & wo
            if not commun or len(commun) * 2 < len(w):
                continue
            d = min(haversine(b["lat"], b["lon"], c[1], c[0]) for c in o["coords"])
            if d <= APPARIEMENT_M and (best is None or (len(commun), -d) > best[0]):
                best = ((len(commun), -d), o)
        b["osm"] = best[1] if best else None
        if best:
            pris.add(best[1]["id"])

    # --- assemblage ---
    alt_path = os.path.join(args.cache, f"altitudes-balades-{tenant}.json")
    try:
        with open(alt_path, encoding="utf-8") as fh:
            alt = json.load(fh)
    except (OSError, ValueError):
        alt = {}
    alt_utilises = {}

    def avec_trace(base, cs):
        cs = [[round(x, 5), round(y, 5)] for x, y in cs]
        p = {**base, "metres": round(longueur(cs)), "forme": forme(cs), "coords": cs}
        pr = profil_altitude(cs, alt)
        if pr:
            alt_utilises[hashlib.sha1(json.dumps(cs).encode()).hexdigest()[:16]] = pr
            p.update(pr)
        return p

    balades = []
    for b in tourisme:
        base = {"id": b["id"], "nom": b["nom"], "texte": b["texte"], "usage": b["usage"], "commune_nom": b["commune_nom"],
                "lien": b["lien"], "source": b["source"]}
        if b["osm"]:
            balades.append(avec_trace(base, b["osm"]["coords"]))
        else:  # pas de tracé connu : point de départ seul
            balades.append({**base, "metres": 0, "forme": "simple", "coords": [[round(b["lon"], 5), round(b["lat"], 5)]], "trace": False})
    for o in osm:
        if o["id"] not in pris:
            balades.append(avec_trace({"id": o["id"], "nom": o["nom"], "texte": o["texte"], "usage": o["usage"], "source": "OpenStreetMap"}, o["coords"]))
    # commune du point de départ des itinéraires OpenStreetMap (limites administratives, comme pour les lieux) :
    # c'est cette mairie qui peut masquer ou mettre en avant la balade dans son espace
    sans = [b for b in balades if not b.get("commune_nom")]
    if sans:
        try:
            for b, c in zip(sans, osm_communes([(b["coords"][0][1], b["coords"][0][0]) for b in sans], bbox, args.cache, tenant)):
                if c:
                    b["commune_nom"] = c
        except Exception as e:  # noqa: BLE001 : sans limites communales, la balade reste sans commune
            log(f"communes des itinéraires OSM indisponibles ({e})")
    balades.sort(key=lambda p: (p.get("trace") is False, p["nom"].lower()))

    with open(alt_path + ".part", "w", encoding="utf-8") as fh:
        json.dump(alt_utilises, fh)
    os.replace(alt_path + ".part", alt_path)
    doc = {"version": 1, "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
           "source": "DATAtourisme (ADN Tourisme, Licence Ouverte) ; © contributeurs OpenStreetMap (ODbL) ; altitudes IGN",
           "parcours": balades}
    out = os.path.join(args.datadir, "balades.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    avec = sum(1 for b in tourisme if b["osm"])
    log(f"{tenant} : {len(balades)} balades (offices de tourisme {len(tourisme)} dont {avec} avec tracé, "
        f"itinéraires OSM seuls {len(osm) - len(pris)}) → {out} ({os.path.getsize(out) // 1024} Ko)")


if __name__ == "__main__":
    main()
