// Unit tests for What to export (src/engine/export-picker-model.ts). Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bookChoiceProblem,
  cleanBookChoice,
  cleanBookList,
  cleanChapters,
  hasNoChapters,
  initialPicker,
  orderBooks,
  samePicker,
  singleBook,
  toBookChoice,
  toPicker,
  toTypeset,
  withBooks,
  withPickerChange,
  withPickerNow,
} from '../src/engine/export-picker-model.ts';
import { buildSaveRequest, buildTypesetRequest, hasChanges } from '../src/engine/views-model.ts';

// TestProj-like: a few books in canon order, with their chapter counts
const AVAILABLE = ['GEN', 'RUT', 'MAT', 'MRK', 'LUK', 'JHN'];
const CHAPTERS = { GEN: 50, RUT: 4, MAT: 28, MRK: 16, LUK: 24, JHN: 21 };
const pick = (books, list = '') => ({ books, list });

test('starts on the book you are in, else the first book', () => {
  assert.deepEqual(initialPicker(AVAILABLE, 'LUK'), pick(['LUK']));
  assert.deepEqual(initialPicker(AVAILABLE, 'luk'), pick(['LUK']), 'case-insensitive');
  assert.deepEqual(initialPicker(AVAILABLE, 'EXO'), pick(['GEN']), 'not in the project');
  assert.deepEqual(initialPicker(AVAILABLE, undefined), pick(['GEN']));
  assert.deepEqual(initialPicker([], 'RUT'), pick([]));
});

test('books are kept once each, in canon order (never alphabetical); missing books dropped', () => {
  assert.deepEqual(orderBooks(['JHN', 'MAT', 'GEN', 'MAT', 'EXO'], AVAILABLE), [
    'GEN',
    'MAT',
    'JHN',
  ]);
  assert.deepEqual(withBooks(['LUK', 'MRK'], AVAILABLE).books, ['MRK', 'LUK']);
});

test('choosing whole books clears the Range', () => {
  assert.deepEqual(withBooks(['RUT'], AVAILABLE), pick(['RUT']));
  assert.deepEqual(withBooks(AVAILABLE, AVAILABLE), pick(AVAILABLE));
  assert.equal(singleBook(pick(['RUT'], 'RUT 2-3'), AVAILABLE), 'RUT');
  assert.equal(singleBook(pick(['RUT', 'MRK']), AVAILABLE), undefined);
});

test('an older saved picker (From chapter / To) is read as the books, whole', () => {
  assert.deepEqual(toPicker({ books: ['RUT'], from: '2', to: '3' }), pick(['RUT']));
  assert.deepEqual(toPicker({ books: ['RUT'], list: 'RUT 2-3' }), pick(['RUT'], 'RUT 2-3'));
  assert.deepEqual(toPicker(undefined), pick([]));
  assert.deepEqual(toPicker({ books: [5, 'MRK'] }), pick(['MRK']));
});

test('Create PDF sends the books, or the passages as PTXprint reads them', () => {
  assert.deepEqual(toTypeset(pick(['RUT']), AVAILABLE), { books: ['RUT'] });
  assert.deepEqual(toTypeset(pick(['JHN', 'MAT']), AVAILABLE), { books: ['MAT', 'JHN'] });
  assert.deepEqual(toTypeset(pick(['RUT'], 'RUT 2-3'), AVAILABLE), {
    books: [],
    bookList: 'RUT 2-3',
  });
  assert.deepEqual(toTypeset(pick(['RUT', 'MRK'], 'RUT 2-3; MRK 1:3-5'), AVAILABLE), {
    books: [],
    bookList: 'RUT 2-3; MRK 1:3-5',
  });
  // No book of the project chosen: nothing to send (Create PDF is off with "No books to print.")
  assert.deepEqual(toTypeset(pick(['EXO'], 'EXO 2'), AVAILABLE), { books: [] });
  const request = buildTypesetRequest({
    projectId: 'p',
    ...toTypeset(pick(['RUT'], 'RUT 2-3'), AVAILABLE),
  });
  assert.equal(request.bookList, 'RUT 2-3');
  assert.deepEqual(request.books, []);
  assert.equal(
    buildTypesetRequest({ projectId: 'p', ...toTypeset(pick(['RUT']), AVAILABLE) }).bookList,
    undefined,
  );
});

