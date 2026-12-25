"""build_cases.build(): the rules a case must meet (docs/CURATION.md) and what it becomes."""
import contextlib
import io
import re
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

import fakes
import build_cases
import gh
from build_cases import Bad
from fakes import FIX, FIX_PARENT, HEAD, ORIGINAL, PARENT, PATH, REPO, bug, clean

_REAL_API = gh.api
SHORTER = "def total(items):\n    return sum(items or ())\n"
OTHER = "src/click/utils.py"


class BuildCase(unittest.TestCase):
    def setUp(self):
        self.hub = fakes.github()
        for target, name, value in (
            (gh, "api", self.hub.api), (gh, "raw", self.hub.raw),
            (build_cases, "diff_file", fakes.remembered_diffs(self.hub)),
            (build_cases, "others", lambda: self.hub.others),
            (build_cases, "dt", fakes.frozen("2026-12-20T09:00:00")),
        ):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def build(self, a):
        self.printed = io.StringIO()
        with contextlib.redirect_stdout(self.printed):
            return build_cases.build(a)

    def rejects(self, a, why):
        with self.assertRaisesRegex(Bad, why):
            self.build(a)

    def commit(self, sha):
        return self.hub.responses[f"repos/{REPO}/commits/{sha}"]

    def pulls(self, *prs, of=ORIGINAL):
        """The pull requests GitHub lists for a commit."""
        self.hub.responses[f"repos/{REPO}/commits/{of}/pulls"] = list(prs)

    def numbered(self, p):
        """A pull request that can be asked for by its number."""
        self.hub.responses[f"repos/{REPO}/pulls/{p['number']}"] = p

    def forget_pulls(self):
        """Back to a GitHub that knows no pull request, between the parts of one test."""
        for key in [k for k in self.hub.responses if "/pulls" in k]:
            del self.hub.responses[key]


def pr(number, repo=REPO, merged="2020-01-01T12:00:00Z", base="main", merge_commit=None, title="Another change"):
    return {"number": number, "html_url": f"https://github.com/{repo}/pull/{number}", "merged_at": merged,
            "merge_commit_sha": merge_commit, "title": title, "base": {"ref": base, "repo": {"full_name": repo}}}


class SmallPartsTests(BuildCase):
    def test_need_raises_the_reason_only_when_a_rule_is_broken(self):
        self.assertIsNone(build_cases.need(True, "fine"))
        with self.assertRaisesRegex(Bad, "^the reason$"):
            build_cases.need(False, "the reason")

    def test_a_reference_has_the_link_date_and_first_line_of_the_commit(self):
        self.assertEqual(build_cases.ref(REPO, self.commit(ORIGINAL), None), {
            "sha": ORIGINAL, "url": f"https://github.com/{REPO}/commit/{ORIGINAL}",
            "date": "2020-01-01T12:00:00Z", "subject": "Drop a redundant check (#77)"})

    def test_a_reference_is_dated_by_the_merge_when_there_was_a_pull_request(self):
        merged = {"merged_at": "2020-02-03T04:05:06Z"}
        self.assertEqual(build_cases.ref(REPO, self.commit(ORIGINAL), merged)["date"], "2020-02-03T04:05:06Z")

    def pull(self):
        return build_cases.pull(REPO, self.commit(ORIGINAL))

    def test_the_merged_pull_request_of_the_commit_is_used(self):
        self.pulls(pr(75, merged=None), pr(76, repo="someone/click"), pr(77, base="8.1.x"))
        self.assertEqual(self.pull(), {"number": 77, "url": f"https://github.com/{REPO}/pull/77", "base": "8.1.x",
                                       "merged_at": "2020-01-01T12:00:00Z", "on_main": False})

    def test_the_repository_name_is_compared_without_regard_to_case(self):
        self.pulls(pr(77, repo="Pallets/Click"))
        self.assertEqual(self.pull()["number"], 77)

    def test_a_commit_without_a_merged_pull_request_here_has_none(self):
        self.assertIsNone(self.pull())  # GitHub answers 404
        for prs in ([], [pr(75, merged=None)], [pr(76, repo="someone/click")]):
            with self.subTest(prs=len(prs)):
                self.pulls(*prs)
                self.assertIsNone(self.pull())

    def test_the_number_in_the_subject_wins_over_a_release_that_contains_the_commit(self):
        ours = {"number": 77, "url": f"https://github.com/{REPO}/pull/77", "base": "dev",
                "merged_at": "2020-01-01T12:00:00Z", "on_main": False}
        cases = {
            "it merged as this commit": (pr(77, base="dev", merge_commit=ORIGINAL), [pr(80, base="master")]),
            "GitHub lists it for the commit": (pr(77, base="dev"), [pr(80, base="master"), pr(77, base="dev")]),
            "the commit is a copy with its title": (pr(77, base="dev", title=" Drop a redundant check "),
                                                    [pr(80, base="master", merge_commit=ORIGINAL)]),
            "a copy, and GitHub knows no pull request": (pr(77, base="dev", title="Drop a redundant check"), None),
        }
        for why, (named, listed) in cases.items():
            with self.subTest(why=why):
                self.forget_pulls()
                self.numbered(named)
                if listed is not None:
                    self.pulls(*listed)
                self.assertEqual(self.pull(), ours)

    def test_a_number_in_the_subject_that_is_another_change_is_not_the_pull_request(self):
        """A commit can end in the number of the pull request it reverts or repairs."""
        for subject in ("Revert the check (#77)", "Fix the regression in (#77)", "(#77)"):
            for listed, expected in (([pr(80, base="8.1.x")], 80), ([], None), (None, None)):
                with self.subTest(subject=subject, listed=listed):
                    self.forget_pulls()
                    self.commit(ORIGINAL)["commit"]["message"] = subject
                    self.numbered(pr(77, title="Drop a redundant check", merge_commit=HEAD))
                    if listed is not None:
                        self.pulls(*listed)
                    found = self.pull()
                    self.assertEqual(found and found["number"], expected)

    def test_a_pull_request_without_a_title_is_not_matched_by_an_empty_subject(self):
        self.commit(ORIGINAL)["commit"]["message"] = "(#77)"
        self.numbered(pr(77, title=""))
        self.pulls(pr(80))
        self.assertEqual(self.pull()["number"], 80)

    def test_the_last_number_in_the_subject_is_the_pull_request(self):
        self.commit(ORIGINAL)["commit"]["message"] = 'Revert "Fix (#75)" (#76) (#77)\n\nSee (#74)'
        for number in (74, 75, 76):
            self.numbered(pr(number, merge_commit=ORIGINAL))
        self.numbered(pr(77, title='Revert "Fix (#75)" (#76)'))
        self.assertEqual(self.pull()["number"], 77)

    def test_a_number_that_is_no_pull_request_merged_here_falls_back_to_the_list(self):
        self.pulls(pr(80))
        self.assertEqual(self.pull()["number"], 80)  # 77 is a 404: an issue has that number
        for other in (pr(77, merged=None), pr(77, repo="someone/click")):
            with self.subTest(merged=other["merged_at"]):
                self.numbered(other)
                self.assertEqual(self.pull()["number"], 80)

    def test_a_number_elsewhere_in_the_subject_is_not_the_pull_request(self):
        self.numbered(pr(77))
        self.pulls(pr(80, base="3.6"))
        for subject in ("bpo-1: Drop a check (GH-77)", "Fix the bug from (#77) again", 'Revert "Drop a check (#77)"', "Fix #77"):
            with self.subTest(subject=subject):
                self.commit(ORIGINAL)["commit"]["message"] = f"{subject}\n\n(#77)"
                self.assertEqual(self.pull()["number"], 80)

    def test_the_pull_request_that_merged_as_this_commit_is_preferred_in_the_list(self):
        self.pulls(pr(80, merge_commit=HEAD), pr(81, merge_commit=ORIGINAL))
        self.assertEqual(self.pull()["number"], 81)


