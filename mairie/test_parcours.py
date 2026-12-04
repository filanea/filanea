#!/usr/bin/env python3
"""Tests des parcours de l'espace mairie (npm run test:mairie) : validation, forme, calcul de chemin.

Sans réseau ni base : le service de calcul de chemins est simulé.
Usage : python3 -I mairie/test_parcours.py
"""
import datetime as dt
import importlib.util
import io
import json
import math
import os
import sys
import tempfile
import unittest
from unittest import mock

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("ESPACE_DIR", tempfile.mkdtemp(prefix="espace-test-"))
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

CTX = {"bbox": [5.85, 46.12, 6.25, 46.42]}  # Pays de Gex
ORNEX = [6.0985, 46.2696]

# Altitudes : jamais de réseau dans les tests ; la validation n'appelle pas l'IGN (simulé ci-dessous dans Altitudes).
S.profil_altitude = lambda coords: None
PROFIL_REEL = importlib.util.module_from_spec(spec)
spec.loader.exec_module(PROFIL_REEL)


def ligne(depart, metres_est, n):
    """n points alignés vers l'est sur metres_est mètres."""
    kx = 111320 * math.cos(math.radians(depart[1]))
    return [[depart[0] + metres_est * i / (n - 1) / kx, depart[1]] for i in range(n)]


def zigzag(depart, n, pas=10):
    """n points en zigzag (aucun n'est supprimé par la simplification à 2 m)."""
    kx = 111320 * math.cos(math.radians(depart[1]))
    return [[depart[0] + i * pas / kx, depart[1] + (i % 2) * pas / 110540] for i in range(n)]


def corps(coords, **plus):
    d = {"nom": "Essai", "usage": "pied", "etapes": [coords[0], coords[-1]],
         "troncons": [{"coords": coords, "libre": False, "routes": []}]}
    d.update(plus)
    return d


class Validation(unittest.TestCase):
    def refus(self, d, morceau):
        with self.assertRaises(S.Refus) as e:
            S.valider_parcours(d, CTX)
        self.assertEqual(e.exception.code, 400)
        self.assertIn(morceau, str(e.exception))

    def test_parcours_simple(self):
        v = S.valider_parcours(corps(ligne(ORNEX, 1000, 20)), CTX)
        self.assertEqual(v["forme"], "simple")
        self.assertAlmostEqual(v["metres"], 1000, delta=5)
        self.assertEqual(len(v["coords"]), 2)  # points alignés : simplifiés
        self.assertFalse(v["publie"])

    def test_usage_inconnu(self):
        self.refus(corps(ligne(ORNEX, 500, 5), usage="trottinette"), "usage")

    def test_un_seul_point(self):
        d = corps(ligne(ORNEX, 500, 5))
        d["etapes"] = d["etapes"][:1]
        self.refus(d, "points")

    def test_troncons_incomplets(self):
        d = corps(ligne(ORNEX, 500, 5))
        d["etapes"].append(ORNEX)
        self.refus(d, "incomplet")

    def test_trace_discontinu(self):
        a, b = ligne(ORNEX, 500, 5), ligne([ORNEX[0] + 0.02, ORNEX[1]], 500, 5)
        d = {"nom": "Trou", "usage": "velo", "etapes": [a[0], a[-1], b[-1]],
             "troncons": [{"coords": a}, {"coords": b}]}
        self.refus(d, "continu")

    def test_point_hors_territoire(self):
        self.refus(corps(ligne([2.35, 48.85], 500, 5)), "territoire")

    def test_coordonnees_invalides(self):
        for mauvais in ([float("nan"), 46.2], [True, 46.2], "6.1,46.2", [6.1]):
            d = corps(ligne(ORNEX, 500, 5))
            d["troncons"][0]["coords"][1] = mauvais
            self.refus(d, "coordonnées")

    def test_trop_court_ou_trop_long(self):
        self.refus(corps(ligne(ORNEX, 20, 2)), "longueur")
        aller = ligne([5.86, 46.27], 30600, 3)  # aller-retour de 61 km, dans le territoire
        self.refus(corps(aller + aller[::-1][1:]), "longueur")

    def test_trop_de_points(self):
        self.refus(corps(zigzag(ORNEX, S.MAX_POINTS + 50)), "trop détaillé")

    def test_publication_demande_une_verification(self):
        self.refus(corps(ligne(ORNEX, 500, 5), publie=True), "vérifié")
        v = S.valider_parcours(corps(ligne(ORNEX, 500, 5), publie=True, verifie_le="2026-11-30"), CTX)
        self.assertTrue(v["publie"])

    def test_verification_dans_le_futur(self):
        demain = (S.today() + dt.timedelta(days=1)).isoformat()
        self.refus(corps(ligne(ORNEX, 500, 5), verifie_le=demain), "futur")

    def test_nom_obligatoire_et_borne(self):
        self.refus(corps(ligne(ORNEX, 500, 5), nom="  "), "nom")
        self.refus(corps(ligne(ORNEX, 500, 5), nom="x" * 81), "trop long")

    def test_routes_bornees(self):
        d = corps(ligne(ORNEX, 500, 5))
        d["troncons"][0]["routes"] = ["D 1005 (520 m)" * 10] * 20 + [42]
        v = S.valider_parcours(d, CTX)
        self.assertEqual(len(v["troncons"][0]["routes"]), 10)
        self.assertTrue(all(len(r) <= 60 for r in v["troncons"][0]["routes"]))

    def test_plus_long_parcours_tient_dans_la_limite_d_envoi(self):
        """Au plafond de points, le corps envoyé reste sous la limite de nginx (client_max_body_size 64k)."""
        pts = zigzag(ORNEX, S.MAX_POINTS)
        n = len(pts) // 30
        troncons = [pts[i * n:(i + 1) * n + 1] for i in range(30)]
        d = {"nom": "x" * 80, "texte": "y" * 400, "usage": "velo", "publie": True, "verifie_le": "2026-11-30",
             "etapes": [t[0] for t in troncons] + [troncons[-1][-1]],
             "troncons": [{"coords": [[round(x, 6), round(y, 6)] for x, y in t], "libre": False, "routes": ["D 1005 (520 m)"] * 3} for t in troncons]}
        taille = len(json.dumps(d, ensure_ascii=False).encode())
        self.assertLess(taille, min(S.MAX_CORPS, 64 * 1024) - 4096, f"{taille} octets")
        S.valider_parcours(d, CTX)


