#!/usr/bin/env python3
"""Tests de l'export des contenus d'une commune (archive ZIP en formats ouverts, réversibilité).

Sans réseau : base et contenus temporaires. Usage : python3 -I mairie/test_export.py
"""
import importlib.util
import io
import json
import os
import tempfile
import unittest
import zipfile

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("ESPACE_DIR", tempfile.mkdtemp(prefix="espace-test-"))
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)


class Export(unittest.TestCase):
    def setUp(self):
        S.init_db()
        self.slug, e = next((s, e) for s, e in S.communes().items() if e.get("genre", "commune") == "commune")
        self.t = e["territoire"]
        photos = os.path.join(S.CONTENUS_DIR, self.t, "photos")
        os.makedirs(photos, exist_ok=True)
        with open(os.path.join(photos, "0123456789abcdef.jpg"), "wb") as f:
            f.write(b"\xff\xd8photo")
        with open(os.path.join(photos, "fedcba9876543210.jpg"), "wb") as f:
            f.write(b"\xff\xd8autre commune")
        with S.db() as c:
            for t_ in S.TABLES_EXPORT:
                c.execute(f"DELETE FROM {t_}")
            c.execute("INSERT INTO lieux VALUES (?,?,?,?,?,?)", ("l1", self.slug, json.dumps({"nom": "Salle", "lat": 46.2, "lon": 6.1, "photo": "0123456789abcdef.jpg"}), "2026-12-01", "2026-12-01", "agent@test"))
            c.execute("INSERT INTO lieux VALUES (?,?,?,?,?,?)", ("l2", "autre-commune", json.dumps({"nom": "Ailleurs", "lat": 46, "lon": 6, "photo": "fedcba9876543210.jpg"}), "2026-12-01", "2026-12-01", "x@test"))
            c.execute("INSERT INTO parcours VALUES (?,?,?,?,?,?)", ("p1", self.slug, json.dumps({"nom": "Tour", "coords": [[6.1, 46.2], [6.11, 46.21]], "metres": 1400}), "2026-12-02", "2026-12-02", "agent@test"))
            c.execute("INSERT INTO evenements VALUES (?,?,?,?,?,?)", ("e1", self.slug, json.dumps({"titre": "Concert", "debut": "2026-12-20", "fin": "2026-12-20", "heure_debut": "20:00", "lat": 46.2, "lon": 6.1}), "2026-12-03", "2026-12-03", "agent@test"))

    def test_archive(self):
        z = zipfile.ZipFile(io.BytesIO(S.export_commune(self.slug, self.t)))
        noms = set(z.namelist())
        for f in ("LISEZMOI.txt", "messages.json", "evenements.json", "evenements.ics", "lieux.json", "lieux.geojson", "balades.json",
                  "balades.geojson", "corrections.json", "identite.json", "photos/0123456789abcdef.jpg"):
            self.assertIn(f, noms)
        lieux = json.loads(z.read("lieux.json"))
        self.assertEqual([x["nom"] for x in lieux], ["Salle"])  # seulement la commune exportée
        self.assertNotIn("photos/fedcba9876543210.jpg", noms)
        geo = json.loads(z.read("lieux.geojson"))
        self.assertEqual(geo["features"][0]["geometry"], {"type": "Point", "coordinates": [6.1, 46.2]})
        bal = json.loads(z.read("balades.geojson"))["features"][0]
        self.assertEqual(bal["geometry"]["type"], "LineString")
        self.assertNotIn("coords", bal["properties"])
        ics = z.read("evenements.ics").decode()
        self.assertIn("SUMMARY:Concert", ics)
        self.assertIn("DTSTART;TZID=Europe/Paris:20261220T200000", ics)


if __name__ == "__main__":
    unittest.main(verbosity=1)
