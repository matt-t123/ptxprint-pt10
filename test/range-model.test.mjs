// Unit tests for the Range box (src/engine/range-model.ts) and the Select books dialog's
// button rules (src/engine/book-groups-model.ts). Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleanSeps,
  describeRangeError,
  dropdownOf,
  exportSummary,
  namesInMessage,
  parseRange,
  passageText,
  rangeAlertMessage,
  rangeLiveError,
  rangeText,
  readBookNames,
  resolveExport,
} from '../src/engine/range-model.ts';
import {
  booksInGroup,
  invertBooks,
  listedBooks,
  onlyGroup,
  toggleAll,
  toggleBook,
} from '../src/engine/book-groups-model.ts';

const en = JSON.parse(
  readFileSync(new URL('../contributions/localizedStrings.json', import.meta.url), 'utf8'),
).localizedStrings.en;
const t = (key) => en[`%ptxprintPt10_${key}%`] ?? `?${key}`;

// TestProj-like: a few books in canon order
const PRESENT = ['GEN', 'PSA', 'RUT', 'MAT', 'MRK', 'LUK', 'JHN', 'REV'];
const whole = (books) => ({ books, list: '' });
const resolve = (dropdown, text, current = whole(['MRK'])) =>
  resolveExport({ dropdown, text, present: PRESENT, current });
const okChoice = (dropdown, text, current) => {
  const r = resolve(dropdown, text, current);
  assert.equal(r.ok, true, `${dropdown} + "${text}" should read`);
  return r.choice;
};
const message = (dropdown, text) => {
  const r = resolve(dropdown, text);
  assert.equal(r.ok, false, `${dropdown} + "${text}" should not read`);
  return rangeAlertMessage(r.error, t);
};

test('book names, abbreviations and codes read alike, in any case', () => {
  assert.equal(readBookNames('ruth 2-3'), 'RUT 2-3');
  assert.equal(readBookNames('Mk 1-2'), 'MRK 1-2');
  assert.equal(readBookNames('1 John 2'), '1JN 2');
  assert.equal(readBookNames('1 Cor 13'), '1CO 13');
  assert.equal(readBookNames('Ps 23'), 'PSA 23');
  assert.equal(readBookNames('Matthew-Mark'), 'MAT-MRK');
  assert.equal(readBookNames('MRK 1:3-5'), 'MRK 1:3-5');
  assert.equal(readBookNames('Song of Songs 2'), 'SNG 2');
  assert.equal(readBookNames('Mark. 1'), 'MRK 1', 'a full stop after an abbreviation');
});

test('chapters and verses of the chosen book: 2-3, 1:3-5, 3', () => {
  assert.deepEqual(okChoice('RUT', '2-3'), { books: ['RUT'], list: 'RUT 2-3' });
  assert.deepEqual(okChoice('MRK', '1:3-5'), { books: ['MRK'], list: 'MRK 1:3-5' });
  assert.deepEqual(okChoice('MRK', '3'), { books: ['MRK'], list: 'MRK 3' });
  assert.deepEqual(okChoice('MRK', '2:1-12'), { books: ['MRK'], list: 'MRK 2:1-12' });
  assert.deepEqual(okChoice('MAT', '5:3-7:29'), { books: ['MAT'], list: 'MAT 5:3-7:29' });
  assert.deepEqual(okChoice('MRK', '1:3-end'), { books: ['MRK'], list: 'MRK 1:3-999' }, 'PTXprint has no END: the engine gets verse 999');
});

test('an empty Range is the whole of the chosen book(s)', () => {
  assert.deepEqual(okChoice('RUT', ''), whole(['RUT']));
  assert.deepEqual(okChoice('RUT', '   '), whole(['RUT']));
  assert.deepEqual(okChoice('all', ''), whole(PRESENT));
  assert.deepEqual(okChoice('several', '', whole(['MAT', 'MRK'])), whole(['MAT', 'MRK']));
});

