/**
 * PTXprint's own settings window, driven by `src/ptxprint-views.json` (generated from PTXprint's
 * source): which tabs, frames and settings show at a view level, the value each setting shows, the
 * unsaved changes per configuration, what Create PDF and Save send, and the PDF's page maths.
 *
 * No PAPI imports (only types), so it can be unit-tested under plain Node.
 */
import type { PtxBookChoice, PtxSaveConfigRequest, PtxTypesetRequest } from 'ptxprint-pt10';
import type { ExportPicker } from './export-picker-model';

// #region Schema

export type SettingKind =
  | 'check'
  | 'switch'
  | 'number'
  | 'choice'
  | 'text'
  | 'multiline'
  | 'colour'
  | 'radio'
  | 'font'
  | 'path';

/** What a path setting takes (the bridge's checkPath kinds) */
export type PathKind = 'pdf' | 'pdfs' | 'folder' | 'xrf' | 'sfm';

/** A label as a name inside a sentence: PTXprint's trailing colon is left off */
export function plainLabel(label: string): string {
  return label.replace(/:\s*$/, '');
}

export type ViewOption = { value: string; label: string; ptxLabel: string; level?: number };

/** PTXprint uses a setting only while another has one of these values (as `ptxprint.cfg` stores it) */
export type SettingRequirement = { key: string; values: string[] };

export type ViewSetting = {
  /** PTXprint's widget id, e.g. `s_fontsize`, `c_doublecolumn`, `bl_fontR` */
  id: string;
  /** The `ptxprint.cfg` key, `section/option` */
  key: string;
  kind: SettingKind;
  /** PTXprint's label in sentence case, no trailing colon */
  label: string;
  ptxLabel: string;
  /** PTXprint's tooltip, word for word */
  tooltip?: string;
  /** Shown when the view level is at least this */
  level: number;
  /** In `ptxprint.cfg` format */
  default?: string;
  min?: number;
  max?: number;
  step?: number;
  digits?: number;
  options?: ViewOption[];
  /** A choice that also takes typed values (shown as a plain choice for now) */
  editable?: boolean;
  /** A switch's label on its "on" side (`label` is its "off" side) */
  onLabel?: string;
  requires?: SettingRequirement;
  /** Further settings it depends on: every requirement must hold */
  requiresAlso?: SettingRequirement[];
  /** For a path: a PDF, several PDFs (one per line), a folder, a cross-reference list or a module */
  pathKind?: PathKind;
  /** Keys PTXprint sets to this setting's value when it changes */
  alsoSets?: string[];
};

export type ViewGroup = {
  /** PTXprint's frame id, e.g. `fr_pageSetup`; empty for settings outside a frame */
  id: string;
  label: string;
  ptxLabel: string;
  level: number;
  /** Shown closed until opened, as PTXprint's expanders (TeXpert) and its small dialogs */
  expandable?: boolean;
  settings: ViewSetting[];
};

export type ViewTab = {
  id: string;
  label: string;
  ptxLabel: string;
  level: number;
  groups: ViewGroup[];
};

export type ViewLevel = { level: number; label: string; ptxLabel: string };

export type ViewsSchema = {
  source: { ptxprintCommit: string };
  levels: ViewLevel[];
  tabs: ViewTab[];
};

/** PTXprint's Mini View: the level a first-time user starts at */
export const MINI_VIEW_LEVEL = 2;

/** Frames the panel draws itself (PTXprint's words, the panel's controls) */
export const CONFIG_GROUP_ID = 'fr_savedLayout';
export const SCOPE_GROUP_ID = 'fr_scope';
/** The Project frame is found by this setting: shown read-only as the project's ID and name */
export const PROJECT_SETTING_ID = 'fcb_project';
/** Body text (regular): the font picker; the other font settings follow it */
export const BODY_FONT_ID = 'bl_fontR';

const KINDS: readonly SettingKind[] = [
  'check',
  'switch',
  'number',
  'choice',
  'text',
  'multiline',
  'colour',
  'radio',
  'font',
  'path',
];

