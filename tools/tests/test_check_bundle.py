"""check_bundle.py: the committed bundle is what the annotations build. GitHub and the clock are pretend."""
import contextlib
import copy
import datetime as dt
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import fakes
import build_cases
import check_bundle
import gh

TODAY = dt.date(2026, 12, 20)
_REAL_API = gh.api
LINKS = [{"label": "Issue #5", "url": "https://github.com/pallets/click/issues/5"}]


class RealBundleTests(unittest.TestCase):
    def test_the_committed_bundle_matches_the_annotations(self):
        problems, _ = check_bundle.offline(*check_bundle.read())
        if problems:
            self.fail("\n" + check_bundle.report(problems))

    def test_the_committed_licences_are_those_of_the_projects_with_cases(self):
        problems = check_bundle.licence_problems(check_bundle.read_licences(), check_bundle.read()[0])
        if problems:
            self.fail("\n" + check_bundle.report(problems))


class Hub(fakes.FakeGitHub):
    """Also answers the list of commits, newest first, with every commit that HEAD can reach."""

    def __init__(self, hub):
        self.__dict__ = hub.__dict__
        self.history = []
        self.touched = []

    def happened(self, sha, date, *parents):
        self.history.insert(0, {"sha": sha, "commit": {"message": "A change", "committer": {"date": date}},
                                "parents": [{"sha": p} for p in parents]})
        self.responses[f"repos/{fakes.REPO}/commits/HEAD"] = self.history[0]
        self.responses[f"repos/{fakes.REPO}/commits/{sha}"] = self.responses.get(f"repos/{fakes.REPO}/commits/{sha}", {}) | self.history[0]

    def changed(self, path, date, text, *parents):
        """A new commit that gives a file this text, or takes it away with None. Without parents it follows the newest one."""
        sha = f"{len(self.touched) + 1:040}"
        self.happened(sha, date, *(parents or [self.history[0]["sha"]]))
        self.touched.insert(0, (path, sha))
        files = {p: t for (s, p), t in self.files.items() if s == self.history[1]["sha"]} | {path: text}
        self.files.update({(sha, p): t for p, t in files.items() if t is not None})
        return sha

    def api(self, path, /, use_cache=True, trust=None, **params):
        if path != f"repos/{fakes.REPO}/commits":
            return super().api(path, use_cache, trust, **params)
        self.asked.append(path)
        if "path" in params:
            assert not use_cache, "a cached list can be days old"
            return [next(c for c in self.history if c["sha"] == sha) for p, sha in self.touched if p == params["path"]]
        assert params["sha"] == self.history[0]["sha"], "the list must not move while it is read"
        found = sorted((c for c in self.history if c["commit"]["committer"]["date"] >= params["since"]),
                       key=lambda c: c["commit"]["committer"]["date"], reverse=True)
        size = params["per_page"]
        return found[(params["page"] - 1) * size:params["page"] * size]


class BundleCase(unittest.TestCase):
    """A bundle of one bug case and one clean case, made by the real builder."""

    def setUp(self):
        self.hub = Hub(fakes.github())
        self.hub.happened(fakes.HEAD, "2026-12-10T12:00:00Z", fakes.FIX)
        self.hub.files[(fakes.HEAD, fakes.PATH)] = fakes.BEFORE  # the clean case is the commit that put the guard back
        self.hub.responses[f"repos/{fakes.REPO}/pulls/77"] = {
            "number": 77, "html_url": f"https://github.com/{fakes.REPO}/pull/77", "title": "Drop a redundant check",
            "merged_at": "2020-01-01T12:00:00Z", "merge_commit_sha": fakes.ORIGINAL,
            "base": {"ref": "main", "repo": {"full_name": fakes.REPO}}}
        for target, name, value in (
            (gh, "api", self.hub.api), (gh, "raw", self.hub.raw),
            (build_cases, "others", lambda: self.hub.others),
            (build_cases, "diff_file", fakes.remembered_diffs(self.hub)),
            (build_cases, "dt", fakes.frozen("2026-12-20T09:00:00")),
            (check_bundle, "dt", fakes.frozen("2026-12-20T09:00:00")),
        ):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        self.annotations = {a["id"]: a for a in (fakes.bug(links=LINKS, since=3), fakes.clean(links=LINKS, original=fakes.FIX))}
        self.bundle = {"builtAt": "2026-12-20", "retired": [],
                       "cases": [build_cases.build(copy.deepcopy(a)) for _, a in sorted(self.annotations.items())]}
        self.bug, self.clean = self.bundle["cases"]
        self.hub.files[(fakes.HEAD, "NOTICE")] = "Click\nCopyright 2014 Pallets\n"
        self.licences = build_cases.licences([fakes.REPO])
        self.licence = self.licences[fakes.REPO]
        self.hub.asked.clear()

    def problems(self):
        return check_bundle.offline(self.bundle, self.annotations)[0]

    def online(self, *cases):
        return check_bundle.online(list(cases) or self.bundle["cases"], self.annotations, TODAY)


def leaves(value, path=()):
    """The place of every single value in a case, such as ("links", 0, "url")."""
    items = value.items() if isinstance(value, dict) else enumerate(value) if isinstance(value, list) else None
    if not items:
        yield path
        return
    for k, v in items:
        yield from leaves(v, (*path, k))


def edited(value):
    return value + 1 if type(value) is int else value + "x" if isinstance(value, str) else ["x"] if value == [] else "x"


