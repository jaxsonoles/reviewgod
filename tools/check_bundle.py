"""Check that content/cases.json is what the annotations build, and content/licenses.json what the projects say.

The game ships both files, but they are committed, so they can be edited by hand or forgotten.

    python tools/check_bundle.py                 # what comes from the annotations. Needs no network
    python tools/check_bundle.py --base COMMIT   # also build the cases that differ from COMMIT's bundle again
    python tools/check_bundle.py --all           # also build every case again (about 730 requests with an empty cache)

What comes from GitHub (code, titles, dates, pull requests) needs the second or third form. Three values are not
compared with a new build, because they are different every day: `builtAt`, and `checked` and `headSha` of a clean
case. A clean case is built against the commit it names, which must have been the newest commit of the project's main
branch on the day it was checked. That is not asked again for cases that are the same as in COMMIT's bundle.

A licence that differs from COMMIT's must be the one its project has now, or had at most 14 days ago. One that does not
differ is only looked at with --all, and may also be an older one: a project that changes its licence file must not fail
the checks of a change that has nothing to do with it. The next full build brings the new text in.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import build_cases
import gh
from mine import REPOS

ROOT = Path(__file__).parent.parent
BUNDLE = "content/cases.json"
LICENCES = "content/licenses.json"
SHA = re.compile(r"[0-9a-f]{40}")
# Everything the builder writes, object by object. Anything else was put there by hand. None is a single value, and a
# list has any number of what is in it. lib/game/types.ts has the same keys.
LINE_REF = {"path": None, "side": None, "line": None}
COMMIT = {"sha": None, "url": None, "date": None, "subject": None}
FILE = {"path": None, "add": None, "del": None,
        "hunks": [{"scope": None, "lines": [{"t": None, "o": None, "n": None, "s": None}]}]}
CASE = {**dict.fromkeys(("id", "kind", "since", "repo", "license", "title", "hiddenFiles", "prompt", "hint", "category",
                         "difficulty", "happened", "why", "lesson")),
        "pr": {"number": None, "url": None, "base": None}, "original": COMMIT, "files": [FILE], "answer": [LINE_REF],
        "near": [LINE_REF], "diagnosis": {"question": None, "options": [None], "correct": None},
        "links": [{"label": None, "url": None}]}
OUTCOME = {"bug": {"type": None, "fix": COMMIT, "daysLive": None, "quote": None, "files": [FILE]},
           "clean": {"type": None, "checked": None, "headSha": None}}
LICENCE = dict.fromkeys(("spdx", "url", "text", "notice"))
RETIRED = dict.fromkeys(("id", "repo", "kind", "category", "difficulty", "daysLive"))
CAN_BE_NULL = ("pr", "diagnosis")
# The licence file of a project on the site of GitHub. Nothing that a browser or GitHub would read as another place.
FILE_URL = r"https://github\.com/{repo}/blob/(?:(?!\.\.?/)[A-Za-z0-9_.-]+/)+(?!\.\.?$)[A-Za-z0-9_.-]+"

# GitHub gives the whole repository 1,000 requests an hour, shared by all its pull requests, so no bundle may make this
# check ask for much. A full check of 67 cases needs 346: 2 to 4 for each commit they name, some 5 for each case. Today
# that leaves 104 for what a pull request changes: 2 for each licence, and 1 or more for each project of a clean case.
# With about 80 cases that room is too small. Raise it to 490 then, together with CASES_MAX_REQUESTS in ci.yml. That is the
# most there can be, because two steps in CI may each make as many. If every commit needed all 4, it would be 472 today.
#
# An honest pull request that reaches the limit is not wrong. A maintainer reads it, and runs the same check on their own
# computer, where the limit is 5,000 an hour: CASES_MAX_REQUESTS=1000 python tools/check_bundle.py --all --base COMMIT
MOST_REQUESTS = 450
# How long ago a clean case may have been checked, when that is new in a pull request. A rebuild sets it to today, so this
# is the time a pull request has before it needs another one. The busiest project on the list (home-assistant/core, about
# 130 commits a day) has under 2,000 commits in that time, which is what the pages below hold.
MOST_DAYS = 14
MOST_PAGES = 20
WHAT_TO_DO = f"""
{BUNDLE} is made by a tool and never edited by hand. To change a case:
  1. Change its file in content/annotations/.
  2. Merge the newest master of the main repository into your branch, and take its {BUNDLE} and {LICENCES}.
  3. Run: python tools/build_cases.py --only ID      (the id of your case; more than one is fine)
  4. Commit your annotation, {BUNDLE} and {LICENCES} together.
