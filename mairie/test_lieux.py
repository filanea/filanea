#!/usr/bin/env python3
"""Tests des corrections de lieux de l'espace mairie (npm run test:mairie) : champs gardés, déplacement, photos, publication.

Sans réseau : base et dossier de publication temporaires, registre des communes du dépôt (pipeline/encarts.json).
Usage : python3 -I mairie/test_lieux.py
"""
import importlib.util
import json
import os
import tempfile
import time
import unittest

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("ESPACE_DIR", tempfile.mkdtemp(prefix="espace-test-"))
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

ORIGINE = {"cle": "Mairie|46.27000|6.10000", "nom": "Mairie", "cat": "services", "lat": 46.27, "lon": 6.1, "horaires": "Mo-Fr 08:30-12:00", "tel": "", "web": ""}
PHOTOS = tempfile.mkdtemp(prefix="photos-test-")


def corr(**plus):
    d = {k: ORIGINE[k] for k in ("nom", "cat", "lat", "lon", "horaires", "tel", "web")}
    d.update(plus)
    return d


def jpeg(largeur=800, hauteur=600, exif=True):
    seg = lambda m, data: b"\xff" + bytes([m]) + (len(data) + 2).to_bytes(2, "big") + data  # noqa: E731
    sof = b"\x08" + hauteur.to_bytes(2, "big") + largeur.to_bytes(2, "big") + b"\x03\x01\x22\x00\x02\x11\x01\x03\x11\x01"
    return (b"\xff\xd8" + seg(0xE0, b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00")
            + (seg(0xE1, b"Exif\x00\x00GPS 46.27 6.10") if exif else b"") + seg(0xFE, b"commentaire")
            + seg(0xC0, sof) + seg(0xDA, b"\x03\x01\x00\x02\x11\x03\x11\x00\x3f\x00") + b"\x12\x34\x56" + b"\xff\xd9")


class Correction(unittest.TestCase):
    def test_seuls_les_champs_changes(self):
        v = S.valider_correction(corr(horaires="Mo-Fr 08:30-12:00; Sa 09:00-12:00", tel="04 50 40 00 00"), ORIGINE, PHOTOS)
        self.assertEqual(set(v), {"horaires", "tel"})  # nom, catégorie, position inchangés : pas recopiés
        self.assertEqual(S.valider_correction(corr(), ORIGINE, PHOTOS), {})

    def test_deplacement(self):
        v = S.valider_correction(corr(lat=46.2705, lon=6.1003), ORIGINE, PHOTOS)
        self.assertEqual((v["lat"], v["lon"]), (46.2705, 6.1003))
        self.assertNotIn("lat", S.valider_correction(corr(lat=46.270005), ORIGINE, PHOTOS))  # moins de 2 m : rien
        with self.assertRaises(S.Refus) as e:
            S.valider_correction(corr(lat=46.29), ORIGINE, PHOTOS)  # plus de 2 km
        self.assertIn("1,5 km", str(e.exception))

    def test_refus(self):
        for d, morceau in ((corr(cat="bar"), "catégorie"), (corr(nom=""), "nom"), (corr(web="http://x.fr"), "https"),
                           (corr(description="x" * 301), "description"), (corr(photo="../../etc.jpg"), "photo")):
            with self.assertRaises(S.Refus) as e:
                S.valider_correction(d, ORIGINE, PHOTOS)
            self.assertIn(morceau, str(e.exception))


class Photo(unittest.TestCase):
    def test_metadonnees_retirees(self):
        b = jpeg()
        self.assertIn(b"GPS", b)
        propre = S.jpeg_nettoye(b)
        self.assertNotIn(b"GPS", propre)
        self.assertNotIn(b"commentaire", propre)
        self.assertTrue(propre.startswith(b"\xff\xd8\xff\xe0") and propre.endswith(b"\xff\xd9"))
        self.assertIn(b"\x12\x34\x56", propre)  # données de l'image intactes

    def test_refus(self):
        for b, morceau in ((b"\x89PNG....", "JPEG"), (jpeg(100, 80), "trop petite"), (jpeg(4000, 3000), "trop grande"), (jpeg()[:40], "incomplète")):
            with self.assertRaises(S.Refus) as e:
                S.jpeg_nettoye(b)
            self.assertIn(morceau, str(e.exception))


class Publication(unittest.TestCase):
    def test_corrections_publiees(self):
        S.init_db()
        e = next(x for x in S.communes().values() if x["territoire"] == "paysdegex")
        dossier = os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", "photos")
        os.makedirs(dossier, exist_ok=True)
        for nom in ("aaaaaaaaaaaaaaaa.jpg", "bbbbbbbbbbbbbbbb.jpg", "cccccccccccccccc.jpg"):
            with open(os.path.join(dossier, nom), "wb") as fh:
                fh.write(b"x")
        vieux = time.time() - 7200
        os.utime(os.path.join(dossier, "bbbbbbbbbbbbbbbb.jpg"), (vieux, vieux))
        with S.db() as c:
            c.execute("DELETE FROM corrections")
            c.execute("INSERT INTO corrections VALUES (?,?,?,?,?)", (e["slug"], ORIGINE["cle"], json.dumps(
                {"horaires": "Mo-Fr 08:30-12:00", "photo": "aaaaaaaaaaaaaaaa.jpg", "photo_droits": {"email": "a@b"}, "photo_credit": "Mairie"}), "", "a@b"))
        S.publier("paysdegex")
        with open(os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", "lieux.json"), encoding="utf-8") as fh:
            c = json.load(fh)["corrections"]
        self.assertEqual(len(c), 1)
        self.assertEqual((c[0]["cle"], c[0]["commune"], c[0]["photo"]), (ORIGINE["cle"], e["slug"], "aaaaaaaaaaaaaaaa.jpg"))
        self.assertNotIn("photo_droits", c[0])  # qui a confirmé les droits : reste dans la base
        # photo plus utilisée et ancienne : retirée ; photo récente (fiche pas encore enregistrée) : gardée
        self.assertEqual(sorted(os.listdir(dossier)), ["aaaaaaaaaaaaaaaa.jpg", "cccccccccccccccc.jpg"])



class LieuAjoute(unittest.TestCase):
    def test_description_et_photo(self):
        e = next(x for x in S.communes().values() if x["territoire"] == "paysdegex")
        ctx = S.contexte(e["slug"])
        with open(os.path.join(PHOTOS, "dddddddddddddddd.jpg"), "wb") as fh:
            fh.write(b"x")
        d = {"nom": "Marché", "cat": "commerces", "lat": ctx["osm"][0]["lat"], "lon": ctx["osm"][0]["lon"], "description": "Sous la halle.", "photo": "dddddddddddddddd.jpg"}
        doc = S.valider_lieu(d, ctx, PHOTOS)
        self.assertEqual((doc["description"], doc["photo"]), ("Sous la halle.", "dddddddddddddddd.jpg"))
        with self.assertRaises(S.Refus) as r:  # nouvelle photo : droits à confirmer
            S.droits_photo(dict(doc), d, {}, "a@b", "2026-12-07", "Ornex")
        self.assertIn("droit", str(r.exception))
        S.droits_photo(doc, dict(d, photo_droits=True), {}, "a@b", "2026-12-07", "Ornex")
        self.assertEqual((doc["photo_droits"]["email"], doc["photo_credit"]), ("a@b", "Mairie d’Ornex"))
        # photo inchangée à la modification suivante : la confirmation d'origine est gardée, sans recocher la case
        doc2 = S.valider_lieu(d, ctx, PHOTOS)
        S.droits_photo(doc2, d, doc, "c@d", "2026-12-08", "Ornex")
        self.assertEqual(doc2["photo_droits"]["email"], "a@b")

    def test_salle_a_louer(self):
        # salle louée par la commune : capacité, tarifs, règlement et réservation (liens https), tous facultatifs
        e = next(x for x in S.communes().values() if x["territoire"] == "paysdegex")
        ctx = S.contexte(e["slug"])
        d = {"nom": "Salle des fêtes", "cat": "loisirs", "lat": ctx["osm"][0]["lat"], "lon": ctx["osm"][0]["lon"]}
        doc = S.valider_lieu(d, ctx, PHOTOS)
        self.assertEqual((doc["capacite"], doc["tarifs"], doc["reglement"], doc["reservation"]), (0, "", "", ""))
        doc = S.valider_lieu(dict(d, capacite="120", tarifs="Habitants : 150 € le week-end", reglement="https://exemple.fr/reglement.pdf",
                                  reservation="https://exemple.fr/reserver"), ctx, PHOTOS)
        self.assertEqual((doc["capacite"], doc["reservation"]), (120, "https://exemple.fr/reserver"))
        for mauvais, morceau in (({"capacite": "beaucoup"}, "nombre"), ({"capacite": "0"}, "entre"), ({"reservation": "exemple.fr"}, "https")):
            with self.assertRaises(S.Refus) as r:
                S.valider_lieu(dict(d, **mauvais), ctx, PHOTOS)
            self.assertIn(morceau, str(r.exception))
        # fiche OpenStreetMap corrigée : seuls les champs de salle remplis sont gardés
        corr = S.valider_correction(dict(ORIGINE, nom=ORIGINE["nom"], capacite=80, tarifs="Gratuit pour les associations"), ORIGINE, PHOTOS)
        self.assertEqual(corr, {"a_louer": True, "capacite": 80, "tarifs": "Gratuit pour les associations"})

    def test_salle_case_et_equipements(self):
        # la case seule suffit pour la liste des salles ; équipements d'une liste fermée, rangés dans son ordre
        e = next(x for x in S.communes().values() if x["territoire"] == "paysdegex")
        ctx = S.contexte(e["slug"])
        d = {"nom": "Salle polyvalente", "cat": "loisirs", "lat": ctx["osm"][0]["lat"], "lon": ctx["osm"][0]["lon"]}
        self.assertFalse(S.valider_lieu(d, ctx, PHOTOS)["a_louer"])
        doc = S.valider_lieu(dict(d, a_louer=True), ctx, PHOTOS)
        self.assertEqual((doc["a_louer"], doc["capacite"], doc["equipements"]), (True, 0, []))
        doc = S.valider_lieu(dict(d, a_louer=True, equipements=["sono", "fauteuil", "cuisine"]), ctx, PHOTOS)
        self.assertEqual(doc["equipements"], ["fauteuil", "cuisine", "sono"])
        with self.assertRaises(S.Refus):
            S.valider_lieu(dict(d, a_louer=True, equipements=["piscine"]), ctx, PHOTOS)
        with self.assertRaises(S.Refus):
            S.valider_lieu(dict(d, a_louer=True, equipements="sono"), ctx, PHOTOS)
        # case décochée : ce qui reste dans les champs (cachés) n'est pas gardé
        doc = S.valider_lieu(dict(d, a_louer=False, capacite="120", equipements=["sono"], tarifs="150 €"), ctx, PHOTOS)
        self.assertEqual((doc["a_louer"], doc["capacite"], doc["tarifs"], doc["equipements"]), (False, 0, "", []))
        # correction d'une fiche OpenStreetMap : la case et les équipements font partie des champs corrigés
        corr = S.valider_correction(dict(ORIGINE, a_louer=True, equipements=["parking"]), ORIGINE, PHOTOS)
        self.assertEqual(corr, {"a_louer": True, "equipements": ["parking"]})

    def test_couches_pratiques(self):
        # défibrillateur, toilettes, parking… : la mairie ajoute et corrige ces éléments comme les autres lieux
        e = next(x for x in S.communes().values() if x["territoire"] == "paysdegex")
        ctx = S.contexte(e["slug"])
        for cat in ("defibrillateurs", "toilettes", "parkings", "velos", "recharge", "jeux", "apport"):
            d = {"nom": "Défibrillateur, salle des fêtes", "cat": cat, "lat": ctx["osm"][0]["lat"], "lon": ctx["osm"][0]["lon"]}
            self.assertEqual(S.valider_lieu(d, ctx, PHOTOS)["cat"], cat)
            self.assertEqual(S.valider_correction(corr(cat=cat), ORIGINE, PHOTOS), {"cat": cat})



class Nouveau(unittest.TestCase):
    def test_date_du_badge(self):
        J = lambda n: (S.today() + S.dt.timedelta(days=n)).isoformat()
        self.assertEqual(S.date_nouveau({}), "")
        self.assertEqual(S.date_nouveau({"nouveau_jusqu": J(90)}), J(90))
        for mauvais in (J(-1), J(367), "demain"):
            with self.assertRaises(S.Refus):
                S.date_nouveau({"nouveau_jusqu": mauvais})

    def test_correction_seule(self):
        # un lieu OpenStreetMap seulement signalé « nouveau » : la correction ne garde que cette date
        J90 = (S.today() + S.dt.timedelta(days=90)).isoformat()
        self.assertEqual(S.valider_correction(corr(nouveau_jusqu=J90), ORIGINE, PHOTOS), {"nouveau_jusqu": J90})
        self.assertEqual(S.valider_correction(corr(nouveau_jusqu=""), ORIGINE, PHOTOS), {})


def png(largeur=120, hauteur=80, texte=True):
    import struct, zlib
    ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)  # noqa: E731
    ihdr = struct.pack(">IIBBBBB", largeur, hauteur, 8, 6, 0, 0, 0)
    img = zlib.compress(b"".join(b"\x00" + b"\x00\x00\x00\x00" * largeur for _ in range(hauteur)))
    return (b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", ihdr) + (ch(b"tEXt", b"Author\x00Jean Dupont") + ch(b"eXIf", b"GPS") if texte else b"")
            + ch(b"IDAT", img) + ch(b"IEND", b""))


class Identite(unittest.TestCase):
    def test_logo_nettoye(self):
        propre = S.png_nettoye(png())
        self.assertNotIn(b"Dupont", propre)
        self.assertNotIn(b"eXIf", propre)
        self.assertEqual(propre, png(texte=False))
        for mauvais in (b"GIF89a" + b"x" * 40, png(16, 16), png(2000, 100), png()[:-20]):
            with self.assertRaises(S.Refus):
                S.png_nettoye(mauvais)

    def test_validation_et_publication(self):
        S.init_db()
        e = next(x for x in S.communes().values() if x["territoire"] == "paysdegex")
        logos = os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", "logos")
        os.makedirs(logos, exist_ok=True)
        with open(os.path.join(logos, "eeeeeeeeeeeeeeee.png"), "wb") as fh:
            fh.write(b"x")
        doc = S.valider_identite({"couleur": "#1A7F3C", "logo": "eeeeeeeeeeeeeeee.png", "nom": "Ville d’Essai"}, logos)
        self.assertEqual(doc, {"nom": "Ville d’Essai", "couleur": "#1a7f3c", "logo": "eeeeeeeeeeeeeeee.png", "carte": {}, "icones": {}, "accueil": {}})
        carte = S.valider_identite({"carte": {"fond": "velo", "ambiance": "nature", "couches": ["parcours", "lieux", "lieux"]}}, logos)["carte"]
        self.assertEqual(carte, {"fond": "velo", "ambiance": "nature", "couches": ["lieux", "parcours"]})
        icones = S.valider_identite({"icones": {"forme": "carre", "cats": {"sante": {"couleur": "#AA0000", "picto": "coeur"}, "services": {"picto": ""}}}}, logos)["icones"]
        self.assertEqual(icones, {"forme": "carre", "cats": {"sante": {"couleur": "#aa0000", "picto": "coeur"}}})
        self.assertEqual(S.valider_identite({"icones": {"forme": "rond", "cats": {}}}, logos)["icones"], {})
        accueil = lambda **a: S.valider_identite({"accueil": a}, logos)["accueil"]
        self.assertEqual(accueil(texte="  Bienvenue sur la carte\n de la commune !  "), {"texte": "Bienvenue sur la carte de la commune !"})
        self.assertEqual(accueil(texte="Marché de Noël samedi", lien="https://exemple.fr/noel"),
                         {"texte": "Marché de Noël samedi", "lien": "https://exemple.fr/noel", "intitule": "En savoir plus"})
        self.assertEqual(accueil(texte="Bienvenue", lien="https://exemple.fr", intitule="Le programme"), {"texte": "Bienvenue", "lien": "https://exemple.fr", "intitule": "Le programme"})
        self.assertEqual(accueil(texte="", lien="", intitule=""), {})
        self.assertEqual(accueil(texte="x" * S.ACCUEIL_MAX)["texte"], "x" * S.ACCUEIL_MAX)
        for mauvais in ({"texte": "x" * (S.ACCUEIL_MAX + 1)}, {"texte": "Bienvenue <b>à tous</b>"}, {"texte": "<script>alert(1)</script>"},
                        {"texte": "Bienvenue", "lien": "http://exemple.fr"}, {"texte": "Bienvenue", "lien": "javascript:alert(1)"},
                        {"texte": "Bienvenue", "lien": "https://exemple.fr", "intitule": "<i>voir</i>"}, {"texte": "Bienvenue", "lien": "https://exemple.fr", "intitule": "x" * 41},
                        {"texte": "Bienvenue", "intitule": "Voir"}, {"lien": "https://exemple.fr"}):
            with self.assertRaises(S.Refus, msg=str(mauvais)):
                accueil(**mauvais)
        with self.assertRaises(S.Refus):
            S.valider_identite({"accueil": "Bienvenue"}, logos)
        for mauvais in ({"couleur": "red"}, {"couleur": "#12345"}, {"logo": "../x.png"}, {"logo": "ffffffffffffffff.png"}, {"nom": "x" * 61},
                        {"carte": {"fond": "nuit", "ambiance": "sobre", "couches": []}}, {"carte": {"fond": "plan", "ambiance": "sobre", "couches": ["<script>"]}},
                        {"icones": {"forme": "etoile"}}, {"icones": {"forme": "rond", "cats": {"bar": {"picto": "coeur"}}}},
                        {"icones": {"forme": "rond", "cats": {"sante": {"couleur": "rouge"}}}}, {"icones": {"forme": "rond", "cats": {"sante": {"picto": "<b>"}}}}):
            with self.assertRaises(S.Refus):
                S.valider_identite(mauvais, logos)
        with S.db() as c:
            c.execute("DELETE FROM identites")
            c.execute("INSERT INTO identites VALUES (?,?,?,?)", (e["slug"], json.dumps(dict(doc, nom="")), "", "a@b"))
        S.publier("paysdegex")
        with open(os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", "identites.json"), encoding="utf-8") as fh:
            pub = json.load(fh)["communes"]
        insee = {"insee": S.insee_des_communes()[e["slug"]]} if S.insee_des_communes().get(e["slug"]) else {}
        self.assertEqual(pub, [{"commune": e["slug"], "commune_nom": e["nom"], **insee, "couleur": "#1a7f3c", "logo": "eeeeeeeeeeeeeeee.png"}])  # carte et message vides : non publiés
        with S.db() as c:
            c.execute("UPDATE identites SET data=? WHERE commune=?", (json.dumps(dict(doc, accueil={"texte": "Bienvenue"})), e["slug"]))
        S.publier("paysdegex")
        with open(os.path.join(os.environ["CONTENUS_DIR"], "paysdegex", "identites.json"), encoding="utf-8") as fh:
            self.assertEqual(json.load(fh)["communes"][0]["accueil"], {"texte": "Bienvenue"})


class Resume(unittest.TestCase):
    def test_lieux_a_revoir_et_changements(self):
        S.init_db()
        e = next(x for x in S.communes().values() if x["territoire"] == "paysdegex")
        connu = S.contexte(e["slug"])["osm"][0]["cle"]
        with S.db() as c:
            c.execute("DELETE FROM corrections")
            c.execute("DELETE FROM journal")
            c.execute("INSERT INTO corrections VALUES (?,?,?,?,?)", (e["slug"], connu, "{}", "", "a@b"))
            c.execute("INSERT INTO corrections VALUES (?,?,?,?,?)", (e["slug"], "Lieu fermé|46.00000|6.00000", "{}", "", "a@b"))
            S.journal(c, "a@b", "lieu OSM corrigé", f"{e['slug']} Lieu fermé|46.00000|6.00000 nom,photo")
            S.journal(c, "a@b", "message publié", f"{e['slug']} x")  # pas un lieu : absent du résumé
        r = S.resume_lieux()
        self.assertIn(f"- {e['nom']} : Lieu fermé", r)
        self.assertNotIn(connu.split("|")[0] + "\n", r)
        self.assertIn("lieu OSM corrigé · Lieu fermé (nom, photo) (a@b)", r)
        self.assertNotIn("message publié", r)
        with S.db() as c:
            c.execute("DELETE FROM corrections")
            c.execute("DELETE FROM journal")
        self.assertEqual(S.resume_lieux(), "")  # rien à signaler : pas d'e-mail


if __name__ == "__main__":
    unittest.main(verbosity=2)
