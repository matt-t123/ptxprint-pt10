/**
 * The Range box of What to export: chapters and verses of the book chosen in Book(s), or PTXprint's
 * own list of books and passages with names, abbreviations or codes ("Mark 1:3-5, Ruth 2-3",
 * "MAT-REV"). The reading follows PTXprint's (`utils.parseBookList`); errors are structured so the
 * dialog words them from its localised strings (`describeRangeError`).
 *
 * Known limit: book NAMES are English only (names, common abbreviations and PTXprint's 3-letter
 * codes); a project's own localised book names are not read. The dialog always confirms a typed list
 * with PTXprint's own parser (`checkRange`) as well. PTXprint itself does not read END: "END" here is
 * a convenience that becomes the book's last chapter, or verse 999 (PTXprint's "to the end").
 *
 * No PAPI imports, so it can be unit-tested under plain Node.
 */

// #region The 66 books


/** The 66 books of the Protestant canon: English names, abbreviations and chapter counts. */
const BOOK_CHAPTER_LIST: [string, number][] = [['GEN', 50], ['EXO', 40], ['LEV', 27], ['NUM', 36], ['DEU', 34], ['JOS', 24], ['JDG', 21], ['RUT', 4], ['1SA', 31], ['2SA', 24], ['1KI', 22], ['2KI', 25], ['1CH', 29], ['2CH', 36], ['EZR', 10], ['NEH', 13], ['EST', 10], ['JOB', 42], ['PSA', 150], ['PRO', 31], ['ECC', 12], ['SNG', 8], ['ISA', 66], ['JER', 52], ['LAM', 5], ['EZK', 48], ['DAN', 12], ['HOS', 14], ['JOL', 3], ['AMO', 9], ['OBA', 1], ['JON', 4], ['MIC', 7], ['NAM', 3], ['HAB', 3], ['ZEP', 3], ['HAG', 2], ['ZEC', 14], ['MAL', 4], ['MAT', 28], ['MRK', 16], ['LUK', 24], ['JHN', 21], ['ACT', 28], ['ROM', 16], ['1CO', 16], ['2CO', 13], ['GAL', 6], ['EPH', 6], ['PHP', 4], ['COL', 4], ['1TH', 5], ['2TH', 3], ['1TI', 6], ['2TI', 4], ['TIT', 3], ['PHM', 1], ['HEB', 13], ['JAS', 5], ['1PE', 5], ['2PE', 3], ['1JN', 5], ['2JN', 1], ['3JN', 1], ['JUD', 1], ['REV', 22]];
/** Chapters in each canonical book, in Bible order */
export const BOOK_ORDER: string[] = BOOK_CHAPTER_LIST.map((b) => b[0]);
export const BOOK_CHAPTERS: Readonly<Record<string, number>> = Object.fromEntries(BOOK_CHAPTER_LIST);
/** English book names by code */
export const BOOK_NAMES: Readonly<Record<string, string>> = {'GEN': 'Genesis', 'EXO': 'Exodus', 'LEV': 'Leviticus', 'NUM': 'Numbers', 'DEU': 'Deuteronomy', 'JOS': 'Joshua', 'JDG': 'Judges', 'RUT': 'Ruth', '1SA': '1 Samuel', '2SA': '2 Samuel', '1KI': '1 Kings', '2KI': '2 Kings', '1CH': '1 Chronicles', '2CH': '2 Chronicles', 'EZR': 'Ezra', 'NEH': 'Nehemiah', 'EST': 'Esther', 'JOB': 'Job', 'PSA': 'Psalms', 'PRO': 'Proverbs', 'ECC': 'Ecclesiastes', 'SNG': 'Song of Songs', 'ISA': 'Isaiah', 'JER': 'Jeremiah', 'LAM': 'Lamentations', 'EZK': 'Ezekiel', 'DAN': 'Daniel', 'HOS': 'Hosea', 'JOL': 'Joel', 'AMO': 'Amos', 'OBA': 'Obadiah', 'JON': 'Jonah', 'MIC': 'Micah', 'NAM': 'Nahum', 'HAB': 'Habakkuk', 'ZEP': 'Zephaniah', 'HAG': 'Haggai', 'ZEC': 'Zechariah', 'MAL': 'Malachi', 'MAT': 'Matthew', 'MRK': 'Mark', 'LUK': 'Luke', 'JHN': 'John', 'ACT': 'Acts', 'ROM': 'Romans', '1CO': '1 Corinthians', '2CO': '2 Corinthians', 'GAL': 'Galatians', 'EPH': 'Ephesians', 'PHP': 'Philippians', 'COL': 'Colossians', '1TH': '1 Thessalonians', '2TH': '2 Thessalonians', '1TI': '1 Timothy', '2TI': '2 Timothy', 'TIT': 'Titus', 'PHM': 'Philemon', 'HEB': 'Hebrews', 'JAS': 'James', '1PE': '1 Peter', '2PE': '2 Peter', '1JN': '1 John', '2JN': '2 John', '3JN': '3 John', 'JUD': 'Jude', 'REV': 'Revelation'};
/** English names and abbreviations (any case, optional full stop) and the code each means */
export const BOOK_WORDS: [string, string][] = [['Genesis', 'GEN'], ['Gen', 'GEN'], ['Exodus', 'EXO'], ['Exod', 'EXO'], ['Ex', 'EXO'], ['Leviticus', 'LEV'], ['Lev', 'LEV'], ['Numbers', 'NUM'], ['Num', 'NUM'], ['Deuteronomy', 'DEU'], ['Deut', 'DEU'], ['Dt', 'DEU'], ['Joshua', 'JOS'], ['Josh', 'JOS'], ['Judges', 'JDG'], ['Judg', 'JDG'], ['Ruth', 'RUT'], ['Ru', 'RUT'], ['1 Samuel', '1SA'], ['1 Sam', '1SA'], ['2 Samuel', '2SA'], ['2 Sam', '2SA'], ['1 Kings', '1KI'], ['1 Kgs', '1KI'], ['2 Kings', '2KI'], ['2 Kgs', '2KI'], ['1 Chronicles', '1CH'], ['1 Chr', '1CH'], ['2 Chronicles', '2CH'], ['2 Chr', '2CH'], ['Ezra', 'EZR'], ['Nehemiah', 'NEH'], ['Neh', 'NEH'], ['Esther', 'EST'], ['Esth', 'EST'], ['Job', 'JOB'], ['Psalms', 'PSA'], ['Ps', 'PSA'], ['Psa', 'PSA'], ['Psalm', 'PSA'], ['Proverbs', 'PRO'], ['Prov', 'PRO'], ['Ecclesiastes', 'ECC'], ['Eccl', 'ECC'], ['Song of Songs', 'SNG'], ['Song', 'SNG'], ['Song of Solomon', 'SNG'], ['Isaiah', 'ISA'], ['Isa', 'ISA'], ['Jeremiah', 'JER'], ['Jer', 'JER'], ['Lamentations', 'LAM'], ['Lam', 'LAM'], ['Ezekiel', 'EZK'], ['Ezek', 'EZK'], ['Daniel', 'DAN'], ['Dan', 'DAN'], ['Hosea', 'HOS'], ['Hos', 'HOS'], ['Joel', 'JOL'], ['Amos', 'AMO'], ['Obadiah', 'OBA'], ['Obad', 'OBA'], ['Jonah', 'JON'], ['Micah', 'MIC'], ['Mic', 'MIC'], ['Nahum', 'NAM'], ['Nah', 'NAM'], ['Habakkuk', 'HAB'], ['Hab', 'HAB'], ['Zephaniah', 'ZEP'], ['Zeph', 'ZEP'], ['Haggai', 'HAG'], ['Hag', 'HAG'], ['Zechariah', 'ZEC'], ['Zech', 'ZEC'], ['Malachi', 'MAL'], ['Mal', 'MAL'], ['Matthew', 'MAT'], ['Matt', 'MAT'], ['Mt', 'MAT'], ['Mark', 'MRK'], ['Mk', 'MRK'], ['Luke', 'LUK'], ['Lk', 'LUK'], ['John', 'JHN'], ['Jn', 'JHN'], ['Acts', 'ACT'], ['Romans', 'ROM'], ['Rom', 'ROM'], ['1 Corinthians', '1CO'], ['1 Cor', '1CO'], ['2 Corinthians', '2CO'], ['2 Cor', '2CO'], ['Galatians', 'GAL'], ['Gal', 'GAL'], ['Ephesians', 'EPH'], ['Eph', 'EPH'], ['Philippians', 'PHP'], ['Phil', 'PHP'], ['Colossians', 'COL'], ['Col', 'COL'], ['1 Thessalonians', '1TH'], ['1 Thess', '1TH'], ['2 Thessalonians', '2TH'], ['2 Thess', '2TH'], ['1 Timothy', '1TI'], ['1 Tim', '1TI'], ['2 Timothy', '2TI'], ['2 Tim', '2TI'], ['Titus', 'TIT'], ['Philemon', 'PHM'], ['Philem', 'PHM'], ['Hebrews', 'HEB'], ['Heb', 'HEB'], ['James', 'JAS'], ['Jas', 'JAS'], ['1 Peter', '1PE'], ['1 Pet', '1PE'], ['2 Peter', '2PE'], ['2 Pet', '2PE'], ['1 John', '1JN'], ['2 John', '2JN'], ['3 John', '3JN'], ['Jude', 'JUD'], ['Revelation', 'REV'], ['Rev', 'REV']];

