"""Extract a non-playable base checklist from a previously downloaded official PDF.

This command never accesses the network. PDF reading alone requires the optional
requirements-research.txt dependency; parse_pages() uses the standard library.

python scripts/extract-topps-checklist.py --input var/research/topps-2025-26/official-checklist.pdf --sha256 d63c903fd5609901be188aca3424830c50d4e75c5dca77cf7c4ca1d98abac955 --output static/data/candidates/topps-chrome-basketball-2025-26-base-checklist.json

sourcePage/sourceLine are one-based positions in pypdf's extracted page text,
not positions in a concatenated export. sourceText preserves the extracted row.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import sys
import tempfile
import unicodedata
from pathlib import Path
from typing import Iterable


ARTICLE_URL = "https://ripped.topps.com/topps-chrome-basketball-2025-26-checklist/"
PDF_URL = "https://cdn.shopify.com/s/files/1/0662/9749/5709/files/2025-26_Topps_Chrome_Basketball_Checklist.pdf?v=1763392799"
EXPECTED_NUMBERS = tuple(number for number in range(1, 301) if number != 226)
TEAM_NAMES = (
    "Atlanta Hawks", "Boston Celtics", "Brooklyn Nets", "Charlotte Hornets",
    "Chicago Bulls", "Cleveland Cavaliers", "Dallas Mavericks", "Denver Nuggets",
    "Detroit Pistons", "Golden State Warriors", "Houston Rockets", "Indiana Pacers",
    "Los Angeles Clippers", "Los Angeles Lakers", "Memphis Grizzlies", "Miami Heat",
    "Milwaukee Bucks", "Minnesota Timberwolves", "New Orleans Pelicans",
    "New York Knicks", "Oklahoma City Thunder", "Orlando Magic", "Philadelphia 76ers",
    "Phoenix Suns", "Portland Trail Blazers", "Sacramento Kings", "San Antonio Spurs",
    "Toronto Raptors", "Utah Jazz", "Washington Wizards",
)
TEAM_ALIASES = {team: team for team in TEAM_NAMES}
TEAM_ALIASES.update({
    "Portland Trail blazers": "Portland Trail Blazers",
    "Portland Trailblazers": "Portland Trail Blazers",
})
TEAM_SUFFIXES = tuple(sorted(TEAM_ALIASES, key=len, reverse=True))


class ChecklistError(ValueError):
    """The source cannot safely be represented by this narrow extractor."""


def parse_pages(pages: Iterable[str]) -> list[dict]:
    """Parse BASE / BASE CARDS through INSERT, failing on any anomaly.

    The known numbering contract is 1..300 with 226 absent, in source order.
    No availability, probability, image or current-team inference is performed.
    Every non-empty line inside the section must be a recognized card row.
    """
    cards: list[dict] = []
    seen: set[str] = set()
    state = "base-heading"
    finished = False
    for page_number, text in enumerate(pages, start=1):
        if not isinstance(text, str):
            raise ChecklistError(f"Page {page_number} did not provide text")
        for line_number, source_text in enumerate(text.splitlines(), start=1):
            line = source_text.strip()
            if not line:
                continue
            location = f"page {page_number}, line {line_number}"
            if state == "base-heading":
                if line != "BASE":
                    raise ChecklistError(f"Expected BASE at {location}: {line!r}")
                state = "cards-heading"
                continue
            if state == "cards-heading":
                if line != "BASE CARDS":
                    raise ChecklistError(f"Expected BASE CARDS at {location}: {line!r}")
                state = "cards"
                continue
            if line == "INSERT":
                finished = True
                break
            match = re.fullmatch(r"([0-9]+)\s+(.+)", line)
            if not match:
                raise ChecklistError(f"Unknown base row at {location}: {line!r}")
            number, body = match.groups()
            if number in seen:
                raise ChecklistError(f"Duplicate card number {number} at {location}")
            if len(cards) >= len(EXPECTED_NUMBERS) or number != str(EXPECTED_NUMBERS[len(cards)]):
                expected = str(EXPECTED_NUMBERS[len(cards)]) if len(cards) < len(EXPECTED_NUMBERS) else "INSERT"
                raise ChecklistError(f"Unexpected card number {number} at {location}; expected {expected}")
            rookie = body.endswith(" Rookie")
            identity = body[:-len(" Rookie")] if rookie else body
            source_team = next((team for team in TEAM_SUFFIXES if identity.endswith(" " + team)), None)
            if source_team is None:
                raise ChecklistError(f"Unknown team or trailing text at {location}: {line!r}")
            source_name = identity[:-len(source_team) - 1]
            if not source_name or source_name != source_name.strip() or not any(character.isalpha() for character in source_name):
                raise ChecklistError(f"Invalid player name at {location}: {line!r}")
            if any(unicodedata.category(character).startswith("C") for character in source_name):
                raise ChecklistError(f"Control character in player name at {location}")
            cards.append({
                "number": number,
                "name": unicodedata.normalize("NFC", source_name),
                "sourceName": source_name,
                "team": TEAM_ALIASES[source_team],
                "sourceTeam": source_team,
                "rookie": rookie,
                "sourceRookie": "Rookie" if rookie else None,
                "sourcePage": page_number,
                "sourceLine": line_number,
                "sourceText": source_text,
            })
            seen.add(number)
        if finished:
            break
    if state != "cards":
        raise ChecklistError("Missing BASE / BASE CARDS headings")
    if not finished:
        raise ChecklistError("Missing INSERT boundary after base cards")
    if len(cards) != len(EXPECTED_NUMBERS):
        raise ChecklistError(f"Incomplete base checklist: {len(cards)} rows; expected 299")
    return cards


def read_pdf_pages(source_bytes: bytes) -> list[str]:
    """Read verified offline bytes; import the optional parser only when needed."""
    try:
        from pypdf import PdfReader
    except ImportError as error:
        raise ChecklistError("PDF reading requires pypdf; install requirements-research.txt") from error
    try:
        reader = PdfReader(io.BytesIO(source_bytes), strict=True)
        if reader.is_encrypted:
            raise ChecklistError("Encrypted PDFs are not supported")
        return [page.extract_text() or "" for page in reader.pages]
    except ChecklistError:
        raise
    except Exception as error:
        raise ChecklistError(f"Could not read the source PDF: {error}") from error


def extract_candidate(input_pdf: Path, expected_sha256: str, output: Path) -> dict:
    """Verify, fully parse and atomically write; retain old output on failure."""
    if not re.fullmatch(r"[0-9a-fA-F]{64}", expected_sha256):
        raise ChecklistError("--sha256 must be exactly 64 hexadecimal characters")
    if input_pdf.resolve() == output.resolve():
        raise ChecklistError("Output must differ from the source PDF")
    source_bytes = input_pdf.read_bytes()
    actual_sha256 = hashlib.sha256(source_bytes).hexdigest()
    if actual_sha256 != expected_sha256.lower():
        raise ChecklistError(f"Source SHA-256 mismatch: expected {expected_sha256.lower()}, got {actual_sha256}")
    pages = read_pdf_pages(source_bytes)
    cards = parse_pages(pages)
    candidate = {
        "schemaVersion": 1,
        "scope": "series-base-checklist",
        "status": "candidate",
        "hobbyEligibility": "unverified",
        "notPlayable": True,
        "productId": "topps-chrome-basketball-2025-26",
        "name": "2025-26 Topps Chrome Basketball base checklist",
        "baseSetCount": len(cards),
        "numbering": {"first": "1", "last": "300", "missing": ["226"]},
        "source": {
            "articleUrl": ARTICLE_URL,
            "pdfUrl": PDF_URL,
            "sha256": actual_sha256,
            "pageCount": len(pages),
            "positionConvention": "One-based PDF page and line within pypdf extracted page text",
        },
        "note": "Base card identities only. Complete Hobby eligibility, variants, pack rules, odds and artwork rights remain unverified. This file is not a playable dataset.",
        "cards": cards,
    }
    encoded = (json.dumps(candidate, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", dir=output.parent, prefix=f".{output.name}.", suffix=".tmp", delete=False) as temporary:
            temporary_path = Path(temporary.name)
            temporary.write(encoded)
            temporary.flush()
            os.fsync(temporary.fileno())
        os.replace(temporary_path, output)
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)
    return candidate


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", required=True, type=Path, help="Previously downloaded official checklist PDF; never fetched automatically")
    parser.add_argument("--sha256", required=True, help="Expected SHA-256 from the source acquisition record")
    parser.add_argument("--output", required=True, type=Path, help="JSON candidate, written only after complete validation")
    args = parser.parse_args(argv)
    try:
        candidate = extract_candidate(args.input, args.sha256, args.output)
    except (ChecklistError, OSError) as error:
        print(f"Checklist extraction failed: {error}", file=sys.stderr)
        return 1
    print(f"Wrote {candidate['baseSetCount']} base identities to {args.output} (candidate; not playable)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
