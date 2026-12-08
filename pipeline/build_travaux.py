#!/usr/bin/env python3
"""Travaux et restrictions de circulation d'un territoire sans saisie des mairies.

Sources (données ouvertes, sans clé) :
- DiaLog : base nationale des arrêtés de circulation (ministère chargé des transports, DATEX II 3). Sont gardés les
  arrêtés temporaires (date de fin connue) en cours ou qui commencent dans les JOURS_HORIZON jours, hors simples
  interdictions de stationnement. Mise à jour par les collectivités qui l'utilisent : la couverture dépend d'elles.
- Bison Futé : événements en cours sur le réseau routier national non concédé (DATEX II 2), chantiers et
  restrictions de voies seulement (pas les bouchons ni les accidents, trop fugaces pour une mise à jour quotidienne).

Entrée : <datadir>/network.json (emprise du territoire) et pois.json (commune la plus proche) ;
sortie : <datadir>/travaux.json, au format des travaux des mairies (contenus/<territoire>/travaux.json) avec la source
en plus. Une source indisponible : dernier export en cache, sinon rien de cette source (jamais d'erreur bloquante).

Usage : python3 -I pipeline/build_travaux.py public/data/<territoire> --cache .cache
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_agenda import haversine, telecharge  # noqa: E402

DIALOG_URL = "https://dialog.beta.gouv.fr/api/regulations/datex"
BISON_URL = "http://tipi.bison-fute.gouv.fr/bison-fute-ouvert/publicationsDIR/Evenementiel-DIR/grt/RRN/content.xml"
JOURS_HORIZON = 60
DUREE_MAX_JOURS = 366  # au-delà : réglementation durable, pas des travaux
CACHE_HEURES = {"dialog": 20, "bison": 3}
PARIS = ZoneInfo("Europe/Paris")
XSI = "{http://www.w3.org/2001/XMLSchema-instance}type"
D3 = {"tr": "http://datex2.eu/schema/3/trafficRegulation", "com": "http://datex2.eu/schema/3/common",
      "loc": "http://datex2.eu/schema/3/locationReferencing", "dx": "https://raw.githubusercontent.com/MTES-MCT/dialog/main/docs/spec/datex2"}
D2 = "{http://datex2.eu/schema/2/2_0}"
# gêne : mêmes identifiants que la saisie des mairies (mairie/serveur.py, GENES), libellé propre à la source
FORCE = {"barree": 3, "alternee": 2, "pietons": 1, "genee": 1}


def log(msg):
    print(f"[travaux] {msg}", file=sys.stderr)


def export(cache, nom, url):
    """Chemin du fichier de la source (téléchargé au plus une fois par CACHE_HEURES), None si indisponible."""
    path = os.path.join(cache, f"travaux-{nom}.xml")
    if os.path.exists(path) and time.time() - os.path.getmtime(path) < CACHE_HEURES[nom] * 3600:
        log(f"cache {path}")
        return path
    try:
        log(f"téléchargement {url}")
        telecharge(url, path)
        return path
    except Exception as e:
        if os.path.exists(path):
            log(f"{nom} indisponible ({e}) : dernier export en cache utilisé")
            return path
        log(f"{nom} indisponible ({e}) : rien de cette source")
        return None


def jour(iso):
    """Date locale (Paris) d'un horodatage ISO 8601."""
    try:
        return dt.datetime.fromisoformat(iso.strip().replace("Z", "+00:00")).astimezone(PARIS).date()
    except (ValueError, AttributeError):
        return None


def points(g):
    c = g.get("coordinates")
    if g.get("type") == "GeometryCollection":
        for h in g.get("geometries", []):
            yield from points(h)
    elif c:
        def walk(x):
            if x and isinstance(x[0], (int, float)):
                yield x
            else:
                for y in x:
                    yield from walk(y)
        yield from walk(c)


def court(s, n):
    s = re.sub(r"\s+", " ", s or "").strip()
    return s if len(s) <= n else s[: n - 1].rstrip(" ,;-–") + "…"


