/** Plex Mono advances 0.6em per glyph. */
export const CODE_FONT_SIZE = 13;
export const CHAR_WIDTH = CODE_FONT_SIZE * 0.6;

/** Never let wrapped-mode indentation take more than this share of the code row. */
export const MAX_WRAP_INDENT_SHARE = 0.4;

/**
 * Spacer width in px for a wrapped diff line. Approaches `availableWidth * MAX_WRAP_INDENT_SHARE`
 * asymptotically so every line keeps at least 60% of the row for code at every `fontScale`,
 * while deeper lines still indent further than shallower ones.
 */
export function wrappedIndentWidth(indent: number, fontScale: number, availableWidth: number): number {
  if (!(indent > 0) || !(availableWidth > 0)) return 0;
  const scale = Number.isFinite(fontScale) && fontScale > 1 ? fontScale : 1;
  const raw = indent * CHAR_WIDTH * scale;
  if (!Number.isFinite(availableWidth)) return raw;
  const cap = availableWidth * MAX_WRAP_INDENT_SHARE;
  // The same as (cap * raw) / (cap + raw), written so that a huge or endless indent gives the cap
  // and not Infinity or NaN.
  return cap / (1 + cap / raw);
}
