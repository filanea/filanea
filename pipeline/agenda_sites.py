#!/usr/bin/env python3
"""Événements de l'agenda du site de chaque mairie, repris sans ressaisie (utilisé par build_agenda.py).

La mairie indique l'adresse de l'agenda de son site dans son espace (onglet Événements) ; le serveur de l'espace la publie
dans contenus/<territoire>/sources-agenda.json. Chaque mise à jour des données relit ces adresses.
- Adresse fournie par un tiers : https seulement, sites privés ou locaux refusés (vérifié à chaque redirection, connexion
  à l'adresse IP vérifiée), délai et taille bornés, 3 redirections au plus, texte nettoyé (HTML retiré, longueurs bornées).
- Formats : iCal (The Events Calendar « ?ical=1 », Events Manager, Modern Events Calendar, Google Agenda public) ;
  API REST de The Events Calendar (/wp-json/tribe/events/v1/events) ; agenda OpenAgenda (adresse de sa page sur
  openagenda.com, lue par l'API v2 avec la clé de lecture de Filanea : variable OPENAGENDA_CLE, jamais versionnée) ;
  page d'agenda d'un site Concrete CMS à panneaux (liste par mois, fiche JSON de chaque événement, même site) ;
  une page qui annonce son flux iCal (<link rel="alternate" type="text/calendar">) est suivie, sur le même site seulement.
- Source indisponible : dernière version en cache, sinon rien. Jamais d'erreur bloquante.
- Mêmes règles que DATAtourisme : une seule occurrence, la prochaine (jours consécutifs regroupés), dans les 90 jours,
  31 jours au plus. Récurrences simples (RRULE quotidienne, hebdomadaire, mensuelle, annuelle) calculées ; les autres
  réduites à leur première date.
- Heures reprises telles que publiées (une heure UTC est convertie en heure de Paris). Lieu : position publiée (GEO),
  sinon adresse géocodée par la Base Adresse Nationale, sinon lieu utile de la commune portant ce nom, sinon l'événement
  est rattaché à la commune (« position »: "commune", au centre de la commune : l'application le dit et ne le place pas
  sur la carte). Aucune heure ni position inventée.

Développement : AGENDA_ADRESSES_LOCALES=1 accepte aussi http:// et localhost (flux d'essai servi en local), et OPENAGENDA_API
(API OpenAgenda d'essai, par exemple http://127.0.0.1:8123/v2). Jamais en production.
"""
import base64
import calendar
import datetime as dt
import hashlib
import html
import http.client
import ipaddress
import json
import math
import os
import re
import socket
import ssl
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

PARIS = ZoneInfo("Europe/Paris")
UA = "Filanea/1.0 (agenda des communes ; pipeline de données)"
TAILLE_MAX = 3 << 20
DELAI = 20  # secondes, pour toute la lecture
REDIRECTIONS = 3
PAGES_API = 5  # pages de 50 événements au plus (API de The Events Calendar)
MAX_EVENEMENTS = 300  # par site
OA_API = "https://api.openagenda.com/v2"
OA_PAGES = 3  # pages de 100 événements au plus (API v2 d'OpenAgenda)
OA_HOTES = ("openagenda.com", "www.openagenda.com", "api.openagenda.com")
OA_LANGUES = {"fr", "en", "de", "it", "es"}
# filtres de l'API v2 repris de l'adresse collée (commune, département, zone, mot-clé…), la clé jamais
OA_FILTRES = re.compile(r"^(adminLevel[1-6]|city|geo|keyword|search|locationUid|featured|status|age|accessibility)(\[|$)")
OA_STATUTS_ECARTES = {4, 6}  # reporté (sans nouvelle date), annulé
CACHE_HEURES = 20
RAYON_KM = 25  # au-delà du centre de la commune, une position publiée ou géocodée est écartée
GEOCODAGE = "https://data.geopf.fr/geocodage/search"
GEO_CACHE_JOURS = 30

MOTS_CATEGORIES = [
    (r"conseil municipal|r[ée]union publique|v[œoe]+ux d|comm[ée]mor|c[ée]r[ée]monie|[ée]lection|permanence|enqu[êe]te publique|citoyen", "citoyen", "Vie citoyenne"),
    (r"march[ée]|brocante|vide[- ]grenier|bourse aux|braderie", "marche", "Marché et brocante"),
    (r"\bsport|course|tournoi|match|trail|marathon|judo|football|tennis|p[ée]tanque|cyclo", "sport", "Sport"),
    (r"randonn[ée]e|balade|nature|jardin|botani|sortie nature", "nature", "Nature et balade"),
    (r"concert|spectacle|th[ée][aâ]tre|cin[ée]|exposition|conf[ée]rence|festival|lecture|danse|musique|\bcultur|\batelier|m[ée]diath[èe]que|biblioth[èe]que|conte", "culture", "Culture et spectacle"),
    (r"f[êe]te|no[ëe]l|\bbal\b|carnaval|animation|repas|soir[ée]e|loto|kermesse|t[ée]l[ée]thon", "fete", "Fête et animation"),
]
ENFANTS = re.compile(r"\b(enfants?|jeune public|famille|bébés?|tout-petits|parent-enfant|kids?)\b", re.I)
RUE = re.compile(r"^\s*\d|\b(rue|route|chemin|avenue|av\.|place|all[ée]e|impasse|boulevard|bd|quai|square|cours|lieu-dit|hameau|\d{5})\b", re.I)


def log(msg):
    print(f"[agenda des sites] {msg}", file=sys.stderr)


class Refus(Exception):
    """Adresse ou contenu refusé : le message est montré à la mairie (dans son espace)."""


# ------------------------------------------------------------------ lecture sûre d'une adresse fournie par un tiers

def locales_permises():
    return os.environ.get("AGENDA_ADRESSES_LOCALES") == "1"


def ip_publique(ip):
    a = ipaddress.ip_address(ip.split("%")[0])
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    return a.is_global and not (a.is_multicast or a.is_reserved or a.is_unspecified or a.is_loopback or a.is_link_local)


def normaliser_url(url):
    """webcal:// (lien « S'abonner » des agendas) → https:// ; espaces retirés."""
    url = (url or "").strip()
    return "https://" + url[len("webcal://"):] if url.lower().startswith("webcal://") else url


def verifier(url, locales=None):
    """(schéma, hôte, port, chemin, adresses IP vérifiées) d'une adresse sûre à lire ; Refus sinon."""
    locales = locales_permises() if locales is None else locales
    u = urllib.parse.urlsplit(normaliser_url(url))
    if u.scheme not in (("https", "http") if locales else ("https",)):
        raise Refus("seules les adresses https:// sont lues")
    if u.username or u.password:
        raise Refus("adresse avec identifiant refusée")
    hote = (u.hostname or "").rstrip(".").lower()
    if not hote:
        raise Refus("adresse sans nom de site")
    try:
        port = u.port or (443 if u.scheme == "https" else 80)
    except ValueError:
        raise Refus("port invalide") from None
    if port != 443 and not locales:
        raise Refus("port non standard refusé")
    try:
        ips = [i[4][0] for i in socket.getaddrinfo(hote, port, type=socket.SOCK_STREAM)]
    except (OSError, UnicodeError):
        raise Refus("site introuvable") from None
    ok = (lambda ip: ip_publique(ip) or ipaddress.ip_address(ip.split("%")[0]).is_loopback) if locales else ip_publique
    if not ips or not all(ok(ip) for ip in ips):
        raise Refus("adresse privée ou locale refusée")
    chemin = (u.path or "/") + (f"?{u.query}" if u.query else "")
    return u.scheme, hote, port, chemin, list(dict.fromkeys(ips))


