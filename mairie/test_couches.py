#!/usr/bin/env python3
"""Tests des couches de la commune (travaux et marchés) : validation, horaires des marchés et fichiers publiés.

Sans réseau : base et dossier de publication temporaires, registre des communes du dépôt (pipeline/encarts.json).
Usage : python3 -I mairie/test_couches.py
"""
import datetime as dt
import importlib.util
import json
import os
import tempfile
import unittest

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("ESPACE_DIR", tempfile.mkdtemp(prefix="espace-test-"))
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

CTX = {"bbox": [5.85, 46.12, 6.25, 46.42]}
J = lambda n: (S.today() + dt.timedelta(days=n)).isoformat()


def trav(**plus):
    d = {"titre": "Réfection de la chaussée", "gene": "alternee", "debut": J(-2), "fin": J(20), "lat": 46.2696, "lon": 6.0985,
         "adresse": "Rue de Genève", "texte": "Feux de chantier de 8 h à 17 h."}
    d.update(plus)
    return d


def marche(**plus):
    d = {"nom": "Marché du samedi", "jours": [5], "heure_debut": "08:00", "heure_fin": "12:30", "lat": 46.2696, "lon": 6.0985}
    d.update(plus)
    return d


class Travaux(unittest.TestCase):
    def refus(self, d, morceau):
        with self.assertRaises(S.Refus) as e:
            S.valider_travaux(d, CTX)
        self.assertIn(morceau, str(e.exception))

    def test_simple(self):
        v = S.valider_travaux(trav(), CTX)
        self.assertEqual(v["gene_label"], "Circulation alternée")
        self.assertEqual(v["fin"], J(20))

    def test_refus(self):
        self.refus(trav(gene="bouchon"), "gêne")
        self.refus(trav(debut=J(5), fin=J(4)), "date de fin")
        self.refus(trav(debut=J(-10), fin=J(-1)), "terminés")
        self.refus(trav(fin=J(400)), "un an")
        self.refus(trav(lat=None), "où ont lieu")
        self.refus(trav(lat=48.85, lon=2.35), "territoire")
        self.refus(trav(titre=""), "titre")
        self.refus(trav(lien="http://exemple.fr"), "https://")


class Marches(unittest.TestCase):
    def refus(self, d, morceau):
        with self.assertRaises(S.Refus) as e:
            S.valider_marche(d, CTX)
        self.assertIn(morceau, str(e.exception))

    def test_refus(self):
        self.refus(marche(jours=[]), "jour")
        self.refus(marche(jours=[7]), "jour")
        self.refus(marche(jours=[True]), "jour")
        self.refus(marche(heure_fin=""), "heure")
        self.refus(marche(heure_fin="07:00"), "heure de fin")
        self.refus(marche(mois_debut=4), "saison")
        self.refus(marche(mois_debut=0, mois_fin=10), "saison")
        self.refus(marche(lat=48.85, lon=2.35), "territoire")

    def horaires(self, **plus):
        return S.horaires_marche(S.valider_marche(marche(**plus), CTX))

    def test_horaires(self):
        self.assertEqual(self.horaires(), "Sa 08:00-12:30")
        self.assertEqual(self.horaires(jours=[5, 1, 1]), "Tu,Sa 08:00-12:30")
        self.assertEqual(self.horaires(jours=[0, 1, 2, 3, 4]), "Mo-Fr 08:00-12:30")
        self.assertEqual(self.horaires(jours=[0, 1, 3]), "Mo,Tu,Th 08:00-12:30")
        self.assertEqual(self.horaires(mois_debut=4, mois_fin=10), "Apr-Oct Sa 08:00-12:30; Nov-Mar off")
        self.assertEqual(self.horaires(mois_debut=11, mois_fin=2), "Nov-Feb Sa 08:00-12:30; Mar-Oct off")
        self.assertEqual(self.horaires(mois_debut=7, mois_fin=7), "Jul Sa 08:00-12:30; Aug-Jun off")
        self.assertEqual(self.horaires(mois_debut=6, mois_fin=8), "Jun-Aug Sa 08:00-12:30; Sep-May off")
        self.assertEqual(self.horaires(mois_debut=1, mois_fin=12), "Sa 08:00-12:30")  # toute l'année
        self.assertEqual(self.horaires(mois_debut=3, mois_fin=2), "Sa 08:00-12:30")


class Publication(unittest.TestCase):
    def test_fichiers(self):
        S.init_db()
        slug = next(s for s, e in S.communes().items() if e["territoire"] == "paysdegex")
        termine = dict(S.valider_travaux(trav(titre="Fini"), CTX), fin=J(-1))
        with S.db() as c:
            c.execute("DELETE FROM travaux")
            c.execute("DELETE FROM marches")
            c.execute("INSERT INTO travaux VALUES (?,?,?,?,?,?)", ("t1-id", slug, json.dumps(S.valider_travaux(trav(), CTX)), "", "", "test"))
            c.execute("INSERT INTO travaux VALUES (?,?,?,?,?,?)", ("t2-id", slug, json.dumps(termine), "", "", "test"))
            c.execute("INSERT INTO marches VALUES (?,?,?,?,?,?)", ("m1-id", slug, json.dumps(S.valider_marche(marche(produits="Fruits, fromages"), CTX)), "", "", "test"))
        S.publier("paysdegex")
        dossier = os.path.join(os.environ["CONTENUS_DIR"], "paysdegex")
        with open(os.path.join(dossier, "travaux.json"), encoding="utf-8") as fh:
            t = json.load(fh)["travaux"]
        self.assertEqual([x["titre"] for x in t], ["Réfection de la chaussée"])  # les travaux terminés ne sortent pas
        self.assertEqual(t[0]["commune_nom"], S.communes()[slug]["nom"])
        with open(os.path.join(dossier, "lieux.json"), encoding="utf-8") as fh:
            m = [x for x in json.load(fh)["ajouts"] if x.get("marche")]
        self.assertEqual(len(m), 1)
        self.assertEqual((m[0]["type"], m[0]["cat"], m[0]["horaires"], m[0]["description"]), ("Marché", "commerces", "Sa 08:00-12:30", "Fruits, fromages"))


if __name__ == "__main__":
    unittest.main(verbosity=1)
