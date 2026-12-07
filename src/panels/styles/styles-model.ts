/**
 * The Styles tab (PTXprint's style editor) as data: the style tree, search and the "markers in
 * these books" filter, what each control of the style form shows (gtkstyleditor.py editMarker),
 * which controls are disabled and why, and the draft's style changes (`extras.styles`, a list of
 * the editor's actions that engine/bridge/cmd_styles.py runs through PTXprint's own style editor).
 *
 * No PAPI imports, so it can be unit-tested under plain Node.
 */

export type StyleControlKind = 'number' | 'check' | 'colour' | 'list' | 'text' | 'font';

export type StyleControlSpec = {
  id: string;
  /** Gtkstyleditor.py stylemap key (`_fontsize`, `_linespacing`, `_publishable` are switches) */
  key: string;
  kind: StyleControlKind;
  label: string;
  /** The label when its switch is on (Font scale, Baseline) */
  labelSwitched?: string;
  tooltip?: string;
  default?: string | number | boolean;
  level: number;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  digits?: number;
  options?: { value: string; label: string }[];
  /** PTXprint resets it when its bold label is clicked */
  resettable: boolean;
};

export type StylesSpec = {
  level: number;
  categories: string[];
  groups: { id: string; label: string }[];
  controls: StyleControlSpec[];
  buttons: Record<string, { label: string; tooltip?: string }>;
  search: { label: string; tooltip?: string };
  filter: { tooltip?: string };
  dialog: {
    key: string;
    id: string;
    label: string;
    required: boolean;
    tooltip?: string;
    options?: { value: string; label: string }[];
  }[];
  hoverHelp: { label: string; tooltip?: string }[];
  notBuilt: { id: string; label: string; tooltip?: string; why: string }[];
};

/** One style as listStyles gives it: stylesheet values as the .sty file writes them, keys lower case */
export type StyleEntry = {
  marker: string;
  name: string;
  category: string;
  /** The underlying stylesheets (usfm_sb.sty, ptx2pdf.sty, custom.sty, ptxprint-mods.sty) */
  base: Record<string, string>;
  /** This configuration's ptxprint.sty, with the unsaved changes */
  sheet: Record<string, string>;
  changed: string[];
  inBase: boolean;
  deletable: boolean;
  styleType: string;
  nonpublishable: boolean;
  help?: boolean;
};

export type StyleTreeRow = { label: string; marker?: string; children?: StyleTreeRow[] };

export type StylesListing = {
  styles: StyleEntry[];
  tree: StyleTreeRow[];
  fontSize?: string;
  lineSpacing?: string;
  regularFont?: string;
  errors?: string[];
};

export type StyleIdentity = { name: string; description: string; endMarker: string; type: string };

export type StyleOp =
  | { op: 'set'; marker: string; control: string; value: boolean | number | string }
  | { op: 'resetField'; marker: string; control: string }
  | { op: 'reset'; marker: string }
  | ({ op: 'add'; marker: string; from: string } & StyleIdentity)
  | ({ op: 'edit'; marker: string } & StyleIdentity)
  | { op: 'del'; marker: string };

export type StyleValue = boolean | number | string;

/** ListStyles' reply as a listing, or undefined when it has none */
export function toStylesListing(res: Record<string, unknown>): StylesListing | undefined {
  if (!Array.isArray(res.styles) || !Array.isArray(res.tree)) return undefined;
  // The engine's own reply (engine/bridge/cmd_styles.py style_entries, tree_rows)
  // eslint-disable-next-line no-type-assertion/no-type-assertion
  return res as unknown as StylesListing;
}

// #region Draft (extras.styles)

/** The draft's style changes, in order */
export function styleOps(extras: Record<string, unknown> | undefined): StyleOp[] {
  const ops = extras?.styles;
  // The panel itself writes them (withOp); the bridge checks every one
  // eslint-disable-next-line no-type-assertion/no-type-assertion
  return Array.isArray(ops) ? (ops as StyleOp[]) : [];
}

const SWITCHED: Record<string, string> = {
  s_styFontSize: 'c_styFontScale',
  s_styLineSpacing: 'c_styAbsoluteLineSpacing',
};

