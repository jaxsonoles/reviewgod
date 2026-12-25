import * as React from 'react';
import { Platform } from 'react-native';
import type { ModelLine } from './diff-model';

interface Options {
  enabled: boolean;
  lines: ModelLine[];
  domPrefix: string;
  onActivate: (item: ModelLine) => void;
  onClear: () => void;
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

const CONTROL = 'button, a, [role="button"], [role="link"], [role="radio"], [role="tab"], [role="switch"], [role="slider"], [role="checkbox"], [role="menuitem"]';

/** Enter on a focused control (Approve, Wrap, a teammate hint) belongs to that control, not the diff. */
function isOnControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target !== document.body && !!target.closest(CONTROL);
}

/** Keyboard review on web: j/k or arrows move a visible focus, Enter or c comments, Escape clears. */
export function useDiffKeys({ enabled, lines, domPrefix, onActivate, onClear }: Options) {
  const [focused, setFocused] = React.useState<string | null>(null);
  const latest = React.useRef({ lines, focused, onActivate, onClear });
  latest.current = { lines, focused, onActivate, onClear };

  React.useEffect(() => {
    if (!enabled || Platform.OS !== 'web' || typeof document === 'undefined') return;

    function move(delta: number) {
      const { lines: list, focused: cur } = latest.current;
      if (!list.length) return;
      const idx = cur ? list.findIndex((l) => l.key === cur) : -1;
      const nextIdx = idx === -1 ? (delta > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, idx + delta));
      const key = list[nextIdx].key;
      setFocused(key);
      document.getElementById(`${domPrefix}${key}`)?.scrollIntoView({ block: 'nearest' });
    }

    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const { focused: cur, lines: list } = latest.current;
      const hasFocus = cur !== null && list.some((l) => l.key === cur);
      switch (e.key) {
        case 'j':
          move(1);
          break;
        case 'k':
          move(-1);
          break;
        case 'ArrowDown':
          if (!hasFocus) return;
          move(1);
          break;
        case 'ArrowUp':
          if (!hasFocus) return;
          move(-1);
          break;
        case 'Enter':
        case 'c': {
          if (!hasFocus || (e.key === 'Enter' && isOnControl(e.target))) return;
          const item = list.find((l) => l.key === cur);
          if (item) latest.current.onActivate(item);
          break;
        }
        case 'Escape':
          setFocused(null);
          latest.current.onClear();
          break;
        default:
          return;
      }
      e.preventDefault();
    }

    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [enabled, domPrefix]);

  return [focused, setFocused] as const;
}
