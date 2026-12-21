#!/usr/bin/env python3
"""Mise en service d'une commune : à partir de son nom, trouve son territoire et les arrêts situés dans ses limites,
l'ajoute au registre des encarts (pipeline/encarts.json), construit son encart et le contrôle.

Sans --ecrire, la commande montre seulement ce qu'elle ferait. Limites communales : API Géo (geo.api.gouv.fr,
Licence Ouverte), mises en cache. Il faut les données du territoire (npm run data, ou la copie de public/data).

Avec --site <adresse du site de la commune> : sonde le site (WordPress ou non, couleur, logo, agenda lisible par Filanea)
et, avec --ecrire, autorise ce site à afficher l'encart (ENCART_SITES dans deploy/config.sh, fichier local non versionné).

Usage : python3 -I pipeline/nouvelle_commune.py "Ferney-Voltaire" [--insee 01160] [--site https://…] [--ecrire] [--capture]
"""
import argparse
import datetime as dt
import html
import json
import os
import re
import shutil
import subprocess
import sys
import unicodedata
import urllib.parse

ICI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ICI)
from lieux_publics import en_cache, telecharge  # noqa: E402
import agenda_sites as A  # noqa: E402

REGISTRE = os.path.join(ICI, "encarts.json")
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
CONFIG = os.path.join(ICI, "..", "deploy", "config.sh")