class Forme(unittest.TestCase):
    def test_boucle(self):
        kx = 111320 * math.cos(math.radians(ORNEX[1]))
        carre = [[ORNEX[0] + dx / kx, ORNEX[1] + dy / 110540] for dx, dy in ((0, 0), (500, 0), (500, 500), (0, 500), (0, 0))]
        self.assertEqual(S.forme(carre, 2000), "boucle")

    def test_aller_retour(self):
        a = ligne(ORNEX, 800, 5)
        self.assertEqual(S.forme(a + a[::-1][1:], 1600), "aller-retour")

    def test_simple(self):
        self.assertEqual(S.forme(ligne(ORNEX, 800, 5), 800), "simple")


class SuivreLesChemins(unittest.TestCase):
    def reponse(self, coords, steps, ecart=5):
        doc = {"routes": [{"geometry": {"coordinates": coords}, "legs": [{"steps": steps}]}],
               "waypoints": [{"distance": ecart}, {"distance": ecart}]}
        rep = mock.MagicMock()
        rep.__enter__.return_value = io.BytesIO(json.dumps(doc).encode())
        return rep

    def test_routes_numerotees_et_simplification(self):
        coords = ligne(ORNEX, 2000, 200)
        steps = [{"ref": "D 1005", "distance": 400}, {"ref": "D 1005;D 35", "distance": 120}, {"ref": "", "distance": 900}, {"ref": "D 78", "distance": 10}]
        with mock.patch.object(S.urllib.request, "urlopen", return_value=self.reponse(coords, steps)) as u:
            r = S.suivre_chemins({"usage": "velo", "a": coords[0], "b": coords[-1]}, CTX)
        self.assertIn("routed-bike", u.call_args[0][0].full_url)
        self.assertEqual(r["routes"], ["D 1005 (520 m)", "D 35 (120 m)"])  # D 78 : moins de 30 m, ignorée
        self.assertEqual(len(r["coords"]), 2)  # 200 points alignés → 2

    def test_mixte_suit_les_chemins_a_velo(self):
        coords = ligne(ORNEX, 500, 5)
        with mock.patch.object(S.urllib.request, "urlopen", return_value=self.reponse(coords, [])) as u:
            S.suivre_chemins({"usage": "mixte", "a": coords[0], "b": coords[-1]}, CTX)
        self.assertIn("routed-bike", u.call_args[0][0].full_url)

    def test_moteur_du_territoire(self):
        coords = ligne(ORNEX, 500, 5)
        with mock.patch.dict(S.CHEMINS, {"paysdegex": {"pied": "http://chemins-pied:5000/", "velo": "http://chemins-velo:5000"}}):
            for usage, attendu in (("pied", "http://chemins-pied:5000/route/v1/foot/"), ("velo", "http://chemins-velo:5000/route/v1/bike/")):
                with mock.patch.object(S.urllib.request, "urlopen", return_value=self.reponse(coords, [])) as u:
                    S.suivre_chemins({"usage": usage, "a": coords[0], "b": coords[-1]}, dict(CTX, territoire="paysdegex"))
                self.assertTrue(u.call_args[0][0].full_url.startswith(attendu), u.call_args[0][0].full_url)
            # territoire sans moteur : serveur public
            with mock.patch.object(S.urllib.request, "urlopen", return_value=self.reponse(coords, [])) as u:
                S.suivre_chemins({"usage": "pied", "a": coords[0], "b": coords[-1]}, dict(CTX, territoire="coqueligo"))
            self.assertIn("routing.openstreetmap.de/routed-foot/route/v1/foot/", u.call_args[0][0].full_url)

    def test_point_loin_de_tout_chemin(self):
        coords = ligne(ORNEX, 500, 5)
        with mock.patch.object(S.urllib.request, "urlopen", return_value=self.reponse(coords, [], ecart=120)):
            with self.assertRaises(S.Refus) as e:
                S.suivre_chemins({"usage": "pied", "a": coords[0], "b": coords[-1]}, CTX)
        self.assertEqual(e.exception.code, 422)

    def test_service_indisponible(self):
        with mock.patch.object(S.urllib.request, "urlopen", side_effect=OSError("coupé")):
            with self.assertRaises(S.Refus) as e:
                S.suivre_chemins({"usage": "pied", "a": ORNEX, "b": [ORNEX[0] + 0.01, ORNEX[1]]}, CTX)
        self.assertEqual(e.exception.code, 502)



