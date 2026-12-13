"""Strict offline base-checklist tests; pypdf is not required."""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import tempfile
import unittest
import unicodedata
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[2] / "scripts/extract-topps-checklist.py"
SPEC = importlib.util.spec_from_file_location("extract_topps_checklist", SCRIPT)
checklist = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(checklist)


def fixture_pages():
    rows = {}
    for number in range(1, 301):
        if number == 226:
            continue
        rows[number] = f"{number} Fixture Player Boston Celtics" + (" Rookie" if number >= 251 else "")
    rows.update({
        1: "1 Pascal Siakam Indiana Pacers",
        41: "41 Kristaps PORZINGIS Boston Celtics",
        122: "122 Anfernee Simons Portland Trail blazers",
        217: "217 Kris Murray Portland Trailblazers",
        247: "247 Kevin Garnett Boston Celtics",
        251: "251 Cooper Flagg Dallas Mavericks Rookie",
        266: "266 Yang Hansen Portland Trail Blazers Rookie",
        278: "278 Hugo Gonza\u0301lez Boston Celtics Rookie",
        300: "300 Tyrese Proctor Cleveland Cavaliers Rookie",
    })
    bounds = [(1, 49), (50, 101), (102, 153), (154, 205), (206, 258), (259, 300)]
    pages = ["\n".join(rows[number] for number in range(first, last + 1) if number != 226) for first, last in bounds]
    pages[0] = "BASE\nBASE CARDS\n" + pages[0]
    pages[-1] += "\nINSERT\nYOUTHQUAKE\nYQ-1 Cooper Flagg Dallas Mavericks Rookie"
    return pages


class ChecklistParserTests(unittest.TestCase):
    def test_complete_identities_keep_source_spelling_and_page_positions(self):
        cards = checklist.parse_pages(fixture_pages())
        self.assertEqual(len(cards), 299)
        self.assertEqual([card["number"] for card in cards], [str(n) for n in range(1, 301) if n != 226])
        by_number = {card["number"]: card for card in cards}
        self.assertNotIn("226", by_number)
        self.assertEqual(by_number["41"]["name"], "Kristaps PORZINGIS")
        self.assertEqual(by_number["247"]["sourceTeam"], "Boston Celtics")
        decomposed = by_number["278"]
        self.assertEqual(decomposed["sourceName"], "Hugo Gonza\u0301lez")
        self.assertEqual(decomposed["name"], "Hugo González")
        self.assertTrue(unicodedata.is_normalized("NFC", decomposed["name"]))
        self.assertEqual((decomposed["sourcePage"], decomposed["sourceLine"]), (6, 20))
        self.assertEqual(decomposed["sourceText"], "278 Hugo Gonza\u0301lez Boston Celtics Rookie")
        self.assertEqual((by_number["300"]["sourcePage"], by_number["300"]["sourceLine"]), (6, 42))

    def test_only_explicit_team_aliases_are_normalized(self):
        cards = {card["number"]: card for card in checklist.parse_pages(fixture_pages())}
        self.assertEqual([cards[n]["sourceTeam"] for n in ("122", "217", "266")], ["Portland Trail blazers", "Portland Trailblazers", "Portland Trail Blazers"])
        self.assertEqual({cards[n]["team"] for n in ("122", "217", "266")}, {"Portland Trail Blazers"})

    def test_rookie_is_read_only_from_literal_marker(self):
        pages = fixture_pages()
        pages[0] = pages[0].replace("1 Pascal Siakam Indiana Pacers", "1 Pascal Siakam Indiana Pacers Rookie")
        pages[4] = pages[4].replace("251 Cooper Flagg Dallas Mavericks Rookie", "251 Cooper Flagg Dallas Mavericks")
        cards = {card["number"]: card for card in checklist.parse_pages(pages)}
        self.assertTrue(cards["1"]["rookie"])
        self.assertEqual(cards["1"]["sourceRookie"], "Rookie")
        self.assertFalse(cards["251"]["rookie"])
        self.assertIsNone(cards["251"]["sourceRookie"])

    def test_insert_content_is_not_imported(self):
        self.assertEqual(len(checklist.parse_pages(fixture_pages() + ["Unrelated later set"])), 299)

    def test_unknown_line_inside_base_section_fails(self):
        pages = fixture_pages()
        pages[2] += "\nUNANNOUNCED SUBSET"
        with self.assertRaisesRegex(checklist.ChecklistError, "Unknown base row"):
            checklist.parse_pages(pages)

    def test_duplicate_missing_out_of_order_and_unexpected_numbers_fail(self):
        for original, changed in [("50 ", "49 "), ("50 ", "51 "), ("227 ", "226 "), ("300 ", "301 "), ("1 Pascal", "01 Pascal")]:
            with self.subTest(changed=changed):
                pages = [page.replace(original, changed, 1) for page in fixture_pages()]
                with self.assertRaises(checklist.ChecklistError):
                    checklist.parse_pages(pages)
        pages = fixture_pages()
        pages[1] = "\n".join(pages[1].splitlines()[1:])
        with self.assertRaisesRegex(checklist.ChecklistError, "Unexpected card number"):
            checklist.parse_pages(pages)

    def test_premature_insert_and_missing_boundaries_fail(self):
        variants = [
            ["BASE\nBASE CARDS\nINSERT"],
            [page.replace("\nINSERT\n", "\n", 1) for page in fixture_pages()],
            [page.replace("BASE CARDS", "BASE PLAYERS", 1) for page in fixture_pages()],
            [],
        ]
        for pages in variants:
            with self.subTest(first=pages[0][:20] if pages else "empty"):
                with self.assertRaises(checklist.ChecklistError):
                    checklist.parse_pages(pages)

    def test_unknown_team_or_extra_annotation_fails(self):
        for replacement in ["Pascal Siakam Unknown Team", "Pascal Siakam Indiana Pacers RC", "Indiana Pacers"]:
            pages = fixture_pages()
            pages[0] = pages[0].replace("Pascal Siakam Indiana Pacers", replacement)
            with self.subTest(replacement=replacement):
                with self.assertRaises(checklist.ChecklistError):
                    checklist.parse_pages(pages)


class ChecklistOutputTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.input = self.root / "source.pdf"
        self.input.write_bytes(b"offline fixture bytes; PDF reader is injected")
        self.sha256 = hashlib.sha256(self.input.read_bytes()).hexdigest()
        self.output = self.root / "candidate.json"
        self.output.write_text("existing candidate", encoding="utf-8")

    def test_success_has_explicit_non_playable_scope_and_provenance(self):
        with patch.object(checklist, "read_pdf_pages", return_value=fixture_pages()):
            candidate = checklist.extract_candidate(self.input, self.sha256.upper(), self.output)
        self.assertEqual(candidate, json.loads(self.output.read_text(encoding="utf-8")))
        self.assertEqual(candidate["scope"], "series-base-checklist")
        self.assertEqual(candidate["status"], "candidate")
        self.assertEqual(candidate["hobbyEligibility"], "unverified")
        self.assertTrue(candidate["notPlayable"])
        self.assertEqual(candidate["source"]["sha256"], self.sha256)
        self.assertEqual(candidate["source"]["articleUrl"], checklist.ARTICLE_URL)
        self.assertEqual(candidate["source"]["pdfUrl"], checklist.PDF_URL)
        self.assertNotIn("rules", candidate)
        self.assertNotIn("imageAssets", candidate)
        self.assertFalse(list(self.root.glob(".*.tmp")))

    def test_hash_failure_does_not_load_pdf_or_overwrite_existing_output(self):
        for wrong_hash in ("0" * 64, "invalid"):
            with self.subTest(wrong_hash=wrong_hash), patch.object(checklist, "read_pdf_pages") as reader:
                with self.assertRaises(checklist.ChecklistError):
                    checklist.extract_candidate(self.input, wrong_hash, self.output)
                reader.assert_not_called()
                self.assertEqual(self.output.read_text(encoding="utf-8"), "existing candidate")

    def test_pdf_reader_receives_the_exact_verified_bytes(self):
        original = self.input.read_bytes()

        def change_source_after_verification(source_bytes):
            self.assertEqual(source_bytes, original)
            self.input.write_bytes(b"source changed after the initial read")
            return fixture_pages()

        with patch.object(checklist, "read_pdf_pages", side_effect=change_source_after_verification):
            candidate = checklist.extract_candidate(self.input, self.sha256, self.output)
        self.assertEqual(candidate["source"]["sha256"], hashlib.sha256(original).hexdigest())

    def test_parse_or_atomic_write_failure_preserves_existing_output(self):
        with patch.object(checklist, "read_pdf_pages", return_value=["BASE\nBASE CARDS\nINSERT"]):
            with self.assertRaises(checklist.ChecklistError):
                checklist.extract_candidate(self.input, self.sha256, self.output)
        self.assertEqual(self.output.read_text(encoding="utf-8"), "existing candidate")
        with patch.object(checklist, "read_pdf_pages", return_value=fixture_pages()), patch.object(checklist.os, "replace", side_effect=OSError("simulated atomic write failure")):
            with self.assertRaises(OSError):
                checklist.extract_candidate(self.input, self.sha256, self.output)
        self.assertEqual(self.output.read_text(encoding="utf-8"), "existing candidate")
        self.assertFalse(list(self.root.glob(".*.tmp")))

    def test_source_cannot_be_replaced_by_output(self):
        original = self.input.read_bytes()
        with self.assertRaisesRegex(checklist.ChecklistError, "differ"):
            checklist.extract_candidate(self.input, self.sha256, self.input)
        self.assertEqual(self.input.read_bytes(), original)

    def test_cli_requires_hash_and_output(self):
        for arguments in (["--input", str(self.input), "--output", str(self.output)], ["--input", str(self.input), "--sha256", self.sha256]):
            with self.subTest(arguments=arguments), contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as error:
                    checklist.main(arguments)
                self.assertEqual(error.exception.code, 2)

    def test_cli_reports_validation_failure_without_replacing_output(self):
        with contextlib.redirect_stderr(io.StringIO()) as errors:
            result = checklist.main(["--input", str(self.input), "--sha256", "0" * 64, "--output", str(self.output)])
        self.assertEqual(result, 1)
        self.assertIn("SHA-256 mismatch", errors.getvalue())
        self.assertEqual(self.output.read_text(encoding="utf-8"), "existing candidate")


if __name__ == "__main__":
    unittest.main()
