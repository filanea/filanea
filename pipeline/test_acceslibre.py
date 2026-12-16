#!/usr/bin/env python3
"""Tests de la reprise d'acceslibre : constats tirés d'une fiche et rapprochement avec les lieux de la carte, sans réseau.

Usage : python3 -I pipeline/test_acceslibre.py
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import acceslibre as A  # noqa: E402


def lieu(nom, cat, typ, commune, la, lo, **extra):
    return [nom, cat, typ, commune, la, lo, dict(extra)]


def etab(i, nom, activite, commune, la, lo, x=("plain-pied",)):
    return {"i": i, "n": nom, "a": activite, "c": commune, "la": la, "lo": lo, "x": list(x)}


class Constats(unittest.TestCase):
    def test_entree_de_plain_pied(self):
        self.assertEqual(A.constats({"entree_plain_pied": "True", "stationnement_pmr": "True", "sanitaires_adaptes": "True"}),
                         ["plain-pied", "stationnement", "toilettes"])

    def test_marches_et_rampe(self):
        r = {"entree_plain_pied": "False", "entree_marches": "3.0", "entree_marches_rampe": "amovible"}
        self.assertEqual(A.constats(r), ["rampe-amovible", "marches:3"])
        self.assertEqual(A.constats({"entree_plain_pied": "False"}), ["marches"])

    def test_rien_n_est_deduit(self):
        # champs vides : aucun constat, ni positif ni négatif
        self.assertEqual(A.constats({"entree_plain_pied": "", "sanitaires_presence": "True", "sanitaires_adaptes": ""}), [])

    def test_toilettes_non_adaptees_et_accueil(self):
        r = {"sanitaires_presence": "True", "sanitaires_adaptes": "False", "stationnement_ext_pmr": "True",
             "accueil_equipements_malentendants": '["bmp"]', "accueil_personnels": "formés", "entree_largeur_mini": "70.0"}
        self.assertEqual(A.constats(r), ["porte-etroite", "stationnement-proche", "toilettes-non", "boucle", "personnel-forme"])


class Rapprochement(unittest.TestCase):
    def test_meme_nom_tout_pres(self):
        p = lieu("Médiathèque Les Tilleuls", "loisirs", "Médiathèque, bibliothèque", "Bourg", 45.0, 4.0)
        e = etab("a1", "Médiathèque municipale Les Tilleuls", "Bibliothèque médiathèque", "Bourg", 45.0003, 4.0)
        self.assertEqual(A.rapprocher([p], [e]), 1)
        self.assertEqual(p[6]["al"], ["a1", ["plain-pied"]])

    def test_meme_nom_autre_activite(self):
        # le gymnase du collège porte le nom du collège : ce n'est pas le collège
        p = lieu("Collège Les Tilleuls", "education", "École, collège, lycée", "Bourg", 45.0, 4.0)
        e = etab("a2", "Collège Les Tilleuls - Gymnase", "Gymnase", "Bourg", 45.0003, 4.0)
        self.assertEqual(A.rapprocher([p], [e]), 0)

    def test_mot_commun_trop_faible(self):
        p = lieu("Police municipale", "services", "Police, gendarmerie", "Bourg", 45.0, 4.0)
        e = etab("a3", "Bibliothèque municipale", "Bibliothèque médiathèque", "Bourg", 45.0002, 4.0)
        self.assertEqual(A.rapprocher([p], [e]), 0)

    def test_trop_loin(self):
        p = lieu("Pharmacie des Tilleuls", "sante", "Pharmacie", "Bourg", 45.0, 4.0)
        e = etab("a4", "Pharmacie des Tilleuls", "Pharmacie", "Bourg", 45.004, 4.0)  # 450 m
        self.assertEqual(A.rapprocher([p], [e]), 0)

    def test_mairie_de_la_commune(self):
        p = lieu("Mairie de Bourg", "services", "Mairie", "Bourg", 45.0, 4.0)
        loin = etab("m1", "Mairie - Bourg", "Mairie", "Bourg", 45.008, 4.0, x=("marches:2",))  # adresse postale, 900 m
        voisine = etab("m2", "Mairie - Hameau", "Mairie", "Hameau", 45.0005, 4.0)
        self.assertEqual(A.rapprocher([p], [loin, voisine]), 1)
        self.assertEqual(p[6]["al"][0], "m1")

    def test_mairie_d_une_autre_commune(self):
        # fiche rangée dans la commune mais nommée d'après une autre : écartée
        p = lieu("Mairie de Bourg", "services", "Mairie", "Bourg", 45.0, 4.0)
        e = etab("m3", "Mairie de Hameau", "Mairie", "Bourg", 45.0001, 4.0)
        self.assertEqual(A.rapprocher([p], [e]), 0)

    def test_un_etablissement_pour_un_seul_lieu(self):
        proche = lieu("Lidl", "commerces", "Supermarché", "Bourg", 45.0, 4.0)
        loin = lieu("Lidl", "commerces", "Supermarché", "Bourg", 45.001, 4.0)
        e = etab("s1", "Lidl", "Supermarché", "Bourg", 45.0002, 4.0)
        self.assertEqual(A.rapprocher([loin, proche], [e]), 1)
        self.assertIn("al", proche[6])
        self.assertNotIn("al", loin[6])

    def test_ecoles_de_niveaux_differents(self):
        p = lieu("École maternelle Les Tilleuls", "education", "Crèche, maternelle", "Bourg", 45.0, 4.0)
        e = etab("e1", "École élémentaire Les Tilleuls", "École primaire", "Bourg", 45.0002, 4.0)
        self.assertEqual(A.rapprocher([p], [e]), 0)


if __name__ == "__main__":
    unittest.main(verbosity=1)
