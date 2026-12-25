# Writing a case

Each case is one JSON file in `content/annotations/<id>.json`. You write the explanation and point at lines. `tools/build_cases.py` fetches the code, dates and messages from the real commits and rejects anything that does not match. Read [`content/annotations/django-shallow-where-clone.json`](../content/annotations/django-shallow-where-clone.json) first: it is the reference.

This page holds the rules for a case. [CONTRIBUTING.md](../CONTRIBUTING.md) walks through adding one from start to finish.

Players are high school and college students who know basic Python. They have not seen the codebase.

## Picking
You can find a pair of commits by hand, or let the miner look for them. [CONTRIBUTING.md](../CONTRIBUTING.md#find-a-change) covers both. The miner writes `content/candidates/bugs.json` and `clean.json`, which are not in the repository. Each bug in there has `original`, `fix`, `overlap` (lines the change added and the fix removed) and messages.

Keep a bug only if all of these hold:
- The fault is a real behaviour bug: wrong result, crash, regression, leak, slowdown, security hole. Not CI, docs, typing, style, dependency pins, packaging, or a policy change of heart.
- The fix message or linked issue says what went wrong. If the reason for a revert is not stated anywhere you can read, drop it. Never guess a reason.
- **Someone can work it out from the shown diff plus your prompt.** This is the most common reason to drop a case. If the bug depends on code far away that a sentence cannot explain, drop it.
- One to four lines are clearly at fault.
- The diff shown is under about 70 changed lines, ideally under 30.

Keep a clean case only if the change is real logic that a nervous reviewer might wrongly flag, and you have looked for a real bug in it and found none. Check the repo history for later fixes to those lines (`gh api "repos/R/commits?path=P&since=..."`). Docs, typing or trivial renames make boring clean cases.

Aim for variety in repository, category and difficulty.

## Fields
Only the fields listed below are allowed, and the same goes for the keys inside `answer`, `near`, `diagnosis` and `links`. The builder refuses any unknown key.

- `id`: `<project>-<short-slug>`, same as the file name. The slug must not describe the bug any more than the PR title does.
- `show`: source files to display. Show all changed source files unless one is irrelevant.
- `original` and `fix`: the hashes of the two commits, as they are in the history of the main branch. When a pull request was squashed, that is the commit it was merged as, not one from its list of commits. GitHub also shows commits of forks and of pull requests that were never merged, and the builder rejects those. Each of the two must have exactly one parent: where a project merges without squashing, name the commit inside the merge that made the change, not the merge commit. With `twoBranches`, a commit may also be in the release branch its pull request was merged into. A change has one case: the builder rejects an `original` that another case has, or one in `content/rejected/`, where the file says why it was turned down.
- `prompt` (max 420 chars): what this code does and what the change is meant to do. Explain the domain terms a student needs. Neutral: never hint that something is wrong. A clean case's prompt must sound exactly like a bug case's.
- `hint` (max 180): what a helpful teammate would ask. Narrows it without naming the line. Clean cases need a hint of the same style that does not say "this is fine".
- `answer` (1 to 4 lines): tapping any is a full hit. `code` must be the exact line. `side: "new"` uses the new line number (added and unchanged lines), `side: "old"` the old number (removed lines only). Prefer the line the fix changed. If a removed guard is the bug, the removed line is the answer.
- `near` (0 to 8): lines a player with the right idea could reasonably tap. A line is never both `answer` and `near`.
- `difficulty`: 1 spottable by a careful beginner, 2 needs thought, 3 subtle.
- `since`: the first season that can deal the case in a daily shift, a number from 1. A new case needs the next season or later, or it changes shifts players have already had. The builder refuses anything earlier and prints the number to use.
- `category`: one of none-handling, edge-case, wrong-condition, type-mismatch, state-mutation, error-handling, api-contract, concurrency, performance, encoding-parsing.
- `diagnosis`: a question and three different options of similar length (max 150 chars each) with the correct index. Wrong options must be plausible to someone who half understands. Vary which index is correct.
- `happened` (max 520): what actually occurred, from the commit messages and issue. Facts only. Do not invent user impact, outages, numbers or dates. Every "N days" in it is taken to be the number of days between the change and its fix, and must be that number as the builder counts them, so give no other length of time in days. Write the number without a comma: of "1,211 days" the builder reads only 211. A clean case gives no number of days.
- `why` (max 620): the mechanism, plainly.
- `quote`: verbatim substring of the fix commit message, at least 15 characters, the most informative bit.
- `lesson` (max 220): one transferable habit.
- `twoBranches`: `true` only if the change and its fix were merged into different branches and no pair merged into one branch exists. The days between them are then not how long either branch had the bug, so `happened` must name both branches. The builder rejects such a pair without this. It cannot tell when either side was pushed without a pull request: check that yourself.
- `links`: the issue or ticket if you opened it and it exists.
- Clean cases: omit `fix`, `outcome`, `answer`, `near`, `quote`, `category`, `diagnosis`. `happened` says it was still on the main branch when we checked. None of `prompt`, `hint`, `happened`, `why` and `lesson` may say what is true now ("today", "currently", "to this day", "is still on the main branch"): the builder refuses those words in a clean case. `why` says why the scary-looking part is right.

## Style
Plain, short sentences. Talk like a good senior dev explaining something at a whiteboard. No em dashes. Never name or mock the author: these are skilled people and everyone ships bugs. No "simply", "just", "obviously".

## Commands
Run them from the root of the repository.

```sh
python tools/build_cases.py --show content/annotations/ID.json    # both diffs, with line numbers
python tools/build_cases.py --check content/annotations/ID.json   # does everything match the real commits?
python tools/build_cases.py --blind content/annotations/ID.json   # what the player sees, with no answer
python tools/check_bundle.py                                      # does the game have what the annotations say?
```

The first three read the commits from GitHub, so you do not need a clone of the project the case comes from. What it reads is kept in `tools/.cache/`, so a second run is quick.

`--check` stops at the first thing that is wrong. `--show` and `--blind` still print the diff with line numbers for a draft whose commit can be fetched: `--show` lists any failed checks after it, and `--blind` reports only how many checks failed so it never spoils the answer. The left column is `"side": "old"`, the right column is `"side": "new"`.
