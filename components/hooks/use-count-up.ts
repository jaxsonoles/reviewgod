import * as React from 'react';
import { useReducedMotion } from 'react-native-reanimated';

/** Counts from 0 to `target` with an ease-out. Jumps straight there when motion is reduced or `play` is false. */
export function useCountUp(target: number, { play = true, duration = 700, delay = 0 } = {}): number {
  const reduced = useReducedMotion();
  const animate = play && !reduced && target > 0;
  const [value, setValue] = React.useState(animate ? 0 : target);

  React.useEffect(() => {
    if (!animate) {
      setValue(target);
      return;
    }
    let frame = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      if (start === null) start = now + delay;
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      setValue(Math.round(target * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animate, target, duration, delay]);

  return value;
}
