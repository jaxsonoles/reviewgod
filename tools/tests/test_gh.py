"""gh.py: the cached GitHub client. The network, the GitHub CLI and the clock are all pretend."""
import contextlib
import email.utils
import gzip
import http.client
import io
import json
import re
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.error
from email.message import Message
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import fakes  # noqa: F401  (puts tools/ on the path)
import gh

TOKEN = "ghp_secret123"
URL = gh.API + "repos/a/b"


def reply(body):
    return io.BytesIO(body if isinstance(body, bytes) else body.encode() if isinstance(body, str) else json.dumps(body).encode())


def error(code, body=None, **headers):
    h = Message()
    for name, value in headers.items():
        h[name.replace("_", "-")] = str(value)
    return urllib.error.HTTPError(URL, code, "nope", h, None if body is None else io.BytesIO(body))


class GhCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache = Path(tmp.name, "cache")
        self.replies = []
        self.requests = []
        self.slept = []
        self.now = 1_000_000.0
        self.cli = mock.Mock(return_value=SimpleNamespace(stdout="from-the-cli\n"))

        def urlopen(req, timeout=None):
            self.assertIsNotNone(timeout, "a request without a timeout can hang for ever")
            self.requests.append(req)
            self.assertTrue(self.replies, f"unexpected request for {req.full_url}")
            answer = self.replies.pop(0)
            if isinstance(answer, BaseException):
                raise answer
            return answer

        def sleep(seconds):
            self.assertGreaterEqual(seconds, 0)
            self.slept.append(seconds)
            self.now += seconds

        for patch in (
            mock.patch.object(gh, "CACHE", self.cache), mock.patch.object(gh, "_token", None),
            mock.patch.object(gh, "_last_search", 0.0), mock.patch.object(gh, "_requests", 0), mock.patch("urllib.request.urlopen", urlopen),
            mock.patch.object(gh, "_not_kept", False),
            mock.patch("subprocess.run", self.cli), mock.patch("time.sleep", sleep), mock.patch("time.time", lambda: self.now),
            mock.patch.dict("os.environ", {"GITHUB_TOKEN": TOKEN}),
        ):
            patch.start()
            self.addCleanup(patch.stop)