class HandEditTests(BundleCase):
    def each_edit(self):
        for case in self.bundle["cases"]:
            for path in list(leaves(case)):
                at = case
                for k in path[:-1]:
                    at = at[k]
                old = at[path[-1]]
                at[path[-1]] = edited(old)
                yield case, path
                at[path[-1]] = old

    def test_what_the_builder_makes_is_accepted_both_ways(self):
        self.assertEqual(self.problems(), [])
        self.assertEqual(self.online(), [])

    def test_without_the_network_every_edit_is_found_except_in_what_comes_from_github(self):
        missed = {".".join(str(k) for k in path if type(k) is str) for _, path in self.each_edit() if not self.problems()}
        self.assertEqual({m for m in missed if not m.startswith(("files.", "outcome.files."))}, {
            "title", "pr.base", "original.date", "original.subject", "hiddenFiles", "outcome.headSha",
            "outcome.fix.date", "outcome.fix.subject", "outcome.daysLive"})

    def test_with_the_network_every_edit_is_found(self):
        self.assertGreater(len(list(self.each_edit())), 100)
        self.assertEqual([path for case, path in self.each_edit() if not self.online(case)], [])

    def test_the_message_names_the_case_the_field_and_both_values(self):
        self.bug["links"][0]["url"] = "https://example.com/"
        self.assertEqual(self.problems(), [
            'click-total-none: links[0].url is "https://example.com/", '
            f'but should be "{LINKS[0]["url"]}"'])

    def test_a_long_text_is_cut_to_the_part_that_differs(self):
        self.annotations["click-total-none"]["why"] = "a" * 300 + "right" + "b" * 200
        self.bug["why"] = "a" * 300 + "wrong" + "b" * 200
        (problem,) = self.problems()
        self.assertLess(len(problem), 330)
        self.assertIn("wrong", problem)
        self.assertIn("right", problem)

    def test_an_added_or_missing_value_is_found(self):
        self.bug["extra"] = 1
        del self.bug["title"]
        self.assertEqual(self.online(self.bug), [
            "click-total-none: title is missing", "click-total-none: extra should not be there"])

    def test_a_key_the_builder_does_not_write_is_found_without_the_network(self):
        for where, at in (("the bundle", self.bundle), ("click-total-none", self.bug), ("click-total-none", self.bug["outcome"]),
                          ("click-total-simplify", self.clean), ("click-total-simplify", self.clean["outcome"])):
            at["message"] = "hello"
            with self.subTest(where=where):
                self.assertRegex(" ".join(self.problems()), rf"^{where}: (outcome\.)?message should not be there$")
            del at["message"]

    def objects(self, value, where=""):
        """Every object inside a value, and where it is."""
        if isinstance(value, dict):
            yield where, value
            for k, v in list(value.items()):
                yield from self.objects(v, f"{where}.{k}" if where else k)
        elif isinstance(value, list):
            for i, v in enumerate(value):
                yield from self.objects(v, f"{where}[{i}]")

    def retire_one(self):
        self.bundle["retired"] = [{"id": "old", "repo": fakes.REPO, "kind": "clean", "category": None, "difficulty": 1, "daysLive": None}]

    def test_the_keys_of_every_object_inside_a_case_are_checked_without_the_network(self):
        self.retire_one()
        places = set()
        for case, prefix in ((self.bug, "click-total-none: "), (self.clean, "click-total-simplify: "),
                             (self.bundle["retired"], "the bundle: ")):
            for where, at in list(self.objects(case, "retired" if case is self.bundle["retired"] else "")):
                places.add("".join(c for c in where if not c.isdigit()))
                name = f"{prefix}{where}{'.' if where else ''}"
                with self.subTest(where=name):
                    at["extra"] = "x"
                    self.assertIn(f"{name}extra should not be there", self.problems())
                    del at["extra"]
                    for key in list(at):
                        if where or key not in ("id", "kind"):
                            old = at.pop(key)
                            self.assertIn(f"{name}{key} is missing", self.problems())
                            at[key] = old
        self.assertEqual(places, {
            "", "pr", "original", "files[]", "files[].hunks[]", "files[].hunks[].lines[]", "answer[]", "near[]", "diagnosis",
            "links[]", "outcome", "outcome.fix", "outcome.files[]", "outcome.files[].hunks[]", "outcome.files[].hunks[].lines[]",
            "retired[]"})
        self.assertEqual(self.problems(), [])

    def test_an_object_or_a_list_in_the_place_of_something_else_is_found_without_the_network(self):
        self.retire_one()
        for at, key, value, where in (
            (self.bug, "title", {"a": 1}, "click-total-none: title"), (self.bug, "hiddenFiles", [1], "click-total-none: hiddenFiles"),
            (self.bug, "original", None, "click-total-none: original"), (self.bug, "files", {}, "click-total-none: files"),
            (self.bug["files"][0], "hunks", [None], "click-total-none: files[0].hunks[0]"),
            (self.bug["files"][0]["hunks"][0]["lines"][0], "s", {"a": 1}, "click-total-none: files[0].hunks[0].lines[0].s"),
            (self.clean, "outcome", "held", "click-total-simplify: outcome"), (self.bundle, "retired", [7], "the bundle: retired[0]"),
            (self.bundle, "cases", None, "the bundle: cases"), (self.bundle, "cases", [None], "the bundle: cases[0]"),
        ):
            with self.subTest(where=where), mock.patch.dict(at, {key: value}):
                self.assertTrue(any(p.startswith(f"{where} should ") for p in self.problems()), self.problems())

    def test_an_unknown_key_that_is_in_the_annotation_too_is_found(self):
        for a, case in ((self.annotations["click-total-none"], self.bug), (self.annotations["click-total-simplify"], self.clean)):
            for part in ("diagnosis", "links"):
                if not a.get(part):
                    continue
                for x in (a, case):
                    (x[part][0] if part == "links" else x[part])["extra"] = "x"
                with self.subTest(id=case["id"], part=part):
                    where = "links[0]" if part == "links" else part
                    self.assertIn(f"{case['id']}: {where}.extra should not be there", self.problems())
                for x in (a, case):
                    del (x[part][0] if part == "links" else x[part])["extra"]

    def test_an_unknown_key_only_in_the_annotation_is_found_without_the_network_and_told_once(self):
        a = self.annotations["click-total-none"]
        for key, value, told in (("nears", [], "unknown key 'nears' (did you mean 'near'?)"),
                                 ("answer", [{**a["answer"][0], "sides": "old"}], "unknown key 'sides' in entry 1 of answer (did you mean 'side'?)"),
                                 ("near", [{**a["near"][0], "sides": "new"}], "unknown key 'sides' in entry 1 of near (did you mean 'side'?)"),
                                 ("links", [{**LINKS[0], "note": "x"}], "unknown key 'note' in entry 1 of links"),
                                 ("diagnosis", {**a["diagnosis"], "note": "x"}, "unknown key 'note' in diagnosis")):
            with self.subTest(told), mock.patch.dict(a, {key: value}):
                self.assertEqual(self.problems(), [f"click-total-none: {told}"])

    def test_a_line_that_is_twice_in_the_annotation_and_in_the_bundle_is_found_in_the_words_of_the_builder(self):
        a = self.annotations["click-total-none"]
        for key in ("answer", "near"):
            with self.subTest(key=key), mock.patch.dict(a, {key: a[key] * 3 if key == "near" else a[key] * 2}), \
                    mock.patch.dict(self.bug, {key: self.bug[key] * 3 if key == "near" else self.bug[key] * 2}):
                with self.assertRaises(build_cases.Bad) as refused:
                    build_cases.build(a)
                self.assertRegex(str(refused.exception), rf"^{fakes.PATH}:2 \((old|new)\) is listed twice in {key}$")
                self.assertEqual(set(self.problems()), {f"click-total-none: {refused.exception}"})

    def test_a_line_that_is_both_answer_and_near_is_found_in_the_words_of_the_builder(self):
        a = self.annotations["click-total-none"]
        with mock.patch.dict(a, {"near": a["near"] + a["answer"]}), mock.patch.dict(self.bug, {"near": self.bug["near"] + self.bug["answer"]}):
            with self.assertRaises(build_cases.Bad) as refused:
                build_cases.build(a)
            self.assertEqual(str(refused.exception), f"{fakes.PATH}:2 (old) is both an answer and a near line")
            self.assertEqual(self.problems(), [f"click-total-none: {refused.exception}"])
            self.assertEqual(self.online(self.bug), self.problems())
        with mock.patch.dict(a, {"near": a["answer"] * 2}), mock.patch.dict(self.bug, {"near": self.bug["answer"] * 2}):
            self.assertEqual(self.problems(), [f"click-total-none: {fakes.PATH}:2 (old) is {told}"
                                               for told in ("listed twice in near", "both an answer and a near line")])

    def test_a_clean_annotation_with_answer_or_near_lines_is_found_in_the_words_of_the_builder(self):
        a, line = self.annotations["click-total-simplify"], self.annotations["click-total-none"]["answer"]
        for changes, told in (({"answer": line}, ["answer line"]), ({"near": line}, ["near lines"]), ({"answer": None}, ["answer line"]),
                              ({"near": line * 2}, ["near lines"]), ({"answer": line, "near": line}, ["answer line", "near lines"])):
            with self.subTest(changes=changes), mock.patch.dict(a, changes):
                self.assertEqual(self.problems(), [f"click-total-simplify: clean cases have no {words}" for words in told])
                with self.assertRaises(build_cases.Bad) as refused:
                    build_cases.build(a)
                self.assertEqual(f"click-total-simplify: {refused.exception}", self.problems()[0])
        with mock.patch.dict(a, {"answer": [], "near": []}):
            self.assertEqual(self.problems(), [])

    def test_a_key_that_is_there_twice_in_the_annotation_is_found_in_the_words_of_the_builder(self):
        a = build_cases.read_annotation('{"answer": [], ' + json.dumps(self.annotations["click-total-none"])[1:])
        with mock.patch.dict(self.annotations, {"click-total-none": a}):
            self.assertEqual(self.problems(), ["click-total-none: key 'answer' is there more than once"])
            self.assertEqual(self.online(self.bug), self.problems())

    def test_a_broken_character_is_found_wherever_it_is_in_a_case(self):
        a, broken = self.annotations["click-total-none"], "has a broken character, which cannot be written as UTF-8: '\\ud83d'"
        with mock.patch.dict(a, {"prompt": "\ud83d"}), mock.patch.dict(self.bug, {"prompt": "\ud83d"}):
            self.assertEqual(self.problems(), [f"click-total-none: prompt {broken}"])
            self.assertEqual(self.online(self.bug), self.problems())
        with mock.patch.dict(self.bug, {"title": "\ud83d"}):  # comes from GitHub, so there is nothing to compare it with here
            self.assertEqual(self.problems(), [f"click-total-none: title {broken}"])

    def test_a_link_or_a_diagnosis_of_another_sort_is_found_without_the_network(self):
        a = self.annotations["click-total-none"]
        for key, value in (("links", None), ("links", "ab"), ("links", ["ab"]), ("diagnosis", None), ("diagnosis", ["ab"])):
            with self.subTest(key=key, value=value), mock.patch.dict(a, {key: value}):
                self.assertEqual(len(self.problems()), 1)
                self.assertRegex(self.problems()[0], f"^click-total-none: {key}.* should be ")

    def test_a_missing_key_is_found_without_the_network(self):
        for key in ("builtAt", "cases", "retired"):
            bundle = {k: v for k, v in self.bundle.items() if k != key}
            with self.subTest(key=key):
                self.assertEqual(check_bundle.offline(bundle, self.annotations)[0], [f"the bundle: {key} is missing"])
        for case in (self.bug, self.clean):
            for at, name in ((case, ""), (case["outcome"], "outcome.")):
                for key in list(at):
                    if name + key in ("id", "kind"):
                        continue
                    old = at.pop(key)
                    with self.subTest(case=case["id"], key=name + key):
                        self.assertIn(f"{case['id']}: {name}{key} is missing", self.problems())
                    at[key] = old

    def test_true_and_1_are_not_the_same(self):
        self.bug["difficulty"] = True
        self.assertEqual(self.problems(), ["click-total-none: difficulty is true, but should be 1"])

    def test_a_case_with_a_part_missing_is_a_problem_and_not_a_crash(self):
        for field in ("quote", "original", "kind"):
            with self.subTest(field=field), mock.patch.dict(self.annotations["click-total-none"], {field: None}):
                self.assertRegex(self.problems()[0], "^click-total-none: the case or its annotation is not complete")

    def test_cases_in_another_order_or_there_twice_are_found(self):
        for cases in ([self.clean, self.bug], [self.bug, self.bug, self.clean]):
            with self.subTest(ids=[c["id"] for c in cases]):
                self.bundle["cases"] = cases
                self.assertIn("order of their file names", self.problems()[0])


