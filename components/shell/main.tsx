import { FOCUS_RING, FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { Platform, View, type ViewProps } from 'react-native';

const CONTENT_ID = 'content';

const InsideMain = React.createContext(false);

/**
 * The part of a screen that is its own, without the navigation and the bar at the top. On web it is the `main`
 * landmark. Inside another one it is a plain box, so an error screen can use it wherever it is shown. For the same
 * reason it asks nothing of the router, which may be what broke.
 */
export function Main({ className = 'flex-1', ...props }: ViewProps) {
  const inside = React.useContext(InsideMain);
  const landmark = Platform.OS === 'web' && !inside ? ({ role: 'main', id: CONTENT_ID } as const) : undefined;
  return (
    <InsideMain.Provider value={true}>
      <View {...landmark} className={cn(FOCUS_RING_INSET, className)} {...props} />
    </InsideMain.Provider>
  );
}

/** Web only: the first stop of the Tab key, out of sight until then. It leads past the navigation. */
export function SkipLink() {
  if (Platform.OS !== 'web') return null;
  const skip = (e: React.MouseEvent) => {
    // The router must not take the "#content" for a new address.
    e.preventDefault();
    // Screens further back in the history stay in the page without taking any room. The player means the one on top.
    const main = [...document.querySelectorAll<HTMLElement>('main')].find((el) => el.getClientRects().length > 0);
    if (!main) return;
    // Only for now. If it could always be focused, a click on any text would put the focus on it.
    main.tabIndex = -1;
    main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true });
    main.focus({ preventScroll: true });
  };
  return (
    <a
      href={`#${CONTENT_ID}`}
      onClick={skip}
      className={cn(
        'bg-primary text-primary-foreground font-sans-medium absolute left-2 top-2 z-50 -translate-y-20 rounded-md px-4 py-2.5 text-sm focus:translate-y-0',
        FOCUS_RING
      )}>
      Skip to content
    </a>
  );
}