def contexte_tls():
    ctx = ssl.create_default_context()
    # Python installé depuis python.org (macOS) sans certificats racine : ceux du système
    if not ctx.cert_store_stats().get("x509_ca") and os.path.exists("/etc/ssl/cert.pem"):
        ctx.load_verify_locations("/etc/ssl/cert.pem")
    return ctx


def lire(url, delai=DELAI, maxi=TAILLE_MAX, locales=None, entetes=None):
    """(contenu, type de contenu, adresse finale) ; Refus si l'adresse, une redirection ou la réponse ne convient pas.
    entetes : en-têtes ajoutés (clé d'API), envoyés au seul site de l'adresse de départ, jamais après une redirection ailleurs."""
    fin = time.monotonic() + delai
    url = normaliser_url(url)
    hote_depart = (urllib.parse.urlsplit(url).hostname or "").lower()
    for _ in range(REDIRECTIONS + 1):
        schema, hote, port, chemin, ips = verifier(url, locales)
        if hote != hote_depart:
            entetes = None
        if schema == "https":
            ctx = contexte_tls()
            c = http.client.HTTPSConnection(hote, port, timeout=delai, context=ctx)
        else:
            ctx, c = None, http.client.HTTPConnection(hote, port, timeout=delai)

        # connexion à une adresse IP vérifiée (pas de seconde résolution qui pourrait mener ailleurs), certificat du nom du site
        def connecter(c=c, ctx=ctx, ips=ips, port=port, hote=hote):
            erreur = None
            for ip in ips:
                try:
                    s = socket.create_connection((ip, port), max(1, fin - time.monotonic()))
                    break
                except OSError as e:
                    erreur = e
            else:
                raise erreur
            c.sock = ctx.wrap_socket(s, server_hostname=hote) if ctx else s
        c.connect = connecter
        r = None
        try:
            c.request("GET", chemin, headers={"User-Agent": UA, "Accept-Encoding": "identity",
                                              "Accept": "text/calendar, application/json;q=0.9, text/html;q=0.5, */*;q=0.1", **(entetes or {})})
            r = c.getresponse()
            if r.status in (301, 302, 303, 307, 308):
                loc = r.getheader("Location")
                if not loc:
                    raise Refus(f"redirection sans adresse (code {r.status})")
                url = urllib.parse.urljoin(url, loc)
                continue
            if r.status != 200:
                raise Refus(f"le site répond par une erreur (code {r.status})")
            n = r.getheader("Content-Length") or ""
            if n.isdigit() and int(n) > maxi:
                raise Refus("fichier trop volumineux")
            morceaux, taille = [], 0
            while True:
                if time.monotonic() > fin:
                    raise Refus("le site met trop de temps à répondre")
                b = r.read(65536)
                if not b:
                    break
                taille += len(b)
                if taille > maxi:
                    raise Refus("fichier trop volumineux")
                morceaux.append(b)
            return b"".join(morceaux), (r.getheader("Content-Type") or "").lower(), url
        except (OSError, http.client.HTTPException) as e:
            raise Refus("site injoignable" + (" (certificat invalide)" if isinstance(e, ssl.SSLError) else "")) from e
        finally:
            if r is not None:
                r.close()
            c.close()
    raise Refus("trop de redirections")


# ------------------------------------------------------------------ texte

def nettoyer(s, maxi):
    """Texte sans HTML ni caractères de contrôle, espaces resserrés, borné."""
    s = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", s or "")
    s = re.sub(r"(?i)<br\s*/?>|</p>|</li>|</h\d>", "\n", s)
    s = html.unescape(re.sub(r"<[^>]*>", " ", s))
    s = "".join(ch if ch in "\n" or unicodedata.category(ch)[0] != "C" else " " for ch in s)
    s = re.sub(r"[ \t ]+", " ", s)
    s = re.sub(r"\s*\n\s*", "\n", s).strip()
    s = re.sub(r"\n{2,}", "\n", s).replace("\n", " ")
    return s if len(s) <= maxi else s[: maxi - 1].rstrip() + "…"


def lien_web(s):
    s = (s or "").strip()
    return s[:300] if re.match(r"^https?://[^\s<>\"']+$", s) and len(s) <= 300 else ""


def mots(s):
    s = unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()
    return {m for m in re.findall(r"[a-z0-9]+", s) if len(m) >= 4}


def mots_titre(s):
    """Mots de 5 lettres et plus, comme l'application (fusionAgenda) pour repérer un même événement."""
    s = unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()
    return {m for m in re.split(r"[^a-z0-9]+", s) if len(m) >= 5}


def categorie(titre, cats):
    if ENFANTS.search(titre) or ENFANTS.search(cats):
        return "enfants", "Enfants et familles"
    for texte in (cats, titre):
        for motif, cat, label in MOTS_CATEGORIES:
            if texte and re.search(motif, texte, re.I):
                return cat, label
    return "autre", "Autre"


# ------------------------------------------------------------------ iCal (RFC 5545)

def _decouper(ligne):
    """« NOM;P=V;P2="a:b":valeur » → (NOM, {P: V}, valeur)."""
    q, i = False, 0
    for i, ch in enumerate(ligne):
        if ch == '"':
            q = not q
        elif ch == ":" and not q:
            break
    else:
        return None
    tete, valeur = ligne[:i], ligne[i + 1:]
    parts = re.findall(r'(?:[^;"]|"[^"]*")+', tete)
    if not parts:
        return None
    params = {}
    for p in parts[1:]:
        k, _, v = p.partition("=")
        params[k.strip().upper()] = v.strip().strip('"')
    return parts[0].strip().upper(), params, valeur


def texte_ical(v):
    return re.sub(r"\\([\\;,nN])", lambda m: "\n" if m.group(1) in "nN" else m.group(1), v)


def vevents(contenu):
    """Composants VEVENT : {NOM: [(params, valeur), …]} (propriétés des sous-composants, comme VALARM, ignorées)."""
    texte = contenu.decode("utf-8", "replace") if isinstance(contenu, bytes) else contenu
    texte = re.sub(r"\r?\n[ \t]", "", texte.lstrip("﻿"))
    evts, cur, prof = [], None, 0
    for ligne in texte.splitlines():
        d = _decouper(ligne)
        if not d:
            continue
        nom, params, valeur = d
        if nom == "BEGIN":
            if valeur.strip().upper() == "VEVENT" and cur is None:
                cur, prof = {}, 0
            elif cur is not None:
                prof += 1
        elif nom == "END" and cur is not None:
            if prof:
                prof -= 1
            elif valeur.strip().upper() == "VEVENT":
                evts.append(cur)
                cur = None
        elif cur is not None and not prof:
            cur.setdefault(nom, []).append((params, valeur))
    return evts


def est_ical(contenu):
    return b"BEGIN:VCALENDAR" in contenu[:4096].upper() or b"BEGIN:VEVENT" in contenu.upper()