// Numbered books in the short forms people type ("2 Jn", "1 Cor", "2Jn", "3 John"), and other common abbreviations
const NUMBERED: [string, string[], number[]][] = [
  ['SA', ['Sa', 'Sam', 'Samuel'], [1, 2]],
  ['KI', ['Ki', 'Kg', 'Kgs', 'Kings'], [1, 2]],
  ['CH', ['Ch', 'Chr', 'Chron', 'Chronicles'], [1, 2]],
  ['CO', ['Co', 'Cor', 'Corinthians'], [1, 2]],
  ['TH', ['Th', 'Thes', 'Thess', 'Thessalonians'], [1, 2]],
  ['TI', ['Ti', 'Tim', 'Timothy'], [1, 2]],
  ['PE', ['Pe', 'Pt', 'Pet', 'Peter'], [1, 2]],
  ['JN', ['Jn', 'Jo', 'Joh', 'Jhn', 'John'], [1, 2, 3]],
];
for (const [code, words, nums] of NUMBERED)
  for (const n of nums) for (const w of words) BOOK_WORDS.push([`${n} ${w}`, `${n}${code}`]);
for (const [word, code] of [['Gn', 'GEN'], ['Lv', 'LEV'], ['Nm', 'NUM'], ['Nu', 'NUM'], ['Jg', 'JDG'], ['Rt', 'RUT'], ['Jb', 'JOB'], ['Prv', 'PRO'], ['Pr', 'PRO'], ['Ec', 'ECC'], ['Sg', 'SNG'], ['Jr', 'JER'], ['Ez', 'EZK'], ['Dn', 'DAN'], ['Jl', 'JOL'], ['Jnh', 'JON'], ['Hb', 'HAB'], ['Zp', 'ZEP'], ['Hg', 'HAG'], ['Zc', 'ZEC'], ['Ml', 'MAL'], ['Lu', 'LUK'], ['Php', 'PHP'], ['Cl', 'COL'], ['Phm', 'PHM'], ['Jm', 'JAS'], ['Jud', 'JUD']])
  BOOK_WORDS.push([word, code]);