class Altitudes(unittest.TestCase):
    """Profil d'altitude (service IGN simulé) : échantillonnage, dénivelé cumulé avec seuil, panne sans erreur."""
    @staticmethod
    def reponse(z):
        r = mock.MagicMock()
        r.__enter__.return_value.read.return_value = json.dumps({"elevations": z}).encode()
        return r

    def test_echantillonnage_et_denivele(self):
        coords = ligne(ORNEX, 1000, 2)
        envoi = {}
        def faux(req, timeout):
            d = json.loads(req.data)
            envoi.update(d)
            n = len(d["lon"].split("|"))
            # montée de 0 à 50 m puis descente de 20 m, avec du bruit de 1 m (sous le seuil)
            return self.reponse([400 + min(i, n // 2) * 50 / (n // 2) - max(0, i - n // 2) * 20 / (n - n // 2) + (i % 2) for i in range(n)])
        with mock.patch.object(PROFIL_REEL.urllib.request, "urlopen", side_effect=faux):
            r = PROFIL_REEL.profil_altitude(coords)
        self.assertEqual(envoi["resource"], "ign_rge_alti_wld")
        self.assertEqual(r["profil"][0][0], 0)
        self.assertAlmostEqual(r["profil"][-1][0], 1000, delta=2)
        self.assertLessEqual(len(r["profil"]), 150)
        self.assertAlmostEqual(r["montee"], 50, delta=4)
        self.assertAlmostEqual(r["descente"], 20, delta=4)

    def test_service_indisponible(self):
        with mock.patch.object(PROFIL_REEL.urllib.request, "urlopen", side_effect=OSError("coupé")):
            self.assertIsNone(PROFIL_REEL.profil_altitude(ligne(ORNEX, 1000, 2)))

    def test_reponse_incoherente(self):
        with mock.patch.object(PROFIL_REEL.urllib.request, "urlopen", return_value=self.reponse([400])):
            self.assertIsNone(PROFIL_REEL.profil_altitude(ligne(ORNEX, 1000, 2)))


if __name__ == "__main__":
    unittest.main(verbosity=1)
