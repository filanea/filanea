#!/usr/bin/env python3
"""Espace mairie de Filanea : messages d'info trafic, lieux utiles, statistiques de l'encart.

Petit serveur HTTP sans dépendance (bibliothèque standard), derrière nginx (`/api/mairie/…`).
- Connexion sans mot de passe : la mairie saisit son adresse, reçoit un lien valable 15 minutes
  (une seule utilisation), qui ouvre une session de 30 jours (cookie HttpOnly, Secure, SameSite=Strict).
- Comptes autorisés : fichier `comptes.json` (géré par l'éditeur, voir deploy/mairie-compte.sh).
- Ce que publie la mairie est écrit en fichiers statiques (`contenus/<territoire>/messages.json`,
  `lieux.json`, `parcours.json`, `evenements.json`) lus par l'application et l'encart : le serveur
  n'est jamais sur le chemin des voyageurs.

Configuration (variables d'environnement) :
  ESPACE_DIR    données de l'espace (espace.db, comptes.json)        [défaut : ./espace]
  CONTENUS_DIR  fichiers publiés pour l'application et l'encart       [défaut : ./contenus]
  DONNEES_DIR   données en ligne (<territoire>/network.json, pois.json, widget-<commune>.json)
  ENCARTS_FILE  registre des communes (pipeline/encarts.json)
  USAGE_LOG     journal de mesure d'usage nginx (usage.log)
  ORIGIN        adresse publique, ex. https://carte.filanea.fr (liens envoyés, contrôle des requêtes)
  MAIL          « msmtp » (relais du VPS), « smtp » (développement : Mailpit, SMTP_HOST/SMTP_PORT, défaut localhost:1025)
                ou « console » (le lien s'affiche dans le terminal). En « smtp », si le serveur ne répond pas, le lien s'affiche aussi.
  BRAND_FILE    nom et contact du service (brand.json, relu à chaque envoi)   [défaut : ../brand.json]
  PORT          port d'écoute (défaut 8090)
  APPLI_PUBLIQUE  « 1 » quand l'application est ouverte à tous (publié dans contenus/communes.json)   [défaut : 0]

Usage : python3 -I mairie/serveur.py
"""
import base64
import collections
import datetime as dt
import hashlib
import io
import html
import ipaddress
import json
import math
import os
import re
import secrets
import socket
import smtplib
import sqlite3
import subprocess
import sys
import threading
import time
import unicodedata
import zipfile
import urllib.error
import urllib.parse
import urllib.request
from email.headerregistry import Address
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
ESPACE_DIR = os.environ.get("ESPACE_DIR", os.path.join(HERE, "espace"))
CONTENUS_DIR = os.environ.get("CONTENUS_DIR", os.path.join(HERE, "contenus"))
DONNEES_DIR = os.environ.get("DONNEES_DIR", os.path.join(HERE, "..", "public", "data"))
ENCARTS_FILE = os.environ.get("ENCARTS_FILE", os.path.join(HERE, "..", "pipeline", "encarts.json"))
# intercommunalités clientes : registre versionné ; communes qu'elles ont activées elles-mêmes : fichier du serveur
AGGLOS_FILE = os.environ.get("AGGLOS_FILE", os.path.join(HERE, "..", "pipeline", "agglos.json"))
USAGE_LOG = os.environ.get("USAGE_LOG", "")
ORIGIN = os.environ.get("ORIGIN", "http://localhost:5199").rstrip("/")
MAIL = os.environ.get("MAIL", "console")
# adresse d'expédition (msmtp) : du même domaine que les liens envoyés, sinon des messageries écartent les e-mails
MAIL_FROM = os.environ.get("MAIL_FROM", "")
SMTP_HOST = os.environ.get("SMTP_HOST", "localhost")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "1025"))
BRAND_FILE = os.environ.get("BRAND_FILE", os.path.join(HERE, "..", "brand.json"))
PORT = int(os.environ.get("PORT", "8090"))
APPLI_PUBLIQUE = os.environ.get("APPLI_PUBLIQUE") == "1"
# notes OpenStreetMap (étape M6) : adresse de l'API (vide = envoi désactivé, par exemple en développement) ;
# jeton OAuth 2 facultatif du compte Filanea (sans lui, les notes sont anonymes)
OSM_API = os.environ.get("OSM_API", "").rstrip("/")
OSM_JETON = os.environ.get("OSM_JETON", "")

PARIS = ZoneInfo("Europe/Paris")
JETON_MIN = 15
SESSION_JOURS = 30
COOKIE = "maillage_mairie"
MAX_CORPS = 64 * 1024
CATEGORIES = {"services", "education", "sante", "commerces", "loisirs", "dechets", "transport", "titres",
              # couches pratiques (pipeline/build_pois.py, PRATIQUES)
              "defibrillateurs", "toilettes", "parkings", "velos", "recharge", "jeux", "apport"}
LOCK = threading.Lock()


def log(*a):
    print(f"[{dt.datetime.now(PARIS):%Y-%m-%d %H:%M:%S}]", *a, file=sys.stderr, flush=True)


def h(s):
    return hashlib.sha256(s.encode()).hexdigest()


def today():
    return dt.datetime.now(PARIS).date()


# ------------------------------------------------------------------ stockage

def db():
    c = sqlite3.connect(os.path.join(ESPACE_DIR, "espace.db"), timeout=10)
    c.row_factory = sqlite3.Row
    return c


def init_db():
    os.makedirs(ESPACE_DIR, exist_ok=True)
    os.makedirs(CONTENUS_DIR, exist_ok=True)
    with db() as c:
        c.executescript("""
          CREATE TABLE IF NOT EXISTS jetons (hash TEXT PRIMARY KEY, email TEXT, expire INTEGER, utilise INTEGER DEFAULT 0);
          CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, email TEXT, expire INTEGER);
          CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, commune TEXT, data TEXT, cree TEXT, modifie TEXT, auteur TEXT);
          CREATE TABLE IF NOT EXISTS lieux (id TEXT PRIMARY KEY, commune TEXT, data TEXT, cree TEXT, modifie TEXT, auteur TEXT);
          CREATE TABLE IF NOT EXISTS parcours (id TEXT PRIMARY KEY, commune TEXT, data TEXT, cree TEXT, modifie TEXT, auteur TEXT);
          CREATE TABLE IF NOT EXISTS evenements (id TEXT PRIMARY KEY, commune TEXT, data TEXT, cree TEXT, modifie TEXT, auteur TEXT);
          CREATE TABLE IF NOT EXISTS travaux (id TEXT PRIMARY KEY, commune TEXT, data TEXT, cree TEXT, modifie TEXT, auteur TEXT);
          CREATE TABLE IF NOT EXISTS marches (id TEXT PRIMARY KEY, commune TEXT, data TEXT, cree TEXT, modifie TEXT, auteur TEXT);
          CREATE TABLE IF NOT EXISTS couches (id TEXT PRIMARY KEY, commune TEXT, data TEXT, cree TEXT, modifie TEXT, auteur TEXT);
          CREATE TABLE IF NOT EXISTS masques (commune TEXT, cle TEXT, PRIMARY KEY (commune, cle));
          CREATE TABLE IF NOT EXISTS corrections (commune TEXT, cle TEXT, data TEXT, modifie TEXT, auteur TEXT, PRIMARY KEY (commune, cle));
          CREATE TABLE IF NOT EXISTS choix_imports (commune TEXT, type TEXT, id TEXT, choix TEXT, modifie TEXT, auteur TEXT, PRIMARY KEY (commune, type, id));
          CREATE TABLE IF NOT EXISTS signalements (ts TEXT, commune TEXT, type TEXT, id TEXT, titre TEXT, source TEXT, texte TEXT, email TEXT);
          CREATE TABLE IF NOT EXISTS journal (ts TEXT, email TEXT, action TEXT, details TEXT);
          CREATE TABLE IF NOT EXISTS identites (commune TEXT PRIMARY KEY, data TEXT, modifie TEXT, auteur TEXT);
          CREATE TABLE IF NOT EXISTS sources_agenda (commune TEXT PRIMARY KEY, url TEXT, modifie TEXT, auteur TEXT);
          CREATE TABLE IF NOT EXISTS agendas_membres (agglo TEXT, insee TEXT, url TEXT, modifie TEXT, auteur TEXT, PRIMARY KEY (agglo, insee));
          CREATE TABLE IF NOT EXISTS abonnements (endpoint TEXT PRIMARY KEY, territoire TEXT, commune TEXT, alertes INTEGER,
                                                  perturbations INTEGER, lignes TEXT, arrets TEXT, cree TEXT, modifie TEXT);
          CREATE TABLE IF NOT EXISTS envois (jour TEXT, espace TEXT, message TEXT, abonnes INTEGER, ts TEXT);
          CREATE TABLE IF NOT EXISTS notes_osm (note INTEGER PRIMARY KEY, commune TEXT, cle TEXT, texte TEXT, envoye TEXT, auteur TEXT,
                                                statut TEXT, ferme TEXT, verifie TEXT);
          CREATE TABLE IF NOT EXISTS consultations (mois TEXT, territoire TEXT, commune TEXT, type TEXT, cle TEXT, libelle TEXT,
                                                    n INTEGER, PRIMARY KEY (mois, territoire, commune, type, cle));
        """)


def journal(c, email, action, details=""):
    c.execute("INSERT INTO journal VALUES (?,?,?,?)", (dt.datetime.now(PARIS).isoformat(timespec="seconds"), email, action, details))


def lire_json(path, defaut=None):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return defaut


def ecrire_json(path, doc):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


# ------------------------------------------------------------------ agenda au format iCalendar (RFC 5545)

ICAL_FUSEAU = """BEGIN:VTIMEZONE
TZID:Europe/Paris
BEGIN:STANDARD
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
TZNAME:CET
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
TZNAME:CEST
END:DAYLIGHT
END:VTIMEZONE"""


def ical_texte(v):
    return str(v).replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n")


def ical_plier(ligne):
    """Lignes de 75 octets au plus, suite précédée d'une espace (sans couper un caractère UTF-8)."""
    out, cour = [], ""
    for c in ligne:
        if len((cour + c).encode()) > (75 if not out else 74):
            out.append(cour)
            cour = ""
        cour += c
    out.append(cour)
    return "\r\n ".join(out)


def ical(evts, nom_cal, origin, territoire, slug):
    """Calendrier d'une commune : un VEVENT par événement publié (journée entière sans heure de début)."""
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    l = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Filanea//Agenda des communes//FR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
         f"X-WR-CALNAME:{ical_texte(nom_cal)}", "X-WR-TIMEZONE:Europe/Paris", "REFRESH-INTERVAL;VALUE=DURATION:PT6H", *ICAL_FUSEAU.splitlines()]
    for e in evts:
        d0, d1 = e["debut"].replace("-", ""), e["fin"].replace("-", "")
        if e.get("heure_debut"):
            debut = f"DTSTART;TZID=Europe/Paris:{d0}T{e['heure_debut'].replace(':', '')}00"
            if e.get("heure_fin"):
                fin = f"DTEND;TZID=Europe/Paris:{d1}T{e['heure_fin'].replace(':', '')}00"
            else:  # sans heure de fin : deux heures par défaut, ou jusqu'à minuit du dernier jour
                h0 = dt.datetime.fromisoformat(f"{e['fin'] if e['fin'] != e['debut'] else e['debut']}T{e['heure_debut']}")
                fin = f"DTEND;TZID=Europe/Paris:{(h0 + dt.timedelta(hours=2)).strftime('%Y%m%dT%H%M%S')}"
        else:
            debut = f"DTSTART;VALUE=DATE:{d0}"
            fin = f"DTEND;VALUE=DATE:{(dt.date.fromisoformat(e['fin']) + dt.timedelta(days=1)).strftime('%Y%m%d')}"
        lieu = ", ".join(x for x in (e.get("lieu"), e.get("adresse"), e.get("commune_nom")) if x)
        desc = "\n\n".join(x for x in (e.get("texte"), e.get("prix") and f"Tarif : {e['prix']}",
                                         f"Comment y aller : {origin}/?reseau={territoire}&src=ical&commune={slug}&evenement={e['id']}") if x)
        l += ["BEGIN:VEVENT", f"UID:{e['id']}@filanea", f"DTSTAMP:{stamp}", debut, fin, f"SUMMARY:{ical_texte(e['titre'])}",
              f"LOCATION:{ical_texte(lieu)}", f"GEO:{e['lat']};{e['lon']}", f"DESCRIPTION:{ical_texte(desc)}",
              f"CATEGORIES:{ical_texte(e.get('cat_label') or 'Événement')}"]
        if e.get("lien"):
            l.append(f"URL:{e['lien']}")
        l.append("END:VEVENT")
    l.append("END:VCALENDAR")
    return "\r\n".join(ical_plier(x) for x in l) + "\r\n"


# ------------------------------------------------------------------ export des contenus d'une commune (réversibilité)
TABLES_EXPORT = ("messages", "evenements", "lieux", "parcours", "travaux", "marches", "couches")
LISEZMOI_EXPORT = """Contenus de {nom} dans Filanea, exportés le {quand}.

Formats ouverts, lisibles sans Filanea :
- messages.json, evenements.json, lieux.json, balades.json, travaux.json, marches.json, couches.json :
  tout ce que la mairie a saisi, avec dates de création et de modification et adresse de l'agent auteur ;
- evenements.ics : les événements, à importer dans un agenda (iCalendar) ;
- lieux.geojson, balades.geojson : lieux ajoutés et tracés des balades, à ouvrir dans un SIG (QGIS, uMap…) ;
- corrections.json, masques.json, choix-imports.json : corrections et masquages des lieux et contenus repris ;
- identite.json, agenda-du-site.json : couleurs, logo, carte d'accueil, outil de mesure, adresse de l'agenda du site ;
- photos/, logos/ : les images envoyées par la mairie, nommées comme dans les fichiers JSON.

Les coordonnées sont en degrés (WGS 84), longitude puis latitude dans les fichiers GeoJSON.
Les lieux repris d'OpenStreetMap et des annuaires publics n'y sont pas : seules les données de la mairie le sont.
"""


def export_commune(slug, territoire):
    """Archive ZIP de tout ce que la commune a saisi (restitution en fin de contrat, ou à tout moment)."""
    with db() as c:
        lignes = {t_: [dict(json.loads(r["data"]), id=r["id"], cree=r["cree"], modifie=r["modifie"], auteur=r["auteur"])
                       for r in c.execute(f"SELECT * FROM {t_} WHERE commune=? ORDER BY cree", (slug,))] for t_ in TABLES_EXPORT}
        corrections = [dict(json.loads(r["data"]), cle=r["cle"], modifie=r["modifie"], auteur=r["auteur"])
                       for r in c.execute("SELECT * FROM corrections WHERE commune=?", (slug,))]
        masques = [r["cle"] for r in c.execute("SELECT cle FROM masques WHERE commune=?", (slug,))]
        choix = [dict(r) for r in c.execute("SELECT type, id, choix, modifie, auteur FROM choix_imports WHERE commune=?", (slug,))]
        r = c.execute("SELECT data FROM identites WHERE commune=?", (slug,)).fetchone()
        identite = json.loads(r["data"]) if r else {}
        r = c.execute("SELECT url, modifie FROM sources_agenda WHERE commune=?", (slug,)).fetchone()
        agenda = dict(r) if r else {}
    nom = communes().get(slug, {}).get("nom", slug)
    def geo(objets, geometrie):
        return {"type": "FeatureCollection", "features": [
            {"type": "Feature", "id": o["id"], "geometry": g, "properties": {k: v for k, v in o.items() if k not in ("coords", "troncons", "profil")}}
            for o in objets if (g := geometrie(o))]}
    point = lambda o: {"type": "Point", "coordinates": [o["lon"], o["lat"]]} if isinstance(o.get("lat"), (int, float)) and isinstance(o.get("lon"), (int, float)) else None
    ligne = lambda o: {"type": "LineString", "coordinates": o["coords"]} if isinstance(o.get("coords"), list) and len(o["coords"]) > 1 else None
    images = set(re.findall(r"[0-9a-f]{16}\.(?:jpg|png)", json.dumps([lignes, corrections, identite])))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        ecrit = lambda nom_, doc: z.writestr(nom_, json.dumps(doc, ensure_ascii=False, indent=1))
        z.writestr("LISEZMOI.txt", LISEZMOI_EXPORT.format(nom=nom, quand=dt.datetime.now(PARIS).strftime("%d/%m/%Y à %H h %M")))
        for t_ in TABLES_EXPORT:
            ecrit(("balades" if t_ == "parcours" else t_) + ".json", lignes[t_])
        ecrit("corrections.json", corrections)
        ecrit("masques.json", masques)
        ecrit("choix-imports.json", choix)
        ecrit("identite.json", identite)
        ecrit("agenda-du-site.json", agenda)
        ecrit("lieux.geojson", geo(lignes["lieux"], point))
        ecrit("balades.geojson", geo(lignes["parcours"], ligne))
        try:
            evts = [dict(e, commune_nom=nom) for e in lignes["evenements"] if e.get("debut") and e.get("fin") and "lat" in e]
            z.writestr("evenements.ics", ical(evts, f"Agenda de {nom}", ORIGIN, territoire, slug))
        except (KeyError, ValueError, TypeError) as e:  # un événement incomplet ne prive pas du reste de l'export
            log("export", slug, "agenda iCal non produit", repr(e))
        for dossier in ("photos", "logos"):
            for f in sorted(images):
                chemin = os.path.join(CONTENUS_DIR, territoire, dossier, f)
                if os.path.isfile(chemin):
                    z.write(chemin, f"{dossier}/{f}")
    return buf.getvalue()


def ecrire_texte(path, texte):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8", newline="") as fh:
        fh.write(texte)
    os.replace(path + ".tmp", path)


def comptes():
    doc = lire_json(os.path.join(ESPACE_DIR, "comptes.json"), {"comptes": []})
    return {a["email"].strip().lower(): a for a in doc.get("comptes", []) if a.get("email")}


def activees_file():
    return os.path.join(ESPACE_DIR, "communes-activees.json")


def communes():
    """Communes clientes : slug → {territoire, nom, poles}. Registre versionné (pipeline/encarts.json), plus les communes
    activées par leur intercommunalité depuis son espace (encart construit à la mise à jour suivante des données)."""
    out = {e["slug"]: e for e in lire_json(activees_file(), {"encarts": []}).get("encarts", [])}
    out.update({e["slug"]: e for e in lire_json(ENCARTS_FILE, {"encarts": []}).get("encarts", [])})
    return out


def agglos():
    """Intercommunalités clientes (pipeline/agglos.json) : slug → {territoire, nom, membres [{insee, nom}]}."""
    return {a["slug"]: dict(a, genre="agglo") for a in lire_json(AGGLOS_FILE, {"agglos": []}).get("agglos", [])}


def espaces():
    """Tout ce qui a un espace de gestion : communes et intercommunalités. Chaque contenu appartient à l'un d'eux."""
    return communes() | agglos()


def espaces_du_territoire(territoire):
    return {s: e for s, e in espaces().items() if e["territoire"] == territoire}


def membres(agglo):
    """Communes membres d'une intercommunalité : [{insee, nom, slug (si active)}], dans l'ordre alphabétique."""
    actives = {}
    for s, e in communes().items():
        if e["territoire"] == agglo["territoire"]:
            actives[e.get("insee") or sans_accent(e.get("commune_osm") or e["nom"])] = s
    par_elle = {e["slug"] for e in lire_json(activees_file(), {"encarts": []}).get("encarts", []) if e.get("agglo") == agglo["slug"]}
    out = []
    for m in sorted(agglo.get("membres", []), key=lambda m: sans_accent(m["nom"])):
        s = actives.get(m["insee"]) or actives.get(sans_accent(m["nom"]), "")
        # activée par l'intercommunalité : elle peut y ajouter des agents ; sinon, la commune gère seule ses comptes
        out.append(dict(m, slug=s, par_agglo=s in par_elle))
    return out


def communes_du_compte(compte):
    toutes = espaces()
    if "*" in compte.get("communes", []):
        return toutes
    return {s: toutes[s] for s in compte.get("communes", []) if s in toutes}


# ------------------------------------------------------------------ options de chaque espace
# Un cœur commun pour toutes les communes, et des options activées espace par espace (commune ou intercommunalité),
# selon son contrat ; actives par défaut, sauf celles marquées "defaut": False (fonction faite pour un client, à
# proposer aux autres). Retirée, une option enlève sa rubrique de l'espace et ses contenus de
# la carte et de l'encart, sans rien effacer : la réactiver les remet en ligne. Réglées par l'équipe Filanea seule.
MODULES = [
    {"id": "evenements", "nom": "Agenda", "detail": "Événements, agenda du site de la mairie repris chaque jour, calendrier auquel s’abonner"},
    {"id": "parcours", "nom": "Balades", "detail": "Parcours à pied et à vélo dessinés dans l’espace"},
    {"id": "couches", "nom": "Travaux, marchés et couches", "detail": "Travaux sur la carte et vers Waze, marchés, couches libres (composteurs, boîtes à livres…)"},
    {"id": "salles", "nom": "Salles à louer", "detail": "Capacité, tarifs et réservation sur la fiche des salles"},
]
# rubrique de l'API → option dont elle dépend
RUBRIQUE_MODULE = {"evenements": "evenements", "agenda-site": "evenements", "parcours": "parcours", "trace": "parcours",
                   "travaux": "couches", "marches": "couches", "couches": "couches"}
CHAMPS_SALLE = ("a_louer", "capacite", "tarifs", "reglement", "reservation", "equipements")
# équipements d'une salle à louer (identifiant → libellé) ; mêmes libellés dans l'application (src/net.ts)
EQUIPEMENTS_SALLE = {"fauteuil": "Accessible en fauteuil roulant", "cuisine": "Cuisine équipée", "sono": "Sonorisation",
                     "videoprojecteur": "Vidéoprojecteur", "tables": "Tables et chaises", "exterieur": "Espace extérieur",
                     "parking": "Parking"}


def modules_file():
    return os.path.join(ESPACE_DIR, "modules.json")