const PATH_KINDS: readonly PathKind[] = ['pdf', 'pdfs', 'folder', 'xrf', 'sfm'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function toKind(value: unknown): SettingKind | undefined {
  return KINDS.find((kind) => kind === value);
}

function toOption(raw: unknown): ViewOption | undefined {
  if (!isRecord(raw) || typeof raw.value !== 'string') return undefined;
  const level = num(raw.level);
  return {
    value: raw.value,
    label: str(raw.label) || raw.value,
    ptxLabel: str(raw.ptxLabel),
    ...(level !== undefined ? { level } : {}),
  };
}

function toRequirement(raw: unknown): SettingRequirement | undefined {
  if (!isRecord(raw) || !str(raw.key) || !Array.isArray(raw.values)) return undefined;
  return {
    key: str(raw.key),
    values: raw.values.filter((v): v is string => typeof v === 'string'),
  };
}

function toSetting(raw: unknown): ViewSetting | undefined {
  if (!isRecord(raw)) return undefined;
  const kind = toKind(raw.kind);
  const id = str(raw.id);
  const key = str(raw.key);
  if (!kind || !id || !key) return undefined;
  const setting: ViewSetting = {
    id,
    key,
    kind,
    label: str(raw.label) || id,
    ptxLabel: str(raw.ptxLabel),
    level: num(raw.level) ?? MINI_VIEW_LEVEL,
  };
  if (typeof raw.tooltip === 'string' && raw.tooltip) setting.tooltip = raw.tooltip;
  if (typeof raw.default === 'string') setting.default = raw.default;
  const min = num(raw.min);
  const max = num(raw.max);
  const step = num(raw.step);
  const digits = num(raw.digits);
  if (min !== undefined) setting.min = min;
  if (max !== undefined) setting.max = max;
  if (step !== undefined) setting.step = step;
  if (digits !== undefined) setting.digits = digits;
  if (Array.isArray(raw.options))
    setting.options = raw.options.map(toOption).filter((o): o is ViewOption => !!o);
  if (raw.editable === true) setting.editable = true;
  if (typeof raw.onLabel === 'string' && raw.onLabel) setting.onLabel = raw.onLabel;
  const req = toRequirement(raw.requires);
  if (req) setting.requires = req;
  if (Array.isArray(raw.requiresAlso)) {
    const also = raw.requiresAlso
      .map(toRequirement)
      .filter((r): r is SettingRequirement => !!r);
    if (also.length) setting.requiresAlso = also;
  }
  if (kind === 'path') setting.pathKind = PATH_KINDS.find((k) => k === raw.pathKind) ?? 'pdf';
  if (Array.isArray(raw.alsoSets))
    setting.alsoSets = raw.alsoSets.filter((k): k is string => typeof k === 'string' && !!k);
  return setting;
}

function toGroup(raw: unknown): ViewGroup | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    id: str(raw.id),
    label: str(raw.label),
    ptxLabel: str(raw.ptxLabel),
    level: num(raw.level) ?? MINI_VIEW_LEVEL,
    ...(raw.expandable === true ? { expandable: true } : {}),
    settings: (Array.isArray(raw.settings) ? raw.settings : [])
      .map(toSetting)
      .filter((s): s is ViewSetting => !!s),
  };
}

function toTab(raw: unknown): ViewTab | undefined {
  if (!isRecord(raw) || !str(raw.id)) return undefined;
  return {
    id: str(raw.id),
    label: str(raw.label) || str(raw.id),
    ptxLabel: str(raw.ptxLabel),
    level: num(raw.level) ?? MINI_VIEW_LEVEL,
    groups: (Array.isArray(raw.groups) ? raw.groups : [])
      .map(toGroup)
      .filter((g): g is ViewGroup => !!g),
  };
}

