"""Register local mattes against corrected art. Never modify the input segmentation."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from threading import Lock

import cv2 as cv
import numpy as np
from PIL import Image

from . import print_optics as optics
from .storage import atomic_write


WEIGHTS = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'
RECIPE = optics.fingerprint(optics.RECIPE, sha256(Path(__file__).read_bytes()).hexdigest())


class Segmenter:
    """Optional pinned local U2NetP model. A network instance cannot serve concurrent calls."""
    def __init__(self, path):
        if sha256(path.read_bytes()).hexdigest() != WEIGHTS:
            raise ValueError('Expected U2NetP weights from rembg v0.0.0')
        self.net = cv.dnn.readNetFromONNX(str(path))
        self.lock = Lock()

    def predict(self, rgb):
        data = cv.resize(rgb, (320, 320), interpolation=cv.INTER_AREA).astype(np.float32)
        data /= max(data.max(), 1)
        data -= np.float32([.485, .456, .406])
        data /= np.float32([.229, .224, .225])
        with self.lock:
            self.net.setInput(data.transpose(2, 0, 1)[None])
            matte = self.net.forward('1959')[0, 0].copy()
        if not np.isfinite(matte).all():
            raise ValueError('Invalid segmentation')
        return np.clip((matte - .15)*365, 0, 255).astype(np.uint8)


def decode(data, size=None):
    with Image.open(BytesIO(data)) as image:
        if image.format != 'PNG' or 'A' not in image.getbands() or (size and image.size != size):
            raise ValueError('Expected PNG alpha plane matching the image geometry')
        return np.asarray(image.getchannel('A'))


def registered(alpha, prepared):
    """Original masks are registered to the uncropped source, including its bleed."""
    w, h = prepared.source_size
    if abs(alpha.shape[1] / alpha.shape[0] - w / h) > .01:
        raise ValueError('Source mask orientation or aspect ratio mismatch')
    plane = cv.resize(alpha, (w, h), interpolation=cv.INTER_LINEAR)
    return optics.apply_geometry(plane, prepared.crop)


def guided(alpha, rgb):
    """Snap uncertain alpha to local print edges using a regularised guided filter.

    Corrections are bounded to avoid transferring lettering or foil into the matte.
    Keep the opaque and transparent regions unchanged.
    """
    a = cv.resize(alpha, rgb.shape[1::-1], interpolation=cv.INTER_LINEAR).astype('float32') / 255
    y = cv.cvtColor(rgb, cv.COLOR_RGB2GRAY).astype('float32') / 255
    radius = max(2, round(min(rgb.shape[:2]) * .005))

    def mean(pixels):
        return cv.blur(pixels, (2 * radius + 1, 2 * radius + 1))

    yy, aa = mean(y), mean(a)
    slope = (mean(y * a) - yy * aa) / (mean(y * y) - yy * yy + .003)
    estimate = mean(slope) * y + mean(aa - slope * yy)
    weight = 4 * a * (1 - a)
    result = a + np.clip(estimate - a, -.18, .18) * weight
    return np.uint8(np.clip(result * 255 + .5, 0, 255))


def coverage(alpha):
    return round(float((alpha >= 128).mean()), 6)


def render(prepared, output, recipe, source=None, model=None):
    """Mask geometry is identical to the master even for horizontal cards."""
    reason = None
    if model:
        alpha = model.predict(prepared.pixels)
        if not .025 < coverage(alpha) < .86:
            reason = 'segmentation-coverage'
        else:
            origin, native = 'u2netp', alpha.shape[1::-1]
    if not model or reason:
        if source is None:
            return {'status': 'review', 'reason': reason or 'missing-input', 'recipe': recipe}
        raw = decode(source)
        origin, native = 'registered', raw.shape[1::-1]
        alpha = registered(raw, prepared)
    guide = optics.sample(prepared.pixels, prepared.master_short)
    refined = guided(alpha, guide)
    area = coverage(refined)
    if not .025 < area < .86:
        return {'status': 'review', 'reason': 'mask-coverage', 'recipe': recipe, 'coverage': area}
    # Lossless white + alpha, compatible with CSS mask-mode:alpha.
    mask = Image.new('LA', guide.shape[1::-1], (255, 255))
    mask.putalpha(Image.fromarray(refined))
    buf = BytesIO()
    mask.save(buf, 'PNG', compress_level=4)
    payload = buf.getvalue()
    digest = sha256(payload).hexdigest()
    target = output / (digest + '.png')
    atomic_write(target, payload)
    restored = decode(target.read_bytes(), mask.size)
    if not np.array_equal(refined, restored):
        raise ValueError('Mask verification failed')
    return dict(hash=digest, recipe=recipe, geometry=prepared.geometry,
                status='review' if reason else 'generated', reason=reason, origin=origin,
                inputPixels=list(native), width=mask.width, height=mask.height, coverage=area)
