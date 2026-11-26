#!/usr/bin/env python3
"""Alerte d'expiration des données publiées (public/data/<territoire>/network.json).

Pour chaque territoire du registre tenants.json, signale :
  - un flux GTFS dont la validité se termine bientôt (après cette date, plus aucun horaire) ;
  - la fin de la fenêtre d'horaires précalculée par le pipeline (window_start + window_days) ;
  - une nouvelle version d'un flux publiée sur data.gouv.fr depuis la dernière construction.

Code de sortie 1 s'il y a au moins une alerte : utilisé par la tâche planifiée GitLab
(.gitlab-ci.yml à la racine du dépôt), dont l'échec déclenche un e-mail de GitLab.

Usage : python3 -I pipeline/check_data.py public/data [--days 21] [--offline]
        python3 -I pipeline/check_data.py <données> --nouveautes   (code 3 si une nouvelle version est publiée,
        0 sinon ; utilisé par deploy/vps/publier.sh pour déclencher une mise à jour sans attendre la semaine).
        Les flux de train sont ignorés : la SNCF republie chaque jour, la mise à jour hebdomadaire suffit.
        python3 -I pipeline/check_data.py <données> --offline --etat fichier.json
        (code 1 seulement pour une alerte nouvelle ou un rappel : 7 jours puis 1 jour avant l'échéance ;
        une alerte déjà signalée au même palier ne refait pas échouer le contrôle)
"""
import argparse
import datetime as dt
import email.utils
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from zoneinfo import ZoneInfo


def head_last_modified(url):
    try:
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "filanea-check/1.0"})
        with urllib.request.urlopen(req, timeout=30) as res:  # suit les redirections de data.gouv.fr
            lm = res.headers.get("Last-Modified")
    except Exception as e:
        # Python installé depuis python.org sans certificats racine (macOS) : repli sur curl
        if "CERTIFICATE_VERIFY_FAILED" not in str(e) or not shutil.which("curl"):
            raise
        out = subprocess.run(["curl", "-fsSIL", "-A", "filanea-check/1.0", url], capture_output=True, text=True, timeout=60, check=True).stdout
        lm = next((l.split(":", 1)[1].strip() for l in reversed(out.splitlines()) if l.lower().startswith("last-modified:")), None)
    return email.utils.parsedate_to_datetime(lm) if lm else None


def palier(left, days):
    """0 : première alerte (seuil --days), 1 : rappel à 7 jours, 2 : rappel la veille."""
    return 2 if left <= 1 else 1 if left <= 7 and days > 7 else 0


def a_signaler(path, keys, days):
    """Met à jour l'état et dit si une alerte est nouvelle ou a franchi un palier de rappel."""
    try:
        with open(path, encoding="utf-8") as fh:
            old = json.load(fh)
    except (OSError, ValueError):
        old = {}
    new = {k: palier(left, days) for k, left in keys}
    nouveau = any(k not in old or p > old[k] for k, p in new.items())
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(new, fh, indent=1)
    os.replace(tmp, path)
    return nouveau


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("datadir")
    ap.add_argument("--days", type=int, default=21, help="seuil d'alerte en jours (défaut 21)")
    ap.add_argument("--offline", action="store_true", help="ne pas interroger data.gouv.fr")
    ap.add_argument("--nouveautes", action="store_true", help="signaler seulement les nouvelles versions publiées (code 3)")
    ap.add_argument("--etat", help="alertes déjà signalées (JSON) : n'échoue que pour une nouvelle alerte ou un rappel")
    args = ap.parse_args()

    today = dt.datetime.now(ZoneInfo("Europe/Paris")).date()
    with open(os.path.join(args.datadir, "tenants.json"), encoding="utf-8") as fh:
        tenants = json.load(fh)

    alerts, lines, news = [], [], []
    # clé stable de chaque alerte (territoire, flux, date d'échéance) → jours restants, pour --etat
    keys = []
    for t in tenants:
        with open(os.path.join(args.datadir, t["id"], "network.json"), encoding="utf-8") as fh:
            net = json.load(fh)
        name = t["name"]
        built = net["generated_at"][:10]
        win_end = dt.date.fromisoformat(net["window_start"]) + dt.timedelta(days=net["window_days"] - 1)
        left = (win_end - today).days
        lines.append(f"\n{name} (données construites le {built})")
        mark = "ALERTE" if left <= args.days else "ok"
        lines.append(f"  [{mark}] horaires précalculés jusqu'au {win_end:%d/%m/%Y} ({left} j)")
        if left <= args.days:
            keys.append((f"{t['id']}/fenetre/{win_end}", left))
            alerts.append(f"{name} : fenêtre d'horaires finie le {win_end:%d/%m/%Y}, relancer « npm run data » et déployer")
        for f in net["feeds"]:
            if args.nouveautes and f.get("kind") == "train":
                continue
            end = dt.date.fromisoformat(f["end"]) if f.get("end") else None
            fleft = (end - today).days if end else None
            newer = None
            if not args.offline and f.get("last_modified"):
                try:
                    remote = head_last_modified(f["url"])
                    known = email.utils.parsedate_to_datetime(f["last_modified"])
                    if remote and remote > known:
                        newer = remote
                except Exception as e:  # réseau indisponible : ne bloque pas le reste du contrôle
                    lines.append(f"    (source {f['id']} injoignable : {e})")
            state = "ALERTE" if (fleft is not None and fleft <= args.days) or newer else "ok"
            txt = f"  [{state}] {f['id']} : valable jusqu'au {end:%d/%m/%Y} ({fleft} j)" if end else f"  [{state}] {f['id']}"
            if newer:
                txt += f" · nouvelle version publiée le {newer:%d/%m/%Y}"
                news.append(f"{name} / {f['id']} : nouvelle version publiée le {newer:%d/%m/%Y}")
            lines.append(txt)
            if fleft is not None and fleft <= args.days:
                keys.append((f"{t['id']}/{f['id']}/{end}", fleft))
                if newer:
                    alerts.append(f"{name} / {f['id']} : expire le {end:%d/%m/%Y}, une nouvelle version est publiée : relancer « npm run data » et déployer")
                else:
                    alerts.append(f"{name} / {f['id']} : expire le {end:%d/%m/%Y}, pas encore de nouvelle version publiée")
            elif newer:
                alerts.append(f"{name} / {f['id']} : nouvelle version publiée le {newer:%d/%m/%Y}, relancer « npm run data » et déployer")

    if args.nouveautes:
        print("\n".join(news) if news else "Aucune nouvelle version publiée.")
        sys.exit(3 if news else 0)

    print(f"Contrôle des données Filanea — {today:%d/%m/%Y} (seuil {args.days} jours)")
    print("\n".join(lines))
    if alerts:
        print(f"\n{len(alerts)} alerte(s) :")
        for a in alerts:
            print(f"  - {a}")
        if args.etat and not a_signaler(args.etat, keys, args.days) and len(keys) == len(alerts):
            print("\nAlertes déjà signalées : prochain rappel 7 jours puis 1 jour avant l'échéance.")
            return
        sys.exit(1)
    if args.etat:
        a_signaler(args.etat, [], args.days)  # plus d'alerte : l'état repart de zéro
    print("\nAucune alerte.")


if __name__ == "__main__":
    main()
