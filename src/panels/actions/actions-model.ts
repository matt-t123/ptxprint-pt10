/**
 * Publications, Help and PTXprint's action buttons: the logic behind their panels (no PAPI, so it
 * is unit-tested under plain Node). The engine side is engine/bridge/cmd_actions.py.
 */

/** PTXprint's website: the one address the help link opens (the bridge refuses any other) */
export const HELP_URL = 'https://software.sil.org/ptxprint/';

/**
 * A publication as ptxprint.cfg keeps it ([publication.<pid>]): its books, whether it is ticked for
 * printing, its variables
 */
export type Publication = Record<string, string>;
export type Publications = Record<string, Publication>;

/** PTXprint's keys for a publication's books and its Print tick (publications.py) */
export const BOOKS_KEY = '__books';
export const SELECT_KEY = '__select';

const PUB_PREFIX = 'publication.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The string fields of a JSON object */
function stringsOf(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string'),
  );
}

/**
 * The configuration's publications: the unsaved ones if any, else those saved (`values` from
 * listConfigs)
 */
export function publicationsOf(
  values: Readonly<Record<string, string>> | undefined,
  extras: Readonly<Record<string, unknown>> | undefined,
): Publications {
  const unsaved = extras?.publications;
  if (isRecord(unsaved))
    return Object.fromEntries(Object.entries(unsaved).map(([pid, pub]) => [pid, stringsOf(pub)]));
  const pubs: Publications = {};
  Object.entries(values ?? {}).forEach(([key, value]) => {
    if (!key.startsWith(PUB_PREFIX)) return;
    // The key (an option name) never has a slash; the publication's name may
    const slash = key.lastIndexOf('/');
    if (slash < 0) return;
    const pid = key.slice(PUB_PREFIX.length, slash);
    pubs[pid] = { ...(pubs[pid] ?? {}), [key.slice(slash + 1)]: value };
  });
  return pubs;
}

/** PTXprint lists publications sorted by name (publications.py load) */
export function publicationIds(pubs: Publications): string[] {
  return Object.keys(pubs).sort();
}

export function isSelected(pub: Publication | undefined): boolean {
  return (pub?.[SELECT_KEY] ?? '').toLowerCase() === 'true';
}

/** Publications.py _uniquePid: base, else "base (2)", "base (3)"… */
export function uniquePid(pubs: Publications, base: string): string {
  if (!(base in pubs)) return base;
  let i = 2;
  while (`${base} (${i})` in pubs) i += 1;
  return `${base} (${i})`;
}

/** Publications.py _currentBooks: the books chosen (What to export), as PTXprint writes them */
export function currentBooks(
  choice: { books: readonly string[]; chapters?: { from: number; to: number } } | undefined,
): string {
  if (!choice || choice.books.length === 0) return '';
  if (choice.books.length > 1) return choice.books.join(' ');
  const [book] = choice.books;
  if (!choice.chapters) return book;
  const { from, to } = choice.chapters;
  return from === to ? `${book} ${from}` : `${book} ${from}-${to}`;
}

/**
 * Publications.py _publishableKeys: title, subtitle and the variables marked publishable; also
 * `pagecount` (for each publication's spine width) when the cover has a spine, or any publication
 * already has one so it isn't lost on Save. `values` are the effective ones (saved, then unsaved).
 */
export function publishableKeys(
  values: Readonly<Record<string, string>> | undefined,
  pubs?: Publications,
): string[] {
  const keys = ['maintitle', 'subtitle'];
  Object.entries(values ?? {}).forEach(([key, value]) => {
    if (!key.startsWith('vars.publishable/') || value.toLowerCase() !== 'true') return;
    const name = key.slice('vars.publishable/'.length);
    if (!keys.includes(name)) keys.push(name);
  });
  const spine = (values?.['cover/includespine'] ?? '').trim().toLowerCase() === 'true';
  const hasPageCount = Object.values(pubs ?? {}).some((pub) => 'pagecount' in pub);
  if ((spine || hasPageCount) && !keys.includes('pagecount')) keys.push('pagecount');
  return keys;
}

/**
 * Publications.py _defaultValue: pagecount starts as the cover's total pages, a variable as its
 * value
 */
export function publicationDefault(
  key: string,
  values: Readonly<Record<string, string>> | undefined,
  extras: Readonly<Record<string, unknown>> | undefined,
): string {
  if (key !== 'pagecount') return varValue(key, values, extras);
  const pages = (values?.['cover/totalpages'] ?? '').trim();
  return Number(pages) ? pages : '';
}

