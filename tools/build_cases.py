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
    python tools/build_cases.py --split         # bug and clean counts of the bundle as it is, without building
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.parse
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
HEX_SHA = re.compile(r"^[0-9a-f]{7,40}$", re.I)


class Bad(Exception):
    pass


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


def diff_file(repo: str, old_sha: str, new_sha: str, path: str) -> dict:
    try:
        old, new = gh.raw(repo, old_sha, path), gh.raw(repo, new_sha, path)
    except gh.NotFound as err:
        raise Bad(f"{path} must exist before and after the change") from err
    # Line endings are not part of the change a player reviews, and lines that differ only in them would look the same.
    old, new = old.replace("\r\n", "\n"), new.replace("\r\n", "\n")
    with tempfile.TemporaryDirectory() as tmp:
        a, b, rules, config = (Path(tmp, name) for name in ("a.py", "b.py", "attributes", "config"))
        a.write_text(old, encoding="utf-8", newline="\n")
        b.write_text(new, encoding="utf-8", newline="\n")
        # The Python rules make a hunk name its method and not only its class. Git ignores a .gitattributes file
        # outside a repository, so the rules are passed by name.
        rules.write_text("*.py diff=python\n", encoding="utf-8")
        config.write_text("", encoding="utf-8")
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


def build(a: dict, held: tuple[str, dt.datetime] | None = None) -> dict:
    """The case an annotation makes. A clean case is checked against the main branch as it is now, unless `held`
    names a commit of that branch and the moment to check it at: then the answer does not depend on the day."""
    repo = a["repo"]
    need(repo in REPOS, f"{repo} is not on the permissive licence list")
    need(a["kind"] in ("bug", "clean"), "kind must be bug or clean")
    for field, limit in LIMITS.items():
        need(isinstance(a.get(field), str) and bool(a[field].strip()), f"{field} is missing")
        need(len(a[field]) <= limit, f"{field} is {len(a[field])} chars, limit {limit}")
    # In Python True == 1, so a plain "in" would take true for a number.
    need(type(a.get("difficulty")) is int and a["difficulty"] in (1, 2, 3), "difficulty must be 1, 2 or 3")
    since = a.get("since", 1)
    need(isinstance(since, int) and not isinstance(since, bool) and since >= 1, "since must be an integer >= 1")
    orig = gh.commit(repo, a["original"])
    need(len(orig["parents"]) == 1, "original must have one parent")
    parent = orig["parents"][0]["sha"]
    src = [f["filename"] for f in orig["files"] if is_source(f["filename"])]
    need(bool(a["show"]), "show must name at least one file")
    need(len(set(a["show"])) == len(a["show"]), "show names a file twice")
    need(set(a["show"]) <= set(src), f"show must be a subset of {src}")
    files = [diff_file(repo, parent, orig["sha"], p) for p in a["show"]]
    # Say so when real source files are left out, so the player is not misled.
    hidden = len(orig["files"]) - len(files)
    left_out = sorted(set(src) - set(a["show"]))
    if left_out:
        print(f"  note {a['id']}: source files not shown: {left_out}")
    subject = orig["commit"]["message"].split("\n")[0]
    pr = pull(repo, orig)
    stray = not_merged(repo, orig, pr, a.get("twoBranches") is True)
    need(stray is None, f"original {stray}")
    case = {
        "id": a["id"], "kind": a["kind"], "since": since, "repo": repo, "license": REPOS[repo],
        "title": re.sub(r"\s*\(#\d+\)\s*$", "", subject),
        "pr": {k: pr[k] for k in ("number", "url", "base")} if pr else None, "original": ref(repo, orig, pr),
        "files": files, "hiddenFiles": hidden, "prompt": a["prompt"], "hint": a["hint"],
        "category": a.get("category"), "difficulty": a["difficulty"], "answer": [], "near": [],
        "diagnosis": None, "happened": a["happened"], "why": a["why"], "lesson": a["lesson"],
        "links": a.get("links", []),
    }
    for link in case["links"]:
        need(set(link) == {"label", "url"}, f"a link has a label and a url, and nothing else: {link}")
        need(link["url"].startswith("https://"), f"bad link {link}")
    start = moment(case["original"]["date"])
    if a["kind"] == "clean":
        need(not a.get("answer"), "clean cases have no answer line")
        need(a.get("category") is None, "clean cases have no category")
        head = held[0] if held else gh.head(repo)
        for f in files:
            now = {x.expandtabs(4).strip() for x in gh.raw(repo, head, f["path"]).split("\n")}
            for h in f["hunks"]:
                for l in h["lines"]:
                    need(l["t"] != "add" or l["s"].strip() in now, f"no longer on the main branch: {l['s'].strip()!r}")
        checked = held[1] if held else dt.datetime.now(dt.timezone.utc)
        years = (checked - start).days / 365.25
        need(years >= 2, "clean cases must have survived two years")
        case["outcome"] = {"type": "held", "checked": checked.date().isoformat(), "headSha": head}
        return case
    need(a.get("category") in CATEGORIES, f"category must be one of {sorted(CATEGORIES)}")
    need(1 <= len(a["answer"]) <= 4, "a bug needs one to four answer lines")
    need(len(a.get("near", [])) <= 8, "a bug has at most eight near lines")
    for key in ("answer", "near"):
        for x in a.get(key, []):
            find(files, x)
            case[key].append({"path": x["path"], "side": x["side"], "line": x["line"]})
    d = a["diagnosis"]
    need(set(d) <= {"question", "options", "correct"}, f"diagnosis has a question, options and correct, and nothing else: {sorted(d)}")
    need(isinstance(d.get("question"), str) and bool(d["question"].strip()), "diagnosis needs a question")
    need(len(d["options"]) == 3 and type(d["correct"]) is int and d["correct"] in (0, 1, 2), "diagnosis needs three options and a correct index")
    need(all(len(x) <= 150 for x in d["options"]), "diagnosis options are limited to 150 chars")
    lengths = [len(x) for x in d["options"]]
    need(lengths[d["correct"]] <= 1.5 * sorted(lengths)[1], "correct option is much longer than the others, which gives it away")
    case["diagnosis"] = d
    fix = gh.commit(repo, a["fix"])
    msg = re.sub(r"\s+", " ", fix["commit"]["message"])
    a = {**a, "quote": re.sub(r"\s+", " ", a["quote"]).strip()}
    need(len(a["quote"]) >= 15 and a["quote"] in msg, "quote is not in the fix commit message")
    fix_parent = fix["parents"][0]["sha"]
    fix_src = [f["filename"] for f in fix["files"] if is_source(f["filename"])]
    shown = [p for p in fix_src if p in a["show"]] or fix_src
    need(bool(shown), "fix touches no source file")
    fix_pr = pull(repo, fix)
    stray = not_merged(repo, fix, fix_pr, a.get("twoBranches") is True)
    need(stray is None, f"fix {stray}")
    if pr and fix_pr and branch(pr) != branch(fix_pr):
        need(a.get("twoBranches") is True and all(names(a["happened"], p["base"]) for p in (pr, fix_pr)),
             f"the change was merged into {pr['base']} and the fix into {fix_pr['base']}, so the days between them are not "
             'how long either branch had the bug. Use commits of one branch, or set "twoBranches": true and name both '
             "branches in happened")
    fixed = ref(repo, fix, fix_pr)
    end = moment(fixed["date"])
    need(end >= start, "fix is older than the original")
    case["outcome"] = {"type": a["outcome"], "fix": fixed, "daysLive": (end - start).days,
                       "quote": a["quote"],
                       "files": [diff_file(repo, fix_parent, fix["sha"], p) for p in shown]}
    need(a["outcome"] in ("revert", "hotfix"), "outcome must be revert or hotfix")
    return case


