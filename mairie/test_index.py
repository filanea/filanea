#!/usr/bin/env python3
"""Tests de contenus/communes.json (liste des communes lue par l'extension WordPress).

Sans réseau : dossiers temporaires.
Usage : python3 -I mairie/test_index.py
"""
import importlib.util
import json
import os
import tempfile
import unittest

ICI = os.path.dirname(os.path.abspath(__file__))
TMP = tempfile.mkdtemp(prefix="index-test-")
os.environ.setdefault("ESPACE_DIR", os.path.join(TMP, "espace"))
os.environ.setdefault("CONTENUS_DIR", os.path.join(TMP, "contenus"))
os.environ["DONNEES_DIR"] = os.path.join(TMP, "donnees")
os.environ["ENCARTS_FILE"] = os.path.join(TMP, "encarts.json")
os.environ.pop("APPLI_PUBLIQUE", None)
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)


class Index(unittest.TestCase):
    def setUp(self):
        S.ecrire_json(os.environ["ENCARTS_FILE"], {"encarts": [
            {"territoire": "ouest", "slug": "saint-andre", "nom": "Saint-André"},
            {"territoire": "est", "slug": "demo", "nom": "Ville fictive", "commune_osm": "Bourg"},
            {"territoire": "est", "slug": "inconnue", "nom": "Nulle part"}]})
        S.ecrire_json(os.path.join(os.environ["DONNEES_DIR"], "communes.json"), {"communes": [
            ["11111", "Saint-Andre", ["11000"], "ouest", 0, 0, 1],
            ["22222", "Bourg", ["22000"], "est", 0, 0, 1],
            ["33333", "Bourg", ["33000"], "ouest", 0, 0, 1]]})

    def lire(self):
        S.publier_index()
        with open(os.path.join(os.environ["CONTENUS_DIR"], "communes.json"), encoding="utf-8") as fh:
            return json.load(fh)

    def test_communes(self):
        d = self.lire()
        self.assertIs(d["application_publique"], False)
        self.assertEqual([(c["commune"], c["territoire"], c["insee"]) for c in d["communes"]],
                         [("inconnue", "est", ""), ("saint-andre", "ouest", "11111"), ("demo", "est", "22222")])
        self.assertEqual(set(d["communes"][0]), {"commune", "nom", "territoire", "insee"})

    def test_sans_registre(self):
        os.remove(os.path.join(os.environ["DONNEES_DIR"], "communes.json"))
        self.assertEqual({c["insee"] for c in self.lire()["communes"]}, {""})


if __name__ == "__main__":
    unittest.main()
