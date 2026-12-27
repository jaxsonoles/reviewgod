"""Turn hand-checked annotations into the case bundle the app ships.

People (or models) only write the explanations and point at line numbers. All
code, dates, messages and links are fetched here from the real commits, and a
case is rejected if anything it claims does not match them.

The bundle is written only when no files are named, or by --only, which takes ids.
Naming files checks them and writes nothing, whatever the other options are.

    python tools/build_cases.py                 # build everything
    python tools/build_cases.py --only ID ID    # build only these cases again and leave the others as they are in the bundle
    python tools/build_cases.py --skip-bad      # same, leaving rejected cases out (work in progress)
    python tools/build_cases.py --reshuffle     # build even if it changes shifts already dealt (before launch only)
    python tools/build_cases.py a.json          # validate some annotations
    python tools/build_cases.py --check a.json  # the same (with no files named: validate all of them)
    python tools/build_cases.py --show a.json   # print the diff with line numbers
    python tools/build_cases.py --blind a.json  # what the player sees, with no answer
    python tools/build_cases.py --later-fixes a.json  # later commits a curator should read before a clean case is trusted
                                                # (with no files named: for every clean case)
    python tools/build_cases.py --split         # bug and clean counts of the bundle as it is, without building
"""
from __future__ import annotations

import contextlib
import datetime as dt
import difflib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
from collections import Counter
from collections.abc import Callable, Iterator
from pathlib import Path

import gh
from mine import REPOS, is_source

ROOT = Path(__file__).parent.parent
ANNOTATIONS = ROOT / "content" / "annotations"
CATEGORIES = {"none-handling", "edge-case", "wrong-condition", "type-mismatch", "state-mutation",
              "error-handling", "api-contract", "concurrency", "performance", "encoding-parsing"}
CONTEXT = 12
LIMITS = {"prompt": 420, "hint": 180, "happened": 520, "why": 620, "lesson": 220}
# A season counts as dealt this many days before it starts: MARGIN_DAYS in tools/check_schedule.ts, which checks it in CI.
SEASON_MARGIN_DAYS = 3
NOTICES = ("NOTICE", "NOTICE.txt", "NOTICE.md")
# A clean case tells what was true on the day it was checked. lib/game/cases.test.ts has the same words.
ABOUT_NOW = re.compile(r"\b(?:today|currently|to this day)\b|\b(?:is|are) still .*\bmain branch\b", re.I | re.A)
# A line this short, such as "else:", "pass" or "return []", is in almost every file. That it is still there says nothing.
SHORT_LINE = 10
# What the title of a commit that repairs something says. Not prefix, suffix, affix, fixture or debug.
SAYS_FIX = re.compile(r"(?<!pre)(?<!suf)(?<!af)fix(?!ture)|revert|regress|(?<!de)bug|\bCVE", re.I)
NOT_THIS_PROJECT = ("Add no case of this project, and ask in an issue. Cases of the projects that have a licence in the bundle "
                    "can still be built again with --only")
HEX_SHA = re.compile(r"^[0-9a-f]{7,40}$", re.I)
ANNOTATION_KEYS = {
    "id", "kind", "since", "repo", "original", "fix", "outcome", "show",
    "prompt", "hint", "category", "difficulty", "answer", "near", "diagnosis",
    "happened", "why", "quote", "lesson", "twoBranches", "links",
}
LINE_KEYS = {"path", "side", "line", "code"}
LINK_KEYS = {"label", "url"}
DIAGNOSIS_KEYS = {"question", "options", "correct"}
# What a clean case omits, as docs/CURATION.md says. Such a key is known, but it is never the one that was meant.
NOT_IN_CLEAN = {"fix", "outcome", "answer", "near", "quote", "category", "diagnosis"}


class Bad(Exception):
    pass


class CannotWrite(Exception):
    """The files of the bundle could not be written. The text says what became of them."""


class CannotCompare(Exception):
    """The files that git compares could not be written. The text names no commit and no file of the project, and does not say whether
    it was the change or its fix, so it is safe to print under --blind."""

    def __init__(self, folder: str, err: OSError) -> None:
        super().__init__(f"The two versions of a file, for git to compare, cannot be written to {folder} ({err}).")


def need(ok: bool, why: str) -> None:
    if not ok:
        raise Bad(why)


HUNK = re.compile(r"@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)")


def parse_hunks(diff: str) -> list[dict]:
    """The hunks of a diff of one file. Each must hold as many lines as its header says, or the numbers are wrong."""
    hunks: list[dict] = []
    o = n = 0  # the number of the next line in each version
    old_left = new_left = 0  # lines the header of this hunk still promises
    for raw in diff.removesuffix("\n").split("\n"):
        if not (old_left or new_left):
            m = HUNK.match(raw)
            if m:
                o, n = int(m[1]), int(m[3])
                old_left, new_left = int(m[2] or 1), int(m[4] or 1)
                hunks.append({"scope": m[5].strip(), "lines": []})
            else:
                # After a hunk only the next header may follow, or git's note about a missing last newline.
                need(not hunks or raw.startswith("\\"), f"the diff has more lines than its header says: {raw!r}")
            continue
        if raw.startswith("\\"):  # "\ No newline at end of file"
            continue
        sign = raw[:1] or " "  # git can be set to leave out the space of a blank unchanged line
        need(sign in ("+", "-", " "), f"the diff has fewer lines than its header says, up to {raw!r}")
        text = raw[1:].rstrip("\r").expandtabs(4)
        if sign == "+":
            hunks[-1]["lines"].append({"t": "add", "o": None, "n": n, "s": text}); n += 1; new_left -= 1
        elif sign == "-":
            hunks[-1]["lines"].append({"t": "del", "o": o, "n": None, "s": text}); o += 1; old_left -= 1
        else:
            hunks[-1]["lines"].append({"t": "ctx", "o": o, "n": n, "s": text}); o += 1; n += 1; old_left -= 1; new_left -= 1
        need(old_left >= 0 and new_left >= 0, f"the diff does not have the lines its header says: {raw!r}")
    need(not (old_left or new_left), "the diff has fewer lines than its header says")
    return hunks


def not_given(err: gh.NotFound) -> int:
    """GitHub's answer for a file it did not give: 404 if it is not there, 451 if it is blocked, 422 if it cannot be asked for."""
    return getattr(err.__cause__, "code", 404)


def cannot_download(repo: str, path: str, err: gh.NotFound) -> str:
    return f"{path} of {repo} cannot be downloaded, because GitHub blocks or refuses it (answer {not_given(err)} for {err})"


def diff_file(repo: str, old_sha: str, new_sha: str, path: str) -> dict:
    try:
        old, new = gh.raw(repo, old_sha, path), gh.raw(repo, new_sha, path)
    except gh.NotFound as err:
        raise Bad(f"{path} must exist before and after the change" if not_given(err) == 404
                  else cannot_download(repo, path, err)) from err
    # Line endings are not part of the change a player reviews, and lines that differ only in them would look the same.
    old, new = old.replace("\r\n", "\n"), new.replace("\r\n", "\n")
    try:
        folder = tempfile.TemporaryDirectory()
    except OSError as err:  # on a full disk Python finds no folder that it can use
        raise CannotCompare("the temp folder", err) from err
    with folder as tmp:
        a, b, rules, config = (Path(tmp, name) for name in ("a.py", "b.py", "attributes", "config"))
        try:
            a.write_text(old, encoding="utf-8", newline="\n")
            b.write_text(new, encoding="utf-8", newline="\n")
            # The Python rules make a hunk name its method and not only its class. Git ignores a .gitattributes file
            # outside a repository, so the rules are passed by name.
            rules.write_text("*.py diff=python\n", encoding="utf-8")
            config.write_text("", encoding="utf-8")
        except OSError as err:
            raise CannotCompare(tmp, err) from err
        # The settings of whoever runs this must not change what players see.
        env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
        env.update(GIT_CONFIG_GLOBAL=str(config), GIT_CONFIG_SYSTEM=str(config))
        res = subprocess.run(
            ["git", "-c", "core.autocrlf=false", "-c", f"core.attributesFile={rules.as_posix()}", "diff", "--no-index",
             "--no-color", "--no-ext-diff", f"-U{CONTEXT}", str(a), str(b)], capture_output=True, cwd=tmp, env=env)
    # 0: the files are the same, 1: they differ, more: an error. A file git cannot read also gives 1, with no output.
    if res.returncode not in (0, 1) or (res.returncode == 1 and not res.stdout):
        raise Bad(f"git could not compare {path}: {res.stderr.decode('utf-8', 'replace').strip()}")
    hunks = parse_hunks(res.stdout.decode("utf-8"))
    need(bool(hunks), f"{path} is unchanged between {old_sha[:8]} and {new_sha[:8]}")
    lines = [l for h in hunks for l in h["lines"]]
    return {"path": path, "add": sum(l["t"] == "add" for l in lines),
            "del": sum(l["t"] == "del" for l in lines), "hunks": hunks}


