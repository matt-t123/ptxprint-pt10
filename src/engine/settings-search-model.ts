/**
 * "Search for settings" (PTXprint's Find box): which settings match what was typed, where each one
 * is (tab and frame), the View level it shows from, and what choosing one does. Built from the
 * extracted settings (`src/ptxprint-views.json`, through `dialogSchema`) plus the controls the
 * dialog's panels draw themselves. No PAPI imports.
 */
import type { ViewGroup, ViewSetting, ViewsSchema } from './views-model';

/** A control a panel draws itself (src/panels/registry.ts), with its label already localised */
export type PanelSearchEntry = {
  /** Unique within the panel entries */
  id: string;
  label: string;
  tabId: string;
  /** The frame it sits in, when it sits in one */
  groupId?: string;
  /** The View level the panel shows at */
  level: number;
  /** The id of the element to highlight */
  elementId: string;
};

export type SettingHit = {
  /** Unique key of the entry */
  key: string;
  /** PTXprint's widget id for a setting; the entry id for a panel control */
  id: string;
  label: string;
  tabId: string;
  tabLabel: string;
  groupLabel: string;
  /** The lowest View level (PTXprint's number) at which it is drawn */
  level: number;
  /** CSS selector of the element to highlight once its tab is open */
  selector: string;
};

/** Fewest letters typed before the list shows */
export const MIN_SEARCH_LETTERS = 2;
/** Most settings listed */
export const MAX_SEARCH_RESULTS = 40;

/** Every setting and panel control of every tab the dialog has, whatever the View level */
export function buildSearchIndex(
  schema: ViewsSchema,
  panelEntries: readonly PanelSearchEntry[],
  /** Settings the dialog never draws from the schema (views-model's `isDrawnByPanel`, the scope frame) */
  isNotDrawn: (group: ViewGroup, setting: ViewSetting) => boolean,
): SettingHit[] {
  const out: SettingHit[] = [];
  const seen = new Set<string>();
  const add = (hit: SettingHit) => {
    if (seen.has(hit.key)) return;
    seen.add(hit.key);
    out.push(hit);
  };
  schema.tabs.forEach((tab) => {
    tab.groups.forEach((group) => {
      group.settings.forEach((setting) => {
        if (isNotDrawn(group, setting)) return;
        const optionLevels = (setting.options ?? []).map((o) => o.level ?? 0);
        // A radio is drawn only with an option at the level
        const optionLevel =
          setting.kind === 'radio' && optionLevels.length ? Math.min(...optionLevels) : 0;
        add({
          key: `${tab.id}/${group.id}/${setting.id}`,
          id: setting.id,
          label: setting.label.replace(/:\s*$/, ''),
          tabId: tab.id,
          tabLabel: tab.label,
          groupLabel: group.label,
          level: Math.max(tab.level, group.level, setting.level, optionLevel),
          selector: `[data-ptx-setting="${setting.id}"]`,
        });
      });
    });
  });
  panelEntries.forEach((entry) => {
    const tab = schema.tabs.find((t) => t.id === entry.tabId);
    if (!tab) return;
    const group = entry.groupId ? tab.groups.find((g) => g.id === entry.groupId) : undefined;
    add({
      key: `panel/${entry.id}`,
      id: entry.id,
      label: entry.label,
      tabId: tab.id,
      tabLabel: tab.label,
      groupLabel: group?.label ?? '',
      level: Math.max(tab.level, group?.level ?? 0, entry.level),
      selector: `#${entry.elementId}`,
    });
  });
  return out;
}

/** What was typed, trimmed and lower-cased; shorter than two letters lists nothing */
/**
 * Whether a key press opens the search box: Ctrl+F (Cmd+F), and not while a dialog is open (the box
 * is behind it, out of reach).
 */
export function opensSearch(
  event: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean },
  dialogOpen: boolean,
): boolean {
  if (dialogOpen) return false;
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return false;
  return event.key.toLowerCase() === 'f';
}

export function searchWord(typed: string): string {
  return typed.trim().toLowerCase();
}

export function searchIsOpen(typed: string): boolean {
  return [...searchWord(typed)].length >= MIN_SEARCH_LETTERS;
}

/** Settings whose label contains what was typed, in tab order */
export function searchSettings(index: readonly SettingHit[], typed: string): SettingHit[] {
  if (!searchIsOpen(typed)) return [];
  const word = searchWord(typed);
  return index.filter((hit) => hit.label.toLowerCase().includes(word)).slice(0, MAX_SEARCH_RESULTS);
}

/** The lowest View level the dialog has that is at least `needed` (the top level if none is) */
export function levelFor(schema: ViewsSchema, needed: number): number {
  const levels = schema.levels.map((l) => l.level).sort((a, b) => a - b);
  return levels.find((l) => l >= needed) ?? levels[levels.length - 1] ?? needed;
}

function levelLabel(schema: ViewsSchema, level: number): string {
  return schema.levels.find((l) => l.level === level)?.label ?? String(level);
}

/** The name of the View level a hidden setting shows from; undefined when it shows now */
export function shownFrom(
  schema: ViewsSchema,
  hit: SettingHit,
  currentLevel: number,
): string | undefined {
  if (hit.level <= currentLevel) return undefined;
  return levelLabel(schema, levelFor(schema, hit.level));
}

/** Choosing a result: the View level to be at (and its name when it changes), and the tab to open */
export function chooseTarget(
  schema: ViewsSchema,
  hit: SettingHit,
  currentLevel: number,
): { level: number; switchedTo?: string; tabId: string } {
  if (hit.level <= currentLevel) return { level: currentLevel, tabId: hit.tabId };
  const level = levelFor(schema, hit.level);
  return { level, switchedTo: levelLabel(schema, level), tabId: hit.tabId };
}

/** Arrow keys move the chosen row, stopping at the ends */
export function moveActive(active: number, key: 'ArrowDown' | 'ArrowUp', count: number): number {
  if (count <= 0) return 0;
  const next = key === 'ArrowDown' ? active + 1 : active - 1;
  return Math.max(0, Math.min(next, count - 1));
}