def modules(slug):
    """Options de l'espace : {id: active}. Le fichier ne garde que les écarts à la valeur par défaut de chaque option."""
    ecarts = lire_json(modules_file(), {"espaces": {}}).get("espaces", {}).get(slug, {})
    return {m["id"]: ecarts.get(m["id"], m.get("defaut", True)) for m in MODULES}


def regler_modules(slug, d):
    """Nouvel état des options de l'espace ({id: bool}, options du catalogue seulement) ; renvoie {id: active}."""
    actifs = d.get("modules")
    if not isinstance(actifs, dict) or any(k not in {m["id"] for m in MODULES} or not isinstance(v, bool) for k, v in actifs.items()):
        raise Refus(400, "options invalides")
    doc = lire_json(modules_file(), {"espaces": {}})
    esp = doc.setdefault("espaces", {})
    etat = modules(slug) | actifs
    ecarts = {m["id"]: etat[m["id"]] for m in MODULES if etat[m["id"]] != m.get("defaut", True)}
    if ecarts:
        esp[slug] = ecarts
    else:
        esp.pop(slug, None)
    ecrire_json(modules_file(), doc)
    return etat


def est_filanea(compte):
    """Compte de l'équipe Filanea (toutes les communes) : seul à régler les options des espaces."""
    return "*" in compte.get("communes", [])


# ------------------------------------------------------------------ publication des fichiers statiques

def publier(territoire):
    """Réécrit les fichiers publiés de contenus/<territoire>/ (toutes les communes du territoire)."""
    esp = espaces_du_territoire(territoire)
    slugs = list(esp)
    if not slugs:
        return
    ag = {s: e for s, e in esp.items() if e.get("genre") == "agglo"}
    q = ",".join("?" * len(slugs))
    jour = today().isoformat()
    with db() as c:
        msgs = [dict(json.loads(r["data"]), id=r["id"], commune=r["commune"]) for r in c.execute(f"SELECT * FROM messages WHERE commune IN ({q})", slugs)]
        ajouts = [dict(json.loads(r["data"]), id=r["id"], commune=r["commune"], _cree=r["cree"]) for r in c.execute(f"SELECT * FROM lieux WHERE commune IN ({q})", slugs)]
        parcours = [dict(json.loads(r["data"]), id=r["id"], commune=r["commune"]) for r in c.execute(f"SELECT * FROM parcours WHERE commune IN ({q}) ORDER BY json_extract(data,'$.nom')", slugs)]
        masques = [dict(commune=r["commune"], cle=r["cle"]) for r in c.execute(f"SELECT * FROM masques WHERE commune IN ({q})", slugs)]
        corrections = [dict(json.loads(r["data"]), commune=r["commune"], cle=r["cle"]) for r in c.execute(f"SELECT * FROM corrections WHERE commune IN ({q})", slugs)]
        evts = [dict(json.loads(r["data"]), id=r["id"], commune=r["commune"], _cree=r["cree"]) for r in c.execute(f"SELECT * FROM evenements WHERE commune IN ({q})", slugs)]
        choix = [dict(r) for r in c.execute(f"SELECT commune, type, id, choix FROM choix_imports WHERE commune IN ({q})", slugs)]
        identites = {r["commune"]: json.loads(r["data"]) for r in c.execute(f"SELECT * FROM identites WHERE commune IN ({q})", slugs)}
        travaux = [dict(json.loads(r["data"]), id=r["id"], commune=r["commune"], _cree=r["cree"]) for r in c.execute(f"SELECT * FROM travaux WHERE commune IN ({q})", slugs)]
        marches = [dict(json.loads(r["data"]), id=r["id"], commune=r["commune"], _cree=r["cree"]) for r in c.execute(f"SELECT * FROM marches WHERE commune IN ({q})", slugs)]
        couches = [dict(json.loads(r["data"]), id=r["id"], commune=r["commune"]) for r in c.execute(f"SELECT * FROM couches WHERE commune IN ({q}) ORDER BY json_extract(data,'$.nom')", slugs)]
        sources = {r["commune"]: r["url"] for r in c.execute(f"SELECT commune, url FROM sources_agenda WHERE commune IN ({q})", slugs)}
        par_agglo = {s_: {r["insee"]: r["url"] for r in c.execute("SELECT insee, url FROM agendas_membres WHERE agglo=?", (s_,))} for s_ in ag}
    # options retirées à un espace : ses contenus restent enregistrés, mais ne sortent plus (carte, encart, calendrier, Waze)
    retirees = {s_: {k for k, v in modules(s_).items() if not v} for s_ in slugs}
    actif = lambda x, mod: mod not in retirees.get(x["commune"], ())
    point_couche = lambda x: str(x.get("cat", "")).startswith("couche-")
    photos_hors = {x["photo"] for x in ajouts if x.get("photo") and point_couche(x) and not actif(x, "couches")}  # gardées
    ajouts = [x for x in ajouts if actif(x, "couches") or not point_couche(x)]
    travaux, marches, couches = ([x for x in l_ if actif(x, "couches")] for l_ in (travaux, marches, couches))
    for x in ajouts + corrections:
        if not actif(x, "salles"):
            for k in CHAMPS_SALLE:
                x.pop(k, None)
    # contenus repris des offices de tourisme et d'OpenStreetMap : masqués par la mairie (l'application les retire),
    # ou mis en avant (ajoutés à ses propres listes : en tête dans l'application, dans son encart et son calendrier)
    masques_imports = [{"type": x["type"], "id": x["id"], "commune": x["commune"]} for x in choix if x["choix"] == "masque"]
    avant = {(x["type"], x["id"]): x["commune"] for x in choix if x["choix"] == "avant"}
    if avant:
        for e in importes(territoire)[0]:
            if ("evenement", e["id"]) in avant:
                evts.append(dict(e, commune=avant[("evenement", e["id"])], publie=True, avant=True))
    msgs = sorted((m for m in msgs if m["fin"] >= jour), key=lambda m: (m["debut"], m["titre"]))
    # travaux en cours ou à venir ; terminés, ils disparaissent seuls (republication chaque nuit)
    travaux = sorted((x for x in travaux if x["fin"] >= jour), key=lambda x: (x["debut"], x["titre"]))
    # marchés : publiés comme des lieux de la mairie (fiche, ouvert ou fermé, « Y aller »), horaires au format OpenStreetMap
    ajouts += [marche_en_lieu(x) | {"_cree": x["_cree"]} for x in sorted(marches, key=lambda x: x["nom"].lower())]
    noms = {s: e["nom"] for s, e in esp.items()}
    # même contenu saisi par deux communes du territoire : un seul exemplaire publié, les autres communes notées (« aussi »)
    ajouts = regrouper("lieux", ajouts, noms)[0]
    travaux = sorted(regrouper("travaux", travaux, noms)[0], key=lambda x: (x["debut"], x["titre"]))
    for x in ajouts + travaux:
        x.pop("_cree", None)
    for m in msgs + ajouts + travaux:
        m["commune_nom"] = noms.get(m["commune"], m["commune"])
    # messages d'une intercommunalité : dans l'encart de chacune de ses communes actives
    for m in msgs:
        if m["commune"] in ag:
            m["communes"] = [x["slug"] for x in membres(ag[m["commune"]]) if x["slug"]]
    # parcours enregistrés avant le calcul des altitudes (ou quand le service ne répondait pas) : calculées une fois, puis gardées
    for p in parcours:
        if p["publie"] and "profil" not in p and (alt := profil_altitude(p["coords"])):
            p.update(alt)
            with db() as c:
                c.execute("UPDATE parcours SET data=? WHERE id=?", (json.dumps({k: v for k, v in p.items() if k not in ("id", "commune")}, ensure_ascii=False), p["id"]))
    # seuls les parcours publiés sortent, sans ce qui ne sert qu'à l'éditeur (étapes, tronçons, routes)
    photos_parcours_ = {x["photo"] for p in parcours for x in p.get("photos", [])}  # brouillons compris : leurs photos restent
    parcours = [{k: p[k] for k in ("id", "commune", "nom", "texte", "usage", "metres", "forme", "coords", "verifie_le") + tuple(x for x in ("profil", "montee", "descente", "photo_credit") if x in p)}
                | {"commune_nom": noms.get(p["commune"], "")}
                | ({"photos": [{"photo": x["photo"], "legende": x["legende"]} for x in p["photos"]]} if p.get("photos") else {})
                for p in parcours if p["publie"]]
    if avant:
        parcours += [dict(b, commune=avant[("balade", b["id"])], commune_nom=noms.get(avant[("balade", b["id"])], ""), avant=True)
                     for b in importes(territoire)[1] if ("balade", b["id"]) in avant]
    parcours = [p for p in parcours if actif(p, "parcours")]
    # événements publiés et pas encore terminés, du plus proche au plus lointain
    photos_evts = {e["photo"] for e in evts if e.get("photo")}  # brouillons compris : leurs photos restent
    evts = [e for e in evts if actif(e, "evenements")]
    evts_bruts = evts
    evts = sorted(({k: v for k, v in e.items() if k not in ("publie", "photo_droits", "_cree")} | {"commune_nom": noms.get(e["commune"], ""), "cat_label": e.get("cat_label") or EVT_CATEGORIES.get(e["cat"], "")}
                   for e in evts if e["publie"] and e["fin"] >= jour), key=lambda e: (e["debut"], e["heure_debut"] or "00:00", e["titre"]))
    # le calendrier de chaque commune garde tous ses événements ; la carte, un seul exemplaire de ceux saisis par plusieurs communes
    tous_evts = evts
    cree = {e["id"]: e.get("_cree") for e in evts_bruts}
    gardes = {g["id"]: g.get("aussi") for g in regrouper("evenements", [dict(e, _cree=cree.get(e["id"])) for e in evts], noms)[0]}
    evts = [dict(e, aussi=gardes[e["id"]]) if gardes[e["id"]] else e for e in evts if e["id"] in gardes]
    # contenus de l'intercommunalité : l'application les présente en son nom (« proposé par … »), pas comme ceux d'une mairie
    for x in msgs + ajouts + travaux + parcours + evts + tous_evts + corrections:
        if x["commune"] in ag:
            x["agglo"] = True
        for y in x.get("aussi") or []:
            if y["commune"] in ag:
                y["agglo"] = True
    gen = dt.datetime.now(PARIS).isoformat(timespec="seconds")
    ecrire_json(os.path.join(CONTENUS_DIR, territoire, "evenements.json"), {"version": 1, "generated_at": gen, "evenements": evts})
    # un calendrier par commune, auquel s'abonner (agenda du téléphone, site de la commune)
    for s_ in slugs:
        nom = noms.get(s_, s_)
        ecrire_texte(os.path.join(CONTENUS_DIR, territoire, f"agenda-{s_}.ics"),
                     ical([e for e in tous_evts if e["commune"] == s_], f"Agenda {'d’' if nom[:1].lower() in 'aeiouyhéèêâîô' else 'de '}{nom}", ORIGIN, territoire, s_))
    ecrire_json(os.path.join(CONTENUS_DIR, territoire, "messages.json"), {"version": 1, "generated_at": gen, "messages": msgs})
    ecrire_json(os.path.join(CONTENUS_DIR, territoire, "travaux.json"), {"version": 1, "generated_at": gen, "travaux": travaux})
    # un flux Waze par espace : ses travaux et ceux qu'il partage avec une autre commune (« aussi »)
    for s_ in slugs:
        ecrire_json(os.path.join(CONTENUS_DIR, territoire, f"waze-{s_}.json"),
                    flux_waze([x for x in travaux if x["commune"] == s_ or s_ in {a["commune"] for a in x.get("aussi", [])}]))
    # corrections des lieux OpenStreetMap (ODbL, ADR-032) : seuls les champs changés, réappliqués à chaque mise à jour par la clé du lieu
    for x in corrections:
        x["commune_nom"] = noms.get(x["commune"], x["commune"])
    for x in corrections + ajouts:
        x.pop("photo_droits", None)
    # couches créées par les mairies : des catégories de lieux en plus, dont les points sont des lieux ajoutés
    couches = [categorie_couche(x) | {"commune": x["commune"], "commune_nom": noms.get(x["commune"], "")} | ({"agglo": True} if x["commune"] in ag else {})
               for x in couches]
    ecrire_json(os.path.join(CONTENUS_DIR, territoire, "lieux.json"), {"version": 1, "generated_at": gen, "ajouts": ajouts, "masques": masques,
                                                                       "corrections": corrections, "couches": couches})
    # photos qui ne servent plus (correction annulée, photo remplacée) : retirées après une heure
    # (une photo envoyée attend l'enregistrement de sa fiche)
    dossier = os.path.join(CONTENUS_DIR, territoire, "photos")
    if os.path.isdir(dossier):
        gardees = {x["photo"] for x in corrections + ajouts if x.get("photo")} | photos_parcours_ | photos_evts | photos_hors
        for nom_ in os.listdir(dossier):
            p_ = os.path.join(dossier, nom_)
            if nom_ not in gardees and time.time() - os.path.getmtime(p_) > 3600:
                os.remove(p_)
    ecrire_json(os.path.join(CONTENUS_DIR, territoire, "parcours.json"), {"version": 1, "generated_at": gen, "parcours": parcours})
    ecrire_json(os.path.join(CONTENUS_DIR, territoire, "imports.json"), {"version": 1, "generated_at": gen, "masques": masques_imports})
    # adresses des agendas des sites des communes : lues par le pipeline (build_agenda.py) à chaque mise à jour des données
    ecrire_json(os.path.join(CONTENUS_DIR, territoire, "sources-agenda.json"), {"version": 1, "generated_at": gen, "sources": [
        {"commune": s_, "commune_nom": noms[s_], "commune_ban": esp[s_].get("commune_osm") or noms[s_], "url": sources[s_]}
        for s_ in slugs if sources.get(s_) and s_ not in ag and "evenements" not in retirees[s_]] + [
        # agendas des sites des communes membres pas encore actives, enregistrés par leur intercommunalité (« membre » : code INSEE) :
        # événements repris au nom de la commune ; une commune active tient elle-même son agenda
        {"commune": s_, "membre": m["insee"], "commune_nom": m["nom"], "commune_ban": m["nom"], "url": par_agglo[s_][m["insee"]]}
        for s_ in ag for m in membres(ag[s_]) if not m["slug"] and par_agglo[s_].get(m["insee"]) and "evenements" not in retirees[s_]]})
    # identité des communes (logo, couleur) : l'application la reconnaît au nom de la commune, l'encart à son identifiant
    codes = insee_des_communes()
    ecrire_json(os.path.join(CONTENUS_DIR, territoire, "identites.json"), {"version": 1, "generated_at": gen, "communes": [
        {"commune": s_, "commune_nom": noms[s_], **({"insee": codes[s_]} if codes.get(s_) else {}), **{k: v for k, v in identites[s_].items() if v}}
        for s_ in slugs if s_ in identites]})
    dossier = os.path.join(CONTENUS_DIR, territoire, "logos")
    if os.path.isdir(dossier):
        gardes = {x.get("logo") for x in identites.values()}
        for nom_ in os.listdir(dossier):
            p_ = os.path.join(dossier, nom_)
            if nom_ not in gardes and time.time() - os.path.getmtime(p_) > 3600:
                os.remove(p_)


# ------------------------------------------------------------------ doublons entre communes d'un même territoire
# Deux communes voisines peuvent saisir le même contenu (fête intercommunale, marché partagé, lieu à la limite) :
# l'habitant ne le voit qu'une fois. Règles strictes : mieux vaut un doublon affiché qu'un contenu caché à tort.

MOTS_VIDES = {"les", "des", "aux", "une", "pour", "avec", "sur", "dans", "par", "the"}


def mots(s):
    return {m for m in re.split(r"[^a-z0-9]+", sans_accent(s)) if len(m) >= 3 and m not in MOTS_VIDES}


def titres_proches(a, b):
    x, y = mots(a), mots(b)
    return bool(x and y) and len(x & y) / min(len(x), len(y)) >= 0.6


def ecart(a, b):
    try:
        return metres([float(a["lon"]), float(a["lat"])], [float(b["lon"]), float(b["lat"])])
    except (KeyError, TypeError, ValueError):
        return math.inf


PAREILS = {
    # même jour, au même endroit (même titre, ou même adresse à quelques dizaines de mètres)
    "evenements": lambda a, b: a["debut"] == b["debut"] and ecart(a, b) < 300 and (ecart(a, b) < 60 or titres_proches(a["titre"], b["titre"])),
    # chantiers aux dates qui se chevauchent, à moins de 150 m (comme pour les travaux repris des sources publiques)
    "travaux": lambda a, b: a["debut"] <= b["fin"] and b["debut"] <= a["fin"] and ecart(a, b) < 150,
    # même catégorie, au même point, ou au même nom à moins de 150 m
    "lieux": lambda a, b: a["cat"] == b["cat"] and (ecart(a, b) < 40 or (ecart(a, b) < 150 and titres_proches(a["nom"], b["nom"]))),
}


def regrouper(genre, items, noms):
    """Garde le premier enregistré de chaque contenu publié par plusieurs communes ; les copies des autres communes
    y sont rattachées (« aussi »). Renvoie (gardés, {identifiant de la copie: contenu gardé})."""
    gardes, copies = [], {}
    for x in sorted(items, key=lambda x: (x.get("_cree") or "", x["id"])):
        g = next((g for g in gardes if g["commune"] != x["commune"] and x["commune"] not in {a["commune"] for a in g.get("aussi", [])}
                  and PAREILS[genre](g, x)), None)
        if g is None:
            gardes.append(x)
        else:
            g.setdefault("aussi", []).append({"commune": x["commune"], "commune_nom": noms.get(x["commune"], x["commune"])})
            copies[x["id"]] = g
    return gardes, copies


def de_commune(nom):
    return f"d’{nom}" if sans_accent(nom)[:1] in "aeiouyh" else f"de {nom}"


def doublons_commune(genre, slug):
    """Espace mairie : contenus de la commune qui recoupent ceux d'une autre commune du territoire, {identifiant: explication}."""
    esp = espaces_du_territoire(espaces()[slug]["territoire"])
    slugs = list(esp)
    if len(slugs) < 2:
        return {}
    noms = {s: e["nom"] for s, e in esp.items()}
    q, jour = ",".join("?" * len(slugs)), today().isoformat()
    lire = lambda c, table: [dict(json.loads(r["data"]), id=r["id"], commune=r["commune"], _cree=r["cree"])  # noqa: E731
                             for r in c.execute(f"SELECT * FROM {table} WHERE commune IN ({q})", slugs)]
    with db() as c:
        if genre == "evenements":
            items = [e for e in lire(c, "evenements") if e.get("publie") and e["fin"] >= jour]
        elif genre == "travaux":
            items = [x for x in lire(c, "travaux") if x["fin"] >= jour]
        else:
            items = lire(c, "lieux") + [marche_en_lieu(x) | {"_cree": x["_cree"]} for x in lire(c, "marches")]
    gardes, copies = regrouper(genre, items, noms)
    titre = lambda x: x.get("titre") or x.get("nom") or ""  # noqa: E731
    out = {g["id"]: f"Aussi publié par {' et '.join(a['commune_nom'] for a in g['aussi'])} : les habitants ne le voient qu’une fois."
           for g in gardes if g["commune"] == slug and g.get("aussi")}
    for ident, g in copies.items():
        if any(x["id"] == ident and x["commune"] == slug for x in items):
            reste = "Le vôtre reste dans votre agenda et votre encart." if genre == "evenements" else "Supprimez le vôtre s’il fait double emploi."
            qui = noms[g["commune"]] if esp[g["commune"]].get("genre") == "agglo" else f"la mairie {de_commune(noms[g['commune']])}"
            out[ident] = f"Déjà publié par {qui} (« {titre(g)} ») : la carte ne montre que le sien. {reste}"
    return out


def importes(territoire):
    """Événements (agenda.json), balades (balades.json) et travaux (travaux.json) repris des sources publiques pour le territoire."""
    a = lire_json(os.path.join(DONNEES_DIR, territoire, "agenda.json"), {}).get("evenements", [])
    b = lire_json(os.path.join(DONNEES_DIR, territoire, "balades.json"), {}).get("parcours", [])
    w = lire_json(os.path.join(DONNEES_DIR, territoire, "travaux.json"), {}).get("travaux", [])
    return [e for e in a if e.get("id")], [p for p in b if p.get("id") and p.get("source")], [x for x in w if x.get("id") and x.get("source")]


def sans_accent(s):
    return "".join(c for c in unicodedata.normalize("NFD", s or "") if unicodedata.category(c) != "Mn").lower().replace("-", " ").strip()


def importes_commune(ctx, choix):
    """Ce que la mairie peut trier : événements à venir, balades et travaux en cours ou à venir situés dans la commune."""
    ici = sans_accent(ctx["commune_ban"])
    evts, balades, travaux = importes(ctx["territoire"])
    jour = today().isoformat()
    ch = lambda t, i: choix.get((t, i), "")  # noqa: E731
    # agenda du site de la mairie : ses événements sont à elle, même hors de la commune ; les autres, selon leur commune
    a_elle = lambda x: x.get("commune") == ctx.get("slug") if x.get("origine") == "site" else sans_accent(x.get("commune_nom")) == ici  # noqa: E731
    e = [{"id": x["id"], "titre": x.get("titre", ""), "debut": x.get("debut", ""), "fin": x.get("fin", ""), "lieu": x.get("lieu", ""),
          "cat_label": x.get("cat_label", ""), "source": x.get("source", ""), "lien": x.get("lien", ""), "choix": ch("evenement", x["id"]),
          "origine": x.get("origine", "datatourisme"), "position": x.get("position", "")}
         for x in evts if a_elle(x) and x.get("fin", "") >= jour]
    b = [{"id": x["id"], "nom": x.get("nom", ""), "usage": x.get("usage", "pied"), "metres": x.get("metres", 0), "trace": x.get("trace", True) is not False,
          "source": x.get("source", ""), "lien": x.get("lien", "") or (f"https://www.openstreetmap.org/relation/{x['id'][4:]}" if x["id"].startswith("osm-") else ""),
          "choix": ch("balade", x["id"])}
         for x in balades if sans_accent(x.get("commune_nom")) == ici]
    w = [{"id": x["id"], "titre": x.get("titre", ""), "debut": x.get("debut", ""), "fin": x.get("fin", ""), "adresse": x.get("adresse", ""),
          "gene_label": x.get("gene_label", ""), "source": x.get("source", ""), "lien": x.get("lien", ""), "choix": ch("travaux", x["id"])}
         for x in travaux if sans_accent(x.get("commune_nom")) == ici and x.get("fin", "") >= jour]
    return (sorted(e, key=lambda x: (x["debut"], x["titre"])), sorted(b, key=lambda x: x["nom"].lower()),
            sorted(w, key=lambda x: (x["debut"], x["titre"])))


