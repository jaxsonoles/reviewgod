"""Shared helpers for the tool tests: a pretend GitHub, so no test uses the network."""
from __future__ import annotations

import contextlib
import copy
import datetime as dt
import http.client
import ssl
import sys
import tempfile
import urllib.error
from collections.abc import Iterator
from email.message import Message
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import build_cases  # noqa: E402
import gh  # noqa: E402

_diff_file = build_cases.diff_file
_api, _raw = gh.api, gh.raw

REPO = "pallets/click"
PARENT, ORIGINAL, FIX_PARENT, FIX, HEAD = (pair * 20 for pair in ("a1", "b2", "c3", "d4", "e5"))
PATH = "src/click/core.py"

BEFORE = "def total(items):\n    if items is None:\n        return 0\n    return sum(items)\n"
BROKEN = "def total(items):\n    return sum(items)\n"


def commit(sha: str, message: str, date: str, files: list[str], parents: list[str]) -> dict:
    return {
        "sha": sha,
        "commit": {"message": message, "committer": {"date": date}},
        "parents": [{"sha": p} for p in parents],
        "files": [{"filename": f, "additions": 1, "deletions": 1, "status": "modified", "patch": ""} for f in files],
    }


def given(path: str, found: object) -> object:
    """What GitHub has, unless that is a number: then it is an answer such as 451, raised as gh does."""
    if isinstance(found, int):
        raise gh.NotFound(path) from urllib.error.HTTPError(path, found, "refused", None, None)
    return found


class FakeGitHub:
    """Answers gh.api and gh.raw from dictionaries. Anything not in them is a 404, and a number is what GitHub answers instead."""

    def __init__(self) -> None:
        self.responses: dict[str, object] = {}
        self.files: dict[tuple[str, str], str | bytes | int] = {}
        self.others: list[tuple[str, dict]] = []  # what build_cases.others() finds, for the tests that put it in its place
        self.asked: list[str] = []
        # What was asked for past the cache. A request with `trust` may come from the cache, so the guard in api() lets it
        # through: a test of something that must be fresh looks here.
        self.fresh: list[str] = []

    def add_commit(self, c: dict, repo: str = REPO) -> None:
        self.responses[f"repos/{repo}/commits/{c['sha']}"] = c

    def compare(self, sha: str, branch: str, status: str, repo: str = REPO) -> None:
        """How a branch differs from a commit: it is "ahead" of a commit in its history, and has "diverged" from any other."""
        self.responses[f"repos/{repo}/compare/{sha}...{branch}"] = {"status": status}

    def api(self, path: str, /, use_cache: bool = True, trust: object = None, **params) -> object:
        self.asked.append(path)
        if not use_cache:
            self.fresh.append(path)
        if path.endswith(("/commits/HEAD", "/license")) and use_cache and not (trust and path.endswith("/license")):
            raise AssertionError("a cached HEAD or licence can be days old")
        if path not in self.responses:
            raise gh.NotFound(path)
        return copy.deepcopy(given(path, self.responses[path]))

    def raw(self, repo: str, sha: str, path: str, use_cache: bool = True) -> str:
        self.asked.append(f"{repo}@{sha}:{path}")
        if sha == "HEAD":
            if use_cache:
                raise AssertionError("a cached HEAD can be days old")
            sha = self.responses[f"repos/{repo}/commits/HEAD"]["sha"]
        if (sha, path) not in self.files:
            raise gh.NotFound(path)
        found = given(path, self.files[(sha, path)])
        return found.decode("utf-8") if isinstance(found, bytes) else found  # as gh.raw does


def github() -> FakeGitHub:
    """A guard clause is removed in one commit and put back 12 days later in another."""
    hub = FakeGitHub()
    hub.add_commit(commit(ORIGINAL, "Drop a redundant check (#77)\n\nIt is never None.",
                          "2020-01-01T12:00:00Z", [PATH, "tests/test_core.py"], [PARENT]))
    hub.add_commit(commit(FIX, "Handle None again\n\nCallers do pass None\nwhen the option is unset.",
                          "2020-01-13T18:00:00Z", [PATH], [FIX_PARENT]))
    hub.responses[f"repos/{REPO}/commits/HEAD"] = {"sha": HEAD}
    for sha in (ORIGINAL, FIX):
        hub.compare(sha, "HEAD", "ahead")
    hub.responses[f"repos/{REPO}/license"] = {
        "path": "LICENSE.txt", "html_url": f"https://github.com/{REPO}/blob/main/LICENSE.txt"}
    hub.files = {
        (PARENT, PATH): BEFORE, (ORIGINAL, PATH): BROKEN,
        (FIX_PARENT, PATH): BROKEN, (FIX, PATH): BEFORE,
        (HEAD, PATH): BROKEN, (HEAD, "LICENSE.txt"): "BSD licence\r\ntext\r\n",
    }
    return hub


