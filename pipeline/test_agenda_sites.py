#!/usr/bin/env python3
"""Tests de la reprise de l'agenda des sites des mairies (npm run test:pipeline).

Sans réseau extérieur : flux d'essai (pipeline/essais/), géocodage simulé, petit serveur local pour la lecture sûre.
Usage : python3 -I pipeline/test_agenda_sites.py
"""
import csv
import datetime as dt
import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.parse

ICI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ICI)
import agenda_sites as A  # noqa: E402

AUJ = dt.date(2027, 3, 1)  # lundi
HORIZON = AUJ + dt.timedelta(days=90)
CENTRE = (46.27, 6.10)
POIS = [["Mairie d'Exempleville", "services", "Mairie", "Exempleville", 46.2705, 6.1005, {}],
        ["Médiathèque Jean Exemple", "loisirs", "Médiathèque", "Exempleville", 46.272, 6.103, {}],
        ["Mairie d'Ailleurs", "services", "Mairie", "Ailleurs", 46.4, 6.3, {}]]
SOURCE = {"commune": "exempleville", "commune_ban": "Exempleville", "url": "https://www.exempleville.test/agenda/?ical=1"}


def essai(nom):
    with open(os.path.join(ICI, "essais", nom), "rb") as fh:
        return fh.read()


class FauxGeocodeur:
    def __init__(self, centre=CENTRE):
        self.centre, self.demandes = centre, []

    def commune(self, nom, pres):
        return self.centre

    def adresse(self, q, centre):
        self.demandes.append(q)
        return (46.2711, 6.1011) if "Place du Marché" in q else None

    def enregistrer(self):
        pass


def ecrire(path, doc):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(doc, fh)


def par_titre(evts):
    return {e["titre"]: e for e in evts}


