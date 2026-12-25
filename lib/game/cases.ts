import bundle from '../../content/cases.json';
import type { CaseBundle, Category, GameCase, RetiredCase } from './types';

const data = bundle as unknown as CaseBundle;

export const CASES: GameCase[] = data.cases;

/** Cases removed by an update. They are never dealt or listed, but reviews of them still count. */
export const RETIRED: RetiredCase[] = data.retired ?? [];

/** The case of the guided first review. Shifts and on call never deal it, so a counted review cannot repeat it. */
export const TUTORIAL_CASE_ID = 'sklearn-gridsearch-predict-proba';

const BY_ID = new Map<string, GameCase>(CASES.map((c) => [c.id, c]));

export function getCase(id: string): GameCase | undefined {
  return BY_ID.get(id);
}

/** Facts about every case a review can be about, removed ones included. */
export function caseFacts(all: readonly GameCase[], retired: readonly RetiredCase[]): Map<string, RetiredCase> {
  const facts = new Map<string, RetiredCase>(retired.map((c) => [c.id, c]));
  for (const { id, repo, kind, category, difficulty, outcome } of all) {
    const daysLive = outcome.type === 'held' ? null : outcome.daysLive;
    facts.set(id, { id, repo, kind, category, difficulty, daysLive });
  }
  return facts;
}

export const CATEGORY_LABELS: Record<Category, string> = {
  'none-handling': 'None handling',
  'edge-case': 'Edge case',
  'wrong-condition': 'Wrong condition',
  'type-mismatch': 'Type mismatch',
  'state-mutation': 'State mutation',
  'error-handling': 'Error handling',
  'api-contract': 'API contract',
  concurrency: 'Concurrency',
  performance: 'Performance',
  'encoding-parsing': 'Encoding & parsing',
};
