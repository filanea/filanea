#!/usr/bin/env python3
"""Tests du bilan d'usage : compteurs envoyés par l'application (sans compte ni cookie), recherches réduites à des mots,
seuil avant de montrer une recherche, bilan de la commune.

Sans réseau : base temporaire. Usage : python3 -I mairie/test_mesure.py
"""
import importlib.util
import os
import tempfile
import unittest

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("ESPACE_DIR", tempfile.mkdtemp(prefix="espace-test-"))
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)


class JournalUsage(unittest.TestCase):
    def test_compte_vide_ne_decale_pas(self):
        ancien = S.USAGE_LOG
        with tempfile.NamedTemporaryFile("w", suffix=".log", delete=False) as f:
            f.write("2026-12-29T22:21:23+00:00 encart  www.exemple.fr reseau- demo- -- ordinateur --\n"
                    "2026-12-29T22:22:23+00:00 encart - - reseau- demo- -- mobile agenda-\n")
        try:
            S.USAGE_LOG = f.name
            self.assertEqual(S.affichages_du_mois("2026-12"), {"demo": 2})
        finally:
            S.USAGE_LOG = ancien
            os.unlink(f.name)


class Recherche(unittest.TestCase):
    def test_mots_seulement(self):
        self.assertEqual(S.recherche_normalisee("  Piscine   Municipale "), "piscine municipale")
        self.assertEqual(S.recherche_normalisee("12 rue des Écoles"), "rue des ecoles")  # numéro retiré
        self.assertEqual(S.recherche_normalisee("06 12 34 56 78"), "")  # téléphone : plus rien
        self.assertEqual(S.recherche_normalisee("jean@exemple.fr"), "")
        self.assertEqual(S.recherche_normalisee("ab"), "")
        self.assertEqual(S.recherche_normalisee("x" * 41), "")
        self.assertEqual(S.recherche_normalisee(None), "")


class Mesure(unittest.TestCase):
    def setUp(self):
        S.init_db()
        with S.db() as c:
            c.execute("DELETE FROM consultations")
        codes = S.insee_des_communes()
        self.slug, self.insee = next((s, codes[s]) for s, e in S.communes().items() if codes.get(s) and e.get("genre", "commune") == "commune")
        self.t = S.communes()[self.slug]["territoire"]

    def envoyer(self, evts, commune=None):
        S.compter(*S.valider_mesure({"territoire": self.t, "commune": self.insee if commune is None else commune, "evts": evts}))

    def test_validation(self):
        with self.assertRaises(S.Refus):
            S.valider_mesure({"territoire": "inconnu-xyz", "evts": []})
        with self.assertRaises(S.Refus):
            S.valider_mesure({"territoire": self.t, "commune": "12", "evts": []})
        with self.assertRaises(S.Refus):
            S.valider_mesure({"territoire": self.t, "evts": [{}] * 31})
        _, _, ev = S.valider_mesure({"territoire": self.t, "evts": [
            {"type": "lieu", "cle": "Médiathèque\n", "libelle": "x" * 200}, {"type": "inconnu", "cle": "a"}, "texte", {"type": "lieu"}]})
        self.assertEqual(ev, [("lieu", "Médiathèque", "x" * 80)])

    def test_bilan_de_la_commune(self):
        mois = f"{S.today():%Y-%m}"
        for _ in range(3):
            self.envoyer([{"type": "lieu", "cle": "l1", "libelle": "Médiathèque"}])
        self.envoyer([{"type": "lieu", "cle": "l2", "libelle": "Piscine"}, {"type": "itineraire", "cle": "l1", "libelle": "Médiathèque"}])
        self.envoyer([{"type": "lieu", "cle": "l1", "libelle": "Médiathèque"}], commune="")  # carte ouverte sans commune : pas comptée ici
        b = S.consultations(self.slug, mois)
        self.assertEqual(b["top"]["lieu"], [["Médiathèque", 3], ["Piscine", 1]])
        self.assertEqual(b["top"]["itineraire"], [["Médiathèque", 1]])
        self.assertEqual(b["totaux"]["lieu"], 4)

    def test_recherche_montree_a_partir_du_seuil(self):
        mois = f"{S.today():%Y-%m}"
        self.envoyer([{"type": "recherche", "cle": "Patinoire"}] * 2 + [{"type": "recherche", "cle": "Nom Prénom"}])
        b = S.consultations(self.slug, mois)
        self.assertEqual(b["top"]["recherche"], [])  # deux fois seulement : pas encore montrée
        self.assertEqual(b["totaux"]["recherche"], 3)
        self.envoyer([{"type": "recherche", "cle": "patinoire "}])
        self.assertEqual(S.consultations(self.slug, mois)["top"]["recherche"], [["patinoire", 3]])

    def test_rien_d_identifiant(self):
        self.envoyer([{"type": "balade", "cle": "b1", "libelle": "Tour du lac"}])
        with S.db() as c:
            cols = [r[1] for r in c.execute("PRAGMA table_info(consultations)")]
        self.assertEqual(cols, ["mois", "territoire", "commune", "type", "cle", "libelle", "n"])


