# Privacy rules

Got Through is written for high school and college students. Some players may be under 16, or even under 13. Laws such as COPPA in the United States, Article 8 of the GDPR in the EU and the Age Appropriate Design Code in the UK give children extra protection. The simplest way to respect that is to collect nothing, from anyone.

These are rules for everyone who changes the game, not advice. A pull request that breaks one is not merged. They are engineering rules and were not written or checked by a lawyer.

## What the game does today

It has no account, no server of its own, no ads and no analytics. The game never sends its save anywhere by itself. It leaves the device when the player exports it on a phone or moves an exported file. A backup that the phone itself makes may also include it.

### What leaves the device

Every request to a website carries the network address of the device, the address that is wanted, and what the browser says about itself. That includes its kind and version, the system it runs on and the languages it is set to.

**To the company that hosts the website**, from the browser version only. The phone app carries its files with it.

- **Page loads.** Each time the player opens or reloads a page, the browser asks the host for it, with the full address. This is so even when an offline copy is stored: the copy is used only if the host does not answer within three seconds, cannot be reached or reports an error of its own. Moving from screen to screen inside the game loads no page, except when the player leaves the error screen after some crashes.
- **The offline copy.** On the first visit, and again after each new version, the browser downloads all files of the game to store them.
- **Other files.** Scripts, fonts and images come from the offline copy once it is stored. A file that is missing from it is asked from the host. A browser that cannot store the copy gets all files from the host or from its own file cache. A request for a file also names the page that needs it.
- **The check for a new version.** The browser asks for `sw.js` from time to time, mostly after a page load.

The game puts these things in the address of a page, and nothing else:

| Address | What it says |
|---|---|
| `/`, `/practice`, `/postmortems`, `/you`, `/oncall`, `/about`, `/licenses`, `/welcome`, `/tutorial` | the screen |
| `/review/<case>` | the case |
| `?mode=` on a review | `shift`, `practice` or `oncall` |
| `&pos=` on a shift review | its place in the shift, from 1 to 5 |
| `&retry=1` on a review | the player asked to try the case again |
| `/report?day=` | the day of the shift report |