def date_ical(valeur, params):
    """(datetime naïf à l'heure de Paris, journée entière ?) ; None si illisible.
    Une heure UTC (« Z ») ou d'un autre fuseau connu est convertie en heure de Paris ; sans fuseau, elle est gardée telle quelle."""
    v = valeur.strip()
    try:
        if params.get("VALUE") == "DATE" or re.fullmatch(r"\d{8}", v):
            return dt.datetime.strptime(v[:8], "%Y%m%d"), True
        m = re.fullmatch(r"(\d{8})T(\d{4})(\d{2})?(Z?)", v)
        if not m:
            return None
        d = dt.datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M")
    except ValueError:
        return None
    tz = None
    if m.group(4):
        tz = dt.timezone.utc
    elif params.get("TZID"):
        try:
            tz = ZoneInfo(params["TZID"].strip().lstrip("/"))
        except Exception:  # noqa: BLE001 : fuseau inconnu (« Romance Standard Time ») : heure gardée telle que publiée
            tz = None
    if tz is not None:
        d = d.replace(tzinfo=tz).astimezone(PARIS).replace(tzinfo=None)
    return d, False


def duree_ical(v):
    m = re.fullmatch(r"([+-]?)P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?", (v or "").strip())
    if not m or m.group(1) == "-":
        return None
    w, d, h, mi, s = (int(x or 0) for x in m.groups()[1:])
    return dt.timedelta(weeks=w, days=d, hours=h, minutes=mi, seconds=s)


JOURS = {"MO": 0, "TU": 1, "WE": 2, "TH": 3, "FR": 4, "SA": 5, "SU": 6}
RRULE_GEREES = {"FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST"}


def _jour_du_mois(d, regles_jours, jours_mois):
    """Le jour d correspond-il aux BYDAY (avec rang éventuel : 1SA, -1FR) ou BYMONTHDAY du mois ?"""
    n_mois = calendar.monthrange(d.year, d.month)[1]
    if jours_mois and not any(d.day == (j if j > 0 else n_mois + 1 + j) for j in jours_mois):
        return False
    if regles_jours:
        ok = False
        for rang, jour in regles_jours:
            if d.weekday() != jour:
                continue
            if rang is None or rang == (d.day - 1) // 7 + 1 or rang == -((n_mois - d.day) // 7 + 1):
                ok = True
        return ok
    return True