class OutilDeLaMairie(unittest.TestCase):
    def test_google_analytics(self):
        self.assertEqual(S.valider_mesure_audience({"outil": "ga", "id": " g-ab12cd34ef "}), {"outil": "ga", "id": "G-AB12CD34EF"})
        for mauvais in ("UA-1234-1", "G-", "G-<script>", ""):
            with self.assertRaises(S.Refus):
                S.valider_mesure_audience({"outil": "ga", "id": mauvais})

    def test_matomo(self):
        self.assertEqual(S.valider_mesure_audience({"outil": "matomo", "url": "https://stats.ma-commune.fr/matomo.php", "site": "3"}),
                         {"outil": "matomo", "url": "https://stats.ma-commune.fr", "site": 3})
        for url in ("http://stats.ma-commune.fr", "https://localhost", "https://192.168.1.10", "https://10.0.0.1/matomo",
                    "https://stats.local", "https://u:p@stats.fr", "https://stats.fr:8443", "https://stats.fr/?a=1"):
            with self.assertRaises(S.Refus, msg=url):
                S.valider_mesure_audience({"outil": "matomo", "url": url, "site": 3})
        with self.assertRaises(S.Refus):
            S.valider_mesure_audience({"outil": "matomo", "url": "https://stats.fr", "site": 0})

    def test_aucun(self):
        self.assertEqual(S.valider_mesure_audience({}), {})
        self.assertEqual(S.valider_mesure_audience({"outil": ""}), {})
        with self.assertRaises(S.Refus):
            S.valider_mesure_audience({"outil": "autre"})

    def test_relais_vers_matomo_de_la_commune(self):
        envoyes = []
        avant = S.envoyer_matomo
        S.envoyer_matomo = lambda cfg, vues: envoyes.append((cfg, vues))
        try:
            codes = S.insee_des_communes()
            slug, insee = next((s, codes[s]) for s in S.communes() if codes.get(s))
            t = S.communes()[slug]["territoire"]
            cfg = {"outil": "matomo", "url": "https://stats.exemple.org", "site": 4}
            with S.db() as c:
                c.execute("INSERT INTO identites VALUES (?,?,?,?) ON CONFLICT(commune) DO UPDATE SET data=excluded.data",
                          (slug, '{"mesure": %s}' % S.json.dumps(cfg), "2026-12-18", "test"))
            S.relayer_matomo(t, insee, [("lieu", "osm:1", "Piscine"), ("recherche", "piscine", "piscine")])
            self.assertEqual(len(envoyes), 1)
            self.assertEqual(envoyes[0][0], cfg)
            self.assertEqual(envoyes[0][1][0]["titre"], "Lieu / Piscine")
            self.assertEqual(envoyes[0][1][1]["recherche"], "piscine")
            with S.db() as c:
                c.execute("UPDATE identites SET data='{}' WHERE commune=?", (slug,))
            S.relayer_matomo(t, insee, [("lieu", "osm:1", "Piscine")])
            self.assertEqual(len(envoyes), 1)  # plus d'outil : rien n'est transmis
        finally:
            S.envoyer_matomo = avant


if __name__ == "__main__":
    unittest.main(verbosity=1)