def ressemble_a_une_reference(s):
    """« Nice-2019-02513_19-06-2019 », « 2026-253 » : une référence d'arrêté, pas un titre lisible."""
    mots = re.findall(r"[A-Za-zÀ-ÿ]{3,}", s or "")
    return len(mots) < 2 or bool(re.fullmatch(r"[\w./#-]+", (s or "").strip()))


PETITS_MOTS = {"de", "du", "des", "la", "le", "les", "et", "ou", "à", "au", "aux", "en", "dans", "entre", "partie", "comprise", "compris",
               "côté", "pair", "impair", "depuis", "sur", "sens", "hauteur", "droit", "par", "pour", "vers", "niveau", "face", "angle",
               "avec", "sauf", "y", "son", "sa", "ses", "un", "une", "jusqu", "n°", "numéro", "numéros", "l", "d"}
SIGLES = {"rd", "rn", "rm", "rp", "vc", "cd", "pr", "pn", "zi", "za", "zac"}


def casse(s):
    """« RUE DU CARRÉ DU ROI » → « Rue du Carré du Roi » (les arrêtés sont souvent saisis en capitales)."""
    if not s or s != s.upper():
        return s
    mots = re.split(r"(\W+)", s.lower())
    def mot(i, m):
        if any(c.isdigit() for c in m) or m in SIGLES:
            return m.upper()  # références de routes et de points de repère : RD 1005, PR1+315
        return m if (m in PETITS_MOTS and i) or not m.isalpha() else m[:1].upper() + m[1:]
    return "".join(mot(i, m) for i, m in enumerate(mots))


def voie(description):
    """Nom de la voie en tête d'une localisation : « Avenue X dans la partie comprise entre… » → « Avenue X »."""
    return re.split(r",|;|\s(?:dans|entre|du côté|côté|depuis|jusqu|au droit|à hauteur|à la hauteur|au niveau|sur|de la rue|du n°|du numéro|n°)\b|\s(?:au|du|entre le) pr(?=\s*\d)",
                    description, maxsplit=1, flags=re.I)[0].strip(" .-")


def gene_dialog(reg):
    """Gêne d'une réglementation DiaLog : (identifiant, libellé), None pour un simple stationnement interdit."""
    t = reg.find("tr:typeOfRegulation", D3)
    typ = t.get(XSI, "") if t is not None else ""
    # une condition « sauf véhicules de secours » (negate) reste une fermeture ; sans negate, seuls certains véhicules sont visés
    vehicules = any(c.findtext("tr:negate", "", D3).strip() != "true"
                    for c in reg.iterfind(".//tr:conditions[@{http://www.w3.org/2001/XMLSchema-instance}type='VehicleCondition']", D3))
    if typ == "AccessRestriction":
        return ("genee", "Interdit à certains véhicules") if vehicules else ("barree", "Route barrée")
    if typ == "DirectionRestriction":
        return "genee", "Sens de circulation modifié"
    if typ == "RoadOrCarriagewayOrLaneManagement":
        return "genee", "Voies réduites"
    if typ == "SpeedLimit":
        return "genee", "Vitesse limitée"
    if typ == "GeneralInstructionToRoadUsers":
        return "genee", "Circulation réglementée"
    return None  # StandingOrParkingRestriction : pas une gêne pour la circulation