If the problem is in a case you did not touch, leave the bundle alone and say so in the pull request: a
maintainer rebuilds it. See "Correct a case that is already in the game" in CONTRIBUTING.md.
{LICENCES} is made by the same tool, with one licence for each project that has a case. --only keeps the
licences that are there, so step 2 is what repairs a wrong one. If it is wrong on master too, a maintainer builds
everything: python tools/build_cases.py"""


def same(a: object, b: object) -> bool:
    """In Python True == 1 == 1.0, but not in the file."""
    return json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def differences(have: object, want: object, where: str = "") -> list[str]:
    """Each place where two values differ: the bundle's first, what it should be second."""
    if isinstance(have, dict) and isinstance(want, dict):
        out = []
        for k in [*want, *(k for k in have if k not in want)]:
            name = f"{where}.{k}" if where else k
            if k not in have:
                out.append(f"{name} is missing")
            elif k not in want:
                out.append(f"{name} should not be there")
            else:
                out += differences(have[k], want[k], name)
        return out
    if isinstance(have, list) and isinstance(want, list) and len(have) == len(want):
        return [d for i, (x, y) in enumerate(zip(have, want)) for d in differences(x, y, f"{where}[{i}]")]
    return [] if same(have, want) else [f"{where} is {short(have, want)}, but should be {short(want, have)}"]


def misshapen(have: object, shape: object, where: str = "") -> list[str]:
    """Each key that is missing or should not be there, and each value of the wrong sort, at any depth."""
    if isinstance(shape, dict) or shape is dict:
        if not isinstance(have, dict):
            return [f"{where} should be an object"]
        if shape is dict:
            return []
        dot = f"{where}." if where else ""
        return [f"{dot}{k} is missing" for k in shape if k not in have] + \
               [f"{dot}{k} should not be there" for k in have if k not in shape] + \
               [p for k in shape if k in have and not (k in CAN_BE_NULL and have[k] is None)
                for p in misshapen(have[k], shape[k], dot + k)]
    if isinstance(shape, list):
        if not isinstance(have, list):
            return [f"{where} should be a list"]
        return [p for i, x in enumerate(have) for p in misshapen(x, shape[0], f"{where}[{i}]")]
    return [f"{where} should be a single value"] if isinstance(have, (dict, list)) else []


def short(value: object, other: object) -> str:
    """The value, cut to the part around the first character that is not in the other one."""
    a, b = (json.dumps(x, ensure_ascii=False) for x in (value, other))
    if len(a) <= 120:
        return a
    at = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
    start = max(0, at - 40)
    return ("..." if start else "") + a[start:start + 110] + ("..." if start + 110 < len(a) else "")


