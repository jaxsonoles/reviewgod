import * as React from 'react';

const subscribe = () => () => {};

/**
 * False while React hydrates the static web HTML, true on every render after that (and always on native).
 * Anything that depends on the window size or today's date must wait for it, or the first client render
 * differs from the HTML built at export time and React throws the page away and renders it again.
 */
export function useIsClient(): boolean {
  return React.useSyncExternalStore(
    subscribe,
    () => true,
    () => false
  );
}
