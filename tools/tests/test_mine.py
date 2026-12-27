"""mine.py: which files count as source, how changes are measured, and which messages name a culprit."""
import contextlib
import io
import json
import re
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from email.message import Message
from pathlib import Path
from unittest import mock

import fakes
import gh
import mine
from mine import PR_REF, SHA_REF, changed, days, is_source, patch_lines, score, slim, source_files

FULL = "903aaa35e5ceaa33bfc9b19b7f6da65ce5a91dd4"


def file(name, patch=None, additions=1, deletions=0, status="modified"):
    f = {"filename": name, "additions": additions, "deletions": deletions, "status": status}
    return f if patch is None else {**f, "patch": patch}


class SourceTests(unittest.TestCase):
    def test_python_files_are_source(self):
        for path in ("setup.py", "src/click/core.py", "src/click/CORE.PY"):
            with self.subTest(path=path):
                self.assertTrue(is_source(path))

    def test_other_files_are_not(self):
        for path in ("README.md", "a.pyi", "a.pyc", "a.py.txt", "x.pyx", "pandas/_libs/lib.pyx", "py", "", "setup.cfg"):
            with self.subTest(path=path):
                self.assertFalse(is_source(path))

    def test_tests_docs_examples_and_benchmarks_are_not(self):
        for path in ("tests/test_core.py", "test/support.py", "a/tests/helpers.py", "a/testing/util.py", "docs/conf.py", "doc/make.py",
                     "examples/app.py", "example/app.py", "a/benchmarks/run.py", "conftest.py", "a/conftest.py", "tests.py", "a/test_x.py", "a/x_test.py",
                     "pkg/Tests/test_x.py", "pkg/Tests/helpers.py", "Docs/conf.py", "EXAMPLES/app.py", "pkg/Benchmarks/run.py",
                     "pkg/TEST_core.py", "pkg/core_TEST.py", "pkg/Conftest.py", "pkg/Tests.py"):
            with self.subTest(path=path):
                self.assertFalse(is_source(path))

    def test_names_that_only_resemble_a_test_folder_are_source(self):
        for path in ("latest/a.py", "contest_entry.py", "a/attests/x.py", "docstring/x.py", "src/tests_runner.py", "src/latests.py"):
            with self.subTest(path=path):
                self.assertTrue(is_source(path))

    def test_a_module_named_tests_is_not_source(self):
        self.assertFalse(is_source("polls/tests.py"))

    def test_source_files_keeps_order_and_copes_with_a_commit_without_files(self):
        c = {"files": [file("b.py"), file("tests/test_b.py"), file("a.py"), file("NEWS.rst")]}
        self.assertEqual([f["filename"] for f in source_files(c)], ["b.py", "a.py"])
        self.assertEqual(source_files({}), [])


class MeasureTests(unittest.TestCase):
    def test_changed_adds_up_both_kinds_of_line_over_all_files(self):
        self.assertEqual(changed([file("a.py", additions=3, deletions=2), file("b.py", additions=0, deletions=5)]), 10)
        self.assertEqual(changed([]), 0)

    def test_patch_lines_gives_the_lines_of_one_sign_without_their_indent(self):
        files = [file("a.py", "@@ -1,3 +1,3 @@\n     keep = 1\n-    old = 1\n+    new = 1"), file("b.py", "+    new = 1")]
        self.assertEqual(patch_lines(files, "+"), {("a.py", "new = 1"), ("b.py", "new = 1")})
        self.assertEqual(patch_lines(files, "-"), {("a.py", "old = 1")})

    def test_lines_too_short_to_mean_anything_are_ignored(self):
        self.assertEqual(patch_lines([file("a.py", "+\n+    \n+)\n+try\n+try:")], "+"), {("a.py", "try:")})

    def test_a_file_without_a_patch_has_no_lines(self):
        self.assertEqual(patch_lines([file("big.py"), {**file("moved.py"), "patch": None}], "+"), set())

    def test_days_are_whole_days_and_do_not_depend_on_the_offset(self):
        for a, b, expected in (
            ("2020-01-01T00:00:00Z", "2020-01-01T23:59:59Z", 0), ("2020-01-01T00:00:00Z", "2020-01-02T00:00:00Z", 1),
            ("2020-02-28T12:00:00Z", "2020-03-01T12:00:00Z", 2), ("2020-01-01T00:00:00Z", "2020-01-02T09:00:00+14:00", 0),
        ):
            with self.subTest(a=a, b=b):
                self.assertEqual(days(a, b), expected)

    def test_a_fix_even_one_second_too_early_has_negative_days(self):
        self.assertLess(days("2020-01-01T00:00:01Z", "2020-01-01T00:00:00Z"), 0)

    def test_slim_keeps_patches_of_source_files_only_and_cuts_long_messages(self):
        c = {"sha": FULL, "html_url": "x", "commit": {"message": "m" * 4000, "committer": {"date": "2020-01-01T00:00:00Z"}},
             "files": [file("a.py", "+x"), file("big.py"), file("tests/test_a.py", "+y", status="added")]}
        s = slim(c, "a/b")
        self.assertEqual((s["sha"], s["url"], s["date"]), (FULL, f"https://github.com/a/b/commit/{FULL}", "2020-01-01T00:00:00Z"))
        self.assertEqual(len(s["message"]), 3000)
        self.assertEqual([f["patch"] for f in s["files"]], ["+x", "", None])
        self.assertEqual(s["files"][2], {"path": "tests/test_a.py", "add": 1, "del": 0, "patch": None, "status": "added"})


