# Got Through: product spec

A phone game for code review. You see a real merged change from an open-source Python project. Some were later reverted or hotfixed, some were fine. Tap the line you would block on, or approve. Then see what actually happened.

Expo app (iOS, Android, web) with expo-router. Works offline, no account, no server, no model calls. Cases are bundled from `content/cases.json`. Types: `lib/game/types.ts`.

**Player:** a student on a bus with ten minutes and no senior developer to learn from. High school or college.
**Feel:** your first real job on a good team, played for fun. The screen is a serious review tool; the jokes live in small moments around it.

## Loop
1. **Queue** (home). Today's shift: five pull requests, the same for everyone that day.
2. **Review.** Read the description and diff. Tap a line to leave a blocking comment there, then "Request changes"; or "Approve". One optional hint ("Ask a teammate").
3. **Diagnose.** Only after a direct or near hit: pick what breaks, from three options. Bonus points.
4. **What actually happened.** Verdict, real timeline (merged, days unfixed, reverted), the real quote from the fix, why, the real fix diff, the lesson, links to the commits.
5. **Shift report** after five. Score, what got through, streak, share text. All of it is about that shift: its uptime is of its own reviews, and an older report shows the streak as it stood at the end of that day.

Other places: **Practice** (every case, filter by status, category, difficulty), **Post-mortems** (everything you reviewed, the ones that got through first, retry), **Performance review** (rank, catch rate, false alarms, accuracy by category, settings, licences).

**First visit.** Three short pages, then "Try one together": one real Easy bug with coach marks, in the normal review screen. It is for learning only. It saves no review, points, medals, hint or time, can be skipped at every step, and can be replayed from the Performance review screen. Its case (`TUTORIAL_CASE_ID`) is never dealt to a shift or an on-call run. It is still in Practice, and counts there as a first attempt, since the game keeps no trace of the tutorial. Only leaving the tutorial, or skipping the pages before it, marks a player as onboarded.

## Verdicts
| Verdict | When | Base |
|---|---|---|
| `caught` | bug, tapped an answer line | 100 |
| `close` | bug, tapped a near line | 60 |
| `wrong-line` | bug, requested changes elsewhere | 20 |
| `got-through` | bug, approved | 0 |
| `clean-approve` | clean, approved | 100 |
| `false-alarm` | clean, requested changes | 0 |

Points = base x difficulty multiplier (1, 1.5, 2), minus 30% if the hint was used, plus 50 for a correct diagnosis. Rounded to whole numbers.

Signature idea: **your uptime.** The home screen has a status-page strip, one bar per day, whose shape and colour show how that day's shift went. A bug you approve is an incident in your production. Uptime is the share of counted reviews with no incident (nothing got through, no false alarm). Blocking on the wrong line is amber, not an incident. It is shown with one decimal, rounded down, and the same everywhere (`formatUptime`): 100% means that there was no incident at all.

## Honesty rules
- Anything presented as history must come from the case data. Invented flavour (pager alerts, ranks) must read as the game, never as something that happened to the real project.
- Dates prove merged and fixed, not released. Say "unfixed for N days", never "in production", "live" or "running". A clean case was on the main branch on the day it was checked: show that date, and claim nothing after it.
- Never show commit author names.
- Never reveal before submitting that a case is a bug or clean: no category, no "regression" label, no outcome, no id in visible text or the accessibility tree. The header and list rows show no pull request number, commit or branch either, as those differ between bugs and clean cases.

## Engine API (`lib/game`)
Pure and tested, except `store.ts`.

```ts
// cases.ts
export const CASES: GameCase[]; export function getCase(id: string): GameCase | undefined;
export const TUTORIAL_CASE_ID: string; // the guided first review, never dealt to a shift or on call
export const RETIRED: RetiredCase[]; // cases removed by an update: a few facts, so medals and accuracy keep them
export const CATEGORY_LABELS: Record<Category, string>;
// scoring.ts
export type Verdict = 'caught'|'close'|'wrong-line'|'got-through'|'clean-approve'|'false-alarm';
export type Decision = { type: 'approve' } | { type: 'request-changes'; at: LineRef };
export function judge(c: GameCase, d: Decision): Verdict;
export function points(c: GameCase, v: Verdict, o: { hintUsed: boolean; diagnosisCorrect: boolean | null }): number;
export function isGood(v: Verdict): boolean;      // caught, close, clean-approve
// daily.ts
export function dayKey(d?: Date): string;         // local 'YYYY-MM-DD'
export function shiftNumber(key: string): number; // 1 on launch day 2026-12-16
export function dailyCases(key: string, all?: GameCase[]): GameCase[]; // 5, deterministic
// stats.ts
export interface Review { caseId: string; day: string; mode: 'shift'|'practice'; at: number; decision: Decision; verdict: Verdict; hintUsed: boolean; diagnosisCorrect: boolean | null; points: number }
export interface Stats { reviewed: number; caught: number; gotThrough: number; falseAlarms: number; uptime: number | null; catchRate: number | null; totalPoints: number; streak: number; bestStreak: number; byCategory: { category: Category; seen: number; caught: number }[] }
export interface ShiftDay { reviews: Review[]; finished: boolean }
export function shiftDays(reviews: Review[], packs?: SavedShift[], poolSize?: number): Map<string, ShiftDay>; // only reviews of that day's saved pack count; a day with no saved pack goes by number
export function stats(reviews: Review[], today: string, all?: GameCase[], o?: { packs?: SavedShift[]; retired?: RetiredCase[] }): Stats;
export interface DayStatus { day: string; state: 'none'|'partial'|'ok'|'degraded'|'down'; good: number; total: number }
export function uptimeStrip(reviews: Review[], today: string, days: number, all?: GameCase[], packs?: SavedShift[]): DayStatus[]; // oldest first
export interface Rank { id: string; title: string; min: number; blurb: string }
export const RANKS: Rank[]; export function rankFor(points: number): { rank: Rank; next: Rank | null; progress: number };
export function uptimeOf(counted: Review[]): number | null; // of the reviews it is given
export function formatUptime(uptime: number): string; // '99.5%', never '100%' after an incident
export function streakAfter(byDay: Map<string, ShiftDay>, day: string): number; // at the end of `day`; 0 if that shift was not finished
export function shareText(day: string, reviews: Review[], packs?: SavedShift[], url?: string): string; // that shift's uptime; no titles, repos or ids; a streak of 2 or more; `expo.extra.publicUrl` last, if set
// store.ts  (zustand + AsyncStorage, versioned, survives corrupt data)
export const useGame: // { hydrated, reviews, settings: { haptics, theme: 'system'|'light'|'dark', onboarded }, addReview, setSetting, reset }
```
Daily mix: five cases with 1 or 2 clean (occasionally 0 or 3 so the ratio gives nothing away), easier first, no case repeated until the pool runs out. Adding cases later must not crash old saves. Catch rate and category accuracy use a player's first ever attempt at each case. Points and uptime count first attempts plus every shift review (first attempt per case per day), so shifts still matter when cases come back. Practice retries earn nothing.

