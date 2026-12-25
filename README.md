<img src="assets/icon.svg" width="64" height="64" alt="">

# Got Through

A game about code review, played with real changes from open-source projects.

You see a merged change from a Python project. Some were later reverted or fixed, some were fine. Tap the line you would block on, or approve. Then you see what actually happened.

It works offline after the first visit, needs no account and has no ads or analytics. The answers come from git history.

<p>
  <img src="docs/images/queue.png" width="250" alt="The queue on a phone: today's shift of five pull requests, with a Start review button.">
  <img src="docs/images/review.png" width="250" alt="A review: the added and removed lines of a Python file, with the buttons Approve and Request changes. No line is picked yet.">
  <img src="docs/images/stats.png" width="250" alt="The performance review after nine shifts: rank, points, catch rate, false alarms, uptime and commendations.">
</p>

## How to play

1. Open today's shift: five pull requests, the same for everyone that day.
2. Read the description and the changed lines. Stuck? Ask a teammate for a hint. It costs some points.
3. Tap the line that worries you and press **Request changes**, or press **Approve** if the change is fine.
4. If you found the bug, say what it breaks for bonus points.
5. See the real history: when it was fixed, how, and what to look for next time.

There is more after the shift: **Practice** has every case, and **On call** keeps them coming until you have made three mistakes. You need to know basic Python, nothing else.

## Run it yourself

You need [Bun](https://bun.sh) and [Node.js](https://nodejs.org) 22.

```sh
bun install
bun run build:web
bun run play
```

Open http://localhost:4173, or the address it prints for your phone on the same Wi-Fi. For the native app, run `bun run dev` and scan the code with Expo Go.

Once the game has a public address, set `expo.extra.publicUrl` in `app.json` to it, starting with `https://`. Shared results then end with that link.

## Contributing

You can help without writing any code: propose a change that would make a good case, or play someone's new case blind and check it.

- [CONTRIBUTING.md](CONTRIBUTING.md): how to add, check and review a case, and how to change the app
- [Propose a case](https://github.com/jaxsonoles/reviewgod/issues/new?template=propose-case.yml), or [report a problem](https://github.com/jaxsonoles/reviewgod/issues/new/choose)
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md): how we treat each other
- [SECURITY.md](SECURITY.md): how to report a security problem in private
- [docs/PRIVACY_RULES.md](docs/PRIVACY_RULES.md): what the game must never do with data about players

## Tests

```sh
bun run typecheck        # TypeScript
bun run test             # unit tests for lib/, components/ and tools/
bun run test:coverage    # the same, with a coverage table
bun run test:tools       # Python tests for the case tools (standard library only)
python tools/check_bundle.py   # fails if content/cases.json is not what the annotations build
bun run check:schedule   # fails if your branch changes shifts players may already have been dealt
bun run build:web        # the browser tests need a build
bun run check:dist       # checks the build: pages, headers, offline file list, size, nothing private
bunx playwright install chromium   # once
bun run test:e2e         # plays the built game in a browser, desktop and phone
```

To find browser tests that only pass on a fast machine, slow the browser's processor down. The time limits in `playwright.config.ts` grow with it, so what fails is most often a test that does not wait for what it needs. A few tests set a limit of their own, which stays as it is, so they can also fail for being slow:

```sh
CPU_SLOWDOWN=4 bun run test:e2e e2e/uptime-strip.e2e.ts --project=desktop --workers=1
```

Every pull request runs all of these on GitHub Actions (`.github/workflows/ci.yml`). Browser tests live in `e2e/` and are named `*.e2e.ts`. Unit tests sit next to the code they test and are named `*.test.ts`.

`check:schedule` deals every day from `LAUNCH_DAY` to the end of the current season, before and after your change, and names the days that differ. A season counts as begun three days before it starts in the earliest time zone. It compares your files with the point where your branch left `origin/master`. To compare with another commit, name it: `bun run check:schedule <commit>`. While `LAUNCH_DAY` is more than three days away, no shift is protected.

## How cases are made

1. `python tools/mine.py bugs` searches permissively licensed repositories for commits that name the change they repair ("Regression in `<sha>`", "This reverts commit `<sha>`"). `python tools/mine.py clean` finds small logic changes that are still on the main branch years later.
2. Someone writes the explanation and points at the faulty lines, following [docs/CURATION.md](docs/CURATION.md).
3. Someone else plays the case blind, then checks every claim, following [docs/CASE_REVIEW.md](docs/CASE_REVIEW.md).
4. `bun run cases` fetches the code, dates and messages from the real commits and rejects any case that does not match them.

The miner uses the GitHub CLI's login, or `GITHUB_TOKEN`.

## Layout

- `app/`, `components/`: the Expo app. UI is [React Native Reusables](https://reactnativereusables.com) on Uniwind.
- `lib/game/`: scoring, daily shift, on call, stats, saving. `bun run test`.
- `content/annotations/`: the hand-written part of each case. `content/cases.json` is generated.
- `tools/`: miner, case builder, offline support, local server.

[docs/SPEC.md](docs/SPEC.md) is the product spec. Code shown in the game belongs to its projects and keeps their licences, listed in the app under You, Licences.
