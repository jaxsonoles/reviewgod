"""Tiny cached GitHub client. Standard library only.

Auth: uses GITHUB_TOKEN if set, otherwise asks the GitHub CLI (`gh auth token`).
Every response is cached under tools/.cache so reruns are free and repeatable.
"""
from __future__ import annotations

import contextlib
import datetime as dt
import email.utils
import gzip
import hashlib
import http.client
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from collections.abc import Callable
from pathlib import Path

CACHE = Path(__file__).parent / ".cache"
API = "https://api.github.com/"
_token: str | None = None
_search_lock = threading.Lock()
_cache_lock = threading.Lock()
_last_search = 0.0
_requests = 0
_not_kept = False  # whether this run has said that an answer cannot be put in the cache
_REFUSED = re.compile(rb"__(404|422|451)__")


class NotFound(Exception):
    """GitHub refused to give this. `cached` is whether it did so in an earlier run, and was not asked again."""

    def __init__(self, url: str, cached: bool = False) -> None:
        super().__init__(url)
        self.cached = cached


class BadToken(Exception):
    """Not an Unreachable: the miner takes that for one failed search and goes on to the next repository."""


class RateLimited(Exception):
    """GitHub asks for a longer wait than CASES_MAX_WAIT allows. Not an Unreachable, for the same reason."""


class TooManyRequests(RateLimited):
    """This run has made as many requests to the API as CASES_MAX_REQUESTS allows."""


class Unreachable(RuntimeError):
    """The network or GitHub gave no answer to use. The miner takes that for one failed search and goes on to the next repository.
    The tools catch only this class: a RuntimeError of another kind is a fault in the code and stays loud.
    `what` is safe to print under --blind. The whole text also has the address, which can name the commit.
    `not_allowed` is whether GitHub did answer, with a 403 that is about who asks and not about a limit."""

    def __init__(self, url: str, tries: int, err: Exception) -> None:
        after = f"after {tries} {'try' if tries == 1 else 'tries'}"
        # Files are asked for without the token, and a used up limit has another cause.
        self.not_allowed = isinstance(err, urllib.error.HTTPError) and err.code == 403 and url.startswith(API) and not _limited(err)
        if isinstance(err, urllib.error.HTTPError):
            self.what = f"GitHub answered with status {err.code} {after}"
            if self.not_allowed:
                self.what += ", so it may not accept the token for this"
            detail = f"asked for {url}"
        else:
            self.what = f"GitHub could not be reached {after}"
            reason = err.reason if isinstance(getattr(err, "reason", None), Exception) else err
            # On one line, and with its kind, because a timeout can have no text of its own.
            text = " ".join(str(reason).split())
            detail = f"{type(reason).__name__}{': ' * bool(text)}{text}, asked for {url}"
        super().__init__(f"{self.what} ({detail})")


class DamagedCache(Exception):
    """A file in the cache is not what was put there: it was cut off, for example because the disk was full. Not an Unreachable,
    for the same reason as BadToken. The name of the file is made from a hash, so the text is safe to print under --blind."""

    def __init__(self, path: Path) -> None:
        super().__init__(f"{path} is damaged or cannot be read. Delete it and run this again: it is then asked from GitHub once more.")


def _said(err: urllib.error.HTTPError) -> bytes:
    """The text of a refusal, in small letters."""
    if not hasattr(err, "said"):  # it can be read only once
        try:
            err.said = err.read().lower()
        except (OSError, http.client.HTTPException):
            err.said = b""
    return err.said


def _limited(err: urllib.error.HTTPError) -> bool:
    """Whether a refusal says that it is about the number of requests, and not about who asks. The limit on many requests at
    once can come without either header, and then only the text says so."""
    if err.headers.get("Retry-After") or err.headers.get("X-RateLimit-Remaining") == "0":
        return True
    return b"rate limit" in _said(err)


