import { Platform } from 'react-native';

/**
 * A review the player opened but has not decided yet. Leaving and coming back must not refund
 * the hint or reset the clock, so both are kept for the session (and across a reload on web).
 */
export interface Attempt {
  ms: number;
  hintUsed: boolean;
}

export const NEW_ATTEMPT: Attempt = { ms: 0, hintUsed: false };
const PREFIX = 'got-through-attempt:';
const memory = new Map<string, Attempt>();

/** The storage of this browser tab, or null on a phone and where the browser refuses it. */
export function session(): Storage | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function recallAttempt(key: string): Attempt {
  const hit = memory.get(key);
  if (hit) return hit;
  try {
    const raw = session()?.getItem(PREFIX + key);
    if (raw) {
      const v = JSON.parse(raw) as Partial<Attempt>;
      const ms = typeof v.ms === 'number' && Number.isFinite(v.ms) && v.ms >= 0 ? v.ms : 0;
      return { ms, hintUsed: v.hintUsed === true };
    }
  } catch {
    // A broken entry is the same as none.
  }
  return NEW_ATTEMPT;
}

export function rememberAttempt(key: string, patch: Partial<Attempt>): void {
  const next = { ...recallAttempt(key), ...patch };
  memory.set(key, next);
  try {
    session()?.setItem(PREFIX + key, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the in-memory copy still covers this session.
  }
}

export function forgetAttempt(key: string): void {
  memory.delete(key);
  try {
    session()?.removeItem(PREFIX + key);
  } catch {
    // Nothing to clean up.
  }
}