def debuts_recurrents(debut, rrule, exdates, jusqua):
    """Débuts (datetime naïfs) d'une règle de récurrence simple, jusqu'à la date « jusqua » ; None si la règle n'est pas gérée."""
    r = {}
    for part in rrule.split(";"):
        k, _, v = part.partition("=")
        if k:
            r[k.strip().upper()] = v.strip().upper()
    if set(r) - RRULE_GEREES or r.get("FREQ") not in ("DAILY", "WEEKLY", "MONTHLY", "YEARLY"):
        return None
    try:
        intervalle = max(1, int(r.get("INTERVAL", "1")))
        compte = int(r["COUNT"]) if "COUNT" in r else None
        jours_mois = [int(x) for x in r["BYMONTHDAY"].split(",")] if "BYMONTHDAY" in r else []
        mois = {int(x) for x in r["BYMONTH"].split(",")} if "BYMONTH" in r else set()
        regles_jours = []
        for x in r["BYDAY"].split(",") if "BYDAY" in r else []:
            m = re.fullmatch(r"([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)", x)
            if not m:
                return None
            regles_jours.append((int(m.group(1)) if m.group(1) else None, JOURS[m.group(2)]))
    except ValueError:
        return None
    freq = r["FREQ"]
    if any(rang is not None for rang, _ in regles_jours) and freq not in ("MONTHLY", "YEARLY"):
        return None
    if freq == "YEARLY" and any(rang is not None for rang, _ in regles_jours) and not mois:
        return None  # « 20e lundi de l'année » : non géré
    fin_regle = None
    if "UNTIL" in r:
        u = date_ical(r["UNTIL"], {})
        if not u:
            return None
        fin_regle = u[0] if not u[1] else u[0].replace(hour=23, minute=59)
    s = debut.date()
    lundi = s - dt.timedelta(days=s.weekday())
    debuts, n, d = [], 0, s
    limite = min(jusqua, fin_regle.date()) if fin_regle else jusqua
    while d <= limite:
        if freq == "DAILY":
            ok = (d - s).days % intervalle == 0 and (not regles_jours or d.weekday() in {j for _, j in regles_jours})
        elif freq == "WEEKLY":
            ok = ((d - lundi).days // 7) % intervalle == 0 and d.weekday() in ({j for _, j in regles_jours} or {s.weekday()})
        elif freq == "MONTHLY":
            ok = ((d.year - s.year) * 12 + d.month - s.month) % intervalle == 0 and (
                _jour_du_mois(d, regles_jours, jours_mois) if regles_jours or jours_mois else d.day == s.day)
        else:
            ok = (d.year - s.year) % intervalle == 0 and d.month in (mois or {s.month}) and (
                _jour_du_mois(d, regles_jours, jours_mois) if regles_jours or jours_mois else d.day == s.day)
        if ok and (freq == "YEARLY" or not mois or d.month in mois):
            x = dt.datetime.combine(d, debut.time())
            if fin_regle and x > fin_regle:
                break
            n += 1
            if d not in exdates:
                debuts.append(x)
            if compte and n >= compte:
                break
        d += dt.timedelta(days=1)
    return debuts


def occurrences_ical(contenu, today, horizon):
    """Événements bruts du flux : [{uid, titre, texte, lieu, geo, lien, cats, debut, fin, journee}], une occurrence par événement
    (la prochaine, jours consécutifs regroupés) ; et le nombre de récurrences non gérées (réduites à leur première date)."""
    par_uid, non_gerees = {}, 0
    for v in vevents(contenu):
        val = lambda k: (v.get(k) or [({}, "")])[0]  # noqa: E731
        if val("STATUS")[1].strip().upper() == "CANCELLED" or val("CLASS")[1].strip().upper() in ("PRIVATE", "CONFIDENTIAL"):
            if "RECURRENCE-ID" in v:  # occurrence annulée d'une série
                rid = date_ical(val("RECURRENCE-ID")[1], val("RECURRENCE-ID")[0])
                if rid:
                    par_uid.setdefault(val("UID")[1].strip(), {"maitre": None, "modifs": []})["modifs"].append((rid[0], None))
            continue
        d0 = date_ical(val("DTSTART")[1], val("DTSTART")[0])
        if not d0:
            continue
        debut, journee = d0
        if "DTEND" in v:
            d1 = date_ical(val("DTEND")[1], val("DTEND")[0])
            fin = d1[0] if d1 else debut
            if journee:  # fin exclusive : un événement du 12 se termine le 13 à 0 h
                fin = max(debut, fin - dt.timedelta(days=1))
        elif "DURATION" in v and (du := duree_ical(val("DURATION")[1])) is not None:
            fin = debut + du - (dt.timedelta(days=1) if journee and du >= dt.timedelta(days=1) else dt.timedelta(0))
        else:
            fin = debut
        fin = max(fin, debut)
        geo = None
        if (g := val("GEO")[1]) and (m := re.fullmatch(r"\s*(-?\d+(?:\.\d+)?)\s*[;,]\s*(-?\d+(?:\.\d+)?)\s*", g)):
            geo = (float(m.group(1)), float(m.group(2)))
        x = {
            "uid": val("UID")[1].strip() or f"{val('SUMMARY')[1]}|{debut:%Y%m%d}",
            "titre": nettoyer(texte_ical(val("SUMMARY")[1]), 140),
            "texte": nettoyer(texte_ical(val("DESCRIPTION")[1]), 1500),
            "lieu": nettoyer(texte_ical(val("LOCATION")[1]), 300),
            "lien": lien_web(val("URL")[1]),
            "cats": " ".join(texte_ical(c[1]) for c in v.get("CATEGORIES", [])),
            "geo": geo, "journee": journee, "debut": debut, "fin": fin,
            "rrule": val("RRULE")[1], "exdates": {d[0].date() for p, vs in v.get("EXDATE", []) for e in vs.split(",") if (d := date_ical(e, p))},
        }
        e = par_uid.setdefault(x["uid"], {"maitre": None, "modifs": []})
        if "RECURRENCE-ID" in v:
            rid = date_ical(val("RECURRENCE-ID")[1], val("RECURRENCE-ID")[0])
            e["modifs"].append((rid[0] if rid else debut, x))
        elif e["maitre"] is None:
            e["maitre"] = x
        else:  # même UID répété, une date par composant (agrégateurs) : autres dates du même événement
            e.setdefault("autres", []).append(x)
    res = []
    for e in par_uid.values():
        m = e["maitre"]
        candidats = []  # (début, fin, modèle)
        remplacees = {rid.date() for rid, _ in e["modifs"]}
        if m:
            duree = m["fin"] - m["debut"]
            debuts = None
            if m["rrule"]:
                debuts = debuts_recurrents(m["debut"], m["rrule"], m["exdates"], horizon + dt.timedelta(days=1))
                if debuts is None:
                    non_gerees += 1
            for d in debuts if debuts is not None else [m["debut"]]:
                if d.date() not in remplacees:
                    candidats.append((d, d + duree, m))
        autres = e.get("autres", [])
        candidats += [(x["debut"], x["fin"], x) for x in autres if x["debut"].date() not in remplacees]
        candidats += [(x["debut"], x["fin"], x) for _, x in e["modifs"] if x]
        candidats = sorted((c for c in candidats if c[1].date() >= today), key=lambda c: c[0])
        if not candidats:
            continue
        serie = [m, *autres]
        d0, d1, mod = candidats[0]
        for a, b, x in candidats[1:]:  # jours consécutifs regroupés (exposition décrite jour par jour)
            if (x is mod or (any(x is y for y in serie) and any(mod is y for y in serie))) and a.date() <= d1.date() + dt.timedelta(days=1):
                d1 = max(d1, b)
            else:
                break
        res.append(dict(mod, debut=d0, fin=d1))
    return res, non_gerees


# ------------------------------------------------------------------ API REST de The Events Calendar

def est_api_tec(url):
    return "/wp-json/tribe/events/v1/events" in urllib.parse.urlsplit(url).path


def occurrences_tec(pages, today):
    """Événements de l'API REST de The Events Calendar (pages JSON déjà lues), au format de occurrences_ical."""
    res = []
    for doc in pages:
        for ev in doc.get("events", []) if isinstance(doc, dict) else []:
            if not isinstance(ev, dict) or ev.get("status") not in (None, "publish"):
                continue
            try:
                debut = dt.datetime.strptime(str(ev.get("start_date", ""))[:16], "%Y-%m-%d %H:%M")
                fin = dt.datetime.strptime(str(ev.get("end_date", "") or ev.get("start_date", ""))[:16], "%Y-%m-%d %H:%M")
            except ValueError:
                continue
            journee = bool(ev.get("all_day"))
            if journee:
                debut, fin = debut.replace(hour=0, minute=0), fin.replace(hour=0, minute=0)
            venue = ev.get("venue") if isinstance(ev.get("venue"), dict) else {}
            lieu = ", ".join(str(venue.get(k) or "").strip() for k in ("venue", "address", "zip", "city") if str(venue.get(k) or "").strip())
            geo = None
            try:
                if venue.get("geo_lat") not in (None, "") and venue.get("geo_lng") not in (None, ""):
                    geo = (float(venue["geo_lat"]), float(venue["geo_lng"]))
            except (TypeError, ValueError):
                geo = None
            cats = " ".join(str(c.get("name", "")) for c in ev.get("categories", []) if isinstance(c, dict))
            fin = max(fin, debut)
            if fin.date() < today:
                continue
            res.append({"uid": f"tec-{ev.get('id')}", "titre": nettoyer(str(ev.get("title", "")), 140),
                        "texte": nettoyer(str(ev.get("description", "") or ev.get("excerpt", "")), 1500), "lieu": nettoyer(lieu, 300),
                        "lien": lien_web(str(ev.get("url", ""))), "cats": nettoyer(cats, 200), "geo": geo, "journee": journee,
                        "debut": debut, "fin": fin, "prix": nettoyer(str(ev.get("cost", "") or ""), 60)})
    return res


def url_api(url, today):
    u = urllib.parse.urlsplit(url)
    q = dict(urllib.parse.parse_qsl(u.query))
    q.setdefault("start_date", today.isoformat())
    q.setdefault("per_page", "50")
    return urllib.parse.urlunsplit(u._replace(query=urllib.parse.urlencode(q)))


# ------------------------------------------------------------------ OpenAgenda (API v2)

def est_openagenda(url):
    return (urllib.parse.urlsplit(normaliser_url(url)).hostname or "").lower().rstrip(".") in OA_HOTES


def api_openagenda():
    """Adresse de l'API ; en développement (AGENDA_ADRESSES_LOCALES=1), OPENAGENDA_API peut désigner une API d'essai locale."""
    return os.environ.get("OPENAGENDA_API", OA_API).rstrip("/") if locales_permises() else OA_API


def cle_openagenda():
    """Clé de lecture de Filanea (compte OpenAgenda, paramètres > API) : configuration privée du serveur, jamais versionnée."""
    return os.environ.get("OPENAGENDA_CLE", "").strip()


def agenda_openagenda(url):
    """(uid, slug, filtres) de l'adresse collée : page de l'agenda (openagenda.com/<slug>, /fr/<slug>/events/…,
    /agendas/<uid>) ou adresse de l'API (api.openagenda.com/v2/agendas/<uid>/events?…). Filtres : ceux de l'API v2 présents
    dans l'adresse (commune, département, zone…), la clé jamais."""
    u = urllib.parse.urlsplit(normaliser_url(url))
    parts = [urllib.parse.unquote(p) for p in u.path.split("/") if p]
    if (u.hostname or "").lower() == "api.openagenda.com":
        parts = parts[1:] if parts[:1] == ["v2"] else parts
    elif parts[:1] and parts[0].lower() in OA_LANGUES:
        parts = parts[1:]
    uid = slug = None
    if len(parts) >= 2 and parts[0] == "agendas" and parts[1].isdigit():
        uid = parts[1]
    elif parts and parts[0] != "agendas" and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,99}", parts[0]):
        slug = parts[0]
    else:
        raise Refus("adresse OpenAgenda non reconnue : indiquez celle de la page de l'agenda (openagenda.com/nom-de-l-agenda)")
    filtres = [(k, v) for k, v in urllib.parse.parse_qsl(u.query) if OA_FILTRES.match(k)][:20]
    return uid, slug, filtres


def texte_oa(v):
    """Champ multilingue ({"fr": …} : le français s'il existe, même vide, sinon la première langue remplie) ou texte simple."""
    if isinstance(v, dict):
        v = v["fr"] if "fr" in v else next((x for x in v.values() if x), "")
    if isinstance(v, list):
        v = " ".join(str(x) for x in v if isinstance(x, (str, int, float)))
    return v if isinstance(v, str) else ""


