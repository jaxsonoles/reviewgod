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

Keep a clean case only if the change is real logic that a nervous reviewer might wrongly flag, and you have looked for a real bug in it and found none. Check the repo history for later fixes to those lines: once the annotation passes `--check`, `python tools/build_cases.py --later-fixes content/annotations/ID.json` lists the later commits that changed something the case shows and have fix, revert, regression, bug or CVE in their title. Read each one. It is a list to read and not a verdict. A commit on it can be about something else. The list follows lines that were moved or indented within their file, and where it is not sure where a line went, it lists the later fixes to that file with a note that they could not be compared. A line around the change that was written anew since is watched only at the place where it was. An empty list is no proof that the change held: a fix can have a title that does not say so, or be in another file. So look at the history of the file too (`gh api "repos/R/commits?path=P&since=..."`). Docs, typing or trivial renames make boring clean cases.

Aim for variety in repository, category and difficulty.

## Fields
Only the fields listed below are allowed, and the same goes for the keys inside `answer`, `near`, `diagnosis` and `links`. The builder refuses any unknown key, and any key that is in one object more than once: JSON would keep the last value and drop the others without a word. It also refuses a text with a broken character, such as `\ud83d` without the second half of its pair, because that cannot be written to a file. Type or paste the character itself. A bug case has every field, except those whose entry says they can be left out. A clean case also omits the ones named at the end of the list.

- `id`: `<project>-<short-slug>`, same as the file name. The slug must not describe the bug any more than the PR title does.
- `kind`: `bug` or `clean`.
- `repo`: the project on GitHub, as `owner/name`, for example `django/django`. It must be written as it is in the list `REPOS` in [`tools/mine.py`](../tools/mine.py), which holds the projects whose licence allows this.
- `show`: a list of the paths of the source files to display, at least one and none twice. Show all changed source files unless one is irrelevant.
- `original` and `fix`: the hashes of the two commits, as they are in the history of the main branch. When a pull request was squashed, that is the commit it was merged as, not one from its list of commits. GitHub also shows commits of forks and of pull requests that were never merged, and the builder rejects those. Each of the two must have exactly one parent: where a project merges without squashing, name the commit inside the merge that made the change, not the merge commit. With `twoBranches`, a commit may also be in the release branch its pull request was merged into. A change has one case: the builder rejects an `original` that another case has, or one in `content/rejected/`, where the file says why it was turned down.
- `outcome`: `revert` if the fix took the change back, `hotfix` if it repaired it. The builder only checks that it is one of the two, so look at the fix.
- `prompt` (max 420 chars): what this code does and what the change is meant to do. Explain the domain terms a student needs. Neutral: never hint that something is wrong. A clean case's prompt must sound exactly like a bug case's.
- `hint` (max 180): what a helpful teammate would ask. Narrows it without naming the line. Clean cases need a hint of the same style that does not say "this is fine".
- `answer` (1 to 4 lines): tapping any is a full hit. Each is an object with four keys, all required: `path` (one of the files in `show`), `side`, `line` (a whole number) and `code`. `code` must be the exact line, but the spaces around it do not count. `side: "new"` uses the new line number (added and unchanged lines), `side: "old"` the old number (removed lines only). Prefer the line the fix changed. If a removed guard is the bug, the removed line is the answer.
- `near` (0 to 8, can be left out): lines a player with the right idea could reasonably tap, each with `path`, `side`, `line` and `code` as in `answer`. A line is never both `answer` and `near`, and never twice in one of them.
- `difficulty`: 1 spottable by a careful beginner, 2 needs thought, 3 subtle.
- `since`: the first season that can deal the case in a daily shift, a whole number from 1. Left out, it is 1. A new case needs the next season or later, or it changes shifts players have already had. The builder refuses anything earlier and prints the number to use.
- `category`: one of none-handling, edge-case, wrong-condition, type-mismatch, state-mutation, error-handling, api-contract, concurrency, performance, encoding-parsing.
- `diagnosis`: an object with three keys, all required: `question`, `options` (a list of three different texts of similar length, max 150 chars each) and `correct`, the place of the right option counted from 0, so 0, 1 or 2. The builder refuses a right option that is more than one and a half times as long as the middle one of the three lengths. Wrong options must be plausible to someone who half understands. Vary which index is correct.
- `happened` (max 520): what actually occurred, from the commit messages and issue. Facts only. Do not invent user impact, outages, numbers or dates. Every "N days" in it is taken to be the number of days between the change and its fix, and must be that number as the builder counts them, so give no other length of time in days. Write the number without a comma: of "1,211 days" the builder reads only 211. A clean case gives no number of days.
- `why` (max 620): the mechanism, plainly.
- `quote`: verbatim substring of the fix commit message, at least 15 characters, the most informative bit.
- `lesson` (max 220): one transferable habit.
- `twoBranches`: can be left out. `true` only if the change and its fix were merged into different branches and no pair merged into one branch exists. The days between them are then not how long either branch had the bug, so `happened` must name both branches. The builder rejects such a pair without this. It cannot tell when either side was pushed without a pull request: check that yourself.
- `links`: can be left out. A list with the issue or ticket if you opened it and it exists. Each is an object with two keys, both required: `label`, the text the player sees, and `url`, which must start with `https://`.
- Clean cases: omit `fix`, `outcome`, `answer`, `near`, `quote`, `category`, `diagnosis`. `happened` says it was still on the main branch when we checked. None of `prompt`, `hint`, `happened`, `why` and `lesson` may say what is true now ("today", "currently", "to this day", "is still on the main branch"): the builder refuses those words in a clean case. It also refuses the case when a line the change added is no longer in the file on the main branch, or when the added lines of more than 10 characters are not in the same order there. `why` says why the scary-looking part is right.

## Style
Plain, short sentences. Talk like a good senior dev explaining something at a whiteboard. No em dashes. Never name or mock the author: these are skilled people and everyone ships bugs. No "simply", "just", "obviously".

## Commands
Run them from the root of the repository.

```sh
python tools/build_cases.py --show content/annotations/ID.json    # both diffs, with line numbers
python tools/build_cases.py --check content/annotations/ID.json   # does everything match the real commits?
python tools/build_cases.py --blind content/annotations/ID.json   # what the player sees, with no answer
python tools/build_cases.py --later-fixes content/annotations/ID.json   # a clean case: were its lines fixed later?
python tools/check_bundle.py                                      # does the game have what the annotations say?
```

The first four read the commits from GitHub, so you do not need a clone of the project the case comes from. What it reads is kept in `tools/.cache/`, so a second run is quick. If a file in there is damaged, the command stops and names it: delete that file and run the command again.

The last one needs no network. It refuses a repeated key, an unknown key, a broken character, a line that is twice in `answer` or in `near`, a line that is in both, and `answer` or `near` lines in a clean case, in the words of the builder.

`--check` stops at the first thing that is wrong. `--show` and `--blind` still print the diff with line numbers for a draft whose commit can be fetched: `--show` lists any failed checks after it, and `--blind` reports only how many checks failed so it never spoils the answer. The left column is `"side": "old"`, the right column is `"side": "new"`.

`--later-fixes` adds no rule of its own, and no other command runs it. It looks only at a case that passes `--check`: for one that the builder refuses it prints `REJECTED` with the reason, lists no commits and ends with an error. With no files named it looks at every clean case. It tells that a case is clean, so do not run it before you have played the case blind.