class ScoreTests(unittest.TestCase):
    def candidate(self, overlap=(), restored=(), message="", size=50, revert=False):
        return {"overlap": list(overlap), "restored": list(restored), "size": size, "isRevert": revert, "fix": {"message": message}}

    def test_each_kind_of_evidence_ranks_a_candidate_higher(self):
        plain = score(self.candidate())
        for name, better in (("the fix removed an added line", {"overlap": ["x"]}), ("the fix restored a removed line", {"restored": ["x"]}),
                             ("the fix explains itself", {"message": "m" * 251}), ("the change is small", {"size": 30})):
            with self.subTest(name):
                self.assertGreater(score(self.candidate(**better)), plain)

    def test_the_limits_for_a_long_message_and_a_small_change_are_exact(self):
        self.assertEqual(score(self.candidate(message="m" * 250)), score(self.candidate()))
        self.assertEqual(score(self.candidate(size=31)), score(self.candidate()))

    def test_a_revert_that_says_nothing_ranks_below_everything(self):
        silent = score(self.candidate(revert=True, message="m" * 199))
        self.assertLess(silent, score(self.candidate()))
        self.assertEqual(score(self.candidate(revert=True, message="m" * 200)), score(self.candidate()))

    def test_a_faulty_line_counts_for_more_than_a_restored_one(self):
        self.assertGreater(score(self.candidate(overlap=["x"])), score(self.candidate(restored=["x"])))


class ReferenceTests(unittest.TestCase):
    def shas(self, message):
        return [m[1] for m in SHA_REF.finditer(message)]

    def prs(self, message):
        return [m[1] for m in PR_REF.finditer(message)]

    def test_messages_that_blame_a_commit_give_its_hash(self):
        for message, sha in (
            (f'Revert "Fixed #33159"\n\nThis reverts commit {FULL}.', FULL),
            ("Refs #28586.\n\nRegression in 903aaa35e5ceaa.", "903aaa35e5ceaa"),
            ("Regression in 903aaa3.", "903aaa3"),
            ("Fix crash introduced in 903aaa35e5 (3.2 only)", "903aaa35e5"),
            ("BUG: broken by commit 903aaa3", "903aaa3"),
            ("This has been failing since 903aaa3", "903aaa3"),
            ("Behaviour regressed after `903aaa3`", "903aaa3"),
            ("REGRESSION IN 903AAA3", "903AAA3"),
        ):
            with self.subTest(message=message):
                self.assertEqual(self.shas(message), [sha])

    def test_every_culprit_with_its_own_wording_is_found(self):
        self.assertEqual(self.shas("Regression in 903aaa3.\nAlso broken by 0ab12cd."), ["903aaa3", "0ab12cd"])

    def test_text_that_is_not_a_hash_is_not_taken_for_one(self):
        for message in ("Regression in abc123", f"This reverts commit {FULL}0", "caused by defaced7z", "regression in version3",
                        "caused by _903aaa3", "Regression in release 3.2", ""):
            with self.subTest(message=message):
                self.assertEqual(self.shas(message), [])

    def test_a_hash_nothing_is_blamed_on_is_left_alone(self):
        for message in ("See 903aaa3 for details.", "Backport of 903aaa3 from main.", "This is a regression. See 903aaa3.",
                        "Fixed a regression\n\n903aaa3", "regression " + "x" * 61 + " 903aaa3"):
            with self.subTest(message=message):
                self.assertEqual(self.shas(message), [])

    def test_messages_that_blame_a_pull_request_give_its_number(self):
        for message, number in (
            ("Reverts #1234", "1234"), ("Reverts pallets/flask#1234", "1234"), ("Regression from #12 (merged)", "12"),
            ("Fix bug introduced in (#123456)", "123456"), ("Broken by PR #1234.", "1234"), ("caused by /pull/1234", "1234"),
        ):
            with self.subTest(message=message):
                self.assertEqual(self.prs(message), [number])

    def test_numbers_that_do_not_blame_a_pull_request_are_left_alone(self):
        for message in ("Fixed #33159 -- Crash", "Merge pull request #1234 from a/b", "Regression in 3.2. Closes #1234", "caused by #7",
                        "caused by #1234567", "broken by 1234", "Fixes #12\nregression test", "caused by #12ab"):
            with self.subTest(message=message):
                self.assertEqual(self.prs(message), [])

    def test_a_hash_must_mix_letters_and_digits_before_it_is_looked_up(self):
        """The pattern alone also matches dates and words such as 'defaced'; mine_repo drops them."""
        message = "Regression in 903aaa3.\nBroken since 20240115.\nCaused by defaced pages.\nReverts #1234"
        asked = []

        def search(query, page):
            return {"items": [{"sha": FULL, "commit": {"message": message}}]}

        with mock.patch.object(gh, "search_commits", search), \
                mock.patch.object(mine, "pair", lambda repo, *job: asked.append((repo, *job))), \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(mine.mine_repo("a/b"), [])
        self.assertEqual(sorted(asked), [("a/b", FULL, "1234", True), ("a/b", FULL, "903aaa3", False)])

    # The patterns may not cross a full stop, but "github.com" has one.

    def test_a_link_to_the_commit_to_blame_is_understood(self):
        self.assertEqual(self.shas(f"Regression in https://github.com/django/django/commit/{FULL}"), [FULL])
        self.assertEqual(self.shas("Broken by http://www.github.com/django/django/commit/903aaa3."), ["903aaa3"])

    def test_a_link_does_not_let_the_blame_reach_past_the_end_of_its_sentence(self):
        for message in (f"This is a regression. See https://github.com/django/django/commit/{FULL}",
                        f"Regression in https://github.com/django/django/issues/1. See {FULL}",
                        f"Regression, see https://example.com/django/django/commit/{FULL}"):
            with self.subTest(message=message):
                self.assertEqual(self.shas(message), [])

    def test_a_hash_that_wraps_onto_the_next_line_is_found(self):
        for message in (f"This was a regression introduced in commit\n{FULL}.", f"This reverts commit\n  {FULL}."):
            with self.subTest(message=message):
                self.assertEqual(self.shas(message), [FULL])

    def test_a_link_to_the_pull_request_to_blame_is_understood(self):
        self.assertEqual(self.prs("Regression from https://github.com/pandas-dev/pandas/pull/12345"), ["12345"])

    def test_the_gh_form_of_a_number_is_understood(self):
        self.assertEqual(self.prs("Regression from gh-12345"), ["12345"])
        self.assertEqual(self.prs("bug introduced in (GH-12345)"), ["12345"])
        self.assertEqual(self.prs("caused by high-12345"), [])

    def test_a_link_into_another_repository_is_not_looked_up_in_this_one(self):
        messages = ["Regression from https://github.com/A/b/pull/11", "Regression from https://github.com/other/b/pull/22"]
        asked = []
        items = [{"sha": FULL, "commit": {"message": m}} for m in messages]
        with mock.patch.object(gh, "search_commits", lambda query, page: {"items": items}), \
                mock.patch.object(mine, "pair", lambda repo, *job: asked.append(job)), \
                contextlib.redirect_stdout(io.StringIO()):
            mine.mine_repo("a/b")
        self.assertEqual(asked, [(FULL, "11", True)])


