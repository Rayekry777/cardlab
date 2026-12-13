"""Rebuild the frozen 2025–26 Chrome Hobby inputs from the two verified Topps PDFs.

Run from the repository root with Python and requirements-research.txt. No network
access is necessary. The generated release only contains factual checklist and
Hobby-column data. Card imagery is maintained separately.
"""
import argparse
import hashlib
import importlib.util
import json
import re
import subprocess
import unicodedata
import urllib.request
from pathlib import Path

from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "var/research/topps-2025-26"
CHECKLIST_HASH = "d63c903fd5609901be188aca3424830c50d4e75c5dca77cf7c4ca1d98abac955"
ODDS_HASH = "152e0e3ecae7eab0f2d01256e608401d88981860fd99ceaf8f57902bc1a19398"
SOURCES = {
    "official-checklist.pdf": (
        "https://cdn.shopify.com/s/files/1/0662/9749/5709/files/2025-26_Topps_Chrome_Basketball_Checklist.pdf?v=1763392799",
        CHECKLIST_HASH,
    ),
    "official-hobby-odds.pdf": (
        "https://cdn.shopify.com/s/files/1/0739/2015/1805/files/2025-26_Topps_Chrome_Basketball_Odds.pdf?v=1787931110",
        ODDS_HASH,
    ),
}


def verified_pdf(name, expected):
    path = RAW / name
    actual = hashlib.sha256(path.read_bytes()).hexdigest()
    if actual != expected:
        raise ValueError(f"Unexpected source revision for {name}: {actual}")
    return PdfReader(path, strict=True)


def slug(label):
    return re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")


def checklist_pools():
    spec = importlib.util.spec_from_file_location("base_checklist", ROOT / "scripts/extract-topps-checklist.py")
    base = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(base)
    teams = {**base.TEAM_ALIASES, "Seattle SuperSonics": "Seattle SuperSonics",
             "Seattle Supersonics": "Seattle SuperSonics", "New Jersey Nets": "New Jersey Nets"}
    groups = {}
    section = None
    for page in verified_pdf("official-checklist.pdf", CHECKLIST_HASH).pages:
        for raw in page.extract_text().splitlines():
            line = unicodedata.normalize("NFC", raw.strip())
            if not line:
                continue
            if line == line.upper():
                section = slug(line)
                continue
            number, body = line.split(" ", 1)
            rookie = body.endswith(" Rookie")
            identity = body.removesuffix(" Rookie")
            team = next((key for key in teams if identity.endswith(" " + key)), None)
            if not section or (not team and section != "rock-stars"):
                raise ValueError(f"Unparsed checklist row: {line}")
            group = groups.setdefault(section, {})
            if number in group:
                raise ValueError(f"Duplicate printed number in {section}: {number}")
            group[number] = [identity[: -len(team) - 1] if team else identity, teams.get(team), rookie]
    if list(groups["base-cards"]) != [str(n) for n in base.EXPECTED_NUMBERS]:
        raise ValueError("Unexpected base checklist")
    return groups


def parse_odds():
    events = []
    for page_no, page in enumerate(verified_pdf("official-hobby-odds.pdf", ODDS_HASH).pages, 1):
        lines = page.extract_text(extraction_mode="layout").splitlines()
        header = next(line for line in lines if "26 HTA HOBBY" in line)
        hobby = header.index("26 HTA HOBBY") + 6
        jumbo = header.index("26 HTA JUMBO") + 6
        assert "26 HTA BREAKER" in header[jumbo:]
        assert "DISTRIBUTOR" in lines[3][hobby-10:hobby+12]
        # Rows are positioned by column center. Empty Hobby cells must never
        # shift the following Jumbo / Breaker / retail values into Hobby.
        for i, line in enumerate(lines[5:], 5):
            hit = next((m for m in re.finditer(r"\b\d+:\d+\b", line)
                        if abs((m.start() + m.end()) / 2 - hobby) < (jumbo - hobby) / 2), None)
            if hit is None:
                continue
            source_label = line[:hit.start()].strip()
            if i + 1 < len(lines) and lines[i + 1].strip() in {
                "Blue", "Green", "Purple", "Gold", "Black", "Red", "Orange", "Speckle",
            }:
                source_label += " " + lines[i + 1].strip()
            events.append((source_label, hit.group(), page_no))
    if len(events) != 208 or len({row[0] for row in events}) != len(events):
        raise ValueError("Missing or duplicate Hobby odds rows")
    return events


def build_release():
    groups = checklist_pools()
    aliases = {
        "Base": "base-cards", "Base Card Image Variation": "base-card-variations",
        "X's and Whoa's!": "xs-and-whoas", "Loading...": "loading",
        "LETS GO!": "lets-go", "SKY-Write Signatures": "sky-write-signatures",
        "Gold Logoman": "topps-chrome-gold-logoman", "Gold Logoman II": "topps-chrome-gold-logoman-ii",
    }
    aliases.update({key.replace("-", " ").title(): key for key in groups if key not in aliases.values()})
    # Two source rows have no published checklist membership. Preserve their
    # pack frequencies without assigning them a made-up card or player.
    aliases.update({"451": None, "Hidden Gems": None})
    events = []
    used = set()
    for source_label, ratio, page in parse_odds():
        family = next((key for key in sorted(aliases, key=len, reverse=True)
                       if source_label == key or source_label.startswith(key + " ")), None)
        if family is None:
            raise ValueError(f"No reviewed checklist mapping for odds row {source_label!r}")
        group = aliases[family]
        variant = source_label.replace("Refrators", "Refractors").replace("Refactors", "Refractors")
        variant = re.sub(r"(Refractor|Superfractor|Frozenfractor)s\b", r"\1", variant)
        events.append({"id": slug(variant), "label": source_label, "group": group, "ratio": ratio, "page": page})
        if group:
            used.add(group)
    if len({e["id"] for e in events}) != len(events):
        raise ValueError("Duplicate variant ID after spelling normalization")
    return {"events": events, "groups": {key: groups[key] for key in groups if key in used}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download-sources", action="store_true", help="Fetch missing pinned Topps PDFs before import")
    args = parser.parse_args()
    if args.download_sources:
        RAW.mkdir(parents=True, exist_ok=True)
        for name, (url, expected) in SOURCES.items():
            target = RAW / name
            if not target.exists():
                with urllib.request.urlopen(url, timeout=30) as response:
                    data = response.read()
                if hashlib.sha256(data).hexdigest() != expected:
                    raise ValueError(f"Unexpected download revision for {name}")
                target.write_bytes(data)
    release = build_release()
    path = ROOT / "src/lib/hobby/data/v1.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(release, ensure_ascii=False).encode("utf-8")
    formatted = subprocess.run(["node", ROOT / "node_modules/prettier/bin/prettier.cjs",
                                "--stdin-filepath", path], cwd=ROOT, input=data,
                               stdout=subprocess.PIPE, check=True)
    path.write_bytes(formatted.stdout)
    print(f'{len(release["events"])} Hobby rows, {len(release["groups"])} matched checklist sections')
