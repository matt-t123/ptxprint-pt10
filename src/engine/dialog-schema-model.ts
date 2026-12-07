/**
 * The settings tabs as this design draws them: no Basic tab (its Layout configuration group
 * moves to the top of Layout, Copyright and licensing to its end) and no Transcelerator questions
 * group (Transcelerator does not exist for Paratext 10). No PAPI imports.
 */
import type { ViewGroup, ViewsSchema } from './views-model';

const BASIC_TAB_ID = 'tb_Basic';
const LAYOUT_TAB_ID = 'tb_Layout';
/** Groups the design does not draw in this version */
export const HIDDEN_GROUPS: ReadonlySet<string> = new Set(['fr_txlQuestions']);
/** Basic-tab groups that go to the end of Layout (Regular view) rather than the top */
const END_OF_LAYOUT = new Set(['ex_copyright']);
/** Basic-tab groups dropped: What to export has its own row */
const DROPPED = new Set(['fr_scope']);

export function dialogSchema(schema: ViewsSchema): ViewsSchema {
  const basic = schema.tabs.find((t) => t.id === BASIC_TAB_ID);
  const withoutHidden = (groups: ViewGroup[]) => groups.filter((g) => !HIDDEN_GROUPS.has(g.id));
  const tabs = schema.tabs
    .filter((t) => t.id !== BASIC_TAB_ID)
    .map((t) => ({ ...t, groups: withoutHidden(t.groups) }));
  if (!basic) return { ...schema, tabs };
  const layoutAt = Math.max(
    0,
    tabs.findIndex((t) => t.id === LAYOUT_TAB_ID),
  );
  const layout = tabs[layoutAt];
  if (!layout) return { ...schema, tabs };
  const top = basic.groups
    .filter((g) => !END_OF_LAYOUT.has(g.id) && !DROPPED.has(g.id))
    // The Configuration row at the top of the window replaces this frame's title
    .map((g) => ({ ...g, label: '' }));
  const end = basic.groups.filter((g) => END_OF_LAYOUT.has(g.id));
  tabs[layoutAt] = { ...layout, groups: [...top, ...layout.groups, ...end] };
  return { ...schema, tabs };
}