class StopTests(unittest.TestCase):
    def test_a_token_that_cannot_be_used_stops_the_miner(self):
        with mock.patch.object(gh, "search_commits", mock.Mock(side_effect=gh.BadToken("no"))), self.assertRaises(gh.BadToken):
            mine.mine_repo("a/b")

    def test_a_damaged_file_in_the_cache_stops_the_miner_with_one_line(self):
        path = Path("tools") / ".cache" / "abc.gz"
        err = io.StringIO()
        with mock.patch.object(gh, "search_commits", mock.Mock(side_effect=gh.DamagedCache(path))), \
                mock.patch.object(mine, "bugs", lambda: mine.mine_repo("a/b")), contextlib.redirect_stderr(err):
            self.assertEqual(mine.main(["bugs"]), 1)
        self.assertEqual(err.getvalue(), f"{gh.DamagedCache(path)}\n")


    def test_a_search_that_github_does_not_answer_is_passed_over_and_a_fault_in_the_code_is_not(self):
        for error in (gh.NotFound("x"), gh.Unreachable(gh.API + "search/commits", 6, TimeoutError())):
            with self.subTest(error=repr(error)), mock.patch.object(gh, "search_commits", mock.Mock(side_effect=error)), \
                    contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(mine.mine_repo("a/b"), [])
        for error in (RuntimeError("dictionary changed size during iteration"), RecursionError("too deep"), NotImplementedError()):
            with self.subTest(error=repr(error)), mock.patch.object(gh, "search_commits", mock.Mock(side_effect=error)), \
                    contextlib.redirect_stdout(io.StringIO()), self.assertRaises(type(error)) as caught:
                mine.mine_repo("a/b")
            self.assertIs(caught.exception, error)

    REFUSED, UNREACHED = gh.NotFound("x"), gh.Unreachable(gh.API + "search/commits", 6, TimeoutError())

    def run_bugs(self, answers, earlier=(), found=()):
        """The miner on two projects, with these answers to its searches, one pair for each hash in `found` and a file from an
        earlier run. Returns its exit code, what it says on stderr, the total it tells and the hashes in the file."""
        def pair(sha):
            return {"original": {"sha": sha}, "fix": {"sha": FULL, "message": "x"}, "overlap": [], "restored": [], "size": 1, "isRevert": False}

        real, projects = mine.mine_repo, iter([found, ()])

        def mine_repo(repo, searches):
            real(repo, searches)
            return [pair(sha) for sha in next(projects)]

        told, said = io.StringIO(), io.StringIO()
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(mine, "OUT", Path(tmp)), mock.patch.object(mine, "mine_repo", mine_repo), \
                mock.patch.object(mine, "REPOS", {"a/b": "MIT", "a/c": "MIT"}), mock.patch.object(gh, "CACHE", Path("the-cache")), \
                mock.patch.object(gh, "search_commits", mock.Mock(side_effect=answers)), \
                contextlib.redirect_stdout(told), contextlib.redirect_stderr(said):
            path = Path(tmp, "bugs.json")
            path.write_text(earlier if isinstance(earlier, str) else json.dumps([pair(sha) for sha in earlier]), encoding="utf-8")
            code = mine.main(["bugs"])
            text = path.read_text(encoding="utf-8")
            self.told = told.getvalue()
            total = re.search(r"^total (\d+)$", told.getvalue(), re.M)
            return (code, said.getvalue().replace(str(path), path.name), total and int(total[1]),
                    text if isinstance(earlier, str) else sorted(c["original"]["sha"] for c in json.loads(text)))

    def test_searches_that_were_refused_and_that_got_no_answer_are_counted_apart(self):
        n, none = 2 * len(mine.PHRASES), {"items": []}
        kept = " A refusal is kept in the-cache, so a later run does not ask again."
        for name, answers, code, said in (
            ("all answered", [none] * n, 0, ""),
            ("one refused", [self.REFUSED] + [none] * (n - 1), 0,
             f"Of {n} searches, GitHub refused 1 and gave no answer to 0, so there can be more to find.{kept}\n"),
            ("two without an answer", [none] * (n - 2) + [self.UNREACHED] * 2, 0,
             f"Of {n} searches, GitHub refused 0 and gave no answer to 2, so there can be more to find.\n"),
            ("both", [self.REFUSED] * 3 + [self.UNREACHED] + [none] * (n - 4), 0,
             f"Of {n} searches, GitHub refused 3 and gave no answer to 1, so there can be more to find.{kept}\n"),
            ("all refused", [self.REFUSED] * n, 1,
             f"Of {n} searches, GitHub refused {n} and gave no answer to 0, so it answered none. Nothing was written.{kept}\n"),
            ("no network", [self.UNREACHED] * n, 1,
             f"Of {n} searches, GitHub refused 0 and gave no answer to {n}, so it answered none. Nothing was written.\n"),
        ):
            with self.subTest(name):
                self.assertEqual(self.run_bugs(answers), (code, said, None if code else 0, []))

    def test_a_run_whose_searches_were_all_refused_ends_the_same_when_that_comes_from_the_cache(self):
        asked = []

        def urlopen(req, timeout=None):
            asked.append(req)
            raise urllib.error.HTTPError(req.full_url, 422, "no", Message(), None)

        ends = []
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(gh, "CACHE", Path(tmp, "cache")), mock.patch.object(gh, "_token", "ghp_pretend"), \
                mock.patch.object(gh, "_requests", 0), mock.patch("urllib.request.urlopen", urlopen), mock.patch("time.sleep"), \
                mock.patch.object(mine, "REPOS", {"a/b": "MIT"}), mock.patch.object(mine, "OUT", Path(tmp, "out")):
            for _ in range(2):
                err = io.StringIO()
                with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
                    ends.append((mine.main(["bugs"]), err.getvalue(), len(asked)))
        self.assertEqual(ends[0], ends[1])
        self.assertEqual((ends[0][0], ends[0][2]), (1, len(mine.PHRASES)))

    def test_a_run_that_loses_searches_keeps_what_an_earlier_one_found_and_says_so(self):
        n, none = 2 * len(mine.PHRASES), {"items": []}
        lost = f"Of {n} searches, GitHub refused 0 and gave no answer to 1, so there can be more to find."
        for name, answers, code, said, total, file in (
            ("every search was answered", [none] * n, 0, "", 2, ["b", "c"]),
            ("the first one was lost", [self.UNREACHED] + [none] * (n - 1), 0,
             f"{lost} bugs.json keeps the pairs of an earlier run that this one did not find: 1.\n", 3, ["a", "b", "c"]),
            ("the last one was lost", [none] * (n - 1) + [self.UNREACHED], 0,
             f"{lost} bugs.json keeps the pairs of an earlier run that this one did not find: 1.\n", 3, ["a", "b", "c"]),
            ("it was stopped half way", [none] * (n - 1) + [gh.RateLimited("used up")], 1, "used up\n", None, ["a", "b", "c"]),
        ):
            with self.subTest(name):
                self.assertEqual(self.run_bugs(answers, ["a", "b"], ["b", "c"]),
                                 (code, said, total, file))
                # The file is not kept by git: a pair that leaves it is told.
                self.assertEqual("pairs of an earlier run that were not found again and are no longer in bugs.json: 1\n" in self.told,
                                 file == ["b", "c"])

    def test_a_403_that_is_not_about_a_limit_is_told_apart_from_no_answer(self):
        n, none = 2 * len(mine.PHRASES), {"items": []}
        limit = Message()
        limit["Retry-After"] = "1"
        url = gh.API + "search/commits"
        denied, limited = (gh.Unreachable(url, tries, urllib.error.HTTPError(url, 403, "no", headers, io.BytesIO(b"")))
                           for tries, headers in ((1, Message()), (6, limit)))
        why = (" A search that is not allowed was answered with status 403, which was not about the request limit: "
               "GitHub may not accept the token for this.")
        for name, answers, code, said in (
            ("one not allowed", [denied] + [none] * (n - 1), 0,
             f"Of {n} searches, GitHub refused 0, did not allow 1 and gave no answer to 0, so there can be more to find.{why}\n"),
            ("one of each", [denied, self.REFUSED, self.UNREACHED, limited] + [none] * (n - 4), 0,
             f"Of {n} searches, GitHub refused 1, did not allow 1 and gave no answer to 2, so there can be more to find."
             f" A refusal is kept in the-cache, so a later run does not ask again.{why}\n"),
            ("only the limit", [limited] * n, 1,
             f"Of {n} searches, GitHub refused 0 and gave no answer to {n}, so it answered none. Nothing was written.\n"),
            ("none allowed", [denied] * n, 1,
             f"Of {n} searches, GitHub refused 0, did not allow {n} and gave no answer to 0, so it answered none. Nothing was written.{why}\n"),
        ):
            with self.subTest(name):
                self.assertEqual(self.run_bugs(answers), (code, said, None if code else 0, []))
        # A search that was not allowed is a lost one: what an earlier run found for its project stays.
        self.assertEqual(self.run_bugs([denied] + [none] * (n - 1), ["a", "b"], ["b", "c"])[3], ["a", "b", "c"])

    def test_a_token_that_may_not_search_ends_the_run_with_an_error_that_does_not_show_it(self):
        n, err = len(mine.PHRASES), io.StringIO()
        with fakes.no_answer(403), tempfile.TemporaryDirectory() as tmp, mock.patch.object(mine, "REPOS", {"a/b": "MIT"}), \
                mock.patch.object(mine, "OUT", Path(tmp, "out")), contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(mine.main(["bugs"]), 1)
            self.assertFalse(Path(tmp, "out", "bugs.json").exists())
        self.assertIn(f"did not allow {n} and gave no answer to 0", err.getvalue())
        self.assertNotIn("ghp_pretend", err.getvalue())
        self.assertEqual(err.getvalue().count("\n"), 1)

    def test_earlier_pairs_are_kept_only_for_the_projects_that_lost_a_search_in_this_run(self):
        """The real client and its cache: a search that was refused once is not lost again in the next run."""
        def pair(sha, **project):
            return {**project, "original": {"sha": sha}, "fix": {"sha": FULL, "message": "x"}, "overlap": [], "restored": [], "size": 1,
                    "isRevert": False}

        earlier = [pair("1", repo="a/answered"), pair("2", repo="a/lost"), pair("3", repo="a/no-longer-listed"), pair("4")]
        lost_one = urllib.error.HTTPError("x", 422, "no", Message(), None), TimeoutError()
        asked = []
        for failure, runs in zip(lost_one, ((["2", "4"], []), (["2", "4"], ["2", "4"])), strict=True):
            def urlopen(req, timeout=None):
                asked.append(req.full_url)
                if "lost" in req.full_url:
                    raise failure
                return io.BytesIO(b'{"items": []}')

            with self.subTest(failure=repr(failure)), tempfile.TemporaryDirectory() as tmp, mock.patch.object(gh, "CACHE", Path(tmp, "cache")), \
                    mock.patch.object(gh, "_token", "ghp_pretend"), mock.patch.object(gh, "_requests", 0), mock.patch("time.sleep"), \
                    mock.patch("urllib.request.urlopen", urlopen), mock.patch.object(mine, "OUT", Path(tmp)), \
                    mock.patch.object(mine, "REPOS", {"a/lost": "MIT", "a/answered": "MIT"}):
                for left in runs:
                    asked.clear()
                    Path(tmp, "bugs.json").write_text(json.dumps(earlier), encoding="utf-8")
                    err = io.StringIO()
                    with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
                        self.assertEqual(mine.main(["bugs"]), 0)
                    found = json.loads(Path(tmp, "bugs.json").read_text(encoding="utf-8"))
                    self.assertEqual(sorted(c["original"]["sha"] for c in found), left)
                    self.assertEqual("keeps the pairs of an earlier run" in err.getvalue(), bool(left))
                self.assertEqual(asked != [], isinstance(failure, TimeoutError))

    def test_a_disk_that_fills_up_while_the_file_is_written_costs_nothing_found_earlier(self):
        write, real, left = Path.write_text, mine.bugs, []

        def full(path, text, **more):
            if path.name != "bugs.json.new":
                return write(path, text, **more)
            write(path, text[:20], **more)
            raise OSError(28, "No space left on device")

        def watched():
            try:
                return real()
            finally:
                left.append({p.name: sorted(c["original"]["sha"] for c in json.loads(p.read_text(encoding="utf-8"))) for p in mine.OUT.iterdir()})

        n, none = 2 * len(mine.PHRASES), {"items": []}
        with mock.patch.object(Path, "write_text", full), mock.patch.object(mine, "bugs", watched), self.assertRaisesRegex(OSError, "No space left"):
            self.run_bugs([none] * n, ["a", "b"], ["b", "c"])
        self.assertEqual(left, [{"bugs.json": ["a", "b"]}])

    def test_a_file_that_the_miner_did_not_write_is_left_alone(self):
        for text in ("found earlier", "{}x", "[1]", '[{"original": {"sha": "a"}, "fix": {"sha": "b"}}]'):
            with self.subTest(text):
                self.assertEqual(self.run_bugs([], text), (1, "bugs.json is not a list of pairs that this tool wrote. Move it away and run this "
                                                              "again. Nothing was written.\n", None, text))

    def test_a_refusal_after_the_search_stops_the_miner_with_one_line(self):
        found = {"items": [{"sha": FULL, "commit": {"message": f"This reverts commit {fakes.ORIGINAL}"}}]}
        used_up, until = Message(), Message()
        used_up["X-RateLimit-Remaining"], used_up["X-RateLimit-Reset"] = "0", "2800"
        until["Retry-After"] = "Thu, 01 Jan 1970 00:46:40 GMT"
        url = f"{gh.API}repos/a/b/commits/{FULL}"
        for name, headers, told in (
            ("no limit", Message(), f"GitHub answered with status 403 after 1 try, so it may not accept the token for this (asked for {url})"),
            ("used up", used_up, "GitHub's request limit is used up. It is lifted in about 31 minutes."),
            ("until a date", until, "GitHub's request limit is used up. It is lifted in about 31 minutes."),
        ):
            err = io.StringIO()
            with self.subTest(name), tempfile.TemporaryDirectory() as tmp, mock.patch.object(gh, "CACHE", Path(tmp, "cache")), \
                    mock.patch.object(gh, "_token", "ghp_pretend"), mock.patch.dict("os.environ", {"CASES_MAX_WAIT": "120"}), \
                    mock.patch.object(gh, "search_commits", lambda query, page: found), mock.patch("time.sleep"), \
                    mock.patch("time.time", lambda: 1000.0), \
                    mock.patch("urllib.request.urlopen", side_effect=urllib.error.HTTPError(url, 403, "no", headers, None)), \
                    mock.patch.object(mine, "REPOS", {"a/b": "MIT"}), mock.patch.object(mine, "OUT", Path(tmp, "out")), \
                    contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(mine.main(["bugs"]), 1)
                self.assertEqual(err.getvalue(), f"{told}\n")