/** The generated schema, checked: malformed entries and unknown kinds are left out */
export function toViewsSchema(raw: unknown): ViewsSchema {
  const record = isRecord(raw) ? raw : {};
  const levels = (Array.isArray(record.levels) ? record.levels : [])
    .filter(isRecord)
    .filter((l) => num(l.level) !== undefined)
    .map((l) => ({
      level: num(l.level) ?? MINI_VIEW_LEVEL,
      label: str(l.label) || String(l.level),
      ptxLabel: str(l.ptxLabel),
    }))
    .sort((a, b) => a.level - b.level);
  return {
    source: {
      ptxprintCommit: isRecord(record.source) ? str(record.source.ptxprintCommit) : '',
    },
    levels,
    tabs: (Array.isArray(record.tabs) ? record.tabs : [])
      .map(toTab)
      .filter((t): t is ViewTab => !!t),
  };
}

/** A view level the schema knows, else Mini View */
export function toViewLevel(schema: ViewsSchema, level: unknown): number {
  return schema.levels.some((l) => l.level === level) && typeof level === 'number'
    ? level
    : MINI_VIEW_LEVEL;
}

// #endregion

// #region What shows at a view level

export function isProjectGroup(group: ViewGroup): boolean {
  return group.settings.some((s) => s.id === PROJECT_SETTING_ID);
}

/** A frame the panel draws with its own controls (it still shows the frame's other settings) */
export function isSpecialGroup(group: ViewGroup): boolean {
  return group.id === CONFIG_GROUP_ID || group.id === SCOPE_GROUP_ID || isProjectGroup(group);
}

/**
 * Settings the panel never draws from the schema: What to print's own (the panel draws Single book /
 * Portions or multiple books), the configuration name (the panel's Name), PTXprint's lock and
 * password (dropped) and the project id (shown read-only by the panel).
 */
export function isDrawnByPanel(group: ViewGroup, setting: ViewSetting): boolean {
  if (group.id === SCOPE_GROUP_ID) return true;
  if (setting.id === PROJECT_SETTING_ID) return true;
  if (group.id === CONFIG_GROUP_ID)
    return /savedConfig|lock|password/i.test(setting.id) || /password|lock/i.test(setting.key);
  return false;
}

export function visibleOptions(setting: ViewSetting, level: number): ViewOption[] {
  return (setting.options ?? []).filter((o) => (o.level ?? 0) <= level);
}

/** A frame's settings at a view level (radio buttons with no option left at it are dropped) */
export function visibleSettings(group: ViewGroup, level: number): ViewSetting[] {
  return group.settings.filter(
    (s) =>
      s.level <= level &&
      !isDrawnByPanel(group, s) &&
      (s.kind !== 'radio' || visibleOptions(s, level).length > 0),
  );
}

/** Panels drawn by the dialog's own code (`src/panels/registry.ts`): id → the view level they show at */
export type PanelLevels = Readonly<Record<string, number>>;

/** Whether a panel is registered for this tab or frame id and shows at the view level */
export function hasPanel(panels: PanelLevels | undefined, id: string, level: number): boolean {
  const at = panels?.[id];
  return at !== undefined && at <= level;
}

export function visibleGroups(tab: ViewTab, level: number, groupPanels?: PanelLevels): ViewGroup[] {
  return tab.groups.filter(
    (g) =>
      g.level <= level &&
      // What to print is the window's own What to export, at the top
      g.id !== SCOPE_GROUP_ID &&
      (isSpecialGroup(g) ||
        visibleSettings(g, level).length > 0 ||
        hasPanel(groupPanels, g.id, level)),
  );
}

/** Tabs at a view level that have something to show at it: settings, or a panel of their own */
export function visibleTabs(
  schema: ViewsSchema,
  level: number,
  tabPanels?: PanelLevels,
  groupPanels?: PanelLevels,
): ViewTab[] {
  return schema.tabs.filter(
    (t) =>
      t.level <= level &&
      (visibleGroups(t, level, groupPanels).length > 0 || hasPanel(tabPanels, t.id, level)),
  );
}

/** Every setting by its cfg key */
export function settingsByKey(schema: ViewsSchema): Map<string, ViewSetting> {
  const map = new Map<string, ViewSetting>();
  schema.tabs.forEach((t) =>
    t.groups.forEach((g) => g.settings.forEach((s) => map.set(s.key, s))),
  );
  return map;
}