class Ical(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bruts, cls.non_gerees = A.occurrences_ical(essai("agenda-site.ics"), AUJ, HORIZON)
        cls.evts, cls.ecartes = A.evenements_source(SOURCE, cls.bruts, AUJ, HORIZON, CENTRE, FauxGeocodeur(), POIS)
        cls.t = par_titre(cls.evts)

    def test_heures_telles_que_publiees(self):
        e = self.t["Concert de printemps & chorale"]
        self.assertEqual((e["debut"], e["fin"], e["heure_debut"], e["heure_fin"]), ("2027-03-06", "2027-03-06", "14:30", "18:00"))
        # Google Agenda publie en UTC : 18 h UTC = 19 h à Paris en mars (heure d'hiver)
        e = self.t["Conseil municipal"]
        self.assertEqual((e["heure_debut"], e["heure_fin"], e["cat"]), ("19:00", "21:00", "citoyen"))
        # journée entière : aucune heure ; fin exclusive du format iCal (le 22 à 0 h = dernier jour le 21)
        e = self.t["Fête du village"]
        self.assertEqual((e["debut"], e["fin"], e["heure_debut"], e["heure_fin"]), ("2027-03-20", "2027-03-21", "", ""))
        # soirée qui finit après minuit : un seul jour
        e = self.t["Soirée dansante"]
        self.assertEqual((e["debut"], e["fin"], e["heure_debut"], e["heure_fin"]), ("2027-03-13", "2027-03-13", "20:00", "02:00"))

    def test_texte_nettoye(self):
        e = self.t["Concert de printemps & chorale"]
        self.assertEqual(e["texte"], "Chorale des écoles, entrée libre. Buvette sur place.")
        self.assertNotIn("Rappel", json.dumps(self.evts, ensure_ascii=False))  # alarme (VALARM) ignorée
        e = self.t["Atelier numérique"]
        self.assertEqual(e["texte"], "Initiation à la tablette.")
        self.assertEqual(e["lien"], "")  # javascript: refusé
        self.assertEqual(e["lieu"], "Salle polyvalente")  # paramètre entre guillemets contenant « : », ligne repliée
        self.assertEqual(self.t["Concert de printemps & chorale"]["lien"], "https://www.exempleville.test/evenement/concert-de-printemps/")

    def test_recurrences(self):
        self.assertEqual(self.t["Marché hebdomadaire"]["debut"], "2027-03-10")  # le 3 est exclu (EXDATE)
        self.assertEqual(self.t["Repair café"]["debut"], "2027-03-06")  # premier samedi du mois
        # occurrence déplacée (RECURRENCE-ID) : elle remplace celle du jeudi 4
        self.assertNotIn("Cours de yoga", self.t)
        e = self.t["Cours de yoga (déplacé au vendredi)"]
        self.assertEqual((e["debut"], e["heure_debut"]), ("2027-03-05", "20:00"))
        self.assertEqual(self.t["Atelier tricot"]["debut"], "2027-03-09")  # celle du 2 est annulée
        self.assertNotIn("Série terminée", self.t)  # COUNT épuisé
        e = self.t["Exposition photo"]  # jours consécutifs regroupés
        self.assertEqual((e["debut"], e["fin"]), ("2027-03-08", "2027-03-12"))
        # règle non gérée (BYSETPOS) : réduite à sa première date, et signalée
        self.assertEqual(self.t["Permanence du premier jour ouvré"]["debut"], "2027-03-05")
        self.assertEqual(self.non_gerees, 1)

    def test_ecartes(self):
        for titre in ("Soirée annulée", "Réunion interne", "Carnaval passé", "Bal du 14 juillet", "Exposition de la saison"):
            self.assertNotIn(titre, self.t)
        self.assertEqual(self.ecartes["trop longs"], 1)

    def test_positions(self):
        e = self.t["Concert de printemps & chorale"]  # position publiée (GEO)
        self.assertEqual((e["lat"], e["lon"], e["lieu"]), (46.2701, 6.1002, "Salle des fêtes"))
        self.assertEqual(e["adresse"], "12 rue des Écoles, Exempleville, 99999")
        self.assertNotIn("position", e)
        e = self.t["Fête du village"]  # adresse géocodée
        self.assertEqual((e["lat"], e["lon"]), (46.2711, 6.1011))
        e = self.t["Conseil municipal"]  # lieu utile de la commune portant ce nom
        self.assertEqual((e["lat"], e["lon"]), (46.2705, 6.1005))
        self.assertEqual((self.t["Repair café"]["lat"], self.t["Repair café"]["lon"]), (46.272, 6.103))
        e = self.t["Marché hebdomadaire"]  # aucun lieu : rattaché à la commune, et dit
        self.assertEqual((e["position"], e["lieu"], e["lat"], e["lon"]), ("commune", "Exempleville", 46.27, 6.10))
        self.assertEqual(self.t["Atelier numérique"]["position"], "commune")  # « Salle polyvalente » inconnue : rien d'inventé

    def test_sans_centre_rien_n_est_place(self):
        evts, ecartes = A.evenements_source(SOURCE, self.bruts, AUJ, HORIZON, None, FauxGeocodeur(None), POIS)
        # centre de la commune inconnu (géocodage indisponible) : seuls les lieux utiles reconnus restent placés ;
        # une position publiée (GEO) n'est pas reprise sans contrôle de distance
        self.assertEqual(set(par_titre(evts)), {"Conseil municipal", "Repair café"})
        self.assertGreater(ecartes["sans position"], 0)

    def test_format(self):
        e = self.t["Conseil municipal"]
        self.assertTrue(e["id"].startswith("site-"))
        self.assertEqual((e["origine"], e["source"], e["commune"], e["commune_nom"]),
                         ("site", "Site de la mairie (exempleville.test)", "exempleville", "Exempleville"))
        cles = {"id", "titre", "texte", "cat", "cat_label", "debut", "fin", "heure_debut", "heure_fin", "lieu", "adresse", "lat", "lon",
                "prix", "lien", "commune", "commune_nom", "source", "origine"}
        for x in self.evts:
            self.assertLessEqual(cles, set(x))
            self.assertLessEqual(len(x["titre"]), 140)
        # même identifiant d'une mise à jour à l'autre (les choix de la mairie s'y rattachent)
        again, _ = A.evenements_source(SOURCE, self.bruts, AUJ, HORIZON, CENTRE, FauxGeocodeur(), POIS)
        self.assertEqual([x["id"] for x in again], [x["id"] for x in self.evts])

    def test_bornes(self):
        long = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:x\nDTSTART:20270305T100000\nSUMMARY:" + "A" * 500 + "\nDESCRIPTION:" + "b " * 2000 + "\nEND:VEVENT\nEND:VCALENDAR\n"
        b, _ = A.occurrences_ical(long.encode(), AUJ, HORIZON)
        self.assertEqual((len(b[0]["titre"]), len(b[0]["texte"])), (140, 1500))


class Api(unittest.TestCase):
    def test_the_events_calendar(self):
        p1 = json.loads(essai("agenda-site-api.json"))
        p2 = {"events": [{"id": 504, "title": "Repas des aînés", "start_date": "2027-04-11 12:00:00", "end_date": "2027-04-11 16:00:00",
                          "venue": {"venue": "Mairie"}}], "next_rest_url": "https://autre-site.test/wp-json/tribe/events/v1/events?page=3"}
        lus = []

        def lecteur(url):
            lus.append(url)
            return json.dumps(p1 if "page=2" not in url else p2).encode(), "application/json", url
        url = "https://www.exempleville.test/wp-json/tribe/events/v1/events"
        genre, pages = A.recuperer(url, AUJ, lecteur)
        self.assertEqual(genre, "tec")
        self.assertEqual(len(lus), 2)  # page suivante lue ; celle d'un autre site, non
        self.assertIn("start_date=2027-03-01", lus[0])
        evts, _ = A.evenements_source(dict(SOURCE, url=url), A.occurrences_tec(pages, AUJ), AUJ, HORIZON, CENTRE, FauxGeocodeur(), POIS)
        t = par_titre(evts)
        e = t["Loto des écoles – édition 2027"]
        self.assertEqual((e["heure_debut"], e["heure_fin"], e["prix"], e["lat"]), ("14:00", "18:00", "2 € le carton", 46.2701))
        self.assertEqual(e["texte"], "Nombreux lots. Ouverture des portes à 13 h.")
        e = t["Journée de nettoyage de printemps"]
        self.assertEqual((e["heure_debut"], e["position"]), ("", "commune"))
        self.assertNotIn("Brouillon non publié", t)
        self.assertEqual((t["Repas des aînés"]["lat"], t["Repas des aînés"]["lon"]), (46.2705, 6.1005))


class OpenAgenda(unittest.TestCase):
    URL = "https://openagenda.com/fr/agenda-exempleville?adminLevel4[]=Exempleville&key=cle-collee&oaq[tags][]=x"

    def setUp(self):
        os.environ["OPENAGENDA_CLE"] = "cle-de-filanea"

    def tearDown(self):
        os.environ.pop("OPENAGENDA_CLE", None)

    def test_adresses(self):
        a = A.agenda_openagenda
        self.assertEqual(a(self.URL), (None, "agenda-exempleville", [("adminLevel4[]", "Exempleville")]))  # ni la clé collée, ni l'ancien format
        self.assertEqual(a("https://openagenda.com/agenda-exempleville/events/concert-chorale")[:2], (None, "agenda-exempleville"))
        self.assertEqual(a("https://openagenda.com/agendas/4242/events.json")[:2], ("4242", None))
        self.assertEqual(a("https://api.openagenda.com/v2/agendas/4242/events?geo[northEast][lat]=46.3")[::2],
                         ("4242", [("geo[northEast][lat]", "46.3")]))
        for url in ("https://openagenda.com/", "https://openagenda.com/agendas/abc", "https://openagenda.com/Majuscules%20et%20espaces"):
            with self.assertRaises(A.Refus, msg=url):
                a(url)
        self.assertTrue(A.est_openagenda("webcal://openagenda.com/x") and not A.est_openagenda("https://openagenda.com.exemple.test/x"))

    def test_sans_cle(self):
        os.environ.pop("OPENAGENDA_CLE")
        with self.assertRaisesRegex(A.Refus, "OpenAgenda"):
            A.recuperer(self.URL, AUJ, lambda *a, **k: self.fail("rien n'est lu sans clé"))

    def test_lecture(self):
        evts = json.loads(essai("openagenda-evenements.json"))
        lus = []

        def lecteur(url, entetes=None):
            lus.append((url, entetes))
            if "/v2/agendas?" in url:
                doc = {"agendas": [{"uid": 4242, "slug": "agenda-exempleville"}]}
            else:
                doc = evts if "after" not in url else {"events": [], "after": None}
            return json.dumps(doc).encode(), "application/json", url
        genre, pages = A.recuperer(self.URL, AUJ, lecteur)
        self.assertEqual((genre, len(pages), len(lus)), ("openagenda", 2, 3))
        self.assertTrue(all(e == {"key": "cle-de-filanea"} for _, e in lus))
        self.assertTrue(all("cle" not in u for u, _ in lus))  # clé en en-tête, jamais dans l'adresse
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(lus[1][0]).query)
        self.assertTrue(lus[1][0].startswith("https://api.openagenda.com/v2/agendas/4242/events?"))
        self.assertEqual((q["timings[gte]"], q["timings[lte]"], q["adminLevel4[]"], q["monolingual"]),
                         (["2027-02-28T00:00:00.000Z"], ["2027-06-01T23:59:59.000Z"], ["Exempleville"], ["fr"]))
        self.assertEqual(urllib.parse.parse_qs(urllib.parse.urlsplit(lus[2][0]).query)["after[]"], ["1", "1804500000000", "7"])

        def inconnu(url, entetes=None):
            return b'{"agendas": [], "total": 0}', "application/json", url
        with self.assertRaisesRegex(A.Refus, "introuvable"):
            A.recuperer(self.URL, AUJ, inconnu)

    def test_evenements(self):
        bruts = A.occurrences_openagenda([json.loads(essai("openagenda-evenements.json"))], AUJ)
        evts, ecartes = A.evenements_source(dict(SOURCE, url=self.URL), bruts, AUJ, HORIZON, CENTRE, FauxGeocodeur(), POIS)
        t = par_titre(evts)
        self.assertEqual(set(t), {"Concert de la chorale", "Exposition de printemps", "Fête du village"})  # annulé, reporté, en ligne, loin : écartés
        self.assertEqual(ecartes["hors de la commune"], 1)
        e = t["Concert de la chorale"]  # date passée ignorée : la prochaine
        self.assertEqual((e["debut"], e["fin"], e["heure_debut"], e["heure_fin"]), ("2027-03-06", "2027-03-06", "14:30", "18:00"))
        self.assertEqual((e["lat"], e["lon"], e["lieu"], e["adresse"], e["prix"]), (46.2701, 6.1002, "Salle des fêtes", "12 rue des Écoles, 99999 Exempleville", "Entrée libre"))
        self.assertEqual((e["texte"], e["cat"], e["lien"]), ("Chants a cappella par la chorale du village.", "culture", "https://openagenda.com/agenda-exempleville/events/concert-chorale"))
        self.assertEqual((e["source"], e["licence"], e["origine"]), ("OpenAgenda : Agenda d'Exempleville (openagenda.com)", "Licence Ouverte v2.0", "site"))
        e = t["Exposition de printemps"]  # UTC → heure de Paris ; jours consécutifs regroupés ; texte long sans Markdown
        self.assertEqual((e["debut"], e["fin"], e["heure_debut"], e["heure_fin"]), ("2027-03-12", "2027-03-14", "10:00", "18:00"))
        self.assertEqual(e["texte"], "Peintures Des artistes du village exposent leurs toiles.")
        self.assertEqual((e["lat"], e["lon"]), (46.272, 6.103))  # lieu utile de la commune
        e = t["Fête du village"]  # de 0 h à minuit : journées entières, sans heure
        self.assertEqual((e["debut"], e["fin"], e["heure_debut"], e["heure_fin"]), ("2027-03-20", "2027-03-21", "", ""))
        self.assertEqual((e["lat"], e["lon"]), (46.2711, 6.1011))  # adresse géocodée
        self.assertNotIn("licence", t["Fête du village"])

    def test_ical_uid_repete(self):
        """Agrégateur qui publie une date par composant, avec le même UID : la prochaine date, jours consécutifs regroupés."""
        ics = ("BEGIN:VCALENDAR\r\n"
               + "".join(f"BEGIN:VEVENT\r\nUID:oa-9\r\nDTSTART:{d}T090000Z\r\nDTEND:{d}T170000Z\r\nSUMMARY:Salon\r\nEND:VEVENT\r\n"
                         for d in ("20270210", "20270305", "20270306", "20270320"))
               + "END:VCALENDAR\r\n")
        bruts, _ = A.occurrences_ical(ics.encode(), AUJ, HORIZON)
        self.assertEqual([(x["debut"], x["fin"]) for x in bruts], [(dt.datetime(2027, 3, 5, 10), dt.datetime(2027, 3, 6, 18))])


