"""Compile local inspection masters in the same coordinate system as the press."""
from hashlib import sha256
from pathlib import Path

from . import print_optics as optics
from .storage import atomic_write


RECIPE = optics.fingerprint(optics.RECIPE, sha256(Path(__file__).read_bytes()).hexdigest())


def render(prepared, row, output, recipe):
    frame = prepared.frame(prepared.master_short)
    data = optics.webp(frame, 96)
    digest = sha256(data).hexdigest()
    target = output / (digest + '.webp')
    atomic_write(target, data)
    optics.decode(target.read_bytes(), frame.shape[1::-1], digest)
    return dict(hash=digest, recipe=recipe, sourcePixels=prepared.short,
                width=frame.shape[1], height=frame.shape[0],
                crop=prepared.crop, geometry=prepared.geometry,
                face=row['id']+'/'+row['side'], glare=prepared.glare)


def main():
    from .gallery_build import main as build
    build(legacy=True)


if __name__ == '__main__':
    main()
