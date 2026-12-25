# Privacy rules

Got Through is written for high school and college students. Some players may be under 16, or even under 13. Laws such as COPPA in the United States, Article 8 of the GDPR in the EU and the Age Appropriate Design Code in the UK give children extra protection. The simplest way to respect that is to collect nothing, from anyone.

These are rules for everyone who changes the game, not advice. A pull request that breaks one is not merged. They are engineering rules and were not written or checked by a lawyer.

## What the game does today

It has no account, no server of its own, no ads and no analytics. Nothing about a player's reviews or settings leaves the device unless the player shares or exports it.

What does leave the device, when, and to whom:

| When | What | To whom |
|---|---|---|
| A page of the website is opened | The usual request for the site's own files. Its address can name the screen and the case. Once the offline copy is stored, most visits need no request. | The company that hosts the site |
| The player presses a link to a source or a licence | The usual request for that page | GitHub, or Django's issue tracker for some Django cases |
| The player presses "Report a problem" on the You screen | A request to GitHub's new-issue page. Its address holds the app version and the platform. | GitHub |
| The player presses "Report on GitHub" after a crash | The same, and its address also holds the details of the error listed below. | GitHub |
| The player presses Share, or exports progress on a phone | The result as text, or the exported progress | The app that the player picks. Share also puts the text on the clipboard. |

A usual request is what a browser sends to any site: the network address of the device, the kind of browser and the page that is wanted.

**GitHub receives what is in the address as soon as the link is pressed**, even if the player closes the page straight away. Nothing is published until the player submits the form on GitHub. `lib/report.ts` builds these addresses. They hold:

- for both reports: the app version, and the platform, which is `web`, or `ios` or `android` with the version of the system
- after a crash only:
  - the kind of error and the start of its message, up to the first word that could hold something private
  - the address of the screen inside the game, and the case that was open
  - up to eight calls from the error, each with a function name, a file name of the app and a line number

They never hold reviews, points or settings. "Copy details" on the error screen puts the same details on the clipboard and sends nothing.

What the game keeps on the player's own device:

| What | Where | Until |
|---|---|---|
| Progress: reviews (case, day, time, answer, seconds, points), the shifts dealt, the on-call run and best score, commendations and settings | local storage, or the app's storage on a phone: `got-through-game` | "Reset progress" empties it. Clearing the site or app data removes it. |
| Copies of a save that was damaged and could not be read, which may hold reviews | the same place: `got-through-game.corrupt-<time>` | "Reset progress" deletes them, and so does clearing the site or app data |
| A test value, `1`, to find out whether saving works | the same place: `got-through-game.check` | it is removed at once |
| The time spent and whether the hint was used, for a review that is not finished yet | the browser tab's session storage: `got-through-attempt:` and the review. On a phone, only in memory. | the review is done, or the tab or app is closed |
| The website's own files, so it works offline | the browser's cache: `got-through-` and a version | a newer version replaces them, or the site data is cleared |

None of it holds a name or a contact detail. An on-call run has a random number, to tell one run from the next. It never leaves the device, except inside progress that the player exports. "Export progress" on the website saves a file on the device.

## Never

1. **Never ask who the player is.** No field for a name, age, birthday, email address, phone number, school, photo or location, not even an optional one.
2. **Never recognise a player.** No tracking cookies, advertising IDs, device IDs, fingerprints or random visitor IDs. Nothing that links two visits, two devices or two sites.
3. **Never load anything from another company.** No ads, social media embeds, tracking pixels, or fonts, scripts, images or videos from another site.
4. **Never send reports in the background.** No analytics, session recording or crash reporting service.
5. **Never send free text anywhere on its own.** What a player types in the review comment box is shown back to them after the review. It is not saved or sent.
6. **Never use personal data to get someone to play more**, and never ask a player to invite others by giving their contact details.

## Allowed

- Progress and settings on the player's own device, when the game needs them to work. A new value goes in the table above, in the same pull request.
- Links that the player presses, to pages that show something about the case or the project.
- Sharing that the player starts, with text that they can read before they send it. It must not hold anything that identifies them.
- The host's ordinary request logs, which any website has. Do not add to them, and do not use them to follow a person.

## Needs a decision first

Open an issue and get a maintainer's agreement before writing code for any of these.

- **Measuring use.** Only totals, such as page views per day. No cookie, no stored identifier, no fingerprint, no record per person, and no third party that may use the numbers for itself. The privacy page must say so before it is switched on.
- **Feedback inside the game.** The form must say, next to the text box: "Do not write your name, email address, school or anything else about yourself or other people." Fixed choices come first and free text is optional. Delete the free text once the report has been dealt with, and remove personal information as soon as someone sees it.
- **Notifications.** Only local reminders that the device makes by itself, off until the player turns them on.
- **Accounts, leaderboards, chat, or any way for players to see each other.** These need a written child-privacy review by someone qualified, finished before any code is merged. It must cover age and parental consent in the places the game is offered, what is stored, for how long, and how it is deleted.

## How this is checked

`tools/privacy_rules.test.ts` runs with `bun run test`. It reads the source in `app/`, `components/`, `lib/` and `public/`, and fails if it finds:

- the name of a browser feature that sends requests or sets cookies, such as `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon` or `cookie`, in code or in a script kept as text
- an address of another site in any text in the code, whatever it is used for. The only one allowed is this project's page on GitHub, which opens when the player presses a link. A new link goes on the list in the test.
- an address of another site in a style sheet, HTML, SVG or JSON file
- an element that shows another page inside the game, such as `<iframe>` or a web view
- a package in `package.json` whose name is known for analytics, ads, crash reports, device details or requests
- an update server in `app.json`

It cannot find:

- an address put together while the game runs, or one that comes from data. The links of a case come from `content/cases.json`, which the test does not read.
- a forbidden feature reached through a name that is worked out while the game runs
- what a package does by itself, or a package whose name it does not know
- requests made by the service worker and the other scripts in `tools/`
- a new form field, a new value or identifier stored on the device, or new details in a report or a shared text

So the pull request template also asks whether a change adds a network request or stores anything new, and reviewers check the second list by hand.

If the test stops a change that keeps to these rules, change the test and this page in the same pull request and explain why.

## Draft text for the privacy page

The site has no privacy page yet ([issue #85](https://github.com/jaxsonoles/reviewgod/issues/85)). Its section about children must agree with this page.

**This is a draft. The owner must have it checked by someone qualified before it is published.**

> **Children**
>
> Got Through is written for high school and college students who know some Python. It does not ask anyone, of any age, for a name, an age, an email address or other contact details. There are no accounts, no ads and no analytics. Your progress is kept on your device. "Reset progress" deletes it there, but not a copy that you exported or shared.
>
> Links in the game open other websites, such as GitHub. A site you open receives what any site receives from a visit, such as your network address and the kind of browser you use. It has its own rules and may ask for a minimum age.
>
> "Report a problem" opens a form on GitHub. When you press it, GitHub also receives the version of the game and the kind of device. After a crash, "Report on GitHub" adds the error and the screen it happened on. Nothing is published until you submit the form. What you submit is public, so do not include your name, your school or anything else about yourself.

The page must also say what the web host logs and for how long, for visitors of every age.
