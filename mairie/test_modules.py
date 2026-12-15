#!/usr/bin/env python3
"""Tests des options de chaque espace (agenda, balades, travaux et couches, salles) : réglage, et contenus publiés
ou non selon les options, sans rien effacer.

Sans réseau : base et dossier de publication temporaires, registre des communes du dépôt (pipeline/encarts.json).
Usage : python3 -I mairie/test_modules.py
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
TOUTES = {m["id"]: True for m in S.MODULES}


class Reglage(unittest.TestCase):
    def setUp(self):
        if os.path.exists(S.modules_file()):
            os.remove(S.modules_file())

    def test_toutes_actives_par_defaut(self):
        self.assertEqual(S.modules("ornex"), TOUTES)

    def test_seules_les_retirees_sont_gardees(self):
        self.assertEqual(S.regler_modules("ornex", {"modules": {"parcours": False}}), TOUTES | {"parcours": False})
        self.assertEqual(S.regler_modules("ornex", {"modules": {"salles": False}}), TOUTES | {"parcours": False, "salles": False})
        self.assertEqual(S.lire_json(S.modules_file())["espaces"], {"ornex": {"parcours": False, "salles": False}})
        self.assertEqual(S.modules("autre"), TOUTES)  # un espace ne touche pas aux autres
        S.regler_modules("ornex", {"modules": {"parcours": True, "salles": True}})
        self.assertEqual(S.lire_json(S.modules_file())["espaces"], {})

    def test_option_inactive_par_defaut(self):
        # fonction faite pour un client : éteinte ailleurs tant qu'on ne l'active pas
        S.MODULES.append({"id": "essai", "nom": "Essai", "detail": "", "defaut": False})
        try:
            self.assertFalse(S.modules("ornex")["essai"])
            self.assertTrue(S.regler_modules("ornex", {"modules": {"essai": True}})["essai"])
            self.assertEqual(S.lire_json(S.modules_file())["espaces"], {"ornex": {"essai": True}})
            self.assertFalse(S.modules("autre")["essai"])
        finally:
            S.MODULES.pop()

    def test_refus(self):
        for d in ({}, {"modules": []}, {"modules": {"inconnue": False}}, {"modules": {"parcours": "non"}}):
            with self.assertRaises(S.Refus):
                S.regler_modules("ornex", d)

    def test_equipe_filanea(self):
        self.assertTrue(S.est_filanea({"communes": ["*"]}))
        self.assertFalse(S.est_filanea({"communes": ["ornex"]}))


def lire(nom):
    with open(os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", nom), encoding="utf-8") as fh:
        return json.load(fh)


class Publication(unittest.TestCase):
    """Une option retirée : ses contenus ne sortent plus ; réactivée, ils reviennent tels quels."""

    def setUp(self):
        S.init_db()
        if os.path.exists(S.modules_file()):
            os.remove(S.modules_file())
        self.slug = slug = next(s for s, e in S.communes().items() if e["territoire"] == "paysdegex")
        evt = S.valider_evenement({"titre": "Fête de la musique", "cat": "fete", "debut": J(10), "heure_debut": "18:00", "lieu": "Parc",
                                   "adresse": "Rue de Genève", "lat": 46.2696, "lon": 6.0985, "publie": True}, CTX)
        trav = S.valider_travaux({"titre": "Réfection", "gene": "alternee", "debut": J(-1), "fin": J(20), "lat": 46.2696, "lon": 6.0985}, CTX)
        marche = S.valider_marche({"nom": "Marché du samedi", "jours": [5], "heure_debut": "08:00", "heure_fin": "12:30", "lat": 46.2696, "lon": 6.0985}, CTX)
        balade = {"nom": "Tour du village", "texte": "", "usage": "pied", "metres": 1200, "forme": "boucle", "publie": True,
                  "coords": [[6.0985, 46.2696], [6.0995, 46.2706]], "verifie_le": J(0), "profil": [], "montee": 0, "descente": 0}
        salle = {"nom": "Salle des fêtes", "cat": "culture", "lat": 46.2696, "lon": 6.0985, "capacite": 200, "tarifs": "150 €"}
        point = {"nom": "Boîte à livres", "cat": "couche-c1-id", "lat": 46.27, "lon": 6.099, "photo": "boite.jpg"}
        with S.db() as c:
            for t in ("evenements", "travaux", "marches", "parcours", "couches", "lieux", "sources_agenda"):
                c.execute(f"DELETE FROM {t}")
            c.execute("INSERT INTO evenements VALUES (?,?,?,?,?,?)", ("e1-id", slug, json.dumps(evt), "", "", "test"))
            c.execute("INSERT INTO travaux VALUES (?,?,?,?,?,?)", ("t1-id", slug, json.dumps(trav), "", "", "test"))
            c.execute("INSERT INTO marches VALUES (?,?,?,?,?,?)", ("m1-id", slug, json.dumps(marche), "", "", "test"))
            c.execute("INSERT INTO parcours VALUES (?,?,?,?,?,?)", ("p1-id", slug, json.dumps(balade), "", "", "test"))
            c.execute("INSERT INTO couches VALUES (?,?,?,?,?,?)", ("c1-id", slug, json.dumps({"nom": "Boîtes à livres", "picto": "livre", "couleur": "#0f766e", "pratique": False}), "", "", "test"))
            c.execute("INSERT INTO lieux VALUES (?,?,?,?,?,?)", ("l1-id", slug, json.dumps(salle), "", "", "test"))
            c.execute("INSERT INTO lieux VALUES (?,?,?,?,?,?)", ("l2-id", slug, json.dumps(point), "", "", "test"))
            c.execute("INSERT INTO sources_agenda VALUES (?,?,?,?)", (slug, "https://www.exemple.test/agenda/?ical=1", "", "test"))
        photos = os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", "photos")
        os.makedirs(photos, exist_ok=True)
        self.photo = os.path.join(photos, "boite.jpg")
        with open(self.photo, "wb") as fh:
            fh.write(b"\xff\xd8\xff")
        os.utime(self.photo, (0, 0))  # vieille d'une heure et plus : retirée si plus rien ne s'en sert

    def etat(self):
        S.publier("paysdegex")
        lieux = lire("lieux.json")
        salle = next(x for x in lieux["ajouts"] if x["nom"] == "Salle des fêtes")
        return {"evenements": [e["titre"] for e in lire("evenements.json")["evenements"] if e["commune"] == self.slug],
                "parcours": [p["nom"] for p in lire("parcours.json")["parcours"] if p["commune"] == self.slug],
                "travaux": [x["titre"] for x in lire("travaux.json")["travaux"]],
                "waze": len(lire(f"waze-{self.slug}.json")["incidents"]),
                "lieux": sorted(x["nom"] for x in lieux["ajouts"]),
                "couches": [x["label"] for x in lieux["couches"]],
                "salle": salle.get("capacite"),
                "sources": [x["commune"] for x in lire("sources-agenda.json")["sources"]]}

    def test_tout_actif(self):
        e = self.etat()
        self.assertEqual(e["evenements"], ["Fête de la musique"])
        self.assertEqual(e["parcours"], ["Tour du village"])
        self.assertEqual(e["travaux"], ["Réfection"])
        self.assertEqual(e["lieux"], ["Boîte à livres", "Marché du samedi", "Salle des fêtes"])
        self.assertEqual((e["couches"], e["salle"], e["sources"]), (["Boîtes à livres"], 200, [self.slug]))

    def test_options_retirees_puis_remises(self):
        avant = self.etat()
        S.regler_modules(self.slug, {"modules": {m: False for m in TOUTES}})
        e = self.etat()
        self.assertEqual((e["evenements"], e["parcours"], e["travaux"], e["waze"]), ([], [], [], 0))
        self.assertEqual((e["lieux"], e["couches"], e["salle"], e["sources"]), (["Salle des fêtes"], [], None, []))
        self.assertTrue(os.path.exists(self.photo))  # la photo d'un point masqué reste
        with open(os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", f"agenda-{self.slug}.ics"), encoding="utf-8") as fh:
            self.assertNotIn("BEGIN:VEVENT", fh.read())
        # rien n'est effacé : les options remises, tout revient
        S.regler_modules(self.slug, {"modules": TOUTES})
        self.assertEqual(self.etat(), avant)

    def test_une_seule_option(self):
        S.regler_modules(self.slug, {"modules": {"salles": False}})
        e = self.etat()
        self.assertIsNone(e["salle"])
        self.assertEqual((e["evenements"], e["parcours"], e["travaux"]), (["Fête de la musique"], ["Tour du village"], ["Réfection"]))


if __name__ == "__main__":
    unittest.main(verbosity=1)
