#!/usr/bin/env python3
"""Espaces insécables des pages HTML fixes : jamais de « ? » ou de « : » seul en début de ligne.

Usage : python3 -I scripts/typographie.py [--corriger] <page.html> [...]
Code 1 s'il reste une espace ordinaire devant ? ! : ; » % € ou après «. Les textes de l'application sont traités
à l'affichage (src/typographie.ts). Commentaires, scripts, styles, code et champs de saisie sont ignorés.
"""
import re
import sys

IGNORE = re.compile(r'<!--.*?-->|<(script|style|textarea|pre|code|title)\b.*?</\1\s*>|<[^>]*>', re.S | re.I)
FAUTE = re.compile(r'\s+(?=[?!:;»%€])|(?<=«)\s+')


def corriger(html):
    fautes, sortie, fin = [], [], 0

    def texte(debut, stop):
        def rempl(m):
            if m.group() == '\u00a0':
                return m.group()
            pos = debut + m.start()
            fautes.append((html.count('\n', 0, pos) + 1, ' '.join(html[max(0, pos - 30):pos + 5].split())))
            return '&nbsp;'
        sortie.append(FAUTE.sub(rempl, html[debut:stop]))

    for m in IGNORE.finditer(html):
        texte(fin, m.start())
        sortie.append(m.group())
        fin = m.end()
    texte(fin, len(html))
    return ''.join(sortie), fautes


def main():
    ecrire = '--corriger' in sys.argv
    reste = 0
    for f in [a for a in sys.argv[1:] if not a.startswith('--')]:
        with open(f, encoding='utf-8') as fh:
            html = fh.read()
        neuf, fautes = corriger(html)
        if ecrire and fautes:
            with open(f, 'w', encoding='utf-8') as fh:
                fh.write(neuf)
            print(f'{f} : {len(fautes)} espace(s) corrigée(s)')
        elif fautes:
            reste += len(fautes)
            for ligne, extrait in fautes:
                print(f'{f}:{ligne} : espace insécable manquante « {extrait} »')
    if reste:
        sys.exit(1)
    print('Typographie des pages : ok')


if __name__ == '__main__':
    main()