export function findSetting(schema: ViewsSchema, id: string): ViewSetting | undefined {
  let found: ViewSetting | undefined;
  schema.tabs.some((t) =>
    t.groups.some((g) => {
      found = g.settings.find((s) => s.id === id);
      return !!found;
    }),
  );
  return found;
}

// #endregion

// #region Values and unsaved changes

/** cfg key → value, as `ptxprint.cfg` stores it */
export type SettingValues = Record<string, string>;

/** Unsaved changes of one configuration (only keys whose value differs from the saved one) */
export type ConfigDraft = {
  changes: SettingValues;
  /** A new Body text (regular) font; the bridge sets every font style from it */
  fontFamily?: string;
  /**
   * The user changed What to export while this configuration was chosen: Save stores it as
   * PTXprint's book choice (otherwise the saved book choice is kept)
   */
  bookChoice?: boolean;
  /**
   * Changes beyond ptxprint.cfg settings, by applier name (engine/bridge/extras.py, e.g. `vars`);
   * sent with Create PDF and Save
   */
  extras?: Record<string, unknown>;
  /** What to export when this configuration's change started: back there is no change */
  pickerStart?: ExportPicker;
};

/** The saved value: the configuration's, else PTXprint's default */
export function savedValue(setting: ViewSetting, values: SettingValues | undefined): string {
  return values?.[setting.key] ?? setting.default ?? '';
}

/** What the control shows: the unsaved change, else the saved value */
export function effectiveValue(
  setting: ViewSetting,
  changes: SettingValues | undefined,
  values: SettingValues | undefined,
): string {
  return changes?.[setting.key] ?? savedValue(setting, values);
}

/** PTXprint writes check boxes as True / False; read them case-insensitively */
export function isChecked(value: string): boolean {
  return value.trim().toLowerCase() === 'true';
}

export function checkValue(checked: boolean): string {
  return checked ? 'True' : 'False';
}

/** Whether two cfg values mean the same for a kind of setting (11 = 11.0, true = True) */
export function sameValue(kind: SettingKind, a: string, b: string): boolean {
  if (kind === 'check' || kind === 'switch') return isChecked(a) === isChecked(b);
  if (kind === 'number') {
    const x = Number(a.trim());
    const y = Number(b.trim());
    if (a.trim() && b.trim() && Number.isFinite(x) && Number.isFinite(y)) return x === y;
  }
  if (kind === 'colour') {
    const x = parseColour(a);
    if (x && x === parseColour(b)) return true;
  }
  if (kind === 'multiline') return a.replace(/\r\n?/g, '\n').trim() === b.replace(/\r\n?/g, '\n').trim();
  return a.trim() === b.trim();
}

/**
 * Whether what the user typed is the saved value: as `sameValue`, but a space or line break typed at
 * either end of a text counts (else it would vanish from the box while the user types on)
 */
function sameEdit(kind: SettingKind, typed: string, saved: string): boolean {
  if (kind === 'multiline') return typed.replace(/\r\n?/g, '\n') === saved.replace(/\r\n?/g, '\n');
  if (kind === 'text') return typed === saved;
  return sameValue(kind, typed, saved);
}

/**
 * The changes after a setting is set to `value`: a value equal to the saved one is no change. Keys
 * PTXprint sets with it (`alsoSets`, e.g. Variable line spacing turns on Fill columns) follow.
 */
export function withChange(
  changes: SettingValues,
  setting: ViewSetting,
  values: SettingValues | undefined,
  value: string,
  byKey?: Map<string, ViewSetting>,
): SettingValues {
  const next = { ...changes };
  const linked = (setting.alsoSets ?? [])
    .map((key) => byKey?.get(key))
    .filter((s): s is ViewSetting => !!s);
  [setting, ...linked].forEach((s) => {
    if (sameEdit(s.kind, value, savedValue(s, values))) delete next[s.key];
    else next[s.key] = value;
  });
  return next;
}

/**
 * Why a setting is not used now, if it isn't: the setting it depends on and the values that would
 * enable it (PTXprint disables or hides it in that case).
 */