def ref(repo: str, c: dict, pr: dict | None) -> dict:
    """Dated when the change reached the branch: a commit can be much older than the merge of its pull request."""
    return {"sha": c["sha"], "url": f"https://github.com/{repo}/commit/{c['sha']}",
            "date": pr["merged_at"] if pr else c["commit"]["committer"]["date"],
            "subject": c["commit"]["message"].split("\n")[0]}


def find(files: list[dict], a: dict) -> dict:
    need(a.get("side") in ("new", "old"), f"side must be new or old: {a}")
    key = "n" if a["side"] == "new" else "o"
    for f in files:
        for h in f["hunks"]:
            for l in h["lines"]:
                if f["path"] == a["path"] and l[key] == a["line"]:
                    need(a["side"] == "new" or l["t"] == "del", f"use side new for unchanged line {a['line']}")
                    need(l["s"].strip() == a["code"].expandtabs(4).strip(),
                         f"{a['path']}:{a['line']} is {l['s'].strip()!r}, annotation says {a['code'].strip()!r}")
                    return l
    raise Bad(f"{a['path']}:{a['line']} ({a['side']}) is not visible in the diff")


def pull(repo: str, c: dict) -> dict | None:
    """The pull request that brought the change in, or None if it was pushed without one."""
    def merged_here(p: dict) -> bool:
        return bool(p.get("merged_at")) and p["base"]["repo"]["full_name"].lower() == repo.lower()

    def on_main(p: dict) -> bool:
        """Whether it put this very commit on the main branch. The name must be exact: some projects have a master next to
        their main, and one that renamed the branch is asked with one request more."""
        return p.get("merge_commit_sha") == c["sha"] and p["base"]["ref"] == p["base"]["repo"].get("default_branch")

    try:
        listed = [p for p in gh.api(f"repos/{repo}/commits/{c['sha']}/pulls") if merged_here(p)]
    except gh.NotFound:
        listed = []
    found = None
    # GitHub puts "(#N)" at the end of a squashed commit. It goes first, because a commit copied to a release
    # branch keeps it, while GitHub only lists the release pull request for that copy. "(GH-N)" is not used:
    # a CPython backport carries the number of the pull request to the main branch, not its own.
    named = re.search(r"^(.*)\(#(\d+)\)\s*$", c["commit"]["message"].split("\n")[0])
    if named:
        try:
            p = gh.api(f"repos/{repo}/pulls/{named[2]}")
        except gh.NotFound:  # the number of an issue
            p = None
        # The number alone proves nothing: "Revert the fix (#77)" names #77 and is not it. The pull request
        # counts when it merged as this commit, when GitHub lists it for the commit, or when the commit is
        # a copy of its squashed commit and so still has its title.
        if p and merged_here(p) and (p.get("merge_commit_sha") == c["sha"]
                                     or any(q["number"] == p["number"] for q in listed)
                                     or named[1].strip() == (p.get("title") or "").strip() != ""):
            found = p
    if not found:
        found = next((p for p in listed if p.get("merge_commit_sha") == c["sha"]), listed[0] if listed else None)
    return {"number": found["number"], "url": found["html_url"], "base": found["base"]["ref"],
            "merged_at": found["merged_at"], "on_main": on_main(found)} if found else None


def branch(pr: dict) -> str:
    """The branch a pull request was merged into. Many projects renamed master to main, which is still one branch."""
    return "main" if pr["base"] == "master" else pr["base"]


def names(text: str, branch_name: str) -> bool:
    """Whether the text has the branch as a name of its own: "remained", main.py and release/main do not name main,
    and 3.1.2 does not name 3.1. A full stop that ends the sentence may follow."""
    return re.search(rf"(?<![\w./-]){re.escape(branch_name)}(?![\w/-]|\.\w)", text) is not None


def not_merged(repo: str, c: dict, pr: dict | None, two_branches: bool) -> str | None:
    """Why the project may never have accepted this commit, or None if it did.

    GitHub shows the commits of forks and of pull requests that were never merged under the address of the project too,
    so that a commit is found there proves nothing. It must be in the history of the main branch, or for a case marked
    twoBranches in that of the branch its pull request was merged into. That a pull request lists the commit is not
    enough: when it was squashed, its own commits are on no branch.
    """
    if pr and pr["on_main"]:
        return None
    branches = ["HEAD"] + ([pr["base"]] if pr and two_branches else [])

    def has_it(found: dict) -> bool:
        return found.get("status") in ("ahead", "identical")

    for name in branches:
        try:
            # A commit that is in a branch stays there, so that answer can come from the cache. One that is not may be merged
            # later. The first page also has the diff of up to 300 files, which can be megabytes. The status is on every page.
            found = gh.api(f"repos/{repo}/compare/{c['sha']}...{urllib.parse.quote(name, safe='')}", trust=has_it, per_page=1, page=2)
        except gh.NotFound:  # the branch was deleted, or the two have no commit in common
            continue
        if has_it(found):
            return None
    return (f"{c['sha']} was never merged into {' or '.join(['the main branch', *branches[1:]])} of {repo}. GitHub also shows "
            "commits of forks and of pull requests that were not merged. Use the commit that is in the history of the branch")


def moment(date: str) -> dt.datetime:
    return dt.datetime.fromisoformat(date.replace("Z", "+00:00"))


def is_hash(sha: object) -> bool:
    """Whether it is a commit hash, whole or the start of one."""
    return isinstance(sha, str) and HEX_SHA.fullmatch(sha) is not None


def names_commit(sha: str, c: dict) -> bool:
    """Whether the commit GitHub gave for this hash has it. A branch or tag can be called 20240131 or deadbeef too."""
    return c["sha"].startswith(sha.lower())


