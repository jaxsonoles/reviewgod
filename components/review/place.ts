/** Where the player is in the page, as a part of its whole height. The two scroll views of a review share it. */
export interface Place {
  current: number;
}

/**
 * Keeps that place for one of the two scroll views on a phone. `fullWhenIdle` says whether what is in it also has its
 * whole height while the other one scrolls. If so, that height is known when this one takes over, and it goes on at
 * once: a phone tells the size of the content only when it changes, which may be much later or never.
 */
export function keepPlace(at: Place, goTo: (y: number) => void, fullWhenIdle: boolean) {
  let width = 0;
  let height = 0;
  let waiting = false;
  return {
    takeOver() {
      waiting = !fullWhenIdle || height === 0;
      if (!waiting) goTo(at.current * height);
    },
    /** The content has a new size. */
    sized(newWidth: number, newHeight: number, active: boolean) {
      // Another width wraps the text in another way. Without one, something has opened or closed: nothing to do.
      const wrapped = newWidth !== width;
      width = newWidth;
      height = newHeight;
      if (!active) return;
      if (waiting || wrapped) goTo(at.current * height);
      waiting = false;
    },
    scrolled(y: number, contentHeight: number, active: boolean) {
      if (active && !waiting && contentHeight > 0) at.current = y / contentHeight;
    },
  };
}
