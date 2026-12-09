// Unit tests for the messages (src/engine/message-model.ts) and the PDF's Contents list
// (src/engine/contents-model.ts). Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  callersProblem,
  failureView,
  INVALID_CALLERS_TEXT,
  mainClick,
  NO_BOOKS_ERROR,
  workPdfName,
} from '../src/engine/message-model.ts';
import { contentsEntries } from '../src/engine/contents-model.ts';

const en = JSON.parse(
  readFileSync(new URL('../contributions/localizedStrings.json', import.meta.url), 'utf8'),
).localizedStrings.en;
const str = (key) => en[`%ptxprintPt10_${key}%`];
const ctx = { typedList: false, pdfName: 'TestProj_Default_RUT_ptxp.pdf' };

test('PTXprint names the PDF project_configuration_books_ptxp.pdf (a book range as first-last)', () => {
  assert.equal(workPdfName('TestProj', 'Default', ['RUT']), 'TestProj_Default_RUT_ptxp.pdf');
  assert.equal(
    workPdfName('TestProj', 'Default', ['RUT', 'JON', 'MRK']),
    'TestProj_Default_RUT-MRK_ptxp.pdf',
  );
});

test('a stopped run says nothing', () => {
  assert.deepEqual(failureView({ error: 'x', cancelled: true }, ctx), { where: 'none' });
});

test('usfm: an alert titled "Failed to create: <pdf>" with the generated USFM text', () => {
  const v = failureView(
    { error: 'XeTeX stopped', kind: 'usfm', pdfName: 'TestProj_E2E_MRK_ptxp.pdf' },
    ctx,
  );
  assert.deepEqual(v, {
    where: 'alert',
    title: 'failed',
    body: 'usfm',
    raw: 'XeTeX stopped',
    pdfName: 'TestProj_E2E_MRK_ptxp.pdf',
  });
  assert.equal(
    str('failed_usfm'),
    'Failed due to an error in the generated USFM file.\nRun the Basic Checks in Paratext and try again.',
  );
  assert.equal(
    str('failed_title').replace('{name}', 'TestProj_E2E_MRK_ptxp.pdf'),
    'Failed to create: TestProj_E2E_MRK_ptxp.pdf',
  );
});

test('typesetting and engine failures are alerts with the bridge sentence; the name falls back', () => {
  for (const kind of ['typesetting', 'engine', undefined]) {
    const v = failureView({ error: 'PTXprint could not make the PDF.', kind }, ctx);
    assert.equal(v.where, 'alert');
    assert.equal(v.body, 'raw');
    assert.equal(v.pdfName, ctx.pdfName);
  }
});

test('font: the status line with the bridge sentence (it says what to install or choose)', () => {
  assert.deepEqual(failureView({ error: 'The font X is not installed.', kind: 'font' }, ctx), {
    where: 'status',
    message: 'raw',
    raw: 'The font X is not installed.',
  });
});

test('input: no books is the status "No books to print."; a typed list is the Invalid list alert', () => {
  assert.deepEqual(failureView({ error: NO_BOOKS_ERROR, kind: 'input' }, ctx), {
    where: 'status',
    message: 'noBooks',
  });
  assert.deepEqual(
    failureView({ error: 'RUT only has 4 chapters', kind: 'input' }, { ...ctx, typedList: true }),
    {
      where: 'alert',
      title: 'range',
      body: 'range',
      raw: 'RUT only has 4 chapters',
    },
  );
  assert.deepEqual(failureView({ error: 'Not a configuration.', kind: 'input' }, ctx), {
    where: 'status',
    message: 'raw',
    raw: 'Not a configuration.',
  });
});

test('every message of the design is in the strings, word for word', () => {
  assert.equal(str('noBooks'), 'No books to print.');
  assert.equal(
    str('noBooks_fix'),
    'In What to export, at the top, choose a book in Book(s), or choose Several books… and pick books. Then click Create PDF again.',
  );
  assert.equal(str('busy'), 'Printing busy');
  assert.equal(
    str('busy_fix'),
    'Wait for the PDF that is being made to finish, then click Create PDF again.',
  );
  assert.equal(str('callers_title'), 'Paratext');
  assert.equal(str('message_close'), 'Close');
});

test('the callers message names Export or print › PDF, the project and all five characters', () => {
  const text = str('callers_message')
    .replace('{project}', 'SEP')
    .replace('{characters}', INVALID_CALLERS_TEXT);
  assert.ok(
    text.startsWith(
      'The SEP project uses one or more characters in the footnote or cross reference callers that are not supported by Export or print › PDF.',
    ),
  );
  assert.ok(text.includes('The following characters are not supported:  ~ ^ \\ { }'));
  assert.ok(text.endsWith('Project > Project settings > Language settings.'));
  assert.equal(INVALID_CALLERS_TEXT, ' ~ ^ \\ { }');
});

test('callersProblem: only an ok check that found something', () => {
  assert.equal(callersProblem({ ok: true, bad: true }), true);
  assert.equal(callersProblem({ ok: true, bad: false }), false);
  assert.equal(callersProblem({ ok: false }), false);
});

test('a click while a PDF is made says busy; then callers, then no books, else it runs', () => {
  assert.equal(mainClick({ isRunning: true, callersBad: true, noBooks: true }), 'busy');
  assert.equal(mainClick({ isRunning: false, callersBad: true, noBooks: true }), 'callers');
  assert.equal(mainClick({ isRunning: false, callersBad: false, noBooks: true }), 'noBooks');
  assert.equal(mainClick({ isRunning: false, callersBad: false, noBooks: true, noFont: true }), 'noBooks');
  assert.equal(mainClick({ isRunning: false, callersBad: false, noBooks: false, noFont: true }), 'noFont');
  assert.equal(mainClick({ isRunning: false, callersBad: false, noBooks: false }), 'run');
});

test('contents: bookmarks flattened, books at depth 0, chapters at 1; unusable ones dropped', () => {
  const nodes = [
    {
      title: ' Ruth ',
      page: 1,
      items: [
        { title: 'Ruth 2', page: 1 },
        { title: 'Ruth 3', page: 3 },
        { title: 'Ruth 4', page: 99 },
        { title: '', page: 2 },
        { title: 'Ruth 5' },
      ],
    },
    { title: 'Jonah', page: 6 },
  ];
  assert.deepEqual(contentsEntries(nodes, 8), [
    { title: 'Ruth', page: 1, depth: 0 },
    { title: 'Ruth 2', page: 1, depth: 1 },
    { title: 'Ruth 3', page: 3, depth: 1 },
    { title: 'Jonah', page: 6, depth: 0 },
  ]);
  assert.deepEqual(contentsEntries([], 8), []);
});