def sans_markdown(s):
    s = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", s or "")  # liens et images : texte seul
    return re.sub(r"(^|\n)\s*(#{1,6}|>|[-*+]\s)\s*|\*{1,3}|_{2,3}|`+", r"\1", s)


def date_oa(s):
    """« 2027-03-06T14:30:00+0100 », « …:00.000Z » ou sans fuseau → datetime naïf à l'heure de Paris ; None si illisible."""
    m = re.fullmatch(r"(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?", str(s or "").strip())
    if not m:
        return None
    try:
        d = dt.datetime.strptime(f"{m.group(1)} {m.group(2)}:{m.group(3)}", "%Y-%m-%d %H:%M")
    except ValueError:
        return None
    if m.group(4):
        z = m.group(4).replace(":", "")
        tz = dt.timezone.utc if z == "Z" else dt.timezone((1 if z[0] == "+" else -1) * dt.timedelta(hours=int(z[1:3]), minutes=int(z[3:5])))
        d = d.replace(tzinfo=tz).astimezone(PARIS).replace(tzinfo=None)
    return d


def occurrences_openagenda(pages, today):
    """Événements de l'API v2 d'OpenAgenda (pages JSON déjà lues), au format de occurrences_ical : la prochaine date
    (créneaux de jours consécutifs regroupés). Écartés : annulés, reportés, en ligne seulement, non publiés."""
    res = []
    for doc in pages:
        for ev in doc.get("events", []) if isinstance(doc, dict) else []:
            if not isinstance(ev, dict) or ev.get("removed") or ev.get("state") not in (None, 2):
                continue
            if ev.get("status") in OA_STATUTS_ECARTES or ev.get("attendanceMode") == 2:
                continue
            creneaux = []
            for t in ev.get("timings") or []:
                if isinstance(t, dict) and (d0 := date_oa(t.get("begin"))):
                    d1 = date_oa(t.get("end")) or d0
                    creneaux.append((d0, max(d0, d1)))
            creneaux = sorted(c for c in creneaux if c[1].date() >= today)
            if not creneaux:
                continue
            debut, fin = creneaux[0]
            for a, b in creneaux[1:]:
                if a.date() <= fin.date() + dt.timedelta(days=1):
                    fin = max(fin, b)
                else:
                    break
            # créneau de 0 h à 23 h 59 (ou au lendemain 0 h) : journée entière, sans heure
            journee = debut.time() == dt.time(0) and (fin.time() >= dt.time(23, 59) or (fin.time() == dt.time(0) and fin > debut))
            if journee:
                fin = max(debut, fin.replace(hour=0, minute=0) - (dt.timedelta(days=1) if fin.time() == dt.time(0) else dt.timedelta(0)))
            loc = ev.get("location") if isinstance(ev.get("location"), dict) else {}
            adresse = str(loc.get("address") or "").strip()
            ville = " ".join(str(loc.get(k) or "").strip() for k in ("postalCode", "city") if str(loc.get(k) or "").strip())
            if ville and sans_accent(str(loc.get("city") or "")) not in sans_accent(adresse):
                adresse = f"{adresse}, {ville}" if adresse else ville
            lieu = ", ".join(x for x in (str(loc.get("name") or "").strip(), adresse) if x)
            geo = None
            try:
                if loc.get("latitude") not in (None, "") and loc.get("longitude") not in (None, ""):
                    geo = (float(loc["latitude"]), float(loc["longitude"]))
            except (TypeError, ValueError):
                geo = None
            droits = ev.get("rights") if isinstance(ev.get("rights"), dict) else {}
            concedant = texte_oa((droits.get("licensor") or {}).get("name")) if isinstance(droits.get("licensor"), dict) else ""
            if not concedant and isinstance(ev.get("originAgenda"), dict):
                concedant = texte_oa(ev["originAgenda"].get("title"))
            licence = texte_oa((droits.get("license") or {}).get("name")) if isinstance(droits.get("license"), dict) else ""
            texte = texte_oa(ev.get("description")) or sans_markdown(texte_oa(ev.get("longDescription")))
            res.append({"uid": f"oa-{ev.get('uid')}", "titre": nettoyer(texte_oa(ev.get("title")), 140), "texte": nettoyer(texte, 1500),
                        "lieu": nettoyer(lieu, 300), "lien": lien_web(str(ev.get("canonicalUrl") or "")),
                        "cats": nettoyer(texte_oa(ev.get("keywords")), 200), "geo": geo, "geo_sur": geo is not None,
                        "journee": journee, "debut": debut, "fin": fin, "prix": nettoyer(texte_oa(ev.get("conditions")), 60),
                        "source": nettoyer(f"OpenAgenda : {concedant}" if concedant else "OpenAgenda", 110) + " (openagenda.com)",
                        "licence": nettoyer(licence, 80)})
    return res


def recuperer_openagenda(url, today, lecteur):
    """Pages JSON de l'API v2 pour l'agenda de cette adresse : événements de la veille à J+92, 100 par page."""
    cle = cle_openagenda()
    if not cle:
        raise Refus("la lecture des agendas OpenAgenda n'est pas encore activée : contactez l'équipe Filanea")
    uid, slug, filtres = agenda_openagenda(url)
    entetes, api = {"key": cle}, api_openagenda()

    def json_de(adresse):
        contenu, _, _ = lecteur(adresse, entetes=entetes)
        try:
            return json.loads(contenu)
        except ValueError:
            raise Refus("la réponse d'OpenAgenda n'est pas lisible (JSON attendu)") from None

    if uid is None:
        doc = json_de(f"{api}/agendas?" + urllib.parse.urlencode([("slug[]", slug), ("size", "1")]))
        trouve = [a for a in doc.get("agendas", []) if isinstance(a, dict) and a.get("slug") == slug] if isinstance(doc, dict) else []
        if not trouve or not str(trouve[0].get("uid", "")).isdigit():
            raise Refus("agenda OpenAgenda introuvable : vérifiez l'adresse (page publique de l'agenda)")
        uid = str(trouve[0]["uid"])
    base = [("timings[gte]", f"{today - dt.timedelta(days=1)}T00:00:00.000Z"), ("timings[lte]", f"{today + dt.timedelta(days=92)}T23:59:59.000Z"),
            ("size", "100"), ("detailed", "1"), ("monolingual", "fr"), ("sort", "timings.asc"), *filtres]
    pages, apres = [], None
    while len(pages) < OA_PAGES:
        q = base + [("after[]", str(a)) for a in apres or []]
        doc = json_de(f"{api}/agendas/{uid}/events?" + urllib.parse.urlencode(q))
        if not isinstance(doc, dict):
            break
        pages.append(doc)
        apres = doc.get("after")
        if not doc.get("events") or not isinstance(apres, list) or not apres:
            break
    return pages


# ------------------------------------------------------------------ Concrete CMS : page d'agenda à panneaux

# Page d'agenda d'un site Concrete CMS (thème Systematik, courant chez les communes et intercommunalités) : la liste du mois
# porte les identifiants des événements (data-open-panel), le détail de chacun est servi en JSON par /api/page/<id>,
# et les mois se suivent par ?params=<JSON en base64> (filtre, mois, année).
PANNEAU = re.compile(rb"data-open-panel=[\"'](\d{1,9})[\"']")
PANNEAU_MOIS = re.compile(rb"href=[\"'][^\"']*\?params=([A-Za-z0-9+/=%_-]{8,300})[\"']")
PANNEAUX_MAX = 80  # fiches lues au plus par site
HEURE = re.compile(r"^(\d{1,2})\s*[:hH]\s*(\d{2})$")


