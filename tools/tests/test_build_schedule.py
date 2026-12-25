"""build_cases: seasons, protecting shifts already dealt, retired cases, and the bug/clean table."""
import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import fakes
import build_cases
from build_cases import Bad, dealt_otherwise, retired, split


class SeasonTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.daily = Path(tmp.name, "lib", "game", "daily.ts")
        self.daily.parent.mkdir(parents=True)
        self.daily.write_text("export const LAUNCH_DAY = '2026-12-16';\nexport const SEASON_DAYS = 28;\n", encoding="utf-8")
        patch = mock.patch.object(build_cases, "ROOT", Path(tmp.name))
        patch.start()
        self.addCleanup(patch.stop)

    def season_on(self, day, utc_time="09:00:00"):
        """The season at a UTC time. At 09:00 UTC every time zone east of UTC is on that same day."""
        with mock.patch.object(build_cases, "dt", fakes.frozen(f"{day}T{utc_time}")):
            return build_cases.current_season()

    def test_a_season_counts_three_days_before_it_begins_in_the_earliest_time_zone(self):
        # 28 days after launch is 2027-01-13. It starts at 10:00 UTC the day before at UTC+14.
        self.assertEqual(self.season_on("2027-01-09", "09:59:59"), 1)
        self.assertEqual(self.season_on("2027-01-09", "10:00:00"), 2)
        self.assertEqual(self.season_on("2026-12-12", "10:00:00"), 1)

    def test_a_season_counts_from_three_days_before_launch_day_and_every_28_days_after(self):
        for day, season in (("2026-12-12", 0), ("2026-12-13", 1), ("2027-01-09", 1), ("2027-01-10", 2), ("2027-02-07", 3)):
            with self.subTest(day=day):
                self.assertEqual(self.season_on(day), season)

    def test_a_schedule_file_without_the_constants_is_an_error_not_a_guess(self):
        for text in ("", "const LAUNCH_DAY = '2026-12-16';", "const SEASON_DAYS = 28;"):
            self.daily.write_text(text, encoding="utf-8")
            with self.subTest(text=text), self.assertRaisesRegex(Bad, "not found in"):
                self.season_on("2027-01-01")


class RealSeasonTests(unittest.TestCase):
    def test_the_season_can_be_read_from_the_schedule_the_game_uses(self):
        source = (build_cases.ROOT / "lib" / "game" / "daily.ts").read_text(encoding="utf-8")
        launch = re.search(r"LAUNCH_DAY = '([\d-]+)'", source)[1]
        with mock.patch.object(build_cases, "dt", fakes.frozen(f"{launch}T00:00:00")):
            self.assertEqual(build_cases.current_season(), 1)


class DealtOtherwiseTests(unittest.TestCase):
    def flagged(self, old, new, season, **options):
        """The ids of the cases that are refused. What a test leaves out is the same before and after."""
        old, new = ([{"kind": "bug", "difficulty": 1, **c} for c in cases] for cases in (old, new))
        return [why.split()[0] for why in dealt_otherwise(old, new, season, **options)]

    def test_another_kind_or_difficulty_is_flagged_once_the_season_of_the_case_was_dealt(self):
        for change in ({"kind": "clean"}, {"difficulty": 2}):
            for since, dealt in ((1, True), (2, True), (3, False)):
                for only in (False, True):
                    with self.subTest(change=change, since=since, only=only):
                        self.assertEqual(self.flagged([{"id": "x", "since": since}], [{"id": "x", "since": since, **change}], 2, only=only),
                                         ["x"] if dealt else [])

    def test_a_case_built_alone_may_not_go_to_another_season_at_all(self):
        for only in (False, True):
            self.assertEqual(self.flagged([{"id": "x", "since": 3}], [{"id": "x", "since": 4}], 2, only=only), ["x"] if only else [])

    def test_a_case_is_flagged_exactly_when_it_joins_or_leaves_a_season_already_begun(self):
        def dealt_in(since, season):
            return since is not None and since <= season

        for now in range(1, 5):
            for before in (None, 1, 2, 3, 4, 5, 6):
                for after in range(1, 7):
                    old = [] if before is None else [{"id": "x", "since": before}]
                    changes = any(dealt_in(before, s) != dealt_in(after, s) for s in range(1, now + 1))
                    with self.subTest(now=now, before=before, after=after):
                        self.assertEqual(self.flagged(old, [{"id": "x", "since": after}], now), ["x"] if changes else [])

    def test_a_case_from_a_bundle_without_since_counts_as_season_one(self):
        self.assertEqual(self.flagged([{"id": "x"}], [{"id": "x", "since": 1}], 3), [])
        self.assertEqual(self.flagged([{"id": "x"}], [{"id": "x", "since": 9}], 3), ["x"])

    def test_a_case_that_is_taken_out_is_flagged_once_its_season_was_dealt(self):
        for since, flagged in ((None, True), (1, True), (2, True), (3, False)):
            old = [{"id": "x", **({"since": since} if since else {})}, {"id": "y", "since": 1}]
            with self.subTest(since=since):
                self.assertEqual(self.flagged(old, [{"id": "y", "since": 1}], 2), ["x"] if flagged else [])
                # With --only, the cases that were not built stay in the bundle.
                self.assertEqual(self.flagged(old, [{"id": "y", "since": 1}], 2, only=True), [])
        self.assertEqual(self.flagged([{"id": "x", "since": 1}], [], 0), [])  # four days before the launch

    def test_another_id_for_a_case_that_was_dealt_is_flagged(self):
        self.assertEqual(self.flagged([{"id": "x", "since": 1}], [{"id": "y", "since": 3}], 2), ["x"])

    def test_only_the_cases_that_changed_are_named(self):
        old = [{"id": "a", "since": 1}, {"id": "b", "since": 1}]
        new = [{"id": "a", "since": 1}, {"id": "b", "since": 2}, {"id": "c", "since": 1}, {"id": "d", "since": 3}]
        self.assertEqual(self.flagged(old, new, 2), ["b", "c"])
        self.assertEqual(self.flagged([], [], 2), [])