// #endregion

/**
 * The project's separators (Scripture Reference Settings): between chapter and verse, and for a range.
 * What is typed and shown follows them; PTXprint's own list (`bookList`) always uses ":" and "-".
 */
export type RefSeps = {
  /** Shown between chapter and verse (the first alternative the project lists) */
  cv: string;
  /** Shown for a range (the first alternative the project lists) */
  range: string;
  /** Every alternative the project lists, when it lists more than one: all are read, `cv` is shown */
  cvAlts?: readonly string[];
  rangeAlts?: readonly string[];
};
/** PTXprint's own separators: what the engine reads and `project/booklist` holds */
export const PTX_SEPS: RefSeps = { cv: ':', range: '-' };
/** Paratext's defaults, used when the project's settings can't be read */
export const DEFAULT_SEPS: RefSeps = { cv: '.', range: '-' };

/** The usable "|" alternatives of a project setting, in order; the default alone when none is usable */
function cleanSep(raw: unknown, fallback: string, banned: string): string[] {
  if (typeof raw !== 'string') return [fallback];
  const usable = raw
    .split('|')
    .map((alt) => alt.trim())
    .filter(
      (sep) =>
        sep && sep.length <= 3 && !/[\p{L}\p{N}\s]/u.test(sep) && ![...sep].some((c) => banned.includes(c)),
    );
  return usable.length ? [...new Set(usable)] : [fallback];
}