def _asked_wait(err: urllib.error.HTTPError) -> int:
    """For how many seconds GitHub asks to wait, or 0 if it does not say so in a way that can be read. Retry-After is a number of
    seconds or a date. For the limit on many requests at once, which can come without a header, its documentation asks for a
    minute at least."""
    now = int(time.time())
    wait = 0
    after = err.headers.get("Retry-After") or ""
    try:
        wait = int(after)
    except ValueError:
        with contextlib.suppress(ValueError, OverflowError):
            date = email.utils.parsedate_to_datetime(after)
            # A date without a time zone is in UTC, and not in the time of this computer.
            wait = int((date if date.tzinfo else date.replace(tzinfo=dt.timezone.utc)).timestamp()) - now
    if err.headers.get("X-RateLimit-Remaining") == "0":
        with contextlib.suppress(ValueError):
            wait = max(wait, int(err.headers.get("X-RateLimit-Reset") or 0) - now + 2)
    if not wait and err.code in (403, 429) and b"secondary rate limit" in _said(err):
        wait = 60
    return wait


_NO_TOKEN = "No working GitHub token. Set GITHUB_TOKEN or install the GitHub CLI (gh) and run `gh auth login`."


def token() -> str:
    global _token
    if _token is None:
        found = os.environ.get("GITHUB_TOKEN", "").strip()
        if not found:
            try:
                found = subprocess.run(
                    ["gh", "auth", "token"], capture_output=True, text=True, check=True
                ).stdout.strip()
            except (FileNotFoundError, subprocess.CalledProcessError):
                raise BadToken(_NO_TOKEN) from None
        # Python's own error for a header it cannot send quotes the whole header, token and all.
        if not re.fullmatch(r"[!-~]+", found):
            raise BadToken("the GitHub token is empty or has a space, line break or other character no token has")
        _token = found
    return _token


TRIES = 6


def _cache_path(key: str) -> Path:
    return CACHE / (hashlib.sha256(key.encode()).hexdigest()[:40] + ".gz")


def _keep(path: Path, data: bytes) -> None:
    """Put an answer in the cache: all of it, or nothing. It is written next to its place under a name that no other thread or
    run uses, and moved there when it is whole. The answer is in hand, and the cache only saves asking for it again, so a disk
    that is full does not stop the run: that is said once, in words that are safe to print under --blind."""
    global _not_kept
    new = path.with_name(f"{path.name}.{os.getpid()}-{threading.get_ident()}.new")
    try:
        CACHE.mkdir(exist_ok=True)
        new.write_bytes(gzip.compress(data))
        # Windows does not move a file onto one that is open. The lock keeps the threads of this run apart. If another program
        # has the file open, what was there stays.
        with _cache_lock, contextlib.suppress(PermissionError):
            os.replace(new, path)
    except OSError as err:
        with _cache_lock:
            told, _not_kept = _not_kept, True
        if not told:
            print(f"Answers from GitHub cannot be kept in {CACHE} ({err.strerror or type(err).__name__}). "
                  "This run goes on without that, and the next one asks for them again.", file=sys.stderr)
    finally:
        with contextlib.suppress(OSError):
            new.unlink(missing_ok=True)


def _kept(path: Path) -> bytes:
    """What is in a cache file. Another run with the same cache can be moving a new answer into its place at this very moment,
    which Windows answers with a refusal. That is over in an instant, so it is no damage unless it lasts."""
    for pause in (0.02, 0.1, 0.5, None):
        try:
            with _cache_lock:
                return path.read_bytes()
        except PermissionError:
            if pause is None:
                raise
            time.sleep(pause)
    raise AssertionError("not reached")


