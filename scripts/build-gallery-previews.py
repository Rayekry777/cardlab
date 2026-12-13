"""Build, decode and inspect every local face before switching the gallery index."""
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import sys

from PIL import Image, ImageCms, ImageOps
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.art_quality import audit_art_quality
from pipeline.gallery import read
from pipeline.storage import atomic_write
from pipeline import print_optics as optics

OUTPUT = ROOT / "static/previews/nba-local/print"
QA = ROOT / "var/qa/press"
QUALITY = {"detail": 95, "table": 92, "tile": 89}
RECIPE = sha256(Path(optics.__file__).read_bytes() + Path(__file__).read_bytes()).hexdigest()


def write(path, value):
    data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
    if not path.is_file() or path.read_bytes() != data:
        atomic_write(path, data)


def rgb(data):
    with Image.open(BytesIO(data)) as source:
        image = ImageOps.exif_transpose(source)
        if profile := image.info.get("icc_profile"):
            try:
                image = ImageCms.profileToProfile(
                    image.convert("RGB"), BytesIO(profile), ImageCms.createProfile("sRGB"), outputMode="RGB"
                )
            except (ImageCms.PyCMSError, OSError, ValueError):
                pass
        return np.asarray(image.convert("RGB"))


def decode(data, size, checksum):
    if sha256(data).hexdigest() != checksum:
        raise ValueError("Damaged render")
    with Image.open(BytesIO(data)) as image:
        if image.format != "WEBP" or image.size != size or image.mode != "RGB":
            raise ValueError("Unexpected print geometry or encoding")
        image.load()
        return np.asarray(image)


def render(row, source, marks, recipe):
    original = rgb(source)
    before = optics.inspect(original)
    landscape = original.shape[1] > original.shape[0]
    back = row["side"] == "back"
    paper = back and row["id"].split(":")[0] in ("base","base-refractor","base-refractor-prism")
    glare = row["glare"] == "interfering"
    cropped, crop = optics.geometry(original, marks)
    # Retry only a residual discontinuity right at the edge, from the original.
    # Never repeatedly resample or chase internal frame lines.
    if not marks:
        second = optics.margins(cropped)
        extra = [n+1 if 0<n<=min(cropped.shape[:2])*.004 else 0 for n in second]
        if any(extra):
            cropped, crop = optics.geometry(original, marks, np.array(extra))
            crop["trim"] = list(map(int, crop["trim"]))
            crop["secondPass"] = True
    short = min(cropped.shape[:2])
    balanced = optics.balance(cropped, paper, glare)
    target = .56 if back else .50
    strength = float(np.clip(.16 + 2*(target-before["acutance"]), .06, .43))
    if short < 500 or glare:
        strength = min(strength,.21)
    blobs, hashes = {}, {}
    for kind, quality in QUALITY.items():
        dims = optics.size(kind,landscape)
        frame = optics.finish(optics.sample(balanced, min(dims)), strength)
        buf = BytesIO()
        Image.fromarray(frame).save(buf, "WEBP", quality=quality, method=3)
        blobs[kind] = buf.getvalue()
        hashes[kind] = sha256(blobs[kind]).hexdigest()
        decoded = decode(blobs[kind],dims,hashes[kind])
        if kind == "detail":
            after = optics.inspect(decoded)
    key = sha256((recipe + "".join(hashes.values())).encode()).hexdigest()
    for kind, data in blobs.items():
        path = OUTPUT/kind/(key+".webp")
        atomic_write(path, data)
        decode(path.read_bytes(),optics.size(kind,landscape),hashes[kind])
    return {"key": key, "recipe": recipe, "outputs": hashes, "crop": crop,
            "effective": short, "before": before, "after": after}


def process(row, corners, previous, options):
    image = row["display"]
    sha = image["sha256"]
    source = (ROOT/"static"/image["url"].lstrip("/")).read_bytes()
    if sha256(source).hexdigest() != sha:
        raise ValueError("Source changed during export: "+row["id"])
    marks = corners.get(sha)
    if marks and (row["id"],row["side"]) != (marks["id"],marks["side"]):
        raise ValueError("Corner identity mismatch")
    recipe = sha256(json.dumps([RECIPE,sha,row["id"],row["side"],row["glare"],marks],
                               sort_keys=True).encode()).hexdigest()
    cached = previous.get(sha,{})
    valid = False
    if (not options.force and cached.get("recipe") == recipe
            and re.fullmatch("[0-9a-f]{64}",cached["key"])):
        try:
            for kind in QUALITY:
                path = OUTPUT/kind/(cached["key"]+".webp")
                data = path.read_bytes()
                if options.verify:
                    decode(data,optics.size(kind,image["width"]>image["height"]),cached["outputs"][kind])
                elif sha256(data).hexdigest() != cached["outputs"][kind]:
                    raise ValueError("Damaged render")
            valid = True
        except (OSError, ValueError, KeyError):
            pass
    result = cached if valid else render(row,source,marks,recipe)
    return {**result, "sha":sha, "id":row["id"], "side":row["side"], "name":row["name"],
            "url":image["url"], "source":row["sourcePage"], "sourceShort":row["shortEdge"],
            "glare":row["glare"], "originalIssues":row["issues"]}, not valid


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="Ignore cached renders")
    parser.add_argument("--verify", action="store_true", help="Decode cached renders too")
    parser.add_argument("--strict", action="store_true", help="Fail on any unresolved quality issue")
    parser.add_argument("--workers", type=int, default=8)
    options = parser.parse_args()
    options.verify |= options.strict
    audit_art_quality(ROOT)
    audit = read(ROOT/"docs/nba-art-quality.json")["sides"]
    rows = [r for r in audit if r["display"] and not r["publicDisplay"]]
    missing = [r["id"]+"/"+r["side"] for r in audit if not r["display"]]
    corners = read(ROOT/"scripts/print-corners.json")
    cache = QA/"cache.json"
    previous = read(cache) if cache.exists() else {}
    with ThreadPoolExecutor(max_workers=options.workers) as pool:
        faces = []
        changes = 0
        for face,changed in pool.map(lambda r: process(r,corners,previous,options), rows):
            faces.append(face)
            changes += int(changed)
            if len(faces)%100 == 0:
                print(f"Checked {len(faces)} of {len(rows)}",flush=True)
    write(cache, {f["sha"]:f for f in faces})
    from pipeline.print_review import review
    report = review(faces, rows, QA)
    report["missing"] = missing
    write(QA/"report.json",report)
    print(report["summary"],flush=True)
    print(f"{changes} regenerated faces, {len(faces)*len(QUALITY)} checked files.")
    if options.strict and (not faces or report["summary"]["pending"] or any(x.startswith("base:") for x in missing)):
        raise SystemExit("Unresolved print defects. See var/qa/press/index.html.")
    write(OUTPUT/"index.json",{f["sha"]:f["key"] for f in faces})


if __name__ == "__main__":
    main()
