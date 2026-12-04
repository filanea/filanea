#!/usr/bin/env python3
"""Lieux utiles tirés des annuaires publics (Licence Ouverte), en complément d'OpenStreetMap (build_pois.py).

Sources, interrogées par code INSEE des communes desservies :
  - annuaire de l'administration (Service-Public.fr, DILA) : mairies, CCAS, gendarmerie, France Services, CAF…
    avec adresse, horaires, téléphone et site ;
  - annuaire de l'éducation (ministère de l'Éducation nationale) : écoles, collèges, lycées ;
  - FINESS (ministère de la Santé, via Opendatasoft) : hôpitaux, centres et maisons de santé, EHPAD, pharmacies.
Chaque lieu : (nom, catégorie, type affiché, lat, lon, extra, source). Une source injoignable est ignorée
(cache récent sinon) : les lieux ne bloquent jamais la mise à jour des horaires.
"""
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request

CACHE_DAYS, CACHE_MAX_DAYS = 7, 60
SOURCES = {
    "sp": "Service-Public.fr (DILA, Licence Ouverte)",
    "edu": "Annuaire de l'éducation (Licence Ouverte)",
    "finess": "FINESS, ministère de la Santé (Licence Ouverte)",
}

# type de service de l'annuaire → (catégorie, type affiché) ; les autres types sont ignorés
ANNUAIRE = {
    "mairie": ("services", "Mairie"),
    "mairie_mobile": ("services", "Mairie"),
    # CCAS et point d'accueil numérique : presque toujours dans le bâtiment de la mairie ou de la sous-préfecture (non repris)
    "police_municipale": ("services", "Police, gendarmerie"),
    "gendarmerie": ("services", "Police, gendarmerie"),
    "commissariat_police": ("services", "Police, gendarmerie"),
    "france_services": ("services", "France Services"),
    "caf": ("services", "CAF"),
    "cpam": ("services", "Assurance maladie (CPAM)"),
    "france_travail": ("services", "France Travail"),
    "pole_emploi": ("services", "France Travail"),
    "mission_locale": ("services", "Mission locale"),
    "sip": ("services", "Impôts"),
    "sie": ("services", "Impôts"),
    "tresorerie": ("services", "Trésorerie"),
    "prefecture": ("services", "Préfecture"),
    "sous_pref": ("services", "Sous-préfecture"),
    "point_justice": ("services", "Point justice"),
    "tribunal_judiciaire": ("services", "Tribunal"),
    "pmi": ("sante", "Protection maternelle et infantile"),
    "clic": ("services", "Information des personnes âgées (CLIC)"),
    "epci": ("services", "Communauté de communes, agglomération"),
}
# catégorie FINESS → (catégorie, type affiché)
FINESS = {
    101: ("sante", "Hôpital"), 106: ("sante", "Hôpital"), 355: ("sante", "Hôpital"), 365: ("sante", "Hôpital"),
    124: ("sante", "Clinique, centre de santé"), 603: ("sante", "Maison de santé"),
    500: ("sante", "EHPAD"), 620: ("sante", "Pharmacie"),
}
EDUCATION = {"Ecole": "École, collège, lycée", "Collège": "École, collège, lycée", "Lycée": "École, collège, lycée"}
JOURS = {"Lundi": "Mo", "Mardi": "Tu", "Mercredi": "We", "Jeudi": "Th", "Vendredi": "Fr", "Samedi": "Sa", "Dimanche": "Su"}
PETITS = {"de", "du", "des", "la", "le", "les", "et", "à", "aux", "en", "sur", "sous", "l", "d", "au", "pour"}
# noms FINESS en capitales sans accents : accents des mots les plus courants
ACCENTS = {"sante": "santé", "hopital": "hôpital", "medical": "médical", "medicale": "médicale", "medico": "médico",
           "residence": "résidence", "specialise": "spécialisé", "specialisee": "spécialisée", "gerontologique": "gérontologique",
           "pediatrique": "pédiatrique", "therapeutique": "thérapeutique", "etablissement": "établissement", "personnes agees": "personnes âgées",
           "agees": "âgées", "maternite": "maternité", "hebergement": "hébergement", "dependantes": "dépendantes",
           "cevennes": "Cévennes", "pole": "pôle", "geriatrique": "gériatrique", "eveil": "éveil"}