class TokenTests(GhCase):
    def test_the_environment_variable_comes_before_the_github_cli(self):
        self.assertEqual(gh.token(), TOKEN)
        self.cli.assert_not_called()

    def test_without_the_variable_the_github_cli_is_asked_once(self):
        for value in (None, "", "\n"):
            with self.subTest(value=value), mock.patch.object(gh, "_token", None), mock.patch.dict("os.environ"):
                gh.os.environ.pop("GITHUB_TOKEN")
                if value is not None:
                    gh.os.environ["GITHUB_TOKEN"] = value
                self.cli.reset_mock()
                self.assertEqual([gh.token(), gh.token()], ["from-the-cli"] * 2)
                self.cli.assert_called_once()
                self.assertEqual(self.cli.call_args.args[0], ["gh", "auth", "token"])

    def test_a_github_cli_that_is_not_signed_in_is_an_error(self):
        gh.os.environ.pop("GITHUB_TOKEN")
        self.cli.side_effect = subprocess.CalledProcessError(1, ["gh", "auth", "token"])
        with self.assertRaises(gh.BadToken) as caught:
            gh.api("repos/a/b")
        message = str(caught.exception)
        self.assertNotIn("\n", message)
        self.assertIn("GITHUB_TOKEN", message)
        self.assertEqual(self.requests, [])

    def test_without_token_and_github_cli_a_plain_error_says_how_to_set_a_token(self):
        gh.os.environ.pop("GITHUB_TOKEN")
        self.cli.side_effect = FileNotFoundError("gh")
        with self.assertRaises(gh.BadToken) as caught:
            gh.api("repos/a/b")
        message = str(caught.exception)
        self.assertNotIn("\n", message)
        self.assertIn("GITHUB_TOKEN", message)
        self.assertEqual(self.requests, [])

    def test_a_refused_token_401_raises_the_same_plain_error_without_leaking_the_token(self):
        gh.os.environ.pop("GITHUB_TOKEN")
        self.cli.side_effect = FileNotFoundError("gh")
        with self.assertRaises(gh.BadToken) as missing:
            gh.token()
        gh.os.environ["GITHUB_TOKEN"] = TOKEN
        self.replies = [error(401)]
        with self.assertRaises(gh.BadToken) as refused:
            gh.api("repos/a/b")
        self.assertEqual(str(refused.exception), str(missing.exception))
        self.assertNotIn(TOKEN, str(refused.exception))
        self.assertEqual(self.slept, [])
        self.assertFalse(self.cache.exists() and list(self.cache.iterdir()))

    def test_the_token_is_sent_to_the_api_and_nowhere_else(self):
        self.replies = [reply({}), reply(b"x = 1\n")]
        gh.api("repos/a/b")
        gh.raw("a/b", "abc", "x.py")
        self.assertEqual(self.requests[0].get_header("Authorization"), f"Bearer {TOKEN}")
        self.assertTrue(self.requests[1].full_url.startswith("https://raw.githubusercontent.com/"))
        self.assertNotIn(TOKEN, str(self.requests[1].header_items()))

    def test_the_token_is_never_in_an_error_or_in_the_cache(self):
        failures = ([error(404)], [error(401)], [error(500)] * 6, [urllib.error.URLError("no route")] * 6)
        for i, answers in enumerate(failures):
            self.replies = list(answers)
            with self.subTest(i=i), self.assertRaises(Exception) as caught:
                gh.api(f"repos/a/{i}")
            e = caught.exception
            while e:
                self.assertNotIn(TOKEN, f"{e} {e!r}")
                e = e.__cause__ or e.__context__
        self.replies = [reply({"ok": True})]
        gh.api("repos/a/b")
        self.assertTrue(list(self.cache.iterdir()))
        for f in self.cache.iterdir():
            self.assertNotIn(TOKEN, f.name)
            self.assertNotIn(TOKEN.encode(), gzip.decompress(f.read_bytes()))

    # Python's HTTP client refuses a header with a line end, and its message quotes the whole
    # header. build_cases catches ValueError and prints it.
    def test_a_token_with_a_stray_line_end_is_not_printed_in_the_error(self):
        gh.os.environ["GITHUB_TOKEN"] = TOKEN + "\n"

        def urlopen(req, timeout=None):  # what the real one does with headers before it connects
            connection = http.client.HTTPSConnection("api.github.com")
            connection.putrequest("GET", "/")
            for name, value in req.header_items():
                connection.putheader(name, value)
            return reply({})

        with mock.patch("urllib.request.urlopen", urlopen):
            self.assertEqual(gh.api("repos/a/b"), {})
            for inside in (TOKEN + "\nmore", TOKEN + " more", TOKEN + "\u2026"):
                gh.os.environ["GITHUB_TOKEN"] = inside
                with self.subTest(inside=inside), mock.patch.object(gh, "_token", None):
                    with self.assertRaisesRegex(gh.BadToken, "GitHub token") as caught:
                        gh.api("repos/a/other")
                    self.assertNotIn(TOKEN, str(caught.exception))


