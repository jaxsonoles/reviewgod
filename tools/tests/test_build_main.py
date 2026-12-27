"""build_cases.main(): what each way of running the builder writes, prints and returns."""
import contextlib
import datetime as dt
import gzip
import io
import json
import re
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

import fakes
import build_cases
import check_bundle
import gh

DAILY_TS = "export const LAUNCH_DAY = '2026-12-16';\nexport const SEASON_DAYS = 28;\n"
OLD_BUNDLE = {"builtAt": "2026-01-01", "cases": []}
_REAL_API = gh.api
_REAL_SEASON = build_cases.current_season
_REAL_OTHERS = build_cases.others


def numbered(name, n):
    return [f"{name}_{i} = {i}" for i in range(n)]


class MainTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.annotations = self.root / "content" / "annotations"
        self.annotations.mkdir(parents=True)
        (self.root / "lib" / "game").mkdir(parents=True)
        (self.root / "lib" / "game" / "daily.ts").write_text(DAILY_TS, encoding="utf-8")
        self.bundle = self.root / "content" / "cases.json"
        self.licences = self.root / "content" / "licenses.json"
        self.hub = fakes.github()
        for target, name, value in (
            (build_cases, "ROOT", self.root), (build_cases, "ANNOTATIONS", self.annotations),
            (gh, "api", self.hub.api), (gh, "raw", self.hub.raw),
            (build_cases, "diff_file", fakes.remembered_diffs(self.hub)),
            (build_cases, "dt", fakes.frozen("2026-12-20T09:00:00")),
            # The day the season is worked out from. Tests that care set their own.
            (build_cases, "current_season", lambda: 1),
            # Most cases here are of the same commit. Tests of that rule read the folders.
            (build_cases, "others", lambda: self.hub.others),
        ):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def annotate(self, a, name=None):
        path = self.annotations / f"{name or a['id']}.json"
        path.write_text(json.dumps(a), encoding="utf-8")
        return str(path)

    def keep_old_bundle(self, bundle=OLD_BUNDLE):
        self.bundle.write_text(json.dumps(bundle), encoding="utf-8")
        self.licences.write_text("old licences", encoding="utf-8")

    def assert_nothing_written(self, bundle=OLD_BUNDLE):
        self.assertEqual(json.loads(self.bundle.read_text(encoding="utf-8")), bundle)
        self.assertEqual(self.licences.read_text(encoding="utf-8"), "old licences")

    def run_main(self, *args):
        out = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
        err = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
        with mock.patch.object(sys, "argv", ["build_cases.py", *args]), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = build_cases.main()
        out.flush()
        err.flush()
        self.stderr = err.buffer.getvalue().decode("utf-8").replace("\r\n", "\n")
        return code, out.buffer.getvalue().decode("utf-8").replace("\r\n", "\n")

    # Naming files only ever checks them.

    def test_naming_a_file_without_a_mode_checks_it_and_leaves_the_bundle_alone(self):
        path = self.annotate(fakes.bug(since=2))
        self.keep_old_bundle()
        code, out = self.run_main(path)
        self.assertEqual(code, 0)
        self.assertIn("1 ok, 0 rejected", out)
        self.assertNotIn("wrote", out)
        self.assert_nothing_written()

    def test_no_mode_writes_the_bundle_when_files_are_named(self):
        path = self.annotate(fakes.bug(since=2))
        for flags in (["--skip-bad"], ["--reshuffle"], ["--reshuffle", "--skip-bad"], ["--check"], ["--show"], ["--blind"]):
            with self.subTest(flags=flags):
                self.keep_old_bundle()
                code, _ = self.run_main(*flags, path)
                self.assertEqual(code, 0)
                self.assert_nothing_written()

    def test_naming_a_bad_file_fails_the_same_way_with_or_without_check(self):
        path = self.annotate(fakes.bug(hint=""))
        self.keep_old_bundle()
        self.assertEqual(self.run_main(path), self.run_main("--check", path))
        code, out = self.run_main(path)
        self.assertEqual(code, 1)
        self.assertIn("REJECTED click-total-none.json: Bad: hint is missing", out)
        self.assert_nothing_written()

    # Running with no files builds the bundle.

    def read_bundle(self):
        return json.loads(self.bundle.read_text(encoding="utf-8"))

    def test_with_no_files_every_annotation_is_built_and_written(self):
        self.annotate(fakes.bug(since=2))
        self.annotate(fakes.bug(id="another-case", since=2))
        code, out = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn("2 ok, 0 rejected\nwrote content/cases.json", out)
        self.assertEqual([c["id"] for c in self.read_bundle()["cases"]], ["another-case", "click-total-none"])
        self.assertEqual(self.read_bundle()["builtAt"], "2026-12-20")
        self.assertEqual(list(json.loads(self.licences.read_text(encoding="utf-8"))), [fakes.REPO])

    def test_a_full_build_asks_for_the_licence_file_past_the_cache(self):
        # The file can have been moved, or the branch in its address renamed, since the answer in the cache.
        self.annotate(fakes.bug(since=2))
        code, out = self.run_main()
        self.assertEqual(code, 0, out)
        self.assertIn(f"repos/{fakes.REPO}/license", self.hub.fresh)

    def test_one_bad_annotation_stops_the_whole_bundle(self):
        self.annotate(fakes.bug(since=2))
        self.annotate(fakes.bug(id="broken-case", why=""))
        self.keep_old_bundle()
        code, out = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn("1 ok, 1 rejected", out)
        self.assert_nothing_written()

    def test_skip_bad_writes_the_good_ones_and_still_reports_failure(self):
        self.annotate(fakes.bug(since=2))
        self.annotate(fakes.bug(id="broken-case", why=""))
        code, out = self.run_main("--skip-bad")
        self.assertEqual(code, 1)
        self.assertIn("REJECTED broken-case.json", out)
        self.assertEqual([c["id"] for c in self.read_bundle()["cases"]], ["click-total-none"])

    def test_check_show_and_blind_never_write_even_with_no_files_named(self):
        self.annotate(fakes.bug(since=2))
        self.keep_old_bundle()
        for mode in ("--check", "--show", "--blind"):
            with self.subTest(mode=mode):
                self.assertEqual(self.run_main(mode)[0], 0)
                self.assert_nothing_written()

    def test_show_prints_the_fix_and_blind_does_not(self):
        path = self.annotate(fakes.bug())
        self.assertIn("--- FIX", self.run_main("--show", path)[1])
        blind = self.run_main("--blind", path)[1]
        self.assertIn("--- CHANGE", blind)
        self.assertNotIn("--- FIX", blind)

    def test_split_reads_the_bundle_and_fetches_nothing(self):
        self.keep_old_bundle({"cases": [{"repo": "a/b", "pr": None, "difficulty": 2, "files": [], "hiddenFiles": 0, "kind": "clean"}]})
        code, out = self.run_main("--split")
        self.assertEqual(code, 0)
        self.assertRegex(out, r"a/b +0 +1")
        self.assertEqual(self.hub.asked, [])

    def test_an_unknown_option_prints_the_usage_and_returns_2(self):
        for option in ("--help", "--chekc"):
            with self.subTest(option=option):
                code, out = self.run_main(option)
                self.assertEqual(code, 2)
                self.assertIn("--skip-bad", out)
                self.assertEqual(self.hub.asked, [])

    # Ids.

    def test_the_id_must_match_the_file_name(self):
        code, out = self.run_main("--check", self.annotate(fakes.bug(), name="something-else"))
        self.assertEqual(code, 1)
        self.assertIn("REJECTED something-else.json: Bad: id must match the file name", out)

    def test_a_broken_character_in_the_id_is_told_once_and_by_its_name(self):
        path = self.annotate(fakes.bug(id="click-total-none\ud83d"), name="click-total-none")
        why = "id has a broken character, which cannot be written as UTF-8: '\\ud83d'"
        code, out = self.run_main("--check", path)
        self.assertEqual(code, 1)
        self.assertIn(f"REJECTED click-total-none.json: Bad: {why}\n", out)
        self.assertTrue(self.run_main("--show", path)[1].endswith(f"REJECTED click-total-none.json:\n  - {why}\n0 ok, 1 rejected\n"))

    def test_a_file_without_an_id_or_that_is_no_object_is_refused_in_words(self):
        without = {k: v for k, v in fakes.bug().items() if k != "id"}
        path = self.annotations / "click-total-none.json"
        self.keep_old_bundle()
        for a, why in ((without, "id is missing"), *((fakes.bug(id=i), "id is missing") for i in (None, 5, "", " ", ["click-total-none"])),
                       *((x, "annotation must be a JSON object") for x in ([], [fakes.bug()], "id", 5, None, True))):
            path.write_text(json.dumps(a), encoding="utf-8")
            for args in (["--check", str(path)], ["--check"], [], ["--only", path.stem]):
                with self.subTest(a=a, args=args):
                    self.assertEqual(self.run_main(*args), (1, f"REJECTED click-total-none.json: Bad: {why}\n0 ok, 1 rejected\n"))
                    self.assertEqual(self.hub.asked, [])
                    self.assert_nothing_written()
            for mode in ("--show", "--blind"):
                with self.subTest(a=a, mode=mode):
                    code, out = self.run_main(mode, str(path))
                    self.assertEqual(code, 1)
                    if not isinstance(a, dict):
                        self.assertIn(f"REJECTED click-total-none.json: Bad: {why}\n", out)
                    elif mode == "--show":
                        self.assertTrue(out.endswith(f"REJECTED click-total-none.json:\n  - {why}\n0 ok, 1 rejected\n"), out)
                    else:
                        self.assertIn("REJECTED click-total-none.json: 1 check failed", out)
            self.hub.asked.clear()

    def test_an_id_may_be_used_once(self):
        path = self.annotate(fakes.bug())
        code, out = self.run_main("--check", path, path)
        self.assertEqual(code, 1)
        self.assertIn("REJECTED click-total-none.json: Bad: duplicate id", out)
        self.assertIn("1 ok, 1 rejected", out)

    def test_a_broken_annotation_is_rejected_by_name_and_the_rest_are_still_checked(self):
        bad = {"not-json": "{", "a-list": "[]", "no-id": "{}", "no-repo": '{"id": "no-repo"}',
               "bad-commit": json.dumps(fakes.bug(id="bad-commit", original="f" * 40))}
        for name, text in bad.items():
            (self.annotations / f"{name}.json").write_text(text, encoding="utf-8")
        self.annotate(fakes.bug())
        code, out = self.run_main("--check")
        self.assertEqual(code, 1)
        self.assertIn(f"1 ok, {len(bad)} rejected", out)
        for name in bad:
            self.assertIn(f"REJECTED {name}.json", out)

    # --only builds one case again and leaves the others alone.

    def library(self, *more):
        """A written bundle of a bug case and a clean case. Upstream, the clean case then stops building."""
        for a in (fakes.bug(since=2), fakes.clean(since=2, original=fakes.FIX), *more):
            self.annotate(a)
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        code, out = self.run_main()
        self.assertEqual(code, 0, out)
        self.hub.files[(fakes.HEAD, fakes.PATH)] = "nothing is left of it\n"
        for target in (build_cases, check_bundle):
            patch = mock.patch.object(target, "dt", fakes.frozen("2026-12-25T09:00:00"))
            patch.start()
            self.addCleanup(patch.stop)
        self.hub.asked.clear()
        self.before = self.read_bundle()
        self.texts = self.licences.read_bytes()
        return self.bundle.read_bytes()

    def only(self, *ids, refused=None):
        """Run --only. It must be refused with this reason and write nothing, or be accepted by both checks of the bundle."""
        files = self.bundle.read_bytes(), self.licences.read_bytes()
        code, out = self.run_main("--only", *ids)
        self.assertNotIn("Traceback", out + self.stderr)
        if refused is not None:
            self.assertIn(refused, out)
            self.assertNotEqual(code, 0)
            self.assertEqual((self.bundle.read_bytes(), self.licences.read_bytes()), files)
            return
        self.assertEqual(code, 0, out)
        after, annotations = self.read_bundle(), check_bundle.read_annotations(self.annotations)
        licences = json.loads(self.licences.read_text(encoding="utf-8"))
        today = dt.date(2026, 12, 25)
        self.assertEqual(check_bundle.offline(after, annotations)[0] + check_bundle.licence_problems(licences, after), [])
        problems, changed = check_bundle.against_base(after, self.before, annotations, today)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(problems + check_bundle.online(changed, annotations, today), [])
        self.assertLessEqual({c["id"] for c in changed}, set(ids))
        return after

    def test_a_correction_is_built_while_a_clean_case_of_another_kind_no_longer_builds(self):
        old = self.library(fakes.bug(id="another-case", since=2))
        self.annotate(fakes.bug(since=2, why="sum(None) raises a TypeError, always."))
        self.assertEqual(self.run_main()[0], 1)  # the full build is stuck
        self.assertEqual(self.bundle.read_bytes(), old)
        self.hub.asked.clear()
        after = self.only("click-total-none")
        self.assertNotIn(f"repos/{fakes.REPO}/commits/HEAD", self.hub.asked)
        self.assertNotIn(f"repos/{fakes.REPO}/license", self.hub.asked)
        self.assertEqual([c["id"] for c in after["cases"]], ["another-case", "click-total-none", "click-total-simplify"])
        self.assertEqual([after["cases"][0], after["cases"][2]], [self.before["cases"][0], self.before["cases"][2]])
        self.assertEqual(after["cases"][1], {**self.before["cases"][1], "why": "sum(None) raises a TypeError, always."})
        self.assertEqual((after["builtAt"], after["retired"]), ("2026-12-25", []))
        self.assertEqual(self.licences.read_bytes(), self.texts)

    def test_one_clean_case_can_be_built_again_too(self):
        self.library({**fakes.clean(since=2, original=fakes.FIX), "id": "also-clean"})
        self.hub.responses[f"repos/{fakes.REPO}/commits/HEAD"] |= fakes.commit(fakes.HEAD, "x", "2026-12-01T00:00:00Z", [], [])
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        after = self.only("also-clean")
        self.assertEqual([c["outcome"].get("checked") for c in after["cases"]], ["2026-12-25", None, "2026-12-20"])

    def test_the_result_is_what_a_full_build_makes(self):
        old = self.library()
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        with mock.patch.object(build_cases, "dt", fakes.frozen("2026-12-20T09:00:00")):
            for args in (["click-total-none"], ["click-total-simplify"], ["click-total-none", "--only", "click-total-simplify"],
                         ["click-total-none", "click-total-none"]):
                with self.subTest(args=args):
                    self.assertEqual(self.run_main("--only", *args)[0], 0)
                    self.assertEqual(self.bundle.read_bytes(), old)
                    self.assertEqual(self.licences.read_bytes(), self.texts)

    def test_a_case_that_is_rejected_writes_nothing(self):
        self.library()
        self.only("click-total-simplify", refused="REJECTED click-total-simplify.json: Bad: no longer on the main branch")
        self.annotate(fakes.bug(since=2, why=""))
        self.only("click-total-none", refused="why is missing")
        self.only("typo", refused="REJECTED typo.json: Bad: there is no such file")

    def test_a_change_to_another_annotation_is_not_left_behind(self):
        self.library(fakes.bug(id="another-case", since=2))
        for name in ("another-case", "click-total-none"):
            self.annotate(fakes.bug(id=name, since=2, hint="Which items?"))
        self.only("click-total-none", refused='another-case: hint is "What can items be?", but should be "Which items?"')
        self.only("click-total-none", "another-case")

    def test_a_correction_does_not_change_when_a_case_is_dealt(self):
        self.library()
        for changes in ({"since": 1}, {"since": 3}):
            self.annotate(fakes.bug(**{"since": 2, **changes}))
            with self.subTest(changes=changes):
                self.only("click-total-none", refused=f"click-total-none had since 2 and now has {changes['since']}")
        self.annotate(fakes.bug(since=2, difficulty=3))
        with mock.patch.object(build_cases, "current_season", lambda: 2):
            self.only("click-total-none", refused="click-total-none had difficulty 1 and now has 3")
        self.only("click-total-none")  # nobody has been dealt season 2 yet

    def test_a_season_that_begins_in_three_days_counts_as_dealt(self):
        self.library()
        self.annotate(fakes.bug(id="a-new-case", since=2))
        # Season 2 begins on 2027-01-13, first at UTC+14, where that day begins at 10:00 on the 12th in UTC.
        for moment, refused in (("2027-01-09T10:00:00", True), ("2027-01-09T09:59:59", False)):
            with self.subTest(moment=moment), mock.patch.object(build_cases, "current_season", _REAL_SEASON), \
                    mock.patch.object(build_cases, "dt", fakes.frozen(moment)):
                code, out = self.run_main("--only", "a-new-case")
                self.assertEqual(code, int(refused), out)
                self.assertEqual('a-new-case is new and would join a season already dealt. Give it "since": 3 or later' in out, refused)

    def test_the_margin_is_the_one_of_the_schedule_check(self):
        source = (Path(build_cases.__file__).parent / "check_schedule.ts").read_text(encoding="utf-8")
        self.assertIn(f"export const MARGIN_DAYS = {build_cases.SEASON_MARGIN_DAYS};", source)

    def test_retired_cases_stay_retired_until_they_come_back(self):
        gone = self.annotate(fakes.bug(id="gone", since=2))
        self.library()
        text = Path(gone).read_text(encoding="utf-8")
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        Path(gone).unlink()
        self.only("click-total-none", refused="gone: content/annotations/gone.json does not exist")
        self.assertEqual(self.run_main()[0], 0)
        self.before = self.read_bundle()
        self.assertEqual([c["id"] for c in self.before["retired"]], ["gone"])
        self.annotate(fakes.bug(since=2, hint="Which items?"))
        self.assertEqual(self.only("click-total-none")["retired"], self.before["retired"])
        self.before = self.read_bundle()
        Path(gone).write_text(text, encoding="utf-8")
        after = self.only("gone")
        self.assertEqual(([c["id"] for c in after["cases"]], after["retired"]),
                         (["click-total-none", "click-total-simplify", "gone"], []))

    def test_licences_are_fetched_only_for_a_project_that_is_new_and_dropped_with_its_last_case(self):
        flask = "pallets/flask"
        self.library()
        for path in list(self.hub.responses):
            self.hub.responses[path.replace(fakes.REPO, flask)] = self.hub.responses[path]
        self.hub.responses[f"repos/{flask}/license"] = {"path": "LICENSE.txt", "html_url": f"https://github.com/{flask}/blob/main/LICENSE.txt"}
        self.hub.asked.clear()
        self.annotate(fakes.bug(id="flask-case", repo=flask, since=2))
        self.only("flask-case")
        # Once to see that there is one, before the case is built, and once for its text.
        self.assertEqual([a for a in self.hub.asked if a.endswith("/license")], [f"repos/{flask}/license"] * 2)
        texts = json.loads(self.licences.read_text(encoding="utf-8"))
        self.assertEqual(list(texts), [fakes.REPO, flask])
        self.assertEqual(texts[fakes.REPO], json.loads(self.texts)[fakes.REPO])
        self.before = self.read_bundle()
        self.annotate(fakes.bug(id="flask-case", since=2))
        self.only("flask-case")
        self.assertEqual(self.licences.read_bytes(), self.texts)

    def test_a_licence_or_notice_that_is_not_utf_8_is_refused_by_name_and_the_check_says_the_same(self):
        flask = "pallets/flask"
        for path in list(self.hub.responses):
            self.hub.responses[path.replace(fakes.REPO, flask)] = self.hub.responses[path]
        self.hub.responses[f"repos/{flask}/license"] = {"path": "LICENSE.txt", "html_url": f"https://github.com/{flask}/blob/main/LICENSE.txt"}
        self.library()
        self.annotate(fakes.bug(id="flask-case", repo=flask, since=2))
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE  # the full build works too
        files, before = dict(self.hub.files), self.both()
        for name in ("LICENSE.txt", "NOTICE.md"):
            self.hub.files = {**files, (fakes.HEAD, name): "Copyright Jos\u00e9".encode("latin-1")}
            for repo, args in ((fakes.REPO, []), (flask, ["--only", "flask-case"])):
                with self.subTest(name=name, args=args):
                    code, out = self.run_main(*args)
                    self.assertEqual((code, self.both()), (1, before))
                    (said,) = re.findall(r"^NOT WRITTEN: (.*)$", out, re.M)
                    self.assertIn(f"{name} of {repo} is not UTF-8 text (byte 0xe9 at position 13)", said)
                    self.assertIn("ask in an issue", said)
                    licence = {repo: {**json.loads(self.texts)[fakes.REPO], "url": f"https://github.com/{repo}/blob/main/LICENSE.txt"}}
                    for known in (set(), {repo}):
                        self.assertEqual(check_bundle.online_licences(licence, dt.date(2026, 12, 25), known), [f"{repo}: {said}"])

    def test_a_licence_or_notice_that_cannot_be_downloaded_is_refused_by_name_and_the_check_says_the_same(self):
        flask = "pallets/flask"
        for path in list(self.hub.responses):
            self.hub.responses[path.replace(fakes.REPO, flask)] = self.hub.responses[path]
        self.hub.responses[f"repos/{flask}/license"] = {"path": "LICENSE.txt", "html_url": f"https://github.com/{flask}/blob/main/LICENSE.txt"}
        self.library()
        self.annotate(fakes.bug(id="flask-case", repo=flask, since=2))
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE  # the full build works too
        files, before = dict(self.hub.files), self.both()
        for name, answer in (("LICENSE.txt", 451), ("LICENSE.txt", 422), ("LICENSE.txt", 404), ("NOTICE", 451), ("NOTICE.md", 422)):
            self.hub.files = {**files, (fakes.HEAD, name): answer}
            for repo, args in ((fakes.REPO, []), (flask, ["--only", "flask-case"])):
                with self.subTest(name=name, answer=answer, args=args):
                    code, out = self.run_main(*args)
                    self.assertEqual((code, self.both()), (1, before))
                    (said,) = re.findall(r"^NOT WRITTEN: (.*)$", out, re.M)
                    for part in (name, repo, "cannot be downloaded", "ask in an issue", *([] if answer == 404 else [str(answer)])):
                        self.assertIn(part, said)
                    licence = {repo: {**json.loads(self.texts)[fakes.REPO], "url": f"https://github.com/{repo}/blob/main/LICENSE.txt"}}
                    self.assertEqual(check_bundle.online_licences(licence, dt.date(2026, 12, 25)), [f"{repo}: {said}"])
                    if answer != 404:  # a licence file that was only moved does not fail one that came in before
                        self.assertEqual(check_bundle.online_licences(licence, dt.date(2026, 12, 25), {repo}), [f"{repo}: {said}"])

    def test_a_project_whose_newest_commit_cannot_be_asked_for_stops_a_full_build_by_name(self):
        self.annotate(fakes.bug(since=2))
        self.keep_old_bundle()
        for answer in (404, 451, 422):
            self.hub.responses[f"repos/{fakes.REPO}/commits/HEAD"] = answer
            with self.subTest(answer=answer):
                code, out = self.run_main()
                self.assertEqual(code, 1)
                self.assertIn(f"NOT WRITTEN: GitHub does not give the newest commit of {fakes.REPO}, so its licence file LICENSE.txt cannot be downloaded", out)
                self.assert_nothing_written()

    def test_a_project_without_a_licence_file_is_refused_by_name_and_the_check_says_the_same(self):
        flask = "pallets/flask"
        for path in list(self.hub.responses):
            self.hub.responses[path.replace(fakes.REPO, flask)] = self.hub.responses[path]
        self.library()
        path = self.annotate(fakes.bug(id="flask-case", repo=flask, since=2))
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE  # the full build works too
        before = self.both()
        self.assertEqual(self.run_main("--check", path)[0], 0)
        del self.hub.responses[f"repos/{flask}/license"]
        said = set()
        for args in ([], ["--only", "flask-case"], ["--check", path], ["--show", path]):
            with self.subTest(args=args):
                code, out = self.run_main(*args)
                self.assertEqual((code, self.both()), (1, before))
                self.assertRegex(out, r"REJECTED flask-case\.json:")
                self.assertEqual("--- CHANGE" in out, "--show" in args)
                said |= set(re.findall(rf"GitHub does not have a licence file for {flask}, .*", out))
        (said,) = said
        licence = {flask: {**json.loads(self.texts)[fakes.REPO], "url": f"https://github.com/{flask}/blob/main/LICENSE.txt"}}
        self.assertEqual(check_bundle.online_licences(licence, dt.date(2026, 12, 25)), [f"{flask}: {said}"])

    def test_a_full_build_refuses_a_licence_or_notice_without_text_in_the_words_of_the_check(self):
        self.annotate(fakes.bug(since=2))
        self.keep_old_bundle()
        for name, part in (("LICENSE.txt", "text"), ("NOTICE", "notice")):
            with self.subTest(name=name), mock.patch.dict(self.hub.files, {(fakes.HEAD, name): " \n"}):
                code, out = self.run_main()
                self.assertEqual(code, 1)
                self.assertIn(f"NOT WRITTEN: the bundle would not be right:\n  - {fakes.REPO}: {part} has no text in it\n", out)
                self.assert_nothing_written()

    def test_a_licence_file_that_is_gone_since_the_last_build_stops_a_full_build_by_name(self):
        self.library()
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        before = self.both()
        del self.hub.responses[f"repos/{fakes.REPO}/license"]
        code, out = self.run_main()
        self.assertEqual((code, self.both()), (1, before))
        self.assertIn(f"2 ok, 0 rejected\nNOT WRITTEN: GitHub does not have a licence file for {fakes.REPO}, ", out)

    def test_github_is_not_asked_whether_a_project_in_the_bundle_has_a_licence_file(self):
        self.library()
        for mode in ("--check", "--show", "--blind"):
            self.assertEqual(self.run_main(mode, str(self.annotations / "click-total-none.json"))[0], 0)
        annotations = check_bundle.read_annotations(self.annotations)
        self.assertEqual(check_bundle.online(self.before["cases"][:1], annotations, dt.date(2026, 12, 25)), [])
        self.assertNotIn(f"repos/{fakes.REPO}/license", self.hub.asked)

    def check_against(self, base):
        """check_bundle.py --base, where the base has these two files. GitHub answers as before."""
        cases, licences = (json.loads(b.decode("utf-8")) for b in base)
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        self.hub.responses[f"repos/{fakes.REPO}/commits"] = []  # the licence files have no older version
        out = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
        with mock.patch.object(check_bundle, "ROOT", self.root), mock.patch.object(check_bundle, "bundle_of", lambda _: cases), \
                mock.patch.object(check_bundle, "licences_of", lambda _: licences), \
                mock.patch.object(sys, "argv", ["check_bundle.py", "--base", "x"]), contextlib.redirect_stdout(out), \
                mock.patch.dict("os.environ"):
            code = check_bundle.main()
        out.flush()
        return code, out.buffer.getvalue().decode("utf-8").replace("\r\n", "\n")

    def both(self):
        return self.bundle.read_bytes(), self.licences.read_bytes()

    def test_a_revert_is_refused_until_its_case_is_built_again_as_the_message_says(self):
        self.library()
        old = self.both()
        self.annotate(fakes.bug(since=2, hint="Which items?"))
        self.only("click-total-none")
        merged = self.both()
        # git revert puts all three files back.
        self.annotate(fakes.bug(since=2))
        self.bundle.write_bytes(old[0])
        code, out = self.check_against(merged)
        self.assertEqual(code, 1)
        self.assertIn("builtAt is 2026-12-20, but it was 2026-12-25", out)
        command = re.search(r"take back an earlier change.*: python tools/build_cases\.py (--only) ID$", out, re.M)
        self.assertIsNotNone(command, out)
        self.assertEqual(self.run_main(command[1], "click-total-none")[0], 0)
        self.assertEqual(self.check_against(merged)[0], 0)
        self.assertEqual(self.read_bundle()["cases"], json.loads(old[0])["cases"])

    def test_the_printed_steps_repair_a_wrong_licence_and_a_wrong_case(self):
        self.library()
        master = self.both()
        self.annotate(fakes.bug(since=2, hint="Which items?"))
        self.bundle.write_text(self.bundle.read_text(encoding="utf-8").replace("What can items be?", "Edited by hand."), encoding="utf-8")
        self.licences.write_text(self.licences.read_text(encoding="utf-8").replace("BSD licence", "Do what you like"), encoding="utf-8")
        for problem in ("Edited by hand.", "Do what you like"):
            code, out = self.check_against(master)
            self.assertEqual(code, 1)
            self.assertIn(problem, out)
            steps = dict(re.findall(r"^  (\d)\. (.*)$", out, re.M))
            for name in re.findall(r"content/(\w+\.json)", steps["2"]):
                (self.root / "content" / name).write_bytes(master[name == "licenses.json"])
            args = re.search(r"python tools/build_cases\.py (--only ID)", steps["3"])[1].replace("ID", "click-total-none")
            self.assertEqual(self.run_main(*args.split())[0], 0)
            if problem == "Edited by hand.":  # the licence again, now with nothing else wrong
                self.assertEqual(self.check_against(master)[0], 0)
                self.licences.write_text(self.licences.read_text(encoding="utf-8").replace("BSD licence", "Do what you like"), encoding="utf-8")
        self.assertEqual(self.check_against(master)[0], 0)
        self.assertEqual(self.licences.read_bytes(), master[1])

    def test_licences_in_another_order_are_put_back_in_order(self):
        flask = "pallets/flask"
        for path in list(self.hub.responses):
            self.hub.responses[path.replace(fakes.REPO, flask)] = self.hub.responses[path]
        self.hub.responses[f"repos/{flask}/license"] = {"path": "LICENSE.txt", "html_url": f"https://github.com/{flask}/blob/main/LICENSE.txt"}
        self.library(fakes.bug(id="flask-case", repo=flask, since=2))
        texts = json.loads(self.texts)
        self.licences.write_text(json.dumps(dict(reversed(texts.items())), indent=1, ensure_ascii=False), encoding="utf-8")
        self.only("click-total-none")
        self.assertEqual(self.licences.read_bytes(), self.texts)

    def test_only_needs_a_bundle_that_can_be_read(self):
        self.library()
        self.bundle.write_text("<<<<<<< HEAD\n", encoding="utf-8")
        self.only("click-total-none", refused="Take content/cases.json and content/licenses.json from the newest master")

    def test_only_takes_ids_and_no_other_options(self):
        self.library()
        self.only("content/annotations/click-total-none.json", refused="--only takes the id of a case")
        for args in ([], ["--reshuffle", "click-total-none"], ["--skip-bad", "click-total-none"]):
            with self.subTest(args=args):
                self.only(*args, refused="--only ID ID")
        self.assertEqual(self.hub.asked, [])

    # Shifts already dealt.

    def test_a_new_case_in_the_current_season_is_refused_with_the_number_to_use(self):
        self.annotate(fakes.bug(since=3))
        self.keep_old_bundle()
        with mock.patch.object(build_cases, "current_season", lambda: 3):
            code, out = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn("NOT WRITTEN", out)
        self.assertIn("click-total-none", out)
        self.assertIn('"since": 4', out)
        self.assert_nothing_written()

    def at(self, moment):
        """The real season at a moment in UTC. Season 2 begins on 2027-01-13."""
        for name, value in (("current_season", _REAL_SEASON), ("dt", fakes.frozen(moment))):
            patch = mock.patch.object(build_cases, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def test_three_days_before_a_season_a_new_case_needs_the_one_after_it(self):
        self.at("2027-01-10T09:00:00")
        self.keep_old_bundle()
        for since, ok in ((2, False), (3, True)):
            self.annotate(fakes.bug(since=since))
            with self.subTest(since=since):
                code, out = self.run_main()
                self.assertEqual(code, 0 if ok else 1, out)
                self.assertEqual('click-total-none is new and would join a season already dealt. Give it "since": 3 or later' in out, not ok)
                if not ok:
                    self.assert_nothing_written()

    def test_the_command_in_the_guide_prints_the_season_the_builder_asks_for(self):
        guide = (Path(build_cases.__file__).parent.parent / "CONTRIBUTING.md").read_text(encoding="utf-8")
        (command,) = re.findall(r'^python -c "(import sys; .*)"$', guide, re.M)
        self.at("2027-01-10T09:00:00")
        with contextlib.redirect_stdout(io.StringIO()) as out, mock.patch.object(sys, "path", list(sys.path)):
            exec(command, {})
        self.assertEqual(out.getvalue(), "3\n")

    def test_a_full_build_does_not_change_the_kind_or_difficulty_of_a_case_that_was_dealt(self):
        self.annotate(fakes.bug(since=2))
        self.run_main()
        before = self.bundle.read_bytes()
        clean = {**fakes.clean(since=2), "id": "click-total-none"}
        for a, why in ((fakes.bug(since=2, difficulty=3), "had difficulty 1 and now has 3"), (clean, "had kind bug and now has clean")):
            self.annotate(a)
            with self.subTest(why=why):
                with mock.patch.object(build_cases, "current_season", lambda: 2):
                    code, out = self.run_main()
                self.assertEqual((code, self.bundle.read_bytes()), (1, before))
                self.assertIn(f"click-total-none {why}, which decides when it is dealt", out)
                self.assertIn("Put it back, or ask in an issue", out)
        self.assertEqual(self.run_main()[0], 0)  # in season 1 nobody has been dealt it yet

    def test_a_case_is_not_taken_out_of_a_season_that_begins_within_three_days(self):
        self.annotate(fakes.bug(id="another-case", since=1))
        gone = self.annotate(fakes.bug(since=2))
        self.assertEqual(self.run_main("--reshuffle")[0], 0)
        before = self.both()
        for rejected in (False, True):  # its file is gone, or --skip-bad leaves it out
            self.annotate(fakes.bug(since=2, why="")) if rejected else Path(gone).unlink()
            args = ["--skip-bad"] if rejected else []
            with self.subTest(rejected=rejected):
                self.at("2027-01-10T09:00:00")
                code, out = self.run_main(*args)
                self.assertEqual((code, self.both()), (1, before), out)
                self.assertIn("NOT WRITTEN: this would change shifts already dealt:\n  - click-total-none is in the bundle and would be taken out", out)
                self.assertIn("Put content/annotations/click-total-none.json back", out)
                self.assertIn('Only a case with "since": 3 or later can be taken out now', out)
                self.assertNotIn("another-case is", out)
                self.at("2027-01-09T09:00:00")  # four days before
                self.assertEqual(self.run_main(*args)[0], int(rejected))
                self.assertEqual([c["id"] for c in self.read_bundle()["retired"]], ["click-total-none"])
            for path, content in zip((self.bundle, self.licences), before):
                path.write_bytes(content)

    def test_reshuffle_writes_it_anyway(self):
        self.annotate(fakes.bug(since=1))
        self.keep_old_bundle()
        code, _ = self.run_main("--reshuffle")
        self.assertEqual(code, 0)
        self.assertEqual(self.read_bundle()["cases"][0]["since"], 1)

    def test_rebuilding_an_unchanged_library_is_allowed_in_any_season(self):
        self.annotate(fakes.bug(since=1))
        self.run_main("--reshuffle")
        with mock.patch.object(build_cases, "current_season", lambda: 9):
            self.assertEqual(self.run_main()[0], 0)

    def test_a_case_that_is_removed_leaves_its_facts_behind_for_old_saves(self):
        self.annotate(fakes.bug(id="another-case", since=2))
        gone = self.annotate(fakes.bug(since=2))
        self.run_main()
        Path(gone).unlink()
        for _ in range(2):  # and they are still there after the next build
            self.run_main()
            self.assertEqual(self.read_bundle()["retired"], [
                {"id": "click-total-none", "repo": fakes.REPO, "kind": "bug", "category": "none-handling",
                 "difficulty": 1, "daysLive": 12}])

    # Whatever fails while the bundle is written, both files stay as they were.

    def content(self):
        """Every file next to the bundle, so that a file for the time of writing is not left behind."""
        return {p.name: p.read_bytes() for p in self.bundle.parent.iterdir() if p.is_file()}

    def failing(self, what, name, error):
        """The first of these steps that has to do with the file of this name fails."""
        target = {"write_text": Path, "replace": build_cases.os, "copyfile": build_cases.shutil}[what]
        real = getattr(target, what)

        def call(*args, **options):
            if any(Path(a).name.startswith(name) for a in args[:2 if what == "replace" else 1]):
                if what == "write_text":
                    real(args[0], args[1][:10], **options)  # the disk is full half way
                raise error
            return real(*args, **options)
        return mock.patch.object(target, what, call)

    def ready_to_write(self):
        """A bundle that --only and a full build would both write anew, with another file of licences too."""
        self.library()
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        self.annotate(fakes.bug(since=2, why="sum(None) raises a TypeError, always."))
        self.licences.write_text(json.dumps(json.loads(self.licences.read_text(encoding="utf-8"))), encoding="utf-8")

    def test_when_one_file_cannot_be_written_neither_is_changed(self):
        self.ready_to_write()
        before = self.content()
        for args in ([], ["--only", "click-total-none"]):
            for what in ("write_text", "copyfile", "replace"):
                for name in ("cases.json", "licenses.json"):
                    with self.subTest(args=args, what=what, name=name):
                        with self.failing(what, name, OSError(28, "No space left on device")):
                            code, out = self.run_main(*args)
                        self.assertEqual(code, 1)
                        self.assertNotIn("wrote", out)
                        self.assertEqual(self.stderr, "content/cases.json and content/licenses.json cannot be written "
                                                      "([Errno 28] No space left on device). Nothing was written.\n")
                        self.assertEqual(self.content(), before)
                    with self.subTest("stopped by hand", args=args, what=what, name=name):
                        with self.failing(what, name, KeyboardInterrupt()), self.assertRaises(KeyboardInterrupt):
                            self.run_main(*args)
                        self.assertEqual(self.content(), before)
        for args in (["--only", "click-total-none"], []):
            self.assertEqual(self.run_main(*args)[0], 0)
            self.assertEqual(set(self.content()), set(before))
        self.assertNotEqual(self.both(), (before["cases.json"], before["licenses.json"]))

    def test_the_first_build_that_cannot_write_leaves_no_file(self):
        self.annotate(fakes.bug(since=2))
        for name in ("cases.json", "licenses.json"):
            with self.subTest(name), self.failing("replace", name, PermissionError(13, "Permission denied")):
                self.assertEqual(self.run_main()[0], 1)
                self.assertEqual(self.content(), {})

    def test_a_file_that_was_read_only_does_not_stop_the_builds_after_it(self):
        # Windows refuses to put a file in the place of a read-only one. Elsewhere the first build writes, and this passes.
        self.ready_to_write()
        both = (self.bundle, self.licences)
        self.addCleanup(lambda: [p.chmod(0o644) for p in self.bundle.parent.iterdir() if p.is_file()])
        for args in ([], ["--only", "click-total-none"]):
            with self.subTest(args=args):
                for p in both:
                    p.chmod(0o444)
                before = self.content()
                if self.run_main(*args)[0]:
                    self.assertEqual(self.content(), before)
                for p in both:
                    p.chmod(0o644)
                self.assertEqual(self.run_main(*args)[0], 0, self.stderr)
                self.assertEqual(set(self.content()), {"cases.json", "licenses.json"})

    def test_a_leftover_that_is_a_folder_stops_the_build_and_changes_nothing(self):
        self.ready_to_write()
        before = self.content()
        (self.bundle.parent / "cases.json.old").mkdir()
        self.assertEqual(self.run_main()[0], 1)
        self.assertTrue(self.stderr.endswith("Nothing was written.\n"), self.stderr)
        self.assertEqual(self.content(), before)
        self.assertTrue(self.bundle.is_file())

    def test_a_file_that_cannot_be_put_back_is_told_and_its_old_text_is_kept(self):
        self.ready_to_write()
        old, real = self.bundle.read_bytes(), build_cases.os.replace

        def only_the_first(source, target):
            if Path(source).name != "cases.json.new":
                raise PermissionError(13, "Permission denied")
            real(source, target)

        with mock.patch.object(build_cases.os, "replace", only_the_first):
            self.assertEqual(self.run_main()[0], 1)
        self.assertRegex(self.stderr, r"\Acontent/cases\.json is new, .* cannot be put back .* is in content/cases\.json\.old, .*\n\Z")
        self.assertEqual(self.content()["cases.json.old"], old)
        self.assertEqual(set(self.content()), {"cases.json", "licenses.json", "cases.json.old"})

    def test_a_text_that_cannot_be_written_is_refused_in_every_mode_and_changes_nothing(self):
        self.ready_to_write()
        before = self.content()
        path = self.annotate(fakes.bug(since=2, prompt="It adds \ud83d up."))
        why = "prompt has a broken character, which cannot be written as UTF-8: '\\ud83d'"
        for args in ([], ["--check", path], ["--check"], ["--only", "click-total-none"]):
            with self.subTest(args=args):
                code, out = self.run_main(*args)
                self.assertEqual(code, 1)
                self.assertIn(f"REJECTED click-total-none.json: Bad: {why}\n", out)
        self.assertTrue(self.run_main("--show", path)[1].endswith(f"REJECTED click-total-none.json:\n  - {why}\n0 ok, 1 rejected\n"))
        code, out = self.run_main("--blind", path)
        self.assertEqual(code, 1)
        self.assertIn("\nIt adds \\ud83d up.\n", out)
        self.assertTrue(out.endswith("REJECTED click-total-none.json: 1 check failed (run --show or --check to see them)\n0 ok, 1 rejected\n"), out)
        self.assertEqual(self.content(), before)

    def test_a_broken_character_that_no_rule_sees_stops_the_writing_only(self):
        self.ready_to_write()
        old = self.read_bundle()
        old["retired"] = [{"id": "gone\ud83d", "repo": fakes.REPO, "kind": "clean", "category": None, "difficulty": 1, "daysLive": None}]
        self.bundle.write_text(json.dumps(old), encoding="utf-8")
        before = self.content()
        for args in ([], ["--only", "click-total-none"]):
            with self.subTest(args=args):
                self.assertEqual(self.run_main(*args)[0], 1)
                self.assertRegex(self.stderr, r"\Acontent/cases\.json and content/licenses\.json cannot be written \(.*surrogates.*\)\. Nothing was written\.\n\Z")
                self.assertEqual(self.content(), before)

    # The same key twice, of which json keeps the last.

    def test_a_key_that_is_there_twice_is_refused_by_name_and_blind_does_not_name_it(self):
        self.library()
        before = self.content()
        path = self.annotations / "click-total-none.json"
        good = json.dumps(fakes.bug(since=2))
        for text, key in (('{"answer": [], ' + good[1:], "'answer' is there more than once"),
                          (good[:-1] + ', "fix": "' + fakes.FIX + '"}', "'fix' is there more than once"),
                          (good.replace('"line": 2', '"line": 9, "line": 2', 1), "'line' is there more than once in entry 1 of answer"),
                          ('{"id": "another", ' + good[1:], "'id' is there more than once"),
                          (good[:-1] + ', "id": "another"}', "'id' is there more than once"),
                          (good[:-1] + ', "id": []}', "'id' is there more than once")):
            path.write_text(text, encoding="utf-8")
            for args in (["--check", str(path)], ["--only", path.stem], []):
                with self.subTest(key=key, args=args):
                    code, out = self.run_main(*args)
                    self.assertEqual(code, 1)
                    self.assertIn(f"REJECTED click-total-none.json: Bad: key {key}\n", out)
            with self.subTest(key=key):
                out = self.run_main("--show", str(path))[1]
                self.assertIn("--- CHANGE", out)
                self.assertTrue(out.endswith(f"REJECTED click-total-none.json:\n  - key {key}\n0 ok, 1 rejected\n"), out)
                out = self.run_main("--blind", str(path))[1]
                self.assertIn("REJECTED click-total-none.json: 1 check failed", out)
                self.assertNotIn("more than once", out)
        self.assertEqual(self.content(), before)

    def test_only_refuses_a_key_that_is_there_twice_in_another_annotation(self):
        self.library(fakes.bug(id="another-case", since=2))
        path = self.annotations / "another-case.json"
        path.write_text('{"hint": "x", ' + path.read_text(encoding="utf-8")[1:], encoding="utf-8")
        self.only("click-total-none", refused="another-case: key 'hint' is there more than once\n")

    # A broken annotation must not stop the others from being checked.

    def test_a_field_that_is_null_is_rejected_and_the_rest_are_still_checked(self):
        self.annotate(fakes.bug())
        self.annotate(fakes.bug(id="null-hint", hint=None))
        self.annotate(fakes.bug(id="null-code", answer=[{**fakes.bug()["answer"][0], "code": None}]))
        self.annotate(fakes.bug(id="null-link", links=[{"label": "Issue", "url": None}]))
        code, out = self.run_main("--check")
        self.assertEqual(code, 1)
        self.assertIn("REJECTED null-hint.json: Bad: hint is missing", out)
        self.assertIn("REJECTED null-link.json: Bad: bad url in entry 1 of links", out)
        self.assertIn("REJECTED null-code.json: Bad: entry 1 of answer needs", out)
        self.assertIn("1 ok, 3 rejected", out)

    def test_a_file_that_does_not_exist_is_rejected_by_name(self):
        code, out = self.run_main("--check", str(self.annotations / "typo.json"))
        self.assertEqual(code, 1)
        self.assertIn("REJECTED typo.json: Bad: there is no such file", out)

    def test_a_file_that_cannot_be_read_is_rejected_by_name_and_the_rest_are_still_checked(self):
        self.annotate(fakes.bug())
        locked = self.annotate(fakes.bug(id="locked"))
        read_text = Path.read_text

        def refused(path, *args, **options):
            if path == Path(locked):
                raise PermissionError(13, "Permission denied", str(path))
            return read_text(path, *args, **options)

        for mode in ("--check", "--show", "--blind"):
            with self.subTest(mode=mode), mock.patch.object(Path, "read_text", refused):
                code, out = self.run_main(mode)
                self.assertEqual(code, 1)
                self.assertIn("REJECTED locked.json: Bad: the file cannot be read: Permission denied\n", out)
                self.assertIn("1 ok, 1 rejected", out)

    # One case for a commit.

    def test_a_second_case_of_a_commit_is_rejected_also_when_only_its_file_is_named(self):
        first, second = self.annotate(fakes.bug(since=2)), self.annotate(fakes.clean(since=2, original=fakes.ORIGINAL[:10]))
        self.hub.responses[f"repos/{fakes.REPO}/commits/{fakes.ORIGINAL[:10]}"] = self.hub.responses[f"repos/{fakes.REPO}/commits/{fakes.ORIGINAL}"]
        self.keep_old_bundle()
        said = "REJECTED click-total-simplify.json: Bad: original b2b2b2b2b2 of pallets/click already has a case: content/annotations/click-total-none.json"
        with mock.patch.object(build_cases, "others", _REAL_OTHERS):
            for args in (["--check", second], ["--check"], [], ["--only", "click-total-simplify"]):
                with self.subTest(args=args):
                    code, out = self.run_main(*args)
                    self.assertEqual(code, 1)
                    self.assertIn(said, out)
                    self.assert_nothing_written()
            for mode in ("--show", "--blind"):
                out = self.run_main(mode, second)[1]
                self.assertIn("--- CHANGE", out)
                self.assertEqual("  - original b2b2b2b2b2 of pallets/click already has a case" in out, mode == "--show")
            Path(first).unlink()
            self.assertEqual(self.run_main("--check", second)[0], 0)

    def test_a_case_that_was_turned_down_is_rejected_when_it_comes_back(self):
        path = self.annotate(fakes.bug())
        folder = self.root / "content" / "rejected"
        folder.mkdir()
        for name, text in (("not-json", "{"), ("a-list", "[]"), ("empty", "{}")):
            (folder / f"{name}.json").write_text(text, encoding="utf-8")
        with mock.patch.object(build_cases, "others", _REAL_OTHERS):
            self.assertEqual(self.run_main("--check", path)[0], 0)
            (folder / "old-name.json").write_text(json.dumps(fakes.bug(id="old-name", rejected="Not fair.")), encoding="utf-8")
            code, out = self.run_main("--check", path)
        self.assertEqual(code, 1)
        self.assertIn(f"REJECTED click-total-none.json: Bad: original {fakes.ORIGINAL} of pallets/click was looked at before and turned down. "
                      "content/rejected/old-name.json says why\n", out)

    def test_a_file_of_a_case_that_was_turned_down_says_that_and_not_that_its_reason_is_an_unknown_key(self):
        folder = self.root / "content" / "rejected"
        folder.mkdir()
        path = folder / "click-total-none.json"
        path.write_text(json.dumps(fakes.bug(rejected="Not fair.")), encoding="utf-8")
        why = f"original {fakes.ORIGINAL} of pallets/click was looked at before and turned down. content/rejected/click-total-none.json says why"
        with mock.patch.object(build_cases, "others", _REAL_OTHERS):
            self.assertEqual(self.run_main("--check", str(path)), (1, f"REJECTED click-total-none.json: Bad: {why}\n0 ok, 1 rejected\n"))
            self.assertEqual(self.hub.asked, [])
            self.assertTrue(self.run_main("--show", str(path))[1].endswith(f"REJECTED click-total-none.json:\n  - {why}\n0 ok, 1 rejected\n"))
            # Taken back into the game with its reason still in it.
            back = self.annotations / path.name
            path.replace(back)
            self.assertIn("Bad: unknown key 'rejected'\n", self.run_main("--check", str(back))[1])

    def test_a_copy_of_a_case_in_another_folder_can_be_checked(self):
        path = Path(self.annotate(fakes.bug()))
        copy = self.root / path.name
        copy.write_text(json.dumps(fakes.bug(hint="Which items?")), encoding="utf-8")
        with mock.patch.object(build_cases, "others", _REAL_OTHERS):
            self.assertEqual(self.run_main("--check", str(copy))[0], 0)

    def test_the_cases_are_not_replaced_when_their_licences_cannot_be_fetched(self):
        self.annotate(fakes.bug(since=2))
        self.keep_old_bundle()
        del self.hub.responses[f"repos/{fakes.REPO}/license"]
        self.assertEqual(self.run_main()[0], 1)
        self.assert_nothing_written()

    # Drafts and missing tokens.

    def test_show_prints_the_diff_and_lists_failed_checks_for_a_draft(self):
        draft = {
            "id": "click-total-none", "kind": "bug", "repo": fakes.REPO,
            "original": fakes.ORIGINAL, "fix": fakes.FIX, "show": [fakes.PATH],
            "prompt": "total() adds up the items it is given.", "hint": "",
            "answer": [{"path": fakes.PATH, "side": "old", "line": 2, "code": "if items:"}],
        }
        path = self.annotate(draft)
        self.keep_old_bundle()
        code, out = self.run_main("--show", path)
        self.assertEqual(code, 1)
        self.assertIn(f"--- CHANGE {fakes.PATH} +0 -2", out)
        self.assertIn("     2        -     if items is None:", out)
        self.assertIn(f"--- FIX {fakes.PATH} +2 -0", out)
        self.assertIn("hint is missing", out)
        self.assertIn("annotation says 'if items:'", out)
        self.assertIn("happened is missing", out)
        self.assertLess(out.index("--- FIX"), out.index("hint is missing"))
        self.assertIn("0 ok, 1 rejected", out)
        self.assert_nothing_written()

    def test_show_lists_keys_that_should_not_be_there_next_to_other_failed_checks(self):
        link = {"label": "Issue", "url": "https://github.com/pallets/click/issues/1"}
        path = self.annotate(fakes.bug(
            hint="", nears=[],
            answer=[{**fakes.bug()["answer"][0], "sides": "old"}],
            links=[{**link, "note": "x"}],
            diagnosis={**fakes.bug()["diagnosis"], "note": "x"},
        ))
        out = self.run_main("--show", path)[1]
        for why in (
            "unknown key 'nears' (did you mean 'near'?)",
            "hint is missing",
            "unknown key 'note' in diagnosis",
            "unknown key 'sides' in entry 1 of answer (did you mean 'side'?)",
            "unknown key 'note' in entry 1 of links",
        ):
            self.assertIn(f"  - {why}", out)
        blind = self.run_main("--blind", path)[1]
        self.assertIn("REJECTED click-total-none.json: 5 checks failed", blind)
        for secret in ("nears", "sides", "diagnosis", "answer", "note"):
            self.assertNotIn(secret, blind)

    def test_show_says_which_entry_is_wrong_and_blind_only_counts_them(self):
        line, link = fakes.bug()["answer"][0], {"label": "Issue", "url": "https://github.com/pallets/click/issues/1"}
        path = self.annotate(fakes.bug(answer=[line, {**line, "side": "Old"}, line], near=[{**line, "note": "x"}, 5],
                                       links=[link, "x", {**link, "url": "x"}], show=[fakes.PATH, "", 7]))
        out = self.run_main("--show", path)[1]
        told = out[out.index("REJECTED"):].splitlines()[1:-1]
        for why in ("side must be new or old in entry 2 of answer: ", f"{fakes.PATH}:2 (old) is listed twice in answer", "unknown key 'note' in entry 1 of near",
                    "entry 2 of near needs a path", "entry 2 of links must be an object", "bad url in entry 3 of links",
                    "show must name file paths, and entry 2 is ''", "show must name file paths, and entry 3 is 7",
                    f"{fakes.PATH}:2 (old) is both an answer and a near line"):
            self.assertEqual(len([t for t in told if t.startswith(f"  - {why}")]), 1, (why, told))
        self.assertEqual(len(told), 9, told)
        blind = self.run_main("--blind", path)[1]
        self.assertEqual(blind[blind.index("REJECTED"):], "REJECTED click-total-none.json: 9 checks failed (run --show or --check to see them)\n0 ok, 1 rejected\n")

    def test_show_lists_a_commit_that_was_never_merged_and_blind_only_counts_it(self):
        for name, sha in (("original", fakes.ORIGINAL), ("fix", fakes.FIX)):
            self.hub.compare(sha, "HEAD", "diverged")
            for complete in (True, False):
                path = self.annotate(fakes.bug(**({} if complete else {"hint": ""})))
                with self.subTest(name=name, complete=complete):
                    code, out = self.run_main("--show", path)
                    self.assertEqual(code, 1)
                    self.assertIn("--- CHANGE", out)
                    self.assertIn(f"  - {name} {sha} was never merged into the main branch of {fakes.REPO}", out)
                    self.assertEqual("hint is missing" in out, not complete)
                    blind = self.run_main("--blind", path)[1]
                    self.assertIn("--- CHANGE", blind)
                    self.assertNotIn("never merged", blind)
            self.hub.compare(sha, "HEAD", "ahead")

    def test_blind_prints_the_change_without_the_fix_or_spoilers_for_a_draft(self):
        draft = {
            "id": "click-total-none", "kind": "bug", "repo": fakes.REPO,
            "original": fakes.ORIGINAL, "fix": fakes.FIX, "show": [fakes.PATH],
            "prompt": "total() adds up the items it is given.", "hint": "",
            "category": "not-a-category",
            "answer": [{"path": fakes.PATH, "side": "old", "line": 2, "code": "if items is Nope:"}],
            "links": [{"label": "Issue #99: None crash in total()", "url": "http://example.com/99"}],
            "quote": "wrong quote text here",
        }
        path = self.annotate(draft)
        self.keep_old_bundle()
        code, out = self.run_main("--blind", path)
        self.assertEqual(code, 1)
        self.assertIn(f"--- CHANGE {fakes.PATH} +0 -2", out)
        self.assertIn("     2        -     if items is None:", out)
        self.assertRegex(out, r"REJECTED click-total-none\.json: \d+ checks failed \(run --show or --check to see them\)")
        self.assertLess(out.index("--- CHANGE"), out.index("REJECTED"))
        for secret in ("--- FIX", "github.com", "if items is Nope:", "Issue #99", "http://example.com",
                       "not-a-category", "quote", "category", "answer", "bug", "clean", "hint is missing"):
            self.assertNotIn(secret, out)
        self.assert_nothing_written()
        show_code, show_out = self.run_main("--show", path)
        self.assertEqual(show_code, 1)
        self.assertIn("--- FIX", show_out)
        self.assertIn("hint is missing", show_out)
        self.assertIn("annotation says 'if items is Nope:'", show_out)
        self.assertIn("bad url in entry 1 of links", show_out)
        self.assertIn("quote is not in the fix commit message", show_out)
        self.assertIn("category must be one of", show_out)

    def test_draft_does_not_fetch_when_repo_is_unlisted_or_commit_is_not_hex(self):
        cases = (
            ("bad-repo", {"id": "bad-repo", "kind": "bug", "repo": "bad repo", "original": fakes.ORIGINAL},
             "not on the permissive licence list"),
            ("unlisted-repo", {"id": "unlisted-repo", "kind": "bug", "repo": "someone/private", "original": fakes.ORIGINAL},
             "not on the permissive licence list"),
            ("bad-orig", {"id": "bad-orig", "kind": "bug", "repo": fakes.REPO, "original": "not a sha"},
             "commit hash"),
        )
        for name, draft, expected in cases:
            path = self.annotate(draft, name=name)
            for mode in ("--show", "--blind"):
                with self.subTest(name=name, mode=mode), \
                        mock.patch.object(gh, "api", side_effect=AssertionError("must not call GitHub API")), \
                        mock.patch.object(gh, "raw", side_effect=AssertionError("must not call GitHub raw")):
                    code, out = self.run_main(mode, path)
                    self.assertEqual(code, 1)
                    self.assertNotIn("--- CHANGE", out)
                    if mode == "--show":
                        self.assertIn(expected, out)
                    else:
                        self.assertIn("run --show or --check", out)

    def test_a_draft_whose_fix_is_not_a_commit_hash_still_shows_the_change_and_never_fetches_the_fix(self):
        for fix in ("TODO", "bad sha", f"https://github.com/{fakes.REPO}/commit/{fakes.FIX}", 5, ""):
            path = self.annotate(fakes.bug(id="no-fix-yet", fix=fix))
            for mode in ("--show", "--blind"):
                with self.subTest(fix=fix, mode=mode):
                    self.hub.asked.clear()
                    code, out = self.run_main(mode, path)
                    self.assertEqual(code, 1)
                    self.assertIn(f"--- CHANGE {fakes.PATH} +0 -2", out)
                    self.assertNotIn("--- FIX", out)
                    self.assertNotIn("Traceback", out + self.stderr)
                    self.assertIn(f"repos/{fakes.REPO}/commits/{fakes.ORIGINAL}", self.hub.asked)
                    for asked in self.hub.asked:
                        self.assertNotIn(fakes.FIX, asked)
                        self.assertNotIn(fakes.FIX_PARENT, asked)
                        if "/commits/" in asked:
                            self.assertTrue(asked.startswith(f"repos/{fakes.REPO}/commits/{fakes.ORIGINAL}"), asked)
                    if mode == "--show":
                        self.assertIn("fix is missing" if fix == "" else f"fix must be a commit hash: {fix!r}", out)
                    else:
                        self.assertIn("REJECTED no-fix-yet.json: 1 check failed (run --show or --check to see them)", out)

    def test_a_clean_case_with_a_stray_fix_field_is_shown_as_check_accepts_it(self):
        path = self.annotate({**fakes.clean(), "fix": "n/a"})
        self.assertEqual(self.run_main("--check", path)[0], 0)
        for mode in ("--show", "--blind"):
            with self.subTest(mode=mode):
                code, out = self.run_main(mode, path)
                self.assertEqual(code, 0)
                self.assertIn(f"--- CHANGE {fakes.PATH} +0 -2", out)
                self.assertNotIn("REJECTED", out)

    def test_show_handles_unhashable_fields_and_merge_commit_original(self):
        unhashable_show = self.annotate(fakes.bug(id="bad-show", show=[{}]))
        code, out = self.run_main("--show", unhashable_show)
        self.assertEqual(code, 1)
        self.assertIn(f"--- CHANGE {fakes.PATH} +0 -2", out)
        self.assertIn("show must name file paths", out)
        self.assertNotIn("TypeError", out)

        list_category = self.annotate(fakes.bug(id="list-cat", category=["none-handling"]))
        code, out = self.run_main("--show", list_category)
        self.assertEqual(code, 1)
        self.assertIn(f"--- CHANGE {fakes.PATH} +0 -2", out)
        self.assertIn("category must be one of", out)
        self.assertNotIn("TypeError", out)

        merge_sha = "99" * 20
        self.hub.add_commit(fakes.commit(merge_sha, "Merge branch", "2020-01-01T12:00:00Z", [fakes.PATH],
                                         [fakes.PARENT, fakes.HEAD]))
        merge_draft = self.annotate(fakes.bug(id="merge-orig", original=merge_sha))
        code, out = self.run_main("--show", merge_draft)
        self.assertEqual(code, 1)
        self.assertNotIn("--- CHANGE", out)
        self.assertIn("original must have one parent", out)
        self.assertNotIn("source files not shown", out)

    def test_show_handles_a_minimal_draft_without_show_or_fix_and_with_wrong_id(self):
        draft = {"id": "wrong-name", "kind": "bug", "repo": fakes.REPO, "original": fakes.ORIGINAL}
        path = self.annotate(draft, name="my-draft")
        code, out = self.run_main("--show", path)
        self.assertEqual(code, 1)
        self.assertIn(f"--- CHANGE {fakes.PATH} +0 -2", out)
        self.assertIn("id must match the file name", out)
        self.assertIn("show must name at least one file", out)
        self.assertIn("fix is missing", out)

    def test_show_prints_a_clean_draft_that_fails_checks_and_handles_missing_commit(self):
        clean_draft = fakes.clean(hint="", category="edge-case")
        path = self.annotate(clean_draft)
        code, out = self.run_main("--show", path)
        self.assertEqual(code, 1)
        self.assertIn(f"--- CHANGE {fakes.PATH} +0 -2", out)
        self.assertIn("hint is missing", out)
        self.assertIn("clean cases have no category", out)
        missing = self.annotate(fakes.bug(id="missing-commit", original="f" * 40))
        code, out = self.run_main("--show", missing)
        self.assertEqual(code, 1)
        self.assertNotIn("--- CHANGE", out)
        self.assertIn("REJECTED missing-commit.json:", out)

    def test_without_token_and_github_cli_stops_with_one_line_saying_how_to_set_a_token(self):
        path = self.annotate(fakes.bug())
        refused = "ghp_refused999"
        scenarios = (
            ("no gh", {"GITHUB_TOKEN": ""}, FileNotFoundError("gh"), AssertionError("must not touch network")),
            ("gh not logged in", {"GITHUB_TOKEN": ""}, subprocess.CalledProcessError(1, ["gh", "auth", "token"]),
             AssertionError("must not touch network")),
            ("401 refused token", {"GITHUB_TOKEN": refused}, AssertionError("must not run gh"),
             urllib.error.HTTPError(gh.API, 401, "Unauthorized", None, None)),
        )
        seen_messages = set()
        for mode in ("--check", "--show", "--blind"):
            for name, env, cli_err, net_err in scenarios:
                with self.subTest(mode=mode, scenario=name), tempfile.TemporaryDirectory() as cache_dir, \
                        mock.patch.object(gh, "CACHE", Path(cache_dir)), \
                        mock.patch.object(gh, "_token", None), \
                        mock.patch.object(gh, "api", _REAL_API), \
                        mock.patch.dict("os.environ", env), \
                        mock.patch("subprocess.run", side_effect=cli_err), \
                        mock.patch("urllib.request.urlopen", side_effect=net_err):
                    code, out = self.run_main(mode, path)
                    self.assertNotEqual(code, 0)
                    lines = (out + self.stderr).strip().splitlines()
                    self.assertEqual(len(lines), 1)
                    self.assertIn("GITHUB_TOKEN", lines[0])
                    self.assertNotIn(refused, lines[0])
                    seen_messages.add(lines[0])
        self.assertEqual(len(seen_messages), 1)

    def test_without_an_answer_from_github_one_line_on_stderr_says_which_and_nothing_is_written(self):
        self.library()
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        before = self.both()
        path = str(self.annotations / "click-total-none.json")
        for name, (failure, words) in fakes.NO_ANSWER.items():
            for args in ([], ["--only", "click-total-none"], ["--check", path], ["--check"], ["--show", path], ["--blind", path]):
                with self.subTest(name, args=args), fakes.no_answer(failure):
                    code, out = self.run_main(*args)
                    self.assertEqual(code, 1)
                    self.assertEqual(self.both(), before)
                    self.assertEqual(out, "")
                    if "--blind" in args:
                        self.assertEqual(self.stderr, f"{words}. Nothing was written.\n")
                    else:
                        self.assertRegex(self.stderr, rf"\A{re.escape(words)} \(.*asked for {re.escape(gh.API)}repos/.*\)\. Nothing was written\.\n\Z")

    def test_a_damaged_file_in_the_cache_is_named_on_one_line_and_nothing_is_written(self):
        self.library()
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        before = self.content()
        path = str(self.annotations / "click-total-none.json")
        with fakes.no_answer(AssertionError("must not touch network")):
            gh.CACHE.mkdir(exist_ok=True)
            damaged = gh._cache_path(f"application/vnd.github+json {gh.API}repos/{fakes.REPO}/commits/{fakes.ORIGINAL}")
            damaged.write_bytes(gzip.compress(b'{"sha": "x"}')[:-9])
            for args in ([], ["--only", "click-total-none"], ["--check", path], ["--check"], ["--show", path], ["--blind", path]):
                with self.subTest(args=args):
                    self.assertEqual(self.run_main(*args), (1, ""))
                    self.assertEqual(self.stderr, f"{damaged} is damaged or cannot be read. Delete it and run this again: it is then asked "
                                                  "from GitHub once more. Nothing was written.\n")
                    self.assertEqual(self.content(), before)

    def test_a_full_temp_folder_is_told_on_one_line_and_nothing_is_written(self):
        self.library()
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        before = self.content()
        bug, clean = (str(self.annotations / f"{name}.json") for name in ("click-total-none", "click-total-simplify"))
        said = {0: r"the temp folder \(\[Errno 2\] No usable temporary directory found in \['/tmp'\]\)",
                1: r"\S.* \(\[Errno 28\] No space left on device\)"}
        # A bug case writes four files for its change and then four for its fix, so the sixth is one of the fix.
        for nth, runs in ((0, ([], [bug], [clean])), (1, ([], [bug], [clean])), (2, ([bug],)), (3, ([bug],)), (6, ([bug],))):
            for files in runs:
                for args in ([], ["--skip-bad"], ["--check"], ["--show"], ["--blind"], ["--later-fixes"]):
                    if args == ["--later-fixes"] and files == [bug]:
                        continue  # only clean cases are looked at
                    with self.subTest(nth=nth, args=args, files=files), fakes.full_temp_folder(nth):
                        self.assertEqual(self.run_main(*args, *files), (1, ""))
                        self.assertRegex(self.stderr, r"\AThe two versions of a file, for git to compare, cannot be written to "
                                                      + said[min(nth, 1)] + r"\. Nothing was written\.\n\Z")
                        for secret in (fakes.FIX, fakes.ORIGINAL, fakes.PATH, fakes.REPO, "click-total"):
                            self.assertNotIn(secret, self.stderr)
                        self.assertEqual(self.content(), before)
            with self.subTest(nth=nth, args="--only"), fakes.full_temp_folder(nth):
                self.assertEqual(self.run_main("--only", "click-total-none"), (1, ""))
                self.assertEqual(self.content(), before)

    # The later commits of a clean case, for a curator to read.

    LISTED = f"repos/{fakes.REPO}/commits"

    def history(self, *commits):
        """Later commits to the file of the clean case, oldest first, each with its title and the lines it leaves the file with, or
        None for no file. Returns their hashes."""
        made, newest, shas = [], fakes.ORIGINAL, []
        for i, (title, lines) in enumerate(commits):
            sha = f"{i + 1:040}"
            made.insert(0, fakes.commit(sha, f"{title}\n\nMore words: fix, revert, bug.", f"2021-01-{i % 28 + 1:02}T00:00:00Z", [], [newest]))
            if lines is not None:
                self.hub.files[(sha, fakes.PATH)] = "\n".join(lines) + "\n"
            newest = sha
            shas.append(sha)
        made.append(self.hub.responses[f"{self.LISTED}/{fakes.ORIGINAL}"])
        real, self.lists = self.hub.api, []

        def api(path, /, use_cache=True, trust=None, **params):
            if path != self.LISTED:
                return real(path, use_cache, trust, **params)
            self.lists.append(params)
            self.assertEqual((params["sha"], params["path"], params["since"]), (fakes.HEAD, fakes.PATH, "2020-01-01T12:00:00Z"))
            size = params["per_page"]
            return made[(params["page"] - 1) * size:params["page"] * size]

        patch = mock.patch.object(gh, "api", api)
        patch.start()
        self.addCleanup(patch.stop)
        return shas

    def long_file(self):
        """A clean case that adds one line between 40 lines above it and 40 below."""
        top, bottom = numbered("top", 40), numbered("bottom", 40)
        for sha, lines in ((fakes.PARENT, top + bottom), (fakes.ORIGINAL, top + ["added = min(items)"] + bottom)):
            self.hub.files[(sha, fakes.PATH)] = "\n".join(lines) + "\n"
        self.hub.files[(fakes.HEAD, fakes.PATH)] = self.hub.files[(fakes.ORIGINAL, fakes.PATH)]
        return top, bottom, self.annotate(fakes.clean())

    def test_later_fixes_lists_the_commits_that_say_so_and_changed_what_the_case_shows(self):
        top, bottom, path = self.long_file()
        new = numbered("new", 30)
        added = ["added = min(items)"]
        moved = new + top + added + bottom                        # the added line was 41 and is 71
        next_to_it = new + top + added + ["more = 1"] + bottom
        far = ["new_x = 0" if x == "new_10" else x for x in next_to_it]
        far[40 - 1] = "other = 0"                                 # line 40 now is top_9. The case shows top_28 and later
        without = [x for x in far if x != "bottom_11 = 11"]       # the last line it shows
        below = [x for x in without if x != "bottom_13 = 13"]
        shas = self.history(("Fix the names at the top", moved), ("Fix the lowest of no items", next_to_it), ("Fix line 40", far),
                            ("Regression in bottom", without), ("Fix what is right below it", below), ("Rename", new + top + added),
                            ("Revert everything", None), ("Reverts that", below))
        code, out = self.run_main("--later-fixes", path)
        address = f"https://github.com/{fakes.REPO}/commit/"
        compare = f"              {fakes.PATH} could not be compared, so look whether this is about the same lines\n"
        self.assertEqual((code, out), (0, f"""
== click-total-simplify  {fakes.REPO}  Drop a redundant check
Later commits to the files shown: 8. With fix, revert, regression, bug or CVE in the title: 7. Of those, that changed something the case shows, or may have: 4. Read them:
  2021-01-02  Fix the lowest of no items
              {address}{shas[1]}
  2021-01-04  Regression in bottom
              {address}{shas[3]}
  2021-01-07  Revert everything
              {address}{shas[6]}
{compare}  2021-01-08  Reverts that
              {address}{shas[7]}
{compare}1 ok, 0 rejected
"""))

    def listed(self, path, *commits):
        """What --later-fixes lists after these commits: the title of each, with a ? if the file could not be compared."""
        self.history(*commits)
        code, out = self.run_main("--later-fixes", path)
        self.assertEqual(code, 0, out)
        return [title + " ?" * ("could not be compared" in more) for title, more in re.findall(r"^  20\S+  (.*)\n((?: {14}.*\n)*)", out, re.M)]

    def test_later_fixes_follows_lines_that_were_moved_or_indented(self):
        top, bottom, path = self.long_file()
        added, guard = "added = min(items)", "guard = 1"
        block = [*top[38:], added, *bottom[:2]]
        for name, before, after in (("moved down", top[:38] + bottom[2:], []), ("moved up", [], top[:38] + bottom[2:]),
                                    ("in a class", ["class A:"], ["", "", "class B:"])):
            code = [f"    {x}" for x in top + [added] + bottom] if name == "in a class" else block
            at = next(i for i, x in enumerate(code) if x.strip() == added)
            moved = ("Move it", before + code + after)
            for where, i in (("above", at), ("below", at + 1)):
                with self.subTest(name, where=where):
                    self.assertEqual(self.listed(path, moved, ("Fix crash for no items", before + code[:i] + [guard] + code[i:] + after)),
                                     ["Fix crash for no items"])
            with self.subTest(name, where="elsewhere"):
                far = [*moved[1], *numbered("far", 9)]
                self.assertEqual(self.listed(path, ("Move it", far), ("Fix another place", far + [guard])), [])

    def test_later_fixes_says_so_when_a_line_cannot_be_followed(self):
        top, bottom, path = self.long_file()
        added, rest = "added = min(items)", top[1:] + bottom
        for name, first in (("there twice, away from its neighbours", [added, *rest, added]),
                            ("not there at all", [*rest, "other = min(items, default=0)"])):
            with self.subTest(name):
                self.assertEqual(self.listed(path, ("Move it", first), ("Fix the top", ["top_0 = 1"] + first), ("Tidy", first)), ["Fix the top ?"])

    def test_later_fixes_watches_the_place_of_a_line_around_the_change_that_was_written_anew(self):
        """The context of a change is often written anew. That is no reason to list every later fix to the file."""
        top, bottom, path = self.long_file()

        def with_line(text, first="top_0 = 0"):
            return [first, *top[1:], "added = min(items)", *bottom[:3], text, *bottom[4:]]

        self.assertEqual(self.listed(path, ("Write it anew", with_line("bottom_3 = other()")), ("Fix the other", with_line("bottom_3 = other(1)")),
                                     ("Fix the top", with_line("bottom_3 = other(1)", "top_0 = 1"))), ["Fix the other"])

    def test_a_copy_of_a_line_is_not_taken_for_the_line(self):
        a, b, c, d, x, y = (f"some text {i}" for i in "abcdxy")
        for name, was, now, line, here, lost in (
            ("one of two went away, and the other is in reach", [a, x, y, x, b], [a, "new text", x, b, y], 2, {2}, []),
            ("the neighbours do not agree", [a, x, b, x, c], [a, x, d, x, b, x, c], 2, {1, 2, 3, 4, 5}, []),
            ("its place is taken by the next one", [a, x, x, b, c], [a, x, b, c, d, x], 2, {1, 2, 3}, [x]),
            ("moved, with a copy where it was not", [a, x, b, c], [x, a, b, x, c], 2, {2, 3}, [x]),
            ("a short added line that is there twice, moved alone between new lines",
             [a, "return x", b, c, "return x", d], [a, b, "new 1", "return x", "new 2", c, "return x", d], 2, {1, 2}, ["return x"]),
        ):
            with self.subTest(name):
                found, unknown = build_cases.follow([{"n": line, "t": "add"}], was, now)
                self.assertLessEqual(here, found)
                self.assertEqual(unknown, lost)

    def test_a_case_that_the_builder_refuses_is_told_and_its_later_commits_are_not_asked_for(self):
        path = self.long_file()[2]
        self.history(("Fix it", ["gone = 1"]))
        self.hub.files[(fakes.HEAD, fakes.PATH)] = "gone = 1\n"
        self.assertEqual(self.run_main("--later-fixes", path), (1, "REJECTED click-total-simplify.json: Bad: no longer on the main branch: "
                                                                   "'added = min(items)'\n0 ok, 1 rejected\n"))
        self.assertEqual(self.lists, [])

    def test_later_fixes_reads_every_page_of_the_list_and_says_when_there_is_nothing(self):
        top, bottom, path = self.long_file()
        same = top + ["added = min(items)"] + bottom
        for n, pages in ((98, [1]), (99, [1, 2]), (100, [1, 2])):  # and the commit of the case itself, which is the last one
            with self.subTest(n=n):
                self.history(*[("Fix another file", same)] * n)
                self.assertEqual(self.run_main("--later-fixes", path), (0, (
                    f"\n== click-total-simplify  {fakes.REPO}  Drop a redundant check\nLater commits to the files shown: {n}. With fix, "
                    f"revert, regression, bug or CVE in the title: {n}. Of those, that changed something the case shows, or may have: 0\n1 ok, 0 rejected\n")))
                self.assertEqual([p["page"] for p in self.lists], pages)

    def test_later_fixes_looks_at_clean_cases_only_and_writes_nothing(self):
        self.long_file()
        self.history()
        self.keep_old_bundle()
        bug = self.annotate(fakes.bug())
        self.assertEqual(self.run_main("--later-fixes", bug), (0, "click-total-none.json is a bug case, and only clean cases are looked at\n"
                                                                  "0 ok, 0 rejected\n"))
        self.assertEqual(self.hub.asked, [])
        code, out = self.run_main("--later-fixes")
        self.assertEqual((code, "click-total-none" in out, out.count("\n== ")), (0, False, 1))
        self.assert_nothing_written()

    def test_no_other_mode_asks_for_later_commits_or_tells_of_them(self):
        top, bottom, path = self.long_file()
        self.history(("Fix the lowest of no items", top + ["added = min(items)", "more = 1"] + bottom))
        for args in (["--check", path], ["--check"], ["--show", path], ["--blind", path], ["--only", "click-total-simplify"], [],
                     ["--blind", path, "--later-fixes"], ["--later-fixes", "--blind", path]):
            with self.subTest(args=args):
                _, out = self.run_main(*args)
                if args[:1] == ["--later-fixes"]:  # the mode is the first word, and --blind is then taken for a file
                    self.assertIn("REJECTED --blind: Bad: there is no such file", out)
                    continue
                self.assertEqual(self.lists, [])
                self.assertNotIn("Fix the lowest", out)

    def test_later_fixes_stops_at_the_limit_of_requests_with_one_line(self):
        path = self.long_file()[2]
        self.history()
        real = gh.api

        def used_up(name, /, *args, **params):
            if name == self.LISTED:
                raise gh.TooManyRequests("Stopped after 450 requests to GitHub, the most this run may make.")
            return real(name, *args, **params)

        with mock.patch.object(gh, "api", used_up):
            self.assertEqual(self.run_main("--later-fixes", path), (1, ""))
        self.assertEqual(self.stderr, "Stopped after 450 requests to GitHub, the most this run may make.\n")

    def test_the_titles_that_say_that_something_is_repaired(self):
        for title in ("Fix total", "Fixed #123 -- total", "bugfix: total", "hotfix", "Revert \"Add total\"", "Reverted total", "A regression in total",
                      "Regressed in 8.1", "Bug in total", "two bugs", "CVE-2024-1", "fix(redis): total", "Prefix is fixed"):
            with self.subTest(title):
                self.assertTrue(build_cases.SAYS_FIX.search(title))
        for title in ("Add a prefix", "Suffixes", "Test fixtures", "Debug output", "Affix it", "Total", "Receive"):
            with self.subTest(title):
                self.assertFalse(build_cases.SAYS_FIX.search(title))

    def test_a_fault_in_the_code_is_not_told_as_a_fault_of_the_network(self):
        path = self.annotate(fakes.bug())
        for error in (RuntimeError("dictionary changed size during iteration"), RecursionError("too deep"), NotImplementedError()):
            for mode in ("--check", "--show", "--blind"):
                with self.subTest(error=error, mode=mode), mock.patch.object(build_cases, "examine", side_effect=error), \
                        self.assertRaises(type(error)):
                    self.run_main(mode, path)
        (self.annotations / "deep.json").write_text("[" * 200_000, encoding="utf-8")
        with self.assertRaises(RecursionError):
            self.run_main("--check", str(self.annotations / "deep.json"))

    def test_network_down_during_licence_fetch_prints_one_line_on_stderr_and_writes_nothing(self):
        flask = "pallets/flask"
        for path in list(self.hub.responses):
            self.hub.responses[path.replace(fakes.REPO, flask)] = self.hub.responses[path]
        self.library()
        self.annotate(fakes.bug(id="flask-case", repo=flask, since=2))
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE
        before = self.both()
        real_api = self.hub.api

        def fail_on_licence(path, /, *args, **kwargs):
            if path.endswith("/license"):
                raise gh.Unreachable(gh.API + path, 6, TimeoutError())
            return real_api(path, *args, **kwargs)

        for args in ([], ["--only", "flask-case"]):
            with self.subTest(args=args), mock.patch.object(gh, "api", side_effect=fail_on_licence):
                code, out = self.run_main(*args)
                self.assertNotEqual(code, 0)
                self.assertEqual(self.both(), before)
                lines = self.stderr.strip().splitlines()
                self.assertEqual(len(lines), 1, repr(self.stderr))
                self.assertIn("GitHub could not be reached", lines[0])
                self.assertIn("Nothing was written", lines[0])
        with mock.patch.object(gh, "raw", side_effect=gh.Unreachable("https://raw.githubusercontent.com/a", 6, TimeoutError())):
            code, out = self.run_main()
            self.assertNotEqual(code, 0)
            self.assertEqual(self.both(), before)
            lines = self.stderr.strip().splitlines()
            self.assertEqual(len(lines), 1, repr(self.stderr))
            self.assertIn("GitHub could not be reached", lines[0])
            self.assertIn("Nothing was written", lines[0])


if __name__ == "__main__":
    unittest.main()