SIGLES = {"EHPAD", "CCAS", "CAF", "CPAM", "PMI", "SSIAD", "CMP", "CHS", "CH", "CHU", "IME", "ESAT", "MSP", "CLIC", "ADMR", "SIP", "SIE", "SGC"}


def log(msg):
    print(f"[lieux publics] {msg}", file=sys.stderr)


def haversine(a_lat, a_lon, b_lat, b_lon):
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(b_lon - a_lon) / 2) ** 2
    return 12742000 * math.asin(math.sqrt(h))


def telecharge(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "filanea-pipeline/0.1"}), timeout=120) as r:
            return json.loads(r.read())
    except Exception as e:
        # Python installé depuis python.org sans certificats racine (macOS) : repli sur curl
        if "CERTIFICATE_VERIFY_FAILED" not in str(e) or not shutil.which("curl"):
            raise
        out = subprocess.run(["curl", "-fsS", "--retry", "3", "-A", "filanea-pipeline/0.1", url], capture_output=True, check=True, timeout=180).stdout
        return json.loads(out)


def en_cache(path, charger, jours=CACHE_DAYS):
    """Contenu de path s'il a moins de `jours` ; sinon charger(), écrit atomiquement ; en panne, un cache de moins de 60 jours."""
    if os.path.exists(path) and time.time() - os.path.getmtime(path) < jours * 86400:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    try:
        data = charger()
    except Exception as e:
        if os.path.exists(path) and time.time() - os.path.getmtime(path) < CACHE_MAX_DAYS * 86400:
            log(f"{os.path.basename(path)} : source indisponible ({e}), cache ancien")
            with open(path, encoding="utf-8") as fh:
                return json.load(fh)
        raise
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".part", "w", encoding="utf-8") as fh:
        json.dump(data, fh)
    os.replace(path + ".part", path)
    return data


def communes_proches(places, cache, rayon_m=3000):
    """Communes françaises dont le centre est à moins de rayon_m d'un arrêt (API Géo, cache 30 jours).
    Chaque commune : code INSEE, nom, codes postaux, population, centre (lat, lon) et nombre d'arrêts dans le rayon."""
    toutes = en_cache(os.path.join(cache, "geo-communes-v2.json"),
                      lambda: telecharge("https://geo.api.gouv.fr/communes?fields=code,nom,centre,codesPostaux,population&format=json"),
                      jours=30)
    lat0, lat1 = min(p[1] for p in places) - 0.05, max(p[1] for p in places) + 0.05
    lon0, lon1 = min(p[2] for p in places) - 0.07, max(p[2] for p in places) + 0.07
    out = []
    for c in toutes:
        lo, la = (c.get("centre") or {}).get("coordinates", (None, None))
        if la is None or not (lat0 <= la <= lat1 and lon0 <= lo <= lon1):
            continue
        n = sum(1 for p in places if haversine(la, lo, p[1], p[2]) <= rayon_m)
        if n:
            out.append({"code": c["code"], "nom": c["nom"], "cp": c.get("codesPostaux") or [], "population": c.get("population") or 0,
                        "lat": round(la, 5), "lon": round(lo, 5), "arrets": n})
    return out


def communes_desservies(places, cache, rayon_m=3000):
    """Codes INSEE des communes françaises desservies → nom (voir communes_proches)."""
    return {c["code"]: c["nom"] for c in communes_proches(places, cache, rayon_m)}


def ods(base, dataset, where, select, cache_path):
    """Export JSON complet d'un jeu Opendatasoft filtré (codes INSEE par paquets de 40)."""
    def charger():
        rows = []
        for w in where:
            q = urllib.parse.urlencode({"where": w, "select": select})
            rows += telecharge(f"{base}/api/explore/v2.1/catalog/datasets/{dataset}/exports/json?{q}")
        return rows
    return en_cache(cache_path, charger)