/** The keys of PTXprint's Syllable line breaking check boxes (scriptsnippets.py isSyllableBreaking) */
export const SYLLABLE_KEYS = ['scripts/indic/syllables', 'scripts/mymr/syllables'] as const;
/** Whether Syllable line breaking is on for the script in use: `isOn` says so for one such key */
export function syllableBreaking(isOn: (key: string) => boolean): boolean {
  return SYLLABLE_KEYS.some(isOn);
}

/** A variable's value: the unsaved one, else the saved one */
export function varValue(
  name: string,
  values: Readonly<Record<string, string>> | undefined,
  extras: Readonly<Record<string, unknown>> | undefined,
): string {
  const unsaved = stringsOf(extras?.vars)[name];
  if (unsaved !== undefined) return unsaved;
  return values?.[`vars/${name}`] ?? '';
}

/**
 * A publication's rows under its name, as publications.py load shows them: the publishable keys
 * (its own value, else the variable's), then any other value it has
 */
export function publicationRows(
  pub: Publication,
  publishable: readonly string[],
  fallback: (key: string) => string,
): Array<{ key: string; value: string }> {
  const others = Object.keys(pub).filter((k) => !k.startsWith('__') && !publishable.includes(k));
  return [...publishable, ...others].map((key) => ({ key, value: pub[key] ?? fallback(key) }));
}

/** Publications.py onPubAdd: filled in from the current configuration, ticked for printing */
export function addPublication(
  pubs: Publications,
  args: { title: string; books: string; vars: Record<string, string>; newName: string },
): { pubs: Publications; pid: string } {
  const pid = uniquePid(pubs, args.title.trim() || args.newName);
  return {
    pubs: { ...pubs, [pid]: { [BOOKS_KEY]: args.books, [SELECT_KEY]: 'true', ...args.vars } },
    pid,
  };
}

/** Publications.py onPubDuplicate: a complete copy named "Copy of …" */
export function duplicatePublication(
  pubs: Publications,
  pid: string,
  copyOf: (name: string) => string,
): { pubs: Publications; pid: string } {
  const source = pubs[pid];
  if (!source) return { pubs, pid };
  const copy = uniquePid(pubs, copyOf(pid));
  return { pubs: { ...pubs, [copy]: { ...source } }, pid: copy };
}

export function removePublication(pubs: Publications, pid: string): Publications {
  const next = { ...pubs };
  delete next[pid];
  return next;
}

export function setPublicationValue(
  pubs: Publications,
  pid: string,
  key: string,
  value: string,
): Publications {
  if (!pubs[pid]) return pubs;
  return { ...pubs, [pid]: { ...pubs[pid], [key]: value } };
}

/** PTXprint's Print column header: every publication ticked, or none when all already are */
export function tickAll(pubs: Publications): Publications {
  const ids = Object.keys(pubs);
  const all = ids.length > 0 && ids.every((p) => isSelected(pubs[p]));
  return Object.fromEntries(
    ids.map((p) => [p, { ...pubs[p], [SELECT_KEY]: all ? 'false' : 'true' }]),
  );
}

/** Why a publication's name can't be used (the bridge says the same), else undefined */
export function pidProblem(
  pubs: Publications,
  name: string,
  current?: string,
): 'empty' | 'characters' | 'exists' | undefined {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  if (/[[\]\r\n\t]/.test(trimmed) || trimmed.length > 100) return 'characters';
  if (Object.keys(pubs).some((p) => p !== current && p.toLowerCase() === trimmed.toLowerCase()))
    return 'exists';
  return undefined;
}

/** Publications.py onPubEdited for the name: renames, keeping its values */
export function renamePublication(pubs: Publications, pid: string, name: string): Publications {
  const trimmed = name.trim();
  if (!pubs[pid] || trimmed === pid) return pubs;
  return Object.fromEntries(Object.entries(pubs).map(([k, v]) => [k === pid ? trimmed : k, v]));
}

/** Book codes a publication's books name (e.g. "RUT 2-3", "MAT-JHN", "MAT 5:3-7:29") */
export function bookCodesIn(books: string): string[] {
  return [...new Set(books.toUpperCase().match(/\b[0-9A-Z]{3}\b/g) ?? [])].filter((b) =>
    /[A-Z]/.test(b),
  );
}