class BugCaseTests(BuildCase):
    def test_the_reference_bug_is_accepted_and_facts_come_from_the_commits(self):
        self.pulls(pr(77))
        case = self.build(bug())
        self.assertEqual(case["title"], "Drop a redundant check")
        self.assertEqual(case["license"], "BSD-3-Clause")
        self.assertEqual(case["pr"], {"number": 77, "url": f"https://github.com/{REPO}/pull/77", "base": "main"})
        self.assertEqual(case["original"]["sha"], ORIGINAL)
        self.assertEqual(case["since"], 1)
        self.assertEqual((case["files"][0]["add"], case["files"][0]["del"]), (0, 2))
        outcome = case["outcome"]
        self.assertEqual((outcome["type"], outcome["fix"]["sha"], outcome["daysLive"]), ("hotfix", FIX, 12))
        self.assertEqual((outcome["files"][0]["add"], outcome["files"][0]["del"]), (2, 0))

    def test_answer_and_near_lines_are_kept_without_their_code(self):
        case = self.build(bug())
        self.assertEqual(case["answer"], [{"path": PATH, "side": "old", "line": 2}])
        self.assertEqual(case["near"], [{"path": PATH, "side": "new", "line": 2}])

    def test_only_a_trailing_pull_request_number_is_cut_from_the_title(self):
        for subject, title in (("Fix (#12) twice (#77)", "Fix (#12) twice"), ("Fixed #33159 -- Alias", "Fixed #33159 -- Alias")):
            with self.subTest(subject=subject):
                self.commit(ORIGINAL)["commit"]["message"] = subject
                self.assertEqual(self.build(bug())["title"], title)

    def test_a_branch_or_tag_is_not_a_commit_and_nothing_is_asked_for(self):
        for field, sha in (("original", ORIGINAL), ("fix", FIX)):
            for name in ("main", "v8.1.0", "HEAD", sha[:6], f" {sha}", "", None):
                self.hub.responses[f"repos/{REPO}/commits/{name}"] = self.commit(sha)
                with self.subTest(field=field, name=name):
                    self.hub.asked.clear()
                    self.rejects(bug(**{field: name}), f"^{field} must be a commit hash: {name!r}$")
                    self.assertEqual(self.hub.asked, [])

    def test_a_branch_or_tag_that_looks_like_a_hash_is_not_a_commit(self):
        for field, sha in (("original", ORIGINAL), ("fix", FIX)):
            for name in ("20240131", "DeadBeef"):
                self.hub.responses[f"repos/{REPO}/commits/{name}"] = self.commit(sha)
                with self.subTest(field=field, name=name):
                    self.rejects(bug(**{field: name}), f"^{field} must be a commit hash: '{name}' is the name of a branch or tag$")

    def test_the_start_of_a_hash_names_the_commit_and_the_case_has_all_of_it(self):
        short = {"original": ORIGINAL[:7], "fix": FIX[:9].upper()}
        for field, sha in (("original", ORIGINAL), ("fix", FIX)):
            self.hub.responses[f"repos/{REPO}/commits/{short[field]}"] = self.commit(sha)
        self.assertEqual(self.build(bug(**short)), self.build(bug()))

    def test_a_commit_has_one_case_and_nothing_is_asked_for_before_that_is_known(self):
        for sha in (ORIGINAL, ORIGINAL[:7], ORIGINAL[:9].upper()):
            for place, why in (("content/annotations/other.json", "already has a case: content/annotations/other.json"),
                               ("content/rejected/other.json", "was looked at before and turned down. content/rejected/other.json says why")):
                for original in (ORIGINAL, ORIGINAL[:8]):
                    with self.subTest(sha=sha, place=place, original=original):
                        self.hub.asked.clear()
                        self.hub.others = [(place, clean(original=sha))]
                        self.rejects(bug(original=original), f"^{re.escape(f'original {original} of {REPO} {why}')}$")
                        self.assertEqual(self.hub.asked, [])

    def test_the_case_itself_or_one_of_another_commit_or_project_is_not_in_its_way(self):
        self.hub.others = [("content/annotations/click-total-none.json", bug()), ("content/annotations/a.json", clean(original=FIX)),
                           ("content/annotations/b.json", {**clean(), "repo": "pallets/flask"}), ("content/rejected/c.json", {}),
                           ("content/annotations/d.json", clean(original="")), ("content/annotations/e.json", clean(original=5))]
        self.build(bug())
        self.hub.others = [("content/rejected/click-total-none.json", bug())]  # taken back without a word of why
        self.rejects(bug(), "turned down")

    def test_the_repository_must_be_on_the_licence_list(self):
        self.rejects(bug(repo="someone/private"), "not on the permissive licence list")
        self.rejects(bug(repo="getpelican/pelican"), "not on the permissive licence list")

    def test_the_kind_must_be_bug_or_clean(self):
        self.rejects(bug(kind="maybe"), "kind must be bug or clean")

    def test_every_written_field_is_required(self):
        for field in ("prompt", "hint", "happened", "why", "lesson"):
            missing = bug()
            del missing[field]
            for a in (missing, bug(**{field: ""}), bug(**{field: " \n"})):
                with self.subTest(field=field, value=a.get(field)):
                    self.rejects(a, f"{field} is missing")

    def test_the_length_limits_are_the_ones_in_the_curation_guide(self):
        guide = (build_cases.ROOT / "docs" / "CURATION.md").read_text(encoding="utf-8")
        for field in ("prompt", "hint", "happened", "why", "lesson"):
            limit = int(re.search(rf"^- `{field}` \(max (\d+)", guide, re.M)[1])
            with self.subTest(field=field, limit=limit):
                self.assertEqual(self.build(bug(**{field: "x" * limit}))[field], "x" * limit)
                self.rejects(bug(**{field: "x" * (limit + 1)}), f"{field} is {limit + 1} chars, limit {limit}")

    def test_the_curation_guide_names_every_key_the_builder_knows_and_no_other(self):
        guide = (build_cases.ROOT / "docs" / "CURATION.md").read_text(encoding="utf-8")
        fields = re.search(r"^## Fields\n(.+?)^## ", guide, re.M | re.S)[1]
        # An entry starts with its field, or with two: "- `original` and `fix`: ...".
        entries = {name: text for names, text in re.findall(r"^- ((?:`\w+`(?: and )?)+)(?: \([^)]*\))?: (.+)$", fields, re.M)
                   for name in re.findall(r"`(\w+)`", names)}
        self.assertEqual(sorted(entries), sorted(build_cases.ANNOTATION_KEYS))
        for field, keys in (("answer", build_cases.LINE_KEYS), ("near", build_cases.LINE_KEYS),
                            ("links", build_cases.LINK_KEYS), ("diagnosis", build_cases.DIAGNOSIS_KEYS)):
            with self.subTest(field=field):
                self.assertEqual(sorted(k for k in keys if f"`{k}`" not in entries[field]), [])

    def test_the_fields_the_curation_guide_says_can_be_left_out_are_the_ones_that_can(self):
        guide = (build_cases.ROOT / "docs" / "CURATION.md").read_text(encoding="utf-8")
        said = {m[1] for m in re.finditer(r"^- `(\w+)`.*?(?:can be left out|Left out, it is)", guide, re.M)}
        whole = bug(since=1, near=[], links=[], twoBranches=False)
        self.assertEqual(set(whole), build_cases.ANNOTATION_KEYS)
        optional = set()
        for key in set(whole) - {"id"}:  # main() asks for that one
            with contextlib.suppress(Bad, KeyError):
                self.build({k: v for k, v in whole.items() if k != key})
                optional.add(key)
        self.assertEqual(said, optional)

    def test_the_categories_are_the_ones_in_the_curation_guide(self):
        guide = (build_cases.ROOT / "docs" / "CURATION.md").read_text(encoding="utf-8")
        listed = re.search(r"^- `category`: one of (.+)\.$", guide, re.M)[1].split(", ")
        self.assertEqual(sorted(listed), sorted(build_cases.CATEGORIES))
        for category in listed:
            self.assertEqual(self.build(bug(category=category))["category"], category)
        for category in ("None-Handling", "other", "", None):
            with self.subTest(category=category):
                self.rejects(bug(category=category), "category must be one of")

    def test_difficulty_is_one_two_or_three(self):
        for d in (1, 2, 3):
            self.assertEqual(self.build(bug(difficulty=d))["difficulty"], d)
        for d in (0, 4, 1.5, "2", None):
            with self.subTest(difficulty=d):
                self.rejects(bug(difficulty=d), "difficulty must be")

    def test_since_is_a_whole_number_from_one(self):
        self.assertEqual(self.build(bug(since=7))["since"], 7)
        for since in (0, -1, 1.0, "2", True, None):
            with self.subTest(since=since):
                self.rejects(bug(since=since), "since must be an integer")

    def test_the_original_must_have_exactly_one_parent(self):
        for parents in ([], [{"sha": PARENT}, {"sha": HEAD}]):
            with self.subTest(parents=len(parents)):
                self.commit(ORIGINAL)["parents"] = parents
                self.rejects(bug(), "original must have one parent")

    def test_the_fix_must_have_exactly_one_parent(self):
        for parents in ([], [{"sha": FIX_PARENT}, {"sha": HEAD}], [{"sha": FIX_PARENT}, {"sha": HEAD}, {"sha": PARENT}]):
            with self.subTest(parents=len(parents)):
                self.commit(FIX)["parents"] = parents
                self.rejects(bug(), "^fix must have one parent$")

    def test_both_commits_need_a_title(self):
        for name, sha, messages in (("original", ORIGINAL, ("", " \n\nText.", "(#77)", " (#77)\n\nText.")), ("fix", FIX, (" \n\n" + bug()["quote"],))):
            message = self.commit(sha)["commit"]["message"]
            for untitled in messages:
                self.commit(sha)["commit"]["message"] = untitled
                with self.subTest(name=name, message=untitled):
                    self.rejects(bug(), f"^{name} has no title: ")
            self.commit(sha)["commit"]["message"] = message

    def test_only_source_files_the_change_touched_can_be_shown(self):
        for path in ("tests/test_core.py", "src/click/never_touched.py"):
            with self.subTest(path=path):
                self.rejects(bug(show=[PATH, path]), "show must be a subset")

    def test_files_left_out_are_counted_and_source_files_left_out_are_named(self):
        self.assertEqual(self.build(bug())["hiddenFiles"], 1)
        self.assertEqual(self.printed.getvalue(), "")
        self.commit(ORIGINAL)["files"].append({"filename": OTHER})
        self.assertEqual(self.build(bug())["hiddenFiles"], 2)
        self.assertIn(OTHER, self.printed.getvalue())

    def test_a_bug_has_one_to_four_answer_lines(self):
        four = [
            {"path": PATH, "side": "new", "line": 1, "code": "def total(items):"},
            {"path": PATH, "side": "old", "line": 2, "code": "if items is None:"},
            {"path": PATH, "side": "old", "line": 3, "code": "return 0"},
            {"path": PATH, "side": "new", "line": 2, "code": "return sum(items)"},
        ]
        for count in (1, 4):
            self.assertEqual(len(self.build(bug(answer=four[:count], near=[]))["answer"]), count)
        for count in (0, 5):
            with self.subTest(count=count):
                self.rejects(bug(answer=four[:1] * count), "one to four answer lines")

    def test_answer_and_near_lines_must_match_the_diff(self):
        wrong = {"path": PATH, "side": "old", "line": 2, "code": "if items:"}
        self.rejects(bug(answer=[wrong]), "annotation says")
        self.rejects(bug(near=[{**wrong, "side": "new"}]), "annotation says")

    def test_near_lines_are_optional(self):
        a = bug()
        del a["near"]
        self.assertEqual(self.build(a)["near"], [])

    def diagnosis(self, options, correct=1):
        return bug(diagnosis={"question": "What breaks?", "options": options, "correct": correct})

    def test_a_diagnosis_has_three_options_and_points_at_one(self):
        for options, correct in ((["a", "b"], 1), (["a", "b", "c", "d"], 1), (["a", "b", "c"], 3), (["a", "b", "c"], -1),
                                 (["a", "b", "c"], None)):
            with self.subTest(options=options, correct=correct):
                self.rejects(self.diagnosis(options, correct), "three options and a correct index")

    def test_the_options_are_a_list_of_texts_and_nothing_is_asked_for_before_that_is_known(self):
        for options in ("abc", {"a": 1, "b": 2, "c": 3}, ["a", ["b"], "c"], ["a", {"b": 1}, "c"], [1, 2, 3], None):
            with self.subTest(options=options):
                self.hub.asked.clear()
                self.rejects(self.diagnosis(options), f"^{re.escape(f'diagnosis needs a list of three options, each a text: {options!r}')}$")
                self.assertEqual(self.hub.asked, [])

    def test_an_option_holds_at_most_150_characters(self):
        self.build(self.diagnosis(["a" * 150, "b" * 150, "c" * 150]))
        self.rejects(self.diagnosis(["a" * 151, "b" * 150, "c" * 150]), "limited to 150")

    def test_the_correct_option_may_not_stand_out_by_being_long(self):
        self.build(self.diagnosis(["a" * 10, "b" * 15, "c" * 10]))
        self.rejects(self.diagnosis(["a" * 10, "b" * 16, "c" * 10]), "gives it away")
        # A long wrong option gives nothing away.
        self.build(self.diagnosis(["a" * 40, "b" * 10, "c" * 10]))

    def test_the_options_are_three_different_texts_and_nothing_is_asked_for_before_that_is_known(self):
        for options, why in ((["", "", ""], "empty"), (["   "] * 3, "empty"), (["aaa", "\n", "ccc"], "empty"),
                             (["aaa"] * 3, "repeated"), (["aaa", "bbb", " aaa\n"], "repeated")):
            with self.subTest(options=options):
                self.hub.asked.clear()
                self.rejects(self.diagnosis(options), f"^diagnosis has an? {why} option")
                self.assertEqual(self.hub.asked, [])

    def test_the_quote_is_found_across_line_breaks_and_stored_on_one_line(self):
        case = self.build(bug(quote="Callers do pass\n  None when the option"))
        self.assertEqual(case["outcome"]["quote"], "Callers do pass None when the option")

    def test_the_quote_must_be_word_for_word_from_the_fix_message(self):
        for quote in ("Callers never pass None at all.", "callers do pass none when", "Drop a redundant check"):
            with self.subTest(quote=quote):
                self.rejects(bug(quote=quote), "quote is not in the fix commit message")

    def test_the_quote_has_at_least_15_characters(self):
        self.build(bug(quote="Callers do pass"))
        self.rejects(bug(quote="Callers do pas"), "quote is not in")

    def test_the_fix_may_be_as_old_as_the_change_but_no_older(self):
        self.commit(FIX)["commit"]["committer"]["date"] = "2020-01-01T12:00:00Z"
        self.assertEqual(self.build(bug())["outcome"]["daysLive"], 0)
        self.commit(FIX)["commit"]["committer"]["date"] = "2020-01-01T11:59:59Z"
        self.rejects(bug(), "fix is older than the original")

    def test_days_live_counts_whole_days_whatever_offset_the_dates_are_in(self):
        self.commit(FIX)["commit"]["committer"]["date"] = "2020-01-03T01:00:00+14:00"  # 11:00 on the 2nd, UTC
        self.assertEqual(self.build(bug())["outcome"]["daysLive"], 0)

    def test_dates_and_days_live_go_from_merge_to_merge(self):
        self.pulls(pr(77, merged="2020-01-05T12:00:00Z"))
        self.pulls(pr(78, merged="2020-01-20T11:00:00Z"), of=FIX)
        case = self.build(bug())
        self.assertEqual(case["original"]["date"], "2020-01-05T12:00:00Z")
        self.assertEqual(case["outcome"]["fix"]["date"], "2020-01-20T11:00:00Z")
        self.assertEqual(case["outcome"]["daysLive"], 14)

    def test_a_side_pushed_without_a_pull_request_keeps_its_commit_date(self):
        self.pulls(pr(77, merged="2020-01-05T12:00:00Z"))
        case = self.build(bug())
        self.assertEqual(case["outcome"]["fix"]["date"], "2020-01-13T18:00:00Z")
        self.assertEqual(case["outcome"]["daysLive"], 8)
        self.pulls()
        self.pulls(pr(78, merged="2020-01-20T11:00:00Z"), of=FIX)
        case = self.build(bug())
        self.assertEqual(case["original"]["date"], "2020-01-01T12:00:00Z")
        self.assertEqual(case["outcome"]["daysLive"], 18)

    def test_a_fix_merged_before_the_change_is_rejected_whatever_the_commit_dates_say(self):
        self.pulls(pr(77, merged="2020-01-14T00:00:00Z"))
        self.rejects(bug(), "fix is older than the original")

    def test_the_outcome_is_a_revert_or_a_hotfix(self):
        self.assertEqual(self.build(bug(outcome="revert"))["outcome"]["type"], "revert")
        self.rejects(bug(outcome="held"), "outcome must be revert or hotfix")

    def test_a_fix_that_touches_no_source_file_is_rejected(self):
        self.commit(FIX)["files"] = [{"filename": "docs/index.rst"}, {"filename": "tests/test_core.py"}]
        self.rejects(bug(), "fix touches no source file")

    def test_the_fix_shows_the_files_the_player_saw_or_all_its_source_files_if_none_match(self):
        self.hub.files.update({(FIX_PARENT, OTHER): "a = 1\n", (FIX, OTHER): "a = 2\n"})
        self.commit(FIX)["files"] = [{"filename": OTHER}, {"filename": PATH}]
        self.assertEqual([f["path"] for f in self.build(bug())["outcome"]["files"]], [PATH])
        self.commit(FIX)["files"] = [{"filename": OTHER}]
        self.assertEqual([f["path"] for f in self.build(bug())["outcome"]["files"]], [OTHER])

    def test_a_link_and_a_diagnosis_have_no_other_keys(self):
        link = {"label": "Issue", "url": "https://github.com/pallets/click/issues/1"}
        self.rejects(bug(links=[{**link, "extra": "x"}]), "^unknown key 'extra' in entry 1 of links$")
        self.rejects(bug(links=[{**link, "urls": link["url"]}]), r"^unknown key 'urls' in entry 1 of links \(did you mean 'url'\?\)$")
        self.rejects(bug(links=[{"url": link["url"]}]), "^the label of entry 1 of links must be a text that is not empty: ")
        self.rejects(bug(diagnosis={**bug()["diagnosis"], "extra": "x"}), "^unknown key 'extra' in diagnosis$")
        self.rejects(bug(diagnosis={**bug()["diagnosis"], "optinos": []}), r"^unknown key 'optinos' in diagnosis \(did you mean 'options'\?\)$")

    def test_unknown_keys_are_refused_with_a_suggestion_when_close_and_before_fetching(self):
        cases = (
            ("top-level nears", bug(nears=[]), "^unknown key 'nears' \\(did you mean 'near'\\?\\)$"),
            ("top-level link", bug(link=[]), "^unknown key 'link' \\(did you mean 'links'\\?\\)$"),
            ("top-level twoBranch", bug(twoBranch=True), "^unknown key 'twoBranch' \\(did you mean 'twoBranches'\\?\\)$"),
            ("top-level NEAR", bug(NEAR=[]), "^unknown key 'NEAR' \\(did you mean 'near'\\?\\)$"),
            ("top-level unrelated", bug(xyz=1), "^unknown key 'xyz'$"),
            ("clean unknown key", clean(link=[]), "^unknown key 'link' \\(did you mean 'links'\\?\\)$"),
            ("answer sides", bug(answer=[{**bug()["answer"][0], "sides": "old"}]),
             "^unknown key 'sides' in entry 1 of answer \\(did you mean 'side'\\?\\)$"),
            ("answer unrelated", bug(answer=[{**bug()["answer"][0], "xyz": 1}]), "^unknown key 'xyz' in entry 1 of answer$"),
            ("near sides", bug(near=[{**bug()["near"][0], "sides": "new"}]),
             "^unknown key 'sides' in entry 1 of near \\(did you mean 'side'\\?\\)$"),
            ("near unrelated", bug(near=[{**bug()["near"][0], "xyz": 1}]), "^unknown key 'xyz' in entry 1 of near$"),
            ("link labels", bug(links=[{"label": "Issue", "url": "https://github.com/pallets/click/issues/1", "labels": "x"}]),
             "^unknown key 'labels' in entry 1 of links \\(did you mean 'label'\\?\\)$"),
            ("diagnosis questions", bug(diagnosis={**bug()["diagnosis"], "questions": "?"}),
             "^unknown key 'questions' in diagnosis \\(did you mean 'question'\\?\\)$"),
        )
        for name, a, why in cases:
            with self.subTest(name=name):
                self.hub.asked.clear()
                self.rejects(a, why)
                self.assertEqual(self.hub.asked, [])

    def test_a_known_key_is_only_suggested_when_it_is_close_and_can_be_used_there(self):
        for a, key, meant in (
            *((bug(), k, m) for k, m in (("nears", "near"), ("link", "links"), ("twobranches", "twoBranches"), ("twoBranch", "twoBranches"),
                                         ("answers", "answer"), ("qoute", "quote"), ("Hint", "hint"), ("prompts", "prompt"),
                                         ("note", None), ("season", None), ("lines", None), ("reason", None), ("source", None),
                                         ("licence", None), ("number", None), ("sides", None), ("", None))),
            # Without a kind it can be any of them.
            ({k: v for k, v in bug().items() if k != "kind"}, "answers", "answer"),
            *((clean(), k, m) for k, m in (("answers", None), ("nears", None), ("quotes", None), ("diagnosys", None), ("fixs", None),
                                           ("outcomes", None), ("categorys", None), ("link", "links"), ("prompts", "prompt"))),
        ):
            with self.subTest(kind=a.get("kind"), key=key):
                self.assertEqual(build_cases.unknown_keys({**a, key: "x"}), [f"unknown key {key!r}" + (f" (did you mean {meant!r}?)" if meant else "")])
        line = bug()["answer"][0]
        for key, hint in (("sides", " (did you mean 'side'?)"), ("lines", " (did you mean 'line'?)"), ("near", ""), ("answer", "")):
            with self.subTest(key=key, where="answer"):
                self.assertEqual(build_cases.unknown_keys(bug(answer=[{**line, key: "x"}])), [f"unknown key {key!r} in entry 1 of answer{hint}"])

    def test_the_fields_a_clean_case_omits_are_the_ones_in_the_curation_guide(self):
        guide = (build_cases.ROOT / "docs" / "CURATION.md").read_text(encoding="utf-8")
        listed = re.search(r"^- Clean cases: omit (.+?)\. ", guide, re.M)[1]
        self.assertEqual(sorted(re.findall(r"`(\w+)`", listed)), sorted(build_cases.NOT_IN_CLEAN))

    def test_what_is_wrong_with_an_entry_says_which_one(self):
        link = {"label": "Issue", "url": "https://github.com/pallets/click/issues/1"}
        for a, why in (
            *((bug(**{k: [bug()[k][0], {**bug()[k][0], "note": 1}]}), f"^unknown key 'note' in entry 2 of {k}$") for k in ("answer", "near")),
            *((bug(**{k: [bug()[k][0], {**bug()[k][0], "side": "Old"}]}), f"^side must be new or old in entry 2 of {k}: ") for k in ("answer", "near")),
            (bug(links=[link, {**link, "note": 1}]), "^unknown key 'note' in entry 2 of links$"),
            (bug(links=[link, "x"]), "^entry 2 of links must be an object with a label and a url: x$"),
            (bug(links=[link, {**link, "label": ""}]), "^the label of entry 2 of links must be"),
            (bug(show=[PATH, 5]), "^show must name file paths, and entry 2 is 5$"),
            (bug(show=[PATH, OTHER, PATH]), rf"^show names a file twice: \['{PATH}'\]$"),
            (bug(show=[PATH, OTHER]), rf"^show must be a subset of \['{PATH}'\], and names \['{OTHER}'\]$"),
        ):
            with self.subTest(why):
                self.rejects(a, why)

    def test_a_link_has_a_label_and_nothing_is_asked_for_before_that_is_known(self):
        for label in ("", " \n", None, 5, ["Issue"]):
            with self.subTest(label=label):
                self.hub.asked.clear()
                self.rejects(bug(links=[{"label": label, "url": "https://github.com/pallets/click/issues/1"}]), "^the label of entry 1 of links must be a text that is not empty: ")
                self.assertEqual(self.hub.asked, [])

    def test_links_must_use_https(self):
        good = {"label": "Issue", "url": "https://github.com/pallets/click/issues/1"}
        self.assertEqual(self.build(bug(links=[good]))["links"], [good])
        for url in ("http://github.com/a", "javascript:alert(1)", "", " https://github.com/a", None, 42, [], {}):
            with self.subTest(url=url):
                self.hub.asked.clear()
                self.rejects(bug(links=[good, {"label": "Issue", "url": url}]), "^bad url in entry 2 of links, must start with https://")
                self.assertEqual(self.hub.asked, [])

    def test_a_bug_needs_a_diagnosis_object_and_a_quote_before_fetching(self):
        missing_diag = {k: v for k, v in bug().items() if k != "diagnosis"}
        self.hub.asked.clear()
        self.rejects(missing_diag, "^diagnosis is missing$")
        self.assertEqual(self.hub.asked, [])
        for bad_diag in (None, [], "1", 5, True):
            with self.subTest(diagnosis=bad_diag):
                self.hub.asked.clear()
                self.rejects(bug(diagnosis=bad_diag), "^diagnosis (is missing|must be an object)")
                self.assertEqual(self.hub.asked, [])
        missing_quote = {k: v for k, v in bug().items() if k != "quote"}
        for a in (missing_quote, *(bug(quote=q) for q in (None, 123, [], "", "   "))):
            with self.subTest(quote=a.get("quote")):
                self.hub.asked.clear()
                self.rejects(a, "^quote is missing$")
                self.assertEqual(self.hub.asked, [])

    def test_shape_rules_for_diagnosis_show_category_and_outcome_run_before_fetching(self):
        bad_cases = (
            ("diagnosis question", bug(diagnosis={**bug()["diagnosis"], "question": " "}), "needs a question"),
            ("diagnosis options count", self.diagnosis(["a", "b"]), "three options"),
            ("diagnosis correct", self.diagnosis(["a", "b", "c"], correct=3), "correct index"),
            ("diagnosis long option", self.diagnosis(["a" * 151, "b", "c"]), "limited to 150"),
            ("diagnosis long correct", self.diagnosis(["a" * 10, "b" * 16, "c" * 10]), "gives it away"),
            ("show dict entry", bug(show=[PATH, {}]), "show must name file paths"),
            ("show blank entry", bug(show=[PATH, " "]), "show must name file paths"),
            ("show int entry", bug(show=[PATH, 1]), "show must name file paths"),
            ("show duplicate", bug(show=[PATH, PATH]), "show names a file twice"),
            ("bug category invalid", bug(category="other"), "category must be one of"),
            ("bug category list", bug(category=["edge-case"]), "category must be one of"),
            ("clean category", clean(category="edge-case"), "clean cases have no category"),
            ("bug outcome invalid", bug(outcome="held"), "outcome must be revert or hotfix"),
            ("bug outcome missing", {k: v for k, v in bug().items() if k != "outcome"}, "outcome must be revert or hotfix"),
            ("bug outcome list", bug(outcome=["hotfix"]), "outcome must be revert or hotfix"),
        )
        for name, a, why in bad_cases:
            with self.subTest(name=name):
                self.hub.asked.clear()
                self.rejects(a, why)
                self.assertEqual(self.hub.asked, [])

    def test_more_than_eight_near_lines_are_rejected(self):
        extra = "".join(f"    x{i} = {i}\n" for i in range(8))
        self.hub.files[(PARENT, PATH)] = fakes.BEFORE + extra
        self.hub.files[(ORIGINAL, PATH)] = fakes.BROKEN + extra
        eight = [{"path": PATH, "side": "new", "line": 3 + i, "code": f"x{i} = {i}"} for i in range(8)]
        self.assertEqual(len(self.build(bug(near=eight))["near"]), 8)
        self.rejects(bug(near=bug()["near"] * 9), "at most eight near lines")

    def test_a_quote_of_nothing_but_spaces_is_rejected(self):
        self.rejects(bug(quote=" " * 15), "quote")
        self.rejects(bug(quote="Callers" + " " * 15), "quote")

    def test_a_diagnosis_without_a_question_is_rejected(self):
        for question in ({}, {"question": ""}, {"question": " "}, {"question": None}):
            with self.subTest(question=question):
                self.rejects(bug(diagnosis={**question, "options": ["aaa", "bbb", "ccc"], "correct": 1}), "needs a question")

    def test_a_list_of_another_sort_is_refused_and_nothing_is_asked_for_before_that_is_known(self):
        for field, why in (("show", "show must name at least one file"), ("answer", "one to four answer lines"),
                           ("near", "at most eight near lines"), ("links", "links must be a list")):
            for value in ({}, {PATH: 1}, "", "ab", None, 5, False):
                with self.subTest(field=field, value=value):
                    self.hub.asked.clear()
                    self.rejects(bug(**{field: value}), why)
                    self.assertEqual(self.hub.asked, [])

    def test_a_line_has_a_path_a_side_a_number_and_its_code_and_nothing_is_asked_for_before_that_is_known(self):
        right = {"answer": bug()["answer"][0], "near": bug()["near"][0]}
        for field, line in right.items():
            wrong = [{**line, "line": n} for n in (True, 2.0, "2", None)] + [{**line, k: None} for k in ("path", "side", "code")]
            wrong += [{k: v for k, v in line.items() if k != left_out} for left_out in line] + [5, None, "path", []]
            for x in wrong:
                with self.subTest(field=field, line=x):
                    self.hub.asked.clear()
                    self.rejects(bug(**{field: [line, x]}), f"^entry 2 of {field} needs a path, a side and code, each a text, and a line that is a whole number: ")
                    self.assertEqual(self.hub.asked, [])

    def test_true_is_not_line_1(self):
        first = {"path": PATH, "side": "new", "line": 1, "code": "def total(items):"}
        self.assertEqual(self.build(bug(near=[first]))["near"], [{"path": PATH, "side": "new", "line": 1}])
        self.rejects(bug(near=[{**first, "line": True}]), "^entry 1 of near needs .* a whole number")

    def test_a_line_is_not_both_an_answer_and_a_near_line(self):
        for code in ("if items is None:", "  if items is None:"):
            self.hub.asked.clear()
            self.rejects(bug(near=[*bug()["near"], {**bug()["answer"][0], "code": code}]),
                         rf"^{re.escape(PATH)}:2 \(old\) is both an answer and a near line$")
            self.assertEqual(self.hub.asked, [])

    def test_a_side_is_new_or_old_and_nothing_is_asked_for_before_that_is_known(self):
        for field in ("answer", "near"):
            for side in ("Old", "NEW", "both", "", " new"):
                with self.subTest(field=field, side=side):
                    self.hub.asked.clear()
                    self.rejects(bug(**{field: [{**bug()[field][0], "side": side}]}), "^side must be new or old")
                    self.assertEqual(self.hub.asked, [])

    def test_a_line_is_not_listed_twice_in_answer_or_near(self):
        for field, line in (("answer", bug()["answer"][0]), ("near", bug()["near"][0])):
            for code in (line["code"], f"  {line['code']}"):
                with self.subTest(field=field, code=code):
                    self.hub.asked.clear()
                    self.rejects(bug(**{field: [line, {**line, "code": code}]}),
                                 rf"^{re.escape(line['path'])}:{line['line']} \({line['side']}\) is listed twice in {field}$")
                    self.assertEqual(self.hub.asked, [])

    def test_the_same_line_of_another_file_or_of_the_other_side_is_another_line(self):
        self.commit(ORIGINAL)["files"].append({"filename": OTHER})
        self.hub.files.update({(PARENT, OTHER): fakes.BEFORE, (ORIGINAL, OTHER): fakes.BROKEN})
        a, b = bug()["answer"][0], bug()["near"][0]
        for field, lines in (("answer", [a, {**a, "path": OTHER}]), ("near", [b, {**b, "path": OTHER}]), ("answer", [a, b])):
            with self.subTest(field=field, lines=lines):
                built = self.build(bug(**{"show": [PATH, OTHER], "near": [], "answer": [{**a, "line": 3, "code": "return 0"}], field: lines}))
                self.assertEqual(built[field], [{k: x[k] for k in ("path", "side", "line")} for x in lines])

    def test_no_text_has_an_em_dash_and_nothing_is_asked_for_before_that_is_known(self):
        for field in build_cases.LIMITS:
            self.build(bug(**{field: "one - two \u2013 three"}))
            with self.subTest(field=field):
                self.hub.asked.clear()
                self.rejects(bug(**{field: "one \u2014 two"}), f"^{field} has an em dash$")
                self.assertEqual(self.hub.asked, [])

    def test_a_bug_may_say_what_is_true_now(self):
        self.build(bug(prompt="It is used today.", why="Both lines are still on the main branch."))

    def test_the_story_gives_the_number_of_days_of_the_timeline(self):
        for told in ("12 days later it was fixed.", "It took 12 days. After 12 days it was fixed.", "It took twelve days.", "It took 1 day."):
            self.assertEqual(self.build(bug(happened=told))["happened"], told)
        for told in ("11 days later it was fixed.", "It took 12 days, or 13 days.", "It took 1,112 days."):
            with self.subTest(told=told):
                self.rejects(bug(happened=told), "^happened gives another number of days than the 12 between the change and its fix: ")

    def test_true_is_not_a_difficulty(self):
        self.rejects(bug(difficulty=True), "difficulty")

    def test_true_is_not_the_index_of_the_correct_option(self):
        self.rejects(self.diagnosis(["aaa", "bbb", "ccc"], correct=True), "correct index")

    def test_a_file_is_shown_only_once(self):
        self.rejects(bug(show=[PATH, PATH]), "names a file twice")

    def two_branches(self, original, fix):
        self.pulls(pr(77, base=original))
        self.pulls(pr(78, base=fix, merged="2020-01-20T12:00:00Z"), of=FIX)

    def test_a_change_and_a_fix_merged_into_different_branches_are_rejected(self):
        self.two_branches("8.1.x", "main")
        self.rejects(bug(), "merged into 8.1.x and the fix into main")
        told = "It was merged into 8.1.x. The fix was merged into main."
        self.rejects(bug(happened=told), "merged into 8.1.x and the fix into main")

    def test_two_branches_are_accepted_when_the_annotation_means_it_and_the_story_names_both(self):
        self.two_branches("8.1.x", "main")
        case = self.build(bug(twoBranches=True, happened="It was merged into 8.1.x. The fix was merged into main."))
        self.assertEqual((case["pr"]["base"], case["outcome"]["daysLive"]), ("8.1.x", 19))
        self.assertNotIn("twoBranches", case)
        for told in ("It broke.", "It was merged into 8.1.x.", "The fix was merged into main.",
                     "It was merged into 8.1.x and remained broken.", "Merged into 18.1.x and main.",
                     "Merged into 8.1.x-dev and main.", "Merged into 8.1.x and main-old.",
                     "Shipped in 8.1.x.2 and fixed on main.", "Merged into stable/8.1.x and main.",
                     "Merged into 8.1.x/next and main.", "Merged into 8.1.x and release/main.",
                     "Merged into 8.1.x, with main.py edited.", "Merged into 8.1.x and main/next."):
            with self.subTest(told=told):
                self.rejects(bug(twoBranches=True, happened=told), "name both")
        for told in ("Merged into 8.1.x, then fixed on main.", "Branches: (8.1.x) and `main`", "main got the fix; 8.1.x.",
                     "It went into 8.1.x. Later main got the fix.", "On main. Never fixed on 8.1.x."):
            with self.subTest(told=told):
                self.assertEqual(self.build(bug(twoBranches=True, happened=told))["outcome"]["daysLive"], 19)

    def test_a_branch_renamed_from_master_to_main_is_one_branch(self):
        for original, fix in (("master", "main"), ("main", "master"), ("dev", "dev")):
            with self.subTest(original=original, fix=fix):
                self.two_branches(original, fix)
                self.assertEqual(self.build(bug())["outcome"]["daysLive"], 19)


