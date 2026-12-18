#!/usr/bin/env python3
"""Copie cohérente de la base de l'espace mairie, juste avant la sauvegarde nocturne du VPS (restic, 4 h 00, chiffrée,
envoyée hors du serveur ; 30 jours, 12 semaines, 12 mois). Cette sauvegarde emporte déjà tout
/srv/sites, mais une base SQLite copiée pendant une écriture peut être inutilisable : on en fait donc ici une copie par
l'API de sauvegarde de SQLite, vérifiée, dans /srv/backups/maillage (aussi sauvegardé). L'historique est celui de restic.

Restaurer : voir EXPLOITATION.md (« Sauvegarde de l'espace mairie »).
Réglages : ESPACE_DB (base), SORTIE (dossier de la copie). Bibliothèque standard seule : python3 -I.
"""
import os
import sqlite3
import sys

BASE = os.environ.get("ESPACE_DB", "/srv/sites/maillage/espace/espace.db")
SORTIE = os.environ.get("SORTIE", "/srv/backups/maillage")


def main():
    os.makedirs(SORTIE, mode=0o700, exist_ok=True)
    cible = os.path.join(SORTIE, "espace.db")
    tmp = cible + ".tmp"
    if os.path.exists(tmp):
        os.remove(tmp)
    try:
        source = sqlite3.connect(f"file:{BASE}?mode=ro", uri=True, timeout=30)
        copie = sqlite3.connect(tmp)
        with copie:
            source.backup(copie)  # copie page par page, cohérente même si le service écrit en même temps
        source.close()
        etat = copie.execute("PRAGMA integrity_check").fetchone()[0]
        tables = copie.execute("SELECT count(*) FROM sqlite_master WHERE type='table'").fetchone()[0]
        copie.close()
    except sqlite3.Error as e:
        if os.path.exists(tmp):
            os.remove(tmp)
        sys.exit(f"copie impossible : {e} (la copie précédente est gardée)")
    if etat != "ok" or not tables:
        os.remove(tmp)
        sys.exit(f"copie refusée : intégrité « {etat} », {tables} table(s)")
    os.chmod(tmp, 0o600)
    os.replace(tmp, cible)
    print(f"Base de l'espace mairie copiée ({os.path.getsize(cible) // 1024} Ko, {tables} tables, intégrité ok)")


if __name__ == "__main__":
    main()