def draft(a: dict, fallback_id: str, errors: list[str]) -> dict | None:
    """Build a diff preview and collect every failed check for a draft annotation."""
    def check(ok: bool, why: str) -> bool:
        if not ok:
            errors.append(why)
        return ok

    repo = a.get("repo")
    repo_ok = check(isinstance(repo, str) and bool(repo.strip()), "repo is missing")
    if repo_ok:
        repo_ok = check(repo in REPOS, f"{repo} is not on the permissive licence list")
    kind = a.get("kind")
    check(kind in ("bug", "clean"), "kind must be bug or clean")
    for field, limit in LIMITS.items():
        if check(isinstance(a.get(field), str) and bool(a[field].strip()), f"{field} is missing"):
            check(len(a[field]) <= limit, f"{field} is {len(a[field])} chars, limit {limit}")
    check(type(a.get("difficulty")) is int and a["difficulty"] in (1, 2, 3), "difficulty must be 1, 2 or 3")
    since = a.get("since", 1)
    check(isinstance(since, int) and not isinstance(since, bool) and since >= 1, "since must be an integer >= 1")
    links = a.get("links", [])
    if check(isinstance(links, list), "links must be a list"):
        for link in links:
            url = link.get("url") if isinstance(link, dict) else None
            check(isinstance(url, str) and url.startswith("https://"), f"bad link {link}")
    orig_sha = a.get("original")
    orig_ok = check(isinstance(orig_sha, str) and bool(orig_sha.strip()), "original is missing")
    if orig_ok:
        orig_ok = check(bool(HEX_SHA.fullmatch(orig_sha)), f"original must be a commit hash: {orig_sha!r}")
    fix_sha = a.get("fix")
    # A fix that is not a commit hash is never fetched, but the change is still shown: finding the fix is
    # often the last thing a curator does. A clean case has no fix, and the full build never reads the field.
    fix_bad = (kind != "clean" and fix_sha not in (None, "")
               and not (isinstance(fix_sha, str) and bool(HEX_SHA.fullmatch(fix_sha))))
    if fix_bad:
        errors.append(f"fix must be a commit hash: {fix_sha!r}")
    if not (repo_ok and orig_ok):
        return None
    try:
        orig = gh.commit(repo, orig_sha)
    except gh.NotFound as err:
        errors.append(f"NotFound: {err}")
        return None
    has_parent = check(len(orig.get("parents", [])) == 1, "original must have one parent")
    src = [f["filename"] for f in orig.get("files", []) if is_source(f["filename"])]
    show_list = a.get("show")
    has_show = check(isinstance(show_list, list) and bool(show_list), "show must name at least one file")
    if has_show and check(all(isinstance(p, str) for p in show_list), "show must name file paths"):
        check(len(set(show_list)) == len(show_list), "show names a file twice")
        check(set(show_list) <= set(src), f"show must be a subset of {src}")
    files: list[dict] = []
    shown_paths: list[str] = []
    if has_parent:
        parent = orig["parents"][0]["sha"]
        requested = list(dict.fromkeys(p for p in show_list if isinstance(p, str) and p in src)) if has_show else []
        shown_paths = requested or src
        for p in shown_paths:
            try:
                files.append(diff_file(repo, parent, orig["sha"], p))
            except Bad as err:
                if p in requested:
                    errors.append(str(err))
    hidden = len(orig.get("files", [])) - len(files)
    subject = orig["commit"]["message"].split("\n")[0]
    pr = pull(repo, orig)
    stray = not_merged(repo, orig, pr, a.get("twoBranches") is True)
    check(stray is None, f"original {stray}")
    case_id = a.get("id") if isinstance(a.get("id"), str) and a["id"] else fallback_id
    prompt = a["prompt"] if isinstance(a.get("prompt"), str) and a["prompt"].strip() else "(no prompt yet)"
    case = {
        "id": case_id, "kind": kind, "since": since, "repo": repo, "license": REPOS[repo],
        "title": re.sub(r"\s*\(#\d+\)\s*$", "", subject),
        "pr": {k: pr[k] for k in ("number", "url", "base")} if pr else None, "original": ref(repo, orig, pr),
        "files": files, "hiddenFiles": hidden, "prompt": prompt, "outcome": {},
    }
    start = moment(case["original"]["date"])
    if kind == "clean":
        check(not a.get("answer"), "clean cases have no answer line")
        check(a.get("category") is None, "clean cases have no category")
        if files:
            try:
                head = gh.head(repo)
                for f in files:
                    now = {x.expandtabs(4).strip() for x in gh.raw(repo, head, f["path"]).split("\n")}
                    for h in f["hunks"]:
                        for l in h["lines"]:
                            check(l["t"] != "add" or l["s"].strip() in now, f"no longer on the main branch: {l['s'].strip()!r}")
            except gh.NotFound as err:
                errors.append(f"NotFound: {err}")
        checked = dt.datetime.now(dt.timezone.utc)
        check((checked - start).days / 365.25 >= 2, "clean cases must have survived two years")
        return case if files else None
    if kind != "bug":
        return case if files else None
    check(isinstance(a.get("category"), str) and a["category"] in CATEGORIES,
          f"category must be one of {sorted(CATEGORIES)}")
    answer = a.get("answer")
    if check(isinstance(answer, list) and 1 <= len(answer) <= 4, "a bug needs one to four answer lines") and files:
        for x in answer:
            try:
                find(files, x)
            except (Bad, AttributeError, KeyError, TypeError) as err:
                errors.append(str(err) if isinstance(err, Bad) else f"{type(err).__name__}: {err}")
    near = a.get("near", [])
    if check(isinstance(near, list) and len(near) <= 8, "a bug has at most eight near lines") and files:
        for x in near:
            try:
                find(files, x)
            except (Bad, AttributeError, KeyError, TypeError) as err:
                errors.append(str(err) if isinstance(err, Bad) else f"{type(err).__name__}: {err}")
    d = a.get("diagnosis")
    check(isinstance(d, dict) and isinstance(d.get("question"), str) and bool(d["question"].strip()),
          "diagnosis needs a question")
    if isinstance(d, dict):
        opts = d.get("options")
        correct = d.get("correct")
        if check(isinstance(opts, list) and len(opts) == 3 and all(isinstance(x, str) for x in opts)
                 and type(correct) is int and correct in (0, 1, 2),
                 "diagnosis needs three options and a correct index"):
            check(all(len(x) <= 150 for x in opts), "diagnosis options are limited to 150 chars")
            lengths = [len(x) for x in opts]
            check(lengths[correct] <= 1.5 * sorted(lengths)[1],
                  "correct option is much longer than the others, which gives it away")
    fix = None
    if not fix_bad and check(isinstance(fix_sha, str) and bool(fix_sha.strip()), "fix is missing"):
        try:
            fix = gh.commit(repo, fix_sha)
        except gh.NotFound as err:
            errors.append(f"NotFound: {err}")
    quote = a.get("quote")
    if fix is not None:
        msg = re.sub(r"\s+", " ", fix["commit"]["message"])
        if check(isinstance(quote, str) and bool(quote.strip()), "quote is missing"):
            clean_quote = re.sub(r"\s+", " ", quote).strip()
            check(len(clean_quote) >= 15 and clean_quote in msg, "quote is not in the fix commit message")
        fix_parents = fix.get("parents", [])
        fix_parent = fix_parents[0]["sha"] if fix_parents else None
        if not fix_parent:
            errors.append("fix must have a parent")
        fix_src = [f["filename"] for f in fix.get("files", []) if is_source(f["filename"])]
        shown = [p for p in fix_src if p in shown_paths] or fix_src
        has_fix_src = check(bool(shown), "fix touches no source file")
        fix_pr = pull(repo, fix)
        stray = not_merged(repo, fix, fix_pr, a.get("twoBranches") is True)
        check(stray is None, f"fix {stray}")
        if pr and fix_pr and branch(pr) != branch(fix_pr):
            happened = a.get("happened") if isinstance(a.get("happened"), str) else ""
            check(a.get("twoBranches") is True and all(names(happened, p["base"]) for p in (pr, fix_pr)),
                  f"the change was merged into {pr['base']} and the fix into {fix_pr['base']}, so the days between them are not "
                  'how long either branch had the bug. Use commits of one branch, or set "twoBranches": true and name both '
                  "branches in happened")
        fixed = ref(repo, fix, fix_pr)
        check(moment(fixed["date"]) >= start, "fix is older than the original")
        fix_files = []
        if fix_parent and has_fix_src:
            for p in shown:
                try:
                    fix_files.append(diff_file(repo, fix_parent, fix["sha"], p))
                except Bad as err:
                    errors.append(str(err))
        case["outcome"] = {"files": fix_files}
    else:
        check(isinstance(quote, str) and bool(quote.strip()), "quote is missing")
    check(a.get("outcome") in ("revert", "hotfix"), "outcome must be revert or hotfix")
    return case if files else None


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
    """The file with plain line endings, or None if there was none. One that is there but blocked is an error."""
    try:
        return gh.raw(repo, sha, path, use_cache=use_cache).replace("\r\n", "\n")
    except gh.NotFound as err:
        if getattr(err.__cause__, "code", 404) != 404:
            raise
        return None


