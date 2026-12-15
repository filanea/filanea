#!/usr/bin/env python3
"""Tests des notifications (Web Push) : signature VAPID, services acceptés, abonnements, abonnés visés par un message,
limite par jour et envoi unique d'un message.

Sans réseau : base et dossier de publication temporaires ; aucune poussée n'est réellement envoyée.
Usage : python3 -I mairie/test_notif.py
"""
import datetime as dt
import importlib.util
import json
import os
import subprocess
import tempfile
import unittest

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("ESPACE_DIR", tempfile.mkdtemp(prefix="espace-test-"))
os.environ.setdefault("CONTENUS_DIR", tempfile.mkdtemp(prefix="contenus-test-"))
spec = importlib.util.spec_from_file_location("serveur", os.path.join(ICI, "serveur.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

J = lambda n: (S.today() + dt.timedelta(days=n)).isoformat()
FCM = "https://fcm.googleapis.com/fcm/send/abc"


def b64d(x):
    import base64
    return base64.urlsafe_b64decode(x + "=" * (-len(x) % 4))


def der(brut):
    """r‖s → DER, pour vérifier la signature avec openssl."""
    def entier(v):
        v = v.lstrip(b"\0") or b"\0"
        if v[0] & 0x80:
            v = b"\0" + v
        return b"\x02" + bytes([len(v)]) + v
    corps = entier(brut[:32]) + entier(brut[32:])
    return b"\x30" + bytes([len(corps)]) + corps


class Vapid(unittest.TestCase):
    def test_jeton_signe_et_verifiable(self):
        entete = S.jeton_vapid("https://fcm.googleapis.com")
        self.assertTrue(entete.startswith("vapid t="))
        jeton, cle = entete[8:].split(", k=")
        self.assertEqual(len(b64d(cle)), 65)
        tete, corps, sig = jeton.split(".")
        self.assertEqual(json.loads(b64d(tete)), {"typ": "JWT", "alg": "ES256"})
        c = json.loads(b64d(corps))
        self.assertEqual(c["aud"], "https://fcm.googleapis.com")
        self.assertTrue(c["sub"].startswith("mailto:"))
        self.assertLessEqual(c["exp"], S.time.time() + 24 * 3600)  # au plus 24 h (règle des services de poussée)
        brut = b64d(sig)
        self.assertEqual(len(brut), 64)
        with tempfile.TemporaryDirectory() as d:
            pub, sigf = os.path.join(d, "pub.pem"), os.path.join(d, "sig.der")
            subprocess.run(["openssl", "ec", "-in", S.vapid_cle()[0], "-pubout", "-out", pub], check=True, capture_output=True)
            with open(sigf, "wb") as f:
                f.write(der(brut))
            r = subprocess.run(["openssl", "dgst", "-sha256", "-verify", pub, "-signature", sigf], input=f"{tete}.{corps}".encode(), capture_output=True)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_jeton_garde_par_service(self):
        self.assertEqual(S.jeton_vapid("https://web.push.apple.com"), S.jeton_vapid("https://web.push.apple.com"))
        self.assertNotEqual(S.jeton_vapid("https://web.push.apple.com"), S.jeton_vapid("https://fcm.googleapis.com"))

    def test_der_vers_brut(self):
        r, s = b"\x00" + b"\x81" * 32, b"\x05" * 20  # entier précédé d'un zéro, entier court
        sig = b"\x30" + bytes([4 + len(r) + len(s)]) + b"\x02" + bytes([len(r)]) + r + b"\x02" + bytes([len(s)]) + s
        self.assertEqual(S.der_vers_brut(sig), b"\x81" * 32 + b"\0" * 12 + b"\x05" * 20)
        with self.assertRaises(ValueError):
            S.der_vers_brut(b"\x02\x01\x01")


class Services(unittest.TestCase):
    def test_services_connus(self):
        for u in (FCM, "https://web.push.apple.com/QGx", "https://updates.push.services.mozilla.com/wpush/v2/x",
                  "https://wns2-par02p.notify.windows.com/w/?token=x"):
            self.assertTrue(S.service_accepte(u), u)

    def test_autres_adresses_refusees(self):
        for u in ("http://fcm.googleapis.com/x", "https://fcm.googleapis.com.exemple.fr/x", "https://exemple.fr/push.apple.com",
                  "https://localhost/x", "https://127.0.0.1/x", "https://fcm.googleapis.com:8443/x", "https://a@fcm.googleapis.com/x",
                  "https://push.apple.com.exemple.fr/x", "file:///etc/passwd"):
            self.assertFalse(S.service_accepte(u), u)


def abo(**plus):
    d = {"endpoint": FCM, "territoire": "paysdegex", "commune": "01288", "alertes": True, "perturbations": True, "lignes": ["33"], "arrets": ["Mairie"]}
    d.update(plus)
    return d


class Abonnements(unittest.TestCase):
    def test_valide(self):
        v = S.valider_abonnement(abo(lignes=["33", 4, ""]))
        self.assertEqual(v["lignes"], ["33"])
        self.assertTrue(v["alertes"])

    def test_refus(self):
        for d in (abo(endpoint="https://exemple.fr/x"), abo(territoire="inconnu"), abo(territoire="../etc"), abo(commune="Ornex"),
                  abo(alertes=False, lignes=[], arrets=[]), abo(commune="", perturbations=False)):
            with self.assertRaises(S.Refus, msg=d):
                S.valider_abonnement(d)

    def test_alertes_sans_commune_ignorees(self):
        self.assertFalse(S.valider_abonnement(abo(commune=""))["alertes"])


class Destinataires(unittest.TestCase):
    """Qui reçoit quoi : la règle est la même que celle du service worker (public/sw.js)."""

    def setUp(self):
        S.init_db()
        codes = S.insee_des_communes()
        self.slug, self.insee = next((s, codes[s]) for s, e in S.communes().items() if e["territoire"] == "paysdegex" and codes[s])
        autre = next(c for s, c in codes.items() if c and c != self.insee)
        with S.db() as c:
            c.execute("DELETE FROM abonnements")
            c.execute("DELETE FROM envois")
            for nom, commune, alertes, pert, lignes, arrets in (
                    ("habitant", self.insee, 1, 0, [], []),
                    ("usager-33", autre, 0, 1, ["33"], []),
                    ("usager-arret", "", 0, 1, [], ["Mairie"]),
                    ("voisin", autre, 1, 1, ["12"], [])):
                c.execute("INSERT INTO abonnements VALUES (?,?,?,?,?,?,?,?,?)", (f"{FCM}/{nom}", "paysdegex", commune, alertes, pert,
                                                                                json.dumps(lignes), json.dumps(arrets), "", ""))

    def qui(self, **m):
        d = {"gravite": "alerte", "lignes": [], "arrets": []} | m
        return sorted(e.rsplit("/", 1)[1] for e in S.abonnes_concernes(self.slug, "paysdegex", d))

    def test_alerte_aux_habitants(self):
        self.assertEqual(self.qui(), ["habitant"])

    def test_perturbation_ciblee_aux_usagers(self):
        self.assertEqual(self.qui(gravite="perturbation", lignes=["33"]), ["usager-33"])
        self.assertEqual(self.qui(gravite="perturbation", arrets=["Mairie"]), ["usager-arret"])
        self.assertEqual(self.qui(gravite="perturbation", lignes=["33"], arrets=["Mairie"]), ["usager-33", "usager-arret"])

    def test_perturbation_generale_aux_habitants(self):
        self.assertEqual(self.qui(gravite="perturbation"), ["habitant"])

    def test_information_jamais(self):
        self.assertEqual(self.qui(gravite="info"), [])

    def test_autre_territoire(self):
        self.assertEqual(S.abonnes_concernes(self.slug, "coqueligo", {"gravite": "alerte", "lignes": [], "arrets": []}), [])

    def test_espaces_de_la_commune(self):
        self.assertIn(self.slug, S.espaces_de_commune("paysdegex", self.insee))
        self.assertEqual(S.espaces_de_commune("paysdegex", ""), [])


class Envoi(unittest.TestCase):
    """Publication d'un message avec « Prévenir les abonnés » : une seule fois, 3 par jour au plus."""

    def setUp(self):
        S.init_db()
        self.slug = next(s for s, e in S.communes().items() if e["territoire"] == "paysdegex")
        self.ctx = S.contexte(self.slug)
        self.envoyes = []
        S.envoyer_notifications = lambda adresses, urgence: self.envoyes.append((adresses, urgence))
        with S.db() as c:
            c.execute("DELETE FROM envois")
            c.execute("DELETE FROM messages")

    def appel(self, methode, corps, ident=None):
        h = S.Handler.__new__(S.Handler)
        h.corps = lambda *a: corps
        rep = {}
        h.envoyer = lambda code, doc, extra=(): rep.update(code=code, doc=doc)
        try:
            h.commune(methode, {"email": "agent@exemple.fr"}, self.slug, "messages", ident, {})
        except S.Refus as e:
            rep.update(code=e.code, doc={"erreur": str(e)})
        return rep

    def msg(self, **plus):
        return {"titre": "Coupure d'eau", "texte": "", "debut": J(0), "fin": J(1), "gravite": "alerte", "lignes": [], "arrets": [], "lien": ""} | plus

    def test_sans_case_rien_ne_part(self):
        self.assertEqual(self.appel("POST", self.msg())["code"], 200)
        S.time.sleep(0.05)
        self.assertEqual(self.envoyes, [])

    def test_une_seule_fois(self):
        r = self.appel("POST", self.msg(notifier=True))
        self.assertEqual(r["code"], 200)
        S.time.sleep(0.05)
        self.assertEqual(len(self.envoyes), 1)
        self.assertEqual(self.envoyes[0][1], "high")
        publie = S.lire_json(os.path.join(S.CONTENUS_DIR, "paysdegex", "messages.json"))["messages"]
        self.assertTrue(next(m for m in publie if m["id"] == r["doc"]["id"])["notifie"])
        # modification du message, case cochée de nouveau : pas de deuxième notification, date d'envoi gardée
        self.assertEqual(self.appel("PUT", self.msg(titre="Coupure d'eau prolongée", notifier=True), r["doc"]["id"])["code"], 200)
        S.time.sleep(0.05)
        self.assertEqual(len(self.envoyes), 1)
        self.assertEqual(S.envois_restants(self.slug), S.NOTIF_PAR_JOUR - 1)

    def test_information_refusee(self):
        self.assertEqual(self.appel("POST", self.msg(gravite="info", notifier=True))["code"], 400)

    def test_limite_par_jour(self):
        for i in range(S.NOTIF_PAR_JOUR):
            self.assertEqual(self.appel("POST", self.msg(titre=f"Alerte {i}", notifier=True))["code"], 200)
        r = self.appel("POST", self.msg(titre="Une de trop", notifier=True))
        self.assertEqual(r["code"], 429)
        with S.db() as c:  # refusé avant d'être enregistré : rien n'est publié
            self.assertEqual(c.execute("SELECT COUNT(*) FROM messages").fetchone()[0], S.NOTIF_PAR_JOUR)
        self.assertEqual(self.appel("POST", self.msg(titre="Sans notification"))["code"], 200)


if __name__ == "__main__":
    unittest.main(verbosity=1)