class ForgottenRebuildTests(BundleCase):
    def test_a_changed_annotation_is_found_in_every_field_the_game_shows(self):
        changes = {
            "prompt": "Other.", "hint": "Other?", "happened": "Other.", "why": "Other.", "lesson": "Other.",
            "links": [], "difficulty": 2, "since": 4, "category": "edge-case", "outcome": "revert", "near": [],
            "quote": "Callers do pass None", "original": "f" * 40, "fix": "f" * 40, "show": ["other.py"], "kind": "clean",
            "answer": [{"path": fakes.PATH, "side": "old", "line": 3, "code": "return 0"}],
            "diagnosis": {**fakes.bug()["diagnosis"], "correct": 0}, "repo": "pallets/flask",
        }
        self.assertEqual(set(fakes.bug(links=[], since=1)) - set(changes), {"id"})
        for field, value in changes.items():
            with self.subTest(field=field), mock.patch.dict(self.annotations["click-total-none"], {field: value}):
                self.assertRegex(self.problems()[0], "^click-total-none: ")

    def test_an_answer_whose_code_is_not_on_that_line_is_found(self):
        self.annotations["click-total-none"]["answer"][0]["code"] = "return 0"
        self.assertIn("annotation says 'return 0'", self.problems()[0])

    def test_a_short_hash_and_a_quote_over_two_lines_are_accepted(self):
        self.annotations["click-total-none"].update(
            original=fakes.ORIGINAL[:9].upper(), fix=fakes.FIX[:7], quote=" Callers do pass None\n  when the option is unset. ")
        self.assertEqual(self.problems(), [])

    def test_too_little_of_a_hash_does_not_name_a_commit(self):
        for field in ("original", "fix"):
            for size in (0, 1, 6):
                short = self.annotations["click-total-none"][field][:size]
                with self.subTest(field=field, size=size), mock.patch.dict(self.annotations["click-total-none"], {field: short}):
                    self.assertIn("sha is ", self.problems()[0])

    def test_a_new_annotation_is_not_a_problem_but_is_named(self):
        for a in ({**fakes.bug(), "id": "a-new-case"}, None):
            self.annotations["a-new-case"] = a
            self.assertEqual(check_bundle.offline(self.bundle, self.annotations), ([], ["a-new-case"]))

    def test_a_case_whose_annotation_was_removed_or_broken_is_found(self):
        self.annotations["click-total-none"] = None
        del self.annotations["click-total-simplify"]
        self.assertEqual([p.split(":")[0] for p in self.problems()], ["click-total-none", "click-total-simplify"])

    def test_the_day_a_clean_case_was_checked_belongs_to_the_day_of_the_build(self):
        # The builder writes one in local time and the other in UTC.
        base = copy.deepcopy(self.bundle)
        base["cases"] = [self.bug]
        for day, ok, changed_ok in (("2026-12-18", True, False), ("2026-12-19", True, True), ("2026-12-21", True, True),
                                    ("2026-12-22", False, False)):
            self.clean["outcome"]["checked"] = day
            with self.subTest(day=day):
                self.assertEqual(not self.problems(), ok)
                # An older day is right for a case that an earlier run built. Then the base has it.
                against = check_bundle.against_base(self.bundle, base, self.annotations, TODAY)[0]
                self.assertEqual(not self.problems() + against, changed_ok)
                self.assertEqual(check_bundle.against_base(self.bundle, self.bundle, self.annotations, TODAY)[0], [])


