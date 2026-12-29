"""Build and validate local gallery images before atomically switching the gallery."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pipeline import prints
from pipeline.gallery_build import main

OUTPUT = ROOT / "static/previews/nba-local/print"


def process(row, corners, previous, options):
    # Entry point for tools that compile a single print without activating an index.
    return prints.process(row, corners, previous, options, ROOT, OUTPUT)


if __name__ == "__main__":
    main(legacy=True, refresh_audit=True)
