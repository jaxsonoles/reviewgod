/** The contract between the case builder (tools/build_cases.py), the engine and the UI. */

export type Category =
  | 'none-handling'
  | 'edge-case'
  | 'wrong-condition'
  | 'type-mismatch'
  | 'state-mutation'
  | 'error-handling'
  | 'api-contract'
  | 'concurrency'
  | 'performance'
  | 'encoding-parsing';

export type Difficulty = 1 | 2 | 3;

export interface DiffLine {
  /** ctx = unchanged, add = added by the change, del = removed by the change */
  t: 'ctx' | 'add' | 'del';
  /** line number in the old file, null for added lines */
  o: number | null;
  /** line number in the new file, null for removed lines */
  n: number | null;
  /** source text, verbatim from the commit */
  s: string;
}

export interface DiffHunk {
  /** trailing text of the @@ header, usually the enclosing def or class */
  scope: string;
  lines: DiffLine[];
}

export interface DiffFile {
  path: string;
  add: number;
  del: number;
  hunks: DiffHunk[];
}

export interface CommitRef {
  sha: string;
  url: string;
  /** ISO date: when the pull request was merged, or the commit date if it was pushed without one */
  date: string;
  /** first line of the commit message, verbatim */
  subject: string;
}

/** `side: 'new'` refers to DiffLine.n, `side: 'old'` to DiffLine.o (for removed lines). */
export interface LineRef {
  path: string;
  side: 'new' | 'old';
  line: number;
}

export interface GameCase {
  id: string;
  kind: 'bug' | 'clean';
  /** First season (see `seasonNumber`) that can deal this case; missing means 1. */
  since?: number;
  repo: string;
  license: string;
  title: string;
  /** null when the commit was pushed without a pull request */
  pr: { number: number; url: string; base: string } | null;
  original: CommitRef;
  files: DiffFile[];
  /** files in the real commit that are not shown (tests, docs) */
  hiddenFiles: number;
  prompt: string;
  hint: string;
  category: Category | null;
  difficulty: Difficulty;
  /** any one of these is a direct hit. Empty for clean cases. */
  answer: LineRef[];
  /** close enough for partial credit */
  near: LineRef[];
  diagnosis: { question: string; options: string[]; correct: number } | null;
  outcome:
    | {
        type: 'revert' | 'hotfix';
        fix: CommitRef;
        daysLive: number;
        /** verbatim quote from the real fix commit message */
        quote: string;
        files: DiffFile[];
      }
    /** every added line was still on the default branch at `headSha`, on the day `checked` */
    | { type: 'held'; checked: string; headSha: string };
  happened: string;
  why: string;
  lesson: string;
  links: { label: string; url: string }[];
}

/** What saved progress still needs to know about a case that was removed from the game. */
export interface RetiredCase {
  id: string;
  repo: string;
  kind: GameCase['kind'];
  category: Category | null;
  difficulty: Difficulty;
  /** null for clean cases */
  daysLive: number | null;
}

export interface CaseBundle {
  builtAt: string;
  cases: GameCase[];
  retired?: RetiredCase[];
}