export type BooksProblem =
  | { kind: 'empty' }
  | { kind: 'module' }
  | { kind: 'unknown'; codes: string[] };

/**
 * Publications.py _checkBooks: why a publication's books can't be printed here, else undefined. A
 * module (a file) is printed by PTXprint's own window, not here; a code that isn't a book is
 * PTXprint's "Unknown book code". The engine checks chapters and ranges with PTXprint's parser.
 */
export function booksProblem(
  books: string,
  isBook: (code: string) => boolean,
): BooksProblem | undefined {
  const text = books.trim();
  if (!text) return { kind: 'empty' };
  if (/[\\/]|\.[A-Za-z]{2,4}$/.test(text)) return { kind: 'module' };
  const codes = bookCodesIn(text);
  if (codes.length === 0) return { kind: 'unknown', codes: [text.split(/\s+/)[0]] };
  const unknown = codes.filter((c) => !isBook(c));
  return unknown.length ? { kind: 'unknown', codes: unknown } : undefined;
}

/** Publications.py _updateStatus: "{n} of {total} publications selected for printing" */
export function publicationStatus(
  pubs: Publications,
  isBook: (code: string) => boolean,
): { total: number; chosen: number; invalid: number } {
  const ids = Object.keys(pubs);
  return {
    total: ids.length,
    chosen: ids.filter((p) => isSelected(pubs[p])).length,
    invalid: ids.filter((p) => booksProblem(pubs[p][BOOKS_KEY] ?? '', isBook) !== undefined).length,
  };
}

/**
 * Publications.py onPubPrint: the ticked publications to print, in the list's order, and those
 * skipped because of their books
 */
export function printPlan(
  pubs: Publications,
  isBook: (code: string) => boolean,
): { print: string[]; skipped: Array<{ pid: string; problem: BooksProblem }> } {
  const print: string[] = [];
  const skipped: Array<{ pid: string; problem: BooksProblem }> = [];
  publicationIds(pubs)
    .filter((pid) => isSelected(pubs[pid]))
    .forEach((pid) => {
      const problem = booksProblem(pubs[pid][BOOKS_KEY] ?? '', isBook);
      if (problem) skipped.push({ pid, problem });
      else print.push(pid);
    });
  return { print, skipped };
}

/** The draft parts an engine request carries, as Create PDF sends them */
export function draftRequest(args: {
  config: string;
  settings: Record<string, string>;
  fontFamily?: string;
  extras?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    config: args.config,
    settings: args.settings,
    ...(args.fontFamily ? { overrides: { fontFamily: args.fontFamily } } : {}),
    ...(args.extras && Object.keys(args.extras).length > 0 ? { extras: args.extras } : {}),
  };
}

/** PTXprint's magic adjust buttons (gtkview.py onMagicAdjustClicked) and the setting each changes */
export const MAGIC_ADJUST = {
  spacing: { id: 'btn_adjust_spacing', key: 'paragraph/linespacing' },
  top: { id: 'btn_adjust_top', key: 'paper/topmargin' },
  bottom: { id: 'btn_adjust_bottom', key: 'paper/bottommargin' },
} as const;
export type MagicWhich = keyof typeof MAGIC_ADJUST;
export const MAGIC_WHICH: readonly MagicWhich[] = ['spacing', 'top', 'bottom'];

/**
 * PTXprint's Import settings categories offered here, in its dialog's order: those that bring in
 * settings only. Pictures, Styles, Cover settings, Front + back matter and Custom script also bring
 * in files, which this doesn't yet.
 */
export const IMPORT_MAIN = ['c_impEverything', 'c_impLayout', 'c_impFontsScript'] as const;
/** The Other tab's groups (PTXprint uses them only with its Other box ticked) */
export const IMPORT_OTHER = [
  'c_oth_Body',
  'c_oth_NotesRefs',
  'c_oth_HeaderFooter',
  'c_oth_ThumbTabs',
  'c_oth_Advanced',
  'c_oth_Decorate',
  'c_oth_Variables',
  'c_oth_Texpert',
  'c_oth_Finish',
] as const;
export type ImportCategory = (typeof IMPORT_MAIN)[number] | (typeof IMPORT_OTHER)[number];
export const IMPORT_CATEGORIES: readonly ImportCategory[] = [...IMPORT_MAIN, ...IMPORT_OTHER];

