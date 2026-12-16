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


if __name__ == "__main__":
    unittest.main(verbosity=1)