/**
 * The project's two separators as read from its settings, each falling back to Paratext's default.
 * Alternatives ("|") are alternatives: any is read, the first is shown.
 */
export function cleanSeps(cv?: unknown, range?: unknown): RefSeps {
  const cvList = cleanSep(cv, DEFAULT_SEPS.cv, ';');
  const rangeList = cleanSep(range, DEFAULT_SEPS.range, ',;');
  // Any alternative of one would read as the other: use the defaults
  if (cvList.some((c) => rangeList.includes(c))) return { ...DEFAULT_SEPS };
  return {
    cv: cvList[0],
    range: rangeList[0],
    ...(cvList.length > 1 ? { cvAlts: cvList } : {}),
    ...(rangeList.length > 1 ? { rangeAlts: rangeList } : {}),
  };
}

/** A regular expression reading any alternative of a separator */
function sepRe(alts: readonly string[]): string {
  return `(?:${[...alts]
    .sort((a, b) => b.length - a.length)
    .map(reLit)
    .join('|')})`;
}
const cvAlternatives = (seps: RefSeps) => seps.cvAlts ?? [seps.cv];
const rangeAlternatives = (seps: RefSeps) => seps.rangeAlts ?? [seps.range];
/** What separates passages in a shown list: ", ", or "; " where "," already separates chapter and verse */
const listSep = (seps: RefSeps) => (cvAlternatives(seps).includes(',') ? '; ' : ', ');

export type Passage = { book: string; fc?: number; fv?: number; lc?: number; lv?: number };

export type RangeError =
  | { kind: 'unknownBook'; codes: string[] }
  | { kind: 'chapters'; book: string; max: number }
  | { kind: 'backwards'; from: string; to: string }
  | { kind: 'parse'; token: string; typed: string }
  | { kind: 'empty'; text: string }
  | { kind: 'notInProject'; books: string[] }
  | { kind: 'chapterOnly'; text: string };

export type NameOf = (book: string) => string;
export const defaultNameOf: NameOf = (book) => BOOK_NAMES[book] ?? book;

/** The word a book code is read from: the book names and abbreviations in one regular expression */
const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*');
const BOOK_WORDS_RE = new RegExp(
  `(?<![A-Za-z0-9])(${BOOK_WORDS.map((w) => w[0])
    .sort((a, b) => b.length - a.length)
    .map(escapeRe)
    .join('|')})\\.?(?![A-Za-z])`,
  'gi',
);
const WORD_CODE = new Map(BOOK_WORDS.map((w) => [w[0].toLowerCase().replace(/\s+/g, ''), w[1]]));