def from_annotation(a: dict, case: dict) -> dict:
    """The case with every value that the annotation decides put in its place."""
    bug = a["kind"] == "bug"
    lines = {k: [{x: ref[x] for x in ("path", "side", "line")} for ref in a.get(k, [])] if bug else [] for k in ("answer", "near")}

    def commit(have: dict, sha: str) -> dict:
        # An annotation may name a commit by the start of its hash.
        named = SHA.fullmatch(have["sha"]) and build_cases.HEX_SHA.fullmatch(sha)
        whole = have["sha"] if named and have["sha"].startswith(sha.lower()) else sha
        return {**have, "sha": whole, "url": f"https://github.com/{a['repo']}/commit/{whole}"}

    outcome = {**case["outcome"], "type": a["outcome"] if bug else "held"}
    if bug:
        outcome |= {"fix": commit(outcome["fix"], a["fix"]), "quote": re.sub(r"\s+", " ", a["quote"]).strip()}
    def known(x: object, keys: set[str]) -> object:
        """Without the keys the builder does not know: build_cases.unknown_keys() names those."""
        return {k: v for k, v in x.items() if k in keys} if isinstance(x, dict) else x

    links = a.get("links", [])
    pr = case["pr"]
    return {
        **case, **{k: a[k] for k in ("id", "kind", "repo", "prompt", "hint", "difficulty", "happened", "why", "lesson")},
        **lines, "since": a.get("since", 1), "license": REPOS.get(a["repo"]), "category": a.get("category"),
        "diagnosis": known(a["diagnosis"], build_cases.DIAGNOSIS_KEYS) if bug else None, "outcome": outcome,
        "links": [known(x, build_cases.LINK_KEYS) for x in links] if isinstance(links, list) else links,
        "original": commit(case["original"], a["original"]),
        "pr": {**pr, "url": f"https://github.com/{a['repo']}/pull/{pr['number']}"} if pr else None,
    }


def days_after_build(bundle: dict, day: str) -> int:
    """One run of the builder sets both days, `builtAt` in local time and `checked` in UTC, so they can be 1 apart."""
    return (dt.date.fromisoformat(day) - dt.date.fromisoformat(bundle["builtAt"])).days


def offline(bundle: dict, annotations: dict[str, dict]) -> tuple[list[str], list[str]]:
    """What is wrong with the bundle, and the annotations that are not in it yet. Reads no clock and no network."""
    out = [f"the bundle: {w}" for w in misshapen(bundle, {"builtAt": None, "cases": [dict], "retired": [RETIRED]})]
    if out:
        return out, []
    ids = [c.get("id") for c in bundle["cases"]]
    if ids != sorted(set(ids), key=lambda i: f"{i}.json"):
        out.append("the cases are not in the order of their file names, or one is there twice")
    for i, c in zip(ids, bundle["cases"]):
        a = annotations.get(i)
        if a is None:
            out.append(f"{i}: content/annotations/{i}.json does not exist or is not JSON")
            continue
        try:
            wrong = misshapen(c, {**CASE, "outcome": OUTCOME[a["kind"]]})
            if wrong:
                out += [f"{i}: {w}" for w in wrong]
                continue
            wrong = differences(c, from_annotation(a, c))
            shown = [f["path"] for f in c["files"]]
            wrong += differences(shown, a["show"], "the list of files shown")
            wrong += build_cases.repeated_keys(a) + build_cases.unknown_keys(a) + build_cases.broken_texts(c)
            wrong += build_cases.lines_of_clean(a)
            lines = {key: a.get(key, []) if a["kind"] == "bug" else [] for key in ("answer", "near")}
            for key, refs in lines.items():
                places = [build_cases.line_of(ref) for ref in refs]
                wrong += [build_cases.listed_twice(ref, key) for n, ref in enumerate(refs) if places[n] in places[:n]]
            answers = [build_cases.line_of(ref) for ref in lines["answer"]]
            near = {build_cases.line_of(ref): ref for ref in lines["near"]}  # one that is there twice is told once
            wrong += [build_cases.answer_and_near(ref) for place, ref in near.items() if place in answers]
            if not wrong:
                for ref in [*lines["answer"], *lines["near"]]:
                    build_cases.find(c["files"], ref)
            if a["kind"] == "clean":
                # It can be older: --only builds one case and leaves the others as they were. See against_base.
                if days_after_build(bundle, c["outcome"]["checked"]) > 1:
                    wrong.append(f"outcome.checked is {c['outcome']['checked']}, but the bundle was built on {bundle['builtAt']}")
        except build_cases.Bad as err:
            wrong = [str(err)]
        except (AttributeError, KeyError, IndexError, TypeError, ValueError) as err:
            wrong = [f"the case or its annotation is not complete ({type(err).__name__}: {err})"]
        out += [f"{i}: {w}" for w in wrong]
    active = set(ids)
    out += [f"{c['id']}: is both a case and a retired case" for c in bundle["retired"] if c["id"] in active]
    return out, sorted(set(annotations) - active)


