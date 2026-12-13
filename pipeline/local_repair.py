"""Prepare masked image edits and assemble a reviewable, provenance-preserving print."""
from __future__ import annotations

from pathlib import Path

from .media import api_edit_inputs, editable_mask, png_bytes, protected_composite, rgba
from .security import PipelineError
from .storage import atomic_write


def repair_inputs(scan: Path, mask: Path, directory: Path):
    source, stencil = api_edit_inputs(scan.read_bytes(), mask.read_bytes())
    directory.mkdir(parents=True, exist_ok=True)
    paths = {"image": directory / "edit-input.png", "mask": directory / "edit-mask.png"}
    for key, content in (("image", source), ("mask", stencil)):
        if paths[key].resolve() in (scan.resolve(), mask.resolve()):
            raise PipelineError("The repair workspace must retain the original scan and editable mask")
        if paths[key].exists() and paths[key].read_bytes() != content:
            raise PipelineError("Use a new repair directory for another scan or mask")
    atomic_write(paths["image"], source)
    atomic_write(paths["mask"], stencil)
    return {key: str(path) for key, path in paths.items()}


def assemble_repair(scan: Path, mask: Path, candidate: Path, output: Path):
    if output.resolve() in {p.resolve() for p in (scan, mask, candidate)}:
        raise PipelineError("Export the composited repair to a separate PNG")
    original, stencil = scan.read_bytes(), mask.read_bytes()
    source = rgba(original)
    generated = rgba(candidate.read_bytes())
    editable = editable_mask(stencil, source.size)
    # Keep registration if the provider rounds the edit canvas by a few pixels.
    if abs(generated.width / generated.height / (source.width / source.height) - 1) > 0.02:
        raise PipelineError("The repair candidate's aspect ratio differs from the reference photo")
    result, stats = protected_composite(original, png_bytes(generated), stencil)
    if rgba(result).tobytes() == source.tobytes():
        raise PipelineError("The candidate did not change any editable pixel")
    atomic_write(output, result)
    return {
        **stats,
        "output": str(output),
        "editablePixels": sum(count for count, value in editable.getcolors() if value == 255),
        "status": "visual-review-required",
    }
