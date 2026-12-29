#!/usr/bin/env python3
"""Tests des noms de pôles précisés par leur commune, sans réseau.

Usage : python3 -I pipeline/test_build_network.py
"""
import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_network as B  # noqa: E402

COMMUNES = {(1, 1): "Alpha", (2, 2): "Bêta-sur-Rive", (3, 3): "Alpha", (4, 4): None}


def poles(*noms):
    return [{"name": n, "lat": lat, "lon": lat} for n, lat in noms]


def commune_de(lat, lon):
    return COMMUNES[(lat, lon)]


class NomsPrecises(unittest.TestCase):
    def test_generique_toujours_precise(self):
        self.assertEqual(B.noms_precises(poles(("Centre", 1), ("Alpha - Mairie", 3)), commune_de), ["Alpha - Centre", "Alpha - Mairie"])

    def test_sncf_devient_gare(self):
        self.assertEqual(B.noms_precises(poles(("Sncf", 2)), commune_de), ["Bêta-sur-Rive - Gare SNCF"])

    def test_homonymes_de_communes_differentes(self):
        self.assertEqual(B.noms_precises(poles(("Les Tilleuls", 1), ("Les Tilleuls", 2)), commune_de),
                         ["Alpha - Les Tilleuls", "Bêta-sur-Rive - Les Tilleuls"])

    def test_homonymes_d_une_meme_commune_inchanges(self):
        self.assertEqual(B.noms_precises(poles(("Les Tilleuls", 1), ("Les Tilleuls", 3)), commune_de), ["Les Tilleuls", "Les Tilleuls"])

    def test_nom_unique_ou_deja_precise_inchange(self):
        noms = poles(("Les Tilleuls", 1), ("Beta sur Rive Gare", 2), ("Alpha, Mairie", 3))
        self.assertEqual(B.noms_precises(noms, commune_de), ["Les Tilleuls", "Beta sur Rive Gare", "Alpha, Mairie"])

    def test_separateur_du_reseau_et_hors_de_france(self):
        noms = poles(("Alpha, Poste", 1), ("Bourg, Gare", 3), ("Centre", 1), ("Centre", 4))
        self.assertEqual(B.noms_precises(noms, commune_de), ["Alpha, Poste", "Bourg, Gare", "Alpha, Centre", "Centre"])


def cal(sid, debut, fin, jours="1111100"):
    return dict(zip(B.JOURS_SEMAINE, jours), service_id=sid, start_date=debut, end_date=fin)


class HorairesTermines(unittest.TestCase):
    FIN = dt.date(2027, 1, 2)

    def test_calendriers(self):
        jours = [dt.date(2026, 12, 28) + dt.timedelta(days=i) for i in range(7)]  # lundi 28 → dimanche 3
        actifs, debut, fin = B.calendriers(
            [cal("sem", "20261201", "20270101"), cal("inutile", "20200101", "20300101")],
            [{"service_id": "sem", "date": "20270101", "exception_type": "2"},
             {"service_id": "sem", "date": "20270102", "exception_type": "1"}], {"sem"}, jours)
        self.assertEqual(sorted(d.day for d in actifs["sem"]), [2, 28, 29, 30, 31])
        self.assertEqual((debut, fin), (dt.date(2026, 12, 1), self.FIN))

    def test_flux_encore_valable_ou_sans_date(self):
        self.assertIsNone(B.periode_gardee(self.FIN, dt.date(2026, 12, 26), 61))
        self.assertIsNone(B.periode_gardee(None, dt.date(2027, 1, 4), 61))

    def test_flux_termine_garde_puis_oublie(self):
        for today in (dt.date(2026, 12, 27), dt.date(2027, 1, 4), dt.date(2027, 3, 3)):
            p = B.periode_gardee(self.FIN, today, 61)
            self.assertEqual((max(p), len(p)), (self.FIN, 61))
        self.assertIsNone(B.periode_gardee(self.FIN, dt.date(2027, 3, 4), 61))


if __name__ == "__main__":
    unittest.main()
