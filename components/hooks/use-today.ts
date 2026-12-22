import { dayKey } from '@/lib/game/daily';
import * as React from 'react';
import { AppState } from 'react-native';

/**
 * Today's local day key, updated at midnight and whenever the app comes back to the foreground,
 * so a queue left open overnight moves on to the new shift instead of showing yesterday's.
 */
export function useToday(): string {
  const [today, setToday] = React.useState(dayKey);

  React.useEffect(() => {
    const check = () => setToday(dayKey());
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const timer = setTimeout(check, Math.min(midnight.getTime() - now.getTime(), 2_147_000_000));
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [today]);

  return today;
}
