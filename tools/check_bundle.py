"""Check that content/cases.json is what the annotations build.

The game ships that file, but it is committed, so it can be edited by hand or forgotten.

    python tools/check_bundle.py                 # what comes from the annotations. Needs no network
    python tools/check_bundle.py --base COMMIT   # also build the cases that differ from COMMIT's bundle again
    python tools/check_bundle.py --all           # also build every case again (about 600 requests with an empty cache)

What comes from GitHub (code, titles, dates, pull requests) needs the second or third form. Three values are not
compared with a new build, because they are different every day: `builtAt`, and `checked` and `headSha` of a clean
case. A clean case is built against the commit it names, which must have been the newest commit of the project's main
branch on the day it was checked. That is not asked again for cases that are the same as in COMMIT's bundle.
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
SHA = re.compile(r"[0-9a-f]{40}")
# Everything the builder writes. Anything else was put there by hand.
BUNDLE_KEYS = ("builtAt", "cases", "retired")
CASE_KEYS = ("id", "kind", "since", "repo", "license", "title", "pr", "original", "files", "hiddenFiles", "prompt", "hint",
             "category", "difficulty", "answer", "near", "diagnosis", "happened", "why", "lesson", "links", "outcome")
OUTCOME_KEYS = {"bug": ("type", "fix", "daysLive", "quote", "files"), "clean": ("type", "checked", "headSha")}
WHAT_TO_DO = f"""
{BUNDLE} is made by a tool and never edited by hand. To change a case:
  1. Change its file in content/annotations/.
  2. Merge the newest master of the main repository into your branch, and take its {BUNDLE}.
  3. Run: python tools/build_cases.py
  4. Commit your annotation and {BUNDLE} together.