test('Save stores one book with its last chapter, several books, or the typed passages', () => {
  assert.deepEqual(toBookChoice(pick(['RUT']), AVAILABLE, CHAPTERS), {
    scope: 'single',
    book: 'RUT',
    chapterFrom: 1,
    chapterTo: 4,
  });
  assert.deepEqual(toBookChoice(pick(AVAILABLE), AVAILABLE, CHAPTERS), {
    scope: 'multiple',
    books: AVAILABLE,
  });
  assert.deepEqual(toBookChoice(pick(['RUT'], 'RUT 2-3'), AVAILABLE, CHAPTERS), {
    scope: 'portions',
    text: 'RUT 2-3',
  });
  assert.equal(toBookChoice(pick([]), AVAILABLE, CHAPTERS), undefined);
});

test('books with no chapters to choose from (PTXprint 0 or 999): whole book, stored as 1-999', () => {
  // FRT (0) and XXA as listConfigs gives it (999) or as toChapterCounts passes it on (0)
  const available = ['FRT', 'RUT', 'XXA'];
  for (const chapters of [
    { FRT: 0, RUT: 4, XXA: 999 },
    { FRT: 0, RUT: 4, XXA: 0 },
  ]) {
    for (const book of ['FRT', 'XXA']) {
      assert.equal(hasNoChapters(book, chapters), true, book);
      assert.deepEqual(toTypeset(pick([book]), available), { books: [book] });
      assert.deepEqual(toBookChoice(pick([book]), available, chapters), {
        scope: 'single',
        book,
        chapterFrom: 1,
        chapterTo: 999,
      });
    }
    assert.equal(hasNoChapters('RUT', chapters), false);
  }
  assert.equal(hasNoChapters('RUT', {}), false, 'unknown is not "no chapters"');
});

test('samePicker tells a real change from none', () => {
  assert.equal(samePicker(pick(['RUT']), pick(['RUT'])), true);
  assert.equal(samePicker(pick(['RUT']), pick(['RUT'], 'RUT 2')), false);
  assert.equal(samePicker(pick(['RUT'], 'RUT 2-3'), pick(['RUT'], 'RUT 2-3')), true);
  assert.equal(samePicker(pick(['RUT']), pick(['MRK'])), false);
  assert.equal(samePicker(pick(['RUT']), pick(['RUT', 'MRK'])), false);
});

test('the backend checks what the web view sends', () => {
  assert.deepEqual(
    cleanBookChoice({ scope: 'single', book: 'rut', chapterFrom: 2, chapterTo: 3 }),
    { scope: 'single', book: 'RUT', chapterFrom: 2, chapterTo: 3 },
  );
  assert.equal(
    cleanBookChoice({ scope: 'single', book: 'RUT', chapterFrom: 3, chapterTo: 2 }),
    undefined,
  );
  assert.equal(
    cleanBookChoice({ scope: 'single', book: 'Ruth', chapterFrom: 1, chapterTo: 2 }),
    undefined,
  );
  assert.deepEqual(cleanBookChoice({ scope: 'multiple', books: ['MAT', 'mrk', 'MAT'] }), {
    scope: 'multiple',
    books: ['MAT', 'MRK'],
  });
  assert.equal(cleanBookChoice({ scope: 'multiple', books: ['MAT', '../x'] }), undefined);
  assert.equal(cleanBookChoice({ scope: 'module' }), undefined);
  assert.equal(cleanBookChoice(undefined), undefined);

  assert.deepEqual(cleanChapters({ from: 2, to: 3 }, ['RUT']), { from: 2, to: 3 });
  assert.equal(cleanChapters({ from: 2, to: 3 }, ['RUT', 'MAT']), undefined, 'one book only');
  assert.equal(cleanChapters({ from: 3, to: 2 }, ['RUT']), undefined);
  assert.equal(cleanChapters({ from: 1.5, to: 2 }, ['RUT']), undefined);
  assert.equal(cleanChapters('2-3', ['RUT']), undefined);
});

