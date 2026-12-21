#!/usr/bin/env python3
"""Tests de la séparation du nom du lieu et de la rue dans les adresses DATAtourisme, sans réseau.

Usage : python3 -I pipeline/test_build_agenda.py
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_agenda as B  # noqa: E402


class SeparerAdresse(unittest.TestCase):
    def test_lieu_apres_la_rue(self):
        self.assertEqual(B.separer_adresse("62 rue de l'Eglise Maison Chez Brice"), ("Maison Chez Brice", "62 rue de l'Eglise"))
        self.assertEqual(B.separer_adresse("Chemin des écoliers Salle du Vidolet"), ("Salle du Vidolet", "Chemin des écoliers"))
        self.assertEqual(B.separer_adresse("Allée du château Orangerie du château de Voltaire"),
                         ("Orangerie du château de Voltaire", "Allée du château"))

    def test_code_postal_et_commune_en_majuscules_retires(self):
        self.assertEqual(B.separer_adresse("Quartier Tine Rodet n°8 07340 CHAMPAGNE Cave Saint Désirat - Maison des vins", "07340", "Champagne"),
                         ("Cave Saint Désirat - Maison des vins", "Quartier Tine Rodet n°8"))

    def test_mot_lie_a_la_rue_garde(self):
        # « Place de la Mairie » : Mairie appartient à la rue
        self.assertEqual(B.separer_adresse("Place de la Mairie Salle des fêtes"), ("Salle des fêtes", "Place de la Mairie"))
        self.assertEqual(B.separer_adresse("Rue du Château"), ("", "Rue du Château"))

    def test_sans_separation(self):
        self.assertEqual(B.separer_adresse("Centre culturel Jean Monnet"), ("", "Centre culturel Jean Monnet"))
        self.assertEqual(B.separer_adresse("11 Rue de Gex"), ("", "11 Rue de Gex"))
        # un mot seul ne nomme pas le lieu
        self.assertEqual(B.separer_adresse("3 rue des Moulins Square Jean Moulin"), ("", "3 rue des Moulins Square Jean Moulin"))

    def test_nom_en_majuscules_adouci(self):
        self.assertEqual(B.separer_adresse("2 Rue des Recoins MAISON DU POTIER"), ("Maison du potier", "2 Rue des Recoins"))


if __name__ == "__main__":
    unittest.main()
