import * as React from 'react';

const RECENT_MS = 15 * 60 * 1000;
const celebrated = new Set<string>();

export const wasCelebrated = (day: string): boolean => celebrated.has(day);

export function noteCelebrated(day: string): void {
  celebrated.add(day);
}

export function clearCelebrations(): void {
  celebrated.clear();
}

/** True once per app session, right after a shift is finished, so the strip can make a moment of it. */
export function useShiftCelebration(day: string, complete: boolean, finishedAt: number | null): boolean {
  const [play] = React.useState(
    () => complete && finishedAt !== null && Date.now() - finishedAt < RECENT_MS && !wasCelebrated(day)
  );
  React.useEffect(() => {
    if (play) noteCelebrated(day);
  }, [play, day]);
  return play;
}
