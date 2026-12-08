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


if __name__ == "__main__":
    unittest.main(verbosity=1)
