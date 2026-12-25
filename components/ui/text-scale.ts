import * as React from 'react';

// A phone can make all text up to about three times as large. Text to read and code follow it all the way. Only the
// words of controls stop earlier, where they have room next to each other. A browser has no such limit: there the
// layout makes room, and these numbers do nothing.

/** For buttons and the bar at the top. */
export const CONTROL_TEXT_MAX = 1.6;

/** For the tab bar. Four labels share the width of a phone, and the longest of them has room for no more than this. */
export const TAB_TEXT_MAX = 1.2;

/** The limit for every `Text` in a control. */
export const MaxTextScale = React.createContext<number | undefined>(undefined);