test('a full list with names, abbreviations or codes switches Book(s)', () => {
  const two = okChoice('MRK', 'Mark 1:3-5, Ruth 2-3');
  assert.deepEqual(two, { books: ['RUT', 'MRK'], list: 'MRK 1:3-5; RUT 2-3' });
  assert.equal(dropdownOf(two, PRESENT), 'several');
  assert.deepEqual(okChoice('MRK', 'RUT 2-3; MRK 3'), {
    books: ['RUT', 'MRK'],
    list: 'RUT 2-3; MRK 3',
  });
  assert.deepEqual(okChoice('MRK', 'ruth 2-3'), { books: ['RUT'], list: 'RUT 2-3' });
  assert.deepEqual(okChoice('MRK', 'Mk 1-2'), { books: ['MRK'], list: 'MRK 1-2' });
  assert.deepEqual(okChoice('MRK', 'MRK 1:3-5'), { books: ['MRK'], list: 'MRK 1:3-5' });
  assert.deepEqual(okChoice('RUT', 'Mark 3'), { books: ['MRK'], list: 'MRK 3' }, 'names a book');
  assert.deepEqual(okChoice('MRK', 'Psalms 23; 100; 117'), {
    books: ['PSA'],
    list: 'PSA 23; PSA 100; PSA 117',
  });
});

test('book ranges (MAT-REV, Matthew-Mark) are whole books; All books when they cover the project', () => {
  const ntRange = okChoice('MRK', 'MAT-REV');
  assert.deepEqual(ntRange, whole(['MAT', 'MRK', 'LUK', 'JHN', 'REV']));
  assert.equal(dropdownOf(ntRange, PRESENT), 'several');
  assert.deepEqual(okChoice('MRK', 'Matthew-Mark'), whole(['MAT', 'MRK']));
  const everything = okChoice('MRK', 'GEN-REV');
  assert.deepEqual(everything, whole(PRESENT));
  assert.equal(dropdownOf(everything, PRESENT), 'all');
  // Books the project doesn't have are left out of a list
  assert.deepEqual(okChoice('MRK', 'Genesis, Exodus 3'), whole(['GEN']));
});

test('the dropdown and the Range box show a choice', () => {
  assert.equal(dropdownOf(whole(['RUT']), PRESENT), 'RUT');
  assert.equal(dropdownOf(whole(PRESENT), PRESENT), 'all');
  assert.equal(dropdownOf(whole(['RUT', 'MRK']), PRESENT), 'several');
  assert.equal(dropdownOf(whole([]), PRESENT), '');
  assert.equal(dropdownOf(whole(['RUT']), ['RUT']), 'RUT', 'one book project');
  assert.equal(rangeText({ books: ['RUT'], list: 'RUT 2-3' }), '2-3');
  assert.equal(rangeText({ books: ['MRK'], list: 'MRK 1:3-5' }), '1:3-5');
  assert.equal(rangeText({ books: ['RUT', 'MRK'], list: 'RUT 2-3; MRK 3' }), 'Ruth 2-3, Mark 3');
  assert.equal(rangeText(whole(['RUT'])), '');
});

test('summary: "Mark", "Ruth, Mark", "All books", "Mark 1:3-5", "Ruth 2-3"', () => {
  const labels = { allBooks: 'All books' };
  const sum = (c) => exportSummary(c, PRESENT, labels);
  assert.equal(sum(whole(['MRK'])), 'Mark');
  assert.equal(sum(whole(['RUT', 'MRK'])), 'Ruth, Mark');
  assert.equal(sum(whole(PRESENT)), 'All books');
  assert.equal(sum({ books: ['MRK'], list: 'MRK 1:3-5' }), 'Mark 1:3-5');
  assert.equal(sum({ books: ['RUT'], list: 'RUT 2-3' }), 'Ruth 2-3');
  assert.equal(sum({ books: ['RUT', 'MRK'], list: 'RUT 2-3; MRK 3' }), 'Ruth 2-3, Mark 3');
});

test('passages are written back in PTXprint list form', () => {
  const text = (typed) => parseRange(typed).items.map((p) => passageText(p)).join('; ');
  assert.equal(text('MRK 1:3-5'), 'MRK 1:3-5');
  assert.equal(text('RUT 2-3'), 'RUT 2-3');
  assert.equal(text('MAT 5:3-7:29'), 'MAT 5:3-7:29');
  assert.equal(text('JHN 2:1-12'), 'JHN 2:1-12');
  assert.equal(text('MRK 1-3:5'), 'MRK 1-3:5');
  assert.equal(text('MRK 4:7'), 'MRK 4:7');
  assert.equal(text('MRK'), 'MRK', 'a whole book');
  assert.equal(text('RUT MRK 2'), 'RUT; MRK 2', 'a bare book just before its references goes');
});