def licence_problems(licences: dict, bundle: dict) -> list[str]:
    """What is wrong with the licences next to this bundle. Reads no clock and no network."""
    out = misshapen(licences, dict)
    if out:
        return [f"the licences {w.strip()}" for w in out]
    repos = {c["repo"] for c in bundle["cases"]}
    out = [f"{r}: has cases, but no licence" for r in sorted(repos - set(licences))]
    if list(licences) != sorted(licences):
        out.append("the licences are not in the order of the names of their projects")
    for repo, have in licences.items():
        wrong = [w.strip() for w in misshapen(have, LICENCE)]
        if repo not in repos:
            wrong.append("has a licence, but no cases")
        if not wrong:
            if not same(have["spdx"], REPOS.get(repo)):
                wrong.append(f"spdx is {have['spdx']!r}, but should be {REPOS.get(repo)!r}")
            if not (isinstance(have["url"], str) and re.fullmatch(FILE_URL.format(repo=re.escape(repo)), have["url"])):
                wrong.append(f"url is {have['url']!r}, but should be a file on https://github.com/{repo}/blob/")
            for part in ("text", "notice"):
                if not (isinstance(have[part], str) and have[part].strip()) and not (part == "notice" and have[part] is None):
                    wrong.append(f"{part} has no text in it")
        out += [f"{repo}: {w}" for w in wrong]
    return out


def against_base(bundle: dict, base: dict, annotations: dict[str, dict], today: dt.date) -> tuple[list[str], list[dict]]:
    """What went missing or cannot be true since the base commit, and the cases that are not the same as there."""
    before = {c["id"]: c for c in base["cases"]}
    active = {c["id"] for c in bundle["cases"]}
    out = [f"{i}: was taken out of the bundle, but content/annotations/{i}.json is still there"
           for i in before if i not in active and i in annotations]
    out += differences(bundle["retired"], build_cases.retired(base, bundle["cases"]), "retired")
    changed = [c for c in bundle["cases"] if not same(c, before.get(c["id"]))]
    if bundle["builtAt"] != base["builtAt"] and \
            not (days_after_build(base, bundle["builtAt"]) >= -1 and days_after_build(bundle, today.isoformat()) >= -1):
        out.append(f"the bundle: builtAt is {bundle['builtAt']}, but it was {base['builtAt']} and today is {today}. "
                   "If you take back an earlier change, build its case again after that: python tools/build_cases.py --only ID")
    for c in changed:
        # Only the cases that are as they were may have been checked by an earlier run.
        if c["kind"] == "clean" and days_after_build(bundle, c["outcome"]["checked"]) < -1:
            out.append(f"{c['id']}: outcome.checked is {c['outcome']['checked']}, but the bundle was built on {bundle['builtAt']}. "
                       f"Build it again, together with the other cases you change: python tools/build_cases.py --only {c['id']}")
    return out, changed