def others() -> Iterator[tuple[str, dict]]:
    """Every annotation there is and every case that was turned down, each with its place. One that cannot be read is left
    out: that is not the fault of the case that is looked at."""
    for folder in (ANNOTATIONS, ANNOTATIONS.parent / "rejected"):
        for p in sorted(folder.glob("*.json")):
            try:
                a = json.loads(p.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(a, dict):
                yield f"content/{folder.name}/{p.name}", a


def same_change(a: dict) -> str | None:
    """Why there can be no case about this commit, because there is one or there was, or None. Either hash can be cut short.
    An annotation with the same id is this one, or a copy of it that someone is working on."""
    sha = a["original"].lower()
    for place, b in others():
        turned_down = place.startswith("content/rejected/")
        if b.get("repo") != a["repo"] or not is_hash(b.get("original")) or (b.get("id") == a.get("id") and not turned_down):
            continue
        other = b["original"].lower()
        if sha.startswith(other) or other.startswith(sha):
            return (f"original {a['original']} of {a['repo']} was looked at before and turned down. {place} says why" if turned_down
                    else f"original {a['original']} of {a['repo']} already has a case: {place}")
    return None


class Read(dict):
    """An object of an annotation as it was read. `repeated` has the keys that are in it more than once: json keeps only the last
    value of each, without a word."""

    def __init__(self, *args: object, **more: object) -> None:
        super().__init__(*args, **more)
        self.repeated: list[str] = list(getattr(args[0], "repeated", [])) if args else []


def read_annotation(text: str) -> object:
    """The JSON of an annotation, in which every object knows its repeated keys. repeated_keys() tells them."""
    def read(pairs: list[tuple[str, object]]) -> Read:
        found, keys = Read(pairs), [k for k, _ in pairs]
        found.repeated = [k for k in found if keys.count(k) > 1]
        return found

    return json.loads(text, object_pairs_hook=read)


def inside(x: object, where: str = "") -> Iterator[tuple[str, object]]:
    """The value and everything in it at any depth, each with the words for its place, such as "label of entry 1 of links"."""
    yield where, x
    named = x.items() if isinstance(x, dict) else ((f"entry {n}", v) for n, v in enumerate(x, 1)) if isinstance(x, list) else ()
    for name, value in named:
        yield from inside(value, f"{name} of {where}" if where else name)


def repeated_key(key: str, where: str = "") -> str:
    return f"key {key!r} is there more than once{f' in {where}' if where else ''}"


def repeated_keys(a: dict) -> list[str]:
    """Every key that an annotation, or an object in it, has more than once. The only place that looks for them, as with
    unknown_keys()."""
    return [repeated_key(k, where) for where, x in inside(a) for k in getattr(x, "repeated", ())]


def broken_character(text: str) -> str | None:
    """The first half of a surrogate pair in the text, or None. JSON can have one, as in "\\ud83d" without its other half, but
    it is no character: a text with it cannot be written to a file."""
    try:
        text.encode("utf-8")
    except UnicodeEncodeError as err:
        return err.object[err.start]
    return None


def broken_texts(x: dict) -> list[str]:
    """Every text in an annotation or a case that cannot be written. The only place that looks for them."""
    return [f"{where} has a broken character, which cannot be written as UTF-8: {broken_character(text)!r}"
            for where, text in inside(x) if isinstance(text, str) and broken_character(text)]


def is_line(x: object) -> bool:
    """Whether it can point at a line. In Python True == 1.0 == 1, but the bundle would have what the annotation has."""
    return isinstance(x, dict) and all(isinstance(x.get(k), str) for k in ("path", "side", "code")) and type(x.get("line")) is int


def line_of(x: dict) -> tuple[str, str, int]:
    """What makes two entries of answer or near the same line."""
    return x["path"], x["side"], x["line"]


def listed_twice(x: dict, key: str) -> str:
    return f"{x['path']}:{x['line']} ({x['side']}) is listed twice in {key}"


def answer_and_near(x: dict) -> str:
    return f"{x['path']}:{x['line']} ({x['side']}) is both an answer and a near line"


def lines_of_clean(a: dict) -> list[str]:
    """What is wrong with the answer and near lines of a clean case, which can have none. The only place that looks for them, as
    with unknown_keys()."""
    if a.get("kind") != "clean":
        return []
    return [f"clean cases have no {words}" for key, words in (("answer", "answer line"), ("near", "near lines")) if a.get(key, []) != []]


def unknown_key(key: str, known: set[str], where: str = "") -> str:
    """Message for a key the builder does not know, with the one of the known keys that was probably meant, if there is one.
    Capitals do not count. A known key is close when it has the same letters in another order (qoute), or when more than four in
    five of the letters of both are the same and in the same order: difflib gives nears and near 0.89, twoBranch and twoBranches
    0.9. A wrong hint is worse than none, so lines and links, which are 0.8, are not close, and note and quote are not at 0.67."""
    by_lower = {k.lower(): k for k in sorted(known)}
    close = [k for k in by_lower if sorted(k) == sorted(key.lower())] \
        or difflib.get_close_matches(key.lower(), list(by_lower), n=1, cutoff=0.81)
    place = f" in {where}" if where else ""
    hint = f" (did you mean {by_lower[close[0]]!r}?)" if close else ""
    return f"unknown key {key!r}{place}{hint}"


def unknown_keys(a: dict) -> list[str]:
    """Every key in an annotation, or in its lines, links or diagnosis, that the builder does not know. The only place that looks
    for them: examine() refuses what is found here, and so does check_bundle.py for an annotation that is in the bundle."""
    usable = ANNOTATION_KEYS - NOT_IN_CLEAN if a.get("kind") == "clean" else ANNOTATION_KEYS
    out = [unknown_key(k, usable) for k in sorted(set(a) - ANNOTATION_KEYS)]
    if a.get("kind") == "bug":
        for key in ("answer", "near"):
            if isinstance(a.get(key), list):
                for n, x in enumerate(a[key], 1):
                    if isinstance(x, dict):
                        out += [unknown_key(k, LINE_KEYS, f"entry {n} of {key}") for k in sorted(set(x) - LINE_KEYS)]
        if isinstance(a.get("diagnosis"), dict):
            out += [unknown_key(k, DIAGNOSIS_KEYS, "diagnosis") for k in sorted(set(a["diagnosis"]) - DIAGNOSIS_KEYS)]
    if isinstance(a.get("links"), list):
        for n, link in enumerate(a["links"], 1):
            if isinstance(link, dict):
                out += [unknown_key(k, LINK_KEYS, f"entry {n} of links") for k in sorted(set(link) - LINK_KEYS)]
    return out


def on_main_now(repo: str, head: str, path: str) -> str:
    """The file as it is on the main branch."""
    try:
        return gh.raw(repo, head, path)
    except gh.NotFound as err:
        raise Bad(f"{path} is no longer on the main branch of {repo}" if not_given(err) == 404
                  else cannot_download(repo, path, err)) from err


def out_of_order(added: list[str], now: list[str]) -> str | None:
    """The first of the added lines that does not come after the ones before it in the file as it is now, or None. Other lines
    can have come between them. A short line is in so many places that it is not looked at."""
    rest = iter(now)  # `in` reads on from where the line before was found
    return next((s for s in added if len(s) > SHORT_LINE and s not in rest), None)


def lost_lines(added: list[str], text: str) -> tuple[list[str], str | None]:
    """What a clean case may not have: the added lines of a file that are not in it as it is now, and then the first of the others
    that is not in the same order there, or None. The lines are without the spaces around them. mine.py asks this too, so that it
    does not suggest a change that is refused here."""
    now = [x.expandtabs(4).strip() for x in text.split("\n")]
    return [s for s in added if s not in now], out_of_order([s for s in added if s in now], now)


class StopAtFirst:
    """How build() runs the rules in examine(): the first one that is broken ends it."""

    def check(self, rule: bool | Callable[[], bool], why: str) -> bool:
        need(rule() if callable(rule) else rule, why)
        return True

    def shaped(self, ok: bool, why: str) -> bool:
        return True

    def part(self, listed: bool = True) -> contextlib.AbstractContextManager:
        return contextlib.nullcontext()

    def note(self, text: str) -> None:
        print(text)


class ListAll:
    """How draft() runs the same rules: every one that is broken goes on a list, and the rest are still looked at."""

    def __init__(self, errors: list[str]) -> None:
        self.errors = errors

    def check(self, rule: bool | Callable[[], bool], why: str) -> bool:
        """A rule that cannot be looked at, because the field is missing or of another sort, is broken too."""
        try:
            ok = bool(rule() if callable(rule) else rule)
        except (AttributeError, KeyError, IndexError, TypeError):
            ok = False
        return self.shaped(ok, why)

    def shaped(self, ok: bool, why: str) -> bool:
        """Not a rule of its own: a clearer word for a field that is not filled in yet, on which build() fails in its own way."""
        if not ok:
            self.errors.append(why)
        return ok

    @contextlib.contextmanager
    def part(self, listed: bool = True) -> Iterator[None]:
        """What goes wrong in here ends this part only."""
        try:
            yield
        except (Bad, AttributeError, KeyError, TypeError, gh.NotFound) as err:
            if listed:
                self.errors.append(str(err) if isinstance(err, Bad) else f"{type(err).__name__}: {err}")

    def note(self, text: str) -> None:
        pass


class Unfinished(Read):
    """A draft: a field that is not there yet reads as None."""

    def __missing__(self, key: str) -> None:
        return None


def build(a: dict, held: tuple[str, dt.datetime] | None = None) -> dict:
    """The case an annotation makes. A clean case is checked against the main branch as it is now, unless `held`
    names a commit of that branch and the moment to check it at: then the answer does not depend on the day."""
    return examine(a, StopAtFirst(), held)


def draft(a: dict, fallback_id: str, errors: list[str]) -> dict | None:
    """Build a diff preview and collect every failed check for a draft annotation."""
    case = examine(Unfinished(a), ListAll(errors))
    if not case or not case["files"]:
        return None
    if not (isinstance(case["id"], str) and case["id"]):
        case["id"] = fallback_id
    if not (isinstance(case["prompt"], str) and case["prompt"].strip()):
        case["prompt"] = "(no prompt yet)"
    case.setdefault("outcome", {})
    return case


def examine(a: dict, run: StopAtFirst | ListAll, held: tuple[str, dt.datetime] | None = None) -> dict | None:
    """Every rule for an annotation, written once for build() and draft(). Add a rule here, with run.check(), and a way to
    break it in tools/tests/test_build_agree.py. A helper that can raise Bad, as find() and diff_file() do with need(), must be
    called inside run.part(): called bare, it ends a draft at its first fault, with no list and no diff, and no test sees it.
    What is wrong with one entry of a list says which entry, counted from 1, or names its path and line.
    Only a draft can come back as None, or without its answer and outcome."""
    def links() -> None:
        listed = a.get("links", [])
        if run.check(isinstance(listed, list), "links must be a list"):
            for n, link in enumerate(listed, 1):
                # A list of the two names has the same set of them as an object with the two keys.
                if not run.check(isinstance(link, dict), f"entry {n} of links must be an object with a label and a url: {link}"):
                    continue
                run.check(isinstance(link.get("label"), str) and bool(link["label"].strip()),
                          f"the label of entry {n} of links must be a text that is not empty: {link}")
                run.check(isinstance(link.get("url"), str) and link["url"].startswith("https://"),
                          f"bad url in entry {n} of links, must start with https://: {link}")

    for why in repeated_keys(a):
        run.check(False, why)
    for why in unknown_keys({k: v for k, v in a.items() if k != "rejected"}):
        run.check(False, why)
    # The texts that go into the bundle as they are. Every other one must be a word from a list, a hash, or the same as a text
    # from GitHub, and is refused by the rule for that.
    for why in broken_texts({k: a[k] for k in ("id", *LIMITS, "quote", "diagnosis", "links") if k in a}):
        run.check(False, why)
    repo_ok = (run.check(isinstance(a.get("repo"), str) and bool(a["repo"].strip()), "repo is missing")
               and run.check(a["repo"] in REPOS, f"{a['repo']} is not on the permissive licence list"))
    repo = a.get("repo")
    kind = a.get("kind")
    run.check(kind in ("bug", "clean"), "kind must be bug or clean")
    for field, limit in LIMITS.items():
        if run.check(isinstance(a.get(field), str) and bool(a[field].strip()), f"{field} is missing"):
            run.check(len(a[field]) <= limit, f"{field} is {len(a[field])} chars, limit {limit}")
            run.check("\u2014" not in a[field], f"{field} has an em dash")
            run.check(kind != "clean" or not ABOUT_NOW.search(a[field]),
                      f"{field} of a clean case says what is true now, and can only say what was when it was checked")
    days_told = re.findall(r"([0-9]+) days", a["happened"]) if isinstance(a.get("happened"), str) else []
    run.check(kind != "clean" or not days_told, f"happened of a clean case gives a number of days, and the game shows none: {days_told}")
    # In Python True == 1, so a plain "in" would take true for a number.
    run.check(type(a.get("difficulty")) is int and a["difficulty"] in (1, 2, 3), "difficulty must be 1, 2 or 3")
    since = a.get("since", 1)
    run.check(isinstance(since, int) and not isinstance(since, bool) and since >= 1, "since must be an integer >= 1")
    named = (run.shaped(isinstance(a.get("original"), str) and bool(a["original"].strip()), "original is missing")
             and run.check(is_hash(a.get("original")), f"original must be a commit hash: {a.get('original')!r}"))
    # A fix that is not a commit hash is never fetched, but the change of a draft is still shown: finding the fix is
    # often the last thing a curator does. A clean case has no fix, and nothing reads the field.
    fix_named = kind == "clean" or (
        run.shaped(a.get("fix") not in (None, ""), "fix is missing")
        and run.check(is_hash(a.get("fix")), f"fix must be a commit hash: {a.get('fix')!r}"))
    if kind == "clean":
        run.check(a.get("category") is None, "clean cases have no category")
    elif kind == "bug":
        run.check(isinstance(a.get("category"), str) and a["category"] in CATEGORIES,
                  f"category must be one of {sorted(CATEGORIES)}")
        run.check(isinstance(a.get("outcome"), str) and a["outcome"] in ("revert", "hotfix"),
                  "outcome must be revert or hotfix")
    quoted = kind != "bug" or run.check(isinstance(a.get("quote"), str) and bool(a["quote"].strip()), "quote is missing")
    if kind == "bug":
        d = a.get("diagnosis")
        if run.check(isinstance(d, dict), "diagnosis is missing" if d is None else f"diagnosis must be an object: {d!r}"):
            run.check(isinstance(d.get("question"), str) and bool(d["question"].strip()), "diagnosis needs a question")
            # A text has a length and letters too, so without this "abc" would be three options.
            options_ok = run.check(
                isinstance(d.get("options"), list) and all(isinstance(x, str) for x in d["options"]),
                f"diagnosis needs a list of three options, each a text: {d.get('options')!r}")
            if options_ok:
                options = [x.strip() for x in d["options"]]
                run.check(all(options), "diagnosis has an empty option")
                run.check(len(set(options)) == len(options), f"diagnosis has a repeated option: {d['options']}")
                if run.check(len(d["options"]) == 3 and type(d.get("correct")) is int and d["correct"] in (0, 1, 2),
                             "diagnosis needs three options and a correct index"):
                    run.check(all(len(x) <= 150 for x in d["options"]), "diagnosis options are limited to 150 chars")
                    lengths = [len(x) for x in d["options"]]
                    run.check(lengths[d["correct"]] <= 1.5 * sorted(lengths)[1],
                              "correct option is much longer than the others, which gives it away")
    # A text or an object also has a length and can be gone through, so each list is asked to be one.
    show_ok = run.check(isinstance(a.get("show"), list) and bool(a["show"]), "show must name at least one file")
    show_paths_ok = show_ok
    for n, p in enumerate(a["show"] if show_ok else [], 1):
        if not run.check(isinstance(p, str) and bool(p.strip()), f"show must name file paths, and entry {n} is {p!r}"):
            show_paths_ok = False
    if show_paths_ok:
        twice = sorted({p for p in a["show"] if a["show"].count(p) > 1})
        run.check(not twice, f"show names a file twice: {twice}")
    near = a.get("near", [])
    counted = {} if kind != "bug" else {
        "answer": run.check(isinstance(a.get("answer"), list) and 1 <= len(a["answer"]) <= 4, "a bug needs one to four answer lines"),
        "near": run.check(isinstance(near, list) and len(near) <= 8, "a bug has at most eight near lines"),
    }
    if kind == "clean":
        for why in lines_of_clean(a):
            run.check(False, why)
    lines: dict[str, list[dict]] = {"answer": [], "near": []}
    for key in lines:
        seen: set[tuple[str, str, int]] = set()
        for n, x in enumerate(a.get(key, []) if counted.get(key) else [], 1):
            if run.check(is_line(x), f"entry {n} of {key} needs a path, a side and code, each a text, and a line that is a whole number: {x}") \
                    and run.check(x["side"] in ("new", "old"), f"side must be new or old in entry {n} of {key}: {x}"):
                if run.check(line_of(x) not in seen, listed_twice(x, key)):
                    seen.add(line_of(x))
                    lines[key].append(x)
    answers = [line_of(x) for x in lines["answer"]]
    for x in lines["near"]:
        run.check(line_of(x) not in answers, answer_and_near(x))
    links()
    orig = None
    taken = same_change(a) if repo_ok and named else None
    # A file in content/rejected/ has this key, and is told that its case was turned down. Anywhere else nobody reads it.
    run.check("rejected" not in a or (taken is not None and "content/rejected/" in taken), unknown_key("rejected", ANNOTATION_KEYS))
    if repo_ok and named:
        run.check(taken is None, taken)
        missing = no_licence_file(repo)
        run.check(missing is None, missing)
        with run.part():
            orig = gh.commit(repo, a["original"])
    if orig is None:
        return None
    run.check(names_commit(a["original"], orig), f"original must be a commit hash: {a['original']!r} is the name of a branch or tag")
    one_parent = run.check(len(orig["parents"]) == 1, "original must have one parent")
    src = [f["filename"] for f in orig["files"] if is_source(f["filename"])]
    shown: list[str] = []
    if show_ok:
        if show_paths_ok:
            unusable = [p for p in a["show"] if p not in src]
            run.check(not unusable, f"show must be a subset of {src}, and names {unusable}")
        shown = list(dict.fromkeys(p for p in a["show"] if isinstance(p, str) and p in src))
    # A draft that does not say what to show yet is shown with all its source files.
    paths = (shown or src) if one_parent else []
    files: list[dict] = []
    for p in paths:
        with run.part(listed=p in shown):
            files.append(diff_file(repo, orig["parents"][0]["sha"], orig["sha"], p))
    # Say so when real source files are left out, so the player is not misled.
    hidden = len(orig["files"]) - len(files)
    left_out = sorted(set(src) - set(paths))
    if left_out:
        run.note(f"  note {a['id']}: source files not shown: {left_out}")
    title = re.sub(r"\s*\(#\d+\)\s*$", "", orig["commit"]["message"].split("\n")[0])
    run.check(bool(title.strip()), "original has no title: the first line of its message is empty or only a number")
    pr = pull(repo, orig)
    stray = not_merged(repo, orig, pr, a.get("twoBranches") is True)
    run.check(stray is None, f"original {stray}")
    for why in broken_texts({"the title": title, "the pull request": pr}):
        run.check(False, f"original: {why}")
    case = {
        "id": a.get("id"), "kind": kind, "since": since, "repo": repo, "license": REPOS[repo],
        "title": title,
        "pr": {k: pr[k] for k in ("number", "url", "base")} if pr else None, "original": ref(repo, orig, pr),
        "files": files, "hiddenFiles": hidden, "prompt": a.get("prompt"), "hint": a.get("hint"),
        "category": a.get("category"), "difficulty": a.get("difficulty"), "answer": [], "near": [],
        "diagnosis": None, "happened": a.get("happened"), "why": a.get("why"), "lesson": a.get("lesson"),
        "links": a.get("links", []),
    }
    start = moment(case["original"]["date"])
    if kind == "clean":
        head = None
        if files:
            with run.part():
                head = held[0] if held else gh.head(repo)
                for f in files:
                    added = [l["s"].strip() for h in f["hunks"] for l in h["lines"] if l["t"] == "add"]
                    gone, moved = lost_lines(added, on_main_now(repo, head, f["path"]))
                    for s in gone:
                        run.check(False, f"no longer on the main branch: {s!r}")
                    run.check(moved is None, f"no longer on the main branch in the same order: {moved!r} does not come after the "
                              f"added lines above it in {f['path']}")
        checked = held[1] if held else dt.datetime.now(dt.timezone.utc)
        years = (checked - start).days / 365.25
        run.check(years >= 2, "clean cases must have survived two years")
        case["outcome"] = {"type": "held", "checked": checked.date().isoformat(), "headSha": head}
        return case
    if kind != "bug":
        return case
    for key in ("answer", "near"):
        for x in lines[key] if files else []:
            with run.part():
                find(files, x)
                case[key].append({"path": x["path"], "side": x["side"], "line": x["line"]})
    case["diagnosis"] = a.get("diagnosis")
    fix = None
    if fix_named:
        with run.part():
            fix = gh.commit(repo, a["fix"])
    if fix is not None:
        run.check(names_commit(a["fix"], fix), f"fix must be a commit hash: {a['fix']!r} is the name of a branch or tag")
        msg = re.sub(r"\s+", " ", fix["commit"]["message"])
        if quoted and not broken_character(a["quote"]):
            a = type(a)(a, quote=re.sub(r"\s+", " ", a["quote"]).strip())
            run.check(len(a["quote"]) >= 15 and a["quote"] in msg, "quote is not in the fix commit message")
        fix_parent = fix["parents"][0]["sha"] if run.check(len(fix["parents"]) == 1, "fix must have one parent") else None
        fix_src = [f["filename"] for f in fix["files"] if is_source(f["filename"])]
        fix_shown = [p for p in fix_src if p in paths] or fix_src
        run.check(bool(fix_shown), "fix touches no source file")
        fix_pr = pull(repo, fix)
        stray = not_merged(repo, fix, fix_pr, a.get("twoBranches") is True)
        run.check(stray is None, f"fix {stray}")
        if pr and fix_pr and branch(pr) != branch(fix_pr):
            run.check(lambda: a.get("twoBranches") is True and all(names(a["happened"], p["base"]) for p in (pr, fix_pr)),
                      f"the change was merged into {pr['base']} and the fix into {fix_pr['base']}, so the days between them are not "
                      'how long either branch had the bug. Use commits of one branch, or set "twoBranches": true and name both '
                      "branches in happened")
        fixed = ref(repo, fix, fix_pr)
        run.check(bool(fixed["subject"].strip()), "fix has no title: the first line of its message is empty")
        for why in broken_texts({"the title": fixed["subject"]}):
            run.check(False, f"fix: {why}")
        end = moment(fixed["date"])
        run.check(end >= start, "fix is older than the original")
        days = (end - start).days
        run.check(all(int(told) == days for told in days_told),
                  f"happened gives another number of days than the {days} between the change and its fix: {days_told}")
        case["outcome"] = {"type": a.get("outcome"), "fix": fixed, "daysLive": days,
                           "quote": a.get("quote"), "files": []}
        for p in fix_shown if fix_parent else []:
            with run.part():
                case["outcome"]["files"].append(diff_file(repo, fix_parent, fix["sha"], p))
    return case


def changed_between(repo: str, old_sha: str, new_sha: str, path: str) -> list[dict]:
    """The changed lines of a file between two commits and those around them, or none if it is the same in both."""
    old, new = (gh.raw(repo, sha, path).replace("\r\n", "\n") for sha in (old_sha, new_sha))
    return [] if old == new else [l for h in diff_file(repo, old_sha, new_sha, path)["hunks"] for l in h["lines"]]


def follow(shown: list[dict], was: list[str], now: list[str]) -> tuple[set[int], list[str]]:
    """Where the shown lines of a file are in a later version of it, and the texts of those that cannot be followed with
    certainty. Code can have been moved or indented since, so a line is known by its text and its neighbours, and not by a
    diff, which calls a moved line removed. Both versions are without the spaces around their lines.

    A line whose text is there once in both is that line, and so is a line next to it with the text it had next to it before.
    But where the lines above and below do not agree on that, or two lines would be at one place, it is a copy of the text.
    Any other line is looked for between the nearest two that were found. All that is there now counts as shown, because it can
    have taken the place of the line."""
    before, after, number = Counter(was), Counter(now), {text: n for n, text in enumerate(now, 1)}
    once = {o: number[text] for o, text in enumerate(was, 1) if text and before[text] == 1 == after[text]}
    down, up = dict(once), dict(once)
    for way, step in ((down, 1), (up, -1)):
        for o in range(1, len(was) + 1)[::step]:
            n = way.get(o - step, -len(now)) + step
            if o not in way and 0 < n <= len(now) and now[n - 1] == was[o - 1]:
                way[o] = n
    at = {o: n for o, n in (down | up).items() if down.get(o, n) == n}
    taken = Counter(at.values())
    at = {o: n for o, n in at.items() if taken[n] == 1}
    at[0], at[len(was) + 1] = 0, len(now) + 1
    here, lost = set(), []

    def found(o: int, step: int) -> int:
        while o not in at:
            o += step
        return o

    for l in shown:
        o = l["n"]
        if o in at:
            here.add(at[o])
            continue
        text, a, b = was[o - 1], found(o, -1), found(o, 1)
        # A line around the change that is there less often than before was changed or removed, and not moved. Only its place
        # counts then, which is hard to tell next to a block that was moved: look on both sides of it, and further out.
        gone = l["t"] == "ctx" and after[text] < before[text]
        if gone:
            here |= {at[a] + o - a, at[b] + o - b}
            while at[a] >= at[b]:
                a, b = found(a - 1, -1), found(b + 1, 1)
        here |= set(range(at[a], at[b] + 1))
        # A short line around the change, such as "else:", is taken to be between its neighbours still. An added line is not:
        # it is what the case is about.
        short = l["t"] == "ctx" and len(text) <= SHORT_LINE
        between = at[a] < at[b] and (short or now[at[a]:at[b] - 1].count(text) >= was[a:b - 1].count(text))
        if text and not gone and not between:
            lost.append(text)
    return here, lost


def changed_what_is_shown(repo: str, sha: str, f: dict, c: dict) -> bool:
    """Whether a later commit changed a line that the case shows of this file, or put one next to it. The lines are first
    looked up in the file as it was right before that commit. Raises Bad when it cannot be told."""
    parent, path = c["parents"][0]["sha"], f["path"]
    was, now = ([x.expandtabs(4).strip() for x in gh.raw(repo, at, path).split("\n")] for at in (sha, parent))
    here, lost = follow([l for h in f["hunks"] for l in h["lines"] if l["n"]], was, now)
    last = 0  # the line of the old file that was read last
    for l in changed_between(repo, parent, c["sha"], path):
        last = l["o"] or last
        if l["t"] != "ctx" and (last in here or (l["t"] == "add" and last + 1 in here)):
            return True
    need(not lost, f"{path} has lines that cannot be followed: {lost}")
    return False


def later_fixes(a: dict, case: dict) -> tuple[list[str], int, int]:
    """The commits since the one of a clean case whose title says that they repair something and that changed what the case
    shows, or may have, for a curator to read. Then how many commits with such a title changed its files, and how many commits did at all.
    This is no rule: such a commit can be about something else, and a repair can have a title that does not say so. The API is
    asked for the lists of commits and nothing more: files come from another address, and do not count for its limit."""
    repo, sha = case["repo"], case["original"]["sha"]
    # From when it was made, and not merged: a later commit of the same pull request can have repaired it before the merge.
    since = gh.commit(repo, a["original"])["commit"]["committer"]["date"]
    seen: set[str] = set()
    repairs: set[str] = set()
    found: dict[str, tuple[str, str]] = {}
    for f in case["files"]:
        page = 0
        while True:
            page += 1
            # Back from the commit the case was checked against, so that the list does not move while it is read.
            commits = gh.api(f"repos/{repo}/commits", sha=case["outcome"]["headSha"], path=f["path"], since=since, per_page=100, page=page)
            for c in commits:
                title, date, note = c["commit"]["message"].split("\n")[0], c["commit"]["committer"]["date"], ""
                if c["sha"] == sha:
                    continue
                seen.add(c["sha"])
                if c["sha"] in found or not SAYS_FIX.search(title):
                    continue
                repairs.add(c["sha"])
                try:
                    if not changed_what_is_shown(repo, sha, f, c):
                        continue
                # The lines of the case cannot be followed until then, or the commit added or took away the whole file, for example.
                except (Bad, gh.NotFound, UnicodeDecodeError, IndexError):
                    note = f"\n              {f['path']} could not be compared, so look whether this is about the same lines"
                found[c["sha"]] = date, f"{date[:10]}  {title}\n              https://github.com/{repo}/commit/{c['sha']}{note}"
            if len(commits) < 100:
                break
    return [text for _, text in sorted(found.values())], len(repairs), len(seen)


def tell_later_fixes(a: dict, case: dict) -> None:
    found, repairs, total = later_fixes(a, case)
    print(f"\n== {case['id']}  {case['repo']}  {case['title']}\nLater commits to the files shown: {total}. With fix, revert, regression, "
          f"bug or CVE in the title: {repairs}. Of those, that changed something the case shows, or may have: {len(found)}{'. Read them:' if found else ''}")
    for text in found:
        print(f"  {text}")


def show(case: dict, blind: bool = False) -> None:
    print(f"\n== {case['id']}  {case['repo']}  {case['title']}")
    sides = [("CHANGE", case["files"])]
    if blind:
        print(f"{case['prompt']}\n({case['hiddenFiles']} other files, such as tests, are not shown)")
    else:
        print(case["original"]["url"])
        sides.append(("FIX", case["outcome"].get("files", [])))
    for label, files in sides:
        for f in files:
            print(f"--- {label} {f['path']} +{f['add']} -{f['del']}")
            for h in f["hunks"]:
                print(f"@@ {h['scope']}")
                for l in h["lines"]:
                    print(f"{l['o'] or '':>6} {l['n'] or '':>6} {dict(ctx=' ', add='+', **{'del': '-'})[l['t']]} {l['s']}")


def text_at(repo: str, sha: str, path: str, use_cache: bool = True) -> str | None:
    """A licence or notice file with plain line endings, or None if there was no such file. One that is there but blocked is
    refused. The game shows it word for word, so its encoding is not guessed."""
    try:
        return gh.raw(repo, sha, path, use_cache=use_cache).replace("\r\n", "\n")
    except UnicodeDecodeError as err:
        raise Bad(f"{path} of {repo} is not UTF-8 text (byte 0x{err.object[err.start]:02x} at position {err.start}), and the tools do not "
                  f"guess how to read it. {NOT_THIS_PROJECT}") from err
    except gh.NotFound as err:
        if not_given(err) == 404:
            return None
        raise Bad(f"{cannot_download(repo, path, err)}. {NOT_THIS_PROJECT}") from err


def notice_at(repo: str, sha: str, use_cache: bool = True) -> str | None:
    texts = (text_at(repo, sha, name, use_cache) for name in NOTICES)
    return next((t for t in texts if t is not None), None)


def licence_file(repo: str, use_cache: bool = False) -> dict:
    """What GitHub names as the licence of the project: its `path` and its `html_url`. Not from the cache: the file can have
    been moved, or the branch in its address renamed, since the last build. That it had none is never taken from the cache."""
    try:
        return gh.api(f"repos/{repo}/license", use_cache=use_cache, trust=lambda found: True)
    except gh.NotFound as err:
        raise Bad(f"GitHub does not have a licence file for {repo}, or does not show it, and the game may not show code without its "
                  f"licence. {NOT_THIS_PROJECT}") from err


def licensed() -> set[str]:
    """The projects with a licence in the bundle as it is."""
    try:
        return set(json.loads((ROOT / "content" / "licenses.json").read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return set()


def no_licence_file(repo: str) -> str | None:
    """Why a case of this project cannot be in the game, or None if there is a licence to put next to it. GitHub is only asked
    about a project that has none in the bundle yet, so checking the cases that are in it costs no request more. A full build
    asks about all of them after this, in licences()."""
    if repo in licensed():
        return None
    try:
        licence_file(repo, use_cache=True)
    except Bad as err:
        return str(err)
    return None


def licence(repo: str, file: dict) -> dict:
    try:
        sha = gh.head(repo)
    except gh.NotFound as err:
        raise Bad(f"GitHub does not give the newest commit of {repo}, so its licence file {file['path']} cannot be downloaded. "
                  f"{NOT_THIS_PROJECT}") from err
    text = text_at(repo, sha, file["path"])
    need(text is not None, f"GitHub names {file['path']} as the licence file of {repo}, but it cannot be downloaded: it is not in "
         f"the newest commit, {sha}. {NOT_THIS_PROJECT}")
    return {
        "spdx": REPOS[repo],
        "url": file["html_url"],
        "text": text,
        "notice": notice_at(repo, sha),
    }


def licences(repos: list[str]) -> dict:
    return {repo: licence(repo, licence_file(repo)) for repo in sorted(set(repos))}


def split(cases: list[dict]) -> list[str]:
    """Bug and clean counts for each thing a player could learn to read as a sign of a bug."""
    signs = {
        "repo": lambda c: c["repo"],
        "source (hidden until reviewed)": lambda c: "pull request" if c["pr"] else "commit only",
        "base branch (hidden until reviewed)": lambda c: c["pr"]["base"] if c["pr"] else "none",
        "difficulty badge": lambda c: str(c["difficulty"]),
        "files shown": lambda c: str(len(c["files"])),
        "files not shown": lambda c: str(c["hiddenFiles"]),
    }
    out = []
    for name, value_of in signs.items():
        counts: dict[str, list[int]] = {}
        for c in cases:
            counts.setdefault(value_of(c), [0, 0])[c["kind"] == "clean"] += 1
        out += ["", f"{name:<40} bug clean"]
        for value, (bug, clean) in sorted(counts.items(), key=lambda x: (-sum(x[1]), x[0])):
            total = bug + clean
            flag = f"  ONE-SIDED: {max(bug, clean) / total:.0%} {'bug' if bug > clean else 'clean'}" \
                if total >= 4 and max(bug, clean) / total > 0.85 else ""
            out.append(f"  {value:<38} {bug:>3} {clean:>5}{flag}")
    return out


def current_season() -> int:
    """The newest season that counts as dealt: the one any player is in, or will be in SEASON_MARGIN_DAYS days, worked out
    as in lib/game/daily.ts. A new case needs a later one."""
    source = (ROOT / "lib" / "game" / "daily.ts").read_text(encoding="utf-8")
    launch = re.search(r"LAUNCH_DAY = '(\d{4}-\d\d-\d\d)'", source)
    length = re.search(r"SEASON_DAYS = (\d+)", source)
    need(launch and length, "LAUNCH_DAY or SEASON_DAYS not found in lib/game/daily.ts")
    # A day starts first at UTC+14. Players there are dealt a new season while the build machine
    # may still be on the day before, so the season is taken from their date.
    earliest = dt.datetime.now(dt.timezone(dt.timedelta(hours=14))).date()
    days = (earliest - dt.date.fromisoformat(launch[1])).days + SEASON_MARGIN_DAYS
    return days // int(length[1]) + 1


def retired(old: dict, cases: list[dict]) -> list[dict]:
    """What players' saves still need about cases that were in the last bundle and are not in this one."""
    facts = {c["id"]: c for c in old.get("retired", [])}
    for c in old["cases"]:
        facts[c["id"]] = {**{k: c[k] for k in ("id", "repo", "kind", "category", "difficulty")},
                          "daysLive": c["outcome"].get("daysLive")}
    active = {c["id"] for c in cases}
    return [c for i, c in sorted(facts.items()) if i not in active]


def dealt_otherwise(old: list[dict], new: list[dict], season: int, only: bool = False) -> list[str]:
    """Which of these cases would change shifts that players may already have, up to this season, and why. A case built by
    --only may not go to another season at all, and `new` then has only the cases that were built. lib/game/daily.ts deals
    a season, also one that is over, from the id, `since`, `kind` and `difficulty` of the cases in the bundle. The ones in
    `retired` are never dealt: they are there for the saves of players who reviewed them."""
    before = {c["id"]: c for c in old}
    out = []
    for c in new:
        was = before.get(c["id"])
        if was is None:
            if c["since"] <= season:
                out.append(f'{c["id"]} is new and would join a season already dealt. Give it "since": {season + 1} or later')
            continue
        for key in ("since", "kind", "difficulty"):
            have = was.get(key, 1) if key == "since" else was[key]
            if have == c[key]:
                continue
            if min(c["since"], was.get("since", 1)) <= season:
                out.append(f"{c['id']} had {key} {have} and now has {c[key]}, which decides when it is dealt. That changes shifts "
                           "players may already have. Put it back, or ask in an issue")
            elif only and key == "since":
                out.append(f"{c['id']} had {key} {have} and now has {c[key]}, which decides when it is dealt. "
                           "Ask in an issue first. If it must change, build everything: python tools/build_cases.py")
    built = {c["id"] for c in new}
    for c in old if not only else []:
        if c["id"] not in built and c.get("since", 1) <= season:
            out.append(f"{c['id']} is in the bundle and would be taken out, which changes shifts players may already have "
                       "(or, if it is the case of the tutorial, leaves the tutorial without its case). "
                       f"Retiring it does the same. Put content/annotations/{c['id']}.json back, or correct it if it was rejected. "
                       f'Only a case with "since": {season + 1} or later can be taken out now. If this one has to go, ask in an issue')
    return out


def write_all(texts: dict[Path, str]) -> None:
    """Write these files, or none of them: whatever fails, each is as it was. The new texts are first written next to the files,
    with a copy of the old ones, so that all that is left is to give files another name. If that fails for the second one,
    because it is open in another program for example, the first is put back."""
    new, old = ({p: p.with_name(p.name + end) for p in texts} for end in (".new", ".old"))
    there = [p for p in texts if p.exists()]
    try:
        for p, text in texts.items():
            new[p].write_text(text, encoding="utf-8")
        for p in there:
            # Only the text. A copy that took over the read-only mark of its file could not be deleted or written again on
            # Windows, and would stop every build after this one.
            shutil.copyfile(p, old[p])
        try:
            for p in texts:
                os.replace(new[p], p)
        except BaseException:
            for p in texts:
                if new[p].exists():  # it did not take the place of the file
                    continue
                try:
                    if p in there:
                        os.replace(old[p], p)
                    else:
                        p.unlink()
                except OSError as err:
                    raise CannotWrite(f"content/{p.name} is new, the file that goes with it is not, and it cannot be put back ({err}). "
                                      f"What it was is in content/{old.pop(p).name}, or take it from the newest master.") from err
            raise
    except (OSError, UnicodeEncodeError) as err:
        raise CannotWrite(f"{' and '.join(f'content/{p.name}' for p in texts)} cannot be written ({err}). Nothing was written.") from err
    finally:
        for p in (*new.values(), *old.values()):
            with contextlib.suppress(OSError):
                p.unlink(missing_ok=True)


def replace_only(good: list[dict]) -> int:
    """Write the bundle with these cases in it and every other case as it was. The other annotations are read, to see
    that the result is what they make, but their projects are not asked for anything."""
    # Here, because check_bundle imports this module.
    import check_bundle
    path, licence_path = ROOT / "content" / "cases.json", ROOT / "content" / "licenses.json"
    try:
        old, texts = (json.loads(p.read_text(encoding="utf-8")) for p in (path, licence_path))
    except (OSError, ValueError) as err:
        print(f"NOT WRITTEN: --only needs the two files as they are on master, and one cannot be read ({err}). "
              f"Take content/{path.name} and content/{licence_path.name} from the newest master, and run this again.")
        return 1
    ids = {c["id"] for c in good}
    # The order of a full build, which reads the annotations by file name.
    cases = sorted([*(c for c in old["cases"] if c["id"] not in ids), *good], key=lambda c: f"{c['id']}.json")
    bundle = {"builtAt": dt.date.today().isoformat(), "cases": cases, "retired": retired(old, cases)}
    problems = dealt_otherwise(old["cases"], good, current_season(), only=True)
    problems += check_bundle.offline(bundle, check_bundle.read_annotations(ANNOTATIONS))[0]
    if not problems:
        repos = {c["repo"] for c in cases}
        try:
            added = licences(sorted(repos - set(texts)))
        except Bad as err:
            print(f"NOT WRITTEN: {err}")
            return 1
        kept = {r: t for r, t in texts.items() if r in repos}
        new_texts = dict(sorted({**kept, **added}.items()))
        problems = check_bundle.licence_problems(new_texts, bundle)
    if problems:
        not_written(problems)
        print("If you changed the annotation of another case too, name it as well: --only ID ID")
        return 1
    files = {path: json.dumps(bundle, indent=1, ensure_ascii=False)}
    # The text and not the values: two objects with the same keys in another order are equal in Python.
    written = json.dumps(new_texts, indent=1, ensure_ascii=False)
    if licence_path.read_text(encoding="utf-8") != written:
        files[licence_path] = written
    write_all(files)
    print(f"wrote content/cases.json: {len(good)} of {len(cases)} cases built again, the others are as they were")
    if licence_path in files:
        print("wrote content/licenses.json, because the list of projects or their order changed")
    return 0


def not_written(problems: list[str]) -> None:
    print("\n".join(["NOT WRITTEN: the bundle would not be right:", *(f"  - {p}" for p in problems)]))


def id_problem(a: dict, name: str, used: set[str]) -> str | None:
    """What is wrong with the id of the annotation in the file with this name, or None."""
    if "id" in getattr(a, "repeated", ()):
        return repeated_key("id")
    if not isinstance(a.get("id"), str) or not a["id"].strip():
        return "id is missing"
    if broken_character(a["id"]):  # in the words of examine(), which finds it too: a draft lists it once
        return broken_texts({"id": a["id"]})[0]
    if a["id"] != name:
        return "id must match the file name"
    return "duplicate id" if a["id"] in used else None


def main() -> int:
    args = sys.argv[1:]
    reshuffle = "--reshuffle" in args
    args = [a for a in args if a != "--reshuffle"]
    # A broken character is shown as \ud83d, also in the text of a draft that is refused for it.
    sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    mode = args.pop(0) if args and args[0].startswith("--") else "--all"
    if mode == "--only":
        args = [a for a in args if a != "--only"]
    if mode not in ("--all", "--only", "--skip-bad", "--check", "--show", "--blind", "--later-fixes", "--split") \
            or (mode == "--only" and (reshuffle or not args or any(a.startswith("-") for a in args))):
        print(__doc__)
        return 2
    if mode == "--only":
        named = [a for a in args if not re.fullmatch(r"[A-Za-z0-9_-]+", a)]
        if named:
            print(f"--only takes the id of a case, which is the name of its file without .json. This is not one: {', '.join(named)}")
            return 2
        args = [str(ANNOTATIONS / f"{a}.json") for a in dict.fromkeys(args)]
    if mode == "--split":
        print("\n".join(split(json.loads((ROOT / "content" / "cases.json").read_text(encoding="utf-8"))["cases"])))
        return 0
    paths = [Path(p) for p in args] or sorted(ANNOTATIONS.glob("*.json"))
    good, bad, ids = [], 0, set()
    try:
        for p in paths:
            try:
                need(p.is_file(), "there is no such file")
                try:
                    text = p.read_text(encoding="utf-8")
                except OSError as err:
                    raise Bad(f"the file cannot be read: {err.strerror}") from err
                a = read_annotation(text)
                need(isinstance(a, dict), "annotation must be a JSON object")
                if mode == "--later-fixes" and a.get("kind") == "bug":
                    if args:
                        print(f"{p.name} is a bug case, and only clean cases are looked at")
                    continue
                wrong_id = id_problem(a, p.stem, ids)
                if mode in ("--show", "--blind"):
                    valid_refs = (
                        isinstance(a.get("repo"), str) and a["repo"] in REPOS
                        and isinstance(a.get("original"), str) and bool(HEX_SHA.fullmatch(a["original"]))
                        and (a.get("kind") == "clean"
                             or (isinstance(a.get("fix"), str) and bool(HEX_SHA.fullmatch(a["fix"]))))
                    )
                    first_err = None
                    if wrong_id is None and valid_refs:
                        try:
                            case = build(a)
                        except (Bad, AttributeError, KeyError, IndexError, TypeError, ValueError, gh.NotFound) as err:
                            first_err = err
                        else:
                            ids.add(a["id"])
                            good.append(case)
                            show(case, blind=mode == "--blind")
                            continue
                    errors: list[str] = [wrong_id] if wrong_id else []
                    if not wrong_id:
                        ids.add(a["id"])
                    case = draft(a, p.stem, errors)
                    errors = list(dict.fromkeys(errors))  # an id that is there twice is found by both
                    if not errors and first_err is not None:
                        errors.append(f"{type(first_err).__name__}: {first_err}")
                    if case is not None:
                        show(case, blind=mode == "--blind")
                    bad += 1
                    if mode == "--blind":
                        n = len(errors) or 1
                        print(f"REJECTED {p.name}: {n} {'check' if n == 1 else 'checks'} failed (run --show or --check to see them)")
                    else:
                        print(f"REJECTED {p.name}:")
                        for why in errors:
                            print(f"  - {why}")
                else:
                    need(wrong_id is None, wrong_id)
                    ids.add(a["id"])
                    case = build(a)
                    good.append(case)
                    if mode == "--later-fixes":
                        tell_later_fixes(a, case)
            except (Bad, AttributeError, KeyError, IndexError, TypeError, ValueError, gh.NotFound) as err:
                bad += 1
                print(f"REJECTED {p.name}: {type(err).__name__}: {err}")
        print(f"{len(good)} ok, {bad} rejected")
        if mode == "--only" and not bad:
            return replace_only(good)
        if not args and (mode == "--skip-bad" or (mode == "--all" and not bad)):
            path = ROOT / "content" / "cases.json"
            old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"cases": []}
            changed = dealt_otherwise(old["cases"], good, current_season())
            if changed and not reshuffle:
                print("\n".join(["NOT WRITTEN: this would change shifts already dealt:", *(f"  - {c}" for c in changed)]))
                print("Before launch, pass --reshuffle instead.")
                return 1
            bundle = {"builtAt": dt.date.today().isoformat(), "cases": good, "retired": retired(old, good)}
            # Everything is fetched before anything is written, so new cases never ship with old licences.
            try:
                texts = licences([c["repo"] for c in good])
            except Bad as err:
                print(f"NOT WRITTEN: {err}")
                return 1
            import check_bundle  # here, because it imports this module
            problems = check_bundle.licence_problems(texts, bundle)
            if problems:
                not_written(problems)
                return 1
            write_all({path: json.dumps(bundle, indent=1, ensure_ascii=False),
                       ROOT / "content" / "licenses.json": json.dumps(texts, indent=1, ensure_ascii=False)})
            print("wrote content/cases.json and content/licenses.json")
            print("\n".join(split(good)))
    except (gh.BadToken, gh.RateLimited, CannotWrite) as err:
        print(err, file=sys.stderr)
        return 1
    except (gh.DamagedCache, CannotCompare) as err:
        print(f"{err} Nothing was written.", file=sys.stderr)
        return 1
    except gh.Unreachable as err:
        print(f"{err.what if mode == '--blind' else err}. Nothing was written.", file=sys.stderr)
        return 1
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