test('a change to What to export flags the configuration; back where it started clears the flag', () => {
  const start = pick(['RUT']);
  const ruth23 = pick(['RUT'], 'RUT 2-3');
  const font = { changes: {}, fontFamily: 'Charis SIL' };
  const changed = withPickerChange(font, start, ruth23);
  assert.deepEqual(changed, { ...font, bookChoice: true, pickerStart: start });
  // A further change keeps where the change started, not the step before
  const changedAgain = withPickerChange(changed, ruth23, pick(['MRK']));
  assert.deepEqual(changedAgain.pickerStart, start);
  assert.equal(changedAgain.bookChoice, true);
  // Back to the start: no change to What to export, other changes kept
  assert.deepEqual(withPickerChange(changedAgain, pick(['MRK']), pick(['RUT'])), font);
  assert.deepEqual(withPickerChange(undefined, ruth23, start), {
    changes: {},
    bookChoice: true,
    pickerStart: ruth23,
  });
  assert.deepEqual(withPickerChange(undefined, start, start), { changes: {} }, 'not a change');
  // Typing the Range out again is back at the start too
  assert.deepEqual(withPickerChange(changed, ruth23, start), font);
  // A draft from before pickerStart was kept: this change's start is where it began
  assert.deepEqual(withPickerChange({ changes: {}, bookChoice: true }, start, ruth23), {
    changes: {},
    bookChoice: true,
    pickerStart: start,
  });
});

test('a configuration is unflagged when another configuration takes What to export back to its start', () => {
  const ruth = pick(['RUT']);
  const mark = pick(['MRK']);
  const font = { changes: {}, fontFamily: 'Charis SIL' };
  // A changes RUT → MRK; then, with B chosen, the shared picker goes MRK → RUT
  const a = withPickerChange(font, ruth, mark);
  const b = withPickerChange(undefined, mark, ruth);
  assert.deepEqual(withPickerNow(a, ruth), font, 'A is back at its start: only the font is left');
  assert.deepEqual(withPickerNow(b, ruth), b, 'B is still changed');
  assert.deepEqual(withPickerNow(a, mark), a, 'away from the start A stays flagged');
  const onlyPicker = withPickerChange(undefined, ruth, mark);
  const unflagged = withPickerNow(onlyPicker, ruth);
  assert.deepEqual(unflagged, { changes: {} });
  assert.equal(hasChanges(unflagged), false, 'no "Changes not saved", Save not enabled by it');
  assert.equal(hasChanges(withPickerNow(onlyPicker, mark)), true);
  // Save sends no book choice for A once the picker is back at its start
  const choice = { scope: 'multiple', books: ['RUT'] };
  const request = (draft) =>
    buildSaveRequest({ projectId: 'p', config: 'A', saveAs: 'A', draft, bookChoice: choice });
  assert.equal(request(withPickerNow(a, ruth)).bookChoice, undefined);
  assert.deepEqual(request(withPickerNow(a, mark)).bookChoice, choice);
  // Nothing to derive: no draft, no flag, or a draft from before pickerStart was kept
  assert.equal(withPickerNow(undefined, ruth), undefined);
  assert.deepEqual(withPickerNow(font, ruth), font);
  const legacy = { changes: {}, bookChoice: true };
  assert.deepEqual(withPickerNow(legacy, ruth), legacy);
});

test("Save can't store What to export without a book of the project", () => {
  assert.equal(bookChoiceProblem(pick(['RUT'], 'RUT 2-3'), AVAILABLE), undefined);
  assert.equal(bookChoiceProblem(pick(['MAT', 'MRK']), AVAILABLE), undefined);
  assert.deepEqual(bookChoiceProblem(pick([]), AVAILABLE), { kind: 'noBooks' });
  assert.deepEqual(bookChoiceProblem(pick(['EXO']), AVAILABLE), { kind: 'noBooks' });
});

test('a typed list of books and passages is checked: one line, trimmed, not empty, not too long', () => {
  assert.equal(cleanBookList('  RUT 2-3; MRK 1:3-5 '), 'RUT 2-3; MRK 1:3-5');
  assert.equal(cleanBookList(''), undefined);
  assert.equal(cleanBookList('   '), undefined);
  assert.equal(cleanBookList('RUT\n2'), undefined);
  assert.equal(cleanBookList(5), undefined);
  assert.equal(cleanBookList('x'.repeat(2001)), undefined);
  assert.deepEqual(cleanBookChoice({ scope: 'portions', text: ' RUT 2-3 ' }), {
    scope: 'portions',
    text: 'RUT 2-3',
  });
  assert.equal(cleanBookChoice({ scope: 'portions', text: '' }), undefined);
  assert.equal(cleanBookChoice({ scope: 'portions' }), undefined);
});