def bug(**changes) -> dict:
    a = {
        "id": "click-total-none", "kind": "bug", "repo": REPO, "original": ORIGINAL, "fix": FIX, "outcome": "hotfix",
        "show": [PATH], "prompt": "total() adds up the items it is given.", "hint": "What can items be?",
        "category": "none-handling", "difficulty": 1,
        "answer": [{"path": PATH, "side": "old", "line": 2, "code": "if items is None:"}],
        "near": [{"path": PATH, "side": "new", "line": 2, "code": "return sum(items)"}],
        "diagnosis": {"question": "What breaks?", "correct": 1,
                      "options": ["Empty lists crash", "None now crashes", "The total is wrong"]},
        "happened": "Callers passed None and it crashed.", "why": "sum(None) raises a TypeError.",
        "quote": "Callers do pass None when the option is unset.", "lesson": "Ask who relies on a guard.",
    }
    a.update(changes)
    return a


def clean(**changes) -> dict:
    a = {k: v for k, v in bug().items()
         if k not in ("fix", "outcome", "answer", "near", "quote", "category", "diagnosis")}
    a.update(id="click-total-simplify", kind="clean", **changes)
    return a


# Every way to get no answer, and what the tools say then. A number is the status GitHub answers with. An error is raised where
# the connection is made, and one in a list only while the answer is read, where Python does not put it in a URLError.
NO_ANSWER = {
    "the name is not found": (urllib.error.URLError(OSError("getaddrinfo failed")), "GitHub could not be reached after 6 tries"),
    "too slow": (TimeoutError(), "GitHub could not be reached after 6 tries"),
    "no route while reading": ([OSError(101, "Network is unreachable")], "GitHub could not be reached after 6 tries"),
    "a bad record while reading": ([ssl.SSLError(1, "bad record mac")], "GitHub could not be reached after 6 tries"),
    "TLS cut off while reading": ([ssl.SSLEOFError(8, "EOF occurred")], "GitHub could not be reached after 6 tries"),
    "reset while reading": ([ConnectionResetError()], "GitHub could not be reached after 6 tries"),
    "half an answer": ([http.client.IncompleteRead(b"{", 10)], "GitHub could not be reached after 6 tries"),
    "a bad status line": (http.client.BadStatusLine("<html>\r\n<body>"), "GitHub could not be reached after 6 tries"),
    "400": (400, "GitHub answered with status 400 after 1 try"),
    "403": (403, "GitHub answered with status 403 after 1 try, so it may not accept the token for this"),
    "409": (409, "GitHub answered with status 409 after 1 try"),
    "429": (429, "GitHub answered with status 429 after 6 tries"),
    "500": (500, "GitHub answered with status 500 after 6 tries"),
}


@contextlib.contextmanager
def full_temp_folder(nth: int = 0) -> Iterator[None]:
    """The real diff_file on a full disk: this write of the files for git ends half way, counted from 1. With 0 there is no room for
    their folder, which Python tells as a temp folder that is not there."""
    real, writes = Path.write_text, []

    def write_text(path: Path, text: str, **options) -> int:
        if path.name not in ("a.py", "b.py", "attributes", "config"):
            return real(path, text, **options)
        writes.append(path)
        if len(writes) == nth:
            real(path, text[:5], **options)
            raise OSError(28, "No space left on device")
        return real(path, text, **options)

    no_folder = FileNotFoundError(2, "No usable temporary directory found in ['/tmp']")
    with mock.patch.object(build_cases, "diff_file", _diff_file), mock.patch.object(Path, "write_text", write_text), \
            mock.patch.object(tempfile, "TemporaryDirectory", side_effect=no_folder) if not nth else contextlib.nullcontext():
        yield


@contextlib.contextmanager
def no_answer(failure: object) -> Iterator[None]:
    """The real client on a network where every request fails in one of the ways above. It does not wait between its tries."""
    def urlopen(req, timeout=None):
        if isinstance(failure, int):
            raise urllib.error.HTTPError(req.full_url, failure, "no", Message(), None)
        if isinstance(failure, list):
            answer = mock.MagicMock()
            answer.__enter__.return_value.read.side_effect = failure[0]
            return answer
        raise failure

    with tempfile.TemporaryDirectory() as cache, mock.patch.object(gh, "CACHE", Path(cache)), \
            mock.patch.object(gh, "api", _api), mock.patch.object(gh, "raw", _raw), mock.patch.object(gh, "_token", "ghp_pretend"), \
            mock.patch.object(gh, "_requests", 0), \
            mock.patch("urllib.request.urlopen", urlopen), mock.patch("time.sleep"):
        yield


def frozen(moment: str) -> SimpleNamespace:
    """A stand-in for the datetime module, stopped at one moment in UTC."""
    at = dt.datetime.fromisoformat(moment).replace(tzinfo=dt.timezone.utc)

    class Date(dt.date):
        @classmethod
        def today(cls):
            return dt.date(at.year, at.month, at.day)

    class DateTime(dt.datetime):
        @classmethod
        def now(cls, tz=None):
            return at.astimezone(tz)

    return SimpleNamespace(date=Date, datetime=DateTime, timezone=dt.timezone, timedelta=dt.timedelta, time=dt.time)


_diffs: dict[tuple, dict] = {}


def remembered_diffs(hub: FakeGitHub):
    """The real diff_file, run once for each pair of file contents: starting git is slow."""
    def diff_file(repo: str, old_sha: str, new_sha: str, path: str) -> dict:
        key = (hub.files.get((old_sha, path)), hub.files.get((new_sha, path)), path)
        if key not in _diffs:
            _diffs[key] = _diff_file(repo, old_sha, new_sha, path)
        return copy.deepcopy(_diffs[key])
    return diff_file
