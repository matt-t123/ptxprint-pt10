/**
 * "What to export": the books a PDF is made of and, when only part of them, the passages (the
 * Range box). Book(s) lists All books, Several books… and the project's books in canon order (Bible
 * order is meaningful, so never alphabetical). The Range box reads chapters and verses of the one
 * chosen book, or PTXprint's own list of books and passages (see range-model.ts).
 *
 * No PAPI imports (only types), so it can be unit-tested under plain Node.
 */
import type { PtxBookChoice } from 'ptxprint-pt10';
import type { ExportChoice } from './range-model';
import type { ConfigDraft } from './views-model';

/**
 * Chapter counts by book id, from the engine's listConfigs. PTXprint gives 0 (FRT, XXM, XXS) or 999
 * (INT, GLO, BAK, OTH, XXA–XXG) for books it can't take a chapter range from.
 */
export type ChapterCounts = Record<string, number>;

/** PTXprint's last chapter for a whole book it can't take a chapter range from */
const NO_RANGE_TO = 999;

/**
 * The choice: the books, and `list`, the passages in PTXprint's form ("RUT 2-3; MRK 1:3-5") when it
 * is only part of them; empty means the whole of each book.
 */
export type ExportPicker = ExportChoice;

const BOOK_ID = /^[0-9A-Z]{3}$/;

/** The chosen books that the project has, once each, in canon order (`available`'s order) */
export function orderBooks(books: readonly string[], available: readonly string[]): string[] {
  const wanted = new Set(books.map((b) => b.toUpperCase()));
  return available.filter((b) => wanted.has(b));
}

/** Whether the book has no chapters to choose from (PTXprint's count 0 or 999) */
export function hasNoChapters(book: string, chapters: ChapterCounts): boolean {
  const n = chapters[book];
  return n === 0 || n === NO_RANGE_TO;
}

/** A picker from what the web view state holds (an older shape had From chapter / To) */
export function toPicker(value: unknown): ExportPicker {
  const v: Partial<Record<string, unknown>> =
    value && typeof value === 'object' ? { ...value } : {};
  const books = Array.isArray(v.books)
    ? v.books.filter((b): b is string => typeof b === 'string')
    : [];
  return { books, list: typeof v.list === 'string' ? v.list : '' };
}

/** Whether two choices are the same (a change the user made, or not) */
export function samePicker(a: ExportPicker, b: ExportPicker): boolean {
  return (
    a.list === b.list &&
    a.books.length === b.books.length &&
    a.books.every((book, i) => book === b.books[i])
  );
}

/**
 * A configuration's draft after the user changed What to export from `from` to `to` while it was
 * chosen: Save will store the book choice, unless `to` is back where this configuration's change
 * started (then it is no change, like a setting set back to its saved value).
 */
export function withPickerChange(
  draft: ConfigDraft | undefined,
  from: ExportPicker,
  to: ExportPicker,
): ConfigDraft {
  const { bookChoice, pickerStart, ...rest } = { changes: {}, ...draft };
  const start = bookChoice && pickerStart ? pickerStart : from;
  return samePicker(to, start) ? rest : { ...rest, bookChoice: true, pickerStart: start };
}

/**
 * A configuration's draft as it stands with What to export now. The picker is shared by every
 * configuration, so another configuration's change can take it back to where this one's started:
 * then this one's book choice is no change (its other changes are kept).
 */
export function withPickerNow(
  draft: ConfigDraft | undefined,
  picker: ExportPicker,
): ConfigDraft | undefined {
  if (!draft?.bookChoice || !draft.pickerStart || !samePicker(picker, draft.pickerStart))
    return draft;
  const rest = { ...draft };
  delete rest.bookChoice;
  delete rest.pickerStart;
  return rest;
}

/** Starts on the book you're in; if the project lacks it, its first book */
export function initialPicker(
  available: readonly string[],
  currentBook: string | undefined,
): ExportPicker {
  const current = currentBook?.toUpperCase();
  const start = current && available.includes(current) ? current : available[0];
  return { books: start ? [start] : [], list: '' };
}