class BaseTests(BundleCase):
    def setUp(self):
        super().setUp()
        self.base = copy.deepcopy(self.bundle)

    def against_base(self):
        problems, changed = check_bundle.against_base(self.bundle, self.base, self.annotations, TODAY)
        return problems, [c["id"] for c in changed]

    def test_only_cases_that_differ_are_built_again(self):
        self.assertEqual(self.against_base(), ([], []))
        self.bug["files"][0]["hunks"][0]["lines"][0]["s"] += " "
        self.assertEqual(self.against_base(), ([], ["click-total-none"]))
        self.base["cases"] = [self.bug]
        self.assertEqual(self.against_base(), ([], ["click-total-simplify"]))

    def test_the_day_of_the_build_is_not_before_the_last_one_and_not_after_today(self):
        for before, day, ok in (("2026-12-10", "2026-12-20", True), ("2026-12-10", "2026-12-21", True), ("2026-12-10", "2026-12-22", False),
                                ("2026-12-20", "2026-12-19", True), ("2026-12-20", "2026-12-18", False), ("2027-01-10", "2027-01-10", True)):
            self.base["builtAt"], self.bundle["builtAt"] = before, day
            with self.subTest(before=before, day=day):
                self.assertEqual([p for p in self.against_base()[0] if p.startswith("the bundle: builtAt")] == [], ok)

    def test_a_case_taken_out_by_hand_is_found(self):
        self.bundle["cases"] = [self.clean]
        self.bundle["retired"] = build_cases.retired(self.base, [self.clean])
        self.assertEqual(self.against_base(), (
            ["click-total-none: was taken out of the bundle, but content/annotations/click-total-none.json is still there"], []))

    def test_a_retired_case_leaves_its_facts_behind(self):
        del self.annotations["click-total-none"]
        self.bundle["cases"] = [self.clean]
        self.assertRegex(self.against_base()[0][0], "^retired is ")
        self.bundle["retired"] = build_cases.retired(self.base, [self.clean])
        self.assertEqual(self.against_base(), ([], []))
        self.assertEqual(self.problems(), [])
        # The next change must keep them as they are.
        self.base = copy.deepcopy(self.bundle)
        self.bundle["retired"][0]["daysLive"] = 999
        self.assertEqual(self.against_base()[0], ["retired[0].daysLive is 999, but should be 12"])

    def test_a_case_is_not_retired_and_active_at_once(self):
        self.bundle["retired"] = build_cases.retired(self.bundle, [])[:1]
        self.assertEqual(self.problems(), ["click-total-none: is both a case and a retired case"])


class UpstreamTests(BundleCase):
    def test_a_project_that_moved_on_since_the_build_changes_nothing(self):
        later = "f6" * 20
        self.hub.happened(later, "2027-07-01T00:00:00Z", fakes.HEAD)
        self.hub.files[(later, fakes.PATH)] = "nothing is left of it\n"
        with mock.patch.object(build_cases, "dt", fakes.frozen("2027-08-01T00:00:00")):
            known = {self.clean["id"]}
            self.assertEqual(check_bundle.online(self.bundle["cases"], self.annotations, dt.date(2027, 8, 1), known), [])
            # The builder itself does turn the case down from then on.
            with self.assertRaisesRegex(build_cases.Bad, "no longer on the main branch"):
                build_cases.build(self.annotations["click-total-simplify"])

    def check_head(self, sha):
        """The clean case as if it had been checked on 2026-12-20 against this commit. All of them have its lines."""
        self.clean["outcome"]["headSha"] = sha
        self.hub.files[(sha, fakes.PATH)] = fakes.BEFORE
        return self.online(self.clean)

    def test_the_commit_that_made_the_change_does_not_show_that_it_is_still_there(self):
        # Its lines are in it, whatever happened later.
        (problem,) = self.check_head(fakes.FIX)
        self.assertIn("was not the newest commit of the main branch of pallets/click on 2026-12-20 or the day before", problem)
        self.assertIn("Do not edit it: python tools/build_cases.py looks it up", problem)

    def test_a_commit_that_is_not_on_the_main_branch_is_refused(self):
        # GitHub shows the commits of forks under the address of the project too.
        self.assertIn("was not the newest commit", self.check_head("9a" * 20)[0])

    def test_the_newest_commit_of_a_quiet_project_can_be_old(self):
        self.hub.history.clear()
        self.hub.happened(fakes.HEAD, "2026-03-01T12:00:00Z", fakes.FIX)
        self.assertEqual(self.check_head(fakes.HEAD), [])
        self.hub.happened("11" * 20, "2026-12-20T08:00:00Z", fakes.HEAD)
        self.assertEqual(self.check_head(fakes.HEAD), [])

    def test_the_commit_may_be_replaced_on_the_day_before_the_check_but_not_earlier(self):
        for date, ok in (("2026-12-18T23:59:59Z", False), ("2026-12-19T00:00:00Z", True)):
            self.hub.history.clear()
            self.hub.happened(fakes.HEAD, "2026-12-01T12:00:00Z", fakes.FIX)
            self.hub.happened("11" * 20, date, fakes.HEAD)
            with self.subTest(date=date):
                self.assertEqual(not self.check_head(fakes.HEAD), ok)

    def test_a_branch_with_older_commits_that_was_merged_later_changes_nothing(self):
        self.hub.history.clear()
        self.hub.happened(fakes.HEAD, "2026-12-01T12:00:00Z", fakes.FIX)
        self.hub.happened("22" * 20, "2026-12-10T12:00:00Z", fakes.HEAD)
        self.hub.happened("33" * 20, "2026-12-20T08:00:00Z", fakes.HEAD, "22" * 20)
        self.assertEqual(self.check_head(fakes.HEAD), [])
        # The commit of the branch was never the newest of the main branch.
        self.assertIn("was not the newest commit", self.check_head("22" * 20)[0])

    def test_the_main_branch_is_followed_over_more_than_one_page(self):
        self.hub.happened("1" * 40, "2026-12-19T12:00:00Z", fakes.HEAD)
        for i in range(250):
            self.hub.happened(f"{i:040}", f"2026-12-20T{i // 60:02}:{i % 60:02}:00Z", self.hub.history[0]["sha"])
        self.assertEqual(self.check_head(fakes.HEAD), [])
        self.assertEqual(self.hub.asked.count(f"repos/{fakes.REPO}/commits"), 3)
        self.assertIn("was not the newest commit", self.check_head(fakes.FIX)[0])

    def test_the_first_commit_of_a_project_ends_the_search(self):
        self.hub.history.clear()
        self.hub.happened(fakes.HEAD, "2026-12-20T00:00:00Z")
        self.assertEqual(self.check_head(fakes.HEAD), [])
        self.assertIn("was not the newest commit", self.check_head(fakes.FIX)[0])

    # The history of a project can be thousands of pages, and all runs share the requests of one hour.

    def lookups(self):
        return [a for a in self.hub.asked if a.startswith(f"repos/{fakes.REPO}/commits") and a.endswith(("/commits", "/HEAD"))]

    def test_a_case_checked_too_long_ago_is_not_looked_up_at_all(self):
        for day, ok in (("1970-01-01", False), ("2026-12-05", False), ("2026-12-06", True)):
            self.clean["outcome"]["checked"] = day
            self.hub.asked.clear()
            with self.subTest(day=day):
                problems = self.check_head(fakes.HEAD if ok else "9a" * 20)
                self.assertEqual("more than 14 days ago" in " ".join(problems), not ok)
                self.assertEqual(self.lookups() == [], not ok)
                if not ok:
                    self.assertIn("python tools/build_cases.py", problems[0])

    def test_the_search_stops_at_a_number_of_pages(self):
        for i in range(2500):
            self.hub.history.insert(0, {"sha": f"{i:040}", "commit": {"committer": {"date": "2026-12-19T12:00:00Z"}},
                                        "parents": [{"sha": self.hub.history[0]["sha"]}]})
        self.hub.responses[f"repos/{fakes.REPO}/commits/HEAD"] = self.hub.history[0]
        (problem,) = self.check_head("9a" * 20)
        self.assertIn("more than 2000 commits", problem)
        self.assertEqual(self.hub.asked.count(f"repos/{fakes.REPO}/commits"), 20)

    def test_a_commit_made_after_the_day_of_the_check_is_refused(self):
        for date, ok in (("2026-12-11T23:59:59Z", True), ("2026-12-12T00:00:00Z", False)):
            for replaced in (False, True):  # the newest commit there is, or one found on the way back
                self.clean["outcome"]["checked"] = "2026-12-10"
                self.hub.history.clear()
                self.hub.happened(fakes.HEAD, date, fakes.FIX)
                if replaced:
                    self.hub.happened("11" * 20, "2026-12-15T00:00:00Z", fakes.HEAD)
                with self.subTest(date=date, replaced=replaced):
                    problems = self.check_head(fakes.HEAD)
                    self.assertEqual(not problems, ok)
                    if not ok:
                        self.assertIn(f"was made on {date}, after the day in outcome.checked (2026-12-10)", problems[0])

    def test_the_newest_commit_there_is_costs_one_request(self):
        for date in ("2026-12-20T08:00:00Z", "2026-03-01T12:00:00Z"):
            self.hub.history.clear()
            self.hub.happened(fakes.HEAD, date, fakes.FIX)
            self.hub.asked.clear()
            with self.subTest(date=date):
                self.assertEqual(self.check_head(fakes.HEAD), [])
                self.assertEqual(self.lookups(), [f"repos/{fakes.REPO}/commits/HEAD"])

    def test_a_case_that_did_not_change_is_not_looked_up_on_the_main_branch_again(self):
        self.assertEqual(check_bundle.online([self.clean], self.annotations, TODAY, {self.clean["id"]}), [])
        self.assertNotIn(f"repos/{fakes.REPO}/commits/HEAD", self.hub.asked)

    def test_a_branch_name_is_not_a_commit(self):
        self.clean["outcome"]["headSha"] = "main"
        self.assertIn("outcome.headSha is not a commit: 'main'", self.online(self.clean)[0])
        self.assertEqual(self.hub.asked, [])

    def test_a_clean_case_cannot_have_been_checked_tomorrow(self):
        self.clean["outcome"]["checked"] = "2026-12-21"
        self.assertIn("in the future", self.online(self.clean)[0])

    def test_the_main_branch_is_asked_for_once_for_each_commit(self):
        self.online(self.clean, copy.deepcopy(self.clean))
        self.assertEqual(self.hub.asked.count(f"repos/{fakes.REPO}/commits/HEAD"), 1)


