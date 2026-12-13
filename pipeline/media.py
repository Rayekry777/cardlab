"""Complete raster decoding and deterministic preservation of protected scan pixels."""
from __future__ import annotations

import io
import warnings

from .security import PipelineError, digest


def image_info(data: bytes):
    try:
        from PIL import Image
    except ImportError as exc:
        raise PipelineError("Image decoder unavailable; install Pillow before image approval (original quarantined)") from exc
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                width, height = image.size
                image_format = image.format
                if image_format not in ("PNG", "JPEG", "WEBP") or getattr(image, "n_frames", 1) != 1:
                    raise PipelineError("Only single-frame PNG/JPEG/WebP raster images can be approved")
                if not 0 < width <= 20000 or not 0 < height <= 20000 or width * height > 100_000_000:
                    raise PipelineError("Image dimensions exceed safe limits")
                image.verify()
            with Image.open(io.BytesIO(data)) as image:
                image.load()
        return {"format": image_format.lower(), "width": width, "height": height, "decoder": "Pillow-verify-and-load"}
    except PipelineError:
        raise
    except Exception as exc:
        raise PipelineError("Image failed complete decoding/integrity verification; original quarantined") from exc


def rgba(data):
    from PIL import Image
    image_info(data)
    with Image.open(io.BytesIO(data)) as image:
        return image.convert("RGBA")


def editable_mask(data, size):
    from PIL import Image
    info = image_info(data)
    with Image.open(io.BytesIO(data)) as image:
        if info["format"] != "png" or image.mode not in ("1", "L") or image.size != size:
            raise PipelineError("Editable mask must be a grayscale PNG matching original dimensions")
        mask = image.convert("L")
    colors = mask.getcolors(maxcolors=3)
    if not colors or {value for _, value in colors} != {0, 255}:
        raise PipelineError("Editable mask must contain binary black protected and white editable pixels; full-card masks are forbidden")
    return mask


def png_bytes(image):
    output = io.BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def api_edit_inputs(original, mask_data=None):
    """OpenAI uses alpha=0 for editable pixels; our reviewed masks use white."""
    from PIL import Image, ImageChops
    original_image = rgba(original)
    if mask_data is None:
        return png_bytes(original_image), None
    mask = editable_mask(mask_data, original_image.size)
    api_mask = Image.new("RGBA", original_image.size, (0, 0, 0, 255))
    api_mask.putalpha(ImageChops.invert(mask))
    return png_bytes(original_image), png_bytes(api_mask)


def verify_protected_pixels(original, composite, mask_data):
    from PIL import ImageChops
    source, result = rgba(original), rgba(composite)
    if source.size != result.size:
        raise PipelineError("Derived visual dimensions differ from original")
    mask = editable_mask(mask_data, source.size)
    protected = ImageChops.invert(mask)
    difference = ImageChops.difference(source, result)
    if any(ImageChops.multiply(channel, protected).getbbox() for channel in difference.split()):
        raise PipelineError("Derived visual changed a protected source pixel")
    return sum(count for count, value in mask.getcolors() if value == 0)


def protected_composite(original, candidate, mask_data):
    from PIL import Image
    if mask_data is None:
        raise PipelineError("derivedVisual requires an explicit immutable editable mask; full-card redraw is forbidden")
    source, generated = rgba(original), rgba(candidate)
    mask = editable_mask(mask_data, source.size)
    resized = generated.size != source.size
    if resized:
        generated = generated.resize(source.size, Image.Resampling.LANCZOS)
    # Every black-mask pixel is copied directly from the decoded source image.
    output = png_bytes(Image.composite(generated, source, mask))
    protected_count = verify_protected_pixels(original, output, mask_data)
    return output, {"deterministicComposite": True, "editableMaskSha256": digest(mask_data), "protectedPixelCount": protected_count, "candidateResized": resized}


def independent_mask(candidate, size):
    from PIL import Image
    image = rgba(candidate).convert("RGB")
    colors = image.getcolors(maxcolors=3)
    if not colors or any(color not in ((0, 0, 0), (255, 255, 255)) for _, color in colors):
        raise PipelineError("Generated mask must be a binary black/white independent layer")
    return png_bytes(image.convert("L").resize(size, Image.Resampling.NEAREST))
