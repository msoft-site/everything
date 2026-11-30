#!/usr/bin/env python3
import os, glob, re, json

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC_DIR = os.path.join(ROOT, 'src')
DICT_DIR = os.path.join(ROOT, 'scripts/shared/dict')

# Load existing dicts
all_dicts = {}
for f in sorted(glob.glob(os.path.join(DICT_DIR, '*.json'))):
    app = os.path.basename(f)[:-5]
    all_dicts[app] = json.load(open(f, encoding='utf-8'))

english_str_pattern = re.compile(r'["\'`]([A-Z][A-Za-z0-9\s\-_,.:;!?]{2,60})["\'`]|>([A-Z][A-Za-z0-9\s\-_,.:;!?]{2,60})<')

untranslated_by_app = {}
candidate_words = {}

for app in sorted(os.listdir(SRC_DIR)):
    app_dir = os.path.join(SRC_DIR, app)
    if not os.path.isdir(app_dir): continue
    d = all_dicts.get(app, {})
    d_lower = {k.lower(): v for k, v in d.items()}
    untranslated = set()

    for root, dirs, files in os.walk(app_dir):
        if any(ignored in root for ignored in ['node_modules', '.git', 'dist', 'build', '.svelte-kit', 'tests', 'test', 'coverage', 'public/worker']):
            continue
        for f in files:
            if not f.endswith(('.ts', '.js', '.mjs', '.tsx', '.jsx', '.html', '.svelte', '.vue', '.json')):
                continue
            fpath = os.path.join(root, f)
            try:
                content = open(fpath, encoding='utf-8', errors='ignore').read()
                matches = english_str_pattern.findall(content)
                for m in matches:
                    raw = m[0] or m[1]
                    s = raw.strip()
                    if len(s) < 3 or len(s) > 50: continue
                    if re.match(r'^(http|https|data:|rgba|var\(|url\(|px|rem|em|calc|true|false|null|undefined|import|export|const|let|var|function|return)', s): continue
                    if re.match(r'^[a-z]+[A-Z]', s) or re.match(r'^[A-Z0-9_]+$', s): continue
                    if any(c in s for c in ['{', '}', '[', ']', '$', '/', '\\', '=', '+', '*', '@', '#', '|', '^', '~', '<', '>']): continue
                    # words count
                    words = s.split()
                    if len(words) > 8: continue
                    # check if already in dict
                    if s not in d and s.lower() not in d_lower:
                        untranslated.add(s)
            except Exception:
                pass
    untranslated_by_app[app] = len(untranslated)
    candidate_words[app] = sorted(list(untranslated))

print('Candidates summary:')
for app, count in sorted(untranslated_by_app.items(), key=lambda x: -x[1])[:25]:
    print(f'  {app}: {count} candidate strings. Samples: {candidate_words[app][:5]}')

with open('candidates_raw.json', 'w', encoding='utf-8') as out:
    json.dump(candidate_words, out, ensure_ascii=False, indent=2)
print("Saved candidates_raw.json")