class MergedTests(BuildCase):
    """GitHub shows the commits of forks and of unmerged pull requests under the address of the project too."""

    def compared(self, sha=ORIGINAL):
        return [a.split("...")[1] for a in self.hub.asked if f"/compare/{sha}..." in a]

    def test_a_commit_of_a_fork_or_an_unmerged_pull_request_is_refused_and_told_why(self):
        for name, sha in (("original", ORIGINAL), ("fix", FIX)):
            for prs in ([], [pr(77, merged=None)]):
                self.pulls(*prs, of=sha)
                self.hub.compare(sha, "HEAD", "diverged")
                with self.subTest(name=name, prs=len(prs)):
                    self.rejects(bug(), f"^{name} {sha} was never merged into the main branch of {REPO}.*forks.*not merged")
            self.hub.compare(sha, "HEAD", "ahead")
        self.hub.compare(ORIGINAL, "HEAD", "diverged")
        self.rejects(clean(), "^original .* was never merged")

    def test_a_commit_in_the_history_of_the_main_branch_is_accepted(self):
        for status in ("ahead", "identical"):
            self.hub.compare(ORIGINAL, "HEAD", status)
            with self.subTest(status=status):
                self.assertEqual(self.build(bug())["original"]["sha"], ORIGINAL)

    def test_a_commit_that_is_newer_than_the_main_branch_or_has_nothing_in_common_with_it_is_refused(self):
        self.hub.compare(ORIGINAL, "HEAD", "behind")
        self.rejects(bug(), "never merged")
        del self.hub.responses[f"repos/{REPO}/compare/{ORIGINAL}...HEAD"]
        self.rejects(bug(), "never merged")

    def test_a_commit_of_a_pull_request_that_was_squashed_is_refused(self):
        # GitHub lists the merged pull request for it, but what was merged is another commit.
        merged = pr(77, merge_commit=HEAD)
        merged["base"]["repo"]["default_branch"] = "main"
        self.pulls(merged)
        self.hub.compare(ORIGINAL, "HEAD", "diverged")
        self.rejects(bug(), "never merged")

    def test_the_commit_a_pull_request_was_merged_as_costs_no_request(self):
        for base, default, asks in (("main", "main", 0), ("master", "master", 0), ("master", "main", 1), ("dev", "dev", 0), ("8.1.x", "main", 1), ("dev", None, 1)):
            merged = pr(77, base=base, merge_commit=ORIGINAL)
            if default:
                merged["base"]["repo"]["default_branch"] = default
            self.pulls(merged)
            self.hub.asked.clear()
            with self.subTest(base=base, default=default):
                self.build(bug())
                self.assertEqual(len(self.compared()), asks)

    def test_a_commit_merged_into_a_master_that_is_not_the_main_branch_is_refused(self):
        merged = pr(77, base="master", merge_commit=ORIGINAL)
        merged["base"]["repo"]["default_branch"] = "main"
        self.pulls(merged)
        self.hub.compare(ORIGINAL, "HEAD", "diverged")
        self.rejects(bug(), "^original .* was never merged into the main branch of")

    def test_a_commit_on_a_release_branch_only_is_accepted_when_the_annotation_means_two_branches(self):
        told = "It was merged into stable/8.1.x. The fix was merged into main."
        self.pulls(pr(77, base="stable/8.1.x", merge_commit=ORIGINAL))
        self.pulls(pr(78, merged="2020-01-20T12:00:00Z"), of=FIX)
        self.hub.compare(ORIGINAL, "HEAD", "diverged")
        self.hub.compare(ORIGINAL, "stable%2F8.1.x", "ahead")
        self.assertEqual(self.build(bug(twoBranches=True, happened=told))["pr"]["base"], "stable/8.1.x")
        for a in (bug(happened=told), bug(happened=told, twoBranches="yes")):
            self.rejects(a, "never merged into the main branch of")
        self.hub.compare(ORIGINAL, "stable%2F8.1.x", "diverged")
        self.rejects(bug(twoBranches=True, happened=told), "never merged into the main branch or stable/8.1.x of")

    def test_a_commit_that_was_not_merged_is_asked_for_once_in_a_run_and_again_in_the_next(self):
        """With the real gh.api and its cache."""
        asked, answers = [], []

        def urlopen(req, timeout=None):
            asked.append(req.full_url)
            answer = answers.pop(0)
            if answer is None:
                raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)
            return io.BytesIO(b'{"status": "%s"}' % answer)

        def merged():
            return build_cases.not_merged(REPO, self.commit(ORIGINAL), None, False) is None

        with tempfile.TemporaryDirectory() as cache, mock.patch.object(gh, "CACHE", Path(cache)), mock.patch.object(gh, "api", _REAL_API), \
                mock.patch.object(gh, "_token", "t"), mock.patch.object(gh, "_requests", 0), \
                mock.patch("urllib.request.urlopen", urlopen), mock.patch.dict("os.environ", {"CASES_MAX_REQUESTS": "9"}):
            for answer, expected in ((b"diverged", False), (None, False), (b"diverged", False), (b"ahead", True)):
                answers.append(answer)
                self.assertEqual((merged(), answers), (expected, []))
            self.assertTrue(merged())  # a commit that was merged stays merged
        self.assertEqual(len(asked), 4)
        self.assertIn("page=2", asked[0])  # the first page has every file of the difference


