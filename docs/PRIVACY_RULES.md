# Privacy rules

Got Through is for high school and college students. Some players are under 16, and some may be under 13. Laws such as COPPA in the United States, Article 8 of the GDPR in the EU and the Age Appropriate Design Code in the UK give children extra protection. The simplest way to respect that is to collect nothing, from anyone.

These are rules for everyone who changes the game, not advice. A pull request that breaks one is not merged. They are engineering rules and were not written or checked by a lawyer.

## What the game does today

- It has no account, no server of its own, no ads and no analytics.
- The website asks only its own address for its own files. After the first visit it works offline.
- It opens other sites only when the player presses a link: the real commits, pull requests and issues on GitHub, the licences, or a problem report.
- A problem report opens a filled-in form on GitHub. Nothing is sent until the player reads it and submits it there. It holds the app version, the platform and, after a crash, the error and the screen it happened on. It never holds reviews or settings.

What it keeps on the player's own device:

| What | Where | Until |
|---|---|---|
| Reviews (case, day, time, answer, seconds, points), the shifts dealt, on-call runs, commendations and settings | the browser's local storage, or the app's storage on a phone | the player presses "Reset progress" or clears the browser or app data |
| The time spent and the hint used on a review that is not finished yet | the browser tab's session storage | the review is done or the tab is closed |
| The game's own files, so it works offline | the browser's cache | an update replaces them or the player clears the site data |

None of it says who the player is. "Export progress" makes a copy, and the player decides where it goes.

## Never

1. **Never ask who the player is.** No field for a name, age, birthday, email address, phone number, school, photo or location, not even an optional one.
2. **Never recognise a player.** No tracking cookies, advertising IDs, device IDs, fingerprints or random visitor IDs. Nothing that links two visits, two devices or two sites.
3. **Never load anything from another company.** No ads, social media embeds, tracking pixels, or fonts, scripts, images or videos from another site.
4. **Never send reports in the background.** No analytics, session recording or crash reporting service.
5. **Never send free text anywhere on its own.** What a player types in the review comment box stays in the game.
6. **Never use personal data to get someone to play more**, and never ask a player to invite others by giving their contact details.

## Allowed

- Progress and settings on the player's own device, when the game needs them to work. A new value goes in the table above, in the same pull request.
- Links that the player presses, to pages that show something about the case or the project.
- Sharing that the player starts, with text that they can read first. It must not hold anything that identifies them.
- The host's ordinary request logs, which any website has. Do not add to them, and do not use them to follow a person.

## Needs a decision first

Open an issue and get a maintainer's agreement before writing code for any of these.

- **Measuring use.** Only totals, such as page views per day. No cookie, no stored identifier, no fingerprint, no record per person, and no third party that may use the numbers for itself. The privacy page must say so before it is switched on.
- **Feedback inside the game.** The form must say, next to the text box: "Do not write your name, email address, school or anything else about yourself or other people." Fixed choices come first and free text is optional. Delete the free text once the report has been dealt with, and remove personal information as soon as someone sees it.
- **Notifications.** Only local reminders that the device makes by itself, off until the player turns them on.
- **Accounts, leaderboards, chat, or any way for players to see each other.** These need a written child-privacy review by someone qualified, finished before any code is merged. It must cover age and parental consent in the places the game is offered, what is stored, for how long, and how it is deleted.

## How this is checked

- `tools/privacy_rules.test.ts` runs with `bun run test`. It fails if the app's source makes a network request of its own, loads something from another site or uses cookies, if a known analytics, advertising or crash reporting package is added, or if the app is set up to ask an update server.
- The pull request template asks whether a change adds a network request or stores anything new.
- The test cannot catch everything, for example a new form field or a package it does not know. Reviewers check those by hand.

If the test stops a change that keeps to these rules, change the test and this page in the same pull request and explain why.

## Text for the privacy page

The site's privacy page does not exist yet. When it is added ([issue #85](https://github.com/jaxsonoles/reviewgod/issues/85)), its section about children must say the same as this page. Use this text:

> **Children**
>
> Got Through is made for students, and some of them are children. The game does not ask anyone for their name, age, email address or any other personal information. There are no accounts, no ads and no tracking. Your progress stays on your device, and "Reset progress" deletes it.
>
> Links in the game open other websites, such as GitHub, which have their own rules and may ask for a minimum age. If you report a problem on GitHub, what you write is public. Do not include your name, your school or anything else about yourself.

The page must also say what the web host logs and for how long, for visitors of every age.
