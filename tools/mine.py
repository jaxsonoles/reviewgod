"""Mine real "this broke it" labels out of public Python repositories.

A candidate is a pair of commits: the change that was merged, and the later
commit whose message names it as the cause ("Regression in <sha>", "This
reverts commit <sha>", "regression from #123"). Only permissively licensed
repositories and small diffs are kept.

    python tools/mine.py bugs            # content/candidates/bugs.json
    python tools/mine.py clean           # content/candidates/clean.json
"""
from __future__ import annotations

import concurrent.futures as cf
import datetime as dt
import json
import os
import random
import re
import sys
from collections import Counter
from pathlib import Path

import gh

ROOT = Path(__file__).parent.parent
OUT = ROOT / "content" / "candidates"

# SPDX ids checked against each repository's LICENSE file.
REPOS = {
    "django/django": "BSD-3-Clause", "pandas-dev/pandas": "BSD-3-Clause",
    "python/cpython": "PSF-2.0", "pytest-dev/pytest": "MIT", "pallets/werkzeug": "BSD-3-Clause",
    "pallets/flask": "BSD-3-Clause", "pallets/click": "BSD-3-Clause", "pallets/jinja": "BSD-3-Clause",
    "psf/requests": "Apache-2.0", "urllib3/urllib3": "MIT", "aio-libs/aiohttp": "Apache-2.0",
    "encode/httpx": "BSD-3-Clause", "encode/starlette": "BSD-3-Clause", "encode/django-rest-framework": "BSD-3-Clause",
    "pydantic/pydantic": "MIT", "fastapi/fastapi": "MIT", "celery/celery": "BSD-3-Clause",
    "celery/kombu": "BSD-3-Clause", "scikit-learn/scikit-learn": "BSD-3-Clause", "numpy/numpy": "BSD-3-Clause",
    "scipy/scipy": "BSD-3-Clause", "sympy/sympy": "BSD-3-Clause", "networkx/networkx": "BSD-3-Clause",
    "pydata/xarray": "Apache-2.0", "dask/dask": "BSD-3-Clause", "dask/distributed": "BSD-3-Clause",
    "pypa/pip": "MIT", "pypa/setuptools": "MIT", "pypa/virtualenv": "MIT", "python-poetry/poetry": "MIT",
    "psf/black": "MIT", "python/mypy": "MIT", "scrapy/scrapy": "BSD-3-Clause", "sqlalchemy/sqlalchemy": "MIT",
    "tornadoweb/tornado": "Apache-2.0", "twisted/twisted": "MIT", "Textualize/rich": "MIT",
    "home-assistant/core": "Apache-2.0", "apache/airflow": "Apache-2.0", "saltstack/salt": "Apache-2.0",
    "huggingface/transformers": "Apache-2.0", "wagtail/wagtail": "BSD-3-Clause", "sphinx-doc/sphinx": "BSD-2-Clause",
    "ipython/ipython": "BSD-3-Clause", "tox-dev/tox": "MIT", "redis/redis-py": "MIT", "boto/boto3": "Apache-2.0",
    "spotify/luigi": "Apache-2.0", "conda/conda": "BSD-3-Clause", "getpelican/pelican": "",
    "HypothesisWorks/hypothesis": "", "coveragepy/coveragepy": "Apache-2.0", "marshmallow-code/marshmallow": "MIT",
    "streamlit/streamlit": "Apache-2.0", "locustio/locust": "MIT", "mitmproxy/mitmproxy": "MIT",
}
REPOS = {k: v for k, v in REPOS.items() if v}  # blank = not permissive, skipped

PHRASES = ['"Regression in"', '"This reverts commit"', '"regression from"', '"introduced in"',
           '"introduced by"', '"broken by"', '"broken in"', '"caused by"', '"bug introduced"', '"regressed in"']

# A full stop ends the sentence with the blame, so the patterns stop there, but the one in "github.com" does not count.
LINK = r"https?://(?:www\.)?github\.com/"
SHA_REF = re.compile(
    r"(?:regress(?:ion|ed)?|revert(?:s|ed|ing)?|introduced|broken|broke|caused|bug|since|after)"
    rf"(?:{LINK}|[^.\n]){{0,60}}?(?:\n[ \t]*)?\b([0-9a-f]{{7,40}})\b", re.I)  # a long hash often wraps onto the next line
PR_REF = re.compile(
    r"(?:regress(?:ion|ed)?|reverts?|introduced|broken|broke|caused)"
    rf"(?:{LINK}|[^.\n]){{0,40}}?(?:#|/pull/|\bgh-)(\d{{2,6}})\b", re.I)