class CleanCaseTests(BuildCase):
    def setUp(self):
        super().setUp()
        self.hub.files[(ORIGINAL, PATH)] = self.hub.files[(HEAD, PATH)] = SHORTER

    def at(self, moment):
        patch = mock.patch.object(build_cases, "dt", fakes.frozen(moment))
        patch.start()
        self.addCleanup(patch.stop)

    def test_a_clean_case_records_when_and_where_it_was_last_seen_alive(self):
        case = self.build(clean())
        self.assertEqual(case["outcome"], {"type": "held", "checked": "2026-12-20", "headSha": HEAD})
        self.assertEqual((case["answer"], case["near"], case["diagnosis"], case["category"]), ([], [], None, None))

    def test_a_clean_case_built_again_on_another_day_is_checked_against_the_newest_commit_of_that_day(self):
        self.build(clean())
        self.at("2027-01-08T09:00:00")
        newer = "f6" * 20
        self.hub.responses[f"repos/{REPO}/commits/HEAD"] = {"sha": newer}
        self.hub.files[(newer, PATH)] = SHORTER
        self.assertEqual(self.build(clean())["outcome"], {"type": "held", "checked": "2027-01-08", "headSha": newer})
        self.hub.files[(newer, PATH)] = "nothing is left of it\n"
        self.rejects(clean(), "no longer on the main branch")

    def test_a_clean_case_has_no_answer_line(self):
        self.rejects(clean(answer=bug()["answer"]), "clean cases have no answer line")

    def test_every_added_line_must_still_be_on_the_main_branch(self):
        self.hub.files[(HEAD, PATH)] = "def total(items):\n    return fsum(items)\n"
        self.rejects(clean(), "no longer on the main branch: 'return sum\\(items or \\(\\)\\)'")

    def test_the_added_lines_must_still_be_in_the_same_order(self):
        first, second, end = "    lowest = min(items)\n", "    highest = max(items)\n", "    return 0\n"
        self.hub.files[(ORIGINAL, PATH)] = fakes.BROKEN + first + second + first + end
        for name, now, late in (
            ("as they were", first + second + first + end, None),
            ("with others between them", "a = 1\n" + first + "b = 2\n" + second + "\n" + first + "c = 3\n" + end, None),
            ("the second one first", second + first + first + end, second),
            ("one of two alike is gone", first + second + end, first),
        ):
            self.hub.files[(HEAD, PATH)] = now
            with self.subTest(name):
                if late:
                    self.rejects(clean(), f"^no longer on the main branch in the same order: {re.escape(repr(late.strip()))} does not come "
                                          f"after the added lines above it in {re.escape(PATH)}$")
                else:
                    self.assertEqual(self.build(clean())["outcome"]["type"], "held")

    def test_a_short_line_can_be_anywhere_but_must_be_there(self):
        """It is in so many places that its order says nothing. One that is in no place at all was changed."""
        for line, held in (("a = b(123)", True), ("a = b(1234)", False)):  # 10 characters, and 11
            self.hub.files[(ORIGINAL, PATH)] = f"{fakes.BROKEN}lowest = min(items)\n{line}\n"
            self.hub.files[(HEAD, PATH)] = f"{line}\nlowest = min(items)\n"
            with self.subTest(line):
                if held:
                    self.assertEqual(self.build(clean())["outcome"]["type"], "held")
                else:
                    self.rejects(clean(), "in the same order")
            self.hub.files[(HEAD, PATH)] = "lowest = min(items)\n"
            with self.subTest(line, gone=True):
                self.rejects(clean(), f"^no longer on the main branch: {re.escape(repr(line))}$")

    def test_an_added_line_may_have_moved_or_been_indented_since(self):
        self.hub.files[(HEAD, PATH)] = "import x\nclass A:\n\tdef total(items):\n\t\treturn sum(items or ())\n"
        self.assertEqual(self.build(clean())["outcome"]["type"], "held")

    def test_removed_and_unchanged_lines_need_not_survive(self):
        self.hub.files[(HEAD, PATH)] = "return sum(items or ())\n"
        self.assertEqual(self.build(clean())["outcome"]["type"], "held")

    def test_a_file_deleted_since_is_not_accepted(self):
        del self.hub.files[(HEAD, PATH)]
        self.rejects(clean(), f"^{re.escape(PATH)} is no longer on the main branch of {REPO}$")

    def test_it_must_have_survived_two_years(self):
        self.at("2022-01-01T11:59:59")
        self.rejects(clean(), "survived two years")
        self.at("2022-01-01T12:00:00")
        self.assertEqual(self.build(clean())["outcome"]["checked"], "2022-01-01")
        self.pulls(pr(77, merged="2020-01-02T12:00:00Z"))
        self.rejects(clean(), "survived two years")

    def test_a_clean_case_that_shows_no_file_is_rejected(self):
        self.rejects(clean(show=[]), "show must name at least one file")

    def test_a_clean_case_has_no_answer_or_near_lines_of_any_sort(self):
        self.build(clean(answer=[], near=[]))
        for field, why in (("answer", "no answer line"), ("near", "no near lines")):
            for value in (bug()["near"], None, "", {}, 0):
                with self.subTest(field=field, value=value):
                    self.hub.asked.clear()
                    self.rejects(clean(**{field: value}), f"^clean cases have {why}$")
                    self.assertEqual(self.hub.asked, [])

    def test_a_clean_case_says_nothing_about_now_and_nothing_is_asked_for_before_that_is_known(self):
        for field in build_cases.LIMITS:
            for text in ("Today it is there.", "It is CURRENTLY used.", "It works to this day.", "Both lines are still on the main branch."):
                with self.subTest(field=field, text=text):
                    self.hub.asked.clear()
                    self.rejects(clean(**{field: text}), f"^{field} of a clean case says what is true now")
                    self.assertEqual(self.hub.asked, [])
            self.build(clean(**{field: "It was still on the main branch when we checked, not on a concurrently used one."}))

    def test_the_words_about_now_are_those_of_the_test_of_the_bundle(self):
        source = (build_cases.ROOT / "lib" / "game" / "cases.test.ts").read_text(encoding="utf-8")
        self.assertIn(f".not.toMatch(/{build_cases.ABOUT_NOW.pattern}/i)", source)

    def test_a_clean_case_gives_no_number_of_days(self):
        self.build(clean(happened="It was there for years."))
        self.rejects(clean(happened="It was there for 900 days."), "^happened of a clean case gives a number of days")

    def test_a_clean_case_with_a_bug_category_is_rejected(self):
        for category in ("made-up", "edge-case", ""):
            with self.subTest(category=category):
                self.rejects(clean(category=category), "clean cases have no category")


