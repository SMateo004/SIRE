"""Arma pr/piloto: historia lineal desde origin/main con un commit por paso de integracion/piloto.

Cada commit nuevo lleva exactamente el árbol de su paso (first-parent). El commit «wip» se pliega en
el siguiente. Un merge se vuelve un solo commit con la lista de lo que integró. No toca
integracion/piloto: solo crea objetos y la rama pr/piloto. Uso: python build_pr_branch.py <repo>
"""
import os
import re
import subprocess
import sys
import tempfile

repo = sys.argv[1]
BASE = 'origin/main'
SOURCE = 'integracion/piloto'
TARGET = 'pr/piloto'
COAUTHOR = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>'


def git(*args, env=None, input=None):
    return subprocess.run(['git', '-C', repo, *args], check=True, capture_output=True, text=True,
                          encoding='utf-8', env=env, input=input).stdout


def trailer(message, key_value):
    return git('interpret-trailers', '--trailer', key_value, input=message)


steps = git('log', '--first-parent', '--reverse', '--format=%H', f'{BASE}..{SOURCE}').split()
parent = git('rev-parse', BASE).strip()
folded = []
for sha in steps:
    parents = git('show', '-s', '--format=%P', sha).split()
    subject = git('show', '-s', '--format=%s', sha).strip()
    if subject.startswith('wip:'):
        folded.append(sha)
        continue
    env = dict(os.environ)
    if len(parents) == 2:
        merged = git('log', '--reverse', '--no-merges', '--format=- %s', f'{parents[0]}..{parents[1]}')
        body = git('show', '-s', '--format=%b', sha).strip()
        lines = [l for l in body.splitlines() if not l.startswith('Co-Authored-By:')]
        # En la historia lineal no hay merge: «merge: X en Y» pasa a «integra X».
        subject = re.sub(r'^[Mm]erge:? (.+?) en [\w/.-]+$', r'integra \1', subject)
        message = subject + '\n\n' + ('\n'.join(lines).strip() + '\n\n' if ''.join(lines).strip() else '')
        message += 'Integra estos commits de la rama:\n' + merged + '\n'
        message = trailer(message, COAUTHOR)
    else:
        message = git('show', '-s', '--format=%B', sha)
        for key, fmt in (('NAME', '%an'), ('EMAIL', '%ae'), ('DATE', '%aI')):
            env[f'GIT_AUTHOR_{key}'] = git('show', '-s', f'--format={fmt}', sha).strip()
    for wip in folded:
        message = trailer(message, f'Incluye-wip: {wip}')
    folded = []
    message = trailer(message, f'Commit-original: {sha}')
    with tempfile.NamedTemporaryFile('w', delete=False, encoding='utf-8', suffix='.txt') as f:
        f.write(message)
        path = f.name
    tree = git('rev-parse', f'{sha}^{{tree}}').strip()
    parent = git('commit-tree', tree, '-p', parent, '-F', path, env=env).strip()
    os.unlink(path)

assert not folded, 'quedó un wip sin plegar'
final_tree = git('rev-parse', f'{parent}^{{tree}}').strip()
source_tree = git('rev-parse', f'{SOURCE}^{{tree}}').strip()
assert final_tree == source_tree, (final_tree, source_tree)
git('branch', '-f', TARGET, parent)
count = git('rev-list', '--count', f'{BASE}..{TARGET}').strip()
print(f'{TARGET} = {parent[:7]}: {count} commits sobre {BASE}; árbol igual a {SOURCE} ({source_tree[:7]})')
