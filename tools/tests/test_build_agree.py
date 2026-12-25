"""build() and draft() hold an annotation to the same rules: build() stops at the first broken one, draft() lists them all."""
import ast
import contextlib
import inspect
import io
import json
import sys
import textwrap
import unittest
from unittest import mock

import fakes
import build_cases
import gh
from fakes import FIX, HEAD, ORIGINAL, PATH, REPO, bug, clean

LINK = {"label": "Issue", "url": "https://github.com/pallets/click/issues/1"}
LINE = bug()["answer"][0]
LOW, HIGH = "    lowest = min(items)\n", "    highest = max(items)\n"
HALF = "\ud83d"  # the first half of a surrogate pair, which is how JSON writes an emoji
REFUSED = (build_cases.Bad, AttributeError, KeyError, IndexError, TypeError, ValueError, gh.NotFound)  # as in main()


def without(field):
    return {k: v for k, v in bug().items() if k != field}


def diagnosis(**changes):
    return bug(diagnosis={**bug()["diagnosis"], **changes})


def with_text(a, words, *more):
    """The annotation as it is read when these words are put in front of the rest of it, or in the place of others."""
    text = json.dumps(a)
    return build_cases.read_annotation(text.replace(words, *more) if more else "{" + words + ", " + text[1:])


def commit(sha):
    return f"repos/{REPO}/commits/{sha}"


def tag(sha):
    """GitHub also gives the commit a branch or tag points at when it is asked for a commit by that name."""
    return lambda hub: hub.responses.update({commit("20240131"): hub.responses[commit(sha)]})


def different_branches(hub):
    for number, sha, base in ((77, ORIGINAL, "8.1.x"), (78, FIX, "main")):
        hub.responses[f"{commit(sha)}/pulls"] = [{
            "number": number, "html_url": f"https://github.com/{REPO}/pull/{number}", "merged_at": f"2020-01-{number - 60}T00:00:00Z",
            "merge_commit_sha": None, "title": "x", "base": {"ref": base, "repo": {"full_name": REPO}}}]