class BlockedTests(BuildCase):
    def test_a_source_file_that_is_there_but_cannot_be_downloaded_is_not_said_to_be_missing(self):
        for a, sha in ((bug(), PARENT), (bug(), ORIGINAL), (bug(), FIX_PARENT), (bug(), FIX), (clean(), HEAD)):
            for code in (451, 422):
                with self.subTest(sha=sha, code=code), mock.patch.dict(self.hub.files, {(sha, PATH): code}):
                    self.rejects(a, rf"^{re.escape(PATH)} of {REPO} cannot be downloaded, .* \(answer {code} for {re.escape(PATH)}\)$")


class LicenceTests(BuildCase):
    def test_each_repository_is_listed_once_with_its_licence_text(self):
        self.assertEqual(build_cases.licences([REPO, REPO]), {REPO: {
            "spdx": "BSD-3-Clause", "url": f"https://github.com/{REPO}/blob/main/LICENSE.txt",
            "text": "BSD licence\ntext\n", "notice": None}})

    def test_the_notice_file_is_included_whatever_it_is_called(self):
        for name in ("NOTICE", "NOTICE.txt", "NOTICE.md"):
            with self.subTest(name=name):
                self.hub.files[(HEAD, name)] = f"from {name}\r\n"
                self.assertEqual(build_cases.licences([REPO])[REPO]["notice"], f"from {name}\n")
                del self.hub.files[(HEAD, name)]

    def test_a_notice_that_exists_but_cannot_be_read_stops_the_build(self):
        for code in (451, 422):
            self.hub.files[(HEAD, "NOTICE")] = code
            with self.subTest(code=code), self.assertRaisesRegex(Bad, rf"^NOTICE of {REPO} cannot be downloaded, .* \(answer {code} for NOTICE\)"):
                build_cases.licences([REPO])


if __name__ == "__main__":
    unittest.main()
