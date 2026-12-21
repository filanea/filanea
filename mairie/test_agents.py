#!/usr/bin/env python3
"""Tests des agents gérés par la mairie : ajout, rattachement, retrait, garde-fous (soi-même, équipe Filanea, plafond).

Sans réseau : espace temporaire. Usage : python3 -I mairie/test_agents.py
"""
import importlib.util
import json
import os
import tempfile
import unittest

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ["ESPACE_DIR"] = tempfile.mkdtemp(prefix="espace-test-")
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)
F = os.path.join(os.environ["ESPACE_DIR"], "comptes.json")


class Agents(unittest.TestCase):
    def setUp(self):
        S.init_db()
        with open(F, "w") as f:
            json.dump({"comptes": [{"email": "moi@mairie.fr", "nom": "Moi", "communes": ["a"]},
                                   {"email": "voisin@agglo.fr", "nom": "Voisin", "communes": ["b"]},
                                   {"email": "equipe@filanea.fr", "nom": "Équipe", "communes": ["*"]}]}, f)

    def test_ajout_et_retrait(self):
        S.modifier_agents("a", "moi@mairie.fr", ajout="nouvelle@mairie.fr", nom_agent="Accueil")
        self.assertEqual([x["email"] for x in S.agents_de("a")], ["moi@mairie.fr", "nouvelle@mairie.fr"])
        S.modifier_agents("a", "moi@mairie.fr", ajout="voisin@agglo.fr")  # compte existant : rattaché, autres espaces gardés
        self.assertEqual(S.comptes()["voisin@agglo.fr"]["communes"], ["a", "b"])
        S.modifier_agents("a", "moi@mairie.fr", retrait="voisin@agglo.fr")
        self.assertEqual(S.comptes()["voisin@agglo.fr"]["communes"], ["b"])
        S.modifier_agents("a", "moi@mairie.fr", retrait="nouvelle@mairie.fr")
        self.assertNotIn("nouvelle@mairie.fr", S.comptes())  # plus aucun espace : compte supprimé

    def test_garde_fous(self):
        self.assertNotIn("equipe@filanea.fr", [x["email"] for x in S.agents_de("a")])
        for kw in ({"retrait": "moi@mairie.fr"}, {"retrait": "equipe@filanea.fr"}, {"retrait": "voisin@agglo.fr"},
                   {"ajout": "pas-une-adresse"}, {"ajout": "equipe@filanea.fr"}, {"ajout": "moi@mairie.fr"}):
            with self.assertRaises(S.Refus, msg=kw):
                S.modifier_agents("a", "moi@mairie.fr", **kw)
        for i in range(S.AGENTS_MAX - 1):
            S.modifier_agents("a", "moi@mairie.fr", ajout=f"agent{i}@mairie.fr")
        with self.assertRaises(S.Refus):
            S.modifier_agents("a", "moi@mairie.fr", ajout="un-de-trop@mairie.fr")


if __name__ == "__main__":
    unittest.main(verbosity=1)