class Adresses(unittest.TestCase):
    def refus(self, url, locales=False):
        with self.assertRaises(A.Refus, msg=url):
            A.verifier(url, locales)

    def test_refusees(self):
        for url in ("http://1.1.1.1/agenda.ics", "ftp://1.1.1.1/a", "https://localhost/a.ics", "https://127.0.0.1/a",
                    "https://10.0.0.8/a", "https://192.168.1.1/a", "https://169.254.169.254/latest/", "https://[::1]/a",
                    "https://[::ffff:127.0.0.1]/a", "https://100.64.0.1/a", "https://0.0.0.0/a", "https://user:mdp@1.1.1.1/a",
                    "https://1.1.1.1:8080/a", "https:///a", "javascript:alert(1)"):
            self.refus(url)
        self.refus("http://10.0.0.8/a", locales=True)  # en développement, seul localhost s'ajoute

    def test_acceptees(self):
        self.assertEqual(A.verifier("https://1.1.1.1/agenda/?ical=1", False), ("https", "1.1.1.1", 443, "/agenda/?ical=1", ["1.1.1.1"]))
        self.assertEqual(A.verifier("webcal://1.1.1.1/a.ics", False)[0], "https")
        self.assertEqual(A.verifier("http://127.0.0.1:8123/a.ics", True)[2], 8123)


