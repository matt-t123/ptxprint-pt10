/**
 * The divider between the settings and the PDF: the settings' share of the width, in percent. Either
 * side can be dragged down to nothing. No PAPI imports, so it can be unit-tested under plain Node.
 */

export const DEFAULT_SPLIT = 55;
export const SPLIT_KEY_STEP = 5;

export function clampSplit(percent: number): number {
  if (!Number.isFinite(percent)) return DEFAULT_SPLIT;
  return Math.max(0, Math.min(100, percent));
}

/** The share for a pointer at `clientX` over a box starting at `left` and `width` wide */
export function splitFromPointer(clientX: number, left: number, width: number): number {
  if (width <= 0) return DEFAULT_SPLIT;
  return clampSplit(((clientX - left) / width) * 100);
}

/** The share after an arrow key (left shrinks the settings), else the same */
export function splitAfterKey(percent: number, key: string): number {
  if (key === 'ArrowLeft') return clampSplit(percent - SPLIT_KEY_STEP);
  if (key === 'ArrowRight') return clampSplit(percent + SPLIT_KEY_STEP);
  if (key === 'Home') return 0;
  if (key === 'End') return 100;
  return percent;
}