export function unmetRequirement(
  setting: ViewSetting,
  byKey: Map<string, ViewSetting>,
  changes: SettingValues | undefined,
  values: SettingValues | undefined,
): { on: ViewSetting; values: string[] } | undefined {
  const all = [setting.requires, ...(setting.requiresAlso ?? [])].filter(
    (r): r is SettingRequirement => !!r,
  );
  return all
    .map((req) => {
      const on = byKey.get(req.key);
      if (!on) return undefined;
      const current = effectiveValue(on, changes, values);
      return req.values.some((v) => sameValue(on.kind, current, v))
        ? undefined
        : { on, values: req.values };
    })
    .find((unmet) => !!unmet);
}

export type RequirementReason =
  | { kind: 'on' | 'off'; label: string }
  | { kind: 'value' | 'values'; label: string; values: string[] };

/**
 * How to say why a setting isn't used: a check box that must be on (or off), a switch that must be
 * on its side with this label, or a setting that must have one of some values (their labels).
 */
export function requirementReason(unmet: {
  on: ViewSetting;
  values: string[];
}): RequirementReason {
  const { on } = unmet;
  if (on.kind === 'check' || on.kind === 'switch') {
    const wantsOn = unmet.values.some((v) => isChecked(v));
    if (on.kind === 'switch')
      return { kind: 'on', label: wantsOn ? (on.onLabel ?? on.label) : on.label };
    return { kind: wantsOn ? 'on' : 'off', label: on.label };
  }
  const names = unmet.values.map((v) => on.options?.find((o) => o.value === v)?.label ?? v);
  return { kind: names.length === 1 ? 'value' : 'values', label: on.label, values: names };
}

// #endregion

// #region Colours

/**
 * A colour typed or stored as `rgb(r,g,b)` (PTXprint's form, gtkutils.py getWidgetVal), `#rrggbb`
 * or `#rgb`, in PTXprint's form `rgb(r,g,b)`; undefined if it isn't one.
 */
export function parseColour(text: string): string | undefined {
  const t = text.trim().toLowerCase();
  let rgb: number[] | undefined;
  const fn = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(t);
  if (fn) rgb = [fn[1], fn[2], fn[3]].map(Number);
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  if (!rgb || rgb.some((c) => c > 255)) return undefined;
  return `rgb(${rgb.join(',')})`;
}

/**
 * The colour to record for what is typed in a colour box, if any. A `#rgb` is recorded only when the
 * user leaves the box: while typing it may be the start of a `#rrggbb`.
 */