def insee_des_communes():
    """Code INSEE de chaque commune cliente (slug → code, vide si inconnu) : celui de son registre s'il y figure, sinon le
    registre des communes de l'application ([INSEE, nom, codes postaux, territoire, …]), par territoire et nom."""
    insee = {(c[3], sans_accent(c[1])): c[0] for c in lire_json(os.path.join(DONNEES_DIR, "communes.json"), {}).get("communes", [])
             if isinstance(c, list) and len(c) > 3}
    return {s_: e.get("insee") or insee.get((e["territoire"], sans_accent(e.get("commune_osm") or e["nom"])), "")
            for s_, e in communes().items()}


def publier_index():
    """contenus/communes.json : communes clientes (identifiant, nom, territoire, code INSEE) et ouverture de l'application.
    Lu par l'extension WordPress : la mairie choisit sa commune dans une liste, sans identifiant à recopier."""
    codes = insee_des_communes()
    liste = [{"commune": s_, "nom": e["nom"], "territoire": e["territoire"], "insee": codes[s_]} for s_, e in communes().items()]
    ecrire_json(os.path.join(CONTENUS_DIR, "communes.json"), {
        "version": 1, "generated_at": dt.datetime.now(PARIS).isoformat(timespec="seconds"),
        "application_publique": APPLI_PUBLIQUE, "communes": sorted(liste, key=lambda c: (sans_accent(c["nom"]), c["commune"]))})


def publier_tout():
    for t in sorted({e["territoire"] for e in espaces().values()}):
        publier(t)
    publier_index()


# ------------------------------------------------------------------ validation

class Refus(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code


def texte(d, k, maxi, requis=True):
    v = d.get(k)
    v = v.strip() if isinstance(v, str) else ""
    if requis and not v:
        raise Refus(400, f"champ « {k} » manquant")
    if len(v) > maxi:
        raise Refus(400, f"champ « {k} » trop long ({maxi} caractères au plus)")
    return v


def date_iso(d, k):
    try:
        return dt.date.fromisoformat(str(d.get(k, ""))).isoformat()
    except ValueError:
        raise Refus(400, f"date « {k} » invalide")


def date_nouveau(d):
    """Lieu signalé « nouveau » jusqu'à cette date (incluse), un an au plus ; vide sinon. Le badge disparaît seul ensuite."""
    if not d.get("nouveau_jusqu"):
        return ""
    v = dt.date.fromisoformat(date_iso(d, "nouveau_jusqu"))
    if v < today():
        raise Refus(400, "la date de fin du badge « nouveau » est passée")
    if v > today() + dt.timedelta(days=366):
        raise Refus(400, "un lieu reste « nouveau » un an au plus")
    return v.isoformat()


def lien(d, k):
    v = texte(d, k, 300, requis=False)
    if v and not re.match(r"^https://[^\s<>\"']+$", v):
        raise Refus(400, f"« {k} » doit être une adresse https://")
    return v


def valider_message(d, ctx):
    debut, fin = date_iso(d, "debut"), date_iso(d, "fin")
    if fin < debut:
        raise Refus(400, "la date de fin précède la date de début")
    if dt.date.fromisoformat(fin) > today() + dt.timedelta(days=200):
        raise Refus(400, "durée trop longue : 6 mois au plus (le message peut être prolongé ensuite)")
    gravite = d.get("gravite")
    if gravite not in ("info", "perturbation", "alerte"):
        raise Refus(400, "gravité inconnue")
    if gravite == "alerte" and dt.date.fromisoformat(fin) > dt.date.fromisoformat(debut) + dt.timedelta(days=30):
        raise Refus(400, "une alerte dure 31 jours au plus : pour une information durable, choisissez « Information »")
    lignes = [x for x in d.get("lignes", []) if isinstance(x, str)][:20]
    arrets = [x for x in d.get("arrets", []) if isinstance(x, str)][:20]
    if any(x not in ctx["lignes_codes"] for x in lignes):
        raise Refus(400, "ligne inconnue")
    if any(x not in ctx["arrets_noms"] for x in arrets):
        raise Refus(400, "arrêt inconnu")
    return {"titre": texte(d, "titre", 90), "texte": texte(d, "texte", 600, requis=False), "debut": debut, "fin": fin,
            "gravite": gravite, "lignes": lignes, "arrets": arrets, "lien": lien(d, "lien")}


def champs_salle(d):
    """Salle louée par la commune (facultatif) : la case « salle à louer » suffit pour la liste des salles ; capacité,
    tarifs en clair, liens vers le règlement et la réservation, équipements. La réservation elle-même reste sur le site
    de la mairie ou de son prestataire. Case décochée : rien n'est gardé. Sans la case (ancienne saisie) : salle à louer
    dès qu'un champ est rempli."""
    vide = {"a_louer": False, "capacite": 0, "tarifs": "", "reglement": "", "reservation": "", "equipements": []}
    if d.get("a_louer") is False:
        return vide
    v = d.get("capacite")
    if v in (None, "", 0):
        capacite = 0
    else:
        try:
            capacite = int(v)
        except (TypeError, ValueError):
            raise Refus(400, "capacité : un nombre de personnes")
        if not 1 <= capacite <= 20000:
            raise Refus(400, "capacité : entre 1 et 20 000 personnes")
    eq = d.get("equipements") or []
    if not isinstance(eq, list) or any(x not in EQUIPEMENTS_SALLE for x in eq):
        raise Refus(400, "équipement de salle inconnu")
    out = {"capacite": capacite, "tarifs": texte(d, "tarifs", 300, requis=False), "reglement": lien(d, "reglement"),
           "reservation": lien(d, "reservation"), "equipements": [x for x in EQUIPEMENTS_SALLE if x in eq]}
    a_louer = d.get("a_louer") is True or any(out.values())
    return dict(out, a_louer=True) if a_louer else vide


def valider_lieu(d, ctx, photos_dir):
    cat = d.get("cat")
    if cat not in CATEGORIES and cat not in {c["id"] for c in ctx["couches"]}:
        raise Refus(400, "catégorie inconnue")
    try:
        lat, lon = float(d.get("lat")), float(d.get("lon"))
    except (TypeError, ValueError):
        raise Refus(400, "position invalide")
    b = ctx["bbox"]
    if not (b[1] - 0.05 <= lat <= b[3] + 0.05 and b[0] - 0.05 <= lon <= b[2] + 0.05):
        raise Refus(400, "position hors du territoire")
    return {"nom": texte(d, "nom", 90), "cat": cat, "lat": round(lat, 6), "lon": round(lon, 6),
            "adresse": texte(d, "adresse", 160, requis=False), "horaires": texte(d, "horaires", 200, requis=False),
            "tel": texte(d, "tel", 30, requis=False), "web": lien(d, "web"), "description": texte(d, "description", 300, requis=False),
            "photo": nom_photo(d, photos_dir), "nouveau_jusqu": date_nouveau(d)} | champs_salle(d)


def nom_photo(d, photos_dir):
    """Photo d'une fiche : déjà envoyée par la route photos (nom fixé par le serveur), ou aucune."""
    photo = d.get("photo") or ""
    if photo and (not re.fullmatch(r"[0-9a-f]{16}\.jpg", photo) or not os.path.exists(os.path.join(photos_dir, photo))):
        raise Refus(400, "photo introuvable : envoyez-la de nouveau")
    return photo


def droits_photo(doc, d, ancien, email, now, nom_commune):
    """Une nouvelle photo exige que la mairie confirme son droit de la publier ; qui l'a confirmé et quand reste dans la base
    (jamais publié). Photo inchangée : la confirmation d'origine est gardée."""
    if not doc.get("photo"):
        return
    if ancien.get("photo") == doc["photo"] and ancien.get("photo_droits"):
        doc["photo_droits"] = ancien["photo_droits"]
    elif d.get("photo_droits"):
        doc["photo_droits"] = {"email": email, "date": now}
    else:
        raise Refus(400, "confirmez que la mairie a le droit de publier cette photo")
    doc["photo_credit"] = texte(d, "photo_credit", 80, requis=False) or f"Mairie {'d’' if nom_commune[:1].lower() in 'aeiouyhéèêâîô' else 'de '}{nom_commune}"


CORRIGEABLES = ("nom", "cat", "lat", "lon", "horaires", "tel", "web", "description", "photo", "nouveau_jusqu") + CHAMPS_SALLE
DEPLACEMENT_MAX_M = 1500
PHOTO_MAX = 600 * 1024


def valider_correction(d, origine, photos_dir):
    """Correction d'un lieu OpenStreetMap : on ne garde que ce qui diffère de la fiche d'origine."""
    cat = d.get("cat")
    if cat not in CATEGORIES:
        raise Refus(400, "catégorie inconnue")
    try:
        lat, lon = round(float(d.get("lat")), 6), round(float(d.get("lon")), 6)
    except (TypeError, ValueError):
        raise Refus(400, "position invalide")
    if metres((origine["lon"], origine["lat"]), (lon, lat)) > DEPLACEMENT_MAX_M:
        raise Refus(400, "le lieu ne peut être déplacé que de 1,5 km : s'il est ailleurs, masquez-le et ajoutez-le à sa bonne adresse")
    photo = nom_photo(d, photos_dir)
    v = {"nom": texte(d, "nom", 90), "cat": cat, "lat": lat, "lon": lon, "horaires": texte(d, "horaires", 200, requis=False),
         "tel": texte(d, "tel", 30, requis=False), "web": lien(d, "web"), "description": texte(d, "description", 300, requis=False), "photo": photo,
         "nouveau_jusqu": date_nouveau(d)} | champs_salle(d)
    avant = {"nom": origine["nom"], "cat": origine["cat"], "lat": round(origine["lat"], 6), "lon": round(origine["lon"], 6),
             "horaires": origine.get("horaires", ""), "tel": origine.get("tel", ""), "web": origine.get("web", ""), "description": "", "photo": "", "nouveau_jusqu": "",
             "a_louer": False, "capacite": 0, "tarifs": "", "reglement": "", "reservation": "", "equipements": []}
    # une position à moins de 2 m de l'origine n'est pas un déplacement
    if metres((avant["lon"], avant["lat"]), (lon, lat)) < 2:
        v["lat"], v["lon"] = avant["lat"], avant["lon"]
    return {k: v[k] for k in CORRIGEABLES if v[k] != avant[k]}


def jpeg_nettoye(b):
    """JPEG vérifié (dimensions lues dans l'en-tête) et débarrassé de ses métadonnées (EXIF, position GPS, commentaires)."""
    if b[:2] != b"\xff\xd8":
        raise Refus(400, "la photo doit être au format JPEG")
    out, i, taille = bytearray(b"\xff\xd8"), 2, None
    while i + 4 <= len(b):
        if b[i] != 0xFF:
            raise Refus(400, "photo illisible")
        m = b[i + 1]
        if m == 0xFF:
            i += 1
            continue
        n = int.from_bytes(b[i + 2:i + 4], "big")
        seg = b[i:i + 2 + n]
        if 0xC0 <= m <= 0xCF and m not in (0xC4, 0xC8, 0xCC):
            taille = (int.from_bytes(b[i + 7:i + 9], "big"), int.from_bytes(b[i + 5:i + 7], "big"))  # largeur, hauteur
        if m == 0xDA:  # début des données de l'image : le reste est copié tel quel
            out += b[i:]
            break
        if not (0xE1 <= m <= 0xEF or m == 0xFE):  # APP1…APP15 (EXIF, XMP…) et commentaires écartés
            out += seg
        i += 2 + n
    else:
        raise Refus(400, "photo incomplète")
    if not taille or not (200 <= min(taille) and max(taille) <= 2400):
        raise Refus(400, "photo trop petite ou trop grande (200 à 2 400 pixels de côté)")
    return bytes(out)


# ------------------------------------------------------------------ identité de la commune (logo, couleur, message d'accueil)

LOGO_MAX = 200 * 1024
# morceaux gardés d'un PNG : l'image et sa transparence ; textes, dates, EXIF et autres métadonnées écartés
PNG_GARDES = {b"IHDR", b"PLTE", b"tRNS", b"IDAT", b"IEND", b"gAMA", b"sRGB", b"cHRM"}


def png_nettoye(b):
    """PNG vérifié (dimensions lues dans l'en-tête) et débarrassé de ses métadonnées."""
    if b[:8] != b"\x89PNG\r\n\x1a\n":
        raise Refus(400, "le logo doit être au format PNG")
    out, i, taille = bytearray(b[:8]), 8, None
    while i + 12 <= len(b):
        n, t = int.from_bytes(b[i:i + 4], "big"), b[i + 4:i + 8]
        if i + 12 + n > len(b):
            raise Refus(400, "logo incomplet")
        if t == b"IHDR":
            taille = (int.from_bytes(b[i + 8:i + 12], "big"), int.from_bytes(b[i + 12:i + 16], "big"))
        if t in PNG_GARDES:
            out += b[i:i + 12 + n]
        i += 12 + n
        if t == b"IEND":
            break
    else:
        raise Refus(400, "logo incomplet")
    if not taille or not (32 <= min(taille) and max(taille) <= 1024):
        raise Refus(400, "logo trop petit ou trop grand (32 à 1 024 pixels de côté)")
    return bytes(out)


def valider_identite(d, logos_dir):
    couleur = d.get("couleur") or ""
    if not isinstance(couleur, str) or (couleur and not re.fullmatch(r"#[0-9a-fA-F]{6}", couleur)):
        raise Refus(400, "couleur invalide")
    logo = d.get("logo") or ""
    if not isinstance(logo, str) or (logo and (not re.fullmatch(r"[0-9a-f]{16}\.png", logo) or not os.path.exists(os.path.join(logos_dir, logo)))):
        raise Refus(400, "logo introuvable : envoyez-le de nouveau")
    return {"nom": texte(d, "nom", 60, requis=False), "couleur": couleur.lower(), "logo": logo, "carte": valider_carte(d.get("carte")),
            "icones": valider_icones(d.get("icones")), "accueil": valider_accueil(d.get("accueil"))}


ACCUEIL_MAX = 200


# ------------------------------------------------------------------ mesure d'audience choisie par la mairie
# Matomo : aucun script chez l'habitant ; le serveur transmet les pages vues à l'outil de la mairie, sans cookie, sans
# identifiant ni adresse IP de l'habitant (dispensé de consentement). Google Analytics : chargé dans le navigateur, et
# seulement après l'accord de l'habitant (bandeau de l'application) ; jamais dans les encarts (ADR-038).
GA_ID = re.compile(r"G-[A-Z0-9]{4,12}")


def hote_public(hote):
    """Nom d'hôte qui désigne un serveur public (ni local, ni réseau privé) : vérifié au moment de l'envoi aussi."""
    if not hote or "." not in hote or hote == "localhost" or hote.endswith((".localhost", ".local", ".internal", ".lan", ".home", ".arpa")):
        return False
    try:
        return ipaddress.ip_address(hote.strip("[]")).is_global
    except ValueError:
        return True


def valider_mesure_audience(d):
    """{} (aucune), {"outil": "matomo", "url": "https://stats.ma-commune.fr", "site": 3} ou {"outil": "ga", "id": "G-…"}."""
    if not d or not isinstance(d, dict) or not d.get("outil"):
        return {}
    if d["outil"] == "ga":
        id_ = d.get("id").strip().upper() if isinstance(d.get("id"), str) else ""
        if not GA_ID.fullmatch(id_):
            raise Refus(400, "identifiant Google Analytics invalide : il commence par G-, par exemple G-AB12CD34EF")
        return {"outil": "ga", "id": id_}
    if d["outil"] != "matomo":
        raise Refus(400, "outil de mesure inconnu")
    url = d.get("url").strip() if isinstance(d.get("url"), str) else ""
    url = re.sub(r"/(matomo|piwik)\.(php|js)$", "", url).rstrip("/")
    u = urllib.parse.urlsplit(url)
    try:
        hote, port = (u.hostname or "").rstrip(".").lower(), u.port
    except ValueError:
        raise Refus(400, "adresse Matomo invalide") from None
    if u.scheme != "https" or u.username or u.password or u.query or len(url) > 200 or re.search(r"[\s<>\"']", url):
        raise Refus(400, "adresse Matomo invalide : indiquez l’adresse https:// de votre Matomo, par exemple https://stats.ma-commune.fr")
    if port not in (None, 443) or not hote_public(hote):
        raise Refus(400, "adresse Matomo refusée : seul un serveur public est accepté")
    site = d.get("site")
    try:
        site = int(site)
    except (TypeError, ValueError):
        site = 0
    if not 1 <= site <= 99999:
        raise Refus(400, "numéro de site Matomo invalide (un nombre, par exemple 3)")
    return {"outil": "matomo", "url": urllib.parse.urlunsplit(u._replace(fragment="")), "site": site}


def envoyer_matomo(cfg, vues):
    """Pages vues transmises au Matomo de la mairie : une visite par page, sans identifiant réutilisé, sans IP de
    l'habitant (Matomo ne voit que le serveur). En tâche de fond : un Matomo lent ne retarde pas l'habitant."""
    def tache():
        hote = urllib.parse.urlsplit(cfg["url"]).hostname or ""
        try:  # adresse vérifiée au moment de l'envoi (le nom a pu changer de cible depuis l'enregistrement)
            if not all(ipaddress.ip_address(a[4][0].split("%")[0]).is_global for a in socket.getaddrinfo(hote, 443)):
                return
        except (OSError, ValueError):
            return
        for v in vues[:30]:
            q = {"idsite": str(cfg["site"]), "rec": "1", "apiv": "1", "send_image": "0", "new_visit": "1", "_id": secrets.token_hex(8),
                 "url": v["url"][:500], "action_name": v.get("titre", "")[:150]}
            if v.get("recherche") is not None:
                q.update(search=v["recherche"][:100], search_count="0")
            try:
                urllib.request.urlopen(urllib.request.Request(cfg["url"] + "/matomo.php?" + urllib.parse.urlencode(q),
                                                              headers={"User-Agent": "Filanea (mesure de la mairie)"}), timeout=5).close()
            except (OSError, ValueError):
                return
    threading.Thread(target=tache, daemon=True).start()


def valider_accueil(a):
    """Message d'accueil affiché en haut de l'application ouverte sur la commune : texte simple et court, lien https
    facultatif avec son intitulé. Pas de HTML : l'application l'affiche comme du texte, le refus évite toute surprise."""
    if not a:
        return {}
    if not isinstance(a, dict):
        raise Refus(400, "message d'accueil invalide")
    a = {**a, "texte": " ".join(a["texte"].split()) if isinstance(a.get("texte"), str) else a.get("texte")}
    t, adresse, intitule = texte(a, "texte", ACCUEIL_MAX, requis=False), lien(a, "lien"), texte(a, "intitule", 40, requis=False)
    if re.search(r"[<>]", t + intitule):
        raise Refus(400, "message d'accueil : texte simple, sans balises < >")
    if not t:
        if adresse or intitule:
            raise Refus(400, "lien sans message d'accueil : écrivez d'abord le message")
        return {}
    if intitule and not adresse:
        raise Refus(400, "intitulé du lien sans adresse")
    return {"texte": t, **({"lien": adresse, "intitule": intitule or "En savoir plus"} if adresse else {})}


CARTE_FONDS = ("plan", "ign", "satellite", "velo")
CARTE_AMBIANCES = ("sobre", "nature", "commune")
CARTE_COUCHES = ("urbain", "tad", "scolaire", "region", "gares", "lieux", "parcours", "evenements")


def valider_carte(c):
    """Carte proposée par défaut aux habitants (chacun peut la changer) : fond, ambiance du plan, couches affichées."""
    if not c:
        return {}
    if not isinstance(c, dict) or c.get("fond") not in CARTE_FONDS or c.get("ambiance") not in CARTE_AMBIANCES:
        raise Refus(400, "réglage de carte invalide")
    couches = c.get("couches")
    if not isinstance(couches, list) or not all(isinstance(x, str) and x in CARTE_COUCHES for x in couches):
        raise Refus(400, "couches de carte invalides")
    return {"fond": c["fond"], "ambiance": c["ambiance"], "couches": [x for x in CARTE_COUCHES if x in couches]}


ICONES_FORMES = ("rond", "carre")


def valider_icones(i):
    """Pastilles des lieux sur la carte : forme, et par catégorie une couleur et un pictogramme (nom pris dans la
    bibliothèque de l'application, qui revient au pictogramme d'origine pour un nom inconnu)."""
    if not i:
        return {}
    if not isinstance(i, dict) or i.get("forme") not in ICONES_FORMES or not isinstance(i.get("cats", {}), dict):
        raise Refus(400, "réglage des icônes invalide")
    cats = {}
    for cat, v in (i.get("cats") or {}).items():
        if cat not in CATEGORIES or not isinstance(v, dict):
            raise Refus(400, "catégorie d'icône inconnue")
        couleur, picto = v.get("couleur") or "", v.get("picto") or ""
        if not isinstance(couleur, str) or (couleur and not re.fullmatch(r"#[0-9a-fA-F]{6}", couleur)):
            raise Refus(400, "couleur d'icône invalide")
        if not isinstance(picto, str) or (picto and not re.fullmatch(r"[a-z0-9-]{1,24}", picto)):
            raise Refus(400, "pictogramme invalide")
        if couleur or picto:
            cats[cat] = {k: x for k, x in (("couleur", couleur.lower()), ("picto", picto)) if x}
    if i["forme"] == "rond" and not cats:
        return {}
    return {"forme": i["forme"], "cats": {k: cats[k] for k in sorted(cats)}}


# ------------------------------------------------------------------ événements

def valider_couche(d, ctx):
    """Couche libre de la commune (composteurs, boîtes à livres, bancs…) : un nom, un pictogramme, une couleur, et
    visible d'emblée ou à activer par l'habitant comme les couches pratiques. Ses points sont des lieux ajoutés."""
    picto, couleur = d.get("picto") or "", d.get("couleur") or ""
    if not isinstance(picto, str) or not re.fullmatch(r"[a-z0-9-]{1,24}", picto):
        raise Refus(400, "choisissez un dessin")
    if not isinstance(couleur, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", couleur):
        raise Refus(400, "couleur invalide")
    return {"nom": texte(d, "nom", 40), "picto": picto, "couleur": couleur.lower(), "pratique": d.get("pratique") is True}


def categorie_couche(x):
    """Catégorie de lieux d'une couche de la commune (identifiant préfixé : jamais confondu avec une catégorie d'origine)."""
    return {"id": f"couche-{x['id']}", "label": x["nom"], "color": x["couleur"], "picto": x["picto"], "pratique": x["pratique"], "couche": True}


EVT_CATEGORIES = {"fete": "Fête et animation", "culture": "Culture et spectacle", "sport": "Sport", "marche": "Marché et brocante",
                  "enfants": "Enfants et familles", "nature": "Nature et balade", "citoyen": "Vie citoyenne", "autre": "Autre"}


AGENDA_URL_MAX = 500


def valider_adresse_agenda(url):
    """Adresse de l'agenda du site de la commune : https seulement (webcal:// accepté et converti), sans identifiant,
    port standard, pas d'adresse privée ou locale. Le pipeline revérifie à chaque lecture (résolution du nom, redirections)."""
    url = (url or "").strip()
    if not url:
        return ""
    if url.lower().startswith("webcal://"):
        url = "https://" + url[9:]
    if len(url) > AGENDA_URL_MAX or re.search(r"[\s<>\"']", url):
        raise Refus(400, "adresse invalide")
    locales = os.environ.get("AGENDA_ADRESSES_LOCALES") == "1"  # développement : flux d'essai servi en local
    u = urllib.parse.urlsplit(url)
    try:
        hote, port = (u.hostname or "").rstrip(".").lower(), u.port
    except ValueError:
        raise Refus(400, "adresse invalide") from None
    essai = locales and hote in ("localhost", "127.0.0.1", "::1")
    if u.scheme != "https" and not (essai and u.scheme == "http"):
        raise Refus(400, "l’adresse doit commencer par https://")
    if u.username or u.password or not hote or "." not in hote and not essai:
        raise Refus(400, "adresse invalide : indiquez l’adresse complète, par exemple https://www.ma-commune.fr/agenda/?ical=1")
    local = hote == "localhost" or hote.endswith((".localhost", ".local", ".internal", ".lan", ".home", ".arpa"))
    try:
        ip = ipaddress.ip_address(hote.strip("[]"))
        local = local or not ip.is_global
    except ValueError:
        pass
    if (local or port not in (None, 443)) and not essai:
        raise Refus(400, "adresse refusée : seul un site public est accepté")
    if hote in ("openagenda.com", "www.openagenda.com", "api.openagenda.com"):  # clé d'API collée : jamais gardée ni publiée
        u = u._replace(query=urllib.parse.urlencode([(k, v) for k, v in urllib.parse.parse_qsl(u.query) if k.lower() != "key"]))
    return urllib.parse.urlunsplit(u._replace(fragment=""))


def etat_agenda_site(territoire, slug, membre=None):
    """Dernière lecture de l'agenda du site par le pipeline (agenda.json) : statut, date, nombre d'événements, message.
    membre : code INSEE d'une commune dont l'intercommunalité (slug) a enregistré l'agenda."""
    for x in lire_json(os.path.join(DONNEES_DIR, territoire, "agenda.json"), {}).get("sites", []):
        if x.get("commune") == slug and x.get("membre") == membre:
            return {k: x[k] for k in ("url", "statut", "lu_le", "evenements", "message", "recurrences_non_gerees") if k in x}
    return None


def heure(d, k):
    v = d.get(k) or ""
    if not v:
        return ""
    if not isinstance(v, str) or not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", v):
        raise Refus(400, f"heure « {k} » invalide")
    return v


def valider_evenement(d, ctx, photos_dir=None):
    cat = d.get("cat")
    if cat not in EVT_CATEGORIES:
        raise Refus(400, "catégorie inconnue")
    debut = date_iso(d, "debut")
    fin = date_iso(d, "fin") if d.get("fin") else debut
    h_debut, h_fin = heure(d, "heure_debut"), heure(d, "heure_fin")
    if fin < debut:
        raise Refus(400, "la date de fin précède la date de début")
    if fin == debut and h_debut and h_fin and h_fin <= h_debut:
        raise Refus(400, "l'heure de fin précède l'heure de début")
    if (dt.date.fromisoformat(fin) - dt.date.fromisoformat(debut)).days > 92:
        raise Refus(400, "durée trop longue : 3 mois au plus")
    if dt.date.fromisoformat(debut) > today() + dt.timedelta(days=550):
        raise Refus(400, "date trop lointaine : 18 mois au plus")
    publie = bool(d.get("publie"))
    if publie and fin < today().isoformat():
        raise Refus(400, "l'événement est déjà passé")
    try:
        lat, lon = float(d.get("lat")), float(d.get("lon"))
    except (TypeError, ValueError):
        raise Refus(400, "indiquez où a lieu l'événement")
    point([lon, lat], ctx)
    doc = {"titre": texte(d, "titre", 90), "texte": texte(d, "texte", 600, requis=False), "cat": cat,
            "debut": debut, "fin": fin, "heure_debut": h_debut, "heure_fin": h_fin,
            "lieu": texte(d, "lieu", 90), "adresse": texte(d, "adresse", 160, requis=False), "lat": round(lat, 6), "lon": round(lon, 6),
            "prix": texte(d, "prix", 60, requis=False), "lien": lien(d, "lien"), "publie": publie}
    # photo facultative, envoyée avant par la route photos (comme celle d'un lieu) ; absente du document sinon
    photo = nom_photo(d, photos_dir) if photos_dir else ""
    return doc | {"photo": photo} if photo else doc


# ------------------------------------------------------------------ couches de la commune : travaux et marchés

GENES = {"barree": "Route barrée", "alternee": "Circulation alternée", "genee": "Circulation gênée", "pietons": "Passage piéton fermé"}


def position(d, ctx, absent):
    try:
        lat, lon = float(d.get("lat")), float(d.get("lon"))
    except (TypeError, ValueError):
        raise Refus(400, absent)
    lon, lat = point([lon, lat], ctx)
    return lat, lon


def valider_travaux(d, ctx):
    gene = d.get("gene")
    if gene not in GENES:
        raise Refus(400, "gêne inconnue")
    debut, fin = date_iso(d, "debut"), date_iso(d, "fin")
    if fin < debut:
        raise Refus(400, "la date de fin précède la date de début")
    if fin < today().isoformat():
        raise Refus(400, "ces travaux sont déjà terminés")
    if dt.date.fromisoformat(fin) > today() + dt.timedelta(days=366):
        raise Refus(400, "date de fin trop lointaine : un an au plus (les travaux peuvent être prolongés ensuite)")
    lat, lon = position(d, ctx, "indiquez où ont lieu les travaux")
    # tronçon facultatif, tracé le long de la route : dessiné sur la carte et envoyé à Waze (pas pour un passage piéton)
    troncon = d.get("troncon")
    if troncon and gene != "pietons":
        if not isinstance(troncon, list) or not 2 <= len(troncon) <= 2000:
            raise Refus(400, "tronçon invalide")
        troncon = simplifier([point(x, ctx) for x in troncon])
        longueur = sum(metres(a, b) for a, b in zip(troncon, troncon[1:]))
        if longueur < 30:
            raise Refus(400, "tronçon trop court : 30 m au moins entre le début et la fin")
        if longueur > 20000:
            raise Refus(400, "tronçon trop long : 20 km au plus, découpez-le")
        if not texte(d, "rue", 120, requis=False):
            raise Refus(400, "indiquez le nom de la rue du tronçon")
        troncon = {"troncon": troncon, "rue": texte(d, "rue", 120)}
    return {"titre": texte(d, "titre", 90), "texte": texte(d, "texte", 600, requis=False), "gene": gene, "gene_label": GENES[gene],
            "debut": debut, "fin": fin, "lat": lat, "lon": lon, "adresse": texte(d, "adresse", 160, requis=False), "lien": lien(d, "lien"),
            **(troncon if isinstance(troncon, dict) else {})}


# Flux de Waze for Cities (format CIFS) : la mairie inscrite au programme donne cette adresse à Waze, qui la relit
# toutes les quelques minutes ; ses travaux s'affichent alors aussi dans Waze et Google Maps. Seule une route barrée
# ferme la route pour le calcul d'itinéraire ; les autres gênes préviennent les conducteurs.
WAZE = {"barree": ("ROAD_CLOSED", "ROAD_CLOSED_CONSTRUCTION"), "alternee": ("HAZARD", "HAZARD_ON_ROAD_LANE_CLOSED"),
        "genee": ("HAZARD", "HAZARD_ON_ROAD_CONSTRUCTION")}


def heure_waze(jour, fin):
    """Journée entière (la mairie saisit des jours, pas des heures), à l'heure de Paris : 2026-12-12T00:00:00+01:00."""
    return dt.datetime.combine(dt.date.fromisoformat(jour), dt.time(23, 59, 59) if fin else dt.time(0, 0), PARIS).isoformat()


def densifier(c, pas=50):
    """Un point tous les 50 m au plus : Waze recale mieux un tracé à plusieurs points par portion de rue."""
    out = [c[0]]
    for a, b in zip(c, c[1:]):
        n = int(metres(a, b) // pas)
        out += [[a[0] + (b[0] - a[0]) * k / (n + 1), a[1] + (b[1] - a[1]) * k / (n + 1)] for k in range(1, n + 1)] + [b]
    return out


def flux_waze(travaux):
    incidents = []
    for x in travaux:
        if not x.get("troncon") or x.get("gene") not in WAZE:
            continue
        titre = x["titre"]
        incidents.append({"id": f"filanea-{x['id']}", "type": WAZE[x["gene"]][0], "subtype": WAZE[x["gene"]][1],
                          "polyline": " ".join(f"{lat:.6f} {lon:.6f}" for lon, lat in densifier(x["troncon"])),
                          "street": x["rue"], "direction": "BOTH_DIRECTIONS",
                          "starttime": heure_waze(x["debut"], False), "endtime": heure_waze(x["fin"], True),
                          # moins de 40 caractères, conseille Waze
                          "description": titre if len(titre) <= 40 else titre[:39].rstrip() + "…"})
    return {"incidents": incidents}


JOURS_OSM = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
MOIS_OSM = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def valider_marche(d, ctx):
    jours = d.get("jours")
    if not isinstance(jours, list) or not jours or not all(isinstance(j, int) and not isinstance(j, bool) and 0 <= j <= 6 for j in jours):
        raise Refus(400, "choisissez au moins un jour de marché")
    h_debut, h_fin = heure(d, "heure_debut"), heure(d, "heure_fin")
    if not h_debut or not h_fin:
        raise Refus(400, "indiquez l'heure de début et l'heure de fin du marché")
    if h_fin <= h_debut:
        raise Refus(400, "l'heure de fin précède l'heure de début")
    m1, m2 = d.get("mois_debut"), d.get("mois_fin")
    if m1 in (None, "") and m2 in (None, ""):
        m1 = m2 = None
    elif not all(isinstance(m, int) and not isinstance(m, bool) and 1 <= m <= 12 for m in (m1, m2)):
        raise Refus(400, "saison invalide : choisissez le premier et le dernier mois")
    elif (m2 - m1) % 12 == 11:  # les douze mois : toute l'année
        m1 = m2 = None
    lat, lon = position(d, ctx, "indiquez où se tient le marché")
    return {"nom": texte(d, "nom", 90), "jours": sorted(set(jours)), "heure_debut": h_debut, "heure_fin": h_fin,
            "mois_debut": m1, "mois_fin": m2, "lat": lat, "lon": lon,
            "adresse": texte(d, "adresse", 160, requis=False), "produits": texte(d, "produits", 300, requis=False)}


def horaires_marche(x):
    """Horaires OpenStreetMap d'un marché : « Tu,Sa 08:00-12:30 », « Apr-Oct Sa 08:00-12:30; Nov-Mar off »."""
    j, plages = x["jours"], []
    i = 0
    while i < len(j):  # jours consécutifs regroupés : « Mo-Fr »
        k = i
        while k + 1 < len(j) and j[k + 1] == j[k] + 1:
            k += 1
        plages += [f"{JOURS_OSM[j[i]]}-{JOURS_OSM[j[k]]}"] if k - i >= 2 else [JOURS_OSM[n] for n in j[i:k + 1]]
        i = k + 1
    regle = f"{','.join(plages)} {x['heure_debut']}-{x['heure_fin']}"
    m1, m2 = x.get("mois_debut"), x.get("mois_fin")
    if not m1:
        return regle
    saison = MOIS_OSM[m1 - 1] if m1 == m2 else f"{MOIS_OSM[m1 - 1]}-{MOIS_OSM[m2 - 1]}"
    a, b = m2 % 12 + 1, (m1 - 2) % 12 + 1  # mois hors saison
    hors = MOIS_OSM[a - 1] if a == b else f"{MOIS_OSM[a - 1]}-{MOIS_OSM[b - 1]}"
    return f"{saison} {regle}; {hors} off"


def marche_en_lieu(x):
    return {"id": x["id"], "commune": x["commune"], "nom": x["nom"], "cat": "commerces", "type": "Marché", "marche": True,
            "lat": x["lat"], "lon": x["lon"], "adresse": x.get("adresse", ""), "horaires": horaires_marche(x),
            "tel": "", "web": "", "description": x.get("produits", ""), "photo": ""}


# ------------------------------------------------------------------ parcours à pied et à vélo

# Calcul des chemins : moteurs OSRM à nous par territoire (variable CHEMINS, JSON : {"paysdegex": {"pied": "http://…:5000",
# "velo": "…"}}, voir compose.yml) ; à défaut, serveurs publics de démonstration de FOSSGIS (usage limité, sans garantie).
ROUTAGE_PUBLIC = {"pied": "https://routing.openstreetmap.de/routed-foot", "velo": "https://routing.openstreetmap.de/routed-bike",
                  # tronçons de travaux (flux Waze) : le tracé suit les routes ouvertes aux voitures
                  "voiture": "https://routing.openstreetmap.de/routed-car"}
OSRM_PROFILS = {"pied": "foot", "velo": "bike", "voiture": "driving"}
try:
    CHEMINS = json.loads(os.environ.get("CHEMINS") or "{}")
except ValueError:
    CHEMINS = {}


def moteur(territoire, profil):
    return (CHEMINS.get(territoire) or {}).get(profil) or ROUTAGE_PUBLIC[profil]
MAX_ETAPES, MAX_POINTS, MAX_METRES = 60, 1200, 60000


def point(v, ctx):
    """[lon, lat] fini et dans le territoire (un parcours peut déborder de la commune)."""
    if not (isinstance(v, (list, tuple)) and len(v) == 2 and all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) for x in v)):
        raise Refus(400, "coordonnées invalides")
    b = ctx["bbox"]
    if not (b[0] - 0.05 <= v[0] <= b[2] + 0.05 and b[1] - 0.05 <= v[1] <= b[3] + 0.05):
        raise Refus(400, "un point sort du territoire")
    return [round(v[0], 6), round(v[1], 6)]


def metres(a, b):
    return math.hypot((b[0] - a[0]) * 111320 * math.cos(math.radians(a[1])), (b[1] - a[1]) * 110540)


def simplifier(c, tol=2.0):
    """Douglas-Peucker, tolérance en mètres."""
    if len(c) < 3:
        return c
    kx = 111320 * math.cos(math.radians(c[0][1]))
    p = [(x * kx, y * 110540) for x, y in c]
    garde, pile = {0, len(c) - 1}, [(0, len(c) - 1)]
    while pile:
        i, j = pile.pop()
        dx, dy = p[j][0] - p[i][0], p[j][1] - p[i][1]
        n2, pire, k = dx * dx + dy * dy, tol, None
        for q in range(i + 1, j):
            t = max(0, min(1, ((p[q][0] - p[i][0]) * dx + (p[q][1] - p[i][1]) * dy) / n2)) if n2 else 0
            d = math.hypot(p[q][0] - p[i][0] - t * dx, p[q][1] - p[i][1] - t * dy)
            if d > pire:
                pire, k = d, q
        if k is not None:
            garde.add(k)
            pile += [(i, k), (k, j)]
    return [c[i] for i in sorted(garde)]


def forme(c, longueur):
    """« boucle » : le parcours revient à son départ en entourant une surface ; sinon « aller-retour » ou « simple »."""
    if metres(c[0], c[-1]) > 40:
        return "simple"
    kx = 111320 * math.cos(math.radians(c[0][1]))
    p = [((x - c[0][0]) * kx, (y - c[0][1]) * 110540) for x, y in c]
    aire = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(p, p[1:]))) / 2
    return "boucle" if aire > 0.008 * longueur ** 2 else "aller-retour"