test('chapter-only text with All books or Several books says to choose one book', () => {
  for (const dropdown of ['all', 'several']) {
    const r = resolve(dropdown, '1-3');
    assert.equal(r.ok, false);
    assert.equal(
      rangeAlertMessage(r.error, t),
      "Cannot parse reference '1-3' (1-3)\n\nChoose one book from the list, or include the book name, for example Mark 1-3.",
    );
    assert.equal(
      rangeLiveError(r.error, t),
      "Cannot parse reference '1-3' (1-3) Choose one book from the list, or include the book name, for example Mark 1-3.",
    );
  }
  // With a book name it reads
  assert.equal(resolve('all', 'Mark 1-3').ok, true);
});

test('errors name the book and say how to fix it, as the design words them', () => {
  const help =
    'Use a book name or its 3-letter code (for example Mark or MRK), optionally followed by chapters and verses (for example Matthew 5:3-7:29).';
  const fix = 'Change the books and passages in What to export, then click Create PDF again.';
  const backwards = 'goes backwards. The start of a range must come before its end.';
  assert.equal(message('MRK', 'XYZ 1'), `Unknown book: XYZ\n\n${help}\n\n${fix}`);
  assert.equal(message('MRK', 'Mark 17'), `Mark only has 16 chapters\n\n${help}\n\n${fix}`);
  assert.equal(message('MRK', '17'), `Mark only has 16 chapters\n\n${help}\n\n${fix}`);
  assert.equal(
    message('MRK', '5-2'),
    `The range from Mark 5 to Mark 2 ${backwards}\n\n${help}\n\n${fix}`,
  );
  assert.equal(
    message('MRK', '3:5-2'),
    `The range from Mark 3:5 to Mark 3:2 ${backwards}\n\n${help}\n\n${fix}`,
  );
  assert.equal(
    message('MRK', 'Mark-Ruth'),
    `The range from Mark to Ruth ${backwards}\n\n${help}\n\n${fix}`,
  );
  assert.equal(message('MRK', '1:x'), `Cannot parse reference '1:x' (MRK 1:x)\n\n${help}\n\n${fix}`);
  assert.equal(
    message('MRK', 'Mark 1:x'),
    `Cannot parse reference '1:x' (MRK 1:x)\n\n${help}\n\n${fix}`,
  );
  assert.equal(
    message('MRK', 'XYZ-ABC'),
    `Unknown book: XYZ\nUnknown book: ABC\n\n${help}\n\n${fix}`,
  );
  // The live line gives the error and the fix at once, without the help
  const live = resolve('MRK', 'Mark 17');
  assert.equal(rangeLiveError(live.error, t), `Mark only has 16 chapters ${fix}`);
});

test("a list with none of the project's books is an error that says so", () => {
  const r = resolve('MRK', 'Exodus 3');
  assert.equal(r.ok, false);
  assert.equal(describeRangeError(r.error, t), 'Not in this project: Exodus.');
});

test('the Range knows when a list has verses (PTXprint then checks it too)', () => {
  assert.equal(resolve('MRK', '1:3-5').hasVerses, true);
  assert.equal(resolve('MRK', '2-3').hasVerses, false);
  assert.equal(resolve('MRK', 'Mark 1-3:5').hasVerses, true);
});

test("PTXprint's own messages show book names, not codes", () => {
  assert.equal(namesInMessage('MRK only has 16 chapters'), 'Mark only has 16 chapters');
  assert.equal(
    namesInMessage("Cannot parse reference '1:x' (MRK 1:x)"),
    "Cannot parse reference '1:x' (Mark 1:x)",
  );
  assert.equal(namesInMessage('The THE x'), 'The THE x', 'only real book codes change');
});

test('Select books: each button works on the books the project has', () => {
  const present = ['FRT', 'GEN', 'RUT', 'MAT', 'MRK', 'TOB', 'GLO'];
  assert.deepEqual(listedBooks(present), ['GEN', 'RUT', 'MAT', 'MRK', 'TOB', 'GLO'], 'no FRT');
  assert.deepEqual(booksInGroup('oldTestament', present), ['GEN', 'RUT']);
  assert.deepEqual(booksInGroup('newTestament', present), ['MAT', 'MRK']);
  assert.deepEqual(booksInGroup('deuterocanon', present), ['TOB']);
  assert.deepEqual(booksInGroup('extraMaterial', present), ['GLO']);
  assert.deepEqual(booksInGroup('deuterocanon', ['GEN', 'MAT']), [], 'disabled with a reason');
  // Old Testament and New Testament select ONLY that testament
  assert.deepEqual(onlyGroup('oldTestament', present), ['GEN', 'RUT']);
  assert.deepEqual(onlyGroup('newTestament', present), ['MAT', 'MRK']);
});

