/**
 * The files area's logic (no PAPI, no React; unit-tested under plain Node): which of a
 * configuration's text files the dialog shows and where, their unsaved edits in
 * `draft.extras.files`, and PTXprint's user variables in `draft.extras.vars`
 * (engine/bridge/cmd_files.py, extras.py).
 */

/** A file as `readConfigFiles` returns it */
export type ConfigFile = {
  text: string;
  exists: boolean;
  editable: boolean;
  /** Where it is, e.g. `shared/ptxprint/Default/changes.txt` */
  shownAs?: string;
  /** PTXprint's starting text for a missing file it would make */
  intro?: string;
  truncated?: boolean;
  error?: string;
  /**
   * Sha256 of the file's bytes as read ("" when it isn't there): Save refuses the edit if it
   * changed
   */
  sha?: string;
};

/** A file the last Create PDF made (`readRunFiles`) */
export type RunFile = { exists: boolean; text: string; made?: string; truncated?: boolean };

export type FileSpec = {
  /** The bridge's name (`adjlist:<BOOK>` for a book's adjust list) */
  name: string;
  /** PTXprint's level for its Edit… button */
  level: number;
  editable: boolean;
  /** The check box that makes PTXprint use it (`section/option`), if any */
  useKey?: string;
  /** PTXprint's widget id of that check box (for its label) */
  useId?: string;
};

/** Advanced › Text processing & stylesheets: PTXprint's Edit… buttons, in its order */
export const ADVANCED_FILES: readonly FileSpec[] = [
  {
    name: 'changes.txt',
    level: 5,
    editable: true,
    useKey: 'project/usechangesfile',
    useId: 'c_usePrintDraftChanges',
  },
  {
    name: 'PrintDraftChanges.txt',
    level: 5,
    editable: false,
    useKey: 'project/usechangesfile',
    useId: 'c_usePrintDraftChanges',
  },
  {
    name: 'ptxprint-mods.tex',
    level: 5,
    editable: true,
    useKey: 'project/ifusemodstex',
    useId: 'c_useModsTex',
  },
  {
    name: 'ptxprint-mods.sty',
    level: 6,
    editable: true,
    useKey: 'project/ifusemodssty',
    useId: 'c_useModsSty',
  },
  {
    name: 'custom.sty',
    level: 6,
    editable: false,
    useKey: 'project/ifusecustomsty',
    useId: 'c_useCustomSty',
  },
  {
    name: 'ptxprint-premods.tex',
    level: 6,
    editable: true,
    useKey: 'project/ifusepremodstex',
    useId: 'c_usePreModsTex',
  },
];

export const FRONT_MATTER = 'FRTlocal.sfm';
export const FRONT_MATTER_SPEC: FileSpec = {
  name: FRONT_MATTER,
  level: 5,
  editable: true,
  useKey: 'project/iffrontmatter',
  useId: 'c_frontmatter',
};

export function adjListName(book: string): string {
  return `adjlist:${book}`;
}

/**
 * View+edit's files, in PTXprint's tab order (Front matter, Adj list, Final SFM, .tex file, XeTeX
 * log, Settings)
 */
export const VIEWER_FILES = [
  'frontMatter',
  'adjList',
  'finalSfm',
  'tex',
  'log',
  ...ADVANCED_FILES.map((f) => f.name),
] as const;
export type ViewerFile = (typeof VIEWER_FILES)[number];

/** Files the last Create PDF made: read only, from its work copy */
export const RUN_FILES: readonly ViewerFile[] = ['finalSfm', 'tex', 'log'];

/** The bridge's name of a View+edit file that lives in the configuration or project */
export function viewerConfigName(file: ViewerFile, book: string): string | undefined {
  if (file === 'frontMatter') return FRONT_MATTER;
  if (file === 'adjList') return book ? adjListName(book) : undefined;
  if (RUN_FILES.includes(file)) return undefined;
  return file;
}

/** The level of a View+edit file (Advanced's Full-view files only in Full view) */
export function viewerFileLevel(file: ViewerFile): number {
  return ADVANCED_FILES.find((f) => f.name === file)?.level ?? 5;
}

// #region edits