def sans_accent(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn").lower()


def slug(nom):
    """« Saint-Genis-Pouilly » → « saint-genis-pouilly » (identifiant de l'encart et de l'espace mairie)."""
    return re.sub(r"[^a-z0-9]+", "-", sans_accent(nom)).strip("-")


def trouver(communes, nom, insee=None):
    """Communes de l'application ([INSEE, nom, codes postaux, territoire, lat, lon, population]) qui portent ce nom."""
    if insee:
        return [c for c in communes if c[0] == insee]
    return [c for c in communes if sans_accent(c[1]) == sans_accent(nom)]


def dans_anneau(lon, lat, anneau):
    dedans = False
    for (x1, y1), (x2, y2) in zip(anneau, anneau[1:] + anneau[:1]):
        if (y1 > lat) != (y2 > lat) and lon < x1 + (lat - y1) * (x2 - x1) / (y2 - y1):
            dedans = not dedans
    return dedans


def dans_contour(lon, lat, geometrie):
    """Point dans un Polygon ou MultiPolygon GeoJSON (trous compris)."""
    polygones = geometrie["coordinates"] if geometrie["type"] == "MultiPolygon" else [geometrie["coordinates"]]
    return any(dans_anneau(lon, lat, p[0]) and not any(dans_anneau(lon, lat, t) for t in p[1:]) for p in polygones)


def poles(net, geometrie, maxi=8):
    """Pôles d'arrêt situés dans la commune, les plus desservis d'abord : (gardés, écartés), listes de (nom, passages).
    Les gares desservies seulement par des trains n'en sont pas (l'encart montre les bus, cars et transports à la demande).
    Au-delà de `maxi`, l'encart deviendrait trop long : les moins desservis sont écartés (à ajouter à la main si besoin)."""
    passages = [0] * len(net["places"])
    for t in net["trips"]:
        for k in t[4]:
            passages[net["stops"][k][3]] += 1
    dedans = [(p[0], passages[i]) for i, p in enumerate(net["places"])
              if any(not f.startswith("train") for f in p[3]) and passages[i] and dans_contour(p[2], p[1], geometrie)]
    dedans.sort(key=lambda x: (-x[1], x[0]))
    return sorted(dedans[:maxi]), sorted(dedans[maxi:])


def controler(w, aujourdhui):
    """Défauts d'un encart construit (widget-<commune>.json) ; liste vide s'il est bon."""
    defauts = []
    if not w.get("routes"):
        defauts.append("aucune ligne ne dessert les arrêts de la commune")
    if not w.get("services"):
        defauts.append("aucun calendrier de passage : l'encart n'affichera aucun départ")
    if (w.get("valid_until") or "") < (aujourdhui + dt.timedelta(days=14)).isoformat():
        defauts.append(f"horaires valables jusqu'au {w.get('valid_until') or '?'} seulement")
    if not w.get("lieux"):
        defauts.append("aucun lieu de la commune pour « Comment venir » (lieux OpenStreetMap absents ?)")
    return defauts


# ------------------------------------------------------------------ site de la commune
def origines(url):
    """Origines à autoriser pour l'encart : celle du site, avec et sans « www. » (les deux adresses servent souvent)."""
    u = urllib.parse.urlsplit(url if "//" in url else "https://" + url)
    if u.scheme != "https" or not u.hostname or not re.fullmatch(r"[a-z0-9.-]+", u.hostname):
        raise ValueError(f"adresse de site invalide (https attendu) : {url}")
    nu = u.hostname[4:] if u.hostname.startswith("www.") else u.hostname
    return [f"https://{nu}", f"https://www.{nu}"]


def autoriser(config, url):
    """Ajoute les origines du site à ENCART_SITES dans deploy/config.sh ; renvoie celles qui manquaient.
    Seule cette ligne est lue et réécrite : le reste du fichier (secrets) n'est ni affiché ni modifié."""
    with open(config, encoding="utf-8") as fh:
        texte = fh.read()
    m = re.search(r'^ENCART_SITES="([^"]*)"', texte, re.M)
    if not m:
        raise ValueError("ligne ENCART_SITES absente de deploy/config.sh")
    deja = m.group(1).split()
    neuves = [o for o in origines(url) if o not in deja]
    if neuves:
        texte = texte[:m.start(1)] + " ".join(deja + neuves) + texte[m.end(1):]
        with open(config + ".part", "w", encoding="utf-8") as fh:
            fh.write(texte)
        os.chmod(config + ".part", os.stat(config).st_mode)
        os.replace(config + ".part", config)
    return neuves


def compter(genre, contenu, today):
    """Nombre d'événements à venir d'une source d'agenda déjà lue (format de agenda_sites.recuperer)."""
    if genre == "ical":
        return len(A.occurrences_ical(contenu, today, today + dt.timedelta(days=90))[0])
    if genre == "tec":
        return len(A.occurrences_tec(contenu, today))
    if genre == "panneaux":
        return len(A.occurrences_panneaux(contenu, today))
    return 0


def candidats_agenda(page, base, wordpress):
    """Adresses où chercher l'agenda : liens « agenda / événements » de la page d'accueil (même site), puis adresses usuelles."""
    hote = urllib.parse.urlsplit(base).hostname
    vus, liens = set(), []
    for href in re.findall(r'<a\b[^>]*href="([^"#]+)"', page, re.I):
        u = urllib.parse.urljoin(base, html.unescape(href))
        if urllib.parse.urlsplit(u).hostname == hote and re.search(r"agenda|[ée]v[ée]nement|evenement|events?\b|manifestation", urllib.parse.unquote(u), re.I):
            u = u.split("?")[0]
            if u not in vus:
                vus.add(u)
                liens.append(u)
    usuelles = [base + "/?ical=1", base + "/agenda/?ical=1", base + "/evenements/?ical=1", base + "/events/?ical=1"]
    if wordpress:
        usuelles.insert(0, base + "/wp-json/tribe/events/v1/events")
    tous = liens[:4] + [u.rstrip("/") + "/?ical=1" for u in liens[:2]] + usuelles
    return list(dict.fromkeys(tous))


def sonder(url, today, lecteur=A.lire):
    """Ce que Filanea peut reprendre du site de la commune, sans rien écrire : {adresse, wordpress, couleur, logo, openagenda,
    agenda: (adresse, genre, événements à venir) ou None}. Lecture seule, mêmes garde-fous que la lecture des agendas."""
    origines(url)  # adresse https valide, sinon ValueError
    base = "https://" + urllib.parse.urlsplit(url if "//" in url else "https://" + url).hostname
    contenu, _, finale = lecteur(base)
    base = "{0.scheme}://{0.hostname}".format(urllib.parse.urlsplit(finale))
    page = contenu.decode("utf-8", "replace")
    wordpress = bool(re.search(r"/wp-content/|/wp-json/|/wp-includes/", page))
    couleur = re.search(r'<meta[^>]+name="theme-color"[^>]+content="(#[0-9a-fA-F]{6})"', page)
    logo = (re.search(r'<link[^>]+rel="apple-touch-icon[^"]*"[^>]+href="([^"]+)"', page)
            or re.search(r'<img[^>]+(?:class|alt|id)="[^"]*logo[^"]*"[^>]*src="([^"]+)"', page, re.I)
            or re.search(r'<img[^>]+src="([^"]+)"[^>]*(?:class|alt|id)="[^"]*logo[^"]*"', page, re.I))
    oa = re.search(r'https://(?:www\.)?openagenda\.com/[^"\'<> ]+', page)
    res = {"adresse": base, "wordpress": wordpress, "couleur": couleur.group(1).lower() if couleur else None,
           "logo": urllib.parse.urljoin(base + "/", html.unescape(logo.group(1))) if logo else None,
           "openagenda": oa.group(0) if oa else None, "agenda": None}
    vide = None
    for u in candidats_agenda(page, base, wordpress):
        try:
            genre, donnees = A.recuperer(u, today, lecteur)
            n = compter(genre, donnees, today)
        except (A.Refus, OSError, ValueError):
            continue
        if n:
            res["agenda"] = (u, genre, n)
            return res
        vide = vide or (u, genre, 0)
    res["agenda"] = vide
    return res


def resume_site(s):
    """Lignes à afficher pour le sondage du site."""
    ag = s["agenda"]
    lignes = [f"Site {s['adresse']} : " + ("WordPress (l'extension Filanea pour WordPress peut poser l'encart)" if s["wordpress"] else "pas WordPress (code de l'encart à coller)")]
    lignes.append("  Couleur proposée : " + (s["couleur"] or "aucune annoncée par le site (à demander à la mairie)"))
    lignes.append("  Logo : " + (s["logo"] or "non trouvé (à demander à la mairie, PNG de 32 à 1 024 px)"))
    if ag and ag[2]:
        lignes.append(f"  Agenda lisible : {ag[0]} ({ag[2]} événement(s) à venir) : adresse à coller dans l'espace mairie, onglet Événements")
    elif ag:
        lignes.append(f"  Agenda lisible mais vide aujourd'hui : {ag[0]}")
    elif s["openagenda"]:
        lignes.append(f"  Agenda OpenAgenda repéré : {s['openagenda']} (à coller dans l'espace mairie, onglet Événements)")
    else:
        lignes.append("  Agenda : aucun trouvé automatiquement (demander à la mairie l'adresse de son agenda ou de son flux iCal)")
    return lignes


def capture(url, chemin):
    """Image de l'encart tel que l'affiche le site de la commune (Chrome sans fenêtre), si Chrome est là."""
    if not os.path.exists(CHROME):
        return False
    # 500 px : largeur la plus petite que Chrome sans fenêtre met vraiment en page (en dessous, l'image est rognée)
    subprocess.run([CHROME, "--headless=new", "--hide-scrollbars", "--window-size=500,1000", "--force-device-scale-factor=1", "--virtual-time-budget=8000",
                    f"--screenshot={chemin}", url], capture_output=True, timeout=60)
    return os.path.exists(chemin)


def main():
    ap = argparse.ArgumentParser(description="Mise en service d'une commune (encart et espace mairie).")
    ap.add_argument("nom", help="nom de la commune, tel que l'écrit l'INSEE (ex. « Ferney-Voltaire »)")
    ap.add_argument("--insee", help="code INSEE, si plusieurs communes portent ce nom")
    ap.add_argument("--ecrire", action="store_true", help="ajoute la commune au registre et construit son encart")
    ap.add_argument("--max", type=int, default=8, help="pôles d'arrêt gardés au plus, les plus desservis (8 par défaut)")
    ap.add_argument("--capture", action="store_true", help="image de l'encart (serveur de développement lancé : npm run dev)")
    ap.add_argument("--site", help="adresse du site de la commune : sondé (agenda, couleur, logo) et, avec --ecrire, autorisé pour l'encart")
    ap.add_argument("--email", help="adresse de l'agent de mairie : la commande de création de son compte est affichée toute prête")
    ap.add_argument("--config", default=CONFIG, help="deploy/config.sh (essais : une copie)")
    ap.add_argument("--registre", default=REGISTRE, help="registre des encarts (essais : une copie)")
    ap.add_argument("--datadir", default=os.path.join(ICI, "..", "public", "data"))
    ap.add_argument("--cache", default=os.path.join(ICI, "..", ".cache"))
    a = ap.parse_args()

    with open(os.path.join(a.datadir, "communes.json"), encoding="utf-8") as fh:
        trouvees = trouver(json.load(fh)["communes"], a.nom, a.insee)
    if not trouvees:
        sys.exit(f"« {a.nom} » n'est pas desservie par un territoire publié (liste des communes de l'application).")
    if len(trouvees) > 1:
        sys.exit("Plusieurs communes portent ce nom ; précisez --insee :\n" + "\n".join(f"  {c[0]} {c[1]} ({c[3]})" for c in trouvees))
    insee, nom, _, territoire = trouvees[0][:4]
    ident = slug(nom)
    with open(a.registre, encoding="utf-8") as fh:
        registre = json.load(fh)
    if any(e["slug"] == ident for e in registre["encarts"]):
        sys.exit(f"« {ident} » est déjà dans le registre des encarts.")

    contour = en_cache(os.path.join(a.cache, "contours", f"{insee}.json"), lambda: telecharge(
        f"https://geo.api.gouv.fr/communes/{urllib.parse.quote(insee)}?fields=contour&format=json"), jours=180)["contour"]
    with open(os.path.join(a.datadir, territoire, "network.json"), encoding="utf-8") as fh:
        net = json.load(fh)
    gardes, ecartes = poles(net, contour, a.max)
    liste = [p for p, _ in gardes]
    print(f"{nom} (INSEE {insee}) · territoire {territoire} · identifiant « {ident} »")
    print(f"{len(liste)} pôle(s) d'arrêt dans l'encart (passages dans les horaires chargés) :" + "".join(f"\n  - {p} ({n})" for p, n in gardes))
    if ecartes:
        print(f"{len(ecartes)} autre(s), moins desservi(s), laissé(s) de côté (--max pour en garder plus) : " + ", ".join(p for p, _ in ecartes))
    if not liste:
        sys.exit("Aucun arrêt de bus, de car ou de transport à la demande dans la commune : pas d'encart possible.")
    if a.site:
        try:
            print("\n" + "\n".join(resume_site(sonder(a.site, dt.date.today()))))
        except (A.Refus, OSError, ValueError) as e:
            conseil = (" ; les navigateurs l'acceptent peut-être, pas la lecture automatique (souvent une chaîne de certificats"
                       " incomplète) : son agenda ne pourra pas être repris, à signaler au prestataire du site") if "certificat" in str(e) else ""
            print(f"\nSite {a.site} illisible : {e}{conseil}")
    if not a.ecrire:
        print("\nRien n'est écrit. Relancez avec --ecrire pour ajouter la commune et construire son encart.")
        return

    registre["encarts"].insert(-1 if registre["encarts"] and registre["encarts"][-1]["slug"] == "demo" else len(registre["encarts"]),
                               {"territoire": territoire, "slug": ident, "nom": nom, "poles": liste})
    # une commune par ligne, comme le fichier écrit à la main
    lignes = ",\n".join("  " + json.dumps(e, ensure_ascii=False) for e in registre["encarts"])
    with open(a.registre + ".part", "w", encoding="utf-8") as fh:
        fh.write(f'{{\n "_note": {json.dumps(registre["_note"], ensure_ascii=False)},\n "encarts": [\n{lignes}\n ]\n}}\n')
    os.replace(a.registre + ".part", a.registre)
    subprocess.run([sys.executable, "-I", os.path.join(ICI, "build_widget.py"), os.path.join(a.datadir, territoire),
                    "--slug", ident, "--name", nom, "--places", *liste], check=True)
    with open(os.path.join(a.datadir, territoire, f"widget-{ident}.json"), encoding="utf-8") as fh:
        w = json.load(fh)
    defauts = controler(w, dt.date.today())
    print(f"\nEncart construit : {len(w.get('routes', []))} ligne(s), {len(w.get('stops', []))} arrêt(s), {len(w.get('lieux', []))} lieu(x).")
    print("Contrôle : " + ("rien à signaler." if not defauts else "\n" + "\n".join(f"  ! {d}" for d in defauts)))
    if a.capture:
        chemin = os.path.join(a.cache, f"encart-{ident}.png")
        url = f"http://localhost:5199/widget.html?reseau={territoire}&commune={ident}&liens=non"
        print(f"Image de l'encart : {chemin}" if capture(url, chemin) else "Image impossible : Chrome absent ou serveur de développement arrêté.")
    site = "  2. Site de la commune autorisé à afficher l'encart : ajouter son domaine à ENCART_SITES (deploy/config.sh), ou relancer avec --site"
    if a.site:
        try:
            neuves = autoriser(a.config, a.site)
            site = "  2. Site autorisé pour l'encart : " + (" ".join(neuves) + " ajouté(s) à ENCART_SITES" if neuves else "déjà dans ENCART_SITES")
        except (OSError, ValueError) as e:
            site = f"  2. Site non autorisé ({e}) : ajouter son domaine à ENCART_SITES à la main"
    print(f"""
Reste à faire (EXPLOITATION.md, section 6) :
  1. Compte de l'espace mairie : ./deploy/mairie-compte.sh ajoute {a.email or '<e-mail>'} "Mairie {'d’' if sans_accent(nom)[:1] in 'aeiouyh' else 'de '}{nom}" {ident}
{site}
  3. Publier : ./deploy/deploy-vps.sh --config (le VPS reconstruit les données et l'encart)""")
    if defauts:
        sys.exit(1)


if __name__ == "__main__":
    main()