class NotAList(Exception):
    """The file that the pairs go to has something else in it."""


def elsewhere(repo: str, text: str) -> bool:
    """Whether the text links to a pull request of another repository, where its number means another change."""
    link = re.search(r"github\.com/([\w.-]+/[\w.-]+)/pull/", text, re.I)
    return bool(link) and link[1].lower() != repo.lower()


def is_source(path: str) -> bool:
    return (path.lower().endswith(".py")
            and not re.search(r"(^|/)(tests?|testing|docs?|examples?|benchmarks?)/|(^|/)(test_|conftest|tests\.py$)|_test\.py$", path, re.I))


def source_files(c: dict) -> list[dict]:
    return [f for f in c.get("files", []) if is_source(f["filename"])]


def changed(files: list[dict]) -> int:
    return sum(f["additions"] + f["deletions"] for f in files)


def canonical_names(src: list[dict], fix_src: list[dict]) -> dict[str, str]:
    """Map renamed paths to one shared name so original and fix match across renames."""
    parent: dict[str, str] = {}

    def root(name: str) -> str:
        while name in parent and parent[name] != name:
            name = parent[name]
        return name

    for f in (*src, *fix_src):
        prev = f.get("previous_filename")
        if prev:
            a, b = root(prev), root(f["filename"])
            parent[b] = a
            parent.setdefault(a, a)
    return {name: root(name) for name in parent}


def patch_lines(files: list[dict], sign: str, aliases: dict[str, str] | None = None) -> set[tuple[str, str]]:
    out = set()
    for f in files:
        name = aliases.get(f["filename"], f["filename"]) if aliases else f["filename"]
        for line in (f.get("patch") or "").splitlines():
            if line.startswith(sign):
                text = line[1:].expandtabs(4).strip()
                if len(text) > 3:
                    out.add((name, text))
    return out


def slim(c: dict, repo: str) -> dict:
    return {"sha": c["sha"], "url": f"https://github.com/{repo}/commit/{c['sha']}",
            "date": c["commit"]["committer"]["date"], "message": c["commit"]["message"][:3000],
            "files": [{"path": f["filename"], "add": f["additions"], "del": f["deletions"],
                       "patch": (f.get("patch") or "") if is_source(f["filename"]) else None,
                       "status": f["status"]} for f in c["files"]]}


def days(a: str, b: str) -> int:
    p = lambda s: dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
    return (p(b) - p(a)).days


def resolve(repo: str, ref: str, is_pr: bool) -> dict | None:
    try:
        if is_pr:
            pr = gh.api(f"repos/{repo}/pulls/{ref}")
            if not pr.get("merged_at"):
                print(f"  skip {repo}#{ref}: pull request was not merged", flush=True)
                return None
            merge_sha = pr.get("merge_commit_sha")
            if not merge_sha:
                print(f"  skip {repo}#{ref}: pull request has no merge commit", flush=True)
                return None
            commit = gh.commit(repo, merge_sha)
            parents = commit.get("parents", [])
            if len(parents) == 1:
                return commit
            if len(parents) != 2:
                print(f"  skip {repo}#{ref}: merge commit has {len(parents)} parents", flush=True)
                return None
            if pr.get("commits") is not None and pr["commits"] != 1:
                print(f"  skip {repo}#{ref}: merge commit has 2 parents and PR has {pr['commits']} commits", flush=True)
                return None
            commits = gh.api(f"repos/{repo}/pulls/{ref}/commits")
            if len(commits) != 1:
                print(f"  skip {repo}#{ref}: merge commit has 2 parents and PR has {len(commits)} commits", flush=True)
                return None
            head = gh.commit(repo, commits[0]["sha"])
            if len(head.get("parents", [])) != 1:
                print(f"  skip {repo}#{ref}: PR commit {head['sha'][:8]} has {len(head.get('parents', []))} parents", flush=True)
                return None
            return head
        return gh.commit(repo, ref)
    except gh.NotFound:
        if is_pr:
            print(f"  skip {repo}#{ref}: pull request or commit not found", flush=True)
        return None