def bundled(id, **changes):
    return {"id": id, "repo": "a/b", "kind": "bug", "category": "edge-case", "difficulty": 2,
            "outcome": {"type": "revert", "daysLive": 9}, "why": "long text", "files": [], **changes}


FACTS = {"repo": "a/b", "kind": "bug", "category": "edge-case", "difficulty": 2, "daysLive": 9}


class RetiredTests(unittest.TestCase):
    def test_a_dropped_case_keeps_only_the_facts_saves_need(self):
        self.assertEqual(retired({"cases": [bundled("x"), bundled("y")]}, [{"id": "y"}]), [{"id": "x", **FACTS}])

    def test_a_clean_case_has_no_days_live(self):
        old = {"cases": [bundled("x", kind="clean", category=None, outcome={"type": "held"})]}
        self.assertIsNone(retired(old, [])[0]["daysLive"])

    def test_earlier_retired_cases_are_carried_over_in_id_order(self):
        old = {"cases": [bundled("m")], "retired": [{"id": "z", **FACTS}, {"id": "a", **FACTS}]}
        self.assertEqual([c["id"] for c in retired(old, [])], ["a", "m", "z"])

    def test_a_case_that_comes_back_is_no_longer_retired(self):
        self.assertEqual(retired({"cases": [], "retired": [{"id": "x", **FACTS}]}, [{"id": "x"}]), [])

    def test_the_newest_facts_win_when_a_case_is_retired_again(self):
        old = {"cases": [bundled("x", difficulty=3)], "retired": [{"id": "x", **FACTS}]}
        self.assertEqual(retired(old, [])[0]["difficulty"], 3)

    def test_nothing_is_retired_from_an_empty_bundle(self):
        self.assertEqual(retired({"cases": []}, [{"id": "x"}]), [])


def table_case(kind, repo="a/b", pr=None, difficulty=1, files=1, hidden=0):
    return {"kind": kind, "repo": repo, "pr": pr, "difficulty": difficulty, "files": [None] * files, "hiddenFiles": hidden}


class SplitTests(unittest.TestCase):
    def row(self, cases, value):
        return next(l for l in split(cases) if l.split("  ")[1:2] == [value])

    def test_each_sign_counts_bugs_and_clean_cases(self):
        cases = [table_case("bug", pr={"base": "main"}), table_case("clean", pr={"base": "main"}),
                 table_case("clean", difficulty=3, files=2, hidden=7)]
        for value, counts in (("a/b", "1     2"), ("pull request", "1     1"), ("commit only", "0     1"),
                              ("main", "1     1"), ("none", "0     1"), ("3", "0     1"), ("7", "0     1")):
            with self.subTest(value=value):
                self.assertTrue(self.row(cases, value).endswith(counts), self.row(cases, value))

    def test_a_sign_is_flagged_when_more_than_85_percent_point_one_way(self):
        for bugs, clean, flag in ((6, 1, "ONE-SIDED: 86% bug"), (1, 6, "ONE-SIDED: 86% clean"), (17, 3, None), (5, 1, None),
                                  (4, 0, "ONE-SIDED: 100% bug"), (3, 0, None)):
            row = self.row([table_case("bug")] * bugs + [table_case("clean")] * clean, "a/b")
            with self.subTest(bugs=bugs, clean=clean):
                if flag:
                    self.assertIn(flag, row)
                else:
                    self.assertNotIn("ONE-SIDED", row)

    def test_the_most_common_value_comes_first_and_ties_are_in_name_order(self):
        cases = [table_case("bug", repo=r) for r in ("z/z", "b/b", "z/z", "a/a")]
        repos = [l.split()[0] for l in split(cases) if "/" in l]
        self.assertEqual(repos, ["z/z", "a/a", "b/b"])

    def test_an_empty_bundle_has_headings_and_no_rows(self):
        self.assertFalse([l for l in split([]) if l.startswith("  ")])


if __name__ == "__main__":
    unittest.main()