def head_problem(repo: str, sha: str, day: dt.date) -> str | None:
    """What is wrong with the commit a clean case was checked against. It must have been the newest of the main branch at
    some moment since the start of the day before `day`, and cannot have been made after the day that follows it.

    Any older commit will not do: the lines of a change are always in the commit that added them, also when they were
    taken out again later. The commit may still have an old date, when the project had been quiet for weeks. A newer one
    will not do either: the game would show a day on which nobody had looked at that commit.

    The main branch is followed back from its newest commit by first parents, which are the commits that were its
    newest one. GitHub's answer to "the last commit until that day" cannot be used: it also counts commits of a branch
    that was merged later, so an honest case would fail as soon as such a branch is merged.

    `checked` is a day in UTC and GitHub compares the dates of commits as moments, so no local time comes into it.
    The extra day on both sides is for commits that were made some hours before they were pushed, and for clocks that are wrong.
    """
    first, after = (dt.datetime.combine(day + dt.timedelta(days=n), dt.time(), dt.timezone.utc) for n in (-1, 2))
    stale = (f"outcome.headSha was not the newest commit of the main branch of {repo} on {day} or the day before: {sha}. "
             "Do not edit it: python tools/build_cases.py looks it up")

    def made(commit: dict) -> dt.datetime:
        return build_cases.moment(commit["commit"]["committer"]["date"])

    head = gh.api(f"repos/{repo}/commits/HEAD", use_cache=False)
    at = head["sha"]
    # Only the commits made since then. The first one that is not among them was the newest when that day began.
    seen = {at: head} if made(head) >= first else {}
    page = 0
    while True:
        while at != sha and at in seen and seen[at]["parents"]:
            at = seen[at]["parents"][0]["sha"]
        if at == sha:
            break
        # Nothing was made since then, or the first commit of the project is reached, or the last page was read.
        if not seen or at in seen or (page and len(commits) < 100):
            return stale
        if page == MOST_PAGES:
            return (f"outcome.headSha was not found in the main branch of {repo}, which has more than {MOST_PAGES * 100} commits "
                    f"since {first.date()}: {sha}. Build the bundle again: python tools/build_cases.py")
        page += 1
        commits = gh.api(f"repos/{repo}/commits", sha=head["sha"], since=f"{first:%Y-%m-%dT%H:%M:%SZ}", per_page=100, page=page)
        seen.update((c["sha"], c) for c in commits)
    commit = seen.get(sha)
    if not commit and seen and not (page and len(commits) < 100):  # found as the parent of a newer one, so it may be new too
        commit = gh.commit(repo, sha)
    if commit and made(commit) >= after:
        return (f"outcome.headSha was made on {commit['commit']['committer']['date']}, after the day in outcome.checked ({day}). "
                "Do not edit them: python tools/build_cases.py sets both")
    return None


def too_old(case: dict, today: dt.date) -> bool:
    return (today - dt.date.fromisoformat(case["outcome"]["checked"])).days > MOST_DAYS


def online(cases: list[dict], annotations: dict[str, dict], today: dt.date, known: set[str] = frozenset()) -> list[str]:
    """Build each case again from the real commits and compare. `today` is the date in UTC. The ids in `known` are
    of cases that are the same as in the base, where their `headSha` was looked up when they came in."""
    out = []
    heads: dict[tuple[str, str, dt.date], str | None] = {}
    for c in cases:
        try:
            held = None
            if c["kind"] == "clean":
                sha, day = c["outcome"]["headSha"], dt.date.fromisoformat(c["outcome"]["checked"])
                build_cases.need(SHA.fullmatch(sha) is not None, f"outcome.headSha is not a commit: {sha!r}")
                build_cases.need(day <= today, f"outcome.checked is in the future: {day}")
                if c["id"] not in known:
                    build_cases.need(not too_old(c, today), f"outcome.checked is more than {MOST_DAYS} days ago: {day}. "
                                     f"Build it again: python tools/build_cases.py --only {c['id']}")
                    key = c["repo"], sha, day
                    if key not in heads:
                        heads[key] = head_problem(*key)
                    build_cases.need(heads[key] is None, heads[key])
                # `checked` leaves out the time of day.
                held = sha, dt.datetime.combine(day, dt.time.max, dt.timezone.utc)
            wrong = differences(c, build_cases.build(annotations[c["id"]], held))
        except build_cases.Bad as err:
            wrong = [str(err)]
        except gh.NotFound as err:
            wrong = [f"GitHub does not have {err}"]
        except (AttributeError, KeyError, IndexError, TypeError, ValueError) as err:
            wrong = [f"{type(err).__name__}: {err}"]
        out += [f"{c['id']}: {w}" for w in wrong]
    return out