def notice_at(repo: str, sha: str, use_cache: bool = True) -> str | None:
    texts = (text_at(repo, sha, name, use_cache) for name in NOTICES)
    return next((t for t in texts if t is not None), None)


def licences(repos: list[str]) -> dict:
    out = {}
    for repo in sorted(set(repos)):
        # Not from the cache: the file can have been moved, or the branch in its address renamed, since the last build.
        res = gh.api(f"repos/{repo}/license", use_cache=False)
        sha = gh.head(repo)
        out[repo] = {
            "spdx": REPOS[repo],
            "url": res["html_url"],
            "text": gh.raw(repo, sha, res["path"]).replace("\r\n", "\n"),
            "notice": notice_at(repo, sha),
        }
    return out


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
    --only may not go to another season at all. lib/game/daily.ts deals a season from the id, `since`, `kind` and
    `difficulty` of its cases."""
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
    return out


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
        added = licences(sorted(repos - set(texts)))
        kept = {r: t for r, t in texts.items() if r in repos}
        new_texts = dict(sorted({**kept, **added}.items()))
        problems = check_bundle.licence_problems(new_texts, bundle)
    if problems:
        print("\n".join(["NOT WRITTEN: the bundle would not be right:", *(f"  - {p}" for p in problems)]))
        print("If you changed the annotation of another case too, name it as well: --only ID ID")
        return 1
    path.write_text(json.dumps(bundle, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"wrote content/cases.json: {len(good)} of {len(cases)} cases built again, the others are as they were")
    # The text and not the values: two objects with the same keys in another order are equal in Python.
    written = json.dumps(new_texts, indent=1, ensure_ascii=False)
    if licence_path.read_text(encoding="utf-8") != written:
        licence_path.write_text(written, encoding="utf-8")
        print("wrote content/licenses.json, because the list of projects or their order changed")
    return 0


def main() -> int:
    args = sys.argv[1:]
    reshuffle = "--reshuffle" in args
    args = [a for a in args if a != "--reshuffle"]
    sys.stdout.reconfigure(encoding="utf-8")
    mode = args.pop(0) if args and args[0].startswith("--") else "--all"
    if mode == "--only":
        args = [a for a in args if a != "--only"]
    if mode not in ("--all", "--only", "--skip-bad", "--check", "--show", "--blind", "--split") \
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
                a = json.loads(p.read_text(encoding="utf-8"))
                if mode in ("--show", "--blind"):
                    need(isinstance(a, dict), "annotation must be a JSON object")
                    id_ok = isinstance(a.get("id"), str) and a["id"] == p.stem and a["id"] not in ids
                    valid_refs = (
                        isinstance(a.get("repo"), str) and a["repo"] in REPOS
                        and isinstance(a.get("original"), str) and bool(HEX_SHA.fullmatch(a["original"]))
                        and (a.get("kind") == "clean"
                             or (isinstance(a.get("fix"), str) and bool(HEX_SHA.fullmatch(a["fix"]))))
                    )
                    first_err = None
                    if id_ok and valid_refs:
                        try:
                            case = build(a)
                        except (Bad, AttributeError, KeyError, IndexError, TypeError, ValueError, gh.NotFound) as err:
                            first_err = err
                        else:
                            ids.add(a["id"])
                            good.append(case)
                            show(case, blind=mode == "--blind")
                            continue
                    errors: list[str] = []
                    if not isinstance(a.get("id"), str) or a["id"] != p.stem:
                        errors.append("id must match the file name")
                    elif a["id"] in ids:
                        errors.append("duplicate id")
                    else:
                        ids.add(a["id"])
                    case = draft(a, p.stem, errors)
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
                    need(a["id"] == p.stem, "id must match the file name")
                    need(a["id"] not in ids, "duplicate id")
                    ids.add(a["id"])
                    case = build(a)
                    good.append(case)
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
            texts = licences([c["repo"] for c in good])
            path.write_text(json.dumps(bundle, indent=1, ensure_ascii=False), encoding="utf-8")
            (ROOT / "content" / "licenses.json").write_text(json.dumps(texts, indent=1, ensure_ascii=False), encoding="utf-8")
            print("wrote content/cases.json and content/licenses.json")
            print("\n".join(split(good)))
    except (gh.BadToken, gh.RateLimited) as err:
        print(err, file=sys.stderr)
        return 1
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
