"""Generate independent local alpha layers. Keeps reviewed masks and source files intact."""
import argparse
import hashlib
import json
import re
from pathlib import Path
import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
WEIGHTS = "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8"


def run(weights, force):
    if hashlib.sha256(weights.read_bytes()).hexdigest() != WEIGHTS:
        raise ValueError("Expected U2NetP weights from rembg v0.0.0")
    cv2.setNumThreads(3)
    net = cv2.dnn.readNetFromONNX(str(weights))
    out = ROOT / 'static/previews/nba-local/masks'
    out.mkdir(exist_ok=True, parents=True)
    report = {'created': 0, 'kept': 0, 'review': []}
    records = json.loads((ROOT / 'src/lib/data/nba-local-art.json').read_text(encoding='utf-8'))['cards']
    for row in records:
        match = re.fullmatch('/previews/nba-local/([a-f0-9]{64})[.](webp|png|jpeg)', row.get('frontUrl',''))
        if not match:
            continue
        dest = out / (match[1]+'.png')
        if row.get('inkMaskUrl') or (dest.exists() and not force):
            report['kept'] += 1
            continue
        img = cv2.imread(str(ROOT / 'static' / row['frontUrl'][1:]))
        if img is None:
            report['review'].append(row['id'])
            continue
        data = cv2.resize(img, (320,320), interpolation=cv2.INTER_AREA)[:,:,::-1].astype(np.float32)
        data /= max(data.max(),1)
        data = (data - np.array([.485,.456,.406],dtype=np.float32)) / np.array([.229,.224,.225],dtype=np.float32)
        net.setInput(data.transpose(2,0,1)[None])
        matte = net.forward('1959')[0,0]
        coverage = (matte > .5).mean()
        if not .025 < coverage < .86:
            report['review'].append(row['id'])
            continue
        h = round(384*img.shape[0]/img.shape[1])
        alpha = cv2.resize(np.clip((matte-.15)*365,0,255).astype('uint8'), (384,h))
        mask = np.full((h,384,4),255,dtype=np.uint8)
        mask[:,:,3]=alpha
        temp = dest.with_suffix('.new.png')
        if cv2.imwrite(str(temp),mask):
            temp.replace(dest)
            report['created'] += 1
    result = ROOT / 'var/qa/showcase/segmentation.json'
    result.parent.mkdir(exist_ok=True,parents=True)
    result.write_text(json.dumps(report,indent=2))
    print(report['created'],report['kept'],len(report['review']))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('weights',type=Path)
    parser.add_argument('--refresh-generated',action='store_true')
    args = parser.parse_args()
    run(args.weights,args.refresh_generated)
