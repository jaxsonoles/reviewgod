# Contributing

Thank you for helping. You can add a case, review someone else's case, fix the app or report a problem. You do not need to be an expert: the players are students, and many good cases are small.

- Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).
- Found a security problem? Do not open an issue. Follow [SECURITY.md](SECURITY.md).
- Issues and pull requests are public. Do not put your age, school, email address or anything else private in them.

**[OWNER TO FILL IN BEFORE LAUNCH: the licence for code and case writing, and the terms contributions are accepted under (issue #84)]**

## Set up

You need:

- [Git](https://git-scm.com) and [Python](https://www.python.org/downloads/) for cases. The tools use only what comes with Python. GitHub Actions runs them on 3.13.
- [Bun](https://bun.sh) and [Node.js](https://nodejs.org) 22 as well, if you want to run or change the app.

Fork the repository on GitHub, then clone your fork and make a branch:

```sh
git clone https://github.com/YOUR-NAME/reviewgod.git
cd reviewgod
git checkout -b my-change
```

Run every command in this guide from that folder, the root of the repository. If your computer has no `python` command, type `python3` instead.

## How the pieces fit

1. A person writes a **case**: one JSON file in `content/annotations/`. It names two real commits, points at the faulty lines and explains them.
2. `tools/build_cases.py` fetches the code, dates and messages of those commits from GitHub and rejects a case that does not match them. It writes `content/cases.json` and `content/licenses.json`, which are never edited by hand. GitHub Actions compares them with the annotations, the real commits and the licence files of the projects, and fails when they are not what this tool writes.
3. `lib/game/` is the engine: it deals the daily shift, judges answers, counts points and saves progress.
4. `app/` holds the screens and `components/` the parts they are made of. They read the bundle from step 2 and need no server.
5. `bun run build:web` turns all of it into a static site in `dist/` that also works offline.

[docs/SPEC.md](docs/SPEC.md) describes how the game should behave. [docs/PRIVACY_RULES.md](docs/PRIVACY_RULES.md) lists what it must never do with data about players.

## Propose a case

A case is a real change that was merged into an open-source Python project. A **bug** case was later reverted or fixed because it broke something. A **clean** case looks risky but held up.

If you have an idea and do not want to write the file, [open a "Propose a case" issue](https://github.com/jaxsonoles/reviewgod/issues/new?template=propose-case.yml). Someone else can take it from there. To write it yourself, carry on.

### Find a change

You do not need any tool for this. Search commit messages on GitHub for words like "Regression in" or "This reverts commit", for example [in Django](https://github.com/search?q=repo%3Adjango%2Fdjango+%22Regression+in%22&type=commits). You want two commits:

- the **original**: the change that caused the problem
- the **fix**: the later commit that repaired or reverted it, with a message that says what went wrong

A clean case needs only the original, and it must be at least two years old.

The project has to be in the `REPOS` list in [`tools/mine.py`](tools/mine.py). Those are the projects whose licence we checked. To use another one, ask in an issue first.

Then read "Picking" in [docs/CURATION.md](docs/CURATION.md#picking). The most common reason to turn a case down is that nobody could find the bug from the lines on screen.

There is also a miner that looks for candidates by itself. It needs a token (see below), runs for a long time and is optional. `bugs` searches the commit messages of every project on the list for a later commit that names the change it repairs. `clean` looks at some older commits of the same projects, except `apache/airflow` and `huggingface/transformers`, for small changes whose lines are all still there:

```sh
python tools/mine.py bugs     # writes content/candidates/bugs.json
python tools/mine.py clean    # writes content/candidates/clean.json
```

When GitHub refuses or does not answer some searches, `bugs` says how many. The file then also keeps the pairs of an earlier run that this one did not find.

### Write it

1. Copy `content/annotations/django-shallow-where-clone.json` to a new file in the same folder. Name it `<project>-<short-slug>.json`. The slug must not give the bug away.
2. Set `id` to the file name without `.json`.
3. Set `repo`, `original` (and `fix` for a bug) and `show`, then run `--show` (below) to print the diff with line numbers: the left column is `"side": "old"`, the right column is `"side": "new"`. Fill in the rest; [docs/CURATION.md](docs/CURATION.md#fields) explains every field and its limits.
4. Set `since` to the number this prints, so your case does not change shifts that players already have:

```sh
python -c "import sys; sys.path.insert(0, 'tools'); import build_cases; print(build_cases.current_season() + 1)"
```

### Get a GitHub token

The case tools read public commits through GitHub's API, which needs a login. Use one of these:

- Install the [GitHub CLI](https://cli.github.com) and run `gh auth login`. The tools find that login by themselves.
- Or make a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Choose public repositories only and add no permissions. Put it in the `GITHUB_TOKEN` environment variable of your terminal: `export GITHUB_TOKEN=...` on macOS and Linux, `$env:GITHUB_TOKEN = "..."` in PowerShell.

A token is a password. Never put it in a file in this folder, an issue or a pull request.

### Check it

These examples use a case that is already there. Put the name of your own file in its place.

```sh
python tools/build_cases.py --check content/annotations/django-shallow-where-clone.json
```

This prints `1 ok, 0 rejected`, or `REJECTED` and the first thing that does not match the real commits. Fix that and run it again. Nothing is written.

```sh
python tools/build_cases.py --show content/annotations/django-shallow-where-clone.json
```

This prints the change and the fix with line numbers, to find or check the lines you point at. It still prints the diff for a draft whose commit can be fetched, and lists any checks that failed after it.

```sh
python tools/build_cases.py --blind content/annotations/django-shallow-where-clone.json
```

This prints what the player gets: the prompt and the change, with no answer. Read it as someone who has never seen the project. Like `--show`, it still prints the diff for a draft whose commit can be fetched, and reports how many checks failed without revealing the answer.

### Send it

Commit only your file in `content/annotations/` and open a pull request. GitHub Actions runs `--check` on it. Leave `content/cases.json` alone: a new case is not in the game until a maintainer rebuilds that file. The checks pass without it, and a note in them names your case as one that is not in the game yet.

**Do not give the answer away in the title, the description or a commit message.** A second person has to play your case first.

### Correct a case that is already in the game

Here you do have to rebuild the bundle. The game shows the text in `content/cases.json`, not the annotation. The checks fail when the two disagree, so a correction without the rebuilt bundle cannot pass.

1. Change the file in `content/annotations/` and run `--check` on it.
2. Rebuild that one case in the bundle. This needs the token too. Give the id, which is the file name without `.json`:

```sh
python tools/build_cases.py --only django-shallow-where-clone
```

It replaces your case in `content/cases.json`, sets the day the bundle was built, and leaves every other case as it was. If you corrected more than one case, name them all, one after the other.

3. Commit your annotation together with `content/cases.json`. `content/licenses.json` only changes when the list of projects does. Commit it then too. If you corrected a clean case, your pull request is still open 14 days later and you push to it again, the checks ask you to rebuild it once more.
4. Check that the two agree. This needs no token and no network:

```sh
python tools/check_bundle.py
```

It names every value that differs and says what to do. On your pull request, GitHub Actions also builds each case that changed in the bundle again from the real commits, so a line of code or a date edited by hand does not pass either. If it says that GitHub's request limit is used up, nothing is wrong with your case: a maintainer runs the check again later.

5. Run `bun run test`. It needs the app set up, see [Change the app](#change-the-app).

When the builder refuses, it writes nothing and says why:

- `REJECTED` and the name of your case: something in it does not match the real commits. Run `--show` on the file to see every check that failed. If it is a clean case whose lines are `no longer on the main branch`, or not in the same order there, its project has changed them since. The case may have to be retired, so say so in the pull request and leave the bundle alone.
- `NOT WRITTEN` and the name of another case: you changed that annotation too, so name it as well. If you did not touch it, your branch may be behind: merge the newest `master` into it. If that does not help, open the pull request with your annotation alone, say which case it was and ask a maintainer to take over. The checks fail until they have rebuilt the bundle.
- `NOT WRITTEN` and `decides when it is dealt`: you changed `kind`, `difficulty` or `since`. See below.

If someone else's rebuild was merged first and yours conflicts, merge the newest `master` into your branch, take its `content/cases.json` and `content/licenses.json`, and run the builder again.

Ask in an issue before you change `kind`, `difficulty` or `since`, or remove a case: those decide which cases are dealt on which day. The builder refuses such a change, and a full build that leaves a case out, when players may already have shifts with the case. A season counts from three days before it begins.

### The blind review

Every case is checked by someone who did not write it. That person plays it with `--blind` **before** opening the annotation, then checks every claim with [docs/CASE_REVIEW.md](docs/CASE_REVIEW.md). The author and the reviewer both sign off in the pull request, and they cannot be the same person.

Reviewing is a good first contribution. **Do not open "Files changed" on GitHub before you have played the case.** That page shows the whole annotation, with the answer. Do not read the issue that proposed the case either.

Tell Git about the main repository once:

```sh
git remote add upstream https://github.com/jaxsonoles/reviewgod.git
```

You run the tools from your own copy of `master`, and take only the case file from the pull request. **Never check out the contributor's branch or run code from it before a maintainer has read it:** the tools use your GitHub login.

1. Take the number from the list of pull requests, and fetch it:

```sh
git fetch --force upstream master pull/NUMBER/head:case-review
git checkout --detach upstream/master
git diff --name-only upstream/master...case-review
```

2. Read the list of file names. A new case may change one file, `content/annotations/ID.json`. A correction may also change `content/cases.json` and `content/licenses.json`. **If anything else is on the list, stop and tell a maintainer in the pull request.**
3. Copy that one file into your own folder, and play it:

```sh
git restore --source=case-review -- content/annotations/ID.json
python tools/build_cases.py --blind content/annotations/ID.json
```

4. Write down your answer. Only then open the file, and check it with `--check` and [docs/CASE_REVIEW.md](docs/CASE_REVIEW.md).
5. Afterwards, clean up. For a new case, delete the file with `git clean -f content/annotations/ID.json`. For a correction, put the old one back with `git restore content/annotations/ID.json`. Then go back to your own branch with `git switch -`, or `git switch NAME` if you have moved since.

The same steps work for the next pull request.

### For maintainers

GitHub Actions runs the workflow, the tools and the tests as they are in the pull request. If a pull request also changes `.github/workflows/`, `tools/` or a test, green checks prove nothing about its cases, because they are its own version of the checks. Read those changes first. Then rebuild the bundle on your own computer before you merge, with the tools from `master` unless you have read and want the new ones.

To add new cases, retire a case or bring in the newest licence texts, build everything with `python tools/build_cases.py`. It reads every case again, which takes several minutes the first time, and writes nothing when one of them no longer builds. Most often that is a clean case whose lines were changed upstream: correct it, or retire it by moving its annotation out of `content/annotations/`. A case can only be retired before its season begins, or counts as begun: after that the builder refuses, because a season is dealt from the cases in the bundle, and a retired case only leaves the facts behind that saves need. While the full build is refused, `--only` still works for the other cases, also for new ones. Run `bun run check:schedule` afterwards: it fails when shifts change that players may already have.

To take back a correction that was merged, revert it and then build its case again with `--only ID`. A revert alone also puts the old day of the build back, and the checks refuse a bundle that is older than the one on `master`.

When a check stops because it asked GitHub for too much, read the pull request, and run the same check on your own computer with a higher limit. The comment next to `MOST_REQUESTS` in `tools/check_bundle.py` says how.

A project that changes its licence file does not fail anyone's checks. The checks print a note about it when the tools change, and the next full build brings the new text in.

## Change the app

```sh
bun install
bun run dev
```

Press `w` to open the game in a browser, or scan the code with Expo Go on a phone. The [Tests section of the README](README.md#tests) lists every check. Before you open a pull request, run at least:

```sh
bun run typecheck
bun run test
bun run test:tools
```

GitHub Actions runs these and the browser tests on every pull request.

- Keep a pull request to one thing, and say what changes for the player.
- Add a test that fails without your change, where a test is possible.
- Ask in an issue before you add a dependency.
- A change that adds a network request or stores anything new must follow [docs/PRIVACY_RULES.md](docs/PRIVACY_RULES.md).
- Players' saved progress must survive. A change to the save format needs a migration and a test that an old save still loads.

## Report a problem

[Open an issue](https://github.com/jaxsonoles/reviewgod/issues/new/choose). For a wrong case, give its title and a link to the commit or discussion that shows what is wrong. GitHub needs an account, and its terms set a minimum age of 13. If you are younger, ask a parent or a teacher to send it.