def est_agenda_panneaux(page):
    """Panneau d'agenda présent, et des événements ou la navigation par mois (un mois peut être vide)."""
    debut = page[:400000]
    return b'"panelAgenda"' in debut and (PANNEAU.search(debut) or PANNEAU_MOIS.search(debut)) is not None


def params_panneaux(page, url):
    """Paramètres de navigation de la page (filtre de l'adresse donnée s'il y en a un) ; None si la page n'en a pas."""
    def decode(v):
        v = urllib.parse.unquote(v)
        try:
            d = json.loads(base64.b64decode(v + "=" * (-len(v) % 4)))
        except (ValueError, TypeError):
            return None
        return d if isinstance(d, dict) and {"month", "year"} <= d.keys() else None
    donne = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query)).get("params")
    for v in ([donne] if donne else []) + [m.group(1).decode() for m in PANNEAU_MOIS.finditer(page[:400000])]:
        if (d := decode(v)):
            return d
    return None


def recuperer_panneaux(url, page, finale, today, lecteur):
    """Fiches JSON des événements des mois couvrant les 90 prochains jours (même site), chacune avec son identifiant (_id)."""
    u = urllib.parse.urlsplit(finale)
    params = params_panneaux(page, url)
    pages = [page]
    if params is not None:
        pages, mois, fin = [], today.replace(day=1), today + dt.timedelta(days=90)
        while mois <= fin:
            p = dict(params, month=str(mois.month), year=str(mois.year))
            code = base64.b64encode(json.dumps(p, ensure_ascii=False, separators=(",", ":")).encode()).decode()
            contenu, _, adresse = lecteur(urllib.parse.urlunsplit(u._replace(query="params=" + urllib.parse.quote(code, safe=""), fragment="")))
            if urllib.parse.urlsplit(adresse).hostname == u.hostname:
                pages.append(contenu)
            mois = (mois + dt.timedelta(days=32)).replace(day=1)
    ids = list(dict.fromkeys(m.group(1).decode() for p in pages for m in PANNEAU.finditer(p)))[:PANNEAUX_MAX]
    fiches = []
    for i in ids:
        try:
            contenu, _, adresse = lecteur(urllib.parse.urlunsplit((u.scheme, u.netloc, f"/api/page/{i}", "", "")))
            doc = json.loads(contenu)
        except (Refus, ValueError):
            continue  # une fiche illisible n'empêche pas les autres
        if isinstance(doc, dict) and urllib.parse.urlsplit(adresse).hostname == u.hostname:
            fiches.append(dict(doc, _id=i))
    if ids and not fiches:
        raise Refus("les événements de cette page d'agenda n'ont pas pu être lus")
    return fiches


def occurrences_panneaux(fiches, today):
    """Événements des fiches JSON (Concrete CMS), au format de occurrences_ical. Dates : horodatages du jour (heure de
    Paris) ; heures publiées à part. Coordonnées de contact jamais reprises."""
    def jour(v):
        try:
            return dt.datetime.fromtimestamp(int(str(v).strip()), PARIS).date()
        except (TypeError, ValueError, OverflowError, OSError):
            return None

    def heure(v):
        m = HEURE.match(str(v or "").strip())
        return dt.time(int(m.group(1)), int(m.group(2))) if m and int(m.group(1)) < 24 and int(m.group(2)) < 60 else None
    res = []
    for f in fiches:
        if not isinstance(f, dict) or f.get("type") != "agenda" or not (d0 := jour(f.get("event_date_debut"))):
            continue
        d1 = max(jour(f.get("event_date_fin")) or d0, d0)
        if d1 < today:
            continue
        h0, h1 = heure(f.get("event_heure_debut")), heure(f.get("event_heure_fin"))
        debut = dt.datetime.combine(d0, h0 or dt.time(0))
        sans_fin = not h0 or not h1 or h1 == h0  # même heure au début et à la fin : pas d'heure de fin publiée
        fin = max(debut, dt.datetime.combine(d1, h1 if h0 and h1 else (h0 or dt.time(0))))
        ville = nettoyer(str(f.get("event_ville") or ""), 80)
        ville = ville.title() if ville.isupper() else ville
        lieu = ", ".join(x for x in (nettoyer(str(f.get("event_adresse") or ""), 200),
                                     " ".join(y for y in (nettoyer(str(f.get("event_cp") or ""), 10), ville) if y)) if x)
        res.append({"uid": f"panneau-{f.get('_id') or f.get('url')}", "titre": nettoyer(str(f.get("nom") or ""), 140),
                    "texte": nettoyer(str(f.get("resume") or ""), 1500), "lieu": nettoyer(lieu, 300), "ville": ville,
                    "lien": lien_web(str(f.get("url") or "")), "cats": nettoyer(str(f.get("event_categorie") or ""), 200),
                    "geo": None, "journee": not h0, "sans_heure_fin": sans_fin, "debut": debut, "fin": fin,
                    "prix": nettoyer(str(f.get("event_tarif") or ""), 60)})
    return res


# ------------------------------------------------------------------ récupération avec cache

def flux_ical_annonce(page, base):
    """Adresse du flux iCal qu'une page HTML annonce (<link rel="alternate" type="text/calendar" href="…">), sur le même site."""
    for m in re.finditer(rb"<link\b[^>]*>", page[:200000], re.I):
        tag = m.group(0).decode("utf-8", "replace")
        if re.search(r"type=[\"']text/calendar", tag, re.I) and (h := re.search(r"href=[\"']([^\"']+)", tag, re.I)):
            url = urllib.parse.urljoin(base, html.unescape(h.group(1)))
            if urllib.parse.urlsplit(url).hostname == urllib.parse.urlsplit(base).hostname:
                return url
    return None


def recuperer(url, today, lecteur=lire):
    """Contenu de la source : ('ical', octets), ('tec', [pages JSON]), ('openagenda', [pages JSON]) ou ('panneaux', [fiches
    JSON]) ; Refus sinon."""
    if est_openagenda(url):
        return "openagenda", recuperer_openagenda(url, today, lecteur)
    if est_api_tec(url):
        pages, suivante = [], url_api(url, today)
        hote = urllib.parse.urlsplit(url).hostname
        while suivante and len(pages) < PAGES_API:
            contenu, _, _ = lecteur(suivante)
            try:
                doc = json.loads(contenu)
            except ValueError:
                raise Refus("la réponse de l'API n'est pas lisible (JSON attendu)") from None
            pages.append(doc)
            suivante = doc.get("next_rest_url") if isinstance(doc, dict) else None
            if suivante and urllib.parse.urlsplit(suivante).hostname != hote:
                suivante = None
        return "tec", pages
    contenu, typ, finale = lecteur(url)
    if est_ical(contenu):
        return "ical", contenu
    if "html" in typ or contenu.lstrip()[:200].lower().startswith((b"<!doctype", b"<html")):
        if (annonce := flux_ical_annonce(contenu, finale)):
            contenu, _, _ = lecteur(annonce)
            if est_ical(contenu):
                return "ical", contenu
        if est_agenda_panneaux(contenu):
            return "panneaux", recuperer_panneaux(url, contenu, finale, today, lecteur)
        raise Refus("cette page n'est pas un agenda au format iCal : indiquez l'adresse du flux (souvent terminée par ?ical=1 ou .ics)")
    raise Refus("le contenu n'est pas un agenda au format iCal")