def dialog(path, dans, today, horizon):
    """Arrêtés temporaires DiaLog dans l'emprise : en cours, ou qui commencent avant l'horizon."""
    out, vus = [], 0
    for _, el in ET.iterparse(path):
        if el.tag != "{%s}trafficRegulationOrder" % D3["tr"]:
            continue
        vus += 1
        try:
            debut = jour(el.findtext("tr:validityByOrder/com:validityTimeSpecification/com:overallStartTime", "", D3))
            fin = jour(el.findtext("tr:validityByOrder/com:validityTimeSpecification/com:overallEndTime", "", D3))
            if not debut or not fin or fin < today or debut > horizon or (fin - debut).days > DUREE_MAX_JOURS:
                continue
            genes = [g for g in (gene_dialog(r) for r in el.findall("tr:trafficRegulation", D3)) if g]
            if not genes:
                continue
            pts = []
            for g in el.iter("{%s}geoJsonGeometry" % D3["dx"]):
                try:
                    pts += [p for p in points(json.loads(g.text or "{}")) if dans(p[1], p[0])]
                except ValueError:
                    pass
            if not pts:
                continue
            gene, label = max(genes, key=lambda g: FORCE[g[0]])
            rues = list(dict.fromkeys(casse(x.text.strip()) for x in el.iter("{%s}roadName" % D3["loc"]) if x.text and x.text.strip()))
            lieux = list(dict.fromkeys(casse(court(v.text, 300)) for d in el.iter("{%s}locationDescription" % D3["loc"])
                                       for v in d.iter("{%s}value" % D3["com"]) if v.text and v.text.strip()))
            rues = rues or list(dict.fromkeys(v for v in (voie(x) for x in lieux) if 3 <= len(v) <= 80))
            autorite = el.findtext("tr:issuingAuthority/com:values/com:value", "", D3).strip()
            desc = court(re.sub(r"\(?\s*URL\s*:?\s*https?://\S+\)?|https?://\S+", "", el.findtext("tr:description/com:values/com:value", "", D3)), 600)
            # titre : la voie (la gêne s'affiche à côté) ; la description saisie par la collectivité, souvent une référence
            # ou des notes internes, ne passe dans le texte que si elle ressemble à une phrase
            titre = court(rues[0] if rues else label, 90)
            # « de voirie », « sur réseaux électriques » : motif saisi à la suite d'un « Travaux » implicite
            desc = "Travaux " + desc if re.match(r"(de|des|du|d['’]|sur|sous|pour)\b", desc) else desc
            phrase = desc if desc and not ressemble_a_une_reference(desc) and len(desc.split()) >= 3 else ""
            # localisation précise (« entre la rue X et la rue Y »), quand elle dit plus que le nom de la voie
            lieu = " ; ".join(re.sub(r"\s*;\s*", " ; ", x).rstrip(" .;") for x in lieux[:3]) if any(x not in rues for x in lieux) else ""
            texte = " ".join(x for x in (phrase[:1].upper() + phrase[1:].rstrip(" .") + "." if phrase else "",
                                         f"Lieu : {lieu}." if lieu else "",
                                         f"Voies concernées : {', '.join(rues[:6])}." if len(rues) > 1 else "") if x)
            p = pts[len(pts) // 2]
            out.append({"id": "dl-" + el.get("id", "")[:36], "titre": titre, "texte": court(texte, 600), "gene": gene, "gene_label": label,
                        "debut": debut.isoformat(), "fin": fin.isoformat(),
                        "lat": round(p[1], 6), "lon": round(p[0], 6), "adresse": court(", ".join(rues[:2]), 160),
                        "lien": el.findtext(".//dx:publicUrl", "", D3).strip()[:300],
                        "source": "DiaLog", "source_detail": f"arrêté de circulation{' · ' + autorite if autorite else ''}"})
        finally:
            el.clear()
    log(f"DiaLog : {vus} arrêtés lus, {len(out)} retenus")
    return out


def bison(path, dans, today, horizon):
    """Chantiers et restrictions de voies Bison Futé dans l'emprise (réseau routier national non concédé)."""
    out, vus = [], 0
    for _, el in ET.iterparse(path):
        if el.tag != D2 + "situationRecord":
            continue
        vus += 1
        typ = el.get(XSI, "").split(":")[-1]
        if typ not in ("MaintenanceWorks", "ConstructionWorks", "RoadOrCarriagewayOrLaneManagement"):
            continue
        gestion = el.findtext(f"{D2}roadOrCarriagewayOrLaneManagementType", "")
        if gestion in ("closedPermanentlyForTheWinter", "weightRestrictionInOperation"):
            continue  # fermetures d'hiver et limites de tonnage : pas des travaux
        pts = [(float(la), float(lo)) for la, lo in zip((x.text for x in el.iter(D2 + "latitude")), (x.text for x in el.iter(D2 + "longitude")))
               if la and lo]
        pts = [p for p in pts if dans(*p)]
        if not pts:
            continue
        debut = jour(el.findtext(f".//{D2}overallStartTime", "")) or today
        fin = jour(el.findtext(f".//{D2}overallEndTime", ""))
        if not fin or fin < today or debut > horizon:  # sans date de fin publiée : pas de fin inventée
            continue
        gene, label = {"roadClosed": ("barree", "Route barrée"), "singleAlternateLineTraffic": ("alternee", "Circulation alternée"),
                       "contraflow": ("genee", "Circulation basculée")}.get(gestion, ("genee", "Voies réduites" if gestion else "Travaux"))
        route = re.sub(r"^([A-Z]+)0+(?=\d)", r"\1", next((x.text.strip() for x in el.iter(D2 + "roadNumber") if x.text and x.text.strip()), ""))  # N0100 → N100
        commentaire = court(" ".join(v.text for c in el.iter(D2 + "generalPublicComment") for v in c.iter(D2 + "value") if v.text), 600)
        ident = re.sub(r"[^A-Za-z0-9_-]", "-", el.get("id", ""))[:37]
        out.append({"id": "bf-" + ident, "titre": route or "Route nationale",
                    "texte": commentaire, "gene": gene, "gene_label": label,
                    "debut": debut.isoformat(), "fin": fin.isoformat(),
                    "lat": round(pts[0][0], 6), "lon": round(pts[0][1], 6), "adresse": route, "lien": "https://www.bison-fute.gouv.fr/",
                    "source": "Bison Futé", "source_detail": "réseau routier national"})
        el.clear()
    log(f"Bison Futé : {vus} événements lus, {len(out)} retenus")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("datadir")
    ap.add_argument("--cache", default=".cache")
    args = ap.parse_args()
    os.makedirs(args.cache, exist_ok=True)
    with open(os.path.join(args.datadir, "network.json"), encoding="utf-8") as fh:
        net = json.load(fh)
    tenant = net["tenant"]["tenant"]
    x0, y0, x1, y1 = net["tenant"].get("bbox") or net["bbox"]
    dans = lambda la, lo: y0 <= la <= y1 and x0 <= lo <= x1  # noqa: E731
    try:
        with open(os.path.join(args.datadir, "pois.json"), encoding="utf-8") as fh:
            pois = [(p[4], p[5], p[3]) for p in json.load(fh)["pois"] if p[3]]
    except (OSError, ValueError, KeyError):
        pois = []

    today = dt.datetime.now(PARIS).date()
    horizon = today + dt.timedelta(days=JOURS_HORIZON)
    travaux = []
    for nom, url, lire in (("dialog", DIALOG_URL, dialog), ("bison", BISON_URL, bison)):
        path = export(args.cache, nom, url)
        if path:
            try:
                travaux += lire(path, dans, today, horizon)
            except ET.ParseError as e:
                log(f"{nom} illisible ({e}) : rien de cette source")
    # commune : celle du lieu utile le plus proche (la mairie ne voit que les travaux de sa commune)
    for t in travaux:
        if pois:
            la, lo, c = min(pois, key=lambda p: haversine(t["lat"], t["lon"], p[0], p[1]))
            t["commune_nom"] = c
    travaux.sort(key=lambda t: (t["debut"], t["titre"]))
    doc = {"version": 1, "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
           "source": "DiaLog (arrêtés de circulation) et Bison Futé (réseau national), Licence Ouverte", "travaux": travaux}
    out = os.path.join(args.datadir, "travaux.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    log(f"{tenant} : {len(travaux)} travaux → {out}")


if __name__ == "__main__":
    main()
