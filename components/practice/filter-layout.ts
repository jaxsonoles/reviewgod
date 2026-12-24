const EDGE_GAP = 8;
const HEADER_RESERVE = 72;
const MAX_MENU_LIST_HEIGHT = 360;

/** Max height in pt for a scrollable FilterMenu option list so the open menu stays inside the safe area. */
export function filterMenuMaxHeight(windowHeight: number, insetTop = 0, insetBottom = 0): number {
  const usable = Math.max(0, windowHeight - insetTop - insetBottom - EDGE_GAP * 2);
  const limit = Math.max(0, usable - HEADER_RESERVE);
  return Math.min(limit, MAX_MENU_LIST_HEIGHT, Math.floor(usable * 0.5));
}

export const FILTER_MENU_EDGE_GAP = EDGE_GAP;