test('Select books: All books, Toggle books, Reset all and one book', () => {
  const present = ['GEN', 'RUT', 'MAT', 'MRK'];
  assert.deepEqual(toggleAll(['MAT'], present), present);
  assert.deepEqual(toggleAll(present, present), [], 'all on turns all off');
  assert.deepEqual(invertBooks(['RUT', 'MRK'], present), ['GEN', 'MAT']);
  assert.deepEqual(invertBooks([], present), present);
  assert.deepEqual(toggleBook(['MRK'], 'RUT', present), ['RUT', 'MRK'], 'Bible order');
  assert.deepEqual(toggleBook(['RUT', 'MRK'], 'RUT', present), ['MRK']);
});

test('numbered books and abbreviations: "Mark 1; 2 Jn" is Mark 1 and 2 John', () => {
  const pr = (text) => {
    const r = parseRange(text);
    assert.equal(r.error, undefined, `"${text}" should read`);
    return r.items.map((i) => passageText(i));
  };
  assert.deepEqual(pr('Mark 1; 2 Jn'), ['MRK 1', '2JN']);
  assert.deepEqual(pr('Mark 1, 2Jn'), ['MRK 1', '2JN']);
  assert.deepEqual(pr('1 Cor 13; 3 John'), ['1CO 13', '3JN']);
  assert.deepEqual(pr('2 Jn; 3 Jn 1'), ['2JN', '3JN 1']);
  assert.deepEqual(pr('1 Pet 2:1-5, 2 Pet 3'), ['1PE 2:1-5', '2PE 3']);
  assert.deepEqual(pr('Gn 1; Ex 2; Rt 1'), ['GEN 1', 'EXO 2', 'RUT 1']);
  assert.equal(readBookNames('Mark 1; 2 Jn'), 'MRK 1; 2JN');
});

test('chapter END is the last chapter; verse END is verse 999 for the engine, END on screen', () => {
  const r = resolve('MRK', '3-END');
  assert.equal(r.ok, true);
  assert.equal(r.choice.list, 'MRK 3-16', 'PTXprint reads no END: last chapter');
  assert.equal(okChoice('MRK', 'MRK 3-end').list, 'MRK 3-16');
  assert.equal(okChoice('MRK', '2:5-3:END').list, 'MRK 2:5-3:999');
  assert.equal(rangeText({ books: ['MRK'], list: 'MRK 1:3-999' }), '1:3-end');
  assert.equal(describeRangeError(resolve('MRK', 'MRK 99-END').error, t), 'Mark only has 16 chapters');
});

test("reversed ranges and chapters past the end give PTXprint's messages and the fix", () => {
  const backwards = 'goes backwards. The start of a range must come before its end.';
  const fix = 'Change the books and passages in What to export, then click Create PDF again.';
  const back = message('MRK', 'MRK 3-1');
  assert.ok(back.includes(`from Mark 3 to Mark 1 ${backwards}`) && back.endsWith(fix));
  const past = message('MRK', 'Mark 20');
  assert.ok(past.startsWith('Mark only has 16 chapters') && past.endsWith(fix));
  assert.ok(message('MRK', 'Mark 1; 2 Jn 1:5-1').includes('goes backwards'));
});

test('PTXprint also accepts chapter 0 and verse 0, so the client does too', () => {
  assert.equal(resolve('MRK', 'MRK 0').ok, true);
  assert.equal(resolve('MRK', 'MRK 1:0').ok, true);
});

// The project's own separators (Scripture Reference Settings) for typing and display
const DOT = cleanSeps('.', '-'); // Paratext's defaults
const COMMA = cleanSeps(',', '-');
const withSeps = (seps, dropdown, text, current = whole(['MRK'])) =>
  resolveExport({ dropdown, text, present: PRESENT, current, seps });

test('project separators: unusable values fall back to Paratext defaults', () => {
  assert.deepEqual(cleanSeps(undefined, undefined), { cv: '.', range: '-' });
  assert.deepEqual(cleanSeps('', ' '), { cv: '.', range: '-' });
  assert.deepEqual(cleanSeps(5, null), { cv: '.', range: '-' });
  assert.deepEqual(cleanSeps('a', '1'), { cv: '.', range: '-' }, 'letters and digits are not separators');
  assert.deepEqual(cleanSeps('-', '-'), { cv: '.', range: '-' }, 'both the same: defaults');
  assert.deepEqual(
    cleanSeps(',', '|-|–'),
    { cv: ',', range: '-', rangeAlts: ['-', '–'] },
    'the first | alternative is shown, all are kept for reading',
  );
  assert.deepEqual(cleanSeps('.|a|:', '-'), { cv: '.', range: '-', cvAlts: ['.', ':'] }, 'unusable alternatives drop out');
  assert.deepEqual(cleanSeps('.|-', '-'), { cv: '.', range: '-' }, 'an alternative shared by both: defaults');
});