class PairTests(unittest.TestCase):
    def setUp(self):
        self.hub = fakes.FakeGitHub()
        patch = mock.patch.object(gh, "api", self.hub.api)
        patch.start()
        self.addCleanup(patch.stop)

    def make_commit(self, sha, date, files, parents=(fakes.PARENT,), message="Fix bug"):
        c = {
            "sha": sha,
            "commit": {"message": message, "committer": {"date": date}},
            "parents": [{"sha": p} for p in parents],
            "files": files,
        }
        self.hub.add_commit(c)
        return c

    def test_a_single_commit_pr_merged_with_a_merge_commit_produces_a_candidate(self):
        merge_sha = "11" * 20
        pr_head = "22" * 20
        self.make_commit(pr_head, "2020-01-01T12:00:00Z", [
            file(fakes.PATH, "+    return sum(items)\n-    return sum(items or ())", additions=1, deletions=1),
        ])
        self.make_commit(merge_sha, "2020-01-01T12:05:00Z", [
            file(fakes.PATH, "+    return sum(items)", additions=1, deletions=1),
        ], parents=(fakes.PARENT, pr_head))
        self.make_commit(fakes.FIX, "2020-01-10T12:00:00Z", [
            file(fakes.PATH, "-    return sum(items)\n+    return sum(items or ())", additions=1, deletions=1),
        ], parents=(fakes.FIX_PARENT,), message="Regression from #42")
        self.hub.responses[f"repos/{fakes.REPO}/pulls/42"] = {
            "merged_at": "2020-01-01T12:05:00Z", "merge_commit_sha": merge_sha,
        }
        self.hub.responses[f"repos/{fakes.REPO}/pulls/42/commits"] = [{"sha": pr_head}]
        result = mine.pair(fakes.REPO, fakes.FIX, "42", True)
        self.assertIsNotNone(result)
        self.assertEqual(result["original"]["sha"], pr_head)
        self.assertEqual(result["overlap"], ["return sum(items)"])

    def test_a_multi_commit_pr_merged_with_a_merge_commit_is_skipped_with_a_logged_reason(self):
        merge_sha = "11" * 20
        self.make_commit(merge_sha, "2020-01-01T12:05:00Z", [file(fakes.PATH, additions=1, deletions=1)],
                         parents=(fakes.PARENT, "22" * 20))
        self.make_commit(fakes.FIX, "2020-01-10T12:00:00Z", [file(fakes.PATH, additions=1, deletions=1)],
                         parents=(fakes.FIX_PARENT,))
        self.hub.responses[f"repos/{fakes.REPO}/pulls/43"] = {
            "merged_at": "2020-01-01T12:05:00Z", "merge_commit_sha": merge_sha,
        }
        self.hub.responses[f"repos/{fakes.REPO}/pulls/43/commits"] = [{"sha": "22" * 20}, {"sha": "33" * 20}]
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertIsNone(mine.pair(fakes.REPO, fakes.FIX, "43", True))
        self.assertIn("#43", out.getvalue())
        self.assertIn("2 commits", out.getvalue())

    def test_an_unmerged_pr_is_skipped_with_a_logged_reason(self):
        self.make_commit(fakes.FIX, "2020-01-10T12:00:00Z", [file(fakes.PATH, additions=1, deletions=1)],
                         parents=(fakes.FIX_PARENT,))
        self.hub.responses[f"repos/{fakes.REPO}/pulls/44"] = {"merged_at": None, "merge_commit_sha": None}
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertIsNone(mine.pair(fakes.REPO, fakes.FIX, "44", True))
        self.assertIn("#44", out.getvalue())
        self.assertIn("not merged", out.getvalue())

    def test_a_squash_merged_pr_uses_its_merge_commit_directly(self):
        squash_sha = "44" * 20
        self.make_commit(squash_sha, "2020-01-01T12:00:00Z", [
            file(fakes.PATH, "+    return sum(items)\n-    return sum(items or ())", additions=1, deletions=1),
        ])
        self.make_commit(fakes.FIX, "2020-01-10T12:00:00Z", [
            file(fakes.PATH, "-    return sum(items)\n+    return sum(items or ())", additions=1, deletions=1),
        ], parents=(fakes.FIX_PARENT,))
        self.hub.responses[f"repos/{fakes.REPO}/pulls/45"] = {
            "merged_at": "2020-01-01T12:05:00Z", "merge_commit_sha": squash_sha,
        }
        result = mine.pair(fakes.REPO, fakes.FIX, "45", True)
        self.assertIsNotNone(result)
        self.assertEqual(result["original"]["sha"], squash_sha)
        self.assertNotIn(f"repos/{fakes.REPO}/pulls/45/commits", self.hub.asked)

    def test_a_missing_pr_is_skipped_with_a_logged_reason(self):
        self.make_commit(fakes.FIX, "2020-01-10T12:00:00Z", [file(fakes.PATH, additions=1, deletions=1)],
                         parents=(fakes.FIX_PARENT,))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertIsNone(mine.pair(fakes.REPO, fakes.FIX, "404", True))
        self.assertIn("#404", out.getvalue())
        self.assertIn("not found", out.getvalue())

    def test_a_fix_that_touches_the_renamed_version_of_the_original_file_produces_a_candidate(self):
        old_path, new_path = "src/click/old.py", "src/click/new.py"
        self.make_commit(fakes.ORIGINAL, "2020-01-01T12:00:00Z", [
            file(old_path, "+    return sum(items)\n-    return sum(items or ())", additions=1, deletions=1),
        ])
        renamed = {**file(new_path, "-    return sum(items)\n+    return sum(items or ())",
                          additions=1, deletions=1, status="renamed"), "previous_filename": old_path}
        self.make_commit(fakes.FIX, "2020-01-10T12:00:00Z", [renamed], parents=(fakes.FIX_PARENT,))
        result = mine.pair(fakes.REPO, fakes.FIX, fakes.ORIGINAL, False)
        self.assertIsNotNone(result)
        self.assertEqual(result["original"]["sha"], fakes.ORIGINAL)
        self.assertEqual(result["overlap"], ["return sum(items)"])
        self.assertEqual(result["restored"], ["return sum(items or ())"])

    def test_a_revert_of_a_rename_from_the_original_commit_produces_a_candidate(self):
        old_path, new_path = "src/click/old.py", "src/click/new.py"
        orig_renamed = {**file(new_path, "+    return sum(items)\n-    return sum(items or ())",
                               additions=1, deletions=1, status="renamed"), "previous_filename": old_path}
        fix_reverted = {**file(old_path, "-    return sum(items)\n+    return sum(items or ())",
                               additions=1, deletions=1, status="renamed"), "previous_filename": new_path}
        self.make_commit(fakes.ORIGINAL, "2020-01-01T12:00:00Z", [orig_renamed])
        self.make_commit(fakes.FIX, "2020-01-10T12:00:00Z", [fix_reverted], parents=(fakes.FIX_PARENT,))
        result = mine.pair(fakes.REPO, fakes.FIX, fakes.ORIGINAL, False)
        self.assertIsNotNone(result)
        self.assertEqual(result["overlap"], ["return sum(items)"])


