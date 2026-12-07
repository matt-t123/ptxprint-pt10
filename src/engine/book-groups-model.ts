/**
 * The Select books to export to PDF dialog: which books each button works on, and what each
 * button does to the ticked books. Old Testament and New Testament select ONLY that testament
 * (a change from PTXprint's own toggle).
 *
 * No PAPI imports, so it can be unit-tested under plain Node.
 */
const OLD_TESTAMENT = new Set('GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL'.split(' '));
const NEW_TESTAMENT = new Set('MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV'.split(' '));
/** USFM deuterocanonical books (outside the 66) */
const DEUTEROCANON = new Set([
  'TOB',
  'JDT',
  'ESG',
  'WIS',
  'SIR',
  'BAR',
  'LJE',
  'S3Y',
  'SUS',
  'BEL',
  '1MA',
  '2MA',
  '3MA',
  '4MA',
  '1ES',
  '2ES',
  'MAN',
  'PS2',
  'ODA',
  'PSS',
  'EZA',
  '5EZ',
  '6EZ',
  'DAG',
  'LAO',
]);
/** Extra material: PTXprint's own list. The front matter (FRT) is not offered here (it has its own page) */
const EXTRA_MATERIAL = new Set([
  'BAK',
  'OTH',
  'INT',
  'CNC',
  'GLO',
  'TDX',
  'NDX',
  'XXA',
  'XXB',
  'XXC',
  'XXD',
  'XXE',
  'XXF',
  'XXG',
]);

export type BookGroup = 'oldTestament' | 'newTestament' | 'deuterocanon' | 'extraMaterial';

const GROUPS: Record<BookGroup, Set<string>> = {
  oldTestament: OLD_TESTAMENT,
  newTestament: NEW_TESTAMENT,
  deuterocanon: DEUTEROCANON,
  extraMaterial: EXTRA_MATERIAL,
};

/** The books the dialog lists: the project's books, in its order, without the front matter */
export function listedBooks(present: readonly string[]): string[] {
  return present.filter((b) => b !== 'FRT');
}

/** The listed books that belong to a group (so the buttons are disabled when it is empty) */
export function booksInGroup(group: BookGroup, present: readonly string[]): string[] {
  return listedBooks(present).filter((b) => GROUPS[group].has(b));
}

/** Old Testament / New Testament / Deuterocanon / Extra material: only that group is ticked */
export function onlyGroup(group: BookGroup, present: readonly string[]): string[] {
  return booksInGroup(group, present);
}

/** All books: every book on, or, when every book is already on, every book off */
export function toggleAll(selected: readonly string[], present: readonly string[]): string[] {
  const all = listedBooks(present);
  return all.every((b) => selected.includes(b)) ? [] : all;
}

/** Toggle books: the ticked books go off and the others go on */
export function invertBooks(selected: readonly string[], present: readonly string[]): string[] {
  return listedBooks(present).filter((b) => !selected.includes(b));
}

/** One book ticked or unticked, in the project's order */
export function toggleBook(
  selected: readonly string[],
  book: string,
  present: readonly string[],
): string[] {
  const wanted = selected.includes(book) ? selected.filter((b) => b !== book) : [...selected, book];
  return listedBooks(present).filter((b) => wanted.includes(b));
}