test('project separators (default . and -): typed and shown with them, kept as : and - for PTXprint', () => {
  const ok = (dropdown, text) => {
    const r = withSeps(DOT, dropdown, text);
    assert.equal(r.ok, true, `${dropdown} + "${text}" should read`);
    return r.choice;
  };
  assert.deepEqual(ok('RUT', '2-3'), { books: ['RUT'], list: 'RUT 2-3' });
  assert.deepEqual(ok('MRK', '1.3-5'), { books: ['MRK'], list: 'MRK 1:3-5' });
  assert.deepEqual(ok('MAT', '5.3-7.29'), { books: ['MAT'], list: 'MAT 5:3-7:29' });
  assert.deepEqual(ok('MRK', '1.3-end'), { books: ['MRK'], list: 'MRK 1:3-999' });
  assert.equal(ok('all', 'Mark 1.3-5; Ruth 2-3').list, 'MRK 1:3-5; RUT 2-3');
  assert.equal(ok('MRK', 'Mark 2.1-12').list, 'MRK 2:1-12');
  // Shown with the project's separators, from PTXprint's list
  assert.equal(rangeText({ books: ['MRK'], list: 'MRK 1:3-5' }, undefined, DOT), '1.3-5');
  assert.equal(rangeText({ books: ['MAT'], list: 'MAT 5:3-7:29' }, undefined, DOT), '5.3-7.29');
  assert.equal(
    rangeText({ books: ['RUT', 'MRK'], list: 'RUT 2-3; MRK 1:3-5' }, undefined, DOT),
    'Ruth 2-3, Mark 1.3-5',
  );
  assert.equal(rangeText({ books: ['MRK'], list: 'MRK 1:3-999' }, undefined, DOT), '1.3-end');
  assert.equal(
    exportSummary({ books: ['MRK'], list: 'MRK 1:3-5' }, PRESENT, { allBooks: 'All books', seps: DOT }),
    'Mark 1.3-5',
  );
  assert.equal(passageText({ book: 'MRK', fc: 1, fv: 3, lc: 1, lv: 5 }), 'MRK 1:3-5', 'the engine form is unchanged');
  assert.equal(passageText({ book: 'MRK', fc: 1, fv: 3, lc: 1, lv: 5 }, true, DOT), 'MRK 1.3-5');
});

test('project separators: a "," between chapter and verse is not a list separator', () => {
  const r = withSeps(COMMA, 'MRK', '1,3-5');
  assert.deepEqual(r.choice, { books: ['MRK'], list: 'MRK 1:3-5' });
  const two = withSeps(COMMA, 'all', 'Ruth 2,1-4; Mark 3');
  assert.equal(two.choice.list, 'RUT 2:1-4; MRK 3');
  assert.equal(rangeText({ books: ['MRK'], list: 'MRK 1:3-5' }, undefined, COMMA), '1,3-5');
});

test('project separators: typing the wrong one gives the reference error, naming the project separators', () => {
  for (const [seps, text] of [
    [DOT, '1:3-5'],
    [COMMA, '1.3-5'],
  ]) {
    const r = withSeps(seps, 'MRK', text);
    assert.equal(r.ok, false, `"${text}" is wrong for ${seps.cv}`);
    assert.equal(r.error.kind, 'parse');
    const msg = rangeAlertMessage(r.error, t, seps);
    assert.ok(msg.startsWith(`Cannot parse reference '`), msg);
    assert.ok(msg.includes(`for example Matthew 5${seps.cv}3-7${seps.cv}29`), msg);
  }
  // Letters, doubled and trailing separators are bad input too
  for (const text of ['1..3', '1.', '.3', '1.3-', '1.3-5-7', '1.3.5', 'abc'])
    assert.equal(withSeps(DOT, 'MRK', text).ok, false, `"${text}" should not read`);
  assert.equal(withSeps(DOT, 'MRK', '99.1').error.kind, 'chapters');
  assert.equal(withSeps(DOT, 'MRK', '5.3-2').error.kind, 'backwards');
  const back = withSeps(DOT, 'MRK', '1.5-2');
  assert.equal(
    describeRangeError(back.error, t),
    'The range from Mark 1.5 to Mark 1.2 goes backwards. The start of a range must come before its end.',
  );
});