MAX_PHOTOS_PARCOURS = 8


def photos_parcours(d, photos_dir):
    """Galerie d'un parcours : photos déjà envoyées par la route photos, dans l'ordre choisi (la première sert de vignette),
    chacune avec une légende facultative (texte de remplacement de l'image)."""
    liste = d.get("photos") or []
    if not isinstance(liste, list) or len(liste) > MAX_PHOTOS_PARCOURS:
        raise Refus(400, f"{MAX_PHOTOS_PARCOURS} photos au plus")
    vues, propres = set(), []
    for x in liste:
        if not isinstance(x, dict):
            raise Refus(400, "photo invalide")
        nom = nom_photo(x, photos_dir)
        if not nom or nom in vues:
            continue
        vues.add(nom)
        propres.append({"photo": nom, "legende": texte(x, "legende", 120, requis=False)})
    return propres


def droits_photos(doc, d, ancien, email, now, nom_commune):
    """Comme droits_photo, pour chaque photo d'une galerie : une photo déjà publiée garde sa confirmation d'origine."""
    avant = {x["photo"]: x.get("droits") for x in (ancien.get("photos") or []) if x.get("droits")}
    for x in doc.get("photos", []):
        if avant.get(x["photo"]):
            x["droits"] = avant[x["photo"]]
        elif d.get("photos_droits"):
            x["droits"] = {"email": email, "date": now}
        else:
            raise Refus(400, "confirmez que la mairie a le droit de publier ces photos")
    if doc.get("photos"):
        doc["photo_credit"] = texte(d, "photo_credit", 80, requis=False) or f"Mairie {'d’' if nom_commune[:1].lower() in 'aeiouyhéèêâîô' else 'de '}{nom_commune}"


def valider_parcours(d, ctx, photos_dir=None):
    usage = d.get("usage")
    if usage not in ("pied", "velo", "mixte"):
        raise Refus(400, "usage inconnu")
    etapes, troncons = d.get("etapes"), d.get("troncons")
    if not isinstance(etapes, list) or not 2 <= len(etapes) <= MAX_ETAPES:
        raise Refus(400, f"il faut de 2 à {MAX_ETAPES} points")
    if not isinstance(troncons, list) or len(troncons) != len(etapes) - 1:
        raise Refus(400, "tracé incomplet")
    etapes, propres, coords = [point(e, ctx) for e in etapes], [], []
    for t in troncons:
        if not isinstance(t, dict) or not isinstance(t.get("coords"), list) or not 2 <= len(t["coords"]) <= 4000:
            raise Refus(400, "tracé incomplet")
        c = simplifier([point(x, ctx) for x in t["coords"]])
        routes = [x[:60] for x in (t.get("routes") or []) if isinstance(x, str)][:10]
        if coords and metres(coords[-1], c[0]) > 150:
            raise Refus(400, "le tracé n'est pas continu")
        propres.append({"coords": c, "libre": bool(t.get("libre")), "routes": routes})
        coords += c if not coords or coords[-1] != c[0] else c[1:]
    if len(coords) > MAX_POINTS:
        raise Refus(400, "tracé trop détaillé : faites-en deux parcours")
    longueur = sum(metres(a, b) for a, b in zip(coords, coords[1:]))
    if not 50 <= longueur <= MAX_METRES:
        raise Refus(400, "longueur hors limites (50 m à 60 km)")
    verifie_le = date_iso(d, "verifie_le") if d.get("verifie_le") else ""
    if verifie_le > today().isoformat():
        raise Refus(400, "la date de vérification est dans le futur")
    publie = bool(d.get("publie"))
    if publie and not verifie_le:
        raise Refus(400, "indiquez quand le parcours a été vérifié sur le terrain avant de le publier")
    return {"nom": texte(d, "nom", 80), "texte": texte(d, "texte", 400, requis=False), "usage": usage, "publie": publie, "verifie_le": verifie_le,
            "etapes": etapes, "troncons": propres, "coords": coords, "metres": round(longueur), "forme": forme(coords, longueur),
            **({"photos": photos} if (photos := photos_parcours(d, photos_dir)) else {}),
            **(profil_altitude(coords) or {})}


# Altitudes : service public de l'IGN (Géoplateforme, sans clé). Seul le tracé lui est envoyé, une fois, à l'enregistrement.
ALTIMETRIE = "https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json"


def profil_altitude(coords):
    """Profil [[mètres depuis le départ, altitude], …] (150 points au plus), montée et descente cumulées ; None si indisponible."""
    cumul = [0.0]
    for a, b in zip(coords, coords[1:]):
        cumul.append(cumul[-1] + metres(a, b))
    total = cumul[-1]
    if total < 50:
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
        req = urllib.request.Request(ALTIMETRIE, data=corps, headers={"Content-Type": "application/json", "User-Agent": "filanea-mairie"})
        with urllib.request.urlopen(req, timeout=15) as rep:
            z = json.loads(rep.read(1_000_000))["elevations"]
        if len(z) != len(points) or any(not isinstance(v, (int, float)) or v < -100 or v > 5000 for v in z):
            raise ValueError("altitudes incohérentes")
    except (OSError, ValueError, KeyError, TypeError) as e:
        log("altitudes indisponibles", repr(e))
        return None
    # cumul avec un seuil de 3 m : le bruit du modèle de terrain ne compte pas comme du dénivelé
    montee = descente = 0.0
    ref = z[0]
    for v in z[1:]:
        if v - ref >= 3:
            montee, ref = montee + v - ref, v
        elif ref - v >= 3:
            descente, ref = descente + ref - v, v
    return {"profil": [[round(d), round(v, 1)] for (d, _, _), v in zip(points, z)], "montee": round(montee), "descente": round(descente)}


