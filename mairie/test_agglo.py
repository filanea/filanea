#!/usr/bin/env python3
"""Tests de l'espace d'une intercommunalité : droits (chacun ses contenus), communes membres, activation d'une commune,
contexte (lignes du territoire, lieux qu'elle gère) et publication de ses contenus à son nom.

Sans réseau : base, comptes et dossier de publication temporaires ; registre des communes du dépôt (pipeline/encarts.json)
et données de développement (public/data) ; registre des intercommunalités d'essai.
Usage : python3 -I mairie/test_agglo.py
"""
import datetime as dt
import importlib.util
import json
import os
import tempfile
import unittest

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ["ESPACE_DIR"] = tempfile.mkdtemp(prefix="espace-test-")
os.environ["CONTENUS_DIR"] = tempfile.mkdtemp(prefix="contenus-test-")
AGGLOS = os.path.join(tempfile.mkdtemp(prefix="agglos-test-"), "agglos.json")
os.environ["AGGLOS_FILE"] = AGGLOS
with open(AGGLOS, "w", encoding="utf-8") as fh:
    json.dump({"agglos": [{"territoire": "paysdegex", "slug": "essai-agglo", "nom": "Essai agglo", "siren": "000000000", "membres": [
        {"insee": "01281", "nom": "Ornex"}, {"insee": "01160", "nom": "Ferney-Voltaire"}, {"insee": "01173", "nom": "Gex"}]}]}, fh)
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)
S.init_db()
J = lambda n: (S.today() + dt.timedelta(days=n)).isoformat()  # noqa: E731
AG = S.agglos()["essai-agglo"]


def membre(insee):
    return next(m for m in S.membres(S.agglos()["essai-agglo"]) if m["insee"] == insee)


class Droits(unittest.TestCase):
    def test_chacun_son_espace(self):
        self.assertEqual(list(S.communes_du_compte({"communes": ["essai-agglo"]})), ["essai-agglo"])
        self.assertNotIn("essai-agglo", S.communes_du_compte({"communes": ["ornex"]}))
        self.assertIn("essai-agglo", S.communes_du_compte({"communes": ["*"]}))
        self.assertEqual(S.espaces()["essai-agglo"]["genre"], "agglo")


class Membres(unittest.TestCase):
    def test_communes_actives(self):
        self.assertEqual(membre("01281")["slug"], "ornex")
        self.assertFalse(membre("01281")["par_agglo"])
        self.assertEqual([m["nom"] for m in S.membres(AG)], ["Ferney-Voltaire", "Gex", "Ornex"])

    def test_activation(self):
        ident, nom = S.activer_commune(AG, "01173", "Agent@Gex.example", "", "agglo@essai.example")
        self.assertEqual((ident, nom), ("gex", "Gex"))
        m = membre("01173")
        self.assertEqual(m["slug"], "gex")
        self.assertTrue(m["par_agglo"])
        self.assertIn("gex", S.communes())
        cpt = S.comptes()["agent@gex.example"]
        self.assertEqual((cpt["communes"], cpt["nom"]), (["gex"], "Mairie de Gex"))
        # déjà active : pas deux fois ; un agent de plus, oui (commune activée par l'intercommunalité)
        with self.assertRaises(S.Refus):
            S.activer_commune(AG, "01173", "", "", "agglo@essai.example")
        S.activer_commune(AG, "01173", "second@gex.example", "Accueil", "agglo@essai.example")
        self.assertEqual(S.comptes()["second@gex.example"]["communes"], ["gex"])
        self.assertEqual(sum(1 for e in S.lire_json(S.activees_file())["encarts"] if e["slug"] == "gex"), 1)

    def test_refus(self):
        # commune cliente pour son compte : l'intercommunalité n'y ouvre pas de compte
        with self.assertRaises(S.Refus):
            S.activer_commune(AG, "01281", "intrus@essai.example", "", "agglo@essai.example")
        with self.assertRaises(S.Refus):
            S.activer_commune(AG, "99999", "", "", "agglo@essai.example")
        with self.assertRaises(S.Refus):
            S.activer_commune(AG, "01160", "pas-une-adresse", "", "agglo@essai.example")


