import * as React from 'react';
import { AppState } from 'react-native';

/**
 * A stopwatch that runs while `running` is true and the app or tab is visible, starting from
 * `initialMs` (time already spent on this review before the player left and came back).
 * Returns a reader of the elapsed milliseconds, so the time is taken at the moment of submitting
 * without re-rendering every second.
 */
export function useActiveMs(running: boolean, initialMs = 0): () => number {
  const total = React.useRef(initialMs);
  const since = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!running) return;
    const visible = () => AppState.currentState === 'active' || AppState.currentState == null;
    const pause = () => {
      if (since.current !== null) total.current += Date.now() - since.current;
      since.current = null;
    };
    const resume = () => {
      if (since.current === null) since.current = Date.now();
    };
    if (visible()) resume();
    const sub = AppState.addEventListener('change', (state) => (state === 'active' ? resume() : pause()));
    return () => {
      sub.remove();
      pause();
    };
  }, [running]);

  return React.useCallback(() => {
    const live = since.current === null ? 0 : Date.now() - since.current;
    return total.current + live;
  }, []);
}

/** Whole seconds for a review, never zero. */
export function toSeconds(ms: number): number {
  return Math.max(1, Math.round(ms / 1000));
}