class CleanTests(unittest.TestCase):
    def test_the_main_branch_is_asked_for_afresh(self):
        """The candidates are recorded as checked today. The pretend GitHub refuses a cached HEAD."""
        hub = fakes.github()
        hub.responses[f"repos/{fakes.REPO}/commits"] = []
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(mine, "OUT", Path(tmp)), \
                mock.patch.object(mine, "REPOS", {fakes.REPO: "BSD-3-Clause"}), mock.patch.object(gh, "api", hub.api), \
                contextlib.redirect_stdout(io.StringIO()):
            mine.clean()
        self.assertIn(f"repos/{fakes.REPO}/commits/HEAD", hub.asked)

    def test_clean_rejects_an_added_line_that_only_survives_in_a_comment_or_longer_line(self):
        patch = "\n".join([
            "+    if items is None:",
            "+        return 0",
            "+    if not items:",
            "+        return 0",
            "+    for item in items:",
            "+        total += item",
        ])
        commit = {
            "sha": fakes.ORIGINAL,
            "commit": {"message": "Add total helper", "committer": {"date": "2021-01-01T00:00:00Z"}},
            "parents": [{"sha": fakes.PARENT}],
            "files": [file(fakes.PATH, patch, additions=6, deletions=0)],
        }
        cases = {
            "comment": "\n".join([
                "    # if items is None:",
                "        return 0",
                "    if not items:",
                "        return 0",
                "    for item in items:",
                "        total += item",
            ]),
            "longer line": "\n".join([
                "    if items is None: return -1",
                "        return 0",
                "    if not items:",
                "        return 0",
                "    for item in items:",
                "        total += item",
            ]),
            "whole stripped lines": "\n".join([
                "        if items is None:",
                "            return 0",
                "        if not items:",
                "            return 0",
                "        for item in items:",
                "            total += item",
            ]),
        }
        for name, head_text in cases.items():
            hub = fakes.github()
            hub.add_commit(commit)
            hub.files[(fakes.HEAD, fakes.PATH)] = head_text
            seen_first = False

            def api(path, use_cache=True, **params):
                nonlocal seen_first
                if path == f"repos/{fakes.REPO}/commits":
                    if not seen_first:
                        seen_first = True
                        return [{"sha": fakes.ORIGINAL}]
                    return []
                return hub.api(path, use_cache=use_cache, **params)

            with self.subTest(name=name), tempfile.TemporaryDirectory() as tmp, \
                    mock.patch.object(mine, "OUT", Path(tmp)), \
                    mock.patch.object(mine, "REPOS", {fakes.REPO: "BSD-3-Clause"}), \
                    mock.patch.object(gh, "api", api), \
                    mock.patch.object(gh, "raw", hub.raw), \
                    contextlib.redirect_stdout(io.StringIO()):
                mine.clean()
                saved = json.loads((Path(tmp) / "clean.json").read_text(encoding="utf-8"))
                if name == "whole stripped lines":
                    self.assertEqual(len(saved), 1)
                    self.assertEqual(saved[0]["original"]["sha"], fakes.ORIGINAL)
                else:
                    self.assertEqual(saved, [])

    def test_clean_expands_tabs_before_stripping_on_both_sides(self):
        lines = [
            "  if x:\t# note",
            "    return 0",
            "  if not y:",
            "    return 1",
            "  for z in items:",
            "    total += z",
        ]
        patch = "\n".join("+" + line for line in lines)
        commit = {
            "sha": fakes.ORIGINAL,
            "commit": {"message": "Add helper", "committer": {"date": "2021-01-01T00:00:00Z"}},
            "parents": [{"sha": fakes.PARENT}],
            "files": [file(fakes.PATH, patch, additions=6, deletions=0)],
        }
        hub = fakes.github()
        hub.add_commit(commit)
        hub.files[(fakes.HEAD, fakes.PATH)] = "\n".join(lines) + "\n"
        seen_first = False

        def api(path, use_cache=True, **params):
            nonlocal seen_first
            if path == f"repos/{fakes.REPO}/commits":
                if not seen_first:
                    seen_first = True
                    return [{"sha": fakes.ORIGINAL}]
                return []
            return hub.api(path, use_cache=use_cache, **params)

        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(mine, "OUT", Path(tmp)), \
                mock.patch.object(mine, "REPOS", {fakes.REPO: "BSD-3-Clause"}), \
                mock.patch.object(gh, "api", api), \
                mock.patch.object(gh, "raw", hub.raw), \
                contextlib.redirect_stdout(io.StringIO()):
            mine.clean()
            saved = json.loads((Path(tmp) / "clean.json").read_text(encoding="utf-8"))
            self.assertEqual(len(saved), 1)

    GUARDS = ["    if items is None:", "        return 0", "    if not items:", "        x = [", "        ]", "    for item in items:"]

    def mined(self, now, *more, also=()):
        """How many candidates there are when a change added the guards, and `more` files, and the file is like this today.
        The files named in `also` are on the main branch too."""
        hub = fakes.github()
        patch = "\n".join(["@@ -0,0 +1,6 @@", *("+" + line for line in self.GUARDS)])
        c = fakes.commit(fakes.ORIGINAL, "Add guards", "2021-01-01T00:00:00Z", [], [fakes.PARENT])
        c["files"] = [file(fakes.PATH, patch, additions=len(self.GUARDS)), *more]
        hub.add_commit(c)
        hub.files[(fakes.HEAD, fakes.PATH)] = "\n".join(now) + "\n"
        for path in also:
            hub.files[(fakes.HEAD, path)] = "x = compute_total(items)\n"
        listed = iter([[{"sha": fakes.ORIGINAL}]])

        def api(path, use_cache=True, **params):
            return next(listed, []) if path == f"repos/{fakes.REPO}/commits" else hub.api(path, use_cache=use_cache, **params)

        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(mine, "OUT", Path(tmp)), \
                mock.patch.object(mine, "REPOS", {fakes.REPO: "BSD-3-Clause"}), mock.patch.object(gh, "api", api), \
                mock.patch.object(gh, "raw", hub.raw), contextlib.redirect_stdout(io.StringIO()):
            mine.clean()
            return len(json.loads(Path(tmp, "clean.json").read_text(encoding="utf-8")))

    def test_clean_suggests_only_what_the_builder_would_not_refuse(self):
        a, b, c, d, e, f = self.GUARDS
        for name, now, count in (
            ("as it was", [a, b, c, d, e, f], 1),
            ("other lines came between", [a, "x = 1", b, c, "", d, e, "y = 1", f], 1),
            ("a short line is somewhere else", [e, a, b, c, d, f], 1),
            ("a line was moved", [f, a, b, c, d, e], 0),
            ("a very short line is gone", [a, b, c, d, f], 0),
        ):
            with self.subTest(name):
                self.assertEqual(self.mined(now), count)

    def test_clean_does_not_suggest_a_change_with_a_file_it_cannot_look_at(self):
        other, new_line = "src/click/types.py", "@@ -0,0 +1 @@\n+x = compute_total(items)"
        for name, more, also, count in (
            ("all of it is on the main branch", file(other, new_line), [other], 1),
            # GitHub leaves out the patch of a file when it is too long.
            ("a patch that was left out, of a file that is on the main branch", file(other, None), [other], 0),
            ("a file with new lines that is gone from the main branch", file(other, new_line), [], 0),
            # The builder accepts such a case when it shows the other file only.
            ("a file that the change deleted has nothing to look for", file(other, "@@ -1 +0,0 @@\n-x = 1", 0, 1, "removed"), [], 1),
        ):
            with self.subTest(name):
                self.assertEqual(self.mined(self.GUARDS, more, also=also), count)

    def test_clean_asks_the_check_of_the_builder(self):
        import build_cases
        self.assertEqual(self.mined(self.GUARDS), 1)
        hub = fakes.github()
        for lost, words in (((["x = 1"], None), "no longer on the main branch: 'x = 1'"), (([], "x = 1"), "in the same order: 'x = 1'")):
            with self.subTest(words), mock.patch.object(build_cases, "lost_lines", return_value=lost), \
                    mock.patch.object(build_cases, "licensed", lambda: {fakes.REPO}), mock.patch.object(build_cases, "others", list):
                self.assertEqual(self.mined(self.GUARDS), 0)
                with mock.patch.object(gh, "api", hub.api), mock.patch.object(gh, "raw", hub.raw), \
                        self.assertRaisesRegex(build_cases.Bad, words):
                    build_cases.build(fakes.clean())

    def test_clean_creates_the_candidates_folder_if_it_does_not_exist(self):
        hub = fakes.github()
        hub.responses[f"repos/{fakes.REPO}/commits"] = []
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp, "missing", "candidates")
            with mock.patch.object(mine, "OUT", out_dir), \
                    mock.patch.object(mine, "REPOS", {fakes.REPO: "BSD-3-Clause"}), \
                    mock.patch.object(gh, "api", hub.api), \
                    contextlib.redirect_stdout(io.StringIO()):
                mine.clean()
            self.assertEqual(json.loads((out_dir / "clean.json").read_text(encoding="utf-8")), [])