class AgendasDesMembres(unittest.TestCase):
    def test_agenda_d_une_commune_non_active(self):
        url = S.agenda_membre(AG, "01160", "https://www.ferney-essai.example/agenda", "agglo@essai.example")
        self.assertEqual(url, "https://www.ferney-essai.example/agenda")
        S.publier("paysdegex")
        src = S.lire_json(os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", "sources-agenda.json"))["sources"]
        s_ = next(x for x in src if x.get("membre") == "01160")
        self.assertEqual((s_["commune"], s_["commune_nom"], s_["commune_ban"]), ("essai-agglo", "Ferney-Voltaire", "Ferney-Voltaire"))
        # commune active : son agenda se règle dans son espace ; commune inconnue : refus
        with self.assertRaises(S.Refus):
            S.agenda_membre(AG, "01281", "https://www.ornex-essai.example/agenda", "agglo@essai.example")
        with self.assertRaises(S.Refus):
            S.agenda_membre(AG, "99999", "https://www.essai.example/agenda", "agglo@essai.example")
        # activée ensuite par l'intercommunalité : l'adresse devient celle de la commune
        ident, _ = S.activer_commune(AG, "01160", "", "", "agglo@essai.example")
        with S.db() as c:
            self.assertEqual(c.execute("SELECT url FROM sources_agenda WHERE commune=?", (ident,)).fetchone()["url"], url)
            self.assertIsNone(c.execute("SELECT 1 FROM agendas_membres WHERE insee='01160'").fetchone())
        S.publier("paysdegex")
        src = S.lire_json(os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", "sources-agenda.json"))["sources"]
        self.assertEqual([x["commune"] for x in src if x["url"] == url], [ident])


class Contexte(unittest.TestCase):
    def test_territoire_entier(self):
        ctx = S.contexte("essai-agglo")
        self.assertEqual(ctx["genre"], "agglo")
        self.assertGreater(len(ctx["lignes"]), 5)
        self.assertTrue(all(l["couleur"].startswith("#") for l in ctx["lignes"]))
        # arrêts des communes actives (Ornex) pour cibler un message
        self.assertTrue(any(a.startswith("Ornex") for a in ctx["arrets"]))
        # lieux qu'elle gère d'ordinaire, pas les mairies ni les écoles
        self.assertTrue(ctx["osm"])
        self.assertTrue(all(p["cat"] == "dechets" or p["type"] in S.LIEUX_AGGLO_TYPES or p["details"] for p in ctx["osm"]))
        self.assertEqual(S.contexte("ornex")["genre"], "commune")


class Publication(unittest.TestCase):
    def test_contenus_a_son_nom(self):
        now = dt.datetime.now(S.PARIS).isoformat(timespec="seconds")
        msg = {"titre": "Grève des bus", "texte": "", "debut": J(0), "fin": J(2), "gravite": "perturbation", "lignes": [], "arrets": [], "lien": ""}
        lieu = {"nom": "Ressourcerie intercommunale", "cat": "dechets", "lat": 46.27, "lon": 6.1, "adresse": "", "horaires": "", "tel": "", "web": ""}
        with S.db() as c:
            c.execute("INSERT INTO messages VALUES (?,?,?,?,?,?)", ("m-agglo-1", "essai-agglo", json.dumps(msg), now, now, "a@b"))
            c.execute("INSERT INTO lieux VALUES (?,?,?,?,?,?)", ("l-agglo-1", "essai-agglo", json.dumps(lieu), now, now, "a@b"))
        S.publier("paysdegex")
        dos = os.path.join(os.environ["CONTENUS_DIR"], "paysdegex")
        m = next(x for x in S.lire_json(os.path.join(dos, "messages.json"))["messages"] if x["id"] == "m-agglo-1")
        self.assertTrue(m["agglo"])
        self.assertEqual(m["commune_nom"], "Essai agglo")
        self.assertIn("ornex", m["communes"])
        a = next(x for x in S.lire_json(os.path.join(dos, "lieux.json"))["ajouts"] if x["id"] == "l-agglo-1")
        self.assertTrue(a["agglo"])
        # l'agenda de l'intercommunalité n'est pas relu sur un site de mairie
        self.assertFalse(any(x["commune"] == "essai-agglo" for x in S.lire_json(os.path.join(dos, "sources-agenda.json"))["sources"]))


if __name__ == "__main__":
    unittest.main(verbosity=1)
