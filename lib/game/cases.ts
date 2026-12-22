import bundle from '../../content/cases.json';
import type { CaseBundle, Category, GameCase } from './types';

const data = bundle as unknown as CaseBundle;

export const CASES: GameCase[] = data.cases;

const BY_ID = new Map<string, GameCase>(CASES.map((c) => [c.id, c]));

export function getCase(id: string): GameCase | undefined {
  return BY_ID.get(id);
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