def recuperer_avec_cache(url, cache, today, lecteur=lire):
    """(genre, contenu, état) : lu au plus une fois toutes les CACHE_HEURES heures ; source indisponible : cache, sinon (None, None, état)."""
    cle = hashlib.sha1(url.encode()).hexdigest()[:16]
    path = os.path.join(cache, f"agenda-site-{cle}.json")
    ancien = None
    try:
        with open(path, encoding="utf-8") as fh:
            ancien = json.load(fh)
    except (OSError, ValueError):
        pass
    if ancien and time.time() - os.path.getmtime(path) < CACHE_HEURES * 3600:
        return ancien["genre"], ancien["contenu"].encode() if ancien["genre"] == "ical" else ancien["contenu"], {"statut": "ok", "lu_le": ancien["lu_le"]}
    try:
        genre, contenu = recuperer(url, today, lecteur)
    except Refus as e:
        if ancien:
            return ancien["genre"], ancien["contenu"].encode() if ancien["genre"] == "ical" else ancien["contenu"], {
                "statut": "cache", "message": str(e), "lu_le": ancien["lu_le"]}
        return None, None, {"statut": "erreur", "message": str(e)}
    lu_le = dt.datetime.now(PARIS).isoformat(timespec="minutes")
    os.makedirs(cache, exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8") as fh:
        json.dump({"url": url, "genre": genre, "lu_le": lu_le,
                   "contenu": contenu.decode("utf-8", "replace") if genre == "ical" else contenu}, fh, ensure_ascii=False)
    os.replace(path + ".tmp", path)
    return genre, contenu, {"statut": "ok", "lu_le": lu_le}


# ------------------------------------------------------------------ positions

def km(a_lat, a_lon, b_lat, b_lon):
    x = math.radians(b_lon - a_lon) * math.cos(math.radians((a_lat + b_lat) / 2))
    return 6371 * math.hypot(x, math.radians(b_lat - a_lat))


class Geocodeur:
    """Base Adresse Nationale (Géoplateforme de l'IGN), réponses gardées en cache (GEO_CACHE_JOURS jours)."""

    def __init__(self, cache, lecteur=None):
        self.path = os.path.join(cache, "geocodage-agenda-sites.json")
        self.lecteur = lecteur
        try:
            with open(self.path, encoding="utf-8") as fh:
                self.cache = json.load(fh)
        except (OSError, ValueError):
            self.cache = {}
        self.change = False

    @staticmethod
    def cle(params):
        return urllib.parse.urlencode(sorted(params.items()))

    def _cherche(self, params):
        cle = self.cle(params)
        x = self.cache.get(cle)
        if x and time.time() - x["t"] < GEO_CACHE_JOURS * 86400:
            return x["r"]
        try:
            url = f"{GEOCODAGE}?{urllib.parse.urlencode(params)}"
            if self.lecteur:
                contenu = self.lecteur(url)
            else:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=15, context=contexte_tls()) as r:
                    contenu = r.read(1 << 20)
            feats = json.loads(contenu).get("features", [])
        except Exception as e:  # noqa: BLE001 : service indisponible : rien (réessayé à la mise à jour suivante)
            log(f"géocodage indisponible ({e})")
            return None
        r = [{"lat": f["geometry"]["coordinates"][1], "lon": f["geometry"]["coordinates"][0], "score": f["properties"].get("score", 0),
              "type": f["properties"].get("type", ""), "city": f["properties"].get("city", ""), "label": f["properties"].get("label", ""),
              "name": f["properties"].get("name", "")}
             for f in feats if f.get("geometry")]
        self.cache[cle] = {"t": int(time.time()), "r": r}
        self.change = True
        return r

    def commune(self, nom, pres):
        """Centre (lat, lon) de la commune de ce nom, la plus proche de « pres »."""
        r = self._cherche({"q": nom, "type": "municipality", "limit": "5", "lat": f"{pres[0]:.4f}", "lon": f"{pres[1]:.4f}"}) or []
        ok = [x for x in r if sans_accent(x["city"]) == sans_accent(nom)]
        return (ok[0]["lat"], ok[0]["lon"]) if ok else None

    def adresse(self, texte, centre):
        r = self._cherche({"q": texte[:200], "limit": "1", "lat": f"{centre[0]:.4f}", "lon": f"{centre[1]:.4f}"}) or []
        if r and r[0]["score"] >= 0.6 and r[0]["type"] in ("housenumber", "street", "locality") and km(*centre, r[0]["lat"], r[0]["lon"]) <= RAYON_KM:
            # la voie trouvée doit être celle de l'adresse : la BAN propose parfois une voie voisine (« place des X » pour « place des Y »)
            voie = {m for m in mots(r[0].get("name") or r[0]["label"]) if not m.isdigit()} - mots(r[0]["city"])
            if voie <= mots(texte):
                return r[0]["lat"], r[0]["lon"]
        return None

    def enregistrer(self):
        if self.change:
            with open(self.path + ".tmp", "w", encoding="utf-8") as fh:
                json.dump(self.cache, fh, ensure_ascii=False)
            os.replace(self.path + ".tmp", self.path)


def sans_accent(s):
    return "".join(c for c in unicodedata.normalize("NFD", s or "") if unicodedata.category(c) != "Mn").lower().replace("-", " ").strip()


def decouper_lieu(texte, commune):
    """« Salle des fêtes, 12 rue de la Mairie, 99999 Exempleville, France » → (« Salle des fêtes », « 12 rue de la Mairie, 99999 Exempleville »)."""
    parts = [p.strip() for p in re.split(r"\s*[,;\n]\s*", texte or "") if p.strip()]
    parts = [p for p in parts if sans_accent(p) not in ("france", "fr")]
    if not parts:
        return "", ""
    if len(parts) == 1:
        return (parts[0], parts[0]) if RUE.search(parts[0]) else (parts[0], "")
    if RUE.search(parts[0]):  # pas de nom de salle : l'adresse commence tout de suite
        return parts[0], ", ".join(parts)
    return parts[0], ", ".join(parts[1:])


def lieu_utile(nom, commune, pois):
    """Le lieu utile de la commune dont tous les mots distinctifs figurent dans le nom du lieu de l'événement (un seul)."""
    w = mots(nom) - mots(commune)
    if not w:
        return None
    c = [p for p in pois if len(p) > 5 and sans_accent(p[3]) == sans_accent(commune)
         and (m := mots((p[6].get("n") if len(p) > 6 and isinstance(p[6], dict) else None) or p[0]) - mots(commune)) and m <= w]
    noms = {p[0] for p in c}
    return c[0] if len(noms) == 1 else None


# ------------------------------------------------------------------ événements d'une source

