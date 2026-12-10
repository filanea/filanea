#!/usr/bin/env python3
"""Tests des doublons entre communes d'un même territoire : un seul exemplaire publié, les autres communes notées,
explication dans l'espace mairie ; pas de fusion quand le lieu, la date ou la catégorie diffèrent.

Sans réseau : base et dossier de publication temporaires, registre des communes du dépôt (pipeline/encarts.json).
Usage : python3 -I mairie/test_doublons.py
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

J = lambda n: (S.today() + dt.timedelta(days=n)).isoformat()
# une commune voisine fictive dans le même territoire que la commune cliente du registre
_communes = S.communes
A = next(s for s, e in _communes().items() if e["territoire"] == "paysdegex")
B = "voisine-essai"
S.communes = lambda: _communes() | {B: {"slug": B, "territoire": "paysdegex", "nom": "Voisine-sur-Essai"}}


def evt(**plus):
    d = {"titre": "Fête de la musique", "cat": "fete", "debut": J(10), "fin": J(10), "heure_debut": "18:00", "heure_fin": "",
         "lieu": "Place de la mairie", "adresse": "", "lat": 46.2696, "lon": 6.0985, "texte": "", "prix": "", "lien": "", "publie": True}
    d.update(plus)
    return d


def lieu(**plus):
    d = {"nom": "Boîte à livres du parc", "cat": "culture", "lat": 46.2696, "lon": 6.0985}
    d.update(plus)
    return d


def inserer(table, ident, commune, doc, cree):
    with S.db() as c:
        c.execute(f"INSERT INTO {table} VALUES (?,?,?,?,?,?)", (ident, commune, json.dumps(doc), cree, cree, "test"))


class Regles(unittest.TestCase):
    def test_titres(self):
        self.assertTrue(S.titres_proches("Fête de la musique", "Fete de la Musique 2027"))
        self.assertTrue(S.titres_proches("Marché de Noël", "Marché de Noël intercommunal"))
        self.assertFalse(S.titres_proches("Marché de Noël", "Concert de Noël"))
        self.assertFalse(S.titres_proches("", "Concert"))

    def test_evenements(self):
        p = S.PAREILS["evenements"]
        self.assertTrue(p(evt(), evt(titre="Fête de la musique intercommunale", lat=46.2705)))  # 100 m, même titre
        self.assertTrue(p(evt(), evt(titre="Concert d'été")))                                  # même adresse, même jour
        self.assertFalse(p(evt(), evt(debut=J(11), fin=J(11))))                                # autre jour
        self.assertFalse(p(evt(), evt(lat=46.30)))                                              # même nom, 3 km plus loin

    def test_lieux(self):
        p = S.PAREILS["lieux"]
        self.assertTrue(p(lieu(), lieu(nom="Boîte à livres", lat=46.2700)))      # 45 m, même nom
        self.assertTrue(p(lieu(), lieu(nom="Point lecture", lat=46.26975)))      # même point, même catégorie
        self.assertFalse(p(lieu(), lieu(cat="sante", lat=46.26975)))             # autre catégorie
        self.assertFalse(p(lieu(), lieu(lat=46.2720)))                           # même nom, 270 m plus loin


class Publication(unittest.TestCase):
    def setUp(self):
        S.init_db()
        with S.db() as c:
            for t in ("evenements", "lieux", "travaux", "marches", "couches"):
                c.execute(f"DELETE FROM {t}")

    def lire(self, nom):
        with open(os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", nom), encoding="utf-8") as fh:
            return fh.read()

    def test_evenement_saisi_deux_fois(self):
        inserer("evenements", "e-b-0001", B, evt(titre="Fête de la musique intercommunale"), "2026-12-02")
        inserer("evenements", "e-a-0001", A, evt(), "2026-12-01")
        inserer("evenements", "e-a-0002", A, evt(titre="Concert", debut=J(12), fin=J(12)), "2026-12-03")
        S.publier("paysdegex")
        evts = json.loads(self.lire("evenements.json"))["evenements"]
        self.assertEqual([e["id"] for e in evts], ["e-a-0001", "e-a-0002"])  # le premier enregistré est gardé
        self.assertEqual(evts[0]["aussi"], [{"commune": B, "commune_nom": S.communes()[B]["nom"]}])
        self.assertNotIn("aussi", evts[1])
        # chaque commune garde l'événement dans son calendrier
        self.assertIn("intercommunale", self.lire(f"agenda-{B}.ics"))
        dbl_b, dbl_a = S.doublons_commune("evenements", B), S.doublons_commune("evenements", A)
        self.assertIn("Déjà publié par la mairie", dbl_b["e-b-0001"])
        self.assertIn("votre agenda", dbl_b["e-b-0001"])
        self.assertIn(f"Aussi publié par {S.communes()[B]['nom']}", dbl_a["e-a-0001"])
        self.assertNotIn("e-a-0002", dbl_a)

    def test_brouillon_ignore(self):
        inserer("evenements", "e-a-0001", A, evt(), "2026-12-01")
        inserer("evenements", "e-b-0001", B, evt(publie=False), "2026-12-02")
        S.publier("paysdegex")
        self.assertEqual(len(json.loads(self.lire("evenements.json"))["evenements"]), 1)
        self.assertEqual(S.doublons_commune("evenements", A), {})

    def test_lieux_marches_travaux(self):
        inserer("lieux", "l-a-0001", A, lieu(), "2026-12-01")
        inserer("lieux", "l-b-0001", B, lieu(nom="Boîte à livres", lat=46.2700), "2026-12-02")
        inserer("lieux", "l-b-0002", B, lieu(nom="Cabinet médical", cat="sante", lat=46.30), "2026-12-02")
        trav = {"titre": "Réfection", "texte": "", "gene": "alternee", "gene_label": "Circulation alternée", "debut": J(-1), "fin": J(9),
                "lat": 46.2696, "lon": 6.0985, "adresse": "", "lien": ""}
        inserer("travaux", "t-a-0001", A, trav, "2026-12-01")
        inserer("travaux", "t-b-0001", B, dict(trav, titre="Travaux rue de Genève", lon=6.0995), "2026-12-02")  # 77 m
        S.publier("paysdegex")
        lieux = json.loads(self.lire("lieux.json"))["ajouts"]
        self.assertEqual(sorted(x["id"] for x in lieux), ["l-a-0001", "l-b-0002"])
        self.assertTrue(all("_cree" not in x for x in lieux))
        travaux = json.loads(self.lire("travaux.json"))["travaux"]
        self.assertEqual([x["id"] for x in travaux], ["t-a-0001"])
        self.assertIn("Supprimez le vôtre", S.doublons_commune("lieux", B)["l-b-0001"])
        self.assertIn("t-b-0001", S.doublons_commune("travaux", B))


if __name__ == "__main__":
    unittest.main(verbosity=1)
