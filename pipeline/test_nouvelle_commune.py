#!/usr/bin/env python3
"""Tests de la mise en service d'une commune (pipeline/nouvelle_commune.py), sans réseau.

Usage : python3 -I pipeline/test_nouvelle_commune.py
"""
import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nouvelle_commune as N  # noqa: E402

# commune carrée de 0 à 10 (lon, lat), avec un trou de 4 à 6 (enclave d'une autre commune)
CARRE = {"type": "Polygon", "coordinates": [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]]}
ILES = {"type": "MultiPolygon", "coordinates": [[[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]], [[[20, 20], [22, 20], [22, 22], [20, 22], [20, 20]]]]}


class Contour(unittest.TestCase):
    def test_polygone_et_trou(self):
        self.assertTrue(N.dans_contour(1, 1, CARRE))
        self.assertFalse(N.dans_contour(5, 5, CARRE))   # dans l'enclave
        self.assertFalse(N.dans_contour(11, 5, CARRE))

    def test_multipolygone(self):
        self.assertTrue(N.dans_contour(21, 21, ILES))
        self.assertFalse(N.dans_contour(10, 10, ILES))


class Poles(unittest.TestCase):
    # places : [nom, lat, lon, flux] ; stops : [nom, lat, lon, place, flux] ; trips : [.., .., .., .., [stops]]
    NET = {"places": [["Centre", 1, 1, ["urbain"]], ["Gare", 2, 2, ["train-ter"]], ["Écoles", 3, 3, ["urbain"]],
                      ["Hameau", 8, 8, ["tad"]], ["Voisine", 5, 5, ["urbain"]], ["Sans passage", 7, 7, ["urbain"]]],
           "stops": [["Centre", 1, 1, 0, "u"], ["Gare", 2, 2, 1, "t"], ["Écoles", 3, 3, 2, "u"], ["Hameau", 8, 8, 3, "t"], ["Voisine", 5, 5, 4, "u"]],
           "trips": [[0, 0, "x", 0, [0, 1, 2, 4]], [0, 0, "x", 0, [0, 2]], [0, 0, "x", 0, [0, 3]]]}

    def test_dans_la_commune_les_plus_desservis(self):
        gardes, ecartes = N.poles(self.NET, CARRE)
        # gare des seuls trains, arrêt de l'enclave et arrêt sans passage exclus ; ordre alphabétique
        self.assertEqual(gardes, [("Centre", 3), ("Hameau", 1), ("Écoles", 2)])
        self.assertEqual(ecartes, [])

    def test_maximum(self):
        gardes, ecartes = N.poles(self.NET, CARRE, maxi=2)
        self.assertEqual(gardes, [("Centre", 3), ("Écoles", 2)])
        self.assertEqual(ecartes, [("Hameau", 1)])


class Divers(unittest.TestCase):
    def test_identifiant(self):
        self.assertEqual(N.slug("Saint-Genis-Pouilly"), "saint-genis-pouilly")
        self.assertEqual(N.slug("L'Isle-d'Abeau"), "l-isle-d-abeau")
        self.assertEqual(N.slug("Échenevex"), "echenevex")

    def test_trouver(self):
        communes = [["01160", "Ferney-Voltaire", [], "paysdegex"], ["26001", "Saint-Paul", [], "x"], ["38001", "Saint-Paul", [], "y"]]
        self.assertEqual([c[0] for c in N.trouver(communes, "ferney voltaire".replace(" ", "-"))], ["01160"])
        self.assertEqual(len(N.trouver(communes, "Saint-Paul")), 2)
        self.assertEqual([c[0] for c in N.trouver(communes, "Saint-Paul", "38001")], ["38001"])

    def test_controle(self):
        j = dt.date(2026, 12, 10)
        bon = {"routes": [1], "services": [1], "valid_until": "2027-06-30", "lieux": [1]}
        self.assertEqual(N.controler(bon, j), [])
        d = N.controler({"routes": [], "services": [], "valid_until": "2026-12-15", "lieux": []}, j)
        self.assertEqual(len(d), 4)
        self.assertIn("jusqu'au 2026-12-15", d[2])


if __name__ == "__main__":
    unittest.main(verbosity=1)