`uptime`, `catchRate` and `rankFor().progress` are ratios from 0 to 1.

# Round two: play

Same honest tool, more game. Everything here must still read as the game, never as project history.

## On call (endless mode)
"You have the pager." Pull requests keep coming, in a fresh random order. Your error budget is three: every review that is not good (got through, false alarm, wrong line) burns one. When it is gone, the run ends. Score is how many you handled well. Best run is kept. No timer pressure. Clearing every case is a win state of its own.

## Your time against history
Each review records how long it took. On a catch, the outcome screen can say: "You spotted in 1m 42s what went unfixed for 124 days." Only for `caught`, only when `seconds` is known and under an hour, and only when daysLive is at least 1.

## The team
Three made-up teammates with names, initials avatars and distinct voices. They deliver the hint as a chat message and react in one short line after each verdict. Many variants so it does not repeat quickly. Kind when you miss. About says they are invented.

## Commendations
Earned from what you did and from true facts about the cases, for example catching a bug that really lived over a year, catching one by tapping a removed line, approving five clean changes in a row, a perfect shift.

## Engine API additions
```ts
// stats.ts: Review gains  mode: 'shift'|'practice'|'oncall';  seconds: number | null;  run?: string
// On-call reviews earn points and count for stats only when they are a first attempt, exactly like practice.
// daily.ts: today's pack must not change when an app update adds cases.
export interface SavedShift { day: string; ids: string[] }
export function resolveShift(day: string, saved: SavedShift | null, all?: GameCase[]): GameCase[]; // a removed case gives up only its own slot
export function savedShiftFor(day: string, shift: SavedShift | null, packs: readonly SavedShift[], done: ReadonlySet<string>): SavedShift | null;
export function shiftIds(day: string, saved: SavedShift | null, done: ReadonlySet<string>, all?: GameCase[]): string[]; // as above, but a removed case already reviewed that day keeps its slot
// oncall.ts
export const ERROR_BUDGET = 3;
export interface OnCallRun { id: string; startedAt: number; order: string[] }
export function unplayedShiftIds(day: string, reviews: readonly Review[], shift?: SavedShift | null, packs?: readonly SavedShift[], all?: GameCase[]): Set<string>;
export function newRun(seed: number, reviews: Review[], all?: GameCase[], defer?: ReadonlySet<string>): OnCallRun; // all cases but the tutorial's, never-reviewed ones first, bugs and clean well mixed; deferred cases (today's unplayed shift) go last
export interface OnCallState { handled: number; good: number; misses: number; budgetLeft: number; points: number; nextId: string | null; over: boolean; cleared: boolean }
export function onCallState(run: OnCallRun, reviews: Review[], all?: GameCase[], defer?: ReadonlySet<string>): OnCallState; // nextId skips deferred cases until they leave the set or nothing else remains
export function onCallShareText(state: OnCallState, url?: string): string; // same rules as shareText
// commendations.ts
export interface Commendation { id: string; title: string; description: string; earnedAt: number | null }
export function commendations(reviews: Review[], all?: GameCase[], o?: { packs?: SavedShift[]; retired?: RetiredCase[]; earned?: EarnedDates }): Commendation[]; // stable order, about ten
export type EarnedDates = Record<string, number>; // id to the time it was first earned
export function withEarned(earned: EarnedDates, reviews: Review[], packs: SavedShift[], all?: GameCase[]): EarnedDates;
export function newlyEarned(before: Commendation[], after: Commendation[]): Commendation[];
// store.ts adds: shift: SavedShift | null; openShift(day): void (saves today's pack once); packs: SavedShift[] (the pack of every day opened, kept for good); earned: EarnedDates (kept for good);
//   onCall: { run: OnCallRun | null; best: { good: number; points: number } | null }; startOnCall(day?: string): void (defers today's unplayed shift cases); finishOnCall(): void (updates best, keeps run for the summary until the next start)
```
