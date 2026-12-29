"""Compile and verify detail, table and album images as a single print."""
from hashlib import sha256
from pathlib import Path
import re

from . import print_optics as optics
from .storage import atomic_write


QUALITY = {"detail": 95, "table": 92, "tile": 89}
RECIPE = optics.fingerprint(optics.RECIPE, sha256(Path(__file__).read_bytes()).hexdigest())


def verified(output, cached, recipe, landscape, verify):
    if cached.get("recipe") != recipe or not re.fullmatch("[a-f0-9]{64}", cached.get("key", "")):
        return False
    try:
        hashes = cached["outputs"]
        if cached["key"] != optics.fingerprint(recipe, hashes, cached["geometry"]):
            return False
        for kind in QUALITY:
            data = (output / kind / (cached["key"] + ".webp")).read_bytes()
            if verify:
                optics.decode(data, optics.size(kind, landscape), hashes[kind])
            elif sha256(data).hexdigest() != hashes[kind]:
                return False
        return True
    except (OSError, ValueError, KeyError):
        return False


def render(prepared, output, recipe):
    landscape = prepared.pixels.shape[1] > prepared.pixels.shape[0]
    blobs, hashes = {}, {}
    for kind, quality in QUALITY.items():
        dims = optics.size(kind, landscape)
        blobs[kind] = optics.webp(prepared.frame(min(dims)), quality)
        hashes[kind] = sha256(blobs[kind]).hexdigest()
    key = optics.fingerprint(recipe, hashes, prepared.geometry)
    for kind, data in blobs.items():
        path = output / kind / (key + ".webp")
        atomic_write(path, data)
        decoded = optics.decode(path.read_bytes(), optics.size(kind, landscape), hashes[kind])
        if kind == "detail":
            after = optics.inspect(decoded)
    return {"key": key, "recipe": recipe, "outputs": hashes,
            "crop": prepared.crop, "geometry": prepared.geometry,
            "effective": prepared.short, "before": prepared.before, "after": after}


def process(row, corners, previous, options, root, output, *, data=None, prepare=None):
    image = row["display"]
    sha = image["sha256"]
    source = optics.source_bytes(root, row) if data is None else data
    marks = corners.get(sha)
    recipe = optics.fingerprint(RECIPE, sha, row["id"], row["side"], row["glare"], marks)
    cached = previous.get(sha, {})
    valid = not options.force and verified(
        output, cached, recipe, image["width"] > image["height"], options.verify
    )
    if valid:
        result = cached
    else:
        result = render(prepare() if prepare else optics.prepare(row, source, marks), output, recipe)
    return {**result, "sha": sha, "id": row["id"], "side": row["side"], "name": row["name"],
            "url": image["url"], "source": row["sourcePage"], "sourceShort": row["shortEdge"],
            "glare": row["glare"], "originalIssues": row["issues"]}, not valid