# One way to break each rule in examine(), alone. The third part is for a field that is not filled in: draft() says so,
# where build() fails on it in some other way.
BROKEN = {
    "an unknown top-level key": (bug(nears=[]),),
    "a key twice": (with_text(bug(), '"answer": []'),),
    "a key twice in a clean case": (with_text(clean(), '"prompt": "Another one."'),),
    "a key twice in answer": (with_text(bug(), '"side": "old"', '"side": "new", "side": "old"'),),
    "a key twice in diagnosis": (with_text(bug(), '"correct": 1', '"correct": 0, "correct": 1'),),
    "a key twice in a link": (with_text(bug(links=[LINK]), '"label": "Issue"', '"label": "x", "label": "Issue"'),),
    **{f"half a character in {f}": (bug(**{f: bug()[f] + HALF}),) for f in ("id", *build_cases.LIMITS, "quote")},
    "half a character in the prompt of a clean case": (clean(prompt=HALF + " It adds."),),
    "half a character in the question": (diagnosis(question="What breaks?" + HALF),),
    "half a character in an option": (diagnosis(options=["Empty lists crash", "None now crashes", "The total is wrong" + HALF]),),
    "half a character in the label of a link": (bug(links=[{**LINK, "label": HALF}]),),
    "half a character in the url of a link": (bug(links=[{**LINK, "url": LINK["url"] + HALF}]),),
    "half a character in the title of original": (
        bug(), lambda hub: hub.responses[commit(ORIGINAL)]["commit"].update(message=f"Drop {HALF} (#77)\n\nIt is never None.")),
    "half a character in the address of the pull request of original": (bug(), lambda hub: hub.responses.update({
        f"{commit(ORIGINAL)}/pulls": [{
            "number": 77, "html_url": f"https://github.com/{REPO}/pull/77{HALF}", "merged_at": "2020-01-01T12:00:00Z",
            "merge_commit_sha": ORIGINAL, "title": "x", "base": {"ref": "main", "repo": {"full_name": REPO, "default_branch": "main"}}}]})),
    "half a character in the title of fix": (
        bug(), lambda hub: hub.responses[commit(FIX)]["commit"].update(message=f"Handle {HALF}\n\n" + bug()["quote"])),
    "repo not listed": (bug(repo="someone/private"),),
    "no repo": (without("repo"),),
    "kind": (bug(kind="maybe"),),
    "no kind": (without("kind"),),
    **{f"no {f}": (without(f),) for f in build_cases.LIMITS},
    **{f"long {f}": (bug(**{f: "x" * 999}),) for f in build_cases.LIMITS},
    "an em dash": (bug(why="It broke \u2014 badly."),),
    "clean and about today": (clean(why="It works today."),),
    "clean with a number of days": (clean(happened="It was there for 900 days."),),
    "difficulty": (bug(difficulty=True),),
    "since": (bug(since=0),),
    "no original": (without("original"), None, "original is missing"),
    "original is no hash": (bug(original="v8.1.0"),),
    "original is a tag that looks like a hash": (bug(original="20240131"), tag(ORIGINAL)),
    "a commit that has a case": (bug(), lambda hub: hub.others.append(("content/annotations/other.json", clean()))),
    "a commit that was turned down": (bug(), lambda hub: hub.others.append(("content/rejected/other.json", clean()))),
    "a file of a case that was turned down": (bug(rejected="Not fair."), lambda hub: hub.others.append(("content/rejected/click-total-none.json", bug()))),
    "a reason to turn it down, in a case that was not": (bug(rejected="Not fair."),),
    "no licence file": (bug(), lambda hub: hub.responses.pop(f"repos/{REPO}/license")),
    "original is not there": (bug(original="f" * 40),),
    "original is a merge": (bug(), lambda hub: hub.responses[commit(ORIGINAL)]["parents"].append({"sha": HEAD})),
    "original has no title": (bug(), lambda hub: hub.responses[commit(ORIGINAL)]["commit"].update(message=" (#77)\n\nIt is never None.")),
    "original was not merged": (bug(), lambda hub: hub.compare(ORIGINAL, "HEAD", "diverged")),
    "no show": (without("show"),),
    "show is empty": (bug(show=[]),),
    "show is no list of paths": (bug(show=[PATH, {}]),),
    "show entry is blank": (bug(show=[PATH, " "]),),
    "show entry is a number": (bug(show=[PATH, 1]),),
    "show is an object": (bug(show={PATH: 1}),),
    "show twice": (bug(show=[PATH, PATH]),),
    "show another file": (bug(show=[PATH, "src/click/other.py"]),),
    "a shown file is new": (bug(), lambda hub: hub.files.pop((fakes.PARENT, PATH))),
    "a shown file is blocked": (bug(), lambda hub: hub.files.update({(fakes.PARENT, PATH): 451})),
    "links": (bug(links=5),),
    "links are an object": (bug(links={}),),
    "a link with another key": (bug(links=[{**LINK, "note": "x"}]),),
    "a link that is a list of the two names": (bug(links=[["label", "url"]]),),
    "a link with an empty label": (bug(links=[{**LINK, "label": " "}]),),
    "a link without https": (bug(links=[{**LINK, "url": "http://example.com"}]),),
    "a link whose url is not a text": (bug(links=[{**LINK, "url": None}]),),
    "clean with an answer": (clean(answer=[LINE]),),
    "clean with near lines": (clean(near=bug()["near"]),),
    "clean with near lines that are null": (clean(near=None),),
    "clean with a category": (clean(category="edge-case"),),
    "clean and changed since": (clean(), lambda hub: hub.files.update({(ORIGINAL, PATH): "def total(items):\n    return 0\n"})),
    "clean and a long line is gone since": (clean(), lambda hub: hub.files.update(
        {(ORIGINAL, PATH): fakes.BROKEN + LOW + HIGH, (HEAD, PATH): fakes.BROKEN + LOW})),
    "clean and in another order since": (clean(), lambda hub: hub.files.update(
        {(ORIGINAL, PATH): fakes.BROKEN + LOW + HIGH, (HEAD, PATH): fakes.BROKEN + HIGH + LOW})),
    "clean and deleted since": (clean(), lambda hub: hub.files.pop((HEAD, PATH))),
    "clean and blocked since": (clean(), lambda hub: hub.files.update({(HEAD, PATH): 451})),
    "clean and new": (clean(), lambda hub: hub.responses[commit(ORIGINAL)]["commit"]["committer"].update(date="2026-01-01T00:00:00Z")),
    "category": (bug(category="other"),),
    "category is a list": (bug(category=["edge-case"]),),
    "no answer": (without("answer"),),
    "answer is a text": (bug(answer="ab"),),
    "five answers": (bug(answer=[LINE] * 5),),
    "an answer that is not in the diff": (bug(answer=[{**LINE, "line": 99}]),),
    "an answer without a path": (bug(answer=[{k: v for k, v in LINE.items() if k != "path"}]),),
    "an answer on line true": (bug(answer=[{**LINE, "line": True}]),),
    "an answer on another side": (bug(answer=[{**LINE, "side": "Old"}]),),
    "a near line on another side": (bug(near=[{**bug()["near"][0], "side": "both"}]),),
    "an unknown key in answer": (bug(answer=[{**LINE, "sides": "old"}]),),
    "the same answer line twice": (bug(answer=[LINE, LINE]),),
    "near is null": (bug(near=None),),
    "near is an object": (bug(near={}),),
    "nine near lines": (bug(near=bug()["near"] * 9),),
    "a near line with other code": (bug(near=[{**bug()["near"][0], "code": "x"}]),),
    "an unknown key in near": (bug(near=[{**bug()["near"][0], "sides": "new"}]),),
    "the same near line twice": (bug(near=bug()["near"] * 2),),
    "a near line that is an answer too": (bug(near=[LINE]),),
    "no diagnosis": (without("diagnosis"),),
    "diagnosis is no object": (bug(diagnosis=[]),),
    "a diagnosis with another key": (diagnosis(note="x"),),
    "no question": (diagnosis(question=" "),),
    "two options": (diagnosis(options=["a", "b"]),),
    "options that are one text": (diagnosis(options="abc"),),
    "options that are no texts": (diagnosis(options=["a", ["b"], "c"]),),
    "an empty option": (diagnosis(options=["a", " ", "c"]),),
    "the same option twice": (diagnosis(options=["aa", "aa ", "cc"]),),
    "no options": (bug(diagnosis={"question": "What breaks?", "correct": 1}),),
    "no correct option": (diagnosis(correct=3),),
    "long options": (diagnosis(options=[x * 151 for x in "abc"]),),
    "a correct option that stands out": (diagnosis(options=["a" * 10, "b" * 16, "c" * 10]),),
    "no fix": (without("fix"), None, "fix is missing"),
    "fix is empty": (bug(fix=""), None, "fix is missing"),
    "fix is no hash": (bug(fix="main"),),
    "fix is a branch that looks like a hash": (bug(fix="20240131"), tag(FIX)),
    "fix is not there": (bug(fix="f" * 40),),
    "fix has no parent": (bug(), lambda hub: hub.responses[commit(FIX)]["parents"].clear()),
    "fix is a merge": (bug(), lambda hub: hub.responses[commit(FIX)]["parents"].append({"sha": HEAD})),
    "fix has no title": (bug(), lambda hub: hub.responses[commit(FIX)]["commit"].update(message=" \n\n" + bug()["quote"])),
    "fix has no source file": (bug(), lambda hub: hub.responses[commit(FIX)].update(files=[{"filename": "docs/index.rst"}])),
    "fix was not merged": (bug(), lambda hub: hub.compare(FIX, "HEAD", "diverged")),
    "fix on another branch": (bug(), different_branches),
    "fix is older": (bug(), lambda hub: hub.responses[commit(FIX)]["commit"]["committer"].update(date="2019-01-01T00:00:00Z")),
    "another number of days": (bug(happened="It was broken for 11 days."),),
    "a file of the fix is new": (bug(), lambda hub: hub.files.pop((fakes.FIX_PARENT, PATH))),
    "no quote": (without("quote"),),
    "quote": (bug(quote="Callers never pass None at all."),),
    "outcome": (bug(outcome="held"),),
    "no outcome": (without("outcome"),),
}