export function colourToRecord(text: string, leaving: boolean): string | undefined {
  if (!leaving && /^#[0-9a-f]{3}$/i.test(text.trim())) return undefined;
  return parseColour(text);
}

/** What a colour box shows when its value changes: what was typed, if it is that colour */
export function colourText(typed: string, value: string): string {
  const colour = parseColour(typed);
  return colour && colour === parseColour(value) ? typed : value;
}

/** `#rrggbb` of a colour value (for a swatch), or undefined */
export function colourHex(value: string): string | undefined {
  const rgb = parseColour(value);
  if (!rgb) return undefined;
  return `#${(rgb.match(/\d+/g) ?? []).map((c) => Number(c).toString(16).padStart(2, '0')).join('')}`;
}

// #endregion

// #region Unsaved changes

function hasExtras(draft: ConfigDraft | undefined): boolean {
  return Object.keys(draft?.extras ?? {}).length > 0;
}

export function hasChanges(draft: ConfigDraft | undefined): boolean {
  return (
    !!draft &&
    (Object.keys(draft.changes).length > 0 ||
      !!draft.fontFamily ||
      !!draft.bookChoice ||
      hasExtras(draft))
  );
}

/** The draft with one kind of extra changes set, or dropped (`undefined`) */
export function withExtras(
  draft: ConfigDraft | undefined,
  name: string,
  value: unknown,
): ConfigDraft {
  const base: ConfigDraft = draft ?? { changes: {} };
  const extras = { ...base.extras };
  if (value === undefined) delete extras[name];
  else extras[name] = value;
  const next: ConfigDraft = { ...base };
  if (Object.keys(extras).length > 0) next.extras = extras;
  else delete next.extras;
  return next;
}

/**
 * What is left of a configuration's draft once Save has stored `sent`: a change made since (or not
 * sent) stays. A sent book choice is gone: What to export can't change while Save runs.
 */
export function draftAfterSave(
  latest: ConfigDraft | undefined,
  sent: ConfigDraft,
): ConfigDraft | undefined {
  if (!latest) return undefined;
  const next: ConfigDraft = {
    changes: Object.fromEntries(
      Object.entries(latest.changes).filter(([key, value]) => sent.changes[key] !== value),
    ),
  };
  if (latest.fontFamily && latest.fontFamily !== sent.fontFamily)
    next.fontFamily = latest.fontFamily;
  if (latest.bookChoice && !sent.bookChoice) {
    next.bookChoice = true;
    if (latest.pickerStart) next.pickerStart = latest.pickerStart;
  }
  const extras = Object.fromEntries(
    Object.entries(latest.extras ?? {}).filter(
      ([name, value]) => JSON.stringify(value) !== JSON.stringify(sent.extras?.[name]),
    ),
  );
  if (Object.keys(extras).length > 0) next.extras = extras;
  return hasChanges(next) ? next : undefined;
}

/** Controls PTXprint's Reset leaves alone (view.py `_nonresetcontrols`): the book choice */
const NOT_RESET_IDS = new Set([
  'r_book',
  'ecb_book',
  'ecb_booklist',
  't_chapfrom',
  't_chapto',
  'btn_chooseBibleModule',
]);

/**
 * Reset: every setting with a PTXprint default goes back to it, as unsaved changes (PTXprint's
 * resetToInitValues). Locked settings, fonts, files, settings with no default and the book choice
 * are left alone, with any unsaved change to them (`changes`).
 */
export function resetChanges(
  schema: ViewsSchema,
  values: SettingValues | undefined,
  locked: readonly string[] | undefined,
  changes: SettingValues = {},
): SettingValues {
  const next: SettingValues = { ...changes };
  schema.tabs.forEach((t) =>
    t.groups.forEach((g) => {
      if (g.id === SCOPE_GROUP_ID || g.id === CONFIG_GROUP_ID) return;
      g.settings.forEach((s) => {
        if (s.default === undefined || s.kind === 'font' || s.kind === 'path') return;
        if (NOT_RESET_IDS.has(s.id) || isLocked(s, locked)) return;
        if (sameValue(s.kind, s.default, savedValue(s, values))) delete next[s.key];
        else next[s.key] = s.default;
      });
    }),
  );
  return next;
}

/** Whether a setting is locked in the project's PTXprint settings (by cfg key or widget id) */
export function isLocked(setting: ViewSetting, locked: readonly string[] | undefined): boolean {
  return !!locked && (locked.includes(setting.key) || locked.includes(setting.id));
}

/** The changes Create PDF and Save send: never a locked setting */
export function changesToSend(
  changes: SettingValues,
  locked: readonly string[] | undefined,
): SettingValues {
  return Object.fromEntries(Object.entries(changes).filter(([key]) => !locked?.includes(key)));
}

/** "Charis SIL|Bold|false|false|" → "Charis SIL Bold" (PTXprint's font value: family|style|…) */
export function describeFont(value: string): string {
  const [family = '', style = ''] = value.split('|');
  return [family.trim(), style.trim()].filter(Boolean).join(' ');
}

/** The family of a PTXprint font value */
export function fontFamilyOf(value: string): string {
  return (value.split('|')[0] ?? '').trim();
}

// #endregion

// #region Requests

export function buildTypesetRequest(args: {
  projectId: string;
  books: string[];
  /** Part of the books, in PTXprint's list form; sent instead of `books` */
  bookList?: string;
  chapters?: { from: number; to: number };
  config?: string;
  draft?: ConfigDraft;
  locked?: readonly string[];
  /** PTXprint's Quick run: one XeTeX pass, quicker and less refined */
  quickRun?: boolean;
}): PtxTypesetRequest {
  const { projectId, books, bookList, chapters, config, draft, locked, quickRun } = args;
  return {
    projectId,
    books,
    ...(bookList ? { bookList } : {}),
    ...(chapters ? { chapters } : {}),
    ...(config ? { config } : {}),
    settings: changesToSend(draft?.changes ?? {}, locked),
    ...(draft?.fontFamily ? { overrides: { fontFamily: draft.fontFamily } } : {}),
    ...(hasExtras(draft) ? { extras: draft?.extras } : {}),
    ...(quickRun ? { quickRun: true } : {}),
  };
}

export function buildSaveRequest(args: {
  projectId: string;
  config: string;
  saveAs: string;
  draft?: ConfigDraft;
  locked?: readonly string[];
  bookChoice?: PtxBookChoice;
  /** Save as an existing configuration: replace it */
  replace?: boolean;
}): PtxSaveConfigRequest {
  const { projectId, config, saveAs, draft, locked, bookChoice, replace } = args;
  return {
    projectId,
    config,
    saveAs: saveAs.trim() || config,
    settings: changesToSend(draft?.changes ?? {}, locked),
    ...(draft?.fontFamily ? { fontFamily: draft.fontFamily } : {}),
    // Only when What to export was changed: an untouched picker keeps the saved book choice
    ...(bookChoice && draft?.bookChoice ? { bookChoice } : {}),
    ...(hasExtras(draft) ? { extras: draft?.extras } : {}),
    ...(replace ? { replace: true } : {}),
  };
}

// #endregion

// #region Configuration names

const compareCaseInsensitive = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: 'base' });