class CacheTests(GhCase):
    def test_a_response_is_fetched_once_and_then_read_from_the_cache(self):
        self.replies = [reply({"n": 1})]
        self.assertEqual([gh.api("repos/a/b"), gh.api("repos/a/b"), gh.api("/repos/a/b")], [{"n": 1}] * 3)
        self.assertEqual(len(self.requests), 1)

    def test_the_cache_can_be_passed_by_and_is_then_refreshed(self):
        self.replies = [reply({"n": 1}), reply({"n": 2})]
        gh.api("repos/a/b")
        self.assertEqual(gh.api("repos/a/b", use_cache=False), {"n": 2})
        self.assertEqual(gh.api("repos/a/b"), {"n": 2})

    def test_the_newest_commit_is_never_taken_from_the_cache(self):
        self.replies = [reply({"sha": "old"}), reply({"sha": "new"})]
        self.assertEqual([gh.head("a/b"), gh.head("a/b")], ["old", "new"])
        self.assertEqual(self.requests[0].full_url, URL + "/commits/HEAD")

    def test_different_questions_are_cached_apart(self):
        self.replies = [reply({"n": i}) for i in range(4)]
        gh.api("repos/a/b")
        gh.api("repos/a/c")
        gh.api("repos/a/b", page=1)
        gh.api("repos/a/b", page=2)
        self.assertEqual(len(self.requests), 4)
        self.assertEqual(self.requests[3].full_url, URL + "?page=2")

    def test_the_same_address_asked_for_in_another_format_is_cached_apart(self):
        self.assertNotEqual(gh._cache_path("text/plain " + URL), gh._cache_path("application/json " + URL))

    def test_cache_files_have_short_names_that_are_safe_on_every_system(self):
        for key in ("", URL, "a" * 5000, "../../etc/passwd", "naïve 雪"):
            path = gh._cache_path(key)
            with self.subTest(key=key[:20]):
                self.assertEqual(path.parent, self.cache)
                self.assertRegex(path.name, r"^[0-9a-f]{40}\.gz$")

    def test_the_commit_and_raw_helpers_ask_for_the_right_addresses(self):
        self.replies = [reply({"sha": "abc"}), reply("s = '雪'\r\n".encode())]
        self.assertEqual(gh.commit("a/b", "abc"), {"sha": "abc"})
        self.assertEqual(gh.raw("a/b", "abc", "dir name/x#1.py"), "s = '雪'\r\n")
        self.assertEqual([r.full_url for r in self.requests], [
            gh.API + "repos/a/b/commits/abc", "https://raw.githubusercontent.com/a/b/abc/dir%20name/x%231.py"])