/** The categories sent: Everything alone, else the ones ticked (with PTXprint's Other box) */
export function importCategories(ticked: readonly ImportCategory[]): string[] {
  if (ticked.includes('c_impEverything')) return ['c_impEverything'];
  const main = IMPORT_MAIN.filter((c) => ticked.includes(c));
  const other = IMPORT_OTHER.filter((c) => ticked.includes(c));
  return [...main, ...(other.length ? ['c_impOther', ...other] : [])];
}

/** The unsaved variables with others set over them (an import's), for `extras.vars` */
export function mergedVars(
  extras: Readonly<Record<string, unknown>> | undefined,
  vars: Readonly<Record<string, string>>,
): Record<string, string> {
  return { ...stringsOf(extras?.vars), ...vars };
}

/** What an import gives back, as unsaved changes: settings, the font, variables */
export function importedChanges(result: Record<string, unknown>): {
  settings: Record<string, string>;
  fontFamily?: string;
  vars: Record<string, string>;
  skipped: string[];
} {
  return {
    settings: stringsOf(result.settings),
    ...(typeof result.fontFamily === 'string' && result.fontFamily.trim()
      ? { fontFamily: result.fontFamily.trim() }
      : {}),
    vars: stringsOf(result.vars),
    skipped: Array.isArray(result.skipped) ? result.skipped.map(String) : [],
  };
}

/**
 * Create list…'s options (PTXprint's dialog): the check boxes start as the configuration has them
 * (ptxprint.cfg keys, else the dialog's start), the numbers at the dialog's starting values
 */
export const HYPHEN_CHECKS = {
  limitBooks: { key: 'paragraph/ifhyphlimitbks', start: false },
  approvedOnly: { key: 'paragraph/ifhyphapproved', start: true },
  syllables: { key: 'paragraph/ifsylhyphens', start: false },
} as const;
export const HYPHEN_NUMBERS = {
  minAffix: { start: 3, min: 1, max: 10 },
  minWord: { start: 7, min: 3, max: 50 },
  minBlock: { start: 9, min: 1, max: 50 },
} as const;
export type HyphenCheck = keyof typeof HYPHEN_CHECKS;
export type HyphenNumber = keyof typeof HYPHEN_NUMBERS;
export const HYPHEN_CHECK_NAMES: readonly HyphenCheck[] = [
  'limitBooks',
  'approvedOnly',
  'syllables',
];
export const HYPHEN_NUMBER_NAMES: readonly HyphenNumber[] = ['minAffix', 'minWord', 'minBlock'];
/** The numbers as typed */
export type HyphenOptions = Record<HyphenCheck, boolean> & Record<HyphenNumber, string>;

export function hyphenStart(values: Readonly<Record<string, string>> | undefined): HyphenOptions {
  const check = (name: HyphenCheck) => {
    const { key, start } = HYPHEN_CHECKS[name];
    const value = values?.[key];
    return value === undefined ? start : value.trim().toLowerCase() === 'true';
  };
  return {
    limitBooks: check('limitBooks'),
    approvedOnly: check('approvedOnly'),
    syllables: check('syllables'),
    minAffix: String(HYPHEN_NUMBERS.minAffix.start),
    minWord: String(HYPHEN_NUMBERS.minWord.start),
    minBlock: String(HYPHEN_NUMBERS.minBlock.start),
  };
}

/** The first number that isn't a whole number in its range, else undefined */
export function hyphenNumberProblem(
  options: HyphenOptions,
): { name: HyphenNumber; min: number; max: number } | undefined {
  const bad = HYPHEN_NUMBER_NAMES.find((name) => {
    const text = options[name].trim();
    const { min, max } = HYPHEN_NUMBERS[name];
    return !/^\d+$/.test(text) || Number(text) < min || Number(text) > max;
  });
  return bad
    ? { name: bad, min: HYPHEN_NUMBERS[bad].min, max: HYPHEN_NUMBERS[bad].max }
    : undefined;
}

/** The options as the engine's hyphenList takes them (check the numbers first) */
export function hyphenRequest(options: HyphenOptions): Record<string, boolean | number> {
  return {
    limitBooks: options.limitBooks,
    approvedOnly: options.approvedOnly,
    syllables: options.syllables,
    minAffix: Number(options.minAffix),
    minWord: Number(options.minWord),
    minBlock: Number(options.minBlock),
  };
}

/** What Print selected made, publication by publication, for its message */
export function printedSummary(made: ReadonlyArray<{ pid: string; file: string }>): string {
  return made.map(({ pid, file }) => `${pid}: ${file}`).join('; ');
}
