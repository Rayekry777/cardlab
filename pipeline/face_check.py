"""Decode every local image referenced by the latest two-sided audit. No network or changes to images."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT/'var/cardlab/audit'


def check(item):
    url, expected = item
    try:
        path = (ROOT/'static'/url.lstrip('/')).resolve()
        if not path.is_relative_to(ROOT/'static'):
            raise ValueError('path')
        raw = path.read_bytes()
        if sha256(raw).hexdigest() != expected:
            raise ValueError('hash')
        with Image.open(BytesIO(raw)) as im:
            im.load()
            if '/masters/' in url and (min(im.size) < 1000 or abs(min(im.size)/max(im.size)-5/7) > .003):
                raise ValueError('master geometry')
            return url, dict(width=im.width, height=im.height, format=im.format)
    except Exception as e:
        return url, dict(error=str(e))


def main():
    audit = json.loads((FOLDER/'current.json').read_text(encoding='utf8'))
    with ThreadPoolExecutor(max_workers=4) as pool:
        images = dict(pool.map(check, audit['files'].items()))
    invalid = {url:item for url,item in images.items() if 'error' in item}
    all_rows = audit['rows'] + audit.get('supplements', [])
    affected = [r['key'] for r in all_rows if any(url in invalid for url in r['files'])]
    groups = {}
    for row in all_rows:
        key = row['group']+'/'+row['key'].split('/')[-1]
        counts = groups.setdefault(key, Counter())
        counts[row['type']] += 1
        counts['flagged'] += bool(row['issues'])
        counts['total'] += 1
    report = dict(renderer=audit['renderer'], files=len(images), invalid=len(invalid), affected=len(affected))
    print(json.dumps(report))
    data = dict(summary=report, groups=groups, affected=affected, images=images)
    (FOLDER/'decoded.json').write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf8')
    if affected or invalid:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
