"""Compile local inspection masters. Never write to the source collection."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import shutil

import cv2 as cv
import numpy as np
from PIL import Image, ImageOps

from . import print_optics as optics
from .storage import atomic_write

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'static/previews/nba-local/masters'
RECIPE = sha256(Path(__file__).read_bytes() + Path(optics.__file__).read_bytes()).hexdigest()


def render(row, marks, old):
    spec = row['display']
    url = spec['url']
    src = (ROOT/'static'/url.lstrip('/')).resolve()
    if not src.is_relative_to((ROOT/'static').resolve()):
        raise ValueError('Image outside static tree')
    data = src.read_bytes()
    key = sha256(data).hexdigest()
    if key != spec['sha256']:
        raise ValueError('Source digest mismatch ' + row['id'])
    recipe = sha256(json.dumps([RECIPE, key, marks, row['side'], row['glare']], sort_keys=True).encode()).hexdigest()
    if old and old['recipe'] == recipe:
        path = OUTPUT / (old['hash']+'.webp')
        if path.is_file() and sha256(path.read_bytes()).hexdigest() == old['hash']:
            return key, old
    with Image.open(BytesIO(data)) as im:
        rgb = np.array(ImageOps.exif_transpose(im).convert('RGB'))
    cropped, mapping = optics.geometry(rgb, marks)
    short = min(cropped.shape[:2])
    paper = row['side']=='back' and row['id'].split(':')[0] in ('base','base-refractor','base-refractor-prism')
    glare = row['glare']=='interfering'
    corrected = optics.balance(cropped, paper, glare)
    # Preserve measured source detail. Never report an interpolated pixel as evidence.
    target = min(3000, max(1000, short))
    frame = optics.finish(optics.sample(corrected, target), .12 if glare or short<600 else .24)
    buf = BytesIO()
    Image.fromarray(frame).save(buf, 'WEBP', quality=96, method=3)
    binary = buf.getvalue()
    digest = sha256(binary).hexdigest()
    with Image.open(BytesIO(binary)) as check:
        check.load()
        if check.size != (frame.shape[1],frame.shape[0]):
            raise ValueError('Bad master geometry')
    atomic_write(OUTPUT/(digest+'.webp'),binary)
    return key,dict(hash=digest,recipe=recipe,sourcePixels=short,width=frame.shape[1],height=frame.shape[0],
                    crop=mapping,face=row['id']+'/'+row['side'],glare=glare)


def main():
    rows=json.loads((ROOT/'docs/nba-art-quality.json').read_text(encoding='utf8'))['sides']
    corners=json.loads((ROOT/'scripts/print-corners.json').read_text(encoding='utf8'))
    rows=[r for r in rows if r.get('display') and not r['publicDisplay']]
    if not rows:
        raise ValueError('No registered images')
    OUTPUT.mkdir(exist_ok=True,parents=True)
    index=OUTPUT/'index.json'
    saved=json.loads(index.read_text()) if index.exists() else {}
    cache=ROOT/'var/cardlab/master-progress.json'
    if cache.exists():
        saved.update(json.loads(cache.read_text()))
    def task(row):
        digest=row['display']['sha256']
        mark=corners.get(digest)
        if mark and (mark['id'], mark['side'])!=(row['id'],row['side']):
            raise ValueError('Wrong geometry reference')
        return render(row,mark,saved.get(digest))
    result={}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for i in range(0,len(rows),50):
            if shutil.disk_usage(OUTPUT).free<1024**3:
                raise RuntimeError('Insufficient space, active index unchanged')
            result.update(pool.map(task,rows[i:i+50]))
            saved.update(result)
            atomic_write(cache,json.dumps(saved).encode())
            print(len(result),'/',len(rows),flush=True)
    if len(result)!=len(rows):
        raise ValueError('Duplicate identities in master references')
    atomic_write(index,json.dumps(result).encode())
    print('Verified',len(result),'masters, native short edge over 1000:',sum(x['sourcePixels']>1000 for x in result.values()))


if __name__=='__main__':
    main()
