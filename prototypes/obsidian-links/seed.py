"""Disposable fixture only: refuses to replace an existing vault."""
from pathlib import Path
import json

root = Path('/tmp/os-obsidian-link-probe/vault')
assert (root / 'Probe.md').read_text().startswith('# PROTOTYPE')
assert not (root / 'A').exists(), 'Use a fresh disposable vault'
files = {
    'A/Source.md': '# Local\n\nLocal paragraph. ^local\n',
    'A/Sub/Source.md': '# Nested source\n',
    'B/Source.md': '# Other source\n',
    'RootSource.md': '# Root source\n',
    'A/Target.md': '# Title\n\n## Hello, World!\n\nFirst. ^block-id\n\n## Repeat\n\nFirst repeat.\n\n## Parent\n\n### Child\n\nNested.\n\n## Other\n\n### Child\n\nOther nested.\n\n## Repeat\n\nSecond repeat.\n\nDuplicate block. ^block-id\n\n## Café\n\nUnicode heading.\n',
    'A/Unique.md': '---\naliases: [AliasOnly, Collision]\n---\n\n# Unique\n',
    'B/Collision.md': '# Actual filename beats alias?\n',
    'A/MixedCase.md': '# Mixed case\n',
    'A/Café.md': '# NFC\n',
    'A/Space Note.md': '# Space\n',
    'Assets/image.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>\n',
    'Assets/file.xyz': 'synthetic unsupported format\n',
    'Moves/Target.md': '# Heading\n\nParagraph. ^block\n',
    'Moves/Sub/Inside.md': '[[../Target]]\n[relative](../Target.md)\n[[A/Unique]]\n',
    'Moves/Source.md': '---\ntopics: ["[[Moves/Target]]"]\n---\n\n[[Moves/Target]]\n[[Moves/Target#Heading|display]]\n![[Moves/Target#^block]]\n[markdown](Target.md#Heading)\n![image](../Assets/image.svg)\n![[Assets/image.svg|20]]\n[[Assets/file.xyz]]\n',
    'External/Target.md': '# External target\n',
    'External/Source.md': '---\ntopics: ["[[External/Target]]"]\n---\n\n[[External/Target]]\n[link](Target.md)\n',
    'Closed/Target.md': '# Closed target\n',
    'Closed/Source.md': '[[Closed/Target]]\n[link](Target.md)\n',
    'Toggle/Target.md': '# Toggle target\n',
    'Toggle/Source.md': '[[Toggle/Target]]\n',
}
lookups = ['Target', 'A/Target', '/A/Target', './Target', '../Target', 'Sub/../Target',
           'Unique', 'AliasOnly', 'Collision', 'MixedCase', 'mixedcase', 'A/mixedcase',
           'a/MixedCase', 'Café', 'Cafe\u0301', 'Space Note', 'Space%20Note',
           'Assets/image.svg', 'image.svg', 'file.xyz', 'Future Topic', 'Topics/Future Topic']
source = files['A/Source.md']
for target in lookups:
    source += f'\n[[{target}]]\n'
for target in ['Target.md', './Target.md', '../A/Target.md', '/A/Target.md', 'A/Target.md',
               'Space%20Note.md', 'AliasOnly', '#Local', 'Target.md#Hello,%20World!', 'Target.md#hello-world', 'Target.md#^block-id']:
    source += f'\n[md:{target}]({target})\n'
source += '\n[[#Local]]\n[[#^local]]\n[[Target#Missing]]\n'
files['A/Source.md'] = source
for name, body in files.items():
    p = root / name
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(body)
(root / '.obsidian/app.json').write_text(json.dumps({
    'alwaysUpdateLinks': True, 'newLinkFormat': 'shortest', 'useMarkdownLinks': False,
    'newFileLocation': 'root', 'showUnsupportedFiles': True
}))
(root / '.obsidian/core-plugins.json').write_text('[]')
Path(__file__).with_name('fixtures.json').write_text(json.dumps(files, ensure_ascii=False, indent=2) + '\n')
print(f'Created {len(files)} synthetic files')
