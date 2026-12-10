#!/usr/bin/env python3
"""Tests du retour vers OpenStreetMap (étape M6) : texte des notes, envoi et suivi de leur état.

Sans réseau : l'API OpenStreetMap est simulée ; base temporaire.
Usage : python3 -I mairie/test_osm.py
"""
import importlib.util
import io
import json
import os
import tempfile
import unittest
import urllib.error
import urllib.parse

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("ESPACE_DIR", tempfile.mkdtemp(prefix="espace-test-"))
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

CATS = [{"id": "services", "label": "Services publics"}, {"id": "sante", "label": "Santé"}]
LIEU = {"cle": "Mairie|46.27000|6.09000", "nom": "Mairie", "cat": "services", "lat": 46.27, "lon": 6.09,
        "horaires": "Mo-Fr 08:30-12:00", "tel": "", "web": "", "ref": "node/123"}


class Reponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FausseApi:
    """Retient les requêtes ; répond par une note (création) ou par son état (lecture)."""
    def __init__(self, statut="closed", erreur=None):
        self.requetes, self.statut, self.erreur = [], statut, erreur

    def __call__(self, req, timeout=None):
        self.requetes.append(req)
        if self.erreur:
            raise self.erreur
        if req.get_method() == "POST":
            return Reponse(json.dumps({"type": "Feature", "properties": {"id": 4242, "status": "open"}}).encode())
        return Reponse(json.dumps({"properties": {"status": self.statut, "closed_at": "2026-12-12 10:00:00 UTC"}}).encode())


class Texte(unittest.TestCase):
    def test_champs_envoyes(self):
        corr = {"nom": "Mairie d'Ornex", "horaires": "lun.-ven. 8 h 30 – 12 h", "tel": "04 50 40 59 60", "lat": 46.2704,
                "description": "Accueil au rez-de-chaussée", "photo": "abc.jpg"}
        t = S.texte_note(LIEU, corr, "Ornex", CATS)
        self.assertIn("mairie d’Ornex", t)
        self.assertIn("https://www.openstreetmap.org/node/123", t)
        self.assertIn("- Nom : « Mairie » → « Mairie d'Ornex »", t)
        self.assertIn("- Horaires : « Mo-Fr 08:30-12:00 » → « lun.-ven. 8 h 30 – 12 h »", t)
        self.assertIn("- Téléphone : (rien) → « 04 50 40 59 60 »", t)
        self.assertIn("à déplacer d'environ 44 m", t)
        # ce qui appartient à la mairie ne part pas
        self.assertNotIn("rez-de-chaussée", t)
        self.assertNotIn("abc.jpg", t)

    def test_categorie_et_lieu_sans_osm(self):
        t = S.texte_note(dict(LIEU, ref=""), {"cat": "sante"}, "Annonay", CATS)
        self.assertIn("Type de lieu selon la mairie : Santé (au lieu de : Services publics)", t)
        self.assertIn("Lieu : « Mairie », ici : https://www.openstreetmap.org/?mlat=46.270000&mlon=6.090000", t)
        self.assertIn("mairie d’Annonay", t)

    def test_rien_a_proposer(self):
        self.assertEqual(S.texte_note(LIEU, {"description": "x", "photo": "y.jpg", "nouveau_jusqu": "2027-01-01"}, "Ornex", CATS), "")


class Envoi(unittest.TestCase):
    def setUp(self):
        S.init_db()
        with S.db() as c:
            c.execute("DELETE FROM notes_osm")
        self.api, self.urlopen = S.OSM_API, S.urllib.request.urlopen
        S.OSM_API = "https://api.exemple.test"

    def tearDown(self):
        S.OSM_API, S.urllib.request.urlopen = self.api, self.urlopen

    def test_desactive(self):
        S.OSM_API = ""
        with self.assertRaises(S.Refus) as e:
            S.envoyer_note(46.27, 6.09, "texte")
        self.assertEqual(e.exception.code, 503)

    def test_envoi_et_suivi(self):
        fausse = S.urllib.request.urlopen = FausseApi()
        self.assertEqual(S.envoyer_note(46.27, 6.09, "Proposition"), 4242)
        req = fausse.requetes[0]
        self.assertEqual(req.full_url, "https://api.exemple.test/api/0.6/notes.json")
        self.assertEqual(urllib.parse.parse_qs(req.data.decode()), {"lat": ["46.270000"], "lon": ["6.090000"], "text": ["Proposition"]})
        self.assertNotIn("Authorization", req.headers)
        with S.db() as c:
            c.execute("INSERT INTO notes_osm VALUES (?,?,?,?,?,?,?,?,?)", (4242, "ornex", LIEU["cle"], "Proposition", "2026-12-10T10:00:00+01:00", "a@b.fr", "open", "", None))
        S.suivre_notes()
        n = S.notes_commune("ornex")[LIEU["cle"]]
        self.assertEqual((n["note"], n["statut"], n["ferme"], n["envoye"]), (4242, "closed", "2026-12-12", "2026-12-10"))
        # une note fermée n'est plus interrogée
        S.suivre_notes()
        self.assertEqual(len(fausse.requetes), 2)

    def test_note_masquee_et_panne(self):
        with S.db() as c:
            c.execute("INSERT INTO notes_osm VALUES (?,?,?,?,?,?,?,?,?)", (7, "ornex", LIEU["cle"], "t", "2026-12-10T10:00:00+01:00", "a@b.fr", "open", "", None))
        S.urllib.request.urlopen = FausseApi(erreur=OSError("coupé"))
        S.suivre_notes()
        self.assertEqual(S.notes_commune("ornex")[LIEU["cle"]]["statut"], "open")
        S.urllib.request.urlopen = FausseApi(erreur=urllib.error.HTTPError("u", 410, "Gone", {}, None))
        S.suivre_notes()
        self.assertEqual(S.notes_commune("ornex")[LIEU["cle"]]["statut"], "hidden")
        S.urllib.request.urlopen = FausseApi(erreur=OSError("coupé"))
        with self.assertRaises(S.Refus) as e:
            S.envoyer_note(46.27, 6.09, "texte")
        self.assertEqual(e.exception.code, 502)


if __name__ == "__main__":
    unittest.main(verbosity=1)
