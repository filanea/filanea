#!/usr/bin/env python3
"""Tests des couches de la commune (travaux, marchés, couches libres) : validation, horaires des marchés et fichiers publiés.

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
TRONCON = [[6.0985, 46.2696], [6.0991, 46.2699], [6.0998, 46.2703]]  # ≈ 120 m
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

    def test_troncon(self):
        v = S.valider_travaux(trav(troncon=TRONCON, rue="Rue de Genève"), CTX)
        self.assertEqual((v["troncon"][0], v["rue"]), (TRONCON[0], "Rue de Genève"))
        self.assertNotIn("troncon", S.valider_travaux(trav(gene="pietons", troncon=TRONCON, rue="Rue de Genève"), CTX))  # pas pour Waze
        self.assertNotIn("troncon", S.valider_travaux(trav(), CTX))
        self.refus(trav(troncon=TRONCON), "nom de la rue")
        self.refus(trav(troncon=[[6.0985, 46.2696], [6.0986, 46.2696]], rue="Rue de Genève"), "trop court")
        self.refus(trav(troncon=[[5.9, 46.15], [6.2, 46.4]], rue="Rue de Genève"), "trop long")
        self.refus(trav(troncon=[[6.0985, 46.2696], [2.35, 48.85]], rue="Rue de Genève"), "territoire")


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


class CouchesLibres(unittest.TestCase):
    def refus(self, d, morceau):
        with self.assertRaises(S.Refus) as e:
            S.valider_couche(d, CTX)
        self.assertIn(morceau, str(e.exception))

    def test_simple(self):
        v = S.valider_couche({"nom": " Composteurs partagés ", "picto": "poubelle", "couleur": "#0F766E", "pratique": True}, CTX)
        self.assertEqual(v, {"nom": "Composteurs partagés", "picto": "poubelle", "couleur": "#0f766e", "pratique": True})
        self.assertFalse(S.valider_couche({"nom": "Bancs", "picto": "etoile", "couleur": "#0f766e", "pratique": "oui"}, CTX)["pratique"])

    def test_refus(self):
        ok = {"nom": "Bancs", "picto": "etoile", "couleur": "#0f766e"}
        self.refus(dict(ok, nom=""), "nom")
        self.refus(dict(ok, nom="x" * 41), "trop long")
        self.refus(dict(ok, picto=""), "dessin")
        self.refus(dict(ok, picto="<svg>"), "dessin")
        self.refus(dict(ok, couleur="red"), "couleur")

    def test_points(self):
        # un point n'entre que dans une couche de sa propre commune
        lieu = {"nom": "Composteur du square", "cat": "couche-abc123", "lat": 46.2696, "lon": 6.0985}
        self.assertEqual(S.valider_lieu(lieu, dict(CTX, couches=[{"id": "couche-abc123"}]), "/nulle-part")["cat"], "couche-abc123")
        with self.assertRaises(S.Refus):
            S.valider_lieu(lieu, dict(CTX, couches=[{"id": "couche-autre"}]), "/nulle-part")


class Publication(unittest.TestCase):
    def test_fichiers(self):
        S.init_db()
        slug = next(s for s, e in S.communes().items() if e["territoire"] == "paysdegex")
        termine = dict(S.valider_travaux(trav(titre="Fini"), CTX), fin=J(-1))
        with S.db() as c:
            c.execute("DELETE FROM travaux")
            c.execute("DELETE FROM marches")
            c.execute("INSERT INTO travaux VALUES (?,?,?,?,?,?)", ("t1-id", slug, json.dumps(S.valider_travaux(trav(troncon=TRONCON, rue="Rue de Genève"), CTX)), "", "", "test"))
            c.execute("INSERT INTO travaux VALUES (?,?,?,?,?,?)", ("t2-id", slug, json.dumps(termine), "", "", "test"))
            c.execute("INSERT INTO marches VALUES (?,?,?,?,?,?)", ("m1-id", slug, json.dumps(S.valider_marche(marche(produits="Fruits, fromages"), CTX)), "", "", "test"))
            c.execute("DELETE FROM couches")
            c.execute("DELETE FROM lieux")
            c.execute("INSERT INTO couches VALUES (?,?,?,?,?,?)", ("c1-id", slug, json.dumps({"nom": "Boîtes à livres", "picto": "livre", "couleur": "#0f766e", "pratique": False}), "", "", "test"))
        S.publier("paysdegex")
        dossier = os.path.join(os.environ["CONTENUS_DIR"], "paysdegex")
        with open(os.path.join(dossier, "travaux.json"), encoding="utf-8") as fh:
            t = json.load(fh)["travaux"]
        self.assertEqual([x["titre"] for x in t], ["Réfection de la chaussée"])  # les travaux terminés ne sortent pas
        self.assertEqual(t[0]["commune_nom"], S.communes()[slug]["nom"])
        # flux Waze de la commune (format CIFS) : seuls les travaux en cours ou à venir dont le tronçon est tracé
        with open(os.path.join(dossier, f"waze-{slug}.json"), encoding="utf-8") as fh:
            w = json.load(fh)["incidents"]
        self.assertEqual(len(w), 1)
        x = w[0]
        self.assertEqual((x["id"], x["type"], x["subtype"], x["street"], x["direction"]),
                         ("filanea-t1-id", "HAZARD", "HAZARD_ON_ROAD_LANE_CLOSED", "Rue de Genève", "BOTH_DIRECTIONS"))
        pts = x["polyline"].split()
        self.assertEqual(pts[:2], ["46.269600", "6.098500"])  # latitude d'abord
        self.assertGreater(len(pts) // 2, len(TRONCON))  # un point tous les 50 m au plus
        self.assertRegex(x["starttime"], r"^\d{4}-\d\d-\d\dT00:00:00[+-]\d\d:\d\d$")
        self.assertTrue(x["starttime"].startswith(J(-2)) and x["endtime"].startswith(J(20) + "T23:59:59"))
        self.assertLessEqual(len(x["description"]), 40)
        with open(os.path.join(dossier, "lieux.json"), encoding="utf-8") as fh:
            m = [x for x in json.load(fh)["ajouts"] if x.get("marche")]
        self.assertEqual(len(m), 1)
        self.assertEqual((m[0]["type"], m[0]["cat"], m[0]["horaires"], m[0]["description"]), ("Marché", "commerces", "Sa 08:00-12:30", "Fruits, fromages"))
        with open(os.path.join(dossier, "lieux.json"), encoding="utf-8") as fh:
            couches = json.load(fh)["couches"]
        self.assertEqual(couches, [{"id": "couche-c1-id", "label": "Boîtes à livres", "color": "#0f766e", "picto": "livre", "pratique": False,
                                    "couche": True, "commune": slug, "commune_nom": S.communes()[slug]["nom"]}])
        self.assertEqual(S.contexte(slug)["couches"][0]["id"], "couche-c1-id")


if __name__ == "__main__":
    unittest.main(verbosity=1)