/** Reads English book names, abbreviations and codes alike: "Mark 1:3-5", "1 John 2" and "MRK 1:3-5" give codes */
export function readBookNames(text: string): string {
  return text.replace(
    BOOK_WORDS_RE,
    (m) => WORD_CODE.get(m.toLowerCase().replace(/\.$/, '').replace(/\s+/g, '')) ?? m,
  );
}

const CODE = /^[1-3A-Z][A-Z0-9]{2}$/;
const isCode = (tok: string) => CODE.test(tok) && /[A-Z]/.test(tok);
const END = 999;

/** Chapters of a book: the canon table, else the count the engine gave (deuterocanon) */
function chaptersOf(book: string, counts: Readonly<Record<string, number>>): number | undefined {
  const known = BOOK_CHAPTERS[book];
  if (known) return known;
  const n = counts[book];
  return n > 0 && n < 999 ? n : undefined;
}

/** "Mark 2:3" style label of a chapter and verse, for the backwards message */
function refLabel(nameOf: NameOf, book: string, seps: RefSeps, c?: number, v?: number): string {
  return `${nameOf(book)}${c === undefined ? '' : ` ${c}`}${v === undefined ? '' : `${seps.cv}${v}`}`;
}

/** A literal piece of text for a regular expression */
const reLit = (x: string) => x.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');

/**
 * Reads a typed list of books and passages the way PTXprint does ("MAT-ACT", "PSA 23; 100; 117 LUK
 * 15:11-32", "JHN 2:1-12"). `counts` adds chapter counts for books outside the 66 (by code).
 */
