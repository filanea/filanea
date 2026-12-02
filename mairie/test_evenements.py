#!/usr/bin/env python3
"""Tests des événements de l'espace mairie (npm run test:mairie) : validation et fichier publié.

Sans réseau : base et dossier de publication temporaires, registre des communes du dépôt (pipeline/encarts.json).
Usage : python3 -I mairie/test_evenements.py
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

CTX = {"bbox": [5.85, 46.12, 6.25, 46.42]}  # Pays de Gex
J = lambda n: (S.today() + dt.timedelta(days=n)).isoformat()


def evt(**plus):
    d = {"titre": "Fête de la musique", "cat": "fete", "debut": J(10), "heure_debut": "18:00", "heure_fin": "23:30",
         "lieu": "Parc de la mairie", "adresse": "Rue de Genève", "lat": 46.2696, "lon": 6.0985, "publie": True}
    d.update(plus)
    return d


class Validation(unittest.TestCase):
    def refus(self, d, morceau):
        with self.assertRaises(S.Refus) as e:
            S.valider_evenement(d, CTX)
        self.assertEqual(e.exception.code, 400)
        self.assertIn(morceau, str(e.exception))

    def test_evenement_simple(self):
        v = S.valider_evenement(evt(), CTX)
        self.assertEqual(v["fin"], v["debut"])  # un seul jour par défaut
        self.assertEqual((v["heure_debut"], v["heure_fin"]), ("18:00", "23:30"))
        self.assertTrue(v["publie"])

    def test_sans_heure(self):
        v = S.valider_evenement(evt(heure_debut="", heure_fin=""), CTX)
        self.assertEqual(v["heure_debut"], "")

    def test_categorie_inconnue(self):
        self.refus(evt(cat="rave"), "catégorie")

    def test_dates(self):
        self.refus(evt(debut="2026-13-40"), "date")
        self.refus(evt(debut=J(10), fin=J(9)), "date de fin")
        self.refus(evt(debut=J(1), fin=J(100)), "3 mois")
        self.refus(evt(debut=J(600)), "lointaine")

    def test_heures(self):
        self.refus(evt(heure_debut="25:00"), "heure")
        self.refus(evt(heure_debut="9h"), "heure")
        self.refus(evt(heure_debut="18:00", heure_fin="17:00"), "heure de fin")
        # sur plusieurs jours, l'heure de fin peut précéder l'heure de début
        S.valider_evenement(evt(fin=J(11), heure_debut="18:00", heure_fin="02:00"), CTX)

    def test_passe(self):
        self.refus(evt(debut=J(-3)), "déjà passé")
        v = S.valider_evenement(evt(debut=J(-3), publie=False), CTX)  # un brouillon passé reste possible (archives)
        self.assertFalse(v["publie"])
        S.valider_evenement(evt(debut=J(-3), fin=J(2)), CTX)  # en cours : publiable

    def test_lieu(self):
        self.refus(evt(lieu=""), "lieu")
        self.refus(evt(lat=None), "où a lieu")
        self.refus(evt(lat=48.85, lon=2.35), "territoire")
        self.refus(evt(lat=float("nan")), "coordonnées")

    def test_lien_et_textes(self):
        self.refus(evt(lien="http://exemple.fr"), "https://")
        self.refus(evt(lien="javascript:alert(1)"), "https://")
        self.refus(evt(titre="x" * 91), "trop long")
        self.refus(evt(texte="x" * 601), "trop long")
        self.refus(evt(prix="x" * 61), "trop long")


class Publication(unittest.TestCase):
    def test_fichier_publie(self):
        S.init_db()
        slug = next(s for s, e in S.communes().items() if e["territoire"] == "paysdegex")
        docs = {
            "brouillon": evt(titre="Brouillon", publie=False),
            "passe": dict(S.valider_evenement(evt(titre="Passé", debut=J(-5), publie=False), CTX), publie=True),
            "tard": evt(titre="Concert", debut=J(20), heure_debut="20:00"),
            "tot": evt(titre="Marché de Noël", cat="marche", debut=J(5), heure_debut=""),
            "encours": evt(titre="Exposition", cat="culture", debut=J(-2), fin=J(3), heure_debut="10:00", heure_fin="18:00"),
        }
        with S.db() as c:
            c.execute("DELETE FROM evenements")
            for k, d in docs.items():
                doc = d if k == "passe" else S.valider_evenement(d, CTX)
                c.execute("INSERT INTO evenements VALUES (?,?,?,?,?,?)", (k + "-id", slug, json.dumps(doc), "", "", "test"))
        S.publier("paysdegex")
        with open(os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", "evenements.json"), encoding="utf-8") as fh:
            pub = json.load(fh)["evenements"]
        self.assertEqual([e["titre"] for e in pub], ["Exposition", "Marché de Noël", "Concert"])  # sans brouillon ni passé, par date
        self.assertTrue(all("publie" not in e for e in pub))
        self.assertEqual(pub[1]["cat_label"], "Marché et brocante")
        self.assertEqual(pub[0]["commune_nom"], S.communes()[slug]["nom"])


if __name__ == "__main__":
    unittest.main(verbosity=1)
