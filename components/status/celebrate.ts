import * as React from 'react';

const RECENT_MS = 15 * 60 * 1000;
const celebrated = new Set<string>();

/** True once per app session, right after a shift is finished, so the strip can make a moment of it. */
export function useShiftCelebration(day: string, complete: boolean, finishedAt: number | null): boolean {
  const [play] = React.useState(
    () => complete && finishedAt !== null && Date.now() - finishedAt < RECENT_MS && !celebrated.has(day)
  );
  React.useEffect(() => {
    if (play) celebrated.add(day);
  }, [play, day]);
  return play;
}