export function parseRange(
  typed: string,
  nameOf: NameOf = defaultNameOf,
  counts: Readonly<Record<string, number>> = {},
  seps: RefSeps = PTX_SEPS,
): { items: Passage[]; error?: undefined } | { items?: undefined; error: RangeError } {
  const text = readBookNames(typed);
  const items: Passage[] = [];
  // A "," between chapter and verse is not a list separator then
  const re = cvAlternatives(seps).includes(',') ? /[^\s;]+/g : /[^\s,;]+/g;
  const cvRe = sepRe(cvAlternatives(seps));
  const rangeRe = sepRe(rangeAlternatives(seps));
  const refRe = new RegExp(
    `^(\\d+)(?:${cvRe}(\\d+|END))?(?:${rangeRe}(\\d+|END)(?:${cvRe}(\\d+|END))?)?$`,
  );
  let book = '';
  let m = re.exec(text);
  const bad = (): RangeError => ({
    kind: 'parse',
    token: text.slice(m ? m.index : 0),
    typed,
  });
  const known = (code: string) => code in BOOK_CHAPTERS || chaptersOf(code, counts) !== undefined;
  while (m) {
    const tok = m[0].toUpperCase();
    const rng = new RegExp(`^([1-3A-Z][A-Z0-9]{2})(?:-|${rangeRe})([1-3A-Z][A-Z0-9]{2})$`).exec(tok);
    if (rng && /[A-Z]/.test(rng[1]) && /[A-Z]/.test(rng[2])) {
      const unknown = [rng[1], rng[2]].filter((c) => !known(c));
      if (unknown.length) return { error: { kind: 'unknownBook', codes: unknown } };
      const i = BOOK_ORDER.indexOf(rng[1]);
      const j = BOOK_ORDER.indexOf(rng[2]);
      if (i < 0 || j < 0) return { error: { kind: 'unknownBook', codes: [i < 0 ? rng[1] : rng[2]] } };
      if (i > j)
        return {
          error: { kind: 'backwards', from: nameOf(rng[1]), to: nameOf(rng[2]) },
        };
      BOOK_ORDER.slice(i, j + 1).forEach((b) => items.push({ book: b }));
      book = rng[2];
    } else if (isCode(tok)) {
      if (!known(tok)) return { error: { kind: 'unknownBook', codes: [tok] } };
      book = tok;
      items.push({ book });
    } else {
      const r = refRe.exec(tok);
      if (!r || !book) return { error: bad() };
      const num = (x?: string) => {
        if (x === undefined) return undefined;
        return x === 'END' ? END : parseInt(x, 10);
      };
      const lastChapter = chaptersOf(book, counts);
      // A chapter END is the book's last chapter (PTXprint has no END for chapters)
      const chap = (x?: string) => {
        const n = num(x);
        return n === END && x === 'END' ? lastChapter : n;
      };
      const c1 = parseInt(r[1], 10);
      const v1 = num(r[2]);
      let c2: number | undefined;
      let v2: number | undefined;
      if (r[3] !== undefined) {
        if (r[4] !== undefined) {
          c2 = chap(r[3]);
          v2 = num(r[4]);
          if (c2 === undefined) return { error: bad() };
        } else if (v1 !== undefined) {
          c2 = c1;
          v2 = num(r[3]);
        } else {
          c2 = chap(r[3]);
          if (c2 === undefined) return { error: bad() };
        }
      } else c2 = c1;
      const entry: Passage = { book, fc: c1, fv: v1, lc: c2 ?? c1, lv: v2 ?? v1 };
      const max = chaptersOf(book, counts);
      if (max !== undefined)
        for (const ch of [entry.fc, entry.lc]) {
          if (ch !== undefined && ch > max) return { error: { kind: 'chapters', book: nameOf(book), max } };
        }
      const lc = entry.lc ?? c1;
      const backwards =
        lc < c1 ||
        (lc === c1 && entry.fv !== undefined && entry.lv !== undefined && entry.lv < entry.fv);
      if (backwards)
        return {
          error: {
            kind: 'backwards',
            from: refLabel(nameOf, book, seps, entry.fc, entry.fv),
            to: refLabel(nameOf, book, seps, entry.lc, entry.lv),
          },
        };
      // A bare book just before its references is replaced by them
      const last = items[items.length - 1];
      if (last && last.book === book && last.fc === undefined) items.pop();
      items.push(entry);
    }
    m = re.exec(text);
  }
  if (!items.length) return { error: { kind: 'empty', text } };
  return { items };
}

/** `forEngine`: PTXprint has no END, so the end of a chapter is verse 999 (what PTXprint itself uses) */
const verseText = (v: number, forEngine: boolean) => (v === END && !forEngine ? 'end' : String(v));

/** A passage in PTXprint's own list form with the book code: "RUT 2-3", "MRK 1:3-5", "MAT 5:3-7:29" */
export function passageText(p: Passage, forEngine = true, seps: RefSeps = PTX_SEPS): string {
  if (p.fc === undefined) return p.book;
  const { fc, fv } = p;
  const lc = p.lc ?? fc;
  const lv = p.lv;
  const { cv, range } = seps;
  let tail = String(fc);
  if (fv !== undefined) tail += `${cv}${verseText(fv, forEngine)}`;
  if (lc !== fc) tail += `${range}${lc}${lv !== undefined ? `${cv}${verseText(lv, forEngine)}` : ''}`;
  else if (lv !== undefined && lv !== fv)
    tail += `${range}${fv === undefined ? `${lc}${cv}` : ''}${verseText(lv, forEngine)}`;
  return `${p.book} ${tail}`;
}

/** The list the engine reads (`bookList`): the passages in PTXprint's form, `; ` apart */
export function passagesToList(items: readonly Passage[]): string {
  return items.map((p) => passageText(p)).join('; ');
}

/** A passage as the Range box shows it, with the book name: "Mark 1:3-5", "Ruth 2-3" */
export function passageLabel(
  p: Passage,
  nameOf: NameOf = defaultNameOf,
  seps: RefSeps = PTX_SEPS,
): string {
  return nameOf(p.book) + passageText(p, false, seps).slice(p.book.length);
}