/**
 * The ops with one more. Typing into one box gives one change, not one per key; Reset drops the
 * changes it undoes; deleting a style added in this draft drops it altogether. `undefined` = none.
 */
export function withOp(ops: readonly StyleOp[], op: StyleOp): StyleOp[] | undefined {
  let res = [...ops];
  const last = res[res.length - 1];
  if (
    op.op === 'set' &&
    last?.op === 'set' &&
    last.marker === op.marker &&
    last.control === op.control
  )
    res[res.length - 1] = op;
  else if (op.op === 'reset') {
    res = res.filter((o) => !(o.marker === op.marker && (o.op === 'set' || o.op === 'resetField')));
    res.push(op);
  } else if (op.op === 'del' && res.some((o) => o.op === 'add' && o.marker === op.marker)) {
    res = res.filter((o) => o.marker !== op.marker);
  } else res.push(op);
  return res.length ? res : undefined;
}

/** Markers this draft changes */
export function changedMarkers(ops: readonly StyleOp[]): Set<string> {
  return new Set(ops.map((o) => o.marker));
}

// #endregion

// #region Values

function num(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const m = /^\s*(-?\d+(?:\.\d+)?)/.exec(String(text));
  return m ? Number(m[1]) : undefined;
}

/** The value of a style key: the draft's / configuration's, else the stylesheets' */
export function styleValue(entry: StyleEntry, key: string): string | undefined {
  const k = key.toLowerCase();
  if (typeof entry.sheet[k] === 'string') return entry.sheet[k];
  return entry.base[k];
}

/** A switch as editMarker shows it: the key the configuration uses, else the stylesheets' */
export function switchOn(entry: StyleEntry, control: string): boolean {
  const [onKey, offKey] =
    control === 'c_styFontScale' ? ['fontscale', 'fontsize'] : ['baseline', 'linespacing'];
  if (entry.sheet[onKey] !== undefined) return true;
  if (entry.sheet[offKey] !== undefined) return false;
  if (entry.base[offKey] !== undefined) return false;
  return entry.base[onKey] !== undefined;
}

function boolOf(text: string | undefined): boolean {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (t === '-') return false;
  if (t === '') return true;
  const n = Number(t);
  return Number.isNaN(n) ? true : n !== 0;
}