/**
 * `extras.files` holds the texts by name, and "#base:<name>" = the sha256 of the file the edit
 * started from
 */
export type FileEdits = Record<string, string>;
export const BASE_PREFIX = '#base:';

/** The file names with an edit (not the "#base:" entries) */
export function editedNames(edits: FileEdits): string[] {
  return Object.keys(edits).filter((k) => !k.startsWith(BASE_PREFIX));
}

/** The sha256 an edit of `name` started from, if known */
export function editBase(edits: FileEdits, name: string): string | undefined {
  return edits[BASE_PREFIX + name];
}

/** Whether the file on disk (`file.sha`) is no longer the one the edit of `name` started from */
export function editIsStale(edits: FileEdits, name: string, file: ConfigFile | undefined): boolean {
  const base = editBase(edits, name);
  return base !== undefined && file?.sha !== undefined && file.sha !== base;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The draft's file edits (`extras.files`) */
export function fileEdits(extras: Record<string, unknown> | undefined): FileEdits {
  const files = extras?.files;
  if (!isRecord(files)) return {};
  return Object.fromEntries(
    Object.entries(files).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** The text a file starts from: its saved text, else PTXprint's starting text for it */
export function baseText(file: ConfigFile | undefined): string {
  if (!file) return '';
  return file.exists ? file.text : (file.intro ?? '');
}

/** The text shown: the unsaved edit, else the file */
export function shownText(name: string, file: ConfigFile | undefined, edits: FileEdits): string {
  return Object.prototype.hasOwnProperty.call(edits, name) ? edits[name] : baseText(file);
}

/** Line breaks as PTXprint's editor holds them (`\n`) */
export function normaliseText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/**
 * The file edits with one file's text set; back to where it started is no edit. `undefined` when no
 * edit is left (the caller drops `extras.files`).
 */
export function withFileText(
  edits: FileEdits,
  name: string,
  text: string,
  file: ConfigFile | undefined,
): FileEdits | undefined {
  const next = { ...edits };
  const value = normaliseText(text);
  if (value === normaliseText(baseText(file))) {
    delete next[name];
    delete next[BASE_PREFIX + name];
  } else {
    next[name] = value;
    // The first edit remembers the file it started from
    if (file?.sha !== undefined && next[BASE_PREFIX + name] === undefined)
      next[BASE_PREFIX + name] = file.sha;
  }
  return editedNames(next).length > 0 ? next : undefined;
}

/** The file edits without one file's edit (Discard changes) */
export function withoutFileEdit(edits: FileEdits, name: string): FileEdits | undefined {
  const next = { ...edits };
  delete next[name];
  delete next[BASE_PREFIX + name];
  return editedNames(next).length > 0 ? next : undefined;
}

/** Whether PTXprint uses the file with the settings as they are (its check box on) */
export function fileUsed(
  spec: FileSpec,
  changes: Record<string, string>,
  values: Record<string, string>,
): boolean {
  if (!spec.useKey) return true;
  const v = changes[spec.useKey] ?? values[spec.useKey] ?? 'False';
  return v.trim().toLowerCase() === 'true';
}

// #endregion

// #region variables

/** PTXprint's user variables, as the configuration has them with the unsaved changes */
export type VarRow = { name: string; value: string; changed: boolean };

/** Unsaved variable changes (`extras.vars`): a value, or `""` to delete */
export type VarEdits = Record<string, string>;

export function varEdits(extras: Record<string, unknown> | undefined): VarEdits {
  const vars = extras?.vars;
  if (!isRecord(vars)) return {};
  return Object.fromEntries(
    Object.entries(vars).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/** The saved variables (`vars/<name>` in the configuration's values) */
export function savedVars(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values)
      .filter(([key]) => key.startsWith('vars/'))
      .map(([key, value]) => [key.slice('vars/'.length), value]),
  );
}

/** The variables shown: saved ones with their unsaved values, deleted ones left out, new ones last */
export function varRows(values: Record<string, string>, edits: VarEdits): VarRow[] {
  const saved = savedVars(values);
  const rows: VarRow[] = [];
  Object.entries(saved).forEach(([name, value]) => {
    if (!Object.prototype.hasOwnProperty.call(edits, name))
      rows.push({ name, value, changed: false });
    else if (edits[name] !== '') rows.push({ name, value: edits[name], changed: true });
  });
  Object.entries(edits).forEach(([name, value]) => {
    if (!Object.prototype.hasOwnProperty.call(saved, name) && value !== '')
      rows.push({ name, value, changed: true });
  });
  return rows;
}

/** As the bridge's vars applier checks a name (letters, digits, `-`, `_`) */
export const VAR_NAME = /^[A-Za-z0-9_-]{1,100}$/;
export const MAX_VAR_VALUE = 2000;

/** The variable edits with one value set (equal to the saved value: no edit) */
export function withVar(
  values: Record<string, string>,
  edits: VarEdits,
  name: string,
  value: string,
): VarEdits | undefined {
  const saved = savedVars(values);
  const next = { ...edits };
  if (saved[name] === value) delete next[name];
  else next[name] = value;
  return Object.keys(next).length > 0 ? next : undefined;
}

/** The variable edits with one deleted (a saved one is deleted on Save; a new one just goes) */
export function withoutVar(
  values: Record<string, string>,
  edits: VarEdits,
  name: string,
): VarEdits | undefined {
  const saved = savedVars(values);
  const next = { ...edits };
  if (Object.prototype.hasOwnProperty.call(saved, name)) next[name] = '';
  else delete next[name];
  return Object.keys(next).length > 0 ? next : undefined;
}

/** Why a new variable can't be added yet, as a string key; undefined when it can */
export function addVarProblem(
  rows: readonly VarRow[],
  name: string,
  value: string,
):
  | 'vars_needName'
  | 'vars_badName'
  | 'vars_exists'
  | 'vars_needValue'
  | 'vars_tooLong'
  | undefined {
  const n = name.trim();
  if (!n) return 'vars_needName';
  if (!VAR_NAME.test(n)) return 'vars_badName';
  if (rows.some((r) => r.name === n)) return 'vars_exists';
  if (!value.trim()) return 'vars_needValue';
  if (value.length > MAX_VAR_VALUE || /[\r\n]/.test(value)) return 'vars_tooLong';
  return undefined;
}

/** The variables PTXprint's rescan adds (`scanVars`' `added`) merged into the edits */
export function withScannedVars(
  values: Record<string, string>,
  edits: VarEdits,
  added: Record<string, string>,
): VarEdits | undefined {
  let next: VarEdits | undefined = edits;
  Object.entries(added).forEach(([name, value]) => {
    if (VAR_NAME.test(name)) next = withVar(values, next ?? {}, name, value);
  });
  return next && Object.keys(next).length > 0 ? next : undefined;
}

/** The variables as `scanVars` needs them (name → value) */
export function varMap(rows: readonly VarRow[]): Record<string, string> {
  return Object.fromEntries(rows.map((r) => [r.name, r.value]));
}

// #endregion

/** Front matter templates PTXprint's Generate offers (dlg_generateFRT), in its order */
export const FRT_TEMPLATES = ['basic', 'advanced', 'diglot', 'paratext'] as const;
export type FrtTemplate = (typeof FRT_TEMPLATES)[number];

/** Why a template can't be chosen (PTXprint disables it), as a string key; undefined when it can */
export function templateProblem(
  template: FrtTemplate,
  context: { hasFrt: boolean; diglot: boolean },
): 'frt_noFrtBook' | 'frt_notDiglot' | undefined {
  if (template === 'paratext' && !context.hasFrt) return 'frt_noFrtBook';
  if (template === 'diglot' && !context.diglot) return 'frt_notDiglot';
  return undefined;
}

/** The book in focus to start on: the saved book choice's first book, else the project's first */
export function startingBook(values: Record<string, string>, books: readonly string[]): string {
  const scope = values['project/bookscope'];
  const fromChoice =
    scope === 'single'
      ? values['project/book']
      : (values['project/booklist'] ?? '').split(/\s+/).find(Boolean);
  if (fromChoice && books.includes(fromChoice)) return fromChoice;
  return books.find((b) => b !== 'FRT') ?? books[0] ?? '';
}