def paths_of(url: str) -> tuple[str, ...]:
    """The path of a file on GitHub, as its address has it. The name of a branch can have a slash in it, and the address does
    not say where it ends, so these are all the paths it can be, the longest first."""
    parts = url.split("/blob/", 1)[1].split("/")
    return tuple("/".join(parts[i:]) for i in range(1, len(parts)))


def changes(repo: str, path: str) -> list[dict]:
    """Every commit of the main branch that changed the file, newest first."""
    return gh.api(f"repos/{repo}/commits", use_cache=False, path=path, per_page=100)


def before(repo: str, c: dict, since: dt.datetime) -> bool:
    """Whether the commit was on the main branch by then, which can be long after it was made."""
    return build_cases.moment(build_cases.ref(repo, c, build_cases.pull(repo, c))["date"]) < since


def was_there(repo: str, paths: tuple[str, ...], text: str, since: dt.datetime | None) -> bool:
    """Whether one of these files had this text on the main branch at some moment since then, or ever."""
    for path in paths:
        for c in changes(repo, path):
            if build_cases.text_at(repo, c["sha"], path) == text:
                return True
            # What is older than this commit was there until it reached the main branch.
            if since and before(repo, c, since):
                break
    return False


def had_no_notice(repo: str, since: dt.datetime) -> bool:
    """Whether the project had none of the notice files at that moment, so that it added its first one later."""
    for path in build_cases.NOTICES:
        last = next((c for c in changes(repo, path) if before(repo, c, since)), None)
        if last and build_cases.text_at(repo, last["sha"], path) is not None:
            return False
    return True


def online_licences(licences: dict, today: dt.date, known: set[str] = frozenset()) -> list[str]:
    """Compare each licence with the files of its project. The projects in `known` have the same one as in the base, where
    it was compared when it came in, so they may have an older text and cost no request to the API as long as it is the newest.
    For the others GitHub is asked which file is the licence. No other file counts, and nothing more is asked if the link is
    not to that one: the link in a pull request can be made up, and as long as its author likes."""
    since = dt.datetime.combine(today - dt.timedelta(days=MOST_DAYS), dt.time(), dt.timezone.utc)
    out = []
    for repo, have in licences.items():
        old = repo in known
        wrong = []
        try:
            if old:
                files = paths_of(have["url"])
                texts = (build_cases.text_at(repo, "HEAD", path, use_cache=False) for path in files)
                now = {"text": next((t for t in texts if t is not None), None),
                       "notice": build_cases.notice_at(repo, "HEAD", use_cache=False)}
            else:
                file = build_cases.licence_file(repo)
                if have["url"] != file["html_url"]:
                    out.append(f"{repo}: url is {have['url']!r}, but should be {file['html_url']!r}")
                    continue
                files = (file["path"],)
                now = build_cases.licence(repo, file)
            for part, paths in (("text", files), ("notice", build_cases.NOTICES)):
                if have[part] == now[part]:
                    continue
                if have[part] is None:  # there is no text to look for, but the project can have added its first notice since
                    fine = old or had_no_notice(repo, since)
                else:
                    fine = was_there(repo, paths, have[part], None if old else since)
                if fine:
                    print(f"{repo} has changed its {'licence' if part == 'text' else 'notice'}. The next full build brings the new one in.")
                else:
                    wrong.append(f"{part} is not what {repo} has{' or ever had' if old else f' or had in the last {MOST_DAYS} days'}: "
                                 f"{short(have[part], now[part])}, but should be {short(now[part], have[part])}")
        except build_cases.Bad as err:
            wrong.append(str(err))
        except gh.NotFound as err:
            wrong.append(f"GitHub does not have {err}")
        except (AttributeError, KeyError, IndexError, TypeError, ValueError) as err:
            wrong.append(f"{type(err).__name__}: {err}")
        out += [f"{repo}: {w}" for w in wrong]
    return out


def json_of(commit: str, path: str) -> dict:
    res = subprocess.run(["git", "show", f"{commit}:{path}"], cwd=ROOT, capture_output=True)
    if res.returncode:
        raise SystemExit(f"cannot read {path} of {commit}: {res.stderr.decode('utf-8', 'replace').strip()}")
    return json.loads(res.stdout.decode("utf-8"))


