#!/usr/bin/env python3
import os, re, json

src_dir = '/home/antigravity/msoft-site/everything/src/3d/src'
dict_path = '/home/antigravity/msoft-site/everything/scripts/shared/dict/3d.json'
with open(dict_path, 'r', encoding='utf-8') as f:
    existing_dict = json.load(f)

patterns = [
    re.compile(r"label:\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"description:\s*['\"`]([^'\"`\n]{2,120})['\"`]"),
    re.compile(r"tip:\s*['\"`]([^'\"`\n]{2,120})['\"`]"),
    re.compile(r"'data-tip':\s*['\"`]([^'\"`\n]{2,120})['\"`]"),
    re.compile(r"title:\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"placeholder:\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"panel\(\s*['\"`][^'\"`]+['\"`]\s*,\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"splitRow\(\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"menuButton\(\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"opButton\(\s*['\"`][^'\"`]+['\"`]\s*,\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"button\(\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"num\(\s*[^,]+,\s*[^,]+,\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"bool\(\s*[^,]+,\s*[^,]+,\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
    re.compile(r"vecProp\(\s*[^,]+,\s*[^,]+,\s*['\"`]([^'\"`\n]{2,80})['\"`]"),
]

# Also scan enum pairs: ['FOO', 'Foo Bar']
enum_pattern = re.compile(r"\['[A-Z0-9_]+',\s*'([A-Za-z0-9_ /()\-+]+)'(?:,\s*'[^']+')?\]")

candidates = set()

for root, dirs, files in os.walk(src_dir):
    for f in files:
        if f.endswith(('.ts', '.tsx', '.js', '.html')):
            fpath = os.path.join(root, f)
            with open(fpath, 'r', encoding='utf-8', errors='ignore') as fp:
                content = fp.read()
                for pat in patterns:
                    for m in pat.finditer(content):
                        s = m.group(1).strip()
                        if re.search(r'[A-Za-z]{2,}', s) and not re.search(r'[\u4e00-\u9fff]', s):
                            candidates.add(s)
                for m in enum_pattern.finditer(content):
                    s = m.group(1).strip()
                    if re.search(r'[A-Za-z]{2,}', s) and not re.search(r'[\u4e00-\u9fff]', s):
                        candidates.add(s)

print('Extracted candidates:', len(candidates))
missing = [c for c in candidates if c not in existing_dict]
print('Missing from existing 3d.json:', len(missing))
with open('/home/antigravity/msoft-site/everything/scripts/shared/dict/candidates_3d.json', 'w', encoding='utf-8') as out:
    json.dump(sorted(missing), out, ensure_ascii=False, indent=2)
print('Wrote missing candidates to candidates_3d.json')