/** A new choice of whole books: it clears the Range */
export function withBooks(
  books: readonly string[],
  available: readonly string[],
): ExportPicker {
  return { books: orderBooks(books, available), list: '' };
}

/** The one book chosen, if exactly one is */
export function singleBook(picker: ExportPicker, available: readonly string[]): string | undefined {
  const books = orderBooks(picker.books, available);
  return books.length === 1 ? books[0] : undefined;
}

/** What Create PDF sends: the books, or the passages as PTXprint's list when it is only part of them */
export function toTypeset(
  picker: ExportPicker,
  available: readonly string[],
): { books: string[]; bookList?: string } {
  const books = orderBooks(picker.books, available);
  return picker.list && books.length > 0 ? { books: [], bookList: picker.list } : { books };
}

/**
 * What Save stores (PTXprint's own book choice keys), or undefined when there is no book. One whole
 * book is stored with its last chapter (PTXprint's 999 for a book it can't take a chapter range from).
 */
export function toBookChoice(
  picker: ExportPicker,
  available: readonly string[],
  chapters: ChapterCounts,
): PtxBookChoice | undefined {
  const books = orderBooks(picker.books, available);
  if (books.length === 0) return undefined;
  if (picker.list) return { scope: 'portions', text: picker.list };
  if (books.length > 1) return { scope: 'multiple', books };
  const [book] = books;
  const last = hasNoChapters(book, chapters) ? NO_RANGE_TO : chapters[book];
  return { scope: 'single', book, chapterFrom: 1, chapterTo: last || NO_RANGE_TO };
}

/** Why Save can't store What to export, if it can't: there is no book */
export type BookChoiceProblem = { kind: 'noBooks' };

export function bookChoiceProblem(
  picker: ExportPicker,
  available: readonly string[],
): BookChoiceProblem | undefined {
  return orderBooks(picker.books, available).length === 0 ? { kind: 'noBooks' } : undefined;
}

/** A `bookChoice` from the web view, checked; undefined when it is missing or malformed */
export function cleanBookChoice(value: unknown): PtxBookChoice | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v: Partial<Record<string, unknown>> = { ...value };
  const isChapter = (n: unknown): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 999;
  if (v.scope === 'single') {
    const book = typeof v.book === 'string' ? v.book.toUpperCase() : '';
    if (!BOOK_ID.test(book) || !isChapter(v.chapterFrom) || !isChapter(v.chapterTo)) return undefined;
    if (v.chapterFrom > v.chapterTo) return undefined;
    return { scope: 'single', book, chapterFrom: v.chapterFrom, chapterTo: v.chapterTo };
  }
  if (v.scope === 'multiple' && Array.isArray(v.books)) {
    const books = [
      ...new Set(
        v.books.filter((b): b is string => typeof b === 'string').map((b) => b.toUpperCase()),
      ),
    ];
    if (books.length === 0 || !books.every((b) => BOOK_ID.test(b))) return undefined;
    return { scope: 'multiple', books };
  }
  if (v.scope === 'portions') {
    const text = cleanBookList(v.text);
    return text ? { scope: 'portions', text } : undefined;
  }
  return undefined;
}

/** The longest typed list of books and passages the engine takes */
export const MAX_BOOK_LIST = 2000;

/** A typed list of books and passages, checked: one line of text; undefined when missing or unusable */
export function cleanBookList(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  // eslint-disable-next-line no-control-regex
  if (!text || text.length > MAX_BOOK_LIST || /[\u0000-\u001f\u007f]/.test(text)) return undefined;
  return text;
}

/** A typeset request's `chapters`, checked: only with one book, whole numbers, from <= to */
export function cleanChapters(
  value: unknown,
  books: readonly string[],
): { from: number; to: number } | undefined {
  if (books.length !== 1 || !value || typeof value !== 'object') return undefined;
  const v: Partial<Record<string, unknown>> = { ...value };
  const { from, to } = v;
  if (typeof from !== 'number' || typeof to !== 'number') return undefined;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > 999 || from > to)
    return undefined;
  return { from, to };
}