class CacheWriteTests(GhCase):
    def kept(self):
        return {p.name: gzip.decompress(p.read_bytes()) for p in self.cache.iterdir()} if self.cache.exists() else {}

    def test_a_write_that_fails_half_way_leaves_the_cache_as_it_was_and_the_run_goes_on(self):
        def half(path, data):
            with open(path, "wb") as f:
                f.write(data[:len(data) // 2])
            raise OSError(28, "No space left on device")

        def write_fails():
            self.replies = [reply({"n": 2}), error(404)]
            with mock.patch.object(Path, "write_bytes", half), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(gh.api("repos/a/b", use_cache=False), {"n": 2})
                with self.assertRaises(gh.NotFound):
                    gh.api("repos/a/b", use_cache=False)

        write_fails()
        self.assertEqual([p.name for p in self.cache.iterdir()], [])
        self.replies = [reply({"n": 1})]
        gh.api("repos/a/b")
        before = self.kept()
        self.assertEqual(list(before.values()), [b'{"n": 1}'])
        write_fails()
        self.assertEqual(self.kept(), before)

    def test_that_answers_cannot_be_kept_is_said_once_on_one_line_that_names_no_commit(self):
        full, no_folder = OSError(28, "No space left on device"), PermissionError(13, "Permission denied")
        for call, failure in (("write_bytes", full), ("mkdir", no_folder)):
            self.replies, err = [reply({"n": i}) for i in range(3)], io.StringIO()
            with self.subTest(call), mock.patch.object(gh, "_not_kept", False), mock.patch.object(Path, call, side_effect=failure), \
                    contextlib.redirect_stderr(err):
                self.assertEqual([gh.api(f"repos/a/{i}") for i in range(3)], [{"n": i} for i in range(3)])
                self.assertEqual(err.getvalue(), f"Answers from GitHub cannot be kept in {self.cache} ({failure.strerror}). "
                                                 "This run goes on without that, and the next one asks for them again.\n")

    def test_a_file_that_another_program_has_open_stays_and_the_answer_is_still_given(self):
        """Windows refuses to move a file onto one that is open."""
        self.replies = [reply({"n": 1}), reply({"n": 2}), error(404), reply({"n": 3})]
        gh.api("repos/a/b")
        before = self.kept()
        with mock.patch("os.replace", side_effect=PermissionError(13, "Access is denied")) as replace:
            self.assertEqual(gh.api("repos/a/b", use_cache=False), {"n": 2})
            with self.assertRaises(gh.NotFound):
                gh.api("repos/a/b", use_cache=False)
            self.assertEqual(gh.api("repos/a/c"), {"n": 3})
        self.assertEqual(replace.call_count, 3)
        self.assertEqual(self.kept(), before)

    def test_two_threads_can_write_the_same_file_at_once(self):
        write, both_written, answers = Path.write_bytes, threading.Barrier(2, timeout=30), []
        self.replies = [reply({"n": 1}), reply({"n": 1})]

        def together(path, data):
            write(path, data)
            both_written.wait()  # neither file is moved before both are there

        threads = [threading.Thread(target=lambda: answers.append(gh.api("repos/a/b", use_cache=False))) for _ in range(2)]
        with mock.patch.object(Path, "write_bytes", together):
            for t in threads:
                t.start()
            for t in threads:
                t.join()
        self.assertEqual(answers, [{"n": 1}] * 2)
        self.assertEqual(list(self.kept().values()), [b'{"n": 1}'])

    def test_no_thread_reads_a_file_while_another_moves_one_into_place(self):
        """On Windows each of the two can fail while the other is at it, and a file that cannot be read is told as damaged."""
        held = []

        def watched(name, real):
            def call(*args):
                held.append((name, gh._cache_lock.locked()))
                return real(*args)
            return call

        self.replies = [reply({"n": 1})]
        with mock.patch("os.replace", watched("move", gh.os.replace)), mock.patch.object(Path, "read_bytes", watched("read", Path.read_bytes)):
            self.assertEqual([gh.api("repos/a/b"), gh.api("repos/a/b")], [{"n": 1}] * 2)
        self.assertEqual(held, [("move", True), ("read", True)])


class OtherRunTests(GhCase):
    """Two runs can share one cache. On Windows a file cannot be read in the instant in which the other run moves a new one into
    its place."""

    def refused(self, times):
        read, left = Path.read_bytes, [PermissionError(13, "Access is denied")] * times

        def busy(path):
            if left:
                raise left.pop()
            return read(path)
        return mock.patch.object(Path, "read_bytes", busy)

    def test_a_file_that_another_run_is_just_replacing_is_read_a_moment_later(self):
        self.replies = [reply({"n": 1})]
        gh.api("repos/a/b")
        for times in (1, 3):
            self.slept.clear()
            with self.subTest(times=times), self.refused(times):
                self.assertEqual(gh.api("repos/a/b"), {"n": 1})
                self.assertEqual(len(self.slept), times)
                self.assertLess(sum(self.slept), 1)
        self.assertEqual(len(self.requests), 1)

    def test_a_file_that_stays_refused_is_told_as_damaged(self):
        self.replies = [reply({"n": 1})]
        gh.api("repos/a/b")
        with self.refused(4), self.assertRaises(gh.DamagedCache):
            gh.api("repos/a/b")
        self.assertEqual(len(self.requests), 1)


class DamagedCacheTests(GhCase):
    whole = gzip.compress(b'{"n": 1, "text": "long enough to be cut in the middle"}')
    damaged = {"empty": b"", "cut off": whole[:-12], "cut off in its first bytes": whole[:5], "not gzip": b'{"n": 1}',
               "changed inside": whole[:12] + b"\xff\xff\xff" + whole[15:], "another check sum": whole[:-8] + b"\0" * 8}

    def refused(self, path, call):
        with self.assertRaises(gh.DamagedCache) as caught:
            call()
        self.assertTrue(str(caught.exception).startswith(f"{path} is damaged"), str(caught.exception))
        self.assertNotIn("\n", str(caught.exception))
        self.assertNotIn("a/b", str(caught.exception).replace(str(path), ""))
        self.assertEqual(self.requests, [])

    def test_a_file_that_is_not_what_was_put_there_is_named_and_github_is_not_asked(self):
        self.cache.mkdir()
        api = gh._cache_path("application/vnd.github+json " + URL)
        raw = gh._cache_path("text/plain https://raw.githubusercontent.com/a/b/abc/x.py")
        for name, data in self.damaged.items():
            with self.subTest(name):
                for path in (api, raw):
                    path.write_bytes(data)
                self.refused(api, lambda: gh.api("repos/a/b"))
                self.refused(api, lambda: gh.api("repos/a/b", trust=lambda found: True))
                self.refused(raw, lambda: gh.raw("a/b", "abc", "x.py"))

    def test_an_answer_of_the_api_that_is_not_json_is_named_too(self):
        self.cache.mkdir()
        search = gh.API + "search/commits?q=x&per_page=100&page=1"
        for url, call in ((URL, lambda: gh.api("repos/a/b")), (URL, lambda: gh.api("repos/a/b", trust=lambda found: True)),
                          (search, lambda: gh.search_commits("x"))):
            path = gh._cache_path("application/vnd.github+json " + url)
            for data in (b"", b'{"n": ', b"<html>", b"\xff\xfe\xfd"):
                with self.subTest(url=url, data=data):
                    path.write_bytes(gzip.compress(data))
                    self.refused(path, call)

    def test_once_it_is_deleted_github_is_asked_again(self):
        self.cache.mkdir()
        path = gh._cache_path("application/vnd.github+json " + URL)
        path.write_bytes(b"")
        self.refused(path, lambda: gh.api("repos/a/b"))
        path.unlink()
        self.replies = [reply({"n": 1})]
        self.assertEqual([gh.api("repos/a/b"), gh.api("repos/a/b")], [{"n": 1}] * 2)

    def test_an_empty_file_of_a_project_is_no_damage(self):
        self.replies = [reply(b"")]
        self.assertEqual([gh.raw("a/b", "abc", "__init__.py") for _ in range(2)], ["", ""])


class NotFoundTests(GhCase):
    def test_a_missing_page_raises_not_found_now_and_from_the_cache(self):
        for code in (404, 422, 451):
            self.replies = [error(code)]
            for _ in range(2):
                with self.subTest(code=code), self.assertRaises(gh.NotFound):
                    gh.api(f"repos/a/{code}")
        self.assertEqual(len(self.requests), 3)
        self.assertEqual(self.slept, [])

    def test_the_first_error_says_which_code_it_was(self):
        self.replies = [error(451)]
        with self.assertRaises(gh.NotFound) as caught:
            gh.api("repos/a/b")
        self.assertEqual(caught.exception.__cause__.code, 451)

    # build_cases.licences stops when a NOTICE file is blocked (451). If the cache forgot the code,
    # the next run would take the cached answer to mean there is no NOTICE.
    def test_the_cached_error_says_which_code_it_was(self):
        for code in (404, 422, 451):
            self.replies = [error(code)]
            for _ in range(2):
                with self.subTest(code=code), self.assertRaises(gh.NotFound) as caught:
                    gh.api(f"repos/a/{code}")
                self.assertEqual(getattr(caught.exception.__cause__, "code", None), code)
        self.assertEqual(len(self.requests), 3)


class RetryTests(GhCase):
    def test_errors_that_pass_are_retried_until_an_answer_comes(self):
        passing = (error(500), error(503), error(429), error(403, Retry_After=1), urllib.error.URLError("reset"), TimeoutError(), ConnectionResetError())
        for i, failure in enumerate(passing):
            self.replies = [failure, reply({"n": i})]
            with self.subTest(failure=repr(failure)):
                self.assertEqual(gh.api(f"repos/a/{i}"), {"n": i})
                self.assertGreater(self.slept.pop(), 0)

    def test_waits_grow_and_after_six_tries_it_gives_up_without_caching(self):
        self.replies = [error(500)] * 6
        with self.assertRaisesRegex(gh.Unreachable, r"^GitHub answered with status 500 after 6 tries \(asked for " + re.escape(URL)):
            gh.api("repos/a/b")
        self.assertEqual(len(self.requests), 6)
        self.assertEqual(self.slept, sorted(set(self.slept)))
        self.assertEqual(len(self.slept), 5, "there is nothing to wait for after the last try")

    def test_the_last_try_is_not_waited_after_whatever_went_wrong(self):
        for failure in (error(429, Retry_After=86400), urllib.error.URLError("reset"), TimeoutError()):
            self.slept.clear()
            self.replies = [failure] * 6
            with self.subTest(failure=repr(failure)), self.assertRaises(gh.Unreachable):
                gh.api("repos/a/b")
            self.assertEqual(len(self.slept), 5)
        self.assertFalse(self.cache.exists() and list(self.cache.iterdir()))

    def test_an_error_that_will_not_pass_is_raised_at_once(self):
        for code, expected in ((400, gh.Unreachable), (401, gh.BadToken), (409, gh.Unreachable)):
            self.replies = [error(code)]
            with self.subTest(code=code), self.assertRaises(expected):
                gh.api("repos/a/b")
        self.assertEqual(self.slept, [])

    def test_the_last_failure_is_the_one_that_is_told(self):
        for last, words in ((error(502), "GitHub answered with status 502 after 6 tries"),
                            (TimeoutError(), "GitHub could not be reached after 6 tries")):
            self.replies = [error(429), OSError("no route")] * 2 + [error(500), last]
            with self.subTest(words), self.assertRaises(gh.Unreachable) as caught:
                gh.api("repos/a/b")
            self.assertEqual(caught.exception.what, words)
            self.assertIs(caught.exception.__cause__, last)

    def test_the_reason_is_told_on_one_line_with_its_kind(self):
        for failure, reason in ((urllib.error.URLError(OSError("no route")), "OSError: no route"), (TimeoutError(), "TimeoutError"),
                                (urllib.error.URLError("no host given"), "URLError: <urlopen error no host given>"),
                                (http.client.BadStatusLine("a\r\nb"), "BadStatusLine: a b")):
            self.replies = [failure] * 6
            with self.subTest(reason), self.assertRaises(gh.Unreachable) as caught:
                gh.api("repos/a/b")
            self.assertEqual(str(caught.exception), f"GitHub could not be reached after 6 tries ({reason}, asked for {URL})")

    def test_only_a_refusal_that_can_be_about_the_token_says_so(self):
        about_the_token = "GitHub answered with status 403 after 1 try, so it may not accept the token for this"
        plain = "GitHub answered with status 403 after 6 tries"
        for headers, ask, words in (({}, lambda: gh.api("repos/a/b"), about_the_token),
                                    ({"Retry_After": 5}, lambda: gh.api("repos/a/b"), plain),
                                    ({"X_RateLimit_Remaining": 0, "X_RateLimit_Reset": 0}, lambda: gh.api("repos/a/b"), plain),
                                    ({}, lambda: gh.raw("a/b", "abc", "x.py"), "GitHub answered with status 403 after 1 try")):
            self.replies = [error(403, **headers)] * 6
            with self.subTest(headers=headers), self.assertRaises(gh.Unreachable) as caught:
                ask()
            self.assertEqual(caught.exception.what, words)

    def test_an_address_that_cannot_be_asked_for_is_not_told_as_a_fault_of_the_network(self):
        self.replies = [http.client.InvalidURL("control characters")]
        with self.assertRaises(http.client.InvalidURL):
            gh.api("repos/a/b")

    def test_retry_after_is_obeyed(self):
        self.replies = [error(429, Retry_After=60), reply({})]
        gh.api("repos/a/b")
        self.assertEqual(self.slept, [60])

    def away_from_utc(self):
        """Where the computer's own time is UTC, as on CI, a date read in the computer's time is the same as one read in UTC, and
        the test below could not tell them apart. Windows has no way to change it for one program: there the computer has to
        be set to another time, as most are."""
        if hasattr(time, "tzset"):
            patch = mock.patch.dict("os.environ", {"TZ": "EST5"})
            patch.start()
            time.tzset()
            self.addCleanup(time.tzset)
            self.addCleanup(patch.stop)

    def test_retry_after_can_be_a_date(self):
        self.away_from_utc()
        for after, slept in ((email.utils.formatdate(self.now + 60, usegmt=True), 60),
                             (email.utils.formatdate(self.now + 120), 60),  # without a time zone, which is UTC too
                             (email.utils.formatdate(self.now - 600, usegmt=True), 3)):
            self.slept.clear()
            self.replies = [error(429, Retry_After=after), reply({})]
            with self.subTest(after):
                gh.api("repos/a/b", use_cache=False)
                self.assertEqual(self.slept, [slept])

    def test_a_run_with_a_longest_wait_stops_at_a_date_that_is_later(self):
        gh.os.environ["CASES_MAX_WAIT"] = "120"
        self.replies = [error(403, Retry_After=email.utils.formatdate(self.now + 1800, usegmt=True))]
        with self.assertRaisesRegex(gh.RateLimited, "limit is used up. It is lifted in about 31 minutes"):
            gh.api("repos/a/b")
        self.assertEqual(self.slept, [])

    def test_a_time_that_cannot_be_read_is_waited_for_like_any_other_error(self):
        for headers in ({"Retry_After": "soon"}, {"Retry_After": "Mon, 99 Jan 2026 00:00:00 GMT"}, {"Retry_After": "9" * 5000},
                        {"Retry_After": "Mon, 05 Jan 2026 00:00:00 +" + "9" * 20},
                        {"X_RateLimit_Remaining": 0}, {"X_RateLimit_Remaining": 0, "X_RateLimit_Reset": "soon"}):
            self.slept.clear()
            self.replies = [error(403, **headers), reply({})]
            with self.subTest(headers=str(headers)[:60]):
                gh.api("repos/a/b", use_cache=False)
                self.assertEqual(self.slept, [3])

    def test_a_403_that_is_not_about_a_limit_is_raised_at_once(self):
        cut_off = error(403)
        cut_off.read = mock.Mock(side_effect=ConnectionResetError())
        for refusal in (error(403), error(403, b'{"message": "Resource not accessible by personal access token"}'), cut_off,
                        error(403, X_RateLimit_Remaining=12, X_RateLimit_Reset=int(self.now) + 300)):
            self.replies = [refusal]
            with self.subTest(refusal=refusal), self.assertRaisesRegex(gh.Unreachable, "403 after 1 try, so it may not accept the token"):
                gh.api("repos/a/b")
        self.assertEqual(self.slept, [])
        self.assertFalse(self.cache.exists() and list(self.cache.iterdir()))

    def test_a_403_that_only_names_the_limit_in_its_text_is_asked_again(self):
        """The limit on many requests at once can come without Retry-After, and with requests left."""
        def limit():
            return error(403, b'{"message": "You have exceeded a secondary rate limit."}', X_RateLimit_Remaining=12)

        self.replies = [limit(), reply({"n": 1})]
        self.assertEqual(gh.api("repos/a/b"), {"n": 1})
        self.replies = [limit() for _ in range(6)]
        with self.assertRaises(gh.Unreachable) as caught:
            gh.api("repos/a/c")
        self.assertEqual(caught.exception.what, "GitHub answered with status 403 after 6 tries")

    def secondary(self, code, **headers):
        return error(code, b'{"message": "You have exceeded a secondary rate limit."}', **headers)

    def test_a_limit_on_many_requests_at_once_without_a_header_is_waited_for_a_minute(self):
        for code in (403, 429):
            self.slept.clear()
            self.replies = [self.secondary(code), self.secondary(code, X_RateLimit_Remaining=12), reply({})]
            with self.subTest(code=code):
                gh.api("repos/a/b", use_cache=False)
                self.assertEqual(self.slept, [60, 60])

    def test_a_header_goes_before_that_minute_and_another_refusal_does_not_get_it(self):
        reset = int(self.now) + 300
        for refusal, slept in ((self.secondary(403, Retry_After=5), 5), (self.secondary(429, Retry_After=90), 90),
                               (self.secondary(403, X_RateLimit_Remaining=0, X_RateLimit_Reset=reset), 302),
                               (error(429, b"429: Too Many Requests"), 3), (error(503, b"secondary rate limit"), 3)):
            self.slept.clear()
            self.now = 1_000_000.0
            self.replies = [refusal, reply({})]
            with self.subTest(refusal=refusal, slept=slept):
                gh.api("repos/a/b", use_cache=False)
                self.assertEqual(self.slept, [slept])

    def test_a_run_that_may_not_wait_a_minute_stops_at_that_limit(self):
        for longest, slept in (("59", None), ("60", [60])):
            gh.os.environ["CASES_MAX_WAIT"] = longest
            self.replies = [self.secondary(403), reply({"n": 1})]
            with self.subTest(longest=longest):
                if slept:
                    self.assertEqual(gh.api("repos/a/b"), {"n": 1})
                    self.assertEqual(self.slept, slept)
                else:
                    with self.assertRaisesRegex(gh.RateLimited, "limit is used up. It is lifted in about 2 minutes"):
                        gh.api("repos/a/b")
                    self.assertEqual(self.slept, [])

    def test_a_used_up_rate_limit_waits_until_just_after_it_resets(self):
        self.replies = [error(403, X_RateLimit_Remaining=0, X_RateLimit_Reset=int(self.now) + 300), reply({})]
        reset = self.now + 300
        gh.api("repos/a/b")
        self.assertEqual(len(self.slept), 1)
        self.assertGreater(self.now, reset)
        self.assertLess(self.now, reset + 10)

    def test_a_limit_that_is_not_used_up_does_not_wait_for_the_reset(self):
        self.replies = [error(429, X_RateLimit_Remaining=12, X_RateLimit_Reset=int(self.now) + 300), reply({})]
        gh.api("repos/a/b")
        self.assertLess(self.slept[0], 10)

    def test_a_reset_in_the_past_still_waits_a_moment(self):
        self.replies = [error(403, X_RateLimit_Remaining=0, X_RateLimit_Reset=int(self.now) - 300), reply({})]
        gh.api("repos/a/b")
        self.assertGreater(self.slept[0], 0)

    def test_no_single_wait_is_longer_than_15_minutes(self):
        self.replies = [error(429, Retry_After=86400), reply({})]
        gh.api("repos/a/b")
        self.assertEqual(self.slept, [900])

    def test_a_run_with_a_longest_wait_stops_instead_of_waiting_longer(self):
        gh.os.environ["CASES_MAX_WAIT"] = "120"
        self.replies = [error(429, Retry_After=120), error(403, X_RateLimit_Remaining=0, X_RateLimit_Reset=int(self.now) + 1800)]
        with self.assertRaisesRegex(gh.RateLimited, "limit is used up. It is lifted in about 29 minutes"):
            gh.api("repos/a/b")
        self.assertEqual(self.slept, [120])
        self.assertFalse(self.cache.exists() and list(self.cache.iterdir()))

    def test_a_run_with_a_most_of_requests_stops_there(self):
        gh.os.environ["CASES_MAX_REQUESTS"] = "3"
        self.replies = [reply({"n": 1}), error(500), reply({"n": 2})] + [reply("raw")] * 2
        self.assertEqual([gh.api("repos/a/1"), gh.api("repos/a/2")], [{"n": 1}, {"n": 2}])
        # Files are not part of GitHub's limit on requests, and neither is what is in the cache.
        self.assertEqual([gh.raw("a/b", "abc", "x.py"), gh.api("repos/a/1")], ["raw", {"n": 1}])
        with self.assertRaisesRegex(gh.TooManyRequests, "3 requests"):
            gh.api("repos/a/3")
        self.assertEqual(len(self.requests), 4)

    def test_an_answer_cut_off_half_way_is_fetched_again(self):
        cut_off = mock.MagicMock()
        cut_off.__enter__.return_value.read.side_effect = http.client.IncompleteRead(b"{", 10)
        self.replies = [cut_off, reply({"n": 1})]
        self.assertEqual(gh.api("repos/a/b"), {"n": 1})


class SearchTests(GhCase):
    def test_searches_are_spaced_to_stay_under_30_a_minute(self):
        self.replies = [reply({"items": []}) for _ in range(4)]
        started = self.now
        for page in range(1, 5):
            gh.search_commits("regression", page)
        self.assertGreaterEqual((self.now - started) / 3, 2)

    def test_a_cached_search_does_not_wait(self):
        self.replies = [reply({"items": [1]})]
        gh.search_commits("regression in")
        self.slept.clear()
        self.assertEqual(gh.search_commits("regression in"), {"items": [1]})
        self.assertEqual(self.slept, [])
        self.assertIn("q=regression+in&per_page=100&page=1", self.requests[0].full_url)


if __name__ == "__main__":
    unittest.main()