class LicenceTests(BundleCase):
    """content/licenses.json without the network."""

    def problems(self):
        return check_bundle.licence_problems(self.licences, self.bundle)

    def test_what_the_builder_makes_is_accepted_with_and_without_a_notice(self):
        self.assertEqual(self.problems(), [])
        self.licence["notice"] = None
        self.assertEqual(self.problems(), [])

    def test_each_project_with_a_case_has_a_licence_and_no_other_project_has(self):
        self.licences["pallets/flask"] = {**self.licence, "url": "https://github.com/pallets/flask/blob/main/LICENSE.txt"}
        self.assertEqual(self.problems(), ["pallets/flask: has a licence, but no cases"])
        self.licences.clear()
        self.assertEqual(self.problems(), ["pallets/click: has cases, but no licence"])

    def test_the_licences_are_in_the_order_the_builder_writes(self):
        self.bug["repo"] = "a/b"
        self.licences["a/b"] = {}
        self.assertIn("order", self.problems()[0])

    def test_a_link_to_another_place_is_refused(self):
        good = self.licence["url"]
        for url in ("https://example.com/", "http" + good[5:], good.replace("click", "flask"), good.replace("github.com", "github.com.example.com"),
                    good.replace("github.com", "github.com@example.com"), f"https://github.com/{fakes.REPO}", f"https://github.com/{fakes.REPO}/blob/main",
                    f"https://github.com/{fakes.REPO}/issues/1", good.replace("main/", "main/../../../../someone/else/"),
                    good.replace("main/", "main/./"), good.replace("LICENSE.txt", ".."), good.replace("main/", "main/%2e%2e/"), good.replace("main/", "main\\\\"),
                    good + "?a=b", good + "#a", good + "\n", good + " ", "", None, 5, [good]):
            self.licence["url"] = url
            with self.subTest(url=url):
                self.assertRegex(" ".join(self.problems()), "^pallets/click: url ")

    def test_a_text_that_is_empty_or_no_text_is_refused(self):
        for part in ("text", "notice"):
            for value in ("", " \n", 5, True, ["a"], {"a": "b"}, *([None] if part == "text" else [])):
                with self.subTest(part=part, value=value), mock.patch.dict(self.licence, {part: value}):
                    self.assertRegex(" ".join(self.problems()), f"^pallets/click: {part} ")

    def test_the_keys_are_exactly_those_of_the_builder(self):
        self.licence["extra"] = "x"
        self.assertEqual(self.problems(), ["pallets/click: extra should not be there"])
        del self.licence["extra"]
        for key in list(self.licence):
            old = self.licence.pop(key)
            with self.subTest(key=key):
                self.assertEqual(self.problems(), [f"pallets/click: {key} is missing"])
            self.licence[key] = old

    def test_the_name_of_the_licence_is_the_one_on_the_list(self):
        self.licence["spdx"] = "MIT"
        self.assertEqual(self.problems(), ["pallets/click: spdx is 'MIT', but should be 'BSD-3-Clause'"])

    def test_something_else_than_an_object_is_a_problem_and_not_a_crash(self):
        self.licences[fakes.REPO] = None
        self.assertEqual(self.problems(), ["pallets/click: should be an object"])
        self.licences = []
        self.assertEqual(self.problems(), ["the licences should be an object"])