None of these is unique to a player, a visit or a run. Before [issue #219](https://github.com/jaxsonoles/reviewgod/issues/219) was fixed, an on-call review also had `&run=` with the number of the run, which is the time it started. Such an address can still be in a history or a bookmark. Each time one like that is opened, the whole page load sends the number to the host: once in the address of the page, and once more with every file the page then asks the host for, because each of those requests names the page that needs the file. Without the offline copy that is 11 requests at the time of writing: the page, two scripts, a style sheet and seven fonts. With the offline copy in use it is only the page itself. The game then takes the number out of the address, so a reload sends it no more.

Addresses also stay in the browser's history. Anyone who gets a copied address can read what it holds.

**To other sites**, only when the player presses something:

| The player presses | What is sent | To whom |
|---|---|---|
| A source of a case | a request for that page | GitHub, or Django's issue tracker for some Django cases |
| "Open the original" on the Licences screen | a request for that page. The browser version also names the game's own site as the page the visit came from. | GitHub |
| "Report a problem" on the You screen | a request for GitHub's new-issue page, with the app version and the platform in its address | GitHub |
| "Report on GitHub" after a crash | the same, with the details of the error added to the address. The browser version also names the game's own site as the page the visit came from. | GitHub |
| "Share" on a result | the result as text. It is put on the clipboard, and handed to the app the player picks if the device has a share menu. | that app |
| "Export" on a phone | the save as text | the app the player picks |

"Export" in a browser saves a file on the device and sends nothing. "Import" reads a file, or the clipboard on a phone, and sends nothing.

**GitHub receives what is in the address as soon as the link is pressed**, even if the player closes the page straight away. Nothing is published until the player submits the form on GitHub. `lib/report.ts` builds these addresses. They hold:

- for both reports: the app version, and the platform, which is `web`, or `ios` or `android` with the version of the system
- after a crash only:
  - the kind of error and the start of its message, up to the first word that could hold something private
  - the screen it happened on and the case that was open, without the part of the address after the `?`
  - up to eight calls from the error, each with a function name, a file name, a line and a column

The game adds no review, points or setting to them. "Copy details" on the error screen puts the same details of the error on the clipboard and sends nothing.

### What stays on the device

| What | Where | Until |
|---|---|---|
| The save: reviews (case, day, time, kind of play, on-call run, answer, result, hint used, whether the follow-up question was answered correctly, seconds, points), the shifts dealt, the current on-call run and the best one, commendations, settings, and the times of the last reset or import and of the last changes to the settings and today's shift | local storage, or the app's storage on a phone: `got-through-game` | "Reset progress" replaces it with an empty one. Clearing the site or app data removes it. |
| A copy of a save that was damaged, made before the game writes over it. It may hold reviews. | the same place: `got-through-game.corrupt-<time>` | "Reset progress" deletes them, and so does clearing the site or app data |
| A number from 0 to 999,999, picked at random by "Reset progress", so that every open tab can tell that there was a reset. It is never sent, and too short to tell players apart. | the same place: `got-through-game.reset` | the next "Reset progress" replaces it. Clearing the site or app data removes it. |
| A test value, `1`, to find out whether saving works | local storage, in the browser version only: `got-through-game.check` | it is removed at once |
| The time spent and whether the hint was used, for a review that is not finished yet | the browser tab's session storage: `got-through-attempt:` and a name made of the kind of play, the case, the on-call run, the day of a shift and whether it is a retry. On a phone, only in memory. | the review is done, "Reset progress" is used, or the tab or app is closed |
| Which on-call run a case was last opened in, so that a page of an old run does not turn into one of a new run | the browser tab's session storage: `got-through-oncall:<case>`, with the number of the run. On a phone, only in memory. | "Reset progress" is used, or the tab or app is closed |
| The number of the last reset that this tab knows of, so that a tab that was away during a reset clears the two above when it comes back | the browser tab's session storage: `got-through-notes-reset`. On a phone, only in memory. | the tab or app is closed |
| The website's own files, for the offline copy | the browser's cache: `got-through-` and a version | a newer version replaces them, or the site data is cleared |

The game sets no cookie and puts no name or contact detail in any of this.

## Never

1. **Never ask who the player is.** No field for a name, age, birthday, email address, phone number, school, photo or location, not even an optional one.
2. **Never recognise a player.** No tracking cookies, advertising IDs, device IDs, fingerprints or visitor IDs. The game adds nothing to a request that links one page load to another.
3. **Never load anything from another company.** No ads, social media embeds, tracking pixels, or fonts, scripts, images or videos from another site.
4. **Never send reports in the background.** No analytics, session recording or crash reporting service.
5. **Never send free text anywhere on its own.** What a player types in the review comment box is at most shown back to them after the review. It is not saved or sent.
6. **Never use personal data to get someone to play more**, and never ask a player to invite others by giving their contact details.

## Allowed

- Progress and settings on the player's own device, when the game needs them to work. A new value goes in the table above, in the same pull request.
- Links that the player presses, to pages that show something about the case or the project.
- Sharing that the player starts, with text that they can read before they send it. It must not hold anything that identifies them.
- The host's ordinary request logs, which any website has. Do not use them to follow a person, and do not put anything new in an address: the host sees it. If a change needs to, add it to the table of addresses above.

## Needs a decision first

Open an issue and get a maintainer's agreement before writing code for any of these.

- **Measuring use.** Only totals, such as page views per day. No cookie, no stored identifier, no fingerprint, no record per person, and no third party that may use the numbers for itself. The privacy page must say so before it is switched on.
- **Feedback inside the game.** The form must say, next to the text box: "Do not write your name, email address, school or anything else about yourself or other people." Fixed choices come first and free text is optional. Delete the free text once the report has been dealt with, and remove personal information as soon as someone sees it.
- **Notifications.** Only local reminders that the device makes by itself, off until the player turns them on.
- **Accounts, leaderboards, chat, or any way for players to see each other.** These need a written child-privacy review by someone qualified, finished before any code is merged. It must cover age and parental consent in the places the game is offered, what is stored, for how long, and how it is deleted.

## How this is checked

`tools/privacy_rules.test.ts` runs with `bun run test`. It reads:

- code: the `.ts`, `.tsx`, `.js`, `.jsx` and `.mjs` files in `app/`, `components/`, `lib/` and `public/`, except tests (`*.test.ts`, `*.test.tsx`), `test-mocks.ts` and `fixtures/` folders
- other files: `.html`, `.css`, `.svg`, `.json` and `.webmanifest` in the same folders, and the style sheets in the root
- the `dependencies` in `package.json`, and `app.json`

It fails if it finds:

- one of these names in code: `fetch`, `XMLHttpRequest`, `WebSocket`, `WebTransport`, `EventSource`, `RTCPeerConnection`, `sendBeacon`, `cookie`, `cookieStore`. It also looks for the common ones in scripts kept as text, between `<script>` tags and in the other files.
- an outside address in a text in code, between `<style>` or `<script>` tags, or in one of the other files, whatever it is used for. That is anything that starts with `http://`, `https://`, `ws://` or `wss://`, or with `//` and a host name such as `example.com`. The only one allowed is this project's page on GitHub, which opens when the player presses a link. A new link goes on the list in the test.
- `<iframe>`, `<embed>`, `<object>` or `<WebView>` in code
- a package whose name is known for analytics, ads, crash reports, device details or requests
- an `updates` section in `app.json`, which could make the phone app ask an update server

Comments in code do not count. Comments in the other files do, so write an address there without `https://`. Addresses that only name a format are allowed: XML namespaces, the DOCTYPE, and `$schema` in JSON.

It cannot find:

- an address put together while the game runs, or one that comes from data. The links of a case come from `content/cases.json` and those of a licence from `content/licenses.json`, which the test does not read.
- a forbidden name that is worked out while the game runs
- an address in the words between other tags, such as `<Text>`, which are only shown
- what a package does by itself, or a package whose name it does not know
- requests made by the service worker and the other scripts in `tools/`
- a new form field, a new value stored on the device, or something new in a page address, a report or a shared text

`e2e/oncall-address.e2e.ts` plays an on-call run against a server that writes down every request, the service worker's included. It also reads the links on the screens of the run and the addresses the game gives the browser. It fails if one of them holds anything but the game's own paths and the values in the table of addresses, or if a screen is handed the number of the run. It does not visit every screen.

So the pull request template also asks whether a change adds a network request or stores anything new, and reviewers check the second list by hand.

If the test stops a change that keeps to these rules, change the test and this page in the same pull request and explain why.

## Draft text for the privacy page

The site has no privacy page yet ([issue #85](https://github.com/jaxsonoles/reviewgod/issues/85)). Its section about children must agree with this page.

**This is a draft. The owner must have it checked by someone qualified before it is published.**

> **Children**
>
> Got Through is written for high school and college students who know some Python. It does not ask anyone, of any age, for a name, an age, an email address or other contact details. There are no accounts, no ads and no analytics. Your progress is kept on your device. "Reset progress" deletes it there, but not a copy that you exported or shared. The time spent on a review you have not finished, and whether you asked for the hint, stay until you finish it, use "Reset progress", or close the tab or the app. A note of which on-call run you opened a case in stays until you use "Reset progress" or close the tab or the app. "Reset progress" also leaves a random number on your device, so that other open tabs notice it. It says nothing about you and is never sent.
>
> When you open or reload a page of the website, the company that hosts it receives what any site receives from a visit: your network address, the address of the page, and what your browser says about itself, such as its kind and version, the system it runs on and your languages.
>
> Links in the game open other websites, such as GitHub. A site you open receives the same kind of information. It has its own rules and may ask for a minimum age.
>
> "Report a problem" opens a form on GitHub. When you press it, GitHub also receives the version of the game and whether you play in a browser or on a phone, with the version of the phone's system. After a crash, "Report on GitHub" adds the error and the screen it happened on. Nothing is published until you submit the form. What you submit is public, so do not include your name, your school or anything else about yourself.

The page must also say what the web host logs and for how long, for visitors of every age. The host receives the page addresses in the table above.