const isWhole = (p: Passage) => p.fc === undefined;
const uniqueBooks = (items: readonly Passage[]) => [...new Set(items.map((i) => i.book))];

/**
 * What is chosen for export: the books (in `present`'s order) and, when only part of them, the list
 * of passages. An empty `list` means the whole of each of `books`.
 */
export type ExportChoice = { books: string[]; list: string };

/** Which Book(s) entry the choice is: `all`, `several`, a book code, or '' for no book */
export function dropdownOf(choice: ExportChoice, present: readonly string[]): string {
  const books = choice.books;
  if (books.length === 0) return '';
  if (books.length === 1) return books[0];
  if (present.length > 1 && present.every((b) => books.includes(b))) {
    const parsed = choice.list ? parseRange(choice.list) : undefined;
    if (!parsed || (!parsed.error && parsed.items.every(isWhole))) return 'all';
  }
  return 'several';
}

/** What the Range box shows for a choice: chapters and verses of the one book, or the whole list */
export function rangeText(
  choice: ExportChoice,
  nameOf: NameOf = defaultNameOf,
  seps: RefSeps = PTX_SEPS,
): string {
  if (!choice.list) return '';
  const parsed = parseRange(choice.list, nameOf);
  if (parsed.error || parsed.items.every(isWhole)) return '';
  if (uniqueBooks(parsed.items).length === 1)
    return parsed.items
      .map((i) => passageLabel(i, nameOf, seps).slice(nameOf(i.book).length + 1))
      .join(listSep(seps));
  return parsed.items.map((i) => passageLabel(i, nameOf, seps)).join(listSep(seps));
}

/** A plain summary of what will be exported: "Mark", "Ruth, Mark", "All books", "Mark 1:3-5" */
export function exportSummary(
  choice: ExportChoice,
  present: readonly string[],
  labels: { allBooks: string; nameOf?: NameOf; seps?: RefSeps },
): string {
  const nameOf = labels.nameOf ?? defaultNameOf;
  if (dropdownOf(choice, present) === 'all') return labels.allBooks;
  const parsed = choice.list ? parseRange(choice.list, nameOf) : undefined;
  if (parsed && !parsed.error && !parsed.items.every(isWhole))
    return parsed.items
      .map((i) => passageLabel(i, nameOf, labels.seps))
      .join(labels.seps ? listSep(labels.seps) : ', ');
  return choice.books.map(nameOf).join(', ');
}

export type ResolveResult =
  | { ok: true; choice: ExportChoice; hasVerses: boolean }
  | { ok: false; error: RangeError };

/**
 * Puts the Book(s) choice (`all`, `several` or a book code) and the Range text together. `current`
 * is the choice now: Several books without a Range keeps its books. Books the project lacks are
 * left out of a typed list; a list that holds none of the project's books is an error.
 */