/** A .sty colour (`xRRGGBB`, `0.8 0.8 0.8`) as `rgb(r,g,b)` */
export function styColour(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const t = text.trim();
  const hex = /^[x#]([0-9a-f]{6})$/i.exec(t);
  if (hex) return `rgb(${[0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).join(',')})`;
  const parts = t.split(/\s+/).map(Number);
  if (parts.length === 3 && parts.every((p) => !Number.isNaN(p)))
    return `rgb(${parts.map((p) => Math.round(p * 255)).join(',')})`;
  return undefined;
}

/** What a control of the style form shows for a style (gtkstyleditor.py editMarker) */
export function controlValue(entry: StyleEntry, c: StyleControlSpec): StyleValue {
  switch (c.key) {
    case '_fontsize':
    case '_linespacing':
      return switchOn(entry, c.id);
    case '_publishable':
      return !entry.nonpublishable;
    case 'FontSize': {
      if (switchOn(entry, 'c_styFontScale')) return num(styleValue(entry, 'fontscale')) ?? 1;
      const v = num(styleValue(entry, 'fontsize'));
      return v === undefined ? 1 : v / 12;
    }
    case 'LineSpacing': {
      if (switchOn(entry, 'c_styAbsoluteLineSpacing'))
        return num(styleValue(entry, 'baseline')) ?? 0;
      return num(styleValue(entry, 'linespacing')) ?? 1;
    }
    case 'SpaceBefore':
    case 'SpaceAfter': {
      const v = num(styleValue(entry, c.key));
      return v === undefined ? 0 : v / 12;
    }
    case 'Justification': {
      const v = styleValue(entry, c.key);
      return v || 'Justified';
    }
    case 'font':
      return styleValue(entry, 'fontname') ?? '';
    default:
      break;
  }
  const raw = styleValue(entry, c.key);
  if (c.kind === 'check') return typeof raw === 'string' ? boolOf(raw) : Boolean(c.default);
  if (c.kind === 'number') return num(raw) ?? num(String(c.default ?? '')) ?? 0;
  if (c.kind === 'colour')
    return styColour(raw) ?? styColour(String(c.default ?? '')) ?? 'rgb(0,0,0)';
  if (c.kind === 'list') return raw ?? String(c.default ?? c.options?.[0]?.value ?? '');
  return raw ?? '';
}

/** The keys a control edits, lower case, for "changed" */
function controlKeys(c: StyleControlSpec): string[] {
  if (c.key === 'FontSize' || c.key === '_fontsize') return ['fontsize', 'fontscale'];
  if (c.key === 'LineSpacing' || c.key === '_linespacing') return ['linespacing', 'baseline'];
  if (c.key === '_publishable') return ['textproperties'];
  if (c.key === 'font') return ['fontname', 'bold', 'italic'];
  return [c.key.toLowerCase()];
}

/** PTXprint shows the label in bold: the value is not the stylesheets' */
export function controlChanged(entry: StyleEntry, c: StyleControlSpec): boolean {
  return controlKeys(c).some((k) => entry.changed.includes(k));
}

/** The label PTXprint shows (switches change it) */
export function controlLabel(entry: StyleEntry, c: StyleControlSpec): string {
  if (c.labelSwitched && switchOn(entry, SWITCHED[c.id])) return c.labelSwitched;
  return c.label;
}

/** Why a control can't be changed for this style, else undefined (gtkstyleditor.py, gtkview.py) */
export function controlDisabled(
  entry: StyleEntry,
  c: StyleControlSpec,
  spec: StylesSpec,
): { reason: 'paragraph' | 'superscript' | 'publishable'; label?: string } | undefined {
  if (c.key !== '_publishable' && entry.nonpublishable)
    return {
      reason: 'publishable',
      label: spec.controls.find((x) => x.key === '_publishable')?.label,
    };
  if (
    entry.marker === 'p' &&
    ['s_styFontSize', 's_styLineSpacing', 'c_styAbsoluteLineSpacing'].includes(c.id)
  )
    return { reason: 'paragraph' };
  if (
    c.id === 's_styRaise' &&
    boolOf(styleValue(entry, 'superscript')) &&
    styleValue(entry, 'superscript') !== undefined
  )
    return {
      reason: 'superscript',
      label: spec.controls.find((x) => x.id === 'c_styFaceSuperscript')?.label,
    };
  return undefined;
}

/** A number typed into a box: the value to record, or why not */
export function checkNumber(
  c: StyleControlSpec,
  text: string,
): { ok: true; value: number } | { ok: false; min: number; max: number } {
  const v = Number(text.trim());
  const min = c.min ?? -Infinity;
  const max = c.max ?? Infinity;
  if (!text.trim() || Number.isNaN(v) || v < min || v > max) return { ok: false, min, max };
  const f = 10 ** (c.digits ?? 2);
  return { ok: true, value: Math.round(v * f) / f };
}

/** Which of PTXprint's frames open for a style (editMarker): by group id */
export function openGroups(entry: StyleEntry): Set<string> {
  const t = entry.styleType.slice(0, 4);
  const grid: Record<string, [boolean, boolean, boolean]> = {
    Para: [true, true, false],
    Char: [false, true, false],
    Note: [true, true, true],
    Stan: [false, false, false],
  };
  const [para, char, note] = grid[t] ?? [true, true, false];
  const open = new Set<string>();
  if (para) open.add('ex_styPara');
  if (char) open.add('ex_styChar');
  if (note) open.add('ex_styNote');
  const table = /^t[hc][rc]?\d*(-\d+)?$/.test(entry.marker);
  if (table) open.add('ex_styTable').add('ex_styPara');
  const sidebar =
    (entry.marker.startsWith('cat:') && entry.marker.endsWith('esb')) ||
    entry.marker === 'textborder';
  if (sidebar) {
    open.add('ex_stySB');
    ['ex_styPara', 'ex_styTable', 'ex_styNote'].forEach((g) => open.delete(g));
  }
  return open;
}

/** The size PTXprint shows beside the font (l_styActualFontSize): factor × base font size */
export function actualFontSize(entry: StyleEntry, listing: StylesListing): string | undefined {
  const base = num(listing.fontSize ?? undefined);
  if (base === undefined) return undefined;
  const fs = num(styleValue(entry, 'fontsize'));
  const factor = fs === undefined ? 1 : fs / 12;
  return `${(factor * base).toFixed(1)}pt`;
}

// #endregion

// #region Tree, search, filter

function normal(key: string): string {
  return key.trim().replace(/^\\+/, '').toLowerCase();
}

/**
 * The tree with only what matches: PTXprint's search finds a marker by its code or a word of its
 * name (tree_search); the filter keeps top-level categories and the markers in the books, a marker
 * only under a parent that is kept (apply_filter on a GTK tree filter).
 */
export function filterTree(
  tree: readonly StyleTreeRow[],
  search: string,
  markers?: ReadonlySet<string>,
): StyleTreeRow[] {
  const key = normal(search);
  const byFilter = (rows: readonly StyleTreeRow[], top: boolean): StyleTreeRow[] =>
    rows
      .filter((r) => top || !markers || (r.marker !== undefined && markers.has(r.marker)))
      .map((r) => (r.children ? { ...r, children: byFilter(r.children, false) } : r));
  const bySearch = (rows: readonly StyleTreeRow[]): StyleTreeRow[] =>
    rows.flatMap((r) => {
      const kids = r.children ? bySearch(r.children) : [];
      const hit = r.marker?.toLowerCase() === key || r.label.toLowerCase().includes(key);
      if (hit) return [r];
      return kids.length ? [{ ...r, children: kids }] : [];
    });
  const filtered = markers ? byFilter(tree, true) : [...tree];
  return key ? bySearch(filtered) : filtered;
}

/** Every marker in a tree, in order */
export function treeMarkers(tree: readonly StyleTreeRow[]): string[] {
  return tree.flatMap((r) => [...(r.marker ? [r.marker] : []), ...treeMarkers(r.children ?? [])]);
}

/** The first marker PTXprint's search jumps to: the code itself, else the first name with the text */
export function firstMatch(tree: readonly StyleTreeRow[], search: string): string | undefined {
  const key = normal(search);
  if (!key) return undefined;
  const rows: StyleTreeRow[] = [];
  const walk = (rs: readonly StyleTreeRow[]) =>
    rs.forEach((r) => {
      rows.push(r);
      walk(r.children ?? []);
    });
  walk(tree);
  return (
    rows.find((r) => r.marker?.toLowerCase() === key)?.marker ??
    rows.find((r) => r.marker && r.label.toLowerCase().includes(key))?.marker
  );
}

// #endregion

// #region Add / Edit

/** The marker PTXprint makes of what was typed (mkrDialog): no leading backslash, `\` as `|` */
export function newMarkerCode(typed: string): string {
  return typed.trim().replace(/^\\/, '').replace(/\\/g, '|');
}

/** Why Add can't make this style, else undefined */
export function addProblem(
  typed: string,
  styles: readonly StyleEntry[],
): 'empty' | 'exists' | 'spaces' | undefined {
  const m = newMarkerCode(typed);
  if (!m) return 'empty';
  if (/\s/.test(m) || m.length > 80) return 'spaces';
  if (styles.some((s) => s.marker === m)) return 'exists';
  return undefined;
}

/** Why Del can't delete this style (PTXprint deletes only styles the user added), else undefined */
export function delProblem(entry: StyleEntry): 'notYours' | undefined {
  return entry.deletable ? undefined : 'notYours';
}

/** Why Reset has nothing to do for this style, else undefined */
export function resetProblem(entry: StyleEntry): 'notInBase' | 'noChanges' | undefined {
  if (!entry.inBase) return 'notInBase';
  if (!entry.changed.length) return 'noChanges';
  return undefined;
}

/** The Edit form's fields for a style, as PTXprint's dialog fills them */
export function identityOf(entry: StyleEntry): StyleIdentity {
  return {
    name: styleValue(entry, 'name') ?? entry.name ?? '',
    description: styleValue(entry, 'description') ?? '',
    endMarker: styleValue(entry, 'endmarker') ?? '',
    type: styleValue(entry, 'mrktype') ?? '',
  };
}

// #endregion