If the builder rejects a case you did not touch, leave the bundle alone and say so in the pull request: a
maintainer rebuilds it. See "Correct a case that is already in the game" in CONTRIBUTING.md."""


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


def wrong_keys(have: dict, want: tuple[str, ...], where: str = "") -> list[str]:
    return [f"{where}{k} is missing" for k in want if k not in have] + \
           [f"{where}{k} should not be there" for k in have if k not in want]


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
        whole = have["sha"] if SHA.fullmatch(have["sha"]) and have["sha"].startswith(sha.lower()) else sha
        return {**have, "sha": whole, "url": f"https://github.com/{a['repo']}/commit/{whole}"}

    outcome = {**case["outcome"], "type": a["outcome"] if bug else "held"}
    if bug:
        outcome |= {"fix": commit(outcome["fix"], a["fix"]), "quote": re.sub(r"\s+", " ", a["quote"]).strip()}
    pr = case["pr"]
    return {
        **case, **{k: a[k] for k in ("id", "kind", "repo", "prompt", "hint", "difficulty", "happened", "why", "lesson")},
        **lines, "since": a.get("since", 1), "license": REPOS.get(a["repo"]), "category": a.get("category"),
        "diagnosis": a["diagnosis"] if bug else None, "links": a.get("links", []), "outcome": outcome,
        "original": commit(case["original"], a["original"]),
        "pr": {**pr, "url": f"https://github.com/{a['repo']}/pull/{pr['number']}"} if pr else None,
    }


def offline(bundle: dict, annotations: dict[str, dict]) -> tuple[list[str], list[str]]:
    """What is wrong with the bundle, and the annotations that are not in it yet. Reads no clock and no network."""
    out = [f"the bundle: {w}" for w in wrong_keys(bundle, BUNDLE_KEYS)]
    if any(k not in bundle for k in BUNDLE_KEYS):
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
            wrong = wrong_keys(c, CASE_KEYS)
            if "outcome" in c:
                wrong += wrong_keys(c["outcome"], OUTCOME_KEYS[a["kind"]], "outcome.")
            if wrong:
                out += [f"{i}: {w}" for w in wrong]
                continue
            wrong = differences(c, from_annotation(a, c))
            shown = [f["path"] for f in c["files"]]
            wrong += differences(shown, a["show"], "the list of files shown")
            if not wrong:
                for ref in [*a.get("answer", []), *a.get("near", [])]:
                    build_cases.find(c["files"], ref)
            if a["kind"] == "clean":
                # One run of the builder sets both, `builtAt` in local time and `checked` in UTC.
                days = dt.date.fromisoformat(c["outcome"]["checked"]) - dt.date.fromisoformat(bundle["builtAt"])
                if abs(days.days) > 1:
                    wrong.append(f"outcome.checked is {c['outcome']['checked']}, but the bundle was built on {bundle['builtAt']}")
        except build_cases.Bad as err:
            wrong = [str(err)]
        except (AttributeError, KeyError, IndexError, TypeError, ValueError) as err:
            wrong = [f"the case or its annotation is not complete ({type(err).__name__}: {err})"]
        out += [f"{i}: {w}" for w in wrong]
    active = set(ids)
    out += [f"{c['id']}: is both a case and a retired case" for c in bundle["retired"] if c["id"] in active]
    return out, sorted(set(annotations) - active)


def against_base(bundle: dict, base: dict, annotations: dict[str, dict]) -> tuple[list[str], list[dict]]:
    """What went missing since the base commit, and the cases that are not the same as there."""
    before = {c["id"]: c for c in base["cases"]}
    active = {c["id"] for c in bundle["cases"]}
    out = [f"{i}: was taken out of the bundle, but content/annotations/{i}.json is still there"
           for i in before if i not in active and i in annotations]
    out += differences(bundle["retired"], build_cases.retired(base, bundle["cases"]), "retired")
    return out, [c for c in bundle["cases"] if not same(c, before.get(c["id"]))]


def was_newest(repo: str, sha: str, day: dt.date) -> bool:
    """Whether the commit was the newest of the main branch at some moment since the start of the day before `day`.

    Any older commit will not do: the lines of a change are always in the commit that added them, also when they were
    taken out again later. The commit may still have an old date, when the project had been quiet for weeks.

    The main branch is followed back from its newest commit by first parents, which are the commits that were its
    newest one. GitHub's answer to "the last commit until that day" cannot be used: it also counts commits of a branch
    that was merged later, so an honest case would fail as soon as such a branch is merged.

    `checked` is a day in UTC and GitHub compares the dates of commits as moments, so no local time comes into it.
    The extra day is for commits that were made some hours before they were pushed, and for clocks that are wrong.
    """
    since = f"{day - dt.timedelta(days=1)}T00:00:00Z"
    at = newest = gh.head(repo)
    first_parent: dict[str, str | None] = {}
    page = 0
    while True:
        page += 1
        commits = gh.api(f"repos/{repo}/commits", sha=newest, since=since, per_page=100, page=page)
        first_parent.update((c["sha"], c["parents"][0]["sha"] if c["parents"] else None) for c in commits)
        while at != sha and first_parent.get(at):
            at = first_parent[at]
        # After the last page, `at` is the commit that was the newest when that day began.
        if at == sha or len(commits) < 100:
            return at == sha


def online(cases: list[dict], annotations: dict[str, dict], today: dt.date, known: set[str] = frozenset()) -> list[str]:
    """Build each case again from the real commits and compare. `today` is the date in UTC. The ids in `known` are
    of cases that are the same as in the base, where their `headSha` was looked up when they came in."""
    out = []
    newest: dict[tuple[str, str, dt.date], bool] = {}
    for c in cases:
        try:
            held = None
            if c["kind"] == "clean":
                sha, day = c["outcome"]["headSha"], dt.date.fromisoformat(c["outcome"]["checked"])
                build_cases.need(SHA.fullmatch(sha) is not None, f"outcome.headSha is not a commit: {sha!r}")
                build_cases.need(day <= today, f"outcome.checked is in the future: {day}")
                key = c["repo"], sha, day
                if c["id"] not in known and key not in newest:
                    newest[key] = was_newest(*key)
                build_cases.need(c["id"] in known or newest[key],
                                 f"outcome.headSha was not the newest commit of the main branch of {c['repo']} on {day} or "
                                 f"the day before: {sha}. Do not edit it: python tools/build_cases.py looks it up")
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


def bundle_of(commit: str) -> dict:
    res = subprocess.run(["git", "show", f"{commit}:{BUNDLE}"], cwd=ROOT, capture_output=True)
    if res.returncode:
        raise SystemExit(f"cannot read {BUNDLE} of {commit}: {res.stderr.decode('utf-8', 'replace').strip()}")
    return json.loads(res.stdout.decode("utf-8"))


def read() -> tuple[dict, dict[str, dict]]:
    """The bundle, and every annotation by its file name. One that is not JSON is None, as if it were not there."""
    annotations = {}
    for p in (ROOT / "content" / "annotations").glob("*.json"):
        try:
            annotations[p.stem] = json.loads(p.read_text(encoding="utf-8"))
        except ValueError:
            annotations[p.stem] = None
    return json.loads((ROOT / BUNDLE).read_text(encoding="utf-8")), annotations


def report(problems: list[str]) -> str:
    return "\n".join([f"{BUNDLE} is not what the annotations build:", *(f"  - {p}" for p in problems), WHAT_TO_DO])


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", metavar="COMMIT")
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args()
    bundle, annotations = read()
    problems, waiting = offline(bundle, annotations)
    again: list[dict] = []
    known: set[str] = set()
    if args.base:
        more, again = against_base(bundle, bundle_of(args.base), annotations)
        problems += more
        known = {c["id"] for c in bundle["cases"]} - {c["id"] for c in again}
    if args.all:
        again = bundle["cases"]
    if waiting:
        # Not an error: the guide asks contributors of a new case to leave the bundle alone.
        print("::notice::" * ("GITHUB_ACTIONS" in os.environ)
              + f"Not in the game yet, until a maintainer rebuilds {BUNDLE}: {', '.join(waiting)}")
    if not problems and again:
        print(f"Building {len(again)} of {len(bundle['cases'])} cases again from their commits")
        try:
            problems = online(again, annotations, dt.datetime.now(dt.timezone.utc).date(), known)
        except (gh.BadToken, gh.RateLimited, RuntimeError) as err:
            print(f"{err}\nThe bundle could not be checked. That says nothing about the cases: run this again later.")
            return 2
    if problems:
        print(report(problems))
        return 1
    print(f"{BUNDLE} matches its annotations ({len(bundle['cases'])} cases, {len(again)} compared with GitHub)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