class Serveur(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        p = self.path
        if p == "/agenda.ics":
            corps, typ = essai("agenda-site.ics"), "text/calendar"
        elif p == "/page-agenda/":
            corps, typ = b'<!doctype html><html><head><link rel="alternate" type="text/calendar" title="iCal" href="/agenda.ics" /></head></html>', "text/html"
        elif p == "/autre-site/":
            corps, typ = b'<!doctype html><html><head><link rel="alternate" type="text/calendar" href="https://ailleurs.test/a.ics" /></head></html>', "text/html"
        elif p == "/vers-prive":
            self.send_response(302)
            self.send_header("Location", "http://10.0.0.8/agenda.ics")
            self.end_headers()
            return
        elif p == "/vers-agenda":
            self.send_response(301)
            self.send_header("Location", "/agenda.ics")
            self.end_headers()
            return
        elif p == "/entetes":
            corps, typ = (self.headers.get("key") or "").encode(), "text/plain"
        elif p == "/vers-autre-hote":
            self.send_response(302)
            self.send_header("Location", f"http://localhost:{self.server.server_address[1]}/entetes")
            self.end_headers()
            return
        elif p == "/gros.ics":
            corps, typ = b"BEGIN:VCALENDAR\n" + b"X" * (A.TAILLE_MAX + 10), "text/calendar"
        elif p == "/boucle":
            self.send_response(302)
            self.send_header("Location", "/boucle")
            self.end_headers()
            return
        else:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", typ)
        self.end_headers()
        self.wfile.write(corps)


class LectureSure(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Serveur)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        os.environ["AGENDA_ADRESSES_LOCALES"] = "1"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        os.environ.pop("AGENDA_ADRESSES_LOCALES", None)

    def test_lecture_et_redirection(self):
        contenu, typ, finale = A.lire(self.base + "/vers-agenda")
        self.assertTrue(A.est_ical(contenu))
        self.assertTrue(finale.endswith("/agenda.ics"))

    def test_cle_jamais_envoyee_a_un_autre_site(self):
        self.assertEqual(A.lire(self.base + "/entetes", entetes={"key": "k"})[0], b"k")
        self.assertEqual(A.lire(self.base + "/vers-autre-hote", entetes={"key": "k"})[0], b"")

    def test_redirection_vers_adresse_privee_refusee(self):
        with self.assertRaisesRegex(A.Refus, "privée"):
            A.lire(self.base + "/vers-prive")

    def test_taille_et_boucle(self):
        with self.assertRaisesRegex(A.Refus, "volumineux"):
            A.lire(self.base + "/gros.ics")
        with self.assertRaisesRegex(A.Refus, "redirections"):
            A.lire(self.base + "/boucle")
        with self.assertRaisesRegex(A.Refus, "code 404"):
            A.lire(self.base + "/absent.ics")

    def test_page_qui_annonce_son_flux(self):
        self.assertEqual(A.recuperer(self.base + "/page-agenda/", AUJ)[0], "ical")
        with self.assertRaisesRegex(A.Refus, "iCal"):  # flux annoncé sur un autre site : non suivi
            A.recuperer(self.base + "/autre-site/", AUJ)

    def test_cache(self):
        cache = tempfile.mkdtemp(prefix="cache-test-")
        url = self.base + "/agenda.ics"
        genre, _, etat = A.recuperer_avec_cache(url, cache, AUJ)
        self.assertEqual((genre, etat["statut"]), ("ical", "ok"))

        def panne(u):
            raise A.Refus("site injoignable")
        self.assertEqual(A.recuperer_avec_cache(url, cache, AUJ, panne)[2]["statut"], "ok")  # lu il y a moins de 20 h : pas relu
        f = os.path.join(cache, os.listdir(cache)[0])
        os.utime(f, (time.time() - 30 * 3600,) * 2)
        # source devenue illisible : la dernière version lue sert encore, et l'état le dit
        genre, contenu, etat = A.recuperer_avec_cache(url, cache, AUJ, panne)
        self.assertEqual((genre, etat["statut"], etat["message"]), ("ical", "cache", "site injoignable"))
        self.assertTrue(A.est_ical(contenu))
        genre, _, etat = A.recuperer_avec_cache(self.base + "/gros.ics", cache, AUJ)  # ni lu, ni en cache : rien
        self.assertEqual((genre, etat["statut"]), (None, "erreur"))


class Panneaux(unittest.TestCase):
    """Page d'agenda Concrete CMS à panneaux : liste par mois, fiche JSON de chaque événement."""
    URL = "https://www.exempleville.test/agenda"

    @staticmethod
    def page(ids, suivant=True):
        nav = '<a href="?params=eyJmaWx0ZXIiOiIiLCJtb250aCI6IjQiLCJ5ZWFyIjoiMjAyNyJ9" class="owl-next">Suivant</a>' if suivant else ""
        return ("<!doctype html><html><body>" + nav + '<div id="panelAgenda"></div>' + "".join(
            f'<a href="/agenda/e{i}" data-open-panel="{i}" role="button" aria-controls="panelAgenda">x</a>' for i in ids)
            + "</body></html>").encode()

    @staticmethod
    def ts(j):
        return str(int(dt.datetime.combine(j, dt.time(0), tzinfo=A.PARIS).timestamp()))

    def fiches(self):
        f = lambda **k: dict({"type": "agenda", "event_heure_debut": "", "event_heure_fin": "", "event_adresse": "", "event_cp": "",
                              "event_ville": "", "event_tel": "04 00 00 00 00", "event_email": "contact@exemple.test"}, **k)
        return {
            "11": f(nom="Concert de l&#039;harmonie", event_date_debut=self.ts(dt.date(2027, 3, 6)), event_date_fin=self.ts(dt.date(2027, 3, 7)),
                    event_heure_debut="18:00", event_heure_fin="18:00", event_adresse="Place du Marché", event_cp="99999",
                    event_ville="EXEMPLEVILLE", event_tarif="Gratuit", resume="<p>Deux soirées.</p>", url="https://www.exempleville.test/agenda/e11"),
            "12": f(nom="Conférence", event_date_debut=self.ts(dt.date(2027, 4, 2)), event_date_fin=self.ts(dt.date(2027, 4, 2)),
                    event_heure_debut="14h30", event_heure_fin="16:00", event_adresse="Salle des fêtes", event_ville="Exempleville"),
            "13": f(nom="Exposition", event_date_debut=self.ts(dt.date(2027, 2, 20)), event_date_fin=self.ts(dt.date(2027, 3, 10))),
            "14": f(nom="Déjà passé", event_date_debut=self.ts(dt.date(2027, 2, 1)), event_date_fin=self.ts(dt.date(2027, 2, 2))),
            "15": {"type": "actualite", "nom": "Pas un événement"},
        }

    def lecteur(self, lus, mois_ids):
        fiches = self.fiches()

        def lire(url, **k):
            lus.append(url)
            u = urllib.parse.urlsplit(url)
            if u.path.startswith("/api/page/"):
                i = u.path.rsplit("/", 1)[1]
                if i not in fiches:
                    raise A.Refus("introuvable")
                return json.dumps(fiches[i]).encode(), "application/json", url
            q = dict(urllib.parse.parse_qsl(u.query))
            if "params" in q:
                m = json.loads(A.base64.b64decode(q["params"]))["month"]
                return self.page(mois_ids.get(m, [])), "text/html", url
            return self.page(["11"]), "text/html", url
        return lire

    def test_lecture(self):
        lus = []
        genre, fiches = A.recuperer(self.URL, AUJ, self.lecteur(lus, {"3": ["11", "13", "14"], "4": ["12", "11", "15"], "5": ["16"]}))
        self.assertEqual(genre, "panneaux")
        mois = [json.loads(A.base64.b64decode(dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(u).query))["params"]))
                for u in lus if "params=" in u]
        self.assertEqual([(m["month"], m["year"], m["filter"]) for m in mois], [("3", "2027", ""), ("4", "2027", ""), ("5", "2027", "")])
        self.assertTrue(all(urllib.parse.urlsplit(u).hostname == "www.exempleville.test" for u in lus))
        self.assertEqual(sorted(f["_id"] for f in fiches), ["11", "12", "13", "14", "15"])  # 16 illisible : ignoré, une seule lecture de 11
        self.assertEqual(sum(u.endswith("/api/page/11") for u in lus), 1)
        b = {e["titre"]: e for e in A.occurrences_panneaux(fiches, AUJ)}
        self.assertEqual(sorted(b), ["Concert de l'harmonie", "Conférence", "Exposition"])
        evts, _ = A.evenements_source(dict(SOURCE, url=self.URL), list(b.values()), AUJ, HORIZON, CENTRE, FauxGeocodeur(), POIS)
        t = par_titre(evts)
        e = t["Concert de l'harmonie"]
        self.assertEqual((e["debut"], e["fin"], e["heure_debut"], e["heure_fin"]), ("2027-03-06", "2027-03-07", "18:00", ""))
        self.assertEqual((e["lat"], e["prix"], e["texte"], e["lien"]), (46.2711, "Gratuit", "Deux soirées.", "https://www.exempleville.test/agenda/e11"))
        self.assertEqual(e["adresse"], "Place du Marché, 99999 Exempleville")
        self.assertNotIn("contact@exemple.test", json.dumps(evts))  # coordonnées de contact jamais reprises
        self.assertEqual((t["Conférence"]["heure_debut"], t["Conférence"]["heure_fin"]), ("14:30", "16:00"))
        self.assertEqual((t["Exposition"]["heure_debut"], t["Exposition"]["fin"]), ("", "2027-03-10"))

    def test_commune_voisine(self):
        # relayé par le site, mais a lieu dans une commune voisine : rattaché à celle-ci, qui est nommée
        class Geo(FauxGeocodeur):
            def commune(self, nom, pres):
                return (46.30, 6.12) if nom == "Voisinville" else self.centre
        x = {"uid": "v1", "titre": "Lecture", "texte": "", "lieu": "Voisinville, 99998 Voisinville", "ville": "Voisinville", "geo": None,
             "debut": dt.datetime(2027, 3, 6), "fin": dt.datetime(2027, 3, 6), "journee": True, "cats": "", "lien": ""}
        evts, _ = A.evenements_source(dict(SOURCE, url=self.URL), [x], AUJ, HORIZON, CENTRE, Geo(), POIS)
        e = evts[0]
        self.assertEqual((e["lat"], e["lon"], e["position"], e["ville"], e["commune_nom"]), (46.30, 6.12, "commune", "Voisinville", "Exempleville"))
        self.assertNotIn("ville", A.evenements_source(dict(SOURCE, url=self.URL), [dict(x, ville="Exempleville")], AUJ, HORIZON, CENTRE, Geo(), POIS)[0][0])

    def test_filtre_garde_et_page_sans_navigation(self):
        lus = []
        filtre = A.base64.b64encode(json.dumps({"filter": "Culture", "month": "1", "year": "2020"}).encode()).decode()
        A.recuperer(self.URL + "?params=" + filtre, AUJ, self.lecteur(lus, {}))
        self.assertTrue(all(json.loads(A.base64.b64decode(dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(u).query))["params"]))["filter"] == "Culture"
                            for u in lus[1:] if "params=" in u))
        self.assertEqual(A.recuperer_panneaux(self.URL, self.page(["12"], suivant=False), self.URL, AUJ, self.lecteur([], {}))[0]["_id"], "12")

    def test_page_ordinaire_refusee(self):
        with self.assertRaises(A.Refus):
            A.recuperer(self.URL, AUJ, lambda url, **k: (b"<!doctype html><p>Agenda</p>", "text/html", url))