class UpstreamLicenceTests(BundleCase):
    """content/licenses.json against the files of the projects. Today is 2026-12-20."""

    def setUp(self):
        super().setUp()
        self.hub.touched = [("NOTICE", fakes.HEAD), ("LICENSE.txt", fakes.HEAD)]

    def online(self, known=False):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            problems = check_bundle.online_licences(self.licences, TODAY, set(self.licences) if known else set())
        self.said = out.getvalue()
        return problems

    def api_requests(self):
        return [a for a in self.hub.asked if a.startswith("repos/")]

    def test_what_the_builder_makes_is_accepted(self):
        self.assertEqual((self.online(), self.said), ([], ""))
        self.assertEqual(len(self.api_requests()), 2)

    def test_a_new_or_changed_licence_is_compared_with_the_file_github_names_now_and_not_in_the_cache(self):
        self.hub.fresh.clear()
        self.assertEqual(self.online(), [])
        self.assertIn(f"repos/{fakes.REPO}/license", self.hub.fresh)

    def test_a_licence_that_did_not_change_costs_no_request_to_the_api(self):
        self.assertEqual((self.online(known=True), self.said), ([], ""))
        self.assertEqual(self.api_requests(), [])

    def test_every_edit_by_hand_is_found_also_when_the_base_has_it(self):
        self.hub.history[0]["commit"]["committer"]["date"] = "2025-01-01T00:00:00Z"  # both files are older than 14 days
        for known in (False, True):
            for part, value in (("text", self.licence["text"] + "More."), ("text", self.licence["text"].strip()), ("notice", "Other"),
                                *([] if known else [("notice", None), ("url", self.licence["url"].replace("main", "master"))])):
                with self.subTest(known=known, part=part, value=value), mock.patch.dict(self.licence, {part: value}):
                    self.assertRegex(" ".join(self.online(known)), f"^pallets/click: {part} is ")

    def test_a_change_upstream_does_not_fail_a_licence_that_is_the_same_as_in_the_base(self):
        for path in ("LICENSE.txt", "NOTICE"):
            for text in ("Copyright 2027", None):
                self.hub.changed(path, "2024-01-01T00:00:00Z", text)
                self.hub.changed(path, "2024-01-02T00:00:00Z", "Copyright 2028")
                self.hub.changed("README.md", "2024-01-03T00:00:00Z", "Hello")
                with self.subTest(path=path, text=text):
                    self.assertEqual(self.online(known=True), [])
                    self.assertIn("pallets/click has changed its", self.said)
                    self.assertNotEqual(self.online(), [])

    def test_a_first_notice_upstream_does_not_fail_a_licence_that_is_the_same_as_in_the_base(self):
        self.licence["notice"] = None
        self.assertEqual(self.online(known=True), [])

    def test_a_new_licence_without_a_notice_is_right_when_the_first_one_was_added_in_the_last_14_days(self):
        self.licence["notice"] = None
        del self.hub.files[(fakes.HEAD, "NOTICE")]
        start = self.hub.history[-1:], [("LICENSE.txt", fakes.HEAD)], dict(self.hub.files)
        for path in ("NOTICE", "NOTICE.md"):
            for changes, ok in (
                ([("2026-12-15", "First")], True), ([("2026-12-06", "First"), ("2026-12-15", "Second")], True),
                ([("2026-12-05", "First")], False), ([("2025-01-01", "First"), ("2026-12-15", "Second")], False),
                ([("2025-01-01", "First"), ("2025-01-02", None), ("2026-12-15", "Second")], True),
            ):
                self.hub.history, self.hub.touched = list(start[0]), list(start[1])
                self.hub.files = dict(start[2])
                for day, text in changes:
                    self.hub.changed(path, f"{day}T00:00:00Z", text)
                with self.subTest(path=path, changes=changes):
                    problems = self.online()
                    self.assertEqual(not problems, ok, problems)
                    self.assertEqual("pallets/click has changed its notice" in self.said, ok)

    def test_a_new_licence_may_be_the_one_from_before_a_change_of_the_last_14_days(self):
        for date, ok in (("2026-12-06T00:00:00Z", True), ("2026-12-05T23:59:59Z", False)):
            self.hub.history = self.hub.history[-1:]
            self.hub.touched = self.hub.touched[-2:]
            self.hub.changed("LICENSE.txt", date, "Copyright 2027")
            with self.subTest(date=date):
                self.assertEqual(not self.online(), ok)

    def test_a_change_counts_from_the_day_it_was_merged(self):
        sha = self.hub.changed("LICENSE.txt", "2025-01-01T00:00:00Z", "Copyright 2027")
        self.assertIn("text is not what pallets/click has or had in the last 14 days", self.online()[0])
        self.hub.responses[f"repos/{fakes.REPO}/commits/{sha}/pulls"] = [{
            "number": 80, "html_url": f"https://github.com/{fakes.REPO}/pull/80", "merged_at": "2026-12-19T00:00:00Z",
            "base": {"ref": "main", "repo": {"full_name": fakes.REPO}}}]
        self.assertEqual(self.online(), [])

    def test_a_licence_file_that_was_moved_does_not_fail_one_that_is_the_same_as_in_the_base(self):
        self.hub.changed("LICENSE.txt", "2026-12-15T00:00:00Z", None)
        self.hub.responses[f"repos/{fakes.REPO}/license"]["path"] = "LICENSE.md"
        self.hub.responses[f"repos/{fakes.REPO}/license"]["html_url"] = f"https://github.com/{fakes.REPO}/blob/main/LICENSE.md"
        self.hub.files[(self.hub.history[0]["sha"], "LICENSE.md")] = self.licence["text"]
        self.assertEqual(self.online(known=True), [])
        self.assertIn("LICENSE.md", self.online()[0])

    def test_a_branch_with_a_slash_in_its_name_and_a_file_in_a_folder_are_both_found(self):
        for branch, path in (("release/1.0", "LICENSE.txt"), ("main", "docs/LICENSE.txt"), ("release/1.0", "docs/LICENSE.txt")):
            url = self.licence["url"] = f"https://github.com/{fakes.REPO}/blob/{branch}/{path}"
            self.hub.responses[f"repos/{fakes.REPO}/license"] = {"path": path, "html_url": url}
            self.hub.files = {(fakes.HEAD, path): self.licence["text"], (fakes.HEAD, "NOTICE"): self.licence["notice"]}
            self.hub.touched = [("NOTICE", fakes.HEAD), (path, fakes.HEAD)]
            self.hub.history = self.hub.history[-1:]
            self.hub.responses[f"repos/{fakes.REPO}/commits/HEAD"] = self.hub.history[0]
            with self.subTest(branch=branch, path=path):
                self.assertEqual(self.problems_offline() + self.online() + self.online(known=True), [])
                with mock.patch.dict(self.licence, {"text": "Other"}):
                    self.assertRegex(self.online(known=True)[0], "^pallets/click: text is not")
                self.hub.changed(path, "2026-12-19T00:00:00Z", "Copyright 2027")
                self.assertEqual(self.online() + self.online(known=True), [])

    def test_the_text_of_another_file_whose_path_ends_the_same_is_refused(self):
        for branch in ("main", "release/1.0"):
            url = self.licence["url"] = f"https://github.com/{fakes.REPO}/blob/{branch}/docs/LICENSE.txt"
            self.hub.responses[f"repos/{fakes.REPO}/license"] = {"path": "docs/LICENSE.txt", "html_url": url}
            self.hub.files.update({(fakes.HEAD, "docs/LICENSE.txt"): self.licence["text"], (fakes.HEAD, "LICENSE.txt"): "Do what you like.\n"})
            self.hub.touched = [(path, fakes.HEAD) for path in ("NOTICE", "docs/LICENSE.txt", "LICENSE.txt")]
            with self.subTest(branch=branch):
                self.assertEqual(self.online(), [])
                with mock.patch.dict(self.licence, {"text": "Do what you like.\n"}):
                    self.assertRegex(" ".join(self.online()), '^pallets/click: text is not what .*"Do what you like')

    def test_a_link_that_is_made_up_costs_no_more_requests_than_a_right_one(self):
        right = self.licence["url"]
        self.online()
        most = len(self.api_requests())
        self.licence["text"] = "Do what you like.\n"
        for url in (right.replace("LICENSE.txt", "a/" * 400 + "LICENSE.txt"), right.replace("main", "master")):
            self.licence["url"] = url
            self.hub.asked.clear()
            with self.subTest(length=len(url)):
                self.assertEqual(self.problems_offline(), [])  # only GitHub knows which link is right
                self.assertEqual(self.online(), [f"pallets/click: url is {url!r}, but should be {right!r}"])
                self.assertEqual(self.hub.asked, [f"repos/{fakes.REPO}/license"])
                self.assertLess(len(self.hub.asked), most)

    def problems_offline(self):
        return check_bundle.licence_problems(self.licences, self.bundle)

    def test_a_project_without_a_licence_file_is_a_problem_and_not_a_crash(self):
        del self.hub.responses[f"repos/{fakes.REPO}/license"]
        self.assertRegex("\n".join(self.online()), r"^pallets/click: GitHub does not have a licence file for pallets/click, .* ask in an issue\b.*$")