def pair(repo: str, fix_sha: str, ref: str, is_pr: bool) -> dict | None:
    try:
        fix = gh.commit(repo, fix_sha)
    except gh.NotFound:
        return None
    fix_src = source_files(fix)
    if not fix_src or not 1 <= changed(fix_src) <= 60 or len(fix_src) > 3:
        return None
    orig = resolve(repo, ref, is_pr)
    if not orig or orig["sha"] == fix["sha"] or len(orig.get("parents", [])) != 1:
        return None
    src = source_files(orig)
    if not src or len(src) > 3 or not 2 <= changed(src) <= 70:
        return None
    aliases = canonical_names(src, fix_src)
    if not {aliases.get(f["filename"], f["filename"]) for f in src} & {aliases.get(f["filename"], f["filename"]) for f in fix_src}:
        return None
    gap = days(orig["commit"]["committer"]["date"], fix["commit"]["committer"]["date"])
    if gap < 0:
        return None
    # Lines the bad change added that the fix then removed, and the reverse:
    # the objective evidence for which line was at fault.
    culprits = patch_lines(src, "+", aliases) & patch_lines(fix_src, "-", aliases)
    restored = patch_lines(src, "-", aliases) & patch_lines(fix_src, "+", aliases)
    is_revert = bool(re.search(r"\brevert", fix["commit"]["message"], re.I))
    return {"repo": repo, "license": REPOS[repo], "days": gap, "isRevert": is_revert,
            "overlap": sorted(x[1] for x in culprits), "restored": sorted(x[1] for x in restored),
            "size": changed(src), "fixSize": changed(fix_src),
            "original": slim(orig, repo), "fix": slim(fix, repo)}


def mine_repo(repo: str, searches: Counter | None = None) -> list[dict]:
    """The pairs of one project. What became of each search is counted in `searches`: answered, refused, refused before (that comes
    from the cache), not allowed (a 403 that is not about a limit) or unanswered."""
    searches = Counter() if searches is None else searches
    jobs = {}
    for phrase in PHRASES:
        for page in (1, 2, 3):
            try:
                res = gh.search_commits(f"repo:{repo} {phrase}", page)
            except gh.NotFound as err:
                searches["refused before" if err.cached else "refused"] += 1
                break
            except gh.Unreachable as err:
                searches["not allowed" if err.not_allowed else "unanswered"] += 1
                break
            searches["answered"] += 1
            for item in res["items"]:
                msg = item["commit"]["message"]
                for m in SHA_REF.finditer(msg):
                    if re.search(r"[a-f]", m[1]) and re.search(r"\d", m[1]):
                        jobs[(item["sha"], m[1], False)] = 1
                for m in PR_REF.finditer(msg):
                    if not elsewhere(repo, m[0]):
                        jobs[(item["sha"], m[1], True)] = 1
            if len(res["items"]) < 100:
                break
    keys = list(jobs)
    random.Random(7).shuffle(keys)
    found = {}
    with cf.ThreadPoolExecutor(8) as pool:
        for c in pool.map(lambda k: pair(repo, *k), keys[:160]):
            if c:
                found[(c["original"]["sha"], c["fix"]["sha"])] = c
    print(f"{repo}: {len(keys)} labelled refs, {len(found)} small pairs", flush=True)
    return list(found.values())


def score(c: dict) -> float:
    s = 3.0 if c["overlap"] else 0
    s += 1.5 if c["restored"] else 0
    s += 2 if len(c["fix"]["message"]) > 250 else 0
    s += 1 if c["size"] <= 30 else 0
    s -= 1.5 if c["isRevert"] and len(c["fix"]["message"]) < 200 else 0
    return s


def found_earlier(path: Path) -> dict[tuple[str, str], dict]:
    """The pairs in the file of an earlier run, by their two commits."""
    if not path.exists():
        return {}
    try:
        pairs = {(c["original"]["sha"], c["fix"]["sha"]): c for c in json.loads(path.read_text(encoding="utf-8"))}
        for c in pairs.values():
            score(c)
    except (ValueError, KeyError, TypeError) as err:
        raise NotAList(f"{path} is not a list of pairs that this tool wrote. Move it away and run this again. Nothing was written.") from err
    return pairs