def _fetch(url: str, accept: str, use_cache: bool, trust: Callable[[bytes], bool] | None = None) -> bytes:
    global _requests
    path = _cache_path(accept + " " + url)
    if use_cache and path.exists():
        try:
            packed = _kept(path)
            data = gzip.decompress(packed)
        except (OSError, EOFError, zlib.error) as err:
            raise DamagedCache(path) from err
        if not packed:  # gzip takes a file with nothing in it for an empty text
            raise DamagedCache(path)
        refused = _REFUSED.fullmatch(data)
        if trust and (refused or not trust(data)):
            pass  # ask again
        elif refused:
            # Raised from the same kind of error as the first time, so callers can still tell a
            # missing file (404) from one that is blocked (451) or refused (422).
            raise NotFound(url, cached=True) from urllib.error.HTTPError(url, int(refused[1]), "cached", None, None)
        else:
            return data
    req = urllib.request.Request(
        url, headers={"Accept": accept, "User-Agent": "got-through-miner"}
    )
    if url.startswith(API):
        req.add_header("Authorization", f"Bearer {token()}")
    # CI sets this, so that one pull request cannot use up the requests of all the others. Tries count too.
    most = os.environ.get("CASES_MAX_REQUESTS")
    for attempt in range(TRIES):
        if url.startswith(API):
            if most and _requests >= int(most):
                raise TooManyRequests(f"Stopped after {_requests} requests to GitHub, the most this run may make.")
            _requests += 1
        try:
            with urllib.request.urlopen(req, timeout=40) as res:
                data = res.read()
            break
        except urllib.error.HTTPError as err:
            if err.code == 401:
                raise BadToken(_NO_TOKEN) from None
            if err.code in (404, 422, 451):
                _keep(path, b"__%d__" % err.code)
                raise NotFound(url) from err
            # A 403 that is not about a limit is the same however often it is asked.
            if err.code == 429 or err.code >= 500 or (err.code == 403 and _limited(err)):
                wait = _asked_wait(err)
                # CI sets this: a job that sleeps until its time is up is stopped without a word of explanation.
                longest = os.environ.get("CASES_MAX_WAIT")
                if longest and wait > int(longest):
                    raise RateLimited(f"GitHub's request limit is used up. It is lifted in about {wait // 60 + 1} minutes.") from None
                last = err
                if attempt < TRIES - 1:  # there is nothing to wait for after the last one
                    time.sleep(min(max(wait, 3 * (attempt + 1)), 900))
                continue
            raise Unreachable(url, attempt + 1, err) from err
        except http.client.InvalidURL:
            raise  # the address is wrong, not the network
        except (OSError, http.client.HTTPException) as err:
            # URLError is only what goes wrong before the answer comes. A connection lost while it is read is a plain OSError, or an
            # HTTPException when what did come is no whole answer.
            last = err
            if attempt < TRIES - 1:
                time.sleep(2 * (attempt + 1))
    else:
        raise Unreachable(url, attempt + 1, last) from last
    _keep(path, data)
    return data


def _json(url: str, use_cache: bool, trust: Callable[[dict | list], bool] | None = None) -> dict | list:
    accept = "application/vnd.github+json"

    def read(data: bytes) -> dict | list:
        try:
            return json.loads(data)
        except ValueError as err:
            raise DamagedCache(_cache_path(accept + " " + url)) from err

    return read(_fetch(url, accept, use_cache, trust and (lambda data: trust(read(data)))))


def api(path: str, /, use_cache: bool = True, trust: Callable[[dict | list], bool] | None = None, **params) -> dict | list:
    """The answer to a request. `trust` says whether a cached answer still holds: if not, or if it was "not found", GitHub is
    asked again, once."""
    url = API + path.lstrip("/")
    if params:
        url += "?" + urllib.parse.urlencode(params)
    return _json(url, use_cache, trust)


def search_commits(query: str, page: int = 1) -> dict:
    """Commit search is limited to 30 requests a minute, so pace uncached calls."""
    global _last_search
    url = API + "search/commits?" + urllib.parse.urlencode(
        {"q": query, "per_page": 100, "page": page}
    )
    if not _cache_path("application/vnd.github+json " + url).exists():
        with _search_lock:
            time.sleep(max(0.0, 2.2 - (time.time() - _last_search)))
            _last_search = time.time()
    return _json(url, True)


def commit(repo: str, sha: str) -> dict:
    return api(f"repos/{repo}/commits/{sha}")


def head(repo: str) -> str:
    """The newest commit of the main branch. Always asked for again: a cached answer can be days old."""
    return api(f"repos/{repo}/commits/HEAD", use_cache=False)["sha"]


def raw(repo: str, sha: str, path: str, use_cache: bool = True) -> str:
    """The file exactly as it was at that commit. For a branch or HEAD, turn the cache off: the file can change."""
    url = f"https://raw.githubusercontent.com/{repo}/{sha}/{urllib.parse.quote(path)}"
    return _fetch(url, "text/plain", use_cache).decode("utf-8")