test('project separators: with "," between chapter and verse, lists use ";" and re-read', () => {
  const choice = { books: ['MRK'], list: 'MRK 1:3-5; MRK 2:1' };
  const shown = rangeText(choice, undefined, COMMA);
  assert.equal(shown, '1,3-5; 2,1');
  const again = withSeps(COMMA, 'MRK', shown);
  assert.equal(again.ok, true, shown);
  assert.equal(again.choice.list, 'MRK 1:3-5; MRK 2:1');
  const many = { books: ['RUT', 'MRK'], list: 'RUT 2:1; MRK 1:3-5' };
  const manyShown = rangeText(many, undefined, COMMA);
  assert.equal(manyShown, 'Ruth 2,1; Mark 1,3-5');
  assert.equal(withSeps(COMMA, 'all', manyShown).choice.list, 'RUT 2:1; MRK 1:3-5');
  assert.equal(withSeps(COMMA, 'MRK', 'Mark 1,3-5; 2,1').choice.list, 'MRK 1:3-5; MRK 2:1');
  assert.equal(
    exportSummary(choice, PRESENT, { allBooks: 'All books', seps: COMMA }),
    'Mark 1,3-5; Mark 2,1',
  );
  const bad = withSeps(COMMA, 'MRK', 'PSA 23, 100');
  assert.equal(bad.ok, false, 'a "," is not a list separator here');
  assert.equal(bad.error.kind, 'parse');
  const help = rangeAlertMessage(bad.error, t, COMMA);
  assert.ok(help.includes('for example Matthew 5,3-7,29'), help);
});

test('project separators: a book range uses the project range separator', () => {
  const EN = cleanSeps('.', '–');
  const r = withSeps(EN, 'MRK', 'Matthew–Revelation');
  assert.equal(r.ok, true);
  assert.deepEqual(r.choice, whole(['MAT', 'MRK', 'LUK', 'JHN', 'REV']));
  assert.deepEqual(withSeps(EN, 'RUT', 'MAT–MRK').choice, whole(['MAT', 'MRK']));
  assert.deepEqual(withSeps(EN, 'RUT', 'Matthew-Mark').choice, whole(['MAT', 'MRK']), 'a plain hyphen still reads');
});

test('project separators: any "|" alternative is read, the first is shown', () => {
  const ALT = cleanSeps('.|:', '-|–');
  assert.equal(ALT.cv, '.');
  assert.equal(ALT.range, '-');
  for (const text of ['1.3-5', '1:3-5', '1.3–5', '1:3–5'])
    assert.equal(withSeps(ALT, 'MRK', text).choice?.list, 'MRK 1:3-5', text);
  assert.equal(withSeps(ALT, 'all', 'Matthew–Mark').ok, true);
  assert.equal(rangeText({ books: ['MRK'], list: 'MRK 1:3-5' }, undefined, ALT), '1.3-5');
  assert.equal(withSeps(ALT, 'MRK', '1/3').ok, false, 'a separator not listed does not read');
  const commaAlt = cleanSeps('.|,', '-');
  assert.equal(withSeps(commaAlt, 'MRK', '1,3-5').choice?.list, 'MRK 1:3-5');
  assert.equal(rangeText({ books: ['RUT', 'MRK'], list: 'RUT 2:1; MRK 3' }, undefined, commaAlt), 'Ruth 2.1; Mark 3');
});

test('"end" is shown in lower case, as designed, and read in any case', () => {
  assert.equal(passageText({ book: 'MRK', fc: 1, fv: 3, lc: 1, lv: 999 }, false), 'MRK 1:3-end');
  assert.equal(passageText({ book: 'MRK', fc: 1, fv: 3, lc: 1, lv: 999 }), 'MRK 1:3-999', 'the engine still gets 999');
  assert.equal(rangeText({ books: ['MRK'], list: 'MRK 1:3-999' }), '1:3-end');
  assert.equal(withSeps(DOT, 'MRK', '1.3-END').choice.list, 'MRK 1:3-999');
  assert.equal(withSeps(DOT, 'MRK', '1.3-end').choice.list, 'MRK 1:3-999');
});