def bugs() -> int:
    """The file keeps the pairs of an earlier run that this one did not find until the end, so a run that is stopped half way never
    makes it poorer. After that it keeps only those of the projects that lost a search in this run: they can be what the missing
    answers would have had. A refusal that comes from the cache is no lost search. It comes again in every later run, so the pairs
    would stay for good. A pair that does not say its project can be of any, and stays if one of them lost a search."""
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "bugs.json"
    earlier = found_earlier(path)
    allc: list[dict] = []
    searches: Counter = Counter()
    lost: list[str] = []

    def write() -> None:
        # Next to the file first, and then moved into its place: a disk that fills up half way must not cost what was there.
        new = path.with_name(path.name + ".new")
        try:
            new.write_text(json.dumps(sorted([*allc, *earlier.values()], key=score, reverse=True), indent=1), encoding="utf-8")
            os.replace(new, path)
        finally:
            new.unlink(missing_ok=True)

    for repo in REPOS:
        here: Counter = Counter()
        new = mine_repo(repo, here)
        searches += here
        if here.total() > here["answered"] + here["refused before"]:
            lost.append(repo)
        allc += new
        for c in new:
            earlier.pop((c["original"]["sha"], c["fix"]["sha"]), None)
        if searches["answered"]:
            write()
    if searches["answered"]:
        before = len(earlier)
        earlier = {k: c for k, c in earlier.items() if (c["repo"] in lost if "repo" in c else lost)}
        write()
        if before > len(earlier):  # the file is not kept by git, so say what left it
            print(f"pairs of an earlier run that were not found again and are no longer in {path.name}: {before - len(earlier)}")
    refused, denied, unanswered = searches["refused"] + searches["refused before"], searches["not allowed"], searches["unanswered"]
    if refused or denied or unanswered:
        said = (f"Of {searches.total()} searches, GitHub refused {refused}{f', did not allow {denied}' if denied else ''} "
                f"and gave no answer to {unanswered}")
        kept = f" A refusal is kept in {gh.CACHE}, so a later run does not ask again." if refused else ""
        if denied:
            kept += (" A search that is not allowed was answered with status 403, which was not about the request limit: "
                     "GitHub may not accept the token for this.")
        # The same for a refusal that comes from the cache: this run has nothing to show either way.
        if not searches["answered"]:
            print(f"{said}, so it answered none. Nothing was written.{kept}", file=sys.stderr)
            return 1
        old = f" {path.name} keeps the pairs of an earlier run that this one did not find: {len(earlier)}." if earlier else ""
        print(f"{said}, so there can be more to find.{old}{kept}", file=sys.stderr)
    print("total", len(allc) + len(earlier))
    return 0


def survives(repo: str, head: str, src: list[dict]) -> bool:
    """Whether the builder would find what this change added on the main branch still, by its own check."""
    import build_cases  # here, because it imports this module
    for f in src:
        if not f["additions"]:  # nothing of this file to look for: the change only took lines out of it, or deleted it
            continue
        added = [line[1:].expandtabs(4).strip() for line in (f.get("patch") or "").split("\n") if line.startswith("+")]
        if f["additions"] and not added:  # GitHub leaves out a patch that is too long, so there is nothing to look for
            return False
        try:
            gone, moved = build_cases.lost_lines(added, gh.raw(repo, head, f["filename"]))
        except (gh.NotFound, UnicodeDecodeError):
            return False
        if gone or moved is not None:
            return False
    return True


def clean() -> None:
    """Small logic changes, at least two years old, whose added lines all survive today, in the same order."""
    OUT.mkdir(parents=True, exist_ok=True)
    out = []
    names = [r for r in REPOS if r not in ("apache/airflow", "huggingface/transformers")]
    for repo in names:
        head = gh.head(repo)
        kept = 0
        for year in ("2023-06-01", "2022-03-01", "2021-03-01"):
            listing = gh.api(f"repos/{repo}/commits", until=f"{year}T00:00:00Z", per_page=60)
            with cf.ThreadPoolExecutor(8) as pool:
                commits = list(pool.map(lambda x: gh.commit(repo, x["sha"]), listing))
            for c in commits:
                src = source_files(c)
                if len(c.get("parents", [])) != 1 or not 1 <= len(src) <= 2 or not 6 <= changed(src) <= 45:
                    continue
                adds = patch_lines(src, "+")
                logic = [a for a in adds if re.search(r"\b(if|for|while|return|except|with|and|or|not|lambda)\b|==|\[", a[1])]
                if len(logic) < 3:
                    continue
                if survives(repo, head, src):
                    out.append({"repo": repo, "license": REPOS[repo], "head": head,
                                "checked": dt.date.today().isoformat(), "size": changed(src),
                                "original": slim(c, repo)})
                    kept += 1
            if kept >= 8:
                break
        print(f"{repo}: {kept} clean", flush=True)
        (OUT / "clean.json").write_text(json.dumps(out, indent=1), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args in (["--help"], ["-h"]):
        print(__doc__.strip())
        return 0
    commands = {"bugs": bugs, "clean": clean}
    if len(args) != 1 or args[0] not in commands:
        print(__doc__.strip())
        return 2
    try:
        return commands[args[0]]() or 0
    except (gh.BadToken, gh.RateLimited, gh.DamagedCache, gh.Unreachable, NotAList) as err:
        print(err, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