class Geocodage(unittest.TestCase):
    def test_voie_voisine_refusee(self):
        def ban(url):
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))["q"]
            nom = "Place des Halles" if "Halles" in q else "Place du Marché"
            return json.dumps({"features": [{"geometry": {"coordinates": [6.1011, 46.2711]}, "properties": {
                "score": 0.7, "type": "street", "city": "Exempleville", "name": nom, "label": f"{nom} 99999 Exempleville"}}]}).encode()
        with tempfile.TemporaryDirectory() as d:
            g = A.Geocodeur(d, ban)
            self.assertEqual(g.adresse("Place du Marché, 99999 Exempleville", CENTRE), (46.2711, 6.1011))
            self.assertIsNone(g.adresse("Place des Forges, 99999 Exempleville", CENTRE))


class Lieux(unittest.TestCase):
    def test_decouper(self):
        d = A.decouper_lieu
        self.assertEqual(d("Salle des fêtes, 12 rue des Écoles, 99999 Exempleville, France", "Exempleville"),
                         ("Salle des fêtes", "12 rue des Écoles, 99999 Exempleville"))
        self.assertEqual(d("Place du Marché, 99999 Exempleville", "Exempleville"), ("Place du Marché", "Place du Marché, 99999 Exempleville"))
        self.assertEqual(d("Médiathèque", "Exempleville"), ("Médiathèque", ""))
        self.assertEqual(d("", "Exempleville"), ("", ""))


