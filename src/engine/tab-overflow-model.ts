/**
 * Which settings tabs fit in the one row and which go into the "More tabs" menu: the tabs that
 * fit stay in order, and the selected tab is always one of the visible ones. No PAPI imports, so
 * it can be unit-tested under plain Node.
 */

/** Room kept for the "More tabs" button */
export const MORE_TABS_ROOM = 48;
/** Gap between two tabs, added to each measured width */
export const TAB_GAP = 4;
/** Slack at the end of the row before the menu is needed */
const ROW_SLACK = 8;

export type TabFit = { shown: string[]; hidden: string[] };

/** `widths[i]` is the measured width of `ids[i]` */
export function fitTabs(
  ids: readonly string[],
  widths: readonly number[],
  rowWidth: number,
  selected: string | undefined,
): TabFit {
  const sizes = ids.map((_, i) => (widths[i] ?? 0) + TAB_GAP);
  const total = sizes.reduce((sum, w) => sum + w, 0);
  if (total + ROW_SLACK <= rowWidth) return { shown: [...ids], hidden: [] };
  const room = rowWidth - MORE_TABS_ROOM;
  let used = 0;
  let count = 0;
  for (const size of sizes) {
    if (used + size > room) break;
    used += size;
    count += 1;
  }
  count = Math.max(1, count);
  let shown = ids.slice(0, count);
  const at = selected === undefined ? -1 : ids.indexOf(selected);
  if (at >= count) shown = [...ids.slice(0, count - 1), ids[at]];
  return { shown, hidden: ids.filter((id) => !shown.includes(id)) };
}