def paquets(codes, champ, n=40):
    codes = sorted(codes)
    return [f"{champ} in ({','.join(json.dumps(c) for c in codes[i:i + n])})" for i in range(0, len(codes), n)]


def titre(s):
    """« EHPAD LE CLOS CHEVALIER » → « EHPAD le Clos Chevalier » (noms FINESS en capitales)."""
    mots = re.split(r"(\s+|-|')", s.strip().lower())
    out = []
    for i, m in enumerate(mots):
        if m.upper() in SIGLES:
            out.append(m.upper())
        elif m and m[0].isalpha() and (i == 0 or m not in PETITS):
            out.append(m[0].upper() + m[1:])
        else:
            out.append(m)
    t = "".join(out)
    return re.sub(r"\b(" + "|".join(sorted(ACCENTS, key=len, reverse=True)) + r")\b",
                  lambda m: ACCENTS[m.group(0).lower()] if m.group(0).islower() else ACCENTS[m.group(0).lower()].capitalize(), t, flags=re.I)


def horaires(plages):
    """Plages de l'annuaire → format OpenStreetMap (« Mo-Th 08:30-12:00,14:00-18:00; Fr 08:30-12:00 »)."""
    parts = []
    for p in plages or []:
        d0, d1 = JOURS.get(p.get("nom_jour_debut")), JOURS.get(p.get("nom_jour_fin"))
        if not d0:
            continue
        h = [f"{p[f'valeur_heure_debut_{k}'][:5]}-{p[f'valeur_heure_fin_{k}'][:5]}"
             for k in (1, 2) if p.get(f"valeur_heure_debut_{k}") and p.get(f"valeur_heure_fin_{k}")]
        if h:
            parts.append(f"{d0 if not d1 or d1 == d0 else d0 + '-' + d1} {','.join(h)}")
    return "; ".join(parts)


def _json(v):
    if isinstance(v, str) and v[:1] in "[{":
        try:
            return json.loads(v)
        except ValueError:
            return None
    return v


def annuaire(codes, cache, tenant):
    rows = ods("https://api-lannuaire.service-public.fr", "api-lannuaire-administration", paquets(codes, "code_insee_commune"),
               "nom,pivot,adresse,telephone,site_internet,plage_ouverture,code_insee_commune", os.path.join(cache, f"annuaire-{tenant}.json"))
    out = []
    for r in rows:
        piv = _json(r.get("pivot")) or [{}]
        typ = ANNUAIRE.get(piv[0].get("type_service_local"))
        adr = next((a for a in (_json(r.get("adresse")) or []) if a.get("latitude")), None)
        if not typ or not adr:
            continue
        nom, commune = r["nom"].strip(), codes.get(r.get("code_insee_commune"), "")
        # « Mairie - Ornex » → « Mairie d'Ornex » ; « Brigade de gendarmerie - Gex » → « Brigade de gendarmerie, Gex »
        m = re.match(r"^(.*?)\s+-\s+(.+)$", nom)
        if m and typ[1] == "Mairie":
            c = m.group(2)
            nom = f"Mairie {'d’' if c[:1].lower() in 'aeiouyhéèêâîô' else 'de '}{c}"
        elif m:
            nom = f"{m.group(1)}, {m.group(2)}"
        # « Agence France Travail THOIRY » : mots en capitales (hors sigles) remis en minuscules
        nom = re.sub(r"\b[A-ZÀ-Ý][A-ZÀ-Ý-]{3,}\b", lambda x: x.group(0) if x.group(0) in SIGLES else x.group(0).title(), nom)
        extra = {}
        h = horaires(_json(r.get("plage_ouverture")))
        if h:
            extra["h"] = h[:200]
        tel = next((t.get("valeur") for t in (_json(r.get("telephone")) or []) if t.get("valeur")), None)
        if tel:
            extra["t"] = tel[:40]
        web = next((w.get("valeur") for w in (_json(r.get("site_internet")) or []) if str(w.get("valeur", "")).startswith(("http://", "https://"))), None)
        if web:
            extra["w"] = web[:200]
        out.append((nom, typ[0], typ[1], float(adr["latitude"]), float(adr["longitude"]), extra, "sp", commune))
    return out