class Dedoublonnage(unittest.TestCase):
    def test_meme_evenement(self):
        a = {"debut": "2027-03-06", "titre": "Concert de printemps", "lat": 46.27, "lon": 6.1}
        self.assertTrue(A.meme_evenement(a, {"debut": "2027-03-06", "titre": "Grand concert", "lat": 46.3, "lon": 6.2}))
        self.assertTrue(A.meme_evenement(a, {"debut": "2027-03-06", "titre": "Chorale", "lat": 46.2701, "lon": 6.1001}))
        self.assertFalse(A.meme_evenement(a, {"debut": "2027-03-07", "titre": "Concert de printemps", "lat": 46.27, "lon": 6.1}))
        # rattaché à la commune : la position ne prouve rien
        self.assertFalse(A.meme_evenement(a, {"debut": "2027-03-06", "titre": "Chorale", "lat": 46.27, "lon": 6.1, "position": "commune"}))


class Relais(unittest.TestCase):
    def evt(self, titre, debut, commune_nom, lieu):
        return {"titre": titre, "debut": debut, "commune_nom": commune_nom, "lieu": lieu, "adresse": ""}

    def test_un_seul_exemplaire(self):
        deja = [self.evt("Réunion compostage", "2026-12-14", "Annonay", "Salle de la Bardière, 07430 Davézieux")]
        liste = [self.evt("Reunion compostage", "2026-12-14", "Ardoix", "Salle de la Bardière, 07430 Davézieux"),
                 self.evt("Réunion compostage", "2026-12-15", "Ardoix", "Mairie, Ardoix")]
        garde, n = A.sans_relais(deja, liste)
        self.assertEqual((len(garde), n), (1, 1))
        self.assertEqual(deja[0]["commune_nom"], "Annonay")
        # relayé par une autre commune, publié aussi par celle où il a lieu : c'est sa fiche qui reste
        garde, n = A.sans_relais(deja, [self.evt("Réunion compostage", "2026-12-14", "Davézieux", "Salle de la Bardière, 07430 Davézieux")])
        self.assertEqual((garde, n, deja[0]["commune_nom"]), ([], 1, "Davézieux"))