const isDefaultName = (name: string) => name.toLowerCase() === 'default';

/** "Default" first, then the rest alphabetised case-insensitively */
export function orderConfigNames(names: readonly string[]): string[] {
  return [...names].sort((a, b) => {
    if (isDefaultName(a) !== isDefaultName(b)) return isDefaultName(a) ? -1 : 1;
    return compareCaseInsensitive(a, b);
  });
}

/** The saved configuration a typed name means (case-insensitive), if any */
export function matchConfigName(names: readonly string[], typed: string): string | undefined {
  const wanted = typed.trim().toLowerCase();
  return wanted ? names.find((n) => n.toLowerCase() === wanted) : undefined;
}

// #endregion

// #region PDF pages

/**
 * The first page of what shows for `page`: the page itself, or in Book view its spread (page 1
 * alone, then 2-3, 4-5, …). Pages are 1-based; 0 when there are none.
 */
export function spreadStart(page: number, total: number, bookView: boolean): number {
  if (total < 1) return 0;
  const p = Math.min(Math.max(1, Math.floor(page) || 1), total);
  if (!bookView || p === 1) return p;
  return p % 2 === 0 ? p : p - 1;
}

/** The pages to draw for `page` */
export function shownPages(page: number, total: number, bookView: boolean): number[] {
  const start = spreadStart(page, total, bookView);
  if (start === 0) return [];
  if (!bookView || start === 1 || start + 1 > total) return [start];
  return [start, start + 1];
}

/** "Page/Spread: n of N" */
export function pagePosition(
  page: number,
  total: number,
  bookView: boolean,
): { index: number; count: number } {
  if (total < 1) return { index: 0, count: 0 };
  const start = spreadStart(page, total, bookView);
  if (!bookView) return { index: start, count: total };
  return { index: start === 1 ? 1 : Math.floor(start / 2) + 1, count: Math.floor(total / 2) + 1 };
}

export function nextPage(page: number, total: number, bookView: boolean): number {
  const start = spreadStart(page, total, bookView);
  if (start === 0) return 0;
  const step = bookView && start > 1 ? 2 : 1;
  return Math.min(start + step, spreadStart(total, total, bookView));
}

export function previousPage(page: number, total: number, bookView: boolean): number {
  const start = spreadStart(page, total, bookView);
  if (start === 0) return 0;
  if (!bookView) return Math.max(1, start - 1);
  return start <= 2 ? 1 : start - 2;
}

export function lastPage(total: number, bookView: boolean): number {
  return spreadStart(total, total, bookView);
}

/** Zoom in percent, 50–200 */
export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.min(200, Math.max(50, Math.round(value)));
}

// #endregion