export function resolveExport(args: {
  dropdown: string;
  text: string;
  present: readonly string[];
  current: ExportChoice;
  nameOf?: NameOf;
  counts?: Readonly<Record<string, number>>;
  /** What the user types follows the project's separators; the choice's list is PTXprint's */
  seps?: RefSeps;
}): ResolveResult {
  const { dropdown, present, current, counts = {}, seps = PTX_SEPS } = args;
  const nameOf = args.nameOf ?? defaultNameOf;
  const text = args.text.trim();
  if (!text) {
    if (dropdown === 'all') return { ok: true, choice: { books: [...present], list: '' }, hasVerses: false };
    if (dropdown === 'several')
      return { ok: true, choice: { books: [...current.books], list: '' }, hasVerses: false };
    return { ok: true, choice: { books: dropdown ? [dropdown] : [], list: '' }, hasVerses: false };
  }
  const norm = readBookNames(text);
  const first = norm.split(/[\s,;]+/)[0].toUpperCase();
  const bookRange = new RegExp(`^[1-3A-Z][A-Z0-9]{2}(?:-|${sepRe(rangeAlternatives(seps))})[1-3A-Z][A-Z0-9]{2}`);
  const namesBook = isCode(first) || bookRange.test(first);
  let list = norm;
  if (!namesBook) {
    if (dropdown === 'all' || dropdown === 'several' || !dropdown)
      return { ok: false, error: { kind: 'chapterOnly', text } };
    list = `${dropdown} ${norm}`;
  }
  const parsed = parseRange(list, nameOf, counts, seps);
  if (parsed.error) return { ok: false, error: parsed.error };
  const kept = parsed.items.filter((i) => present.includes(i.book));
  if (kept.length === 0)
    return { ok: false, error: { kind: 'notInProject', books: uniqueBooks(parsed.items).map(nameOf) } };
  const books = present.filter((b) => kept.some((i) => i.book === b));
  const whole = kept.every(isWhole);
  return {
    ok: true,
    choice: { books, list: whole ? '' : passagesToList(kept) },
    hasVerses: kept.some((i) => i.fv !== undefined || i.lv !== undefined),
  };
}

/** The strings the messages are made from (English from localizedStrings.json, by key without the prefix) */
export type RangeStrings = (key: string) => string;

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), template);

/** The error in PTXprint's words, with book names (keys `rangeErr_*`) */
export function describeRangeError(error: RangeError, t: RangeStrings): string {
  switch (error.kind) {
    case 'unknownBook':
      return error.codes.map((code) => fill(t('rangeErr_unknownBook'), { code })).join('\n');
    case 'chapters':
      return fill(t('rangeErr_chapters'), { book: error.book, max: error.max });
    case 'backwards':
      return fill(t('rangeErr_backwards'), { from: error.from, to: error.to });
    case 'parse':
      return fill(t('rangeErr_parse'), { token: error.token, typed: error.typed });
    case 'empty':
      return fill(t('rangeErr_empty'), { text: error.text });
    case 'notInProject':
      return fill(t('rangeErr_notInProject'), { books: error.books.join(', ') });
    case 'chapterOnly':
      return fill(t('rangeErr_parse'), { token: error.text, typed: error.text });
    default:
      return '';
  }
}

/** PTXprint's help for a reference, with the project's separators in its example and named after it */
export function rangeHelp(t: RangeStrings, seps: RefSeps): string {
  return fill(t('rangeErr_help'), {
    example: `Matthew 5${seps.cv}3${seps.range}7${seps.cv}29`,
    cv: seps.cv,
    range: seps.range,
  });
}

/** The whole message: the error, PTXprint's help for it, then the fix (what the alert shows) */
export function rangeAlertMessage(
  error: RangeError,
  t: RangeStrings,
  seps: RefSeps = PTX_SEPS,
): string {
  const head = describeRangeError(error, t);
  if (error.kind === 'chapterOnly') return `${head}\n\n${t('rangeErr_chapterOnlyFix')}`;
  if (error.kind === 'notInProject') return `${head}\n\n${t('rangeErr_fix')}`;
  return `${head}\n\n${rangeHelp(t, seps)}\n\n${t('rangeErr_fix')}`;
}

/** The live line's error: the error and its fix at once, without the help */
export function rangeLiveError(error: RangeError, t: RangeStrings): string {
  const head = describeRangeError(error, t);
  const fix = error.kind === 'chapterOnly' ? t('rangeErr_chapterOnlyFix') : t('rangeErr_fix');
  return `${head} ${fix}`;
}

/** An engine message (PTXprint's, with 3-letter codes) with book names instead: "MRK only has…" */
export function namesInMessage(message: string, nameOf: NameOf = defaultNameOf): string {
  return message.replace(/(?<![A-Za-z0-9])[1-3A-Z][A-Z0-9]{2}(?![A-Za-z0-9])/g, (code) =>
    code in BOOK_NAMES ? nameOf(code) : code,
  );
}