def education(codes, cache, tenant):
    rows = ods("https://data.education.gouv.fr", "fr-en-annuaire-education", paquets(codes, "code_commune"),
               "nom_etablissement,type_etablissement,latitude,longitude,telephone,web,etat,nom_commune",
               os.path.join(cache, f"education-{tenant}.json"))
    out = []
    for r in rows:
        if r.get("type_etablissement") not in EDUCATION or r.get("latitude") is None or (r.get("etat") or "OUVERT") != "OUVERT":
            continue
        nom = re.sub(r"^Ecole\b", "École", (r.get("nom_etablissement") or "").strip()).replace("ECOLE", "École")
        # sections internes d'un collège (SEGPA, ULIS…) : pas un lieu à part
        if not nom or re.match(r"(?i)(section d'enseignement|segpa|unité localisée)", nom):
            continue
        if nom.isupper():
            nom = titre(nom)
        # nom générique (« École primaire ») : on précise la commune
        if re.fullmatch(r"(?i)(école|ecole) (primaire|maternelle|élémentaire|elementaire)( publique| privée)?", nom):
            nom = f"{nom} ({r.get('nom_commune') or ''})".replace(" ()", "")
        extra = {}
        if r.get("telephone"):
            extra["t"] = str(r["telephone"])[:40]
        if str(r.get("web") or "").startswith(("http://", "https://")):
            extra["w"] = r["web"][:200]
        out.append((nom, "education", EDUCATION[r["type_etablissement"]], float(r["latitude"]), float(r["longitude"]), extra, "edu", r.get("nom_commune") or ""))
    return out


def finess(codes, cache, tenant):
    rows = ods("https://public.opendatasoft.com", "healthref-france-finess", paquets(codes, "com_code"),
               "rs,rslongue,categetab,telephone,coord,com_name", os.path.join(cache, f"finess-{tenant}.json"))
    out = []
    for r in rows:
        typ = FINESS.get(int(r.get("categetab") or 0))
        co = r.get("coord") or {}
        if not typ or co.get("lat") is None:
            continue
        brut = (r.get("rslongue") or r.get("rs") or "").strip()
        # pharmacies : la raison sociale (« SADRD PHARMAGALT ») n'est pas un nom d'enseigne
        nom = "Pharmacie" if typ[1] == "Pharmacie" else titre(brut)
        # « Etablissement d'hébergement pour personnes âgées dépendantes » : nom générique, on garde le sigle et la commune
        if typ[1] == "EHPAD" and re.match(r"(?i)^(é|e)tablissement d.h(é|e)bergement pour personnes", nom):
            nom = f"EHPAD, {r.get('com_name') or ''}".rstrip(", ")
        if not nom:
            continue
        extra = {"t": str(r["telephone"])[:40]} if r.get("telephone") else {}
        out.append((nom, typ[0], typ[1], float(co["lat"]), float(co["lon"]), extra, "finess", r.get("com_name") or ""))
    return out


def lieux_publics(places, cache, tenant):
    """Tous les lieux des annuaires publics des communes desservies ; [] si l'API Géo est injoignable."""
    try:
        codes = communes_desservies(places, cache)
    except Exception as e:
        log(f"communes indisponibles ({e}) : annuaires publics ignorés")
        return []
    log(f"{len(codes)} communes françaises desservies")
    out = []
    for nom, f in (("annuaire de l'administration", annuaire), ("annuaire de l'éducation", education), ("FINESS", finess)):
        try:
            lieux = f(codes, cache, tenant) if codes else []
            log(f"{nom} : {len(lieux)} lieux")
            out += lieux
        except Exception as e:
            log(f"{nom} indisponible ({e}) : ignoré")
    return out
