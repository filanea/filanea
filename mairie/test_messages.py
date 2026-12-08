#!/usr/bin/env python3
"""Tests de la validation des messages de la mairie (information, perturbation, alerte).

Sans réseau : base et dossier de publication temporaires.
Usage : python3 -I mairie/test_messages.py
"""
import datetime as dt
import importlib.util
import os
import tempfile
import unittest

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("ESPACE_DIR", tempfile.mkdtemp(prefix="espace-test-"))
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

CTX = {"lignes_codes": {"33"}, "arrets_noms": {"Mairie"}}
J = lambda n: (S.today() + dt.timedelta(days=n)).isoformat()


def msg(**plus):
    d = {"titre": "Vigilance orange orages", "texte": "Évitez les déplacements.", "debut": J(0), "fin": J(1),
         "gravite": "alerte", "lignes": [], "arrets": [], "lien": "https://vigilance.meteofrance.fr/"}
    d.update(plus)
    return d


class Messages(unittest.TestCase):
    def test_alerte_acceptee(self):
        m = S.valider_message(msg(), CTX)
        self.assertEqual(m["gravite"], "alerte")
        self.assertEqual(m["lien"], "https://vigilance.meteofrance.fr/")

    def test_alerte_courte(self):
        S.valider_message(msg(fin=J(30)), CTX)
        with self.assertRaises(S.Refus):
            S.valider_message(msg(fin=J(31)), CTX)

    def test_information_peut_durer(self):
        S.valider_message(msg(gravite="info", fin=J(90)), CTX)

    def test_gravite_inconnue(self):
        with self.assertRaises(S.Refus):
            S.valider_message(msg(gravite="urgence"), CTX)


if __name__ == "__main__":
    unittest.main(verbosity=1)
