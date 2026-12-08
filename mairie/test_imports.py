#!/usr/bin/env python3
"""Tests des contenus repris des sources publiques (npm run test:mairie) : ce que la mairie peut trier, fichiers publiés.

Sans réseau : base, données et dossier de publication temporaires, registre des communes du dépôt (pipeline/encarts.json).
Usage : python3 -I mairie/test_imports.py
"""
import datetime as dt
import importlib.util
import json
import os
import tempfile
import unittest

ICI = os.path.dirname(os.path.abspath(__file__))
DONNEES = tempfile.mkdtemp(prefix="donnees-test-")
os.environ.setdefault("ESPACE_DIR", tempfile.mkdtemp(prefix="espace-test-"))
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
os.environ["DONNEES_DIR"] = DONNEES
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

ENCART = next(e for e in S.communes().values() if e["territoire"] == "paysdegex")
SLUG, T = ENCART["slug"], "paysdegex"
NOM = ENCART.get("commune_osm") or ENCART["nom"]
J = lambda n: (S.today() + dt.timedelta(days=n)).isoformat()  # noqa: E731


def evt(i, commune, debut, fin=None):
    return {"id": i, "titre": f"Événement {i}", "texte": "", "cat": "fete", "cat_label": "Fête", "debut": debut, "fin": fin or debut,
            "heure_debut": "", "heure_fin": "", "lieu": "Salle", "adresse": "", "lat": 46.27, "lon": 6.1, "prix": "", "lien": "",
            "commune_nom": commune, "source": "Office de tourisme"}


def balade(i, commune, source="OpenStreetMap"):
    return {"id": i, "nom": f"Balade {i}", "texte": "", "usage": "pied", "metres": 5000, "forme": "boucle",
            "coords": [[6.1, 46.27], [6.11, 46.28]], "commune_nom": commune, "source": source}


def chantier(i, commune, fin):
    return {"id": i, "titre": f"Route barrée · Rue {i}", "texte": "", "gene": "barree", "gene_label": "Route barrée", "debut": J(-2), "fin": fin,
            "lat": 46.27, "lon": 6.1, "adresse": f"Rue {i}", "lien": "", "commune_nom": commune, "source": "DiaLog"}


def ecrire(nom, doc):
    os.makedirs(os.path.join(DONNEES, T), exist_ok=True)
    with open(os.path.join(DONNEES, T, nom), "w", encoding="utf-8") as fh:
        json.dump(doc, fh)


def publie(nom):
    with open(os.path.join(os.environ["CONTENUS_DIR"], T, nom), encoding="utf-8") as fh:
        return json.load(fh)


class Imports(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        S.init_db()
        # nom écrit autrement (accents, tirets, majuscules) : même commune
        autre_graphie = NOM.upper().replace("-", " ")
        ecrire("agenda.json", {"evenements": [evt("dt-a", NOM, J(3)), evt("dt-b", autre_graphie, J(5)), evt("dt-passe", NOM, J(-5)),
                                              evt("dt-ailleurs", "Gex", J(3))]})
        ecrire("balades.json", {"parcours": [balade("osm-1", NOM), balade("dt-c", NOM, "Office de tourisme"), balade("osm-2", "Gex")]})
        ecrire("travaux.json", {"travaux": [chantier("dl-1", NOM, J(10)), chantier("dl-fini", NOM, J(-1)), chantier("dl-ailleurs", "Gex", J(10))]})

    def ctx(self):
        return {"territoire": T, "commune_ban": NOM, "nom": ENCART["nom"]}

    def test_seulement_la_commune(self):
        e, b, w = S.importes_commune(self.ctx(), {})
        self.assertEqual([x["id"] for x in w], ["dl-1"])  # ni le chantier terminé, ni celui d'une autre commune
        self.assertEqual([x["id"] for x in e], ["dt-a", "dt-b"])  # ni l'événement passé, ni celui d'une autre commune
        self.assertEqual({x["id"] for x in b}, {"osm-1", "dt-c"})
        osm = next(x for x in b if x["id"] == "osm-1")
        self.assertEqual(osm["lien"], "https://www.openstreetmap.org/relation/1")  # d'où vient le contenu

    def test_choix_publies(self):
        with S.db() as c:
            c.execute("DELETE FROM choix_imports")
            c.executemany("INSERT INTO choix_imports VALUES (?,?,?,?,?,?)", [
                (SLUG, "evenement", "dt-a", "masque", "", "t@x"), (SLUG, "evenement", "dt-b", "avant", "", "t@x"),
                (SLUG, "balade", "osm-1", "avant", "", "t@x"), (SLUG, "balade", "dt-c", "masque", "", "t@x"),
                (SLUG, "travaux", "dl-1", "masque", "", "t@x")])
        S.publier(T)
        m = publie("imports.json")["masques"]
        self.assertEqual({(x["type"], x["id"]) for x in m}, {("evenement", "dt-a"), ("balade", "dt-c"), ("travaux", "dl-1")})
        self.assertEqual(publie("travaux.json")["travaux"], [])  # masquer ne copie rien dans les travaux de la mairie
        # mis en avant : rejoint les listes de la mairie (application, encart, calendrier)
        ev = [x for x in publie("evenements.json")["evenements"] if x.get("avant")]
        self.assertEqual([(x["id"], x["commune"], x["source"]) for x in ev], [("dt-b", SLUG, "Office de tourisme")])
        self.assertNotIn("publie", ev[0])
        pa = [x for x in publie("parcours.json")["parcours"] if x.get("avant")]
        self.assertEqual([(x["id"], x["commune"], x["commune_nom"]) for x in pa], [("osm-1", SLUG, ENCART["nom"])])
        with open(os.path.join(os.environ["CONTENUS_DIR"], T, f"agenda-{SLUG}.ics"), encoding="utf-8") as fh:
            self.assertIn("Événement dt-b", fh.read())


if __name__ == "__main__":
    unittest.main(verbosity=2)
