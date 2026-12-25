"""build_cases: turning two versions of a file into numbered lines, and pointing at one of them."""
import contextlib
import io
import unittest
from unittest import mock

import fakes
import build_cases
import gh
from build_cases import Bad
from fakes import FIX, ORIGINAL, PARENT, PATH, REPO


def diff(old, new, path=PATH):
    with mock.patch.object(gh, "raw", lambda repo, sha, p: {PARENT: old, ORIGINAL: new}[sha]):
        return build_cases.diff_file(REPO, PARENT, ORIGINAL, path)


def lines(d):
    return [(l["t"], l["o"], l["n"], l["s"]) for h in d["hunks"] for l in h["lines"]]


class DiffFileTests(unittest.TestCase):
    def test_lines_carry_the_number_they_have_in_each_version(self):
        d = diff("a = 1\nb = 2\nc = 3\n", "a = 1\nb = 5\nb2 = 6\nc = 3\n")
        self.assertEqual(lines(d), [
            ("ctx", 1, 1, "a = 1"), ("del", 2, None, "b = 2"), ("add", None, 2, "b = 5"),
            ("add", None, 3, "b2 = 6"), ("ctx", 3, 4, "c = 3")])
        self.assertEqual((d["path"], d["add"], d["del"]), (PATH, 2, 1))

    def test_numbers_match_the_real_files_when_changes_are_far_apart(self):
        old = [f"x{i} = {i}" for i in range(1, 101)]
        new = [*old]
        new[89] = "x90 = 'late'"
        new.insert(4, "early = True")
        d = diff("\n".join(old) + "\n", "\n".join(new) + "\n")
        self.assertEqual(len(d["hunks"]), 2)
        for _, o, n, s in lines(d):
            if o is not None:
                self.assertEqual(old[o - 1], s)
            if n is not None:
                self.assertEqual(new[n - 1], s)

    def test_a_hunk_names_the_function_it_is_in(self):
        body = "".join(f"    x{i} = {i}\n" for i in range(20))
        d = diff(f"def run():\n{body}    return 1\n", f"def run():\n{body}    return 2\n")
        self.assertEqual(d["hunks"][0]["scope"], "def run():")

    # A bug: git does not read the .gitattributes that diff_file writes, because the
    # temporary folder is not a repository, so the Python rules for scopes are not used.
    @unittest.expectedFailure
    def test_a_hunk_inside_a_method_names_the_method_and_not_only_its_class(self):
        body = "".join(f"        x{i} = {i}\n" for i in range(20))
        d = diff(f"class A:\n    def run(self):\n{body}        return 1\n",
                 f"class A:\n    def run(self):\n{body}        return 2\n")
        self.assertEqual(d["hunks"][0]["scope"], "def run(self):")

    def test_tabs_become_four_spaces_and_windows_line_ends_are_dropped(self):
        d = diff("if x:\r\n\ty = 1\r\n", "if x:\r\n\ty = 2\r\n")
        self.assertEqual(lines(d), [
            ("ctx", 1, 1, "if x:"), ("del", 2, None, "    y = 1"), ("add", None, 2, "    y = 2")])

    def test_text_outside_ascii_survives(self):
        d = diff("s = 'a'\n", "s = 'naïve 雪 🐍'\n")
        self.assertIn(("add", None, 1, "s = 'naïve 雪 🐍'"), lines(d))

    def test_code_that_looks_like_diff_markup_is_kept_as_code(self):
        d = diff("a = 1\n-- b\n", "a = 1\n++ b\n@@ -1 +1 @@\n")
        self.assertEqual(lines(d), [
            ("ctx", 1, 1, "a = 1"), ("del", 2, None, "-- b"),
            ("add", None, 2, "++ b"), ("add", None, 3, "@@ -1 +1 @@")])

    def test_a_missing_newline_at_the_end_adds_no_line(self):
        d = diff("a = 1", "a = 2")
        self.assertEqual(lines(d), [("del", 1, None, "a = 1"), ("add", None, 1, "a = 2")])

    def test_a_file_can_start_or_end_empty(self):
        self.assertEqual(lines(diff("", "a = 1\n")), [("add", None, 1, "a = 1")])
        self.assertEqual(lines(diff("a = 1\n", "")), [("del", 1, None, "a = 1")])

    def test_an_unchanged_file_is_rejected(self):
        with self.assertRaisesRegex(Bad, "is unchanged between"):
            diff("a = 1\n", "a = 1\n")

    def test_a_file_added_or_deleted_by_the_change_is_rejected(self):
        for missing in (PARENT, ORIGINAL):
            hub = fakes.github()
            del hub.files[(missing, PATH)]
            with self.subTest(missing=missing[:2]), mock.patch.object(gh, "raw", hub.raw):
                with self.assertRaisesRegex(Bad, "must exist before and after"):
                    build_cases.diff_file(REPO, PARENT, ORIGINAL, PATH)


class FindTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = [diff("a = 1\nb = 2\nc = 3\n", "a = 1\nb = 5\nb2 = 6\nc = 3\n")]

    def find(self, **a):
        return build_cases.find(self.files, {"path": PATH, **a})

    def test_added_and_removed_lines_are_found_by_their_own_numbers(self):
        self.assertEqual(self.find(side="new", line=2, code="b = 5")["t"], "add")
        self.assertEqual(self.find(side="old", line=2, code="b = 2")["t"], "del")

    def test_an_unchanged_line_is_found_by_its_new_number_only(self):
        self.assertEqual(self.find(side="new", line=4, code="c = 3")["t"], "ctx")
        with self.assertRaisesRegex(Bad, "use side new"):
            self.find(side="old", line=3, code="c = 3")

    def test_the_code_must_match_apart_from_the_indent(self):
        self.assertEqual(self.find(side="new", line=2, code="\tb = 5  ")["n"], 2)
        for wrong in ("b = 2", "b=5", "B = 5", "b =", ""):
            with self.subTest(code=wrong), self.assertRaisesRegex(Bad, "annotation says"):
                self.find(side="new", line=2, code=wrong)

    def test_a_line_that_is_not_shown_is_rejected(self):
        for a in ({"side": "new", "line": 5}, {"side": "old", "line": 4}, {"side": "new", "line": 0},
                  {"side": "new", "line": 2, "path": "other.py"}):
            with self.subTest(a=a), self.assertRaisesRegex(Bad, "not visible in the diff"):
                self.find(code="b = 5", **a)

    def test_the_side_must_be_new_or_old(self):
        for side in ("both", "", None):
            with self.subTest(side=side), self.assertRaisesRegex(Bad, "side must be new or old"):
                self.find(side=side, line=2, code="b = 5")


class ShowTests(unittest.TestCase):
    def setUp(self):
        hub = fakes.github()
        for name in ("api", "raw"):
            patch = mock.patch.object(gh, name, getattr(hub, name))
            patch.start()
            self.addCleanup(patch.stop)
        self.annotation = fakes.bug()
        self.case = build_cases.build(self.annotation)

    def shown(self, blind):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            build_cases.show(self.case, blind=blind)
        return out.getvalue()

    def test_show_prints_the_line_numbers_an_annotation_needs(self):
        self.assertIn("     2        -     if items is None:", self.shown(blind=False))
        self.assertIn("     4      2       return sum(items)", self.shown(blind=False))
        self.assertIn(f"--- FIX {PATH} +2 -0", self.shown(blind=False))

    def test_the_blind_view_has_the_prompt_and_the_change_but_nothing_that_gives_the_answer(self):
        text, a = self.shown(blind=True), self.annotation
        self.assertIn(a["prompt"], text)
        self.assertIn("(1 other files, such as tests, are not shown)", text)
        self.assertIn("if items is None:", text)
        for secret in ("FIX", FIX, ORIGINAL, "github.com", a["hint"], a["happened"], a["why"], a["lesson"],
                       a["quote"], a["category"], *a["diagnosis"]["options"]):
            self.assertNotIn(secret, text)


if __name__ == "__main__":
    unittest.main()