def evenements_source(source, bruts, today, horizon, centre, geocodeur, pois, duree_max=31):
    """Événements au format de l'agenda (agenda.json) ; et le décompte de ceux qui sont écartés."""
    commune = source["commune_ban"]
    hote = (urllib.parse.urlsplit(source["url"]).hostname or "").removeprefix("www.")
    evts, ecartes, vus = [], {"passés ou lointains": 0, "trop longs": 0, "sans titre": 0, "doublons": 0}, set()
    for x in sorted(bruts, key=lambda x: x["debut"]):
        d0, d1 = x["debut"].date(), x["fin"].date()
        if not x["titre"]:
            ecartes["sans titre"] += 1
            continue
        if d1 < today or d0 > horizon:
            ecartes["passés ou lointains"] += 1
            continue
        if (d1 - d0).days > duree_max:
            ecartes["trop longs"] += 1
            continue
        if x.get("geo_sur") and centre and km(*centre, *x["geo"]) > RAYON_KM:  # lieu sûr (agrégateur), loin de la commune
            ecartes.setdefault("hors de la commune", 0)
            ecartes["hors de la commune"] += 1
            continue
        cle = (sans_accent(x["titre"]), d0)
        if cle in vus:
            ecartes["doublons"] += 1
            continue
        vus.add(cle)
        # événement relayé, qui a lieu dans une commune voisine (indiquée par le site) : situé dans celle-ci
        ville, centre_lieu = commune, centre
        if x.get("ville") and centre and sans_accent(x["ville"]) != sans_accent(commune):
            c_ = geocodeur.commune(x["ville"], centre)
            if c_ and km(*centre, *c_) <= RAYON_KM:
                ville, centre_lieu = x["ville"], c_
        nom_lieu, adresse = decouper_lieu(x["lieu"], ville)
        pos, precis = None, True
        if x["geo"] and centre and km(*centre, *x["geo"]) <= RAYON_KM:
            pos = x["geo"]
        if not pos and adresse and centre:
            q = adresse if sans_accent(ville) in sans_accent(adresse) else f"{adresse} {ville}"
            pos = geocodeur.adresse(q, centre_lieu)
        # lieu connu de la carte, cherché dans les deux communes (un lieu en limite peut être rattaché à l'autre)
        if not pos and nom_lieu and (p := lieu_utile(nom_lieu, ville, pois) or (ville != commune and lieu_utile(nom_lieu, commune, pois))):
            pos = (p[4], p[5])
        if not pos:
            if not centre:
                ecartes.setdefault("sans position", 0)
                ecartes["sans position"] += 1
                continue
            pos, precis = centre_lieu, False
        horaire = not x["journee"]
        h0 = f"{x['debut']:%H:%M}" if horaire else ""
        h1 = f"{x['fin']:%H:%M}" if horaire and x["fin"] > x["debut"] and not x.get("sans_heure_fin") else ""
        if horaire and d1 == d0 + dt.timedelta(days=1) and x["fin"].hour < 6:  # 20 h – 2 h : même soirée
            d1 = d0
        cat, cat_label = categorie(x["titre"], x["cats"])
        e = {
            "id": "site-" + hashlib.sha1((f"{source['commune']}|{source['membre']}|{x['uid']}" if source.get("membre")
                                          else f"{source['commune']}|{x['uid']}").encode()).hexdigest()[:14],
            "titre": x["titre"], "texte": x["texte"], "cat": cat, "cat_label": cat_label,
            "debut": d0.isoformat(), "fin": d1.isoformat(), "heure_debut": h0, "heure_fin": h1,
            "lieu": (nom_lieu or ville)[:140], "adresse": (adresse if adresse != nom_lieu else "")[:200],
            "lat": round(pos[0], 6), "lon": round(pos[1], 6), "prix": x.get("prix", ""), "lien": x["lien"],
            "commune": source["commune"], "commune_nom": commune, "source": (x.get("source") or f"Site de la mairie ({hote})")[:120],
            "origine": "site",
        }
        if x.get("licence"):
            e["licence"] = x["licence"]
        if not precis:
            e["position"] = "commune"
        if ville != commune:
            e["ville"] = ville
        evts.append(e)
        if len(evts) >= MAX_EVENEMENTS:
            break
    return evts, ecartes


def lire_sources(contenus, territoire):
    try:
        with open(os.path.join(contenus, territoire, "sources-agenda.json"), encoding="utf-8") as fh:
            doc = json.load(fh)
    except (OSError, ValueError):
        return []
    return [s for s in doc.get("sources", []) if isinstance(s, dict) and s.get("commune") and s.get("url") and s.get("commune_ban")]


def evenements_des_sites(sources, cache, today, horizon, pres, pois, lecteur=lire, geocodeur=None):
    """Événements de tous les sites ; et l'état de chaque source (affiché à la mairie dans son espace)."""
    geocodeur = geocodeur or Geocodeur(cache)
    evts, etats = [], []
    for s in sources:
        etat = {"commune": s["commune"], "url": s["url"]} | ({"membre": s["membre"]} if s.get("membre") else {})
        nom = f"{s['commune']} › {s['commune_nom']}" if s.get("membre") else s["commune"]
        genre, contenu, e = recuperer_avec_cache(s["url"], cache, today, lecteur)
        etat.update(e)
        if genre:
            if genre == "ical":
                bruts, non_gerees = occurrences_ical(contenu, today, horizon)
            elif genre == "openagenda":
                bruts, non_gerees = occurrences_openagenda(contenu, today), 0
            elif genre == "panneaux":
                bruts, non_gerees = occurrences_panneaux(contenu, today), 0
            else:
                bruts, non_gerees = occurrences_tec(contenu, today), 0
            centre = geocodeur.commune(s["commune_ban"], pres)
            liste, ecartes = evenements_source(s, bruts, today, horizon, centre, geocodeur, pois)
            liste, relais = sans_relais(evts, liste)
            if relais:
                ecartes["déjà repris d'un autre site"] = relais
            etat["evenements"] = len(liste)
            if non_gerees:
                etat["recurrences_non_gerees"] = non_gerees
            evts += liste
            log(f"{nom} : {len(liste)} événements ({e['statut']}) ; écartés : "
                + ", ".join(f"{k} {v}" for k, v in ecartes.items() if v) + (f" ; récurrences réduites à leur 1re date : {non_gerees}" if non_gerees else ""))
        else:
            log(f"{nom} : source illisible ({e.get('message')})")
        etats.append(etat)
    geocodeur.enregistrer()
    return evts, etats


def chez_elle(e):
    """L'événement a lieu dans la commune du site qui le publie (son nom figure dans le lieu ou l'adresse)."""
    return bool(e.get("commune_nom")) and sans_accent(e["commune_nom"]) in sans_accent(f"{e.get('lieu', '')} {e.get('adresse', '')}")


def sans_relais(deja, liste):
    """Un événement relayé par plusieurs sites (même titre, même jour) n'est gardé qu'une fois : de préférence celui du site
    de la commune où il a lieu, sinon le premier lu. Remplace sur place dans « deja » ; renvoie (nouveaux, nombre écartés)."""
    index = {(sans_accent(e["titre"]), e["debut"]): i for i, e in enumerate(deja)}
    garde, n = [], 0
    for e in liste:
        i = index.get((sans_accent(e["titre"]), e["debut"]))
        if i is None:
            garde.append(e)
            continue
        n += 1
        if chez_elle(e) and not chez_elle(deja[i]):
            deja[i] = e
    return garde, n


def meme_evenement(a, b):
    """Même jour, et même titre (un mot de 5 lettres en commun) ou même endroit (moins de 300 m, positions précises)."""
    if a["debut"] != b["debut"]:
        return False
    if mots_titre(a["titre"]) & mots_titre(b["titre"]):
        return True
    try:
        pa, pb = (float(a["lat"]), float(a["lon"])), (float(b["lat"]), float(b["lon"]))
    except (KeyError, TypeError, ValueError):
        return False
    return a.get("position") != "commune" and b.get("position") != "commune" and km(*pa, *pb) < 0.3
