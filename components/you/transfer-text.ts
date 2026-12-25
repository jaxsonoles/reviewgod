import { plural } from '@/components/game/dates';
import type { SaveProblem } from '@/lib/game/save-status';

/** While the save on the device could not be loaded, the game may be showing less than the player has. */
function saveNotLoaded(problem: SaveProblem | null): boolean {
  return problem === 'unreadable' || problem === 'corrupt';
}

/** What to tell the player after an export. Empty when the file is known to hold everything. */
export function exportNote(problem: SaveProblem | null, reviews: number): string {
  if (!saveNotLoaded(problem)) return '';
  return `Exported ${plural(reviews, 'review')}. Your saved progress could not be loaded, so this file may be missing reviews.`;
}

/** What the import dialog asks before it replaces the player's progress. */
export function importQuestion(problem: SaveProblem | null, incoming: number, onDevice: number): string {
  const replaces = saveNotLoaded(problem)
    ? 'your saved progress, which could not be loaded,'
    : `the ${plural(onDevice, 'review')} on this device,`;
  return `The export has ${plural(incoming, 'review')}. It replaces ${replaces} and your settings. It cannot be undone.`;
}