def bundle_of(commit: str) -> dict:
    return json_of(commit, BUNDLE)


def licences_of(commit: str) -> dict:
    return json_of(commit, LICENCES)


def read_annotations(folder: Path) -> dict[str, dict]:
    """Every annotation by its file name. One that is not JSON is None, as if it were not there."""
    annotations = {}
    for p in folder.glob("*.json"):
        try:
            annotations[p.stem] = build_cases.read_annotation(p.read_text(encoding="utf-8"))
        except ValueError:
            annotations[p.stem] = None
    return annotations


def read() -> tuple[dict, dict[str, dict]]:
    return json.loads((ROOT / BUNDLE).read_text(encoding="utf-8")), read_annotations(ROOT / "content" / "annotations")


def read_licences() -> dict:
    return json.loads((ROOT / LICENCES).read_text(encoding="utf-8"))


def report(problems: list[str]) -> str:
    return "\n".join([f"{BUNDLE} or {LICENCES} is not what the annotations build:", *(f"  - {p}" for p in problems), WHAT_TO_DO])


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", metavar="COMMIT")
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args()
    os.environ.setdefault("CASES_MAX_REQUESTS", str(MOST_REQUESTS))
    today = dt.datetime.now(dt.timezone.utc).date()
    bundle, annotations = read()
    problems, waiting = offline(bundle, annotations)
    licences = read_licences()
    texts: dict[str, dict] = {}
    known_texts: set[str] = set()
    if not problems:
        problems = licence_problems(licences, bundle)
    again: list[dict] = []
    known: set[str] = set()
    if args.base and not problems:
        more, again = against_base(bundle, bundle_of(args.base), annotations, today)
        problems += more
        known = {c["id"] for c in bundle["cases"]} - {c["id"] for c in again}
        old = licences_of(args.base)
        texts = {r: x for r, x in licences.items() if not same(x, old.get(r))}
        known_texts = set(licences) - set(texts)
    if args.all:
        again = bundle["cases"]
        texts = licences
        if not args.base and not problems:
            # Without a base there is nothing that says when these came in. They are still built again.
            known_texts = set(licences)
            known = {c["id"] for c in again if c["kind"] == "clean" and too_old(c, today)}
            if known:
                print(f"headSha not looked up, because they were checked more than {MOST_DAYS} days ago: {', '.join(sorted(known))}")
    if waiting:
        # Not an error: the guide asks contributors of a new case to leave the bundle alone.
        print("::notice::" * ("GITHUB_ACTIONS" in os.environ)
              + f"Not in the game yet, until a maintainer rebuilds {BUNDLE}: {', '.join(waiting)}")
    if not problems and (again or texts):
        print(f"Building {len(again)} of {len(bundle['cases'])} cases again from their commits, "
              f"and comparing {len(texts)} of {len(licences)} licences with their projects")
        try:
            problems = online(again, annotations, today, known) + online_licences(texts, today, known_texts)
        except gh.TooManyRequests as err:
            print(f"{err}\nThe bundle could not be checked. It asks for more than a full check should need. That can be "
                  "honest: a maintainer can check it with a higher limit, see MOST_REQUESTS in tools/check_bundle.py.")
            return 2
        except (gh.BadToken, gh.RateLimited) as err:
            print(f"{err}\nThe bundle could not be checked. That says nothing about the cases: run this again later.")
            return 2
        except (gh.DamagedCache, build_cases.CannotCompare) as err:
            print(f"{err} The bundle could not be checked and nothing was written.", file=sys.stderr)
            return 2
        except gh.Unreachable as err:
            print(f"{err}. The bundle could not be checked and nothing was written.", file=sys.stderr)
            return 2
    if problems:
        print(report(problems))
        return 1
    print(f"{BUNDLE} matches its annotations ({len(bundle['cases'])} cases, {len(again)} compared with GitHub), "
          f"and {LICENCES} its projects ({len(licences)}, {len(texts)} compared)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