def tree(function):
    return ast.parse(textwrap.dedent(inspect.getsource(function)))


def calls(function):
    """The name of everything a function calls, and the line in the file."""
    first = inspect.getsourcelines(function)[1] - 1
    for node in ast.walk(tree(function)):
        if isinstance(node, ast.Call):
            yield getattr(node.func, "id", None) or getattr(node.func, "attr", None), first + node.lineno


class AgreeTests(unittest.TestCase):
    def both(self, a, change=None):
        """What build() refuses it with, or None, and everything draft() lists."""
        hub = fakes.github()
        if change:
            change(hub)
        with mock.patch.object(gh, "api", hub.api), mock.patch.object(gh, "raw", hub.raw), \
                mock.patch.object(build_cases, "diff_file", fakes.remembered_diffs(hub)), \
                mock.patch.object(build_cases, "licensed", set), mock.patch.object(build_cases, "others", lambda: hub.others), \
                mock.patch.object(build_cases, "dt", fakes.frozen("2026-12-20T09:00:00")), contextlib.redirect_stdout(io.StringIO()):
            refused, errors = None, []
            try:
                build_cases.build(a)
            except REFUSED as err:
                refused = str(err) if isinstance(err, build_cases.Bad) else f"{type(err).__name__}: {err}"
            build_cases.draft(a, "a-draft", errors)
        return refused, errors

    def test_a_good_annotation_passes_both(self):
        for a in (bug(), bug(links=[LINK]), clean()):
            self.assertEqual(self.both(a), (None, []))

    def test_each_broken_rule_is_refused_by_the_build_and_listed_for_a_draft(self):
        for name, (a, change, words) in ((n, (*b, None, None)[:3]) for n, b in BROKEN.items()):
            with self.subTest(name):
                refused, errors = self.both(a, change)
                self.assertIsNotNone(refused, "only draft() has this rule")
                self.assertEqual(errors, [words or refused])

    def test_the_field_and_the_key_are_named(self):
        broken = "has a broken character, which cannot be written as UTF-8: '\\ud83d'"
        for name, words in {
            "half a character in prompt": f"prompt {broken}",
            "half a character in quote": f"quote {broken}",
            "half a character in the question": f"question of diagnosis {broken}",
            "half a character in an option": f"entry 3 of options of diagnosis {broken}",
            "half a character in the label of a link": f"label of entry 1 of links {broken}",
            "half a character in the title of original": f"original: the title {broken}",
            "half a character in the address of the pull request of original": f"original: url of the pull request {broken}",
            "half a character in the title of fix": f"fix: the title {broken}",
            "a key twice": "key 'answer' is there more than once",
            "a key twice in answer": "key 'side' is there more than once in entry 1 of answer",
            "a key twice in diagnosis": "key 'correct' is there more than once in diagnosis",
            "a key twice in a link": "key 'label' is there more than once in entry 1 of links",
        }.items():
            with self.subTest(name):
                self.assertEqual(self.both(*BROKEN[name]), (words, [words]))

    def test_a_character_of_two_surrogates_is_a_good_one(self):
        a = build_cases.read_annotation(json.dumps(bug(prompt="It adds \U0001f600 and \u00e9.", links=[LINK])))
        self.assertIn("\\ud83d\\ude00", json.dumps(a))
        self.assertEqual(self.both(a), (None, []))

    def test_every_rule_is_broken_by_one_of_the_annotations_above(self):
        """So a new rule needs an entry in BROKEN, and the test above then holds build() and draft() to it."""
        rules = {line for name, line in calls(build_cases.examine) if name in ("check", "shaped")}
        broken = set()

        def watched(real):
            def call(run, *args, **options):
                ok = real(run, *args, **options)
                caller = sys._getframe(1)
                if not ok and caller.f_code.co_name in ("examine", "links"):
                    broken.add(caller.f_lineno)
                return ok
            return call

        with mock.patch.object(build_cases.ListAll, "check", watched(build_cases.ListAll.check)), \
                mock.patch.object(build_cases.ListAll, "shaped", watched(build_cases.ListAll.shaped)):
            for a, *change in BROKEN.values():
                self.both(a, *change[:1])
        self.assertGreater(len(rules), 30)
        self.assertEqual(sorted(rules - broken), [], "lines of build_cases.py with a rule that no annotation in BROKEN breaks")

    def test_no_rule_is_outside_the_shared_ones(self):
        self.assertEqual({name for name, _ in calls(build_cases.build)}, {"examine", "StopAtFirst"})
        self.assertEqual({name for name, _ in calls(build_cases.draft)},
                         {"examine", "ListAll", "Unfinished", "isinstance", "strip", "setdefault"})
        self.assertNotIn("need", {name for name, _ in calls(build_cases.examine)}, "use run.check(), or a draft is not told")
        for function in (build_cases.build, build_cases.draft, build_cases.examine):
            self.assertFalse([n for n in ast.walk(tree(function)) if isinstance(n, ast.Raise)])


if __name__ == "__main__":
    unittest.main()