class BuildAgenda(unittest.TestCase):
    """De bout en bout : sources-agenda.json → agenda.json, avec DATAtourisme en cache et un événement saisi par la mairie."""

    def test_de_bout_en_bout(self):
        auj = dt.date.today()
        j = lambda n: auj + dt.timedelta(days=n)  # noqa: E731
        ics = ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"
               f"BEGIN:VEVENT\r\nUID:a\r\nDTSTART;TZID=Europe/Paris:{j(3):%Y%m%d}T143000\r\nSUMMARY:Concert de la chorale\r\nGEO:46.2701;6.1002\r\nLOCATION:Salle des fêtes\r\nEND:VEVENT\r\n"
               f"BEGIN:VEVENT\r\nUID:b\r\nDTSTART;VALUE=DATE:{j(5):%Y%m%d}\r\nSUMMARY:Marché de printemps\r\nEND:VEVENT\r\n"
               f"BEGIN:VEVENT\r\nUID:c\r\nDTSTART;TZID=Europe/Paris:{j(8):%Y%m%d}T200000\r\nSUMMARY:Réunion publique\r\nGEO:46.2705;6.1005\r\nEND:VEVENT\r\n"
               "END:VCALENDAR\r\n")
        racine = tempfile.mkdtemp(prefix="agenda-test-")
        data, cache, contenus = (os.path.join(racine, x) for x in ("data", "cache", "contenus"))
        for d in (data, cache, os.path.join(contenus, "essai"), os.path.join(racine, "www")):
            os.makedirs(d)
        with open(os.path.join(racine, "www", "agenda.ics"), "w", encoding="utf-8") as fh:
            fh.write(ics)
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), lambda *a: http.server.SimpleHTTPRequestHandler(*a, directory=os.path.join(racine, "www")))
        srv.RequestHandlerClass.log_message = lambda *a: None
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            ecrire(os.path.join(data, "network.json"), {"tenant": {"tenant": "essai", "center": [6.10, 46.27]}, "feeds": [], "places": [["a", 46.27, 6.10, ["urbain"]]]})
            ecrire(os.path.join(data, "pois.json"), {"pois": []})
            # DATAtourisme : le même concert (sans heure), et un autre événement
            with open(os.path.join(cache, "datatourisme-fma.csv"), "w", encoding="utf-8", newline="") as fh:
                w = csv.writer(fh)
                w.writerow(["Nom_du_POI", "Latitude", "Longitude", "Periodes_regroupees", "Code_postal_et_commune", "Adresse_postale",
                            "Contacts_du_POI", "Categories_de_POI", "URI_ID_du_POI", "Description", "Createur_de_la_donnee"])
                w.writerow(["Concert de la chorale", 46.2702, 6.1003, f"{j(3)}<->{j(3)}", "99999#Exempleville", "", "", "", "https://x.test/1", "", "OT"])
                w.writerow(["Visite du château", 46.2702, 6.1003, f"{j(4)}<->{j(4)}", "99999#Exempleville", "", "", "", "https://x.test/2", "", "OT"])
            # la mairie a déjà saisi la réunion publique dans son espace
            ecrire(os.path.join(contenus, "essai", "evenements.json"), {"evenements": [
                {"id": "m1", "commune": "exempleville", "titre": "Réunion publique sur le PLU", "debut": j(8).isoformat(), "fin": j(8).isoformat(), "lat": 46.27, "lon": 6.1}]})
            url = f"http://127.0.0.1:{srv.server_address[1]}/agenda.ics"
            ecrire(os.path.join(contenus, "essai", "sources-agenda.json"), {"version": 1, "sources": [
                {"commune": "exempleville", "commune_ban": "Exempleville", "url": url},
                {"commune": "ailleurs", "commune_ban": "Ailleurs", "url": "https://10.0.0.8/agenda.ics"}]})
            # centre de la commune déjà en cache (pas d'appel à la Base Adresse Nationale)
            r = [{"lat": 46.27, "lon": 6.10, "score": 0.9, "type": "municipality", "city": "Exempleville", "label": "Exempleville"}]
            cle = A.Geocodeur.cle({"q": "Exempleville", "type": "municipality", "limit": "5", "lat": "46.2700", "lon": "6.1000"})
            ecrire(os.path.join(cache, "geocodage-agenda-sites.json"), {cle: {"t": int(time.time()), "r": r}})
            env = dict(os.environ, AGENDA_ADRESSES_LOCALES="1")
            p = subprocess.run([sys.executable, "-I", os.path.join(ICI, "build_agenda.py"), data, "--cache", cache, "--contenus", contenus],
                               env=env, capture_output=True, text=True, timeout=60)
            self.assertEqual(p.returncode, 0, p.stderr)
            with open(os.path.join(data, "agenda.json"), encoding="utf-8") as fh:
                doc = json.load(fh)
        finally:
            srv.shutdown()
            srv.server_close()
        t = {e["titre"]: e for e in doc["evenements"]}
        self.assertEqual(set(t), {"Concert de la chorale", "Marché de printemps", "Visite du château"})
        self.assertEqual((t["Concert de la chorale"]["origine"], t["Concert de la chorale"]["heure_debut"]), ("site", "14:30"))  # le site prime
        self.assertEqual(t["Marché de printemps"]["position"], "commune")
        self.assertNotIn("origine", t["Visite du château"])
        etats = {s["commune"]: s for s in doc["sites"]}
        self.assertEqual((etats["exempleville"]["statut"], etats["exempleville"]["evenements"]), ("ok", 3))  # lus sur le site ; la réunion déjà saisie par la mairie est ensuite écartée
        self.assertEqual(etats["ailleurs"]["statut"], "erreur")


    def test_openagenda_de_bout_en_bout(self):
        """Agenda OpenAgenda servi par une API d'essai locale (OPENAGENDA_API) : clé en en-tête, licence citée."""
        auj = dt.date.today()
        h = lambda n, heure: f"{auj + dt.timedelta(days=n)}T{heure}:00"  # noqa: E731 (sans fuseau : heure gardée telle quelle, en toute saison)
        evts = {"events": [{"uid": 1, "state": 2, "status": 1, "title": "Concert de la chorale",
                            "timings": [{"begin": h(3, "14:30"), "end": h(3, "16:00")}],
                            "location": {"name": "Salle des fêtes", "latitude": 46.2701, "longitude": 6.1002},
                            "rights": {"license": {"name": "Licence Ouverte v2.0"}, "licensor": {"name": "Agenda d'essai"}}}], "after": None}
        recus = []

        class Api(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                recus.append((self.path, self.headers.get("key")))
                doc = {"agendas": [{"uid": 77, "slug": "agenda-essai"}]} if self.path.startswith("/v2/agendas?") else evts
                corps = json.dumps(doc).encode()
                self.send_response(200 if self.headers.get("key") == "oa_pk_essai" else 403)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(corps)
        racine = tempfile.mkdtemp(prefix="agenda-oa-")
        data, cache, contenus = (os.path.join(racine, x) for x in ("data", "cache", "contenus"))
        for d in (data, cache, os.path.join(contenus, "essai")):
            os.makedirs(d)
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Api)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            ecrire(os.path.join(data, "network.json"), {"tenant": {"tenant": "essai", "center": [6.10, 46.27]}, "feeds": [], "places": [["a", 46.27, 6.10, ["urbain"]]]})
            ecrire(os.path.join(data, "pois.json"), {"pois": []})
            with open(os.path.join(cache, "datatourisme-fma.csv"), "w", encoding="utf-8") as fh:
                fh.write("Nom_du_POI,Latitude,Longitude,Periodes_regroupees,Code_postal_et_commune,Adresse_postale,Contacts_du_POI,"
                         "Categories_de_POI,URI_ID_du_POI,Description,Createur_de_la_donnee\n")
            ecrire(os.path.join(contenus, "essai", "sources-agenda.json"), {"version": 1, "sources": [
                {"commune": "exempleville", "commune_ban": "Exempleville", "url": "https://openagenda.com/agenda-essai"}]})
            r = [{"lat": 46.27, "lon": 6.10, "score": 0.9, "type": "municipality", "city": "Exempleville", "label": "Exempleville"}]
            cle = A.Geocodeur.cle({"q": "Exempleville", "type": "municipality", "limit": "5", "lat": "46.2700", "lon": "6.1000"})
            ecrire(os.path.join(cache, "geocodage-agenda-sites.json"), {cle: {"t": int(time.time()), "r": r}})
            env = dict(os.environ, AGENDA_ADRESSES_LOCALES="1", OPENAGENDA_API=f"http://127.0.0.1:{srv.server_address[1]}/v2",
                       OPENAGENDA_CLE="oa_pk_essai")
            p = subprocess.run([sys.executable, "-I", os.path.join(ICI, "build_agenda.py"), data, "--cache", cache, "--contenus", contenus],
                               env=env, capture_output=True, text=True, timeout=60)
            self.assertEqual(p.returncode, 0, p.stderr)
            with open(os.path.join(data, "agenda.json"), encoding="utf-8") as fh:
                doc = json.load(fh)
        finally:
            srv.shutdown()
            srv.server_close()
        self.assertEqual([k for _, k in recus], ["oa_pk_essai", "oa_pk_essai"])
        self.assertTrue(recus[1][0].startswith("/v2/agendas/77/events?"))
        (e,) = doc["evenements"]
        self.assertEqual((e["titre"], e["heure_debut"], e["heure_fin"], e["lat"]), ("Concert de la chorale", "14:30", "16:00", 46.2701))
        self.assertEqual((e["source"], e["licence"]), ("OpenAgenda : Agenda d'essai (openagenda.com)", "Licence Ouverte v2.0"))
        self.assertEqual((doc["sites"][0]["statut"], doc["sites"][0]["evenements"]), ("ok", 1))


if __name__ == "__main__":
    unittest.main(verbosity=1)