class MainTests(BundleCase):
    def setUp(self):
        super().setUp()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "content" / "annotations").mkdir(parents=True)
        patch = mock.patch.object(check_bundle, "ROOT", self.root)
        patch.start()
        self.addCleanup(patch.stop)
        self.base = copy.deepcopy(self.bundle)
        self.base_licences = copy.deepcopy(self.licences)

    def run_main(self, *args, **env):
        for i, a in self.annotations.items():
            (self.root / "content" / "annotations" / f"{i}.json").write_text(json.dumps(a), encoding="utf-8")
        (self.root / "content" / "cases.json").write_text(json.dumps(self.bundle), encoding="utf-8")
        (self.root / "content" / "licenses.json").write_text(json.dumps(self.licences), encoding="utf-8")
        out = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
        err = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
        with mock.patch.object(sys, "argv", ["check_bundle.py", *args]), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err), \
                mock.patch.object(check_bundle, "bundle_of", lambda commit: self.base), mock.patch.dict(os.environ, env), \
                mock.patch.object(check_bundle, "licences_of", lambda commit: self.base_licences):
            if not env:
                os.environ.pop("GITHUB_ACTIONS", None)
            code = check_bundle.main()
        out.flush()
        err.flush()
        self.stderr = err.buffer.getvalue().decode("utf-8").replace("\r\n", "\n")
        return code, out.buffer.getvalue().decode("utf-8").replace("\r\n", "\n")

    def test_a_bundle_that_did_not_change_asks_github_nothing(self):
        for args in ([], ["--base", "x"]):
            code, out = self.run_main(*args)
            self.assertEqual((code, self.hub.asked), (0, []))
            self.assertIn("matches its annotations (2 cases, 0 compared with GitHub)", out)

    def test_a_licence_edited_by_hand_fails(self):
        self.licence["url"] = "https://example.com/"
        code, out = self.run_main()
        self.assertEqual((code, self.hub.asked), (1, []))
        self.assertIn("pallets/click: url is 'https://example.com/'", out)
        self.licence["url"] = self.base_licences[fakes.REPO]["url"]
        self.licence["text"] = "Do what you like.\n"
        self.assertEqual(self.run_main()[0], 0)  # only GitHub knows
        code, out = self.run_main("--base", "x")
        self.assertEqual(code, 1)
        self.assertIn('pallets/click: text is not what pallets/click has or had in the last 14 days: "Do what you like.', out)
        # Once it is in the base, only a check of everything can find it.
        self.base_licences = self.licences
        self.assertEqual([self.run_main(*args)[0] for args in (["--base", "x"], ["--all", "--base", "x"], ["--all"])], [0, 1, 1])

    def test_all_builds_every_case_again(self):
        code, out = self.run_main("--all")
        self.assertEqual(code, 0)
        self.assertIn("2 compared with GitHub", out)
        self.assertIn(f"repos/{fakes.REPO}/commits/HEAD", self.hub.asked)

    def test_all_with_a_base_looks_up_only_the_clean_cases_that_changed(self):
        for old, asked in ((self.clean["outcome"]["headSha"], False), (fakes.FIX, True)):
            self.base["cases"][1]["outcome"]["headSha"] = old
            self.hub.asked.clear()
            with self.subTest(old=old):
                self.assertEqual(self.run_main("--all", "--base", "x")[0], 0)
                self.assertEqual(f"repos/{fakes.REPO}/commits/HEAD" in self.hub.asked, asked)

    def test_cases_that_did_not_change_for_a_year_still_pass(self):
        with mock.patch.object(check_bundle, "dt", fakes.frozen("2027-12-20T09:00:00")):
            for args in (["--base", "x"], ["--all", "--base", "x"], ["--all"]):
                self.hub.asked.clear()
                with self.subTest(args=args):
                    code, out = self.run_main(*args)
                    self.assertEqual(code, 0, out)
                    self.assertNotIn(f"repos/{fakes.REPO}/commits/HEAD", self.hub.asked)
                    self.assertEqual("headSha not looked up, because they were checked more than 14 days ago: click-total-simplify" in out,
                                     args == ["--all"])
            self.base["cases"][1]["outcome"]["checked"] = "2026-12-19"
            code, out = self.run_main("--base", "x")
            self.assertEqual(code, 1)
            self.assertIn("more than 14 days ago", out)

    def test_one_run_makes_no_more_than_a_fixed_number_of_requests(self):
        requests = []

        def urlopen(req, timeout=None):
            requests.append(req.full_url)
            return io.BytesIO(b'{"parents": [{"sha": "%s"}], "files": [], "sha": "x", "commit": {"message": "m"}}' % (b"a" * 40))

        for i in range(300):  # each of them asks for two commits of its own
            a = {**fakes.bug(links=LINKS, since=3), "id": f"case-{i:03}", "original": f"{i:040x}", "fix": f"{i + 1000:040x}"}
            case = copy.deepcopy(self.bug)
            case["id"] = a["id"]
            for c, sha in ((case["original"], a["original"]), (case["outcome"]["fix"], a["fix"])):
                c.update(sha=sha, url=f"https://github.com/{fakes.REPO}/commit/{sha}")
            self.annotations[a["id"]] = a
            self.bundle["cases"].append(case)
        self.bundle["cases"].sort(key=lambda c: c["id"])
        for show in self.annotations.values():
            show.setdefault("near", [])
        with mock.patch.object(gh, "api", _REAL_API), mock.patch.object(gh, "CACHE", self.root / "cache"), \
                mock.patch.object(gh, "_token", "t"), mock.patch.object(gh, "_requests", 0), \
                mock.patch.object(check_bundle, "MOST_REQUESTS", 50), mock.patch("urllib.request.urlopen", urlopen):
            code, out = self.run_main("--all")
        self.assertEqual(code, 2)
        self.assertEqual(len(requests), 50)
        self.assertIn("50 requests", out)
        self.assertIn("could not be checked", out)
        self.assertNotIn("run this again later", out)

    def test_the_most_requests_leave_room_for_a_full_check_and_for_a_second_run(self):
        self.assertGreater(check_bundle.MOST_REQUESTS, 346 * 1.3)
        self.assertLess(check_bundle.MOST_REQUESTS * 2, 1000)
        workflow = (Path(check_bundle.__file__).parent.parent / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r"CASES_MAX_REQUESTS: (\d+)", workflow), [str(check_bundle.MOST_REQUESTS)])

    def test_a_problem_fails_and_says_what_to_do_without_asking_github(self):
        self.bug["why"] = "Edited by hand."
        code, out = self.run_main("--base", "x")
        self.assertEqual((code, self.hub.asked), (1, []))
        self.assertIn('click-total-none: why is "Edited by hand."', out)
        self.assertIn("Run: python tools/build_cases.py", out)

    def test_an_edited_line_of_code_fails_when_compared_with_the_base(self):
        self.bug["files"][0]["hunks"][0]["lines"][0]["s"] = "def sum(items):"
        self.assertEqual(self.run_main()[0], 0)
        code, out = self.run_main("--base", "x")
        self.assertEqual(code, 1)
        self.assertRegex(out, r'files\[0\]\.hunks\[0\]\.lines\[\d\]\.s is "def sum\(items\):", but should be "def total')

    def test_a_new_annotation_passes_with_a_note(self):
        self.annotations["a-new-case"] = fakes.bug(id="a-new-case")
        note = "Not in the game yet, until a maintainer rebuilds content/cases.json: a-new-case\n"
        code, out = self.run_main("--base", "x")
        self.assertEqual((code, out.splitlines(True)[0]), (0, note))
        self.assertEqual(self.run_main(GITHUB_ACTIONS="true")[1].splitlines(True)[0], "::notice::" + note)

    def test_when_github_cannot_be_asked_the_result_is_not_a_verdict_on_the_cases(self):
        for error in (gh.RateLimited("the limit is used up"), gh.BadToken("no token")):
            with self.subTest(error=error), mock.patch.object(gh, "api", side_effect=error):
                code, out = self.run_main("--all")
                self.assertEqual(code, 2)
                self.assertIn(f"{error}\nThe bundle could not be checked.", out)
                self.assertNotIn("not what the annotations build", out)

    def test_without_an_answer_from_github_one_line_on_stderr_says_which_and_nothing_is_written(self):
        self.run_main()
        files = [self.root / "content" / name for name in ("cases.json", "licenses.json")]
        before = [f.read_bytes() for f in files]
        for name, (failure, words) in fakes.NO_ANSWER.items():
            with self.subTest(name), fakes.no_answer(failure):
                code, out = self.run_main("--all")
                self.assertEqual(code, 2)
                self.assertEqual([f.read_bytes() for f in files], before)
                self.assertNotIn("not what the annotations build", out)
                self.assertRegex(self.stderr, rf"\A{re.escape(words)} \(.*asked for {re.escape(gh.API)}repos/.*\)\. "
                                              r"The bundle could not be checked and nothing was written\.\n\Z")

    def test_a_damaged_file_in_the_cache_is_named_on_one_line_and_is_no_verdict_on_the_cases(self):
        with fakes.no_answer(AssertionError("must not touch network")):
            gh.CACHE.mkdir(exist_ok=True)
            damaged = gh._cache_path(f"application/vnd.github+json {gh.API}repos/{fakes.REPO}/commits/{fakes.ORIGINAL}")
            damaged.write_bytes(b"")
            code, out = self.run_main("--all")
        self.assertEqual(code, 2)
        self.assertNotIn("not what the annotations build", out)
        self.assertEqual(self.stderr, f"{damaged} is damaged or cannot be read. Delete it and run this again: it is then asked from GitHub "
                                      "once more. The bundle could not be checked and nothing was written.\n")

    def test_a_full_temp_folder_is_told_on_one_line_and_is_no_verdict_on_the_cases(self):
        for nth, why in ((0, "No usable temporary directory found"), (1, "No space left on device"), (6, "No space left on device")):
            with self.subTest(nth=nth), fakes.full_temp_folder(nth):
                code, out = self.run_main("--all")
                self.assertEqual(code, 2)
                self.assertNotIn("not what the annotations build", out)
                self.assertRegex(self.stderr, rf"\AThe two versions of a file, for git to compare, cannot be written to .*{why}.*\)\. "
                                              r"The bundle could not be checked and nothing was written\.\n\Z")

    def test_a_problem_with_a_broken_character_can_be_printed(self):
        self.annotations["click-total-none"]["prompt"] = "\ud83d"
        code, out = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn('should be "\\ud83d"', out)

    def test_repeated_keys_are_found_in_the_files(self):
        self.run_main()
        path = self.root / "content" / "annotations" / "click-total-none.json"
        path.write_text('{"why": "x", ' + path.read_text(encoding="utf-8")[1:], encoding="utf-8")
        self.assertEqual(check_bundle.offline(*check_bundle.read())[0], ["click-total-none: key 'why' is there more than once"])

    def test_a_fault_in_the_code_is_not_told_as_a_fault_of_the_network(self):
        for error in (RuntimeError("dictionary changed size during iteration"), RecursionError("too deep")):
            with self.subTest(error=error), mock.patch.object(build_cases, "examine", side_effect=error), self.assertRaises(type(error)):
                self.run_main("--all")

    def test_the_files_of_a_commit_are_read_from_git(self):
        def git(*args):
            subprocess.run(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", *args],
                           cwd=self.root, check=True, capture_output=True)
        self.run_main()
        git("init", "-q")
        git("add", "content")
        git("commit", "-q", "-m", "one")
        (self.root / "content" / "cases.json").write_text("{}", encoding="utf-8")
        (self.root / "content" / "licenses.json").write_text("{}", encoding="utf-8")
        self.assertEqual(check_bundle.bundle_of("HEAD"), self.base)
        self.assertEqual(check_bundle.licences_of("HEAD"), self.base_licences)
        with self.assertRaisesRegex(SystemExit, "cannot read content/cases.json of nothing"):
            check_bundle.bundle_of("nothing")


if __name__ == "__main__":
    unittest.main()