def route_osrm(territoire, profil, a, b):
    url = f"{moteur(territoire, profil).rstrip('/')}/route/v1/{OSRM_PROFILS[profil]}/{a[0]},{a[1]};{b[0]},{b[1]}?overview=full&geometries=geojson&steps=true"
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "filanea-mairie"}), timeout=10) as rep:
        return json.loads(rep.read(2_000_000))


def suivre_chemins(d, ctx):
    """Tracé par les chemins entre deux points (moteur OSRM du territoire), avec les routes numérotées empruntées.
    « Les deux » suit le profil vélo : un chemin praticable à vélo l'est presque toujours à pied, l'inverse non (sentiers).
    « voiture » : tronçon de travaux, avec le nom des rues suivies (Waze veut une seule rue par tronçon)."""
    profil = d.get("usage") if d.get("usage") in ("pied", "voiture") else "velo"
    a, b = point(d.get("a"), ctx), point(d.get("b"), ctx)
    if profil == "voiture" and metres(a, b) < 30:
        raise Refus(422, "début et fin trop proches, 30 m au moins : précisez les numéros, ou pointez sur la carte")
    try:
        doc, inverse = route_osrm(ctx.get("territoire"), profil, a, b), False
        # sens unique : de a vers b, le moteur peut faire le tour du quartier ; le tronçon se lit alors de b vers a
        if profil == "voiture" and doc["routes"][0]["distance"] > 2 * metres(a, b) + 150:
            inv = route_osrm(ctx.get("territoire"), profil, b, a)
            if inv["routes"][0]["distance"] < doc["routes"][0]["distance"]:
                doc, inverse = inv, True
        route = doc["routes"][0]
        coords = [[round(x, 6), round(y, 6)] for x, y in route["geometry"]["coordinates"]]
        refs, noms = {}, {}
        for s in route["legs"][0]["steps"]:
            for ref in (s.get("ref") or "").split(";"):
                if re.match(r"^[DNA] ?\d", ref.strip()):
                    refs[ref.strip()] = refs.get(ref.strip(), 0) + s["distance"]
            if s.get("name"):
                noms[s["name"]] = noms.get(s["name"], 0) + s["distance"]
        ecarts = [w["distance"] for w in doc["waypoints"]]
    except (OSError, ValueError, KeyError, IndexError, TypeError) as e:
        log("suivi des chemins impossible", repr(e))
        raise Refus(502, "calcul du chemin indisponible")
    if max(ecarts) > 80 or len(coords) < 2:
        raise Refus(422, "aucune route connue à cet endroit" if profil == "voiture" else "aucun chemin connu à cet endroit")
    if profil == "voiture":
        if route["distance"] > 2 * metres(a, b) + 150:
            raise Refus(422, "le tracé fait un détour : placez le début et la fin sur la même rue, ou découpez le tronçon")
        coords = simplifier(coords[::-1] if inverse else coords)
        return {"coords": coords, "metres": round(route["distance"]),
                "rues": [{"nom": n, "metres": round(m)} for n, m in sorted(noms.items(), key=lambda x: -x[1]) if m >= 20]}
    # simplifié dès maintenant (comme à l'enregistrement) : un long parcours tient dans la limite d'envoi de 64 Ko
    return {"coords": simplifier(coords), "routes": [f"{k} ({round(m / 10) * 10:.0f} m)" for k, m in refs.items() if m >= 30]}


def lieux_osm(pois, garder):
    """Lieux d'OpenStreetMap et des annuaires publics que la mairie ou l'intercommunalité peut corriger ou masquer."""
    return [{"cle": cle_lieu((p[6] if len(p) > 6 else {}).get("n") or p[0], p[4], p[5]), "nom": p[0], "cat": p[1], "type": p[2], "lat": p[4], "lon": p[5],
             "horaires": (p[6] if len(p) > 6 else {}).get("h", ""), "tel": (p[6] if len(p) > 6 else {}).get("t", ""), "web": (p[6] if len(p) > 6 else {}).get("w", ""),
             # couches pratiques : emplacement, places, prises… (distingue « Défibrillateur » de « Défibrillateur »)
             "details": (p[6] if len(p) > 6 else {}).get("d", []),
             # élément OpenStreetMap d'origine (« node/123 ») ; absent pour un lieu repris des seuls annuaires publics
             "ref": (p[6] if len(p) > 6 else {}).get("o", "")}
            for p in pois.get("pois", []) if garder(p)]


# lieux qu'une intercommunalité gère d'ordinaire (catégorie, type) : les autres restent aux mairies
LIEUX_AGGLO_CATS = {"dechets"}
LIEUX_AGGLO_TYPES = {"Office de tourisme", "Déchetterie", "Piscine", "Médiathèque", "Gare routière"}


def contexte_agglo(slug):
    """Intercommunalité : lignes de bus et de car du territoire (pas les trains), arrêts de ses communes actives,
    lieux qu'elle gère d'ordinaire."""
    e = agglos()[slug]
    t = e["territoire"]
    net = lire_json(os.path.join(DONNEES_DIR, t, "network.json"), {})
    pois = lire_json(os.path.join(DONNEES_DIR, t, "pois.json"), {"pois": [], "categories": []})
    mb = membres(e)
    noms = {sans_accent(m["nom"]) for m in mb}
    lignes = sorted(({"code": r[0], "nom": r[1], "couleur": "#" + r[2], "texte": "#" + r[3]} for r in net.get("routes", []) if r[0] and r[4] != "train"),
                    key=lambda l: (len(l["code"]), l["code"]))
    lignes = list({l["code"]: l for l in lignes}.values())
    arrets = set()
    for m in mb:
        if m["slug"]:
            w = lire_json(os.path.join(DONNEES_DIR, t, f"widget-{m['slug']}.json"), {})
            arrets |= {x["name"] for x in w.get("stops", [])} | set(communes()[m["slug"]].get("poles", []))
    gerable = lambda p: sans_accent(p[3]) in noms and (p[1] in LIEUX_AGGLO_CATS or p[2] in LIEUX_AGGLO_TYPES or any(  # noqa: E731
        sans_accent(e["nom"]) in sans_accent(d) for d in (p[6] if len(p) > 6 else {}).get("d", [])))
    with db() as c:
        couches = [categorie_couche(dict(json.loads(r["data"]), id=r["id"])) for r in c.execute("SELECT * FROM couches WHERE commune=? ORDER BY json_extract(data,'$.nom')", (slug,))]
    return {"slug": slug, "nom": e["nom"], "genre": "agglo", "commune_ban": "", "territoire": t, "reseau": net.get("tenant", {}).get("name", t),
            "bbox": net.get("tenant", {}).get("bbox", [-180, -90, 180, 90]), "center": net.get("tenant", {}).get("center"),
            "lignes": lignes, "lignes_codes": {l["code"] for l in lignes}, "arrets": sorted(arrets), "arrets_noms": arrets,
            "osm": lieux_osm(pois, gerable), "categories": pois.get("categories", []), "couches": couches,
            "evt_categories": [{"id": k, "label": v} for k, v in EVT_CATEGORIES.items()],
            "genes": [{"id": k, "label": v} for k, v in GENES.items()]}


def contexte(slug):
    """Lignes, arrêts et lieux OpenStreetMap d'une commune (données en ligne)."""
    if slug in agglos():
        return contexte_agglo(slug)
    e = communes()[slug]
    t = e["territoire"]
    net = lire_json(os.path.join(DONNEES_DIR, t, "network.json"), {})
    w = lire_json(os.path.join(DONNEES_DIR, t, f"widget-{slug}.json"), {})
    pois = lire_json(os.path.join(DONNEES_DIR, t, "pois.json"), {"pois": [], "categories": []})
    # lignes et arrêts de la commune (ceux de son encart) : un message les cible pour s'afficher sur leurs fiches
    lignes = [{"code": r["short"], "nom": r["long"], "couleur": r["color"], "texte": r["text"]} for r in w.get("routes", [])]
    arrets = sorted({s["name"] for s in w.get("stops", [])} | set(e.get("poles", [])))
    # clé de masquage : nom d'origine du lieu (« Crèche »), même s'il est affiché précisé par sa commune (« Crèche, Annonay »)
    osm = lieux_osm(pois, lambda p: p[3] == (e.get("commune_osm") or e["nom"]))
    with db() as c:
        couches = [categorie_couche(dict(json.loads(r["data"]), id=r["id"])) for r in c.execute("SELECT * FROM couches WHERE commune=? ORDER BY json_extract(data,'$.nom')", (slug,))]
    # « commune_ban » : nom de la commune pour la Base adresse nationale (peut différer du nom affiché de la commune)
    return {"slug": slug, "nom": e["nom"], "genre": "commune", "commune_ban": e.get("commune_osm") or e["nom"], "territoire": t, "reseau": net.get("tenant", {}).get("name", t),
            "bbox": net.get("tenant", {}).get("bbox", [-180, -90, 180, 90]), "center": net.get("tenant", {}).get("center"),
            "lignes": lignes, "lignes_codes": {l["code"] for l in lignes}, "arrets": arrets, "arrets_noms": set(arrets),
            "osm": osm, "categories": pois.get("categories", []), "couches": couches,
            "evt_categories": [{"id": k, "label": v} for k, v in EVT_CATEGORIES.items()],
            "genes": [{"id": k, "label": v} for k, v in GENES.items()]}


def progres(slug):
    """Premiers pas de la commune dans l'espace mairie (rubrique « Bien démarrer ») : ce qu'elle a déjà fait."""
    with db() as c:
        n = lambda q: c.execute(q, {"s": slug}).fetchone()[0]  # noqa: E731
        return {"lieux": n("SELECT (SELECT COUNT(*) FROM lieux WHERE commune=:s) + (SELECT COUNT(*) FROM corrections WHERE commune=:s)"
                           " + (SELECT COUNT(*) FROM masques WHERE commune=:s)"),
                # événement publié, ou agenda du site de la mairie repris
                "evenements": n("SELECT (SELECT COUNT(*) FROM evenements WHERE commune=:s AND json_extract(data,'$.publie'))"
                                " + (SELECT COUNT(*) FROM sources_agenda WHERE commune=:s)"),
                "messages": n("SELECT COUNT(*) FROM messages WHERE commune=:s")}


def cle_lieu(nom, lat, lon):
    return f"{nom}|{lat:.5f}|{lon:.5f}"


# ------------------------------------------------------------------ retour vers OpenStreetMap (étape M6, ADR-032)
# Les corrections des mairies sont proposées en notes OpenStreetMap : des contributeurs bénévoles les vérifient et
# corrigent la carte. Seuls le nom, la catégorie, la position, les horaires, le téléphone et le site partent ; la
# description et la photo restent à la mairie.

NOTE_MAX = 2000


def lien_osm(lat, lon):
    return f"https://www.openstreetmap.org/?mlat={lat:.6f}&mlon={lon:.6f}#map=19/{lat:.6f}/{lon:.6f}"


def texte_note(p, corr, nom_commune, categories):
    """Texte de la note pour un lieu corrigé ; vide quand rien ne concerne OpenStreetMap (description ou photo seules)."""
    label = lambda c: next((x["label"] for x in categories if x["id"] == c), c)  # noqa: E731
    cite = lambda v: f"« {v} »" if v else "(rien)"  # noqa: E731
    lignes = []
    if "nom" in corr:
        lignes.append(f"- Nom : {cite(p['nom'])} → {cite(corr['nom'])}")
    if "cat" in corr:
        lignes.append(f"- Type de lieu selon la mairie : {label(corr['cat'])} (au lieu de : {label(p['cat'])})")
    if "lat" in corr or "lon" in corr:
        lat, lon = corr.get("lat", p["lat"]), corr.get("lon", p["lon"])
        lignes.append(f"- Position : à déplacer d'environ {round(metres((p['lon'], p['lat']), (lon, lat)))} m, ici : {lien_osm(lat, lon)}")
    for k, nom in (("horaires", "Horaires"), ("tel", "Téléphone"), ("web", "Site")):
        if k in corr:
            lignes.append(f"- {nom} : {cite(p.get(k, ''))} → {cite(corr[k])}")
    if not lignes:
        return ""
    # sans élément d'origine (lieu repris d'un annuaire public, ou données d'avant l'ajout de l'élément) : sa position
    lieu = f"https://www.openstreetmap.org/{p['ref']}" if p.get("ref") else f"ici : {lien_osm(p['lat'], p['lon'])}"
    return (f"Proposition de la mairie {de_commune(nom_commune)}, transmise par Filanea (filanea.fr). À vérifier avant de modifier la carte.\n"
            f"Lieu : « {p['nom']} », {lieu}\n" + "\n".join(lignes) + "\n"
            "Ces informations viennent de la mairie ; elles n'ont pas été vérifiées sur place.")[:NOTE_MAX]


def osm_requete(chemin, donnees=None):
    """Appel à l'API OpenStreetMap (formulaire en POST, lecture en GET) ; réponse GeoJSON."""
    entetes = {"User-Agent": "Filanea espace mairie (filanea.fr)"}
    if OSM_JETON and donnees is not None:
        entetes["Authorization"] = f"Bearer {OSM_JETON}"
    corps = urllib.parse.urlencode(donnees).encode() if donnees is not None else None
    req = urllib.request.Request(f"{OSM_API}/api/0.6/{chemin}", data=corps, headers=entetes, method="POST" if corps else "GET")
    with urllib.request.urlopen(req, timeout=15) as rep:
        return json.loads(rep.read(500_000))


def envoyer_note(lat, lon, texte_):
    """Crée la note ; renvoie son numéro."""
    if not OSM_API:
        raise Refus(503, "l'envoi vers OpenStreetMap n'est pas activé sur ce serveur")
    try:
        r = osm_requete("notes.json", {"lat": f"{lat:.6f}", "lon": f"{lon:.6f}", "text": texte_})
        return int(r["properties"]["id"])
    except (OSError, ValueError, KeyError, TypeError) as e:
        log("note OpenStreetMap impossible", repr(e))
        raise Refus(502, "OpenStreetMap ne répond pas, réessayez plus tard")


def suivre_notes(n=50):
    """Met à jour l'état des notes encore ouvertes (vérifiées au plus une fois toutes les 6 heures)."""
    if not OSM_API:
        return
    limite = (dt.datetime.now(PARIS) - dt.timedelta(hours=6)).isoformat(timespec="seconds")
    with db() as c:
        notes = [r["note"] for r in c.execute("SELECT note FROM notes_osm WHERE statut='open' AND (verifie IS NULL OR verifie < ?) ORDER BY verifie LIMIT ?", (limite, n))]
    for note in notes:
        maintenant = dt.datetime.now(PARIS).isoformat(timespec="seconds")
        try:
            pr = osm_requete(f"notes/{note}.json")["properties"]
            statut, ferme = pr.get("status", "open"), (pr.get("closed_at") or "")[:10]
        except urllib.error.HTTPError as e:
            # note masquée par la modération : l'API répond 410
            if e.code not in (404, 410):
                continue
            statut, ferme = "hidden", ""
        except (OSError, ValueError, KeyError, TypeError) as e:
            log("suivi des notes OpenStreetMap", repr(e))
            return
        with db() as c:
            c.execute("UPDATE notes_osm SET statut=?, ferme=?, verifie=? WHERE note=?", (statut, ferme, maintenant, note))


def notes_commune(slug):
    """Dernière note envoyée pour chaque lieu corrigé de la commune, par clé du lieu."""
    with db() as c:
        rows = c.execute("SELECT * FROM notes_osm WHERE commune=? ORDER BY envoye", (slug,)).fetchall()
    return {r["cle"]: {"note": r["note"], "envoye": r["envoye"][:10], "statut": r["statut"], "ferme": r["ferme"] or "", "texte": r["texte"]} for r in rows}


# ------------------------------------------------------------------ statistiques (usage.log)