class CliTests(unittest.TestCase):
    SCRIPT = str(Path(__file__).resolve().parent.parent / "mine.py")

    def run_cli(self, *args):
        return subprocess.run([sys.executable, self.SCRIPT, *args], capture_output=True, text=True)

    def test_help_prints_usage_and_exits_zero(self):
        for flag in ("--help", "-h"):
            with self.subTest(flag=flag):
                res = self.run_cli(flag)
                self.assertEqual(res.returncode, 0)
                self.assertIn("python tools/mine.py bugs", res.stdout)
                self.assertNotIn("Traceback", res.stderr)

    def test_unknown_or_missing_argument_prints_usage_and_exits_nonzero(self):
        for args in ((), ("--nope",), ("unknown",)):
            with self.subTest(args=args):
                res = self.run_cli(*args)
                self.assertNotEqual(res.returncode, 0)
                self.assertIn("python tools/mine.py bugs", res.stdout + res.stderr)
                self.assertNotIn("Traceback", res.stdout + res.stderr)

    def test_extra_argument_prints_usage_and_exits_nonzero(self):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(mine, "bugs", side_effect=AssertionError("must not run bugs")), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = mine.main(["bugs", "extra"])
        self.assertNotEqual(code, 0)
        self.assertIn("python tools/mine.py bugs", out.getvalue() + err.getvalue())

    def test_without_token_and_github_cli_stops_with_one_line_saying_how_to_set_a_token(self):
        refused = "ghp_refused999"
        scenarios = (
            ("no gh", {"GITHUB_TOKEN": ""}, FileNotFoundError("gh"), AssertionError("must not touch network")),
            ("gh not logged in", {"GITHUB_TOKEN": ""}, subprocess.CalledProcessError(1, ["gh", "auth", "token"]),
             AssertionError("must not touch network")),
            ("401 refused token", {"GITHUB_TOKEN": refused}, AssertionError("must not run gh"),
             urllib.error.HTTPError(gh.API, 401, "Unauthorized", None, None)),
        )
        seen_messages = set()
        for command in ("bugs", "clean"):
            for name, env, cli_err, net_err in scenarios:
                out, err = io.StringIO(), io.StringIO()
                with self.subTest(command=command, scenario=name), tempfile.TemporaryDirectory() as tmp, \
                        mock.patch.object(gh, "CACHE", Path(tmp, "cache")), \
                        mock.patch.object(gh, "_token", None), \
                        mock.patch.object(mine, "OUT", Path(tmp, "out")), \
                        mock.patch.object(mine, "REPOS", {fakes.REPO: "BSD-3-Clause"}), \
                        mock.patch.dict("os.environ", env), \
                        mock.patch("subprocess.run", side_effect=cli_err), \
                        mock.patch("time.sleep"), \
                        mock.patch("urllib.request.urlopen", side_effect=net_err), \
                        contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    code = mine.main([command])
                    self.assertNotEqual(code, 0)
                    lines = (out.getvalue() + err.getvalue()).strip().splitlines()
                    self.assertEqual(len(lines), 1)
                    self.assertIn("GITHUB_TOKEN", lines[0])
                    self.assertNotIn(refused, lines[0])
                    seen_messages.add(lines[0])
        self.assertEqual(len(seen_messages), 1)


if __name__ == "__main__":
    unittest.main()
