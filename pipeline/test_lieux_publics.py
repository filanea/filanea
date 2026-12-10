#!/usr/bin/env python3
"""Tests des sources publiques de lieux ajoutées pour les intercommunalités (déchèteries de l'ADEME), sans réseau.

Usage : python3 -I pipeline/test_lieux_publics.py
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lieux_publics as L  # noqa: E402


class Adresse(unittest.TestCase):
    def test_abreviations_et_casse(self):
        self.assertEqual(L.adresse("264 Rue De perruet"), "264 Rue de Perruet")
        self.assertEqual(L.adresse("Che Du moulin des ponts"), "Chemin du Moulin des Ponts")
        self.assertEqual(L.adresse("Zi Le flacher"), "ZI le Flacher")

    def test_elision(self):
        self.assertEqual(L.adresse("151 Rte D armenson"), "151 Route d'Armenson")


class Decheteries(unittest.TestCase):
    def setUp(self):
        self.vrai = L.en_cache

    def tearDown(self):
        L.en_cache = self.vrai

    def lignes(self, rows):
        L.en_cache = lambda path, charger, jours=7: rows
        return L.decheteries({"01281": "Ornex"}, "/inexistant", "essai")

    def test_derniere_enquete_et_gestionnaire(self):
        base = {"GPS_LAT": 46.28, "GPS_LONG": 6.09, "L_VILLE_SITE": "Ornex*", "AD1_SITE": "264 Rue De perruet"}
        out = self.lignes([
            dict(base, C_SERVICE=1, ANNEE=2019, N_ACTEUR="Ancien syndicat", L_TYP_ACTEUR="Syndicat"),
            dict(base, C_SERVICE=1, ANNEE=2026, N_ACTEUR="Communauté d'agglomération du Pays de Gex",
                 L_TYP_ACTEUR="Communauté d'agglomération", TEL_SERVICE="0485292080"),
            # exploitant privé : pas présenté comme gestionnaire
            dict(base, C_SERVICE=2, ANNEE=2026, N_ACTEUR="Coved", L_TYP_ACTEUR="Entreprise", GPS_LAT=46.3),
            # absente des deux dernières enquêtes : fermée ou renumérotée
            dict(base, C_SERVICE=3, ANNEE=2021, N_ACTEUR="Communauté de communes", L_TYP_ACTEUR="Communauté de communes"),
            # sans position : inutilisable
            dict(base, C_SERVICE=4, ANNEE=2026, GPS_LAT=None),
        ])
        self.assertEqual(len(out), 2)
        un = next(x for x in out if x[3] == 46.28)
        self.assertEqual(un[1:3], ("dechets", "Déchetterie"))
        self.assertEqual(un[5]["t"], "0485292080")
        self.assertEqual(un[5]["d"], ["264 Rue de Perruet", "Gestion : Communauté d'agglomération du Pays de Gex"])
        self.assertEqual((un[6], un[7]), ("ademe", "Ornex"))
        deux = next(x for x in out if x[3] == 46.3)
        self.assertEqual(deux[5]["d"], ["264 Rue de Perruet"])


if __name__ == "__main__":
    unittest.main(verbosity=1)