def stats(slug, mois):
    """Affichages de l'encart de la commune et clics vers l'application, par jour du mois et sur 6 mois."""
    try:
        y, m = map(int, mois.split("-"))
        debut = dt.date(y, m, 1)
    except ValueError:
        raise Refus(400, "mois invalide")
    fin = (debut.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
    six = (debut - dt.timedelta(days=150)).replace(day=1)
    par_jour = collections.Counter()
    par_mois = collections.Counter()
    formats, sites, appareils = collections.Counter(), collections.Counter(), collections.Counter()
    clics = collections.Counter()
    try:
        fh = open(USAGE_LOG, encoding="utf-8", errors="replace") if USAGE_LOG else None
    except OSError:
        fh = None
    if fh:
        with fh:
            for line in fh:
                p = champs_usage(line)
                if len(p) not in (8, 9):
                    continue
                # champs « valeur- » ; un paramètre absent s'écrit « - », d'où « -- »
                champ = lambda v: "" if v in ("-", "--") else (v[:-1] if v.endswith("-") else v)
                commune = champ(p[5])
                if commune != slug:
                    continue
                try:
                    jour = dt.datetime.fromisoformat(p[0]).astimezone(PARIS).date()
                except ValueError:
                    continue
                if not (six <= jour < fin):
                    continue
                src = champ(p[6])
                cle_mois = f"{jour:%Y-%m}"
                if p[1] == "encart":
                    par_mois[cle_mois] += 1
                    if jour >= debut:
                        par_jour[jour.isoformat()] += 1
                        formats[(champ(p[8]) if len(p) == 9 else "") or "complet"] += 1
                        sites[p[3].removeprefix("www.") if p[3] != "-" else "lien direct"] += 1
                        appareils[p[7]] += 1
                elif p[1] == "appli" and src.startswith("encart"):
                    clics[cle_mois] += 1
    jours = []
    d = debut
    while d < fin:
        jours.append({"jour": d.isoformat(), "affichages": par_jour[d.isoformat()]})
        d += dt.timedelta(days=1)
    mois_liste = []
    d = six
    while d < fin:
        k = f"{d:%Y-%m}"
        mois_liste.append({"mois": k, "affichages": par_mois[k], "clics": clics[k]})
        d = (d.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
    return {"mois": mois, "jours": jours, "historique": mois_liste,
            "formats": formats.most_common(), "sites": sites.most_common(10), "appareils": appareils.most_common()}


# ------------------------------------------------------------------ consultations (bilan d'usage, sans traceur)
# L'application envoie, par lots, ce qui a été ouvert : fiche d'un lieu, d'un événement, d'une balade, « Comment y aller »,
# recherche restée sans résultat. Rien n'est lu ni écrit sur l'appareil, aucune adresse IP ni heure n'est gardée :
# seulement un compteur par mois, territoire, commune de la carte ouverte, type et élément (docs/decisions-techniques.md).
TYPES_MESURE = ("lieu", "evenement", "balade", "itineraire", "recherche")
SEUIL_RECHERCHE = 3  # une recherche n'est montrée à la mairie qu'une fois faite 3 fois dans le mois (jamais une recherche isolée)
_purge = {"mois": ""}


def recherche_normalisee(q):
    """Recherche sans résultat, réduite à des mots : minuscules, sans accent, sans chiffres (numéro de rue, téléphone),
    3 à 40 caractères ; vide si elle ressemble à une adresse e-mail."""
    if not isinstance(q, str) or "@" in q:
        return ""
    q = re.sub(r"\s+", " ", re.sub(r"[^a-z' -]+", " ", sans_accent(q).lower())).strip(" '-")
    return q if 3 <= len(q) <= 40 else ""


def valider_mesure(d):
    t = d.get("territoire")
    if not isinstance(t, str) or not re.fullmatch(r"[a-z0-9-]{1,40}", t) or not os.path.isdir(os.path.join(DONNEES_DIR, t)):
        raise Refus(400, "territoire inconnu")
    commune = d.get("commune") or ""
    if not isinstance(commune, str) or (commune and not re.fullmatch(r"\d[\dAB]\d{3}", commune)):
        raise Refus(400, "commune inconnue")
    evts = d.get("evts")
    if not isinstance(evts, list) or len(evts) > 30:
        raise Refus(400, "liste attendue (30 au plus)")
    propre = lambda v: re.sub(r"[\x00-\x1f\x7f]+", " ", v).strip()[:80] if isinstance(v, str) else ""
    out = []
    for e in evts:
        if not isinstance(e, dict) or e.get("type") not in TYPES_MESURE:
            continue
        if e["type"] == "recherche":
            cle = libelle = recherche_normalisee(e.get("cle"))
        else:
            cle = propre(e.get("cle"))
            libelle = propre(e.get("libelle")) or cle
        if cle:
            out.append((e["type"], cle, libelle))
    return t, commune, out


def compter(territoire, commune, evts):
    mois = f"{today():%Y-%m}"
    with LOCK, db() as c:
        for typ, cle, libelle in evts:
            c.execute("INSERT INTO consultations VALUES (?,?,?,?,?,?,1) ON CONFLICT(mois, territoire, commune, type, cle) "
                      "DO UPDATE SET n = n + 1, libelle = excluded.libelle", (mois, territoire, commune, typ, cle, libelle))
        if _purge["mois"] != mois:  # 25 mois gardés, comme les statistiques de l'encart
            _purge["mois"] = mois
            y, m = today().year, today().month - 25
            c.execute("DELETE FROM consultations WHERE mois < ?", (f"{y + (m - 1) // 12}-{(m - 1) % 12 + 1:02d}",))


LIBELLE_MESURE = {"lieu": "Lieu", "evenement": "Événement", "balade": "Balade", "itineraire": "Comment y aller", "recherche": "Recherche sans résultat"}


def relayer_matomo(territoire, insee, evts):
    """Fiches ouvertes sur la carte d'une commune qui a choisi Matomo : transmises à son outil, comme des pages vues."""
    if not insee or not evts:
        return
    slug = next((s_ for s_, code in insee_des_communes().items() if code == insee and communes().get(s_, {}).get("territoire") == territoire), None)
    if not slug:
        return
    with db() as c:
        r = c.execute("SELECT data FROM identites WHERE commune=?", (slug,)).fetchone()
    cfg = json.loads(r["data"]).get("mesure", {}) if r else {}
    if cfg.get("outil") != "matomo":
        return
    base = f"{ORIGIN}/?" + urllib.parse.urlencode({"reseau": territoire, "commune": insee})
    envoyer_matomo(cfg, [{"url": f"{base}#{typ}", "titre": f"{LIBELLE_MESURE[typ]} / {libelle}", **({"recherche": cle} if typ == "recherche" else {})}
                         for typ, cle, libelle in evts])


def consultations(slug, mois):
    """Ce qu'ont ouvert les habitants sur la carte de la commune ce mois-là : 10 premiers éléments par type, totaux ;
    recherches sans résultat seulement à partir de SEUIL_RECHERCHE."""
    e, insee = communes().get(slug), insee_des_communes().get(slug)
    if not e or not insee:
        return {}
    with db() as c:
        rows = c.execute("SELECT type, libelle, n FROM consultations WHERE mois=? AND territoire=? AND commune=? ORDER BY n DESC, libelle",
                         (mois, e["territoire"], insee)).fetchall()
    top = {t: [] for t in TYPES_MESURE}
    totaux = collections.Counter()
    for r in rows:
        totaux[r["type"]] += r["n"]
        if (r["type"] != "recherche" or r["n"] >= SEUIL_RECHERCHE) and len(top[r["type"]]) < 10:
            top[r["type"]].append([r["libelle"], r["n"]])
    return {"top": top, "totaux": {t: totaux[t] for t in TYPES_MESURE}, "seuil_recherche": SEUIL_RECHERCHE}


def champs_usage(ligne):
    """Champs d'une ligne du journal d'usage ; un compte vide (visiteur sans identifiant) ne décale pas les suivants."""
    return [v or "-" for v in ligne.rstrip("\n").split(" ")]


def affichages_du_mois(mois):
    """Affichages des encarts du mois, par commune (rubrique « Communes » de l'intercommunalité)."""
    n = collections.Counter()
    try:
        fh = open(USAGE_LOG, encoding="utf-8", errors="replace") if USAGE_LOG else None
    except OSError:
        fh = None
    if fh:
        with fh:
            for line in fh:
                p = champs_usage(line)
                if len(p) in (8, 9) and p[1] == "encart" and p[0][:7] == mois:
                    n[p[5][:-1] if p[5].endswith("-") else p[5]] += 1
    return n


def activer_commune(agglo, insee, email, nom_agent, auteur):
    """Commune membre activée par son intercommunalité : espace mairie aussitôt, encart à la mise à jour suivante."""
    m = next((x for x in membres(agglo) if x["insee"] == insee), None)
    if not m:
        raise Refus(404, "commune inconnue de l'intercommunalité")
    if email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", email):
        raise Refus(400, "adresse e-mail invalide")
    if m["slug"] and not (email and m["par_agglo"]):
        # commune déjà cliente pour son compte : ses agents, c'est elle (ou nous) qui les choisit
        raise Refus(409, f"{m['nom']} est déjà active" if not email else f"{m['nom']} gère elle-même ses comptes")
    ident = m["slug"]
    if not ident:
        ident = re.sub(r"[^a-z0-9]+", "-", sans_accent(m["nom"])).strip("-")
        if ident in espaces():
            ident = f"{ident}-{insee}"
        doc = lire_json(activees_file(), {"encarts": []})
        doc.setdefault("encarts", []).append({"territoire": agglo["territoire"], "slug": ident, "nom": m["nom"], "insee": insee,
                                              "agglo": agglo["slug"], "active_le": today().isoformat(), "poles": []})
        ecrire_json(activees_file(), doc)
    if email:
        f = os.path.join(ESPACE_DIR, "comptes.json")
        cpt = lire_json(f, {"comptes": []})
        deja = next((c for c in cpt["comptes"] if c["email"].strip().lower() == email), None)
        if deja:
            deja["communes"] = sorted(set(deja.get("communes", [])) | {ident})
        else:
            cpt["comptes"].append({"email": email, "nom": nom_agent or f"Mairie {de_commune(m['nom'])}", "communes": [ident]})
        ecrire_json(f, cpt)
    with db() as c:
        journal(c, auteur, "agent ajouté" if m["slug"] else "commune activée", f"{agglo['slug']} {ident} {insee}" + (f" compte {email}" if email else ""))
        r = c.execute("SELECT url, modifie, auteur FROM agendas_membres WHERE agglo=? AND insee=?", (agglo["slug"], insee)).fetchone()
        if r and not m["slug"]:  # l'agenda du site enregistré par l'intercommunalité devient celui de la commune
            c.execute("INSERT OR IGNORE INTO sources_agenda VALUES (?,?,?,?)", (ident, r["url"], r["modifie"], r["auteur"]))
            c.execute("DELETE FROM agendas_membres WHERE agglo=? AND insee=?", (agglo["slug"], insee))
    return ident, m["nom"]


# ------------------------------------------------------------------ agents de l'espace, gérés par la mairie elle-même
AGENTS_MAX = 20  # par espace


def agents_de(slug):
    """Agents d'un espace (hors équipe Filanea) : e-mail et nom affiché."""
    return sorted(({"email": e, "nom": c.get("nom", "")} for e, c in comptes().items()
                   if slug in c.get("communes", []) and not est_filanea(c)), key=lambda x: x["email"])


def modifier_agents(slug, auteur, ajout=None, retrait=None, nom_agent=""):
    """Ajoute (ou rattache) un agent à l'espace, ou l'en retire ; un compte sans plus aucun espace est supprimé, et ses
    sessions tombent aussitôt (le fichier est relu à chaque requête). Jamais soi-même, jamais un compte de l'équipe."""
    f = os.path.join(ESPACE_DIR, "comptes.json")
    cpt = lire_json(f, {"comptes": []})
    liste = cpt.setdefault("comptes", [])
    trouve = lambda e: next((c for c in liste if c.get("email", "").strip().lower() == e), None)
    if ajout:
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", ajout) or len(ajout) > 200:
            raise Refus(400, "adresse e-mail invalide")
        if len(agents_de(slug)) >= AGENTS_MAX:
            raise Refus(400, f"{AGENTS_MAX} agents au plus par espace : retirez d’abord un compte qui ne sert plus")
        c = trouve(ajout)
        if c and est_filanea(c):
            raise Refus(400, "ce compte a déjà accès à tous les espaces")
        if c and slug in c.get("communes", []):
            raise Refus(409, "cet agent a déjà accès à l’espace")
        if c:
            c["communes"] = sorted(set(c.get("communes", [])) | {slug})
        else:
            liste.append({"email": ajout, "nom": nom_agent or ajout.split("@")[0], "communes": [slug]})
        action, qui = "agent ajouté", ajout
    else:
        if retrait == auteur:
            raise Refus(400, "vous ne pouvez pas retirer votre propre compte : demandez-le à un collègue ou à l’équipe Filanea")
        c = trouve(retrait or "")
        if not c or est_filanea(c) or slug not in c.get("communes", []):
            raise Refus(404, "agent inconnu dans cet espace")
        c["communes"] = [x for x in c["communes"] if x != slug]
        if not c["communes"]:
            liste.remove(c)
        action, qui = "agent retiré", retrait
    ecrire_json(f, cpt)
    with db() as c_:
        journal(c_, auteur, action, f"{slug} compte {qui}")


def envoyer_invitation_agent(email, nom_espace, par):
    """Agent ajouté par un collègue : où se connecter (sans lien de connexion, qui reste demandé par l'agent lui-même)."""
    msg = EmailMessage()
    msg["To"] = email
    nom_service, contact = marque()
    msg["Subject"] = f"Accès à l’espace mairie {nom_service}"
    msg.set_content(
        f"Bonjour,\n\n{par} vous a donné accès à l’espace {nom_espace} sur {nom_service}, pour tenir à jour la carte : "
        "lieux, messages, événements, travaux, balades.\n\n"
        f"Pour vous connecter, ouvrez {ORIGIN}/mairie.html et indiquez cette adresse e-mail : "
        "vous recevrez un lien de connexion, sans mot de passe à retenir.\n\n"
        f"Si vous ne connaissez pas cette personne, ignorez ce message : sans connexion de votre part, rien ne se passe.\n\n"
        f"{nom_service} · {contact}\n")
    envoyer_mail(msg)


def agenda_membre(agglo, insee, url, auteur):
    """Adresse de l'agenda du site d'une commune membre non active, enregistrée (ou retirée, url vide) par son intercommunalité."""
    m = next((x for x in membres(agglo) if x["insee"] == insee), None)
    if not m:
        raise Refus(404, "commune inconnue de l'intercommunalité")
    if m["slug"]:
        raise Refus(409, f"{m['nom']} est active : son agenda se règle dans son espace mairie")
    url = valider_adresse_agenda(url)
    now = dt.datetime.now(PARIS).isoformat(timespec="seconds")
    with LOCK, db() as c:
        if url:
            c.execute("INSERT INTO agendas_membres VALUES (?,?,?,?,?) ON CONFLICT(agglo, insee) DO UPDATE SET url=excluded.url, modifie=excluded.modifie, auteur=excluded.auteur",
                      (agglo["slug"], insee, url, now, auteur))
        else:
            c.execute("DELETE FROM agendas_membres WHERE agglo=? AND insee=?", (agglo["slug"], insee))
        journal(c, auteur, "agenda d'une commune " + ("enregistré" if url else "retiré"), f"{agglo['slug']} {insee} {url}")
    return url



# ------------------------------------------------------------------ notifications (Web Push : docs/notifications-push.md)
# Poussée vide : le service worker de l'appareil (public/sw.js) lit ensuite les messages publics (contenus/<territoire>/
# messages.json) et affiche ceux qui le concernent ; le service de poussée (Google, Apple, Mozilla) ne voit aucun texte.
# Seule la signature VAPID (ES256) est nécessaire : confiée à openssl, Python reste sans bibliothèque.
# Stocké par abonnement : adresse donnée par le navigateur, territoire, commune (INSEE), lignes et arrêts suivis. Ni IP, ni compte.
NOTIF_PAR_JOUR = 3
# services de poussée acceptés (le serveur appelle l'adresse fournie : jamais une autre, contre les requêtes détournées)
NOTIF_HOTES = ("fcm.googleapis.com", ".push.apple.com", ".push.services.mozilla.com", ".notify.windows.com")
NOTIF_TTL = 86400
_vapid = {}


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def vapid_cle():
    """Clé VAPID (P-256) du service, créée au premier besoin dans ESPACE_DIR : (fichier PEM privé, clé publique base64url)."""
    pem = os.path.join(ESPACE_DIR, "vapid.pem")
    if _vapid.get("pem") != pem:
        if not os.path.exists(pem):
            os.makedirs(ESPACE_DIR, exist_ok=True)
            tmp = pem + ".tmp"
            subprocess.run(["openssl", "ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", tmp], check=True, capture_output=True)
            os.chmod(tmp, 0o600)
            os.replace(tmp, pem)
        der = subprocess.run(["openssl", "ec", "-in", pem, "-pubout", "-outform", "DER"], check=True, capture_output=True).stdout
        _vapid.clear()
        _vapid.update(pem=pem, pub=b64u(der[-65:]), jetons={})  # point public non compressé (65 octets) en fin de SubjectPublicKeyInfo
    return _vapid["pem"], _vapid["pub"]


def der_vers_brut(sig):
    """Signature ECDSA DER (SEQUENCE de deux INTEGER) → r‖s sur 32 octets chacun, format attendu par JWS (ES256)."""
    if len(sig) < 8 or sig[0] != 0x30:
        raise ValueError("signature DER attendue")
    i, out = (2 if sig[1] < 0x80 else 2 + (sig[1] & 0x7F)), b""
    for _ in range(2):
        if sig[i] != 0x02:
            raise ValueError("entier DER attendu")
        n = sig[i + 1]
        v = sig[i + 2:i + 2 + n].lstrip(b"\0")
        if len(v) > 32:
            raise ValueError("entier trop long")
        out += v.rjust(32, b"\0")
        i += 2 + n
    return out


def jeton_vapid(aud):
    """En-tête Authorization d'une poussée vers le service `aud` (https://hôte) : jeton signé, gardé une heure."""
    pem, pub = vapid_cle()
    garde = _vapid["jetons"].get(aud)
    if garde and garde[0] > time.time() + 3600 * 11:
        return garde[1]
    exp = int(time.time()) + 12 * 3600
    tete = b64u(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
    corps_ = b64u(json.dumps({"aud": aud, "exp": exp, "sub": f"mailto:{marque()[1]}"}, separators=(",", ":")).encode())
    sig = subprocess.run(["openssl", "dgst", "-sha256", "-sign", pem], input=f"{tete}.{corps_}".encode(), check=True, capture_output=True).stdout
    entete = f"vapid t={tete}.{corps_}.{b64u(der_vers_brut(sig))}, k={pub}"
    _vapid["jetons"][aud] = (exp, entete)
    return entete


def service_accepte(endpoint):
    u = urllib.parse.urlsplit(endpoint)
    hote = (u.hostname or "").lower()
    return (u.scheme == "https" and u.port in (None, 443) and not u.username and not u.password
            and any(hote.endswith(h) if h.startswith(".") else hote == h for h in NOTIF_HOTES))


def valider_abonnement(d):
    endpoint = d.get("endpoint")
    if not isinstance(endpoint, str) or len(endpoint) > 1000 or not service_accepte(endpoint):
        raise Refus(400, "service de notification non pris en charge")
    t = d.get("territoire")
    if not isinstance(t, str) or not re.fullmatch(r"[a-z0-9-]{1,40}", t) or not os.path.isdir(os.path.join(DONNEES_DIR, t)):
        raise Refus(400, "territoire inconnu")
    commune = d.get("commune") or ""
    if not isinstance(commune, str) or (commune and not re.fullmatch(r"\d[\dAB]\d{3}", commune)):
        raise Refus(400, "commune inconnue")
    liste = lambda k, maxi: [x[:maxi] for x in (d.get(k) if isinstance(d.get(k), list) else []) if isinstance(x, str) and x][:40]
    v = {"endpoint": endpoint, "territoire": t, "commune": commune, "alertes": d.get("alertes") is True and bool(commune),
         "perturbations": d.get("perturbations") is True, "lignes": liste("lignes", 40), "arrets": liste("arrets", 120)}
    if not v["alertes"] and not (v["perturbations"] and (v["lignes"] or v["arrets"])):
        raise Refus(400, "rien à suivre : choisissez votre commune ou des favoris")
    return v


def espaces_de_commune(territoire, insee):
    """Espaces dont les messages s'adressent aux habitants de la commune : la commune cliente et ses intercommunalités."""
    if not insee:
        return []
    codes = insee_des_communes()
    out = [s_ for s_, e in communes().items() if e["territoire"] == territoire and codes.get(s_) == insee]
    return out + [s_ for s_, a in agglos().items() if a["territoire"] == territoire and any(m["insee"] == insee for m in a.get("membres", []))]


def communes_cibles(slug):
    """Codes INSEE des habitants visés par les messages de l'espace : la commune, ou toutes les membres de l'intercommunalité."""
    if slug in agglos():
        return {m["insee"] for m in agglos()[slug].get("membres", [])}
    code = insee_des_communes().get(slug)
    return {code} if code else set()


def abonnes_concernes(slug, territoire, m):
    """Adresses des abonnés que le message concerne (même règle que public/sw.js) : une perturbation ciblée va à ceux qui
    suivent ses lignes ou arrêts ; une alerte ou une perturbation sans cible, aux habitants de la commune abonnés aux alertes."""
    with db() as c:
        rows = c.execute("SELECT * FROM abonnements WHERE territoire=?", (territoire,)).fetchall()
    if m["gravite"] == "perturbation" and (m["lignes"] or m["arrets"]):
        return [r["endpoint"] for r in rows if r["perturbations"]
                and (set(json.loads(r["lignes"])) & set(m["lignes"]) or set(json.loads(r["arrets"])) & set(m["arrets"]))]
    if m["gravite"] in ("alerte", "perturbation"):
        cibles = communes_cibles(slug)
        return [r["endpoint"] for r in rows if r["alertes"] and r["commune"] in cibles]
    return []


def envois_restants(slug):
    with db() as c:
        n = c.execute("SELECT COUNT(*) FROM envois WHERE jour=? AND espace=?", (today().isoformat(), slug)).fetchone()[0]
    return max(0, NOTIF_PAR_JOUR - n)


class SansRedirection(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


POUSSEE = urllib.request.build_opener(SansRedirection)


def pousser(endpoint, urgence="normal"):
    """Poussée vide vers un abonné ; renvoie le code HTTP du service (0 : injoignable)."""
    u = urllib.parse.urlsplit(endpoint)
    req = urllib.request.Request(endpoint, data=b"", method="POST", headers={
        "TTL": str(NOTIF_TTL), "Urgency": urgence, "Authorization": jeton_vapid(f"{u.scheme}://{u.netloc}")})
    try:
        with POUSSEE.open(req, timeout=10) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except (urllib.error.URLError, OSError):
        return 0


def envoyer_notifications(adresses, urgence):
    """Envoi en tâche de fond ; un abonnement que le service dit disparu (404, 410) est effacé aussitôt."""
    perimes = [a for a in adresses if pousser(a, urgence) in (404, 410)]
    if perimes:
        with LOCK, db() as c:
            c.executemany("DELETE FROM abonnements WHERE endpoint=?", [(a,) for a in perimes])
    log("notifications", len(adresses), "envoyées,", len(perimes), "abonnements périmés effacés")

# ------------------------------------------------------------------ e-mail

def marque():
    """Nom et contact du service, relus à chaque envoi : un changement de nom ne demande pas de redémarrage."""
    try:
        with open(BRAND_FILE, encoding="utf-8") as f:
            b = json.load(f)
        return b["nom"], b["contact"]
    except (OSError, ValueError, KeyError):
        return "Filanea", "contact@filanea.fr"


def envoyer_lien(email, nom, jeton):
    url = f"{ORIGIN}/mairie.html#jeton={jeton}"
    msg = EmailMessage()
    msg["To"] = email
    nom_service, contact = marque()
    msg["Subject"] = f"Votre lien de connexion à l'espace mairie {nom_service}"
    msg.set_content(
        f"Bonjour,\n\nPour ouvrir l'espace mairie {nom_service} ({nom}), cliquez sur ce lien :\n\n{url}\n\n"
        f"Il est valable {JETON_MIN} minutes et ne sert qu'une fois.\n"
        "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : rien ne change sans ce lien.\n\n"
        f"{nom_service} · {contact}\n")
    # texte seul : Gmail écartait sans bruit la version HTML (bouton de connexion vers un autre domaine que l'expéditeur),
    # alors que la version texte arrivait (essais du 10/12/2026)
    envoyer_mail(msg)


def envoyer_invitation(email, nom_commune, nom_agglo):
    """Agent d'une commune que son intercommunalité vient d'activer : où se connecter (sans lien de connexion)."""
    msg = EmailMessage()
    msg["To"] = email
    nom_service, contact = marque()
    msg["Subject"] = f"Votre espace mairie {nom_service} est ouvert"
    msg.set_content(
        f"Bonjour,\n\n{nom_agglo} a ouvert à la mairie {de_commune(nom_commune)} un espace pour tenir à jour la carte de la commune : "
        "lieux, messages, événements, travaux, balades.\n\n"
        f"Pour vous connecter, ouvrez {ORIGIN}/mairie.html et indiquez cette adresse e-mail : "
        "vous recevrez un lien de connexion, sans mot de passe à retenir.\n\n"
        f"{nom_service} · {contact}\n")
    envoyer_mail(msg)


def envoyer_mail(msg):
    nom_service, contact = marque()
    if "Date" not in msg:
        msg["Date"] = formatdate(localtime=True)
    if "Reply-To" not in msg and contact:
        msg["Reply-To"] = contact  # l'adresse d'envoi n'est pas relevée : les réponses vont au contact du service
    if MAIL == "msmtp":
        if MAIL_FROM:
            msg["From"] = Address(nom_service, addr_spec=MAIL_FROM)
            msg["Message-ID"] = make_msgid(domain=MAIL_FROM.rpartition("@")[2])
        subprocess.run(["msmtp", "-t"], input=msg.as_bytes(), check=True, timeout=60)
    elif MAIL == "smtp":
        msg["From"] = f"{nom_service} <espace-mairie@localhost>"
        try:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=10) as smtp:
                smtp.send_message(msg)
        except OSError as err:
            log(f"[e-mail « {msg['Subject']} »] SMTP indisponible ({err})")
    else:
        log(f"[e-mail « {msg['Subject']} »]\n{msg.get_content()}")


def envoyer_signalement(commune_nom, email, typ, x, texte_):
    """Erreur signalée par une mairie sur un contenu repris : à l'éditeur du service, qui la transmet à la source."""
    nom_service, contact = marque()
    msg = EmailMessage()
    msg["To"] = contact
    msg["Reply-To"] = email
    titre_ = x.get("titre") or x.get("nom")
    msg["Subject"] = f"Erreur signalée par {commune_nom} : {titre_}"[:180]
    msg.set_content(
        f"{email} ({commune_nom}) signale une erreur sur { {'evenement': 'un événement', 'balade': 'une balade'}.get(typ, 'des travaux')} repris d'une source publique.\n\n"
        f"Contenu : {titre_}\nSource : {x['source']}\nIdentifiant : {x['id']}\nLien : {x.get('lien') or '-'}\n\n"
        f"Message :\n{texte_}\n\nÀ transmettre à la source : la correction sera reprise à la mise à jour suivante.\n\n{nom_service}\n")
    try:
        envoyer_mail(msg)
    except Exception as err:  # noqa: BLE001 : le signalement reste enregistré dans la base
        log(f"signalement non envoyé ({err!r})")


# ------------------------------------------------------------------ limites de débit (mémoire)

_tentatives = collections.defaultdict(list)


def limiter(cle, n, secondes):
    now = time.time()
    t = [x for x in _tentatives[cle] if now - x < secondes]
    _tentatives[cle] = t
    if len(t) >= n:
        raise Refus(429, "trop de demandes, réessayez plus tard")
    t.append(now)


# ------------------------------------------------------------------ HTTP

ROUTES = re.compile(r"^/api/mairie/communes/([a-z0-9-]+)/(contexte|messages|lieux|masques|corrections|photos|stats|parcours|trace|evenements|imports|signalements|identite|mesure-audience|export|agents|logo|travaux|marches|couches|agenda-site|agenda-membre|osm|membres|modules|notif)(?:/([A-Za-z0-9_-]{6,40}))?$")


class Handler(BaseHTTPRequestHandler):
    server_version = "filanea-mairie"
    sys_version = ""

    def log_message(self, fmt, *args):  # pas d'adresse IP dans le journal
        pass

    def envoyer(self, code, doc, extra=()):
        corps = json.dumps(doc, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in extra:
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def corps(self, maxi=MAX_CORPS):
        n = int(self.headers.get("Content-Length") or 0)
        if n > maxi:
            raise Refus(413, "requête trop grosse")
        if n and "application/json" not in (self.headers.get("Content-Type") or ""):
            raise Refus(415, "JSON attendu")
        try:
            d = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            raise Refus(400, "JSON invalide")
        if not isinstance(d, dict):
            raise Refus(400, "objet JSON attendu")
        return d

    def compte(self):
        c = cookies.SimpleCookie(self.headers.get("Cookie") or "")
        v = c.get(COOKIE)
        if not v:
            raise Refus(401, "non connecté")
        with db() as cx:
            r = cx.execute("SELECT email, expire FROM sessions WHERE hash=?", (h(v.value),)).fetchone()
        if not r or r["expire"] < time.time():
            raise Refus(401, "session expirée")
        a = comptes().get(r["email"])
        if not a:
            raise Refus(403, "compte désactivé")
        return a

    def traiter(self, methode):
        path = urllib.parse.urlsplit(self.path).path
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        try:
            if methode != "GET":
                # requêtes modifiantes : uniquement depuis l'espace mairie lui-même (en plus de SameSite=Strict)
                if (self.headers.get("Origin") or "").rstrip("/") != ORIGIN:
                    raise Refus(403, "origine refusée")
            if path == "/api/mairie/connexion" and methode == "POST":
                return self.connexion(self.corps())
            if path == "/api/mairie/session" and methode == "POST":
                return self.ouvrir_session(self.corps())
            if path == "/api/mairie/deconnexion" and methode == "POST":
                c = cookies.SimpleCookie(self.headers.get("Cookie") or "").get(COOKIE)
                if c:
                    with LOCK, db() as cx:
                        cx.execute("DELETE FROM sessions WHERE hash=?", (h(c.value),))
                return self.envoyer(200, {"ok": True}, [("Set-Cookie", f"{COOKIE}=; Path=/api/mairie; Max-Age=0; HttpOnly; Secure; SameSite=Strict")])
            if path.startswith("/api/mairie/notif/"):
                return self.notif_public(methode, path)
            if path == "/api/mairie/mesure" and methode == "POST":
                limiter("mesure", 20000, 3600)
                t_, insee_, evts_ = valider_mesure(self.corps(16 * 1024))
                compter(t_, insee_, evts_)
                relayer_matomo(t_, insee_, evts_)
                return self.envoyer(200, {"ok": True})
            a = self.compte()
            mes = communes_du_compte(a)
            if path == "/api/mairie/moi" and methode == "GET":
                return self.envoyer(200, {"email": a["email"], "nom": a.get("nom", ""), "communes": [
                    {"slug": s, "nom": e["nom"], "territoire": e["territoire"], "genre": e.get("genre", "commune")}
                    for s, e in sorted(mes.items(), key=lambda x: (x[1].get("genre") != "agglo", x[0]))]})
            m = ROUTES.match(path)
            if not m:
                raise Refus(404, "inconnu")
            slug, quoi, ident = m.groups()
            if slug not in mes:
                raise Refus(403, "commune non autorisée pour ce compte")
            return self.commune(methode, a, slug, quoi, ident, query)
        except Refus as e:
            self.envoyer(e.code, {"erreur": str(e)})
        except Exception as e:  # erreur inattendue : jamais de détail technique au navigateur
            log("erreur", methode, path, repr(e))
            self.envoyer(500, {"erreur": "erreur du serveur"})

    def notif_public(self, methode, path):
        """Abonnement des habitants aux notifications : sans compte ni cookie (docs/notifications-push.md)."""
        if path == "/api/mairie/notif/cle" and methode == "GET":
            return self.envoyer(200, {"cle": vapid_cle()[1]})
        if path == "/api/mairie/notif/abonnement" and methode == "POST":
            limiter("notif", 3000, 3600)
            v = valider_abonnement(self.corps())
            now = dt.datetime.now(PARIS).isoformat(timespec="seconds")
            with LOCK, db() as c:
                c.execute("INSERT INTO abonnements VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET territoire=excluded.territoire, "
                          "commune=excluded.commune, alertes=excluded.alertes, perturbations=excluded.perturbations, lignes=excluded.lignes, "
                          "arrets=excluded.arrets, modifie=excluded.modifie",
                          (v["endpoint"], v["territoire"], v["commune"], int(v["alertes"]), int(v["perturbations"]),
                           json.dumps(v["lignes"], ensure_ascii=False), json.dumps(v["arrets"], ensure_ascii=False), now, now))
            # espaces dont les messages concernent la commune : le service worker applique la même règle que l'envoi
            return self.envoyer(200, {"ok": True, "espaces": espaces_de_commune(v["territoire"], v["commune"]), "depuis": now})
        if path == "/api/mairie/notif/desabonnement" and methode == "POST":
            limiter("notif", 3000, 3600)
            endpoint = self.corps().get("endpoint")
            if isinstance(endpoint, str):
                with LOCK, db() as c:
                    c.execute("DELETE FROM abonnements WHERE endpoint=?", (endpoint,))
            return self.envoyer(200, {"ok": True})
        raise Refus(404, "inconnu")

    def connexion(self, d):
        email = texte(d, "email", 200).lower()
        limiter("global", 60, 3600)
        limiter("email:" + email, 5, 3600)
        a = comptes().get(email)
        if a:
            jeton = secrets.token_urlsafe(32)
            with LOCK, db() as c:
                c.execute("DELETE FROM jetons WHERE expire < ?", (time.time(),))
                c.execute("INSERT INTO jetons (hash, email, expire) VALUES (?,?,?)", (h(jeton), email, time.time() + JETON_MIN * 60))
                journal(c, email, "lien demandé")
            try:
                envoyer_lien(email, a.get("nom") or email, jeton)
            except Exception as e:
                log("envoi du lien impossible", repr(e))
                raise Refus(502, "envoi de l'e-mail impossible, réessayez dans quelques minutes")
        # même réponse que l'adresse soit connue ou non (on ne révèle pas la liste des comptes)
        self.envoyer(200, {"ok": True})

    def ouvrir_session(self, d):
        jeton = texte(d, "jeton", 100)
        limiter("session", 30, 600)
        with LOCK, db() as c:
            r = c.execute("SELECT email, expire, utilise FROM jetons WHERE hash=?", (h(jeton),)).fetchone()
            if not r or r["utilise"] or r["expire"] < time.time():
                raise Refus(401, "lien expiré ou déjà utilisé : demandez-en un nouveau")
            c.execute("UPDATE jetons SET utilise=1 WHERE hash=?", (h(jeton),))
            s = secrets.token_urlsafe(32)
            c.execute("DELETE FROM sessions WHERE expire < ?", (time.time(),))
            c.execute("INSERT INTO sessions VALUES (?,?,?)", (h(s), r["email"], time.time() + SESSION_JOURS * 86400))
            journal(c, r["email"], "connexion")
        self.envoyer(200, {"ok": True}, [("Set-Cookie", f"{COOKIE}={s}; Path=/api/mairie; Max-Age={SESSION_JOURS * 86400}; HttpOnly; Secure; SameSite=Strict")])

    def couche(self, methode, a, slug, ctx, table, ident, now):
        """Travaux, marchés et couches libres de la commune : liste, ajout, modification, suppression (publiés aussitôt)."""
        nom = {"travaux": ("travaux", "titre", "travaux introuvables"), "marches": ("marché", "nom", "marché introuvable"),
               "couches": ("couche", "nom", "couche introuvable")}[table]
        if methode == "GET":
            ordre = "json_extract(data,'$.debut')" if table == "travaux" else "json_extract(data,'$.nom')"
            with db() as c:
                rows = c.execute(f"SELECT * FROM {table} WHERE commune=? ORDER BY {ordre}", (slug,)).fetchall()
            dbl = doublons_commune("travaux" if table == "travaux" else "lieux", slug) if table != "couches" else {}
            return self.envoyer(200, {table: [dict(json.loads(r["data"]), id=r["id"], modifie=r["modifie"], auteur=r["auteur"])
                                              | ({"doublon": dbl[r["id"]]} if r["id"] in dbl else {}) for r in rows]})
        if methode in ("POST", "PUT"):
            doc = {"travaux": valider_travaux, "marches": valider_marche, "couches": valider_couche}[table](self.corps(), ctx)
            with LOCK, db() as c:
                if methode == "POST":
                    ident = secrets.token_urlsafe(9)
                    c.execute(f"INSERT INTO {table} VALUES (?,?,?,?,?,?)", (ident, slug, json.dumps(doc, ensure_ascii=False), now, now, a["email"]))
                elif not c.execute(f"UPDATE {table} SET data=?, modifie=?, auteur=? WHERE id=? AND commune=?", (json.dumps(doc, ensure_ascii=False), now, a["email"], ident, slug)).rowcount:
                    raise Refus(404, nom[2])
                journal(c, a["email"], f"{nom[0]} {methode}", f"{slug} {ident} {doc[nom[1]]}")
            publier(ctx["territoire"])
            return self.envoyer(200, {"ok": True, "id": ident})
        if methode == "DELETE" and ident:
            with LOCK, db() as c:
                c.execute(f"DELETE FROM {table} WHERE id=? AND commune=?", (ident, slug))
                if table == "couches":  # ses points partent avec elle (l'espace mairie le dit avant de supprimer)
                    c.execute("DELETE FROM lieux WHERE commune=? AND json_extract(data,'$.cat')=?", (slug, f"couche-{ident}"))
                journal(c, a["email"], f"{nom[0]} supprimé{'e' if table == 'couches' else ''}", f"{slug} {ident}")
            publier(ctx["territoire"])
            return self.envoyer(200, {"ok": True})
        raise Refus(405, "méthode non prise en charge")

    def commune(self, methode, a, slug, quoi, ident, query):
        ctx = contexte(slug)
        t = ctx["territoire"]
        now = dt.datetime.now(PARIS).isoformat(timespec="seconds")
        agglo = ctx["genre"] == "agglo"
        # l'intercommunalité n'a ni encart, ni identité, ni agenda de site, ni contenus importés à trier : ceux des communes
        if agglo and quoi in ("stats", "imports", "agenda-site", "identite", "logo", "osm"):
            raise Refus(404, "rubrique réservée aux communes")
        if quoi == "modules":
            if methode == "GET":
                etat = modules(slug)
                return self.envoyer(200, {"modules": [m | {"active": etat[m["id"]]} for m in MODULES]})
            if methode == "PUT":
                if not est_filanea(a):
                    raise Refus(403, "les options sont réglées par l’équipe Filanea")
                d = self.corps()
                with LOCK, db() as c:
                    etat = regler_modules(slug, d)
                    journal(c, a["email"], "options réglées", f"{slug} retirées : {','.join(k for k, v in etat.items() if not v) or 'aucune'}")
                publier(t)
                return self.envoyer(200, {"ok": True, "modules": etat})
        if quoi == "notif" and methode == "GET":
            # abonnés que toucherait un message (type, lignes, arrêts) et envois encore possibles aujourd'hui
            m = {"gravite": (query.get("gravite") or ["alerte"])[0], "lignes": [x for x in (query.get("lignes") or [""])[0].split(",") if x],
                 "arrets": [x for x in (query.get("arrets") or [""])[0].split("|") if x]}
            return self.envoyer(200, {"abonnes": len(abonnes_concernes(slug, t, m)), "restants": envois_restants(slug), "par_jour": NOTIF_PAR_JOUR})
        # rubrique d'une option retirée à l'espace : plus rien ne s'y enregistre
        if (mod := RUBRIQUE_MODULE.get(quoi)) and methode != "GET" and not modules(slug)[mod]:
            raise Refus(403, "cette option n’est pas comprise dans l’abonnement : écrivez à l’équipe Filanea")
        if quoi == "membres":
            if not agglo:
                raise Refus(404, "rubrique réservée aux intercommunalités")
            ag = agglos()[slug]
            if methode == "GET":
                mois = f"{today():%Y-%m}"
                vus = affichages_du_mois(mois)
                cpt = comptes().values()
                with db() as c:
                    agendas = {r["insee"]: dict(r) for r in c.execute("SELECT insee, url, modifie FROM agendas_membres WHERE agglo=?", (slug,))}
                return self.envoyer(200, {"mois": mois, "membres": [
                    m | {"comptes": sum(1 for c in cpt if m["slug"] and m["slug"] in c.get("communes", [])),
                         "affichages": vus[m["slug"]] if m["slug"] else 0,
                         "encart": bool(m["slug"]) and os.path.exists(os.path.join(DONNEES_DIR, t, f"widget-{m['slug']}.json"))}
                    | ({"agenda": {"url": agendas[m["insee"]]["url"], "modifie": agendas[m["insee"]]["modifie"],
                                   "etat": etat_agenda_site(t, slug, m["insee"])}} if not m["slug"] and m["insee"] in agendas else {})
                    for m in membres(ag)]})
            if methode == "POST":
                d = self.corps()
                email = str(d.get("email") or "").strip().lower()[:200]
                with LOCK:
                    ident, nom = activer_commune(ag, str(d.get("insee") or ""), email, texte(d, "nom_agent", 80, requis=False), a["email"])
                publier(t)
                publier_index()
                invite = False
                if email:
                    try:
                        envoyer_invitation(email, nom, ag["nom"])
                        invite = True
                    except Exception as e:
                        log("invitation impossible", repr(e))
                return self.envoyer(200, {"ok": True, "slug": ident, "invite": invite})
        if quoi == "agenda-membre" and methode == "PUT":
            if not agglo:
                raise Refus(404, "rubrique réservée aux intercommunalités")
            d = self.corps()
            url = agenda_membre(agglos()[slug], str(d.get("insee") or ""), d.get("url"), a["email"])
            publier(t)
            return self.envoyer(200, {"ok": True, "url": url})
        if quoi == "contexte" and methode == "GET":
            out = {k: v for k, v in ctx.items() if k not in ("lignes_codes", "arrets_noms", "osm")}
            # osm_envoi : proposition des corrections à OpenStreetMap ouverte sur ce serveur
            # modules : options de l'espace ; filanea : le compte peut les régler
            return self.envoyer(200, out | {"progres": progres(slug), "osm_envoi": bool(OSM_API) and ctx["genre"] != "agglo",
                                            "modules": modules(slug), "filanea": est_filanea(a),
                                            "equipements_salle": EQUIPEMENTS_SALLE})
        if quoi == "agents":
            if methode == "GET":
                return self.envoyer(200, {"agents": agents_de(slug), "moi": a["email"], "max": AGENTS_MAX})
            if methode == "POST":
                limiter("agents:" + a["email"], 30, 3600)
                d = self.corps()
                ajout = str(d.get("ajouter") or "").strip().lower()
                retrait = str(d.get("retirer") or "").strip().lower()
                if bool(ajout) == bool(retrait):
                    raise Refus(400, "indiquez un agent à ajouter ou à retirer")
                with LOCK:
                    modifier_agents(slug, a["email"], ajout=ajout or None, retrait=retrait or None,
                                    nom_agent=texte(d, "nom", 80, requis=False))
                invite = False
                if ajout:
                    try:
                        envoyer_invitation_agent(ajout, ctx["nom"], a.get("nom") or a["email"])
                        invite = True
                    except Exception as e:
                        log("invitation impossible", repr(e))
                return self.envoyer(200, {"ok": True, "invite": invite, "agents": agents_de(slug)})
        if quoi == "export" and methode == "GET":
            limiter("export:" + a["email"], 30, 3600)
            donnees = export_commune(slug, t)
            with LOCK, db() as c:
                journal(c, a["email"], "export des contenus", slug)
            nom_ = f"filanea-{slug}-{today().isoformat()}.zip"
            self.send_response(200)
            for k, v in (("Content-Type", "application/zip"), ("Content-Disposition", f'attachment; filename="{nom_}"'),
                         ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), ("Content-Length", str(len(donnees)))):
                self.send_header(k, v)
            self.end_headers()
            return self.wfile.write(donnees)
        if quoi == "stats" and methode == "GET":
            mois = (query.get("mois") or [f"{today():%Y-%m}"])[0]
            return self.envoyer(200, stats(slug, mois) | {"consultations": consultations(slug, mois)})
        if quoi == "messages":
            if methode == "GET":
                with db() as c:
                    rows = c.execute("SELECT * FROM messages WHERE commune=? ORDER BY json_extract(data,'$.fin') DESC", (slug,)).fetchall()
                return self.envoyer(200, {"messages": [dict(json.loads(r["data"]), id=r["id"], modifie=r["modifie"], auteur=r["auteur"]) for r in rows]})
            if methode in ("POST", "PUT"):
                d = self.corps()
                doc = valider_message(d, ctx)
                notifier = d.get("notifier") is True
                with LOCK, db() as c:
                    ancien = c.execute("SELECT data FROM messages WHERE id=? AND commune=?", (ident, slug)).fetchone() if methode == "PUT" else None
                    if methode == "PUT" and not ancien:
                        raise Refus(404, "message introuvable")
                    if ancien and json.loads(ancien["data"]).get("notifie"):  # date d'envoi gardée : jamais deux fois
                        doc["notifie"] = json.loads(ancien["data"])["notifie"]
                        notifier = False
                    if notifier:
                        if doc["gravite"] == "info":
                            raise Refus(400, "seules les alertes et les perturbations peuvent être notifiées")
                        if not envois_restants(slug):
                            raise Refus(429, f"{NOTIF_PAR_JOUR} notifications par jour au plus : décochez « Prévenir les abonnés » pour publier le message")
                        doc["notifie"] = now
                    if methode == "POST":
                        ident = secrets.token_urlsafe(9)
                        c.execute("INSERT INTO messages VALUES (?,?,?,?,?,?)", (ident, slug, json.dumps(doc, ensure_ascii=False), now, now, a["email"]))
                    else:
                        c.execute("UPDATE messages SET data=?, modifie=?, auteur=? WHERE id=? AND commune=?", (json.dumps(doc, ensure_ascii=False), now, a["email"], ident, slug))
                    journal(c, a["email"], f"message {methode}", f"{slug} {ident} {doc['titre']}")
                publier(t)  # le message est en ligne avant la poussée : l'appareil le trouve en la recevant
                n = 0
                if notifier:
                    adresses = abonnes_concernes(slug, t, doc)
                    n = len(adresses)
                    with LOCK, db() as c:
                        c.execute("INSERT INTO envois VALUES (?,?,?,?,?)", (today().isoformat(), slug, ident, n, now))
                        journal(c, a["email"], "notification envoyée", f"{slug} {ident} {n} abonné(s)")
                    threading.Thread(target=envoyer_notifications, args=(adresses, "high" if doc["gravite"] == "alerte" else "normal"), daemon=True).start()
                return self.envoyer(200, {"ok": True, "id": ident, "notifies": n})
            if methode == "DELETE" and ident:
                with LOCK, db() as c:
                    c.execute("DELETE FROM messages WHERE id=? AND commune=?", (ident, slug))
                    journal(c, a["email"], "message supprimé", f"{slug} {ident}")
                publier(t)
                return self.envoyer(200, {"ok": True})
        if quoi == "lieux":
            if methode == "GET":
                with db() as c:
                    ajouts = [dict(json.loads(r["data"]), id=r["id"]) for r in c.execute("SELECT * FROM lieux WHERE commune=? ORDER BY modifie DESC", (slug,))]
                dbl = doublons_commune("lieux", slug)
                with db() as c:
                    ajouts = [dict(x, doublon=dbl[x["id"]]) if x["id"] in dbl else x for x in ajouts]
                    masques = {r["cle"] for r in c.execute("SELECT cle FROM masques WHERE commune=?", (slug,))}
                    corr = {r["cle"]: dict(json.loads(r["data"]), modifie=r["modifie"]) for r in c.execute("SELECT * FROM corrections WHERE commune=?", (slug,))}
                osm = [dict(p, masque=p["cle"] in masques, correction=corr.get(p["cle"])) for p in ctx["osm"]]
                # corrections à proposer à OpenStreetMap : texte de la note, dernière note envoyée et son état
                notes = notes_commune(slug)
                for p in osm:
                    if p["correction"] and (txt := texte_note(p, p["correction"], ctx["nom"], ctx["categories"])):
                        p["note_texte"] = txt
                    if n_ := notes.get(p["cle"]):
                        p["note"] = {k: v for k, v in n_.items() if k != "texte"} | {"a_jour": n_["texte"] == p.get("note_texte")}
                # corrections dont le lieu d'origine a disparu des données (fermé, renommé ou déplacé dans OpenStreetMap)
                connus = {p["cle"] for p in ctx["osm"]}
                orphelines = [dict(v, cle=k) for k, v in corr.items() if k not in connus]
                return self.envoyer(200, {"ajouts": ajouts, "osm": osm, "orphelines": orphelines})
            if methode in ("POST", "PUT"):
                d = self.corps()
                doc = valider_lieu(d, ctx, os.path.join(CONTENUS_DIR, t, "photos"))
                with LOCK, db() as c:
                    ancien = c.execute("SELECT data FROM lieux WHERE id=? AND commune=?", (ident, slug)).fetchone() if methode == "PUT" else None
                    droits_photo(doc, d, json.loads(ancien["data"]) if ancien else {}, a["email"], now, ctx["nom"])
                    if methode == "POST":
                        ident = secrets.token_urlsafe(9)
                        c.execute("INSERT INTO lieux VALUES (?,?,?,?,?,?)", (ident, slug, json.dumps(doc, ensure_ascii=False), now, now, a["email"]))
                    elif not c.execute("UPDATE lieux SET data=?, modifie=?, auteur=? WHERE id=? AND commune=?", (json.dumps(doc, ensure_ascii=False), now, a["email"], ident, slug)).rowcount:
                        raise Refus(404, "lieu introuvable")
                    journal(c, a["email"], "lieu ajouté" if methode == "POST" else "lieu modifié", f"{slug} {ident} {doc['nom']}")
                publier(t)
                return self.envoyer(200, {"ok": True, "id": ident})
            if methode == "DELETE" and ident:
                with LOCK, db() as c:
                    r_ = c.execute("SELECT data FROM lieux WHERE id=? AND commune=?", (ident, slug)).fetchone()
                    c.execute("DELETE FROM lieux WHERE id=? AND commune=?", (ident, slug))
                    journal(c, a["email"], "lieu supprimé", f"{slug} {ident} {json.loads(r_['data'])['nom'] if r_ else ''}".rstrip())
                publier(t)
                return self.envoyer(200, {"ok": True})
        if quoi == "trace" and methode == "POST":
            limiter("trace:" + a["email"], 120, 60)
            return self.envoyer(200, suivre_chemins(self.corps(), ctx))
        if quoi == "parcours":
            if methode == "GET":
                with db() as c:
                    rows = c.execute("SELECT * FROM parcours WHERE commune=? ORDER BY modifie DESC", (slug,)).fetchall()
                return self.envoyer(200, {"parcours": [dict(json.loads(r["data"]), id=r["id"], modifie=r["modifie"], auteur=r["auteur"]) for r in rows]})
            if methode in ("POST", "PUT"):
                d = self.corps()
                doc = valider_parcours(d, ctx, os.path.join(CONTENUS_DIR, t, "photos"))
                with LOCK, db() as c:
                    ancien = c.execute("SELECT data FROM parcours WHERE id=? AND commune=?", (ident, slug)).fetchone() if methode == "PUT" else None
                    droits_photos(doc, d, json.loads(ancien["data"]) if ancien else {}, a["email"], now, ctx["nom"])
                    if methode == "POST":
                        ident = secrets.token_urlsafe(9)
                        c.execute("INSERT INTO parcours VALUES (?,?,?,?,?,?)", (ident, slug, json.dumps(doc, ensure_ascii=False), now, now, a["email"]))
                    elif not c.execute("UPDATE parcours SET data=?, modifie=?, auteur=? WHERE id=? AND commune=?", (json.dumps(doc, ensure_ascii=False), now, a["email"], ident, slug)).rowcount:
                        raise Refus(404, "parcours introuvable")
                    journal(c, a["email"], f"parcours {methode}", f"{slug} {ident} {doc['nom']}{' (publié)' if doc['publie'] else ''}")
                publier(t)
                return self.envoyer(200, {"ok": True, "id": ident})
            if methode == "DELETE" and ident:
                with LOCK, db() as c:
                    c.execute("DELETE FROM parcours WHERE id=? AND commune=?", (ident, slug))
                    journal(c, a["email"], "parcours supprimé", f"{slug} {ident}")
                publier(t)
                return self.envoyer(200, {"ok": True})
        if quoi == "evenements":
            if methode == "GET":
                with db() as c:
                    rows = c.execute("SELECT * FROM evenements WHERE commune=? ORDER BY json_extract(data,'$.debut'), json_extract(data,'$.heure_debut')", (slug,)).fetchall()
                dbl = doublons_commune("evenements", slug)
                return self.envoyer(200, {"evenements": [dict(json.loads(r["data"]), id=r["id"], modifie=r["modifie"], auteur=r["auteur"])
                                                         | ({"doublon": dbl[r["id"]]} if r["id"] in dbl else {}) for r in rows]})
            if methode in ("POST", "PUT"):
                d = self.corps()
                doc = valider_evenement(d, ctx, os.path.join(CONTENUS_DIR, t, "photos"))
                with LOCK, db() as c:
                    ancien = c.execute("SELECT data FROM evenements WHERE id=? AND commune=?", (ident, slug)).fetchone() if methode == "PUT" else None
                    droits_photo(doc, d, json.loads(ancien["data"]) if ancien else {}, a["email"], now, ctx["nom"])
                    if methode == "POST":
                        ident = secrets.token_urlsafe(9)
                        c.execute("INSERT INTO evenements VALUES (?,?,?,?,?,?)", (ident, slug, json.dumps(doc, ensure_ascii=False), now, now, a["email"]))
                    elif not c.execute("UPDATE evenements SET data=?, modifie=?, auteur=? WHERE id=? AND commune=?", (json.dumps(doc, ensure_ascii=False), now, a["email"], ident, slug)).rowcount:
                        raise Refus(404, "événement introuvable")
                    journal(c, a["email"], f"événement {methode}", f"{slug} {ident} {doc['titre']}{' (publié)' if doc['publie'] else ''}")
                publier(t)
                return self.envoyer(200, {"ok": True, "id": ident})
            if methode == "DELETE" and ident:
                with LOCK, db() as c:
                    c.execute("DELETE FROM evenements WHERE id=? AND commune=?", (ident, slug))
                    journal(c, a["email"], "événement supprimé", f"{slug} {ident}")
                publier(t)
                return self.envoyer(200, {"ok": True})
        if quoi in ("travaux", "marches", "couches"):
            return self.couche(methode, a, slug, ctx, quoi, ident, now)
        if quoi == "imports":
            with db() as c:
                choix = {(r["type"], r["id"]): r["choix"] for r in c.execute("SELECT type, id, choix FROM choix_imports WHERE commune=?", (slug,))}
            evts, balades, travaux = importes_commune(ctx, choix)
            par_type = {"evenement": evts, "balade": balades, "travaux": travaux}
            if methode == "GET":
                return self.envoyer(200, {"evenements": evts, "balades": balades, "travaux": travaux})
            if methode == "POST":
                d = self.corps()
                typ, ident_, v = d.get("type"), d.get("id"), d.get("choix") or ""
                # des travaux repris ne se « mettent pas en avant » : la mairie les masque, ou publie les siens
                if typ not in par_type or v not in (("", "masque") if typ == "travaux" else ("", "masque", "avant")):
                    raise Refus(400, "choix invalide")
                if ident_ not in {x["id"] for x in par_type[typ]}:
                    raise Refus(400, "contenu inconnu dans cette commune")
                with LOCK, db() as c:
                    if v:
                        c.execute("INSERT OR REPLACE INTO choix_imports VALUES (?,?,?,?,?,?)", (slug, typ, ident_, v, now, a["email"]))
                    else:
                        c.execute("DELETE FROM choix_imports WHERE commune=? AND type=? AND id=?", (slug, typ, ident_))
                    journal(c, a["email"], f"{typ} repris : " + ({"masque": "masqué", "avant": "mis en avant"}.get(v) or "rétabli"), f"{slug} {ident_}")
                publier(t)
                return self.envoyer(200, {"ok": True})
        if quoi == "signalements" and methode == "POST":
            limiter("signalement:" + a["email"], 20, 3600)
            d = self.corps()
            typ, ident_ = d.get("type"), d.get("id")
            msg_ = texte(d, "texte", 1000)
            with db() as c:
                choix = {(r["type"], r["id"]): r["choix"] for r in c.execute("SELECT type, id, choix FROM choix_imports WHERE commune=?", (slug,))}
            evts, balades, travaux = importes_commune(ctx, choix)
            x = next((x for x in {"evenement": evts, "balade": balades, "travaux": travaux}.get(typ, []) if x["id"] == ident_), None)
            if not x:
                raise Refus(400, "contenu inconnu dans cette commune")
            titre_ = x.get("titre") or x.get("nom")
            with LOCK, db() as c:
                c.execute("INSERT INTO signalements VALUES (?,?,?,?,?,?,?,?)", (now, slug, typ, ident_, titre_, x["source"], msg_, a["email"]))
                journal(c, a["email"], f"{typ} repris : erreur signalée", f"{slug} {ident_}")
            envoyer_signalement(ctx["nom"], a["email"], typ, x, msg_)
            return self.envoyer(200, {"ok": True})
        if quoi == "osm" and methode == "POST":
            # proposer la correction d'un lieu à OpenStreetMap (note publique, relue par des contributeurs)
            cle = texte(self.corps(), "cle", 200)
            p = next((p for p in ctx["osm"] if p["cle"] == cle), None)
            with db() as c:
                r = c.execute("SELECT data FROM corrections WHERE commune=? AND cle=?", (slug, cle)).fetchone()
            if not p or not r:
                raise Refus(400, "aucune correction pour ce lieu")
            txt = texte_note(p, json.loads(r["data"]), ctx["nom"], ctx["categories"])
            if not txt:
                raise Refus(400, "rien à proposer : la description et la photo restent à la mairie")
            if (n_ := notes_commune(slug).get(cle)) and n_["texte"] == txt and n_["statut"] == "open":
                raise Refus(409, "cette correction est déjà proposée et attend d'être vérifiée")
            limiter("osm:" + slug, 30, 86400)
            note = envoyer_note(p["lat"], p["lon"], txt)
            with LOCK, db() as c:
                c.execute("INSERT OR REPLACE INTO notes_osm VALUES (?,?,?,?,?,?,?,?,?)", (note, slug, cle, txt, now, a["email"], "open", "", now))
                journal(c, a["email"], "lieu OSM : note envoyée", f"{slug} {cle} note {note}")
            return self.envoyer(200, {"note": note})
        if quoi == "corrections" and methode == "POST":
            d = self.corps()
            cle = texte(d, "cle", 200)
            with LOCK, db() as c:
                if d.get("annuler"):
                    c.execute("DELETE FROM corrections WHERE commune=? AND cle=?", (slug, cle))
                    journal(c, a["email"], "lieu OSM : correction annulée", f"{slug} {cle}")
                else:
                    origine = next((p for p in ctx["osm"] if p["cle"] == cle), None)
                    if not origine:
                        raise Refus(400, "lieu OpenStreetMap inconnu")
                    doc = valider_correction(d, origine, os.path.join(CONTENUS_DIR, t, "photos"))
                    ancien = c.execute("SELECT data FROM corrections WHERE commune=? AND cle=?", (slug, cle)).fetchone()
                    droits_photo(doc, d, json.loads(ancien["data"]) if ancien else {}, a["email"], now, ctx["nom"])
                    if doc:
                        c.execute("INSERT OR REPLACE INTO corrections VALUES (?,?,?,?,?)", (slug, cle, json.dumps(doc, ensure_ascii=False), now, a["email"]))
                    else:
                        c.execute("DELETE FROM corrections WHERE commune=? AND cle=?", (slug, cle))
                    journal(c, a["email"], "lieu OSM corrigé", f"{slug} {cle} {','.join(sorted(doc))}")
            publier(t)
            return self.envoyer(200, {"ok": True})
        if quoi == "photos" and methode == "POST":
            limiter("photo:" + a["email"], 30, 3600)
            d = self.corps(PHOTO_MAX * 4 // 3 + 4096)
            m_ = re.fullmatch(r"data:image/jpeg;base64,([A-Za-z0-9+/=]+)", d.get("image") or "")
            if not m_:
                raise Refus(400, "photo JPEG attendue")
            try:
                brut = base64.b64decode(m_.group(1), validate=True)
            except ValueError:
                raise Refus(400, "photo illisible")
            if len(brut) > PHOTO_MAX:
                raise Refus(413, "photo trop lourde (600 Ko au plus)")
            propre = jpeg_nettoye(brut)
            nom_ = hashlib.sha1(propre).hexdigest()[:16] + ".jpg"
            dossier = os.path.join(CONTENUS_DIR, t, "photos")
            os.makedirs(dossier, exist_ok=True)
            with open(os.path.join(dossier, nom_ + ".tmp"), "wb") as fh:
                fh.write(propre)
            os.replace(os.path.join(dossier, nom_ + ".tmp"), os.path.join(dossier, nom_))
            return self.envoyer(200, {"ok": True, "photo": nom_})
        if quoi == "agenda-site":
            if methode == "GET":
                with db() as c:
                    r = c.execute("SELECT url, modifie FROM sources_agenda WHERE commune=?", (slug,)).fetchone()
                return self.envoyer(200, {"url": r["url"] if r else "", "modifie": r["modifie"] if r else "", "etat": etat_agenda_site(t, slug)})
            if methode == "PUT":
                url = valider_adresse_agenda(self.corps().get("url"))
                with LOCK, db() as c:
                    if url:
                        c.execute("INSERT INTO sources_agenda VALUES (?,?,?,?) ON CONFLICT(commune) DO UPDATE SET url=excluded.url, modifie=excluded.modifie, auteur=excluded.auteur",
                                  (slug, url, now, a["email"]))
                    else:
                        c.execute("DELETE FROM sources_agenda WHERE commune=?", (slug,))
                    journal(c, a["email"], "agenda du site " + ("enregistré" if url else "retiré"), f"{slug} {url}")
                publier(t)
                return self.envoyer(200, {"ok": True, "url": url})
        if quoi == "identite":
            if methode == "GET":
                with db() as c:
                    r = c.execute("SELECT data FROM identites WHERE commune=?", (slug,)).fetchone()
                return self.envoyer(200, {"identite": json.loads(r["data"]) if r else {}})
            if methode == "PUT":
                doc = valider_identite(self.corps(), os.path.join(CONTENUS_DIR, t, "logos"))
                with LOCK, db() as c:
                    r = c.execute("SELECT data FROM identites WHERE commune=?", (slug,)).fetchone()
                    if r and json.loads(r["data"]).get("mesure"):  # réglée à part (rubrique Statistiques) : gardée
                        doc["mesure"] = json.loads(r["data"])["mesure"]
                    c.execute("INSERT INTO identites VALUES (?,?,?,?) ON CONFLICT(commune) DO UPDATE SET data=excluded.data, modifie=excluded.modifie, auteur=excluded.auteur",
                              (slug, json.dumps(doc, ensure_ascii=False), now, a["email"]))
                    journal(c, a["email"], "identité modifiée", f"{slug} {doc['couleur'] or 'sans couleur'}{' avec logo' if doc['logo'] else ''}{' avec message d’accueil' if doc['accueil'] else ''}")
                publier(t)
                return self.envoyer(200, {"ok": True, "identite": doc})
        if quoi == "mesure-audience":
            if methode == "GET":
                with db() as c:
                    r = c.execute("SELECT data FROM identites WHERE commune=?", (slug,)).fetchone()
                return self.envoyer(200, {"mesure": json.loads(r["data"]).get("mesure", {}) if r else {}})
            if methode == "PUT":
                m_ = valider_mesure_audience(self.corps())
                with LOCK, db() as c:
                    r = c.execute("SELECT data FROM identites WHERE commune=?", (slug,)).fetchone()
                    doc = dict(json.loads(r["data"]) if r else {}, mesure=m_)
                    c.execute("INSERT INTO identites VALUES (?,?,?,?) ON CONFLICT(commune) DO UPDATE SET data=excluded.data, modifie=excluded.modifie, auteur=excluded.auteur",
                              (slug, json.dumps(doc, ensure_ascii=False), now, a["email"]))
                    journal(c, a["email"], "mesure d’audience " + ({"matomo": "Matomo", "ga": "Google Analytics"}.get(m_.get("outil"), "retirée")), slug)
                publier(t)
                return self.envoyer(200, {"ok": True, "mesure": m_})
        if quoi == "logo" and methode == "POST":
            limiter("logo:" + a["email"], 20, 3600)
            d = self.corps(LOGO_MAX * 4 // 3 + 4096)
            m_ = re.fullmatch(r"data:image/png;base64,([A-Za-z0-9+/=]+)", d.get("image") or "")
            if not m_:
                raise Refus(400, "logo PNG attendu")
            try:
                brut = base64.b64decode(m_.group(1), validate=True)
            except ValueError:
                raise Refus(400, "logo illisible")
            if len(brut) > LOGO_MAX:
                raise Refus(413, "logo trop lourd (200 Ko au plus)")
            propre = png_nettoye(brut)
            nom_ = hashlib.sha1(propre).hexdigest()[:16] + ".png"
            dossier = os.path.join(CONTENUS_DIR, t, "logos")
            os.makedirs(dossier, exist_ok=True)
            with open(os.path.join(dossier, nom_ + ".tmp"), "wb") as fh:
                fh.write(propre)
            os.replace(os.path.join(dossier, nom_ + ".tmp"), os.path.join(dossier, nom_))
            return self.envoyer(200, {"ok": True, "logo": nom_})
        if quoi == "masques" and methode == "POST":
            d = self.corps()
            cle = texte(d, "cle", 200)
            if cle not in {p["cle"] for p in ctx["osm"]}:
                raise Refus(400, "lieu OpenStreetMap inconnu")
            with LOCK, db() as c:
                if d.get("masque"):
                    c.execute("INSERT OR IGNORE INTO masques VALUES (?,?)", (slug, cle))
                else:
                    c.execute("DELETE FROM masques WHERE commune=? AND cle=?", (slug, cle))
                journal(c, a["email"], "lieu OSM " + ("masqué" if d.get("masque") else "affiché"), f"{slug} {cle}")
            publier(t)
            return self.envoyer(200, {"ok": True})
        raise Refus(405, "méthode non prise en charge")

    def do_GET(self):
        self.traiter("GET")

    def do_POST(self):
        self.traiter("POST")

    def do_PUT(self):
        self.traiter("PUT")

    def do_DELETE(self):
        self.traiter("DELETE")


JOURNAL_MOIS = 12  # journal des publications et signalements des agents : effacés au bout de 12 mois (accord de sous-traitance)


def purger_journal(maintenant=None):
    """Efface le journal des publications et les signalements des agents de plus de 12 mois (adresse e-mail de l'agent,
    textes libres). Les contenus gardent leur auteur tant qu'ils existent. Renvoie le nombre de lignes effacées."""
    m = maintenant or dt.datetime.now(PARIS)
    y, mo = divmod(m.year * 12 + m.month - 1 - JOURNAL_MOIS, 12)
    limite = m.replace(year=y, month=mo + 1, day=min(m.day, 28)).isoformat(timespec="seconds")
    with LOCK, db() as c:
        return c.execute("DELETE FROM journal WHERE ts < ?", (limite,)).rowcount + c.execute("DELETE FROM signalements WHERE ts < ?", (limite,)).rowcount


def resume_lieux(heures=24):
    """Résumé du matin pour l'équipe (publier.sh --quotidien, envoyé par alerte.sh) : corrections de lieux qui ne
    s'appliquent plus (fiche d'origine disparue des données) et changements de lieux faits par les mairies depuis la veille."""
    depuis = (dt.datetime.now(PARIS) - dt.timedelta(hours=heures)).isoformat(timespec="seconds")
    with db() as c:
        corr = c.execute("SELECT commune, cle FROM corrections ORDER BY commune, cle").fetchall()
        faits = c.execute("SELECT * FROM journal WHERE ts >= ? AND action LIKE 'lieu%' ORDER BY ts", (depuis,)).fetchall()
    tous, connus, orph = espaces(), {}, []
    for r in corr:
        s_ = r["commune"]
        if s_ not in tous:
            continue
        if s_ not in connus:
            connus[s_] = {p["cle"] for p in contexte(s_)["osm"]}
        # pas un seul lieu connu : données des lieux absentes, ce n'est pas aux corrections d'alerter
        if connus[s_] and r["cle"] not in connus[s_]:
            orph.append(f"- {tous[s_]['nom']} : {r['cle'].split('|')[0]}")
    sortie = []
    if orph:
        sortie += ["Lieux corrigés par une mairie dont la fiche d'origine a disparu des données (renommée, déplacée ou fermée) :", *orph,
                   "La mairie voit une alerte dans son espace ; à revoir avec elle si elle ne s'en occupe pas.", ""]
    if faits:
        sortie.append(f"Lieux changés par les mairies depuis {heures} h :")
        champs = {"nom": "nom", "cat": "catégorie", "lat": "position", "horaires": "horaires", "tel": "téléphone", "web": "site",
                  "description": "description", "photo": "photo", "capacite": "capacité", "tarifs": "tarifs",
                  "reglement": "règlement", "reservation": "réservation"}
        for r in faits:
            slug_, _, reste = r["details"].partition(" ")
            if r["action"] in ("lieu ajouté", "lieu modifié", "lieu supprimé"):
                reste = reste.partition(" ")[2] or reste  # identifiant interne : le nom suffit
            else:
                reste = re.sub(r"\|-?[\d.]+\|-?[\d.]+", "", reste)  # clé d'un lieu : son nom suffit
            if r["action"] == "lieu OSM corrigé" and " " in reste:
                nom_, _, liste = reste.rpartition(" ")
                reste = f"{nom_} ({', '.join(champs[k] for k in liste.split(',') if k in champs)})"
            sortie.append(f"- {r['ts'][8:10]}/{r['ts'][5:7]} {r['ts'][11:16]} · {tous.get(slug_, {}).get('nom', slug_)} · {r['action']} · {reste} ({r['email']})")
    return "\n".join(sortie).strip()


def main():
    if sys.argv[1:] == ["--resume"]:
        init_db()
        if r := resume_lieux():
            print(r)
        return
    init_db()
    purger_journal()
    publier_tout()
    # chaque nuit, les messages arrivés à échéance disparaissent des fichiers publiés ; le journal de plus de 12 mois aussi
    def nettoyage():
        while True:
            time.sleep(3600)
            try:
                purger_journal()
                publier_tout()
                suivre_notes()
            except Exception as e:
                log("nettoyage", repr(e))
    threading.Thread(target=nettoyage, daemon=True).start()
    log(f"Espace mairie sur le port {PORT} (origine {ORIGIN}, e-mail : {MAIL})")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
