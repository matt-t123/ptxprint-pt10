// Unit tests for Publications, Help and PTXprint's action buttons (src/panels/actions/actions-model.ts),
// and for the words their panels use. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addPublication,
  bookCodesIn,
  booksProblem,
  currentBooks,
  draftRequest,
  duplicatePublication,
  HELP_URL,
  HYPHEN_CHECK_NAMES,
  HYPHEN_NUMBER_NAMES,
  HYPHEN_NUMBERS,
  hyphenNumberProblem,
  hyphenRequest,
  hyphenStart,
  IMPORT_CATEGORIES,
  IMPORT_MAIN,
  IMPORT_OTHER,
  importCategories,
  importedChanges,
  isSelected,
  MAGIC_ADJUST,
  MAGIC_WHICH,
  mergedVars,
  pidProblem,
  printedSummary,
  printPlan,
  publicationIds,
  publicationRows,
  publicationStatus,
  publicationsOf,
  publicationDefault,
  publishableKeys,
  syllableBreaking,
  SYLLABLE_KEYS,
  removePublication,
  renamePublication,
  setPublicationValue,
  tickAll,
  uniquePid,
  varValue,
} from '../src/panels/actions/actions-model.ts';
import { checkEngineRequest, ENGINE_COMMANDS } from '../src/engine/engine-commands.ts';
import { settingsByKey, toViewsSchema } from '../src/engine/views-model.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const BOOKS = new Set(['GEN', 'RUT', 'JON', 'MAT', 'MRK', 'LUK', 'JHN', '1CO', 'XXA']);
const isBook = (code) => BOOKS.has(code);

const SAVED = {
  'publication.Ruth/__books': 'RUT',
  'publication.Ruth/__select': 'True',
  'publication.Ruth/maintitle': 'Ruth alone',
  'publication.Jonah and Ruth/__books': 'RUT JON',
  'publication.Jonah and Ruth/__select': 'false',
  'publication.A/B/__books': 'MAT',
  'vars/maintitle': 'The Bible',
  'vars/subtitle': 'Selections',
  'vars/version': '2nd',
  'vars.publishable/version': 'True',
  'vars.publishable/notes': 'False',
  'paper/columns': 'True',
};

test('publications: read from the saved configuration, or from the unsaved changes when there are any', () => {
  const pubs = publicationsOf(SAVED, undefined);
  assert.deepEqual(publicationIds(pubs), ['A/B', 'Jonah and Ruth', 'Ruth']);
  assert.deepEqual(pubs.Ruth, { __books: 'RUT', __select: 'True', maintitle: 'Ruth alone' });
  assert.deepEqual(pubs['A/B'], { __books: 'MAT' }, 'a name with a slash keeps it');
  assert.equal(isSelected(pubs.Ruth), true, 'PTXprint reads True and true alike');
  assert.equal(isSelected(pubs['Jonah and Ruth']), false);
  assert.equal(isSelected(undefined), false);
  const unsaved = { publications: { New: { __books: 'GEN', __select: 'true', bad: 3 } } };
  assert.deepEqual(publicationsOf(SAVED, unsaved), { New: { __books: 'GEN', __select: 'true' } });
  assert.deepEqual(publicationsOf(SAVED, { publications: {} }), {}, 'all deleted stays deleted');
  assert.deepEqual(publicationsOf(undefined, { publications: [1] }), {}, 'not an object: saved');
});

test('publishable keys: title and subtitle always, then the variables marked publishable', () => {
  assert.deepEqual(publishableKeys(SAVED), ['maintitle', 'subtitle', 'version']);
  assert.deepEqual(publishableKeys(undefined), ['maintitle', 'subtitle']);
  assert.equal(varValue('maintitle', SAVED, undefined), 'The Bible');
  assert.equal(varValue('maintitle', SAVED, { vars: { maintitle: 'Unsaved' } }), 'Unsaved');
  assert.equal(varValue('maintitle', SAVED, { vars: { maintitle: '' } }), '', 'emptied is kept');
  assert.equal(varValue('nothing', SAVED, undefined), '');
  assert.deepEqual(
    publicationRows(
      { __books: 'RUT', subtitle: 'Own', extra: 'x' },
      ['maintitle', 'subtitle'],
      (k) => varValue(k, SAVED, undefined),
    ),
    [
      { key: 'maintitle', value: 'The Bible' },
      { key: 'subtitle', value: 'Own' },
      { key: 'extra', value: 'x' },
    ],
    'publishable keys first (own value, else the variable), then its other values; never __ keys',
  );
});

test('Add: named after the title (else "New publication"), unique, ticked, filled in from the configuration', () => {
  const pubs = publicationsOf(SAVED, undefined);
  assert.equal(uniquePid(pubs, 'Ruth'), 'Ruth (2)');
  assert.equal(uniquePid({ ...pubs, 'Ruth (2)': {} }, 'Ruth'), 'Ruth (3)');
  assert.equal(uniquePid(pubs, 'Other'), 'Other');
  const added = addPublication(pubs, {
    title: '  Ruth ',
    books: 'RUT 2-3',
    vars: { maintitle: 'Ruth', subtitle: '' },
    newName: 'New publication',
  });
  assert.equal(added.pid, 'Ruth (2)');
  assert.deepEqual(added.pubs['Ruth (2)'], {
    __books: 'RUT 2-3',
    __select: 'true',
    maintitle: 'Ruth',
    subtitle: '',
  });
  assert.equal(
    addPublication(pubs, { title: ' ', books: '', vars: {}, newName: 'New publication' }).pid,
    'New publication',
  );
  assert.deepEqual(Object.keys(pubs).length, 3, 'the original is not changed');
});

test('the books What to export chose, as PTXprint writes them for a publication', () => {
  assert.equal(currentBooks(undefined), '');
  assert.equal(currentBooks({ books: [] }), '');
  assert.equal(currentBooks({ books: ['RUT', 'JON'] }), 'RUT JON');
  assert.equal(currentBooks({ books: ['RUT'] }), 'RUT');
  assert.equal(currentBooks({ books: ['RUT'], chapters: { from: 2, to: 3 } }), 'RUT 2-3');
  assert.equal(currentBooks({ books: ['RUT'], chapters: { from: 2, to: 2 } }), 'RUT 2');
});

test('Duplicate, Delete, rename, tick: new objects, the others kept', () => {
  const pubs = publicationsOf(SAVED, undefined);
  const dup = duplicatePublication(pubs, 'Ruth', (name) => `Copy of ${name}`);
  assert.equal(dup.pid, 'Copy of Ruth');
  assert.deepEqual(dup.pubs['Copy of Ruth'], pubs.Ruth);
  assert.notEqual(dup.pubs['Copy of Ruth'], pubs.Ruth, 'a copy, not the same object');
  assert.equal(
    duplicatePublication(dup.pubs, 'Ruth', (name) => `Copy of ${name}`).pid,
    'Copy of Ruth (2)',
  );
  assert.equal(duplicatePublication(pubs, 'Nope', String).pubs, pubs, 'unknown: unchanged');
  assert.deepEqual(publicationIds(removePublication(pubs, 'Ruth')), ['A/B', 'Jonah and Ruth']);
  assert.ok(pubs.Ruth, 'the original keeps it');
  const renamed = renamePublication(pubs, 'Ruth', ' Ruth only ');
  assert.deepEqual(publicationIds(renamed), ['A/B', 'Jonah and Ruth', 'Ruth only']);
  assert.deepEqual(renamed['Ruth only'], pubs.Ruth);
  assert.equal(renamePublication(pubs, 'Ruth', 'Ruth'), pubs);
  assert.equal(renamePublication(pubs, 'Nope', 'X'), pubs);
  assert.equal(setPublicationValue(pubs, 'Ruth', '__books', 'RUT JON').Ruth.__books, 'RUT JON');
  assert.equal(setPublicationValue(pubs, 'Nope', '__books', 'X'), pubs);
  // The Print column's header: all ticked, or (when all already are) none
  const all = tickAll(pubs);
  assert.ok(publicationIds(all).every((p) => isSelected(all[p])));
  const none = tickAll(all);
  assert.ok(publicationIds(none).every((p) => !isSelected(none[p])));
  assert.deepEqual(tickAll({}), {});
});

test('publication names: not empty, no brackets or line breaks, at most 100 characters, not taken (any case)', () => {
  const pubs = publicationsOf(SAVED, undefined);
  assert.equal(pidProblem(pubs, '  '), 'empty');
  assert.equal(pidProblem(pubs, 'a[b]'), 'characters');
  assert.equal(pidProblem(pubs, 'x'.repeat(101)), 'characters');
  assert.equal(pidProblem(pubs, 'RUTH'), 'exists');
  assert.equal(pidProblem(pubs, 'ruth', 'Ruth'), undefined, 'its own name in another case');
  assert.equal(pidProblem(pubs, 'Jonah and Ruth', 'Ruth'), 'exists');
  assert.equal(pidProblem(pubs, 'Ruth (large print)'), undefined);
});

test('books: the codes named; empty, a module or an unknown code is said, as PTXprint does', () => {
  assert.deepEqual(bookCodesIn('RUT JON'), ['RUT', 'JON']);
  assert.deepEqual(bookCodesIn('MAT-JHN'), ['MAT', 'JHN']);
  assert.deepEqual(bookCodesIn('MAT 5:3-7:29'), ['MAT']);
  assert.deepEqual(bookCodesIn('rut 2-3, 1co'), ['RUT', '1CO']);
  assert.deepEqual(bookCodesIn('100 200'), [], 'numbers are not books');
  assert.deepEqual(booksProblem('  ', isBook), { kind: 'empty' });
  assert.deepEqual(booksProblem('C:\\x\\module.sfm', isBook), { kind: 'module' });
  assert.deepEqual(booksProblem('modules/intro.sfm', isBook), { kind: 'module' });
  assert.deepEqual(booksProblem('RUT XYZ', isBook), { kind: 'unknown', codes: ['XYZ'] });
  assert.deepEqual(booksProblem('Ruth', isBook), { kind: 'unknown', codes: ['Ruth'] });
  assert.equal(booksProblem('RUT JON', isBook), undefined);
  assert.equal(booksProblem('MAT 5:3-7:29', isBook), undefined);
});

test('status and Print selected: ticked ones with books are printed, in order; the others are skipped', () => {
  const pubs = {
    Zeta: { __books: 'JON', __select: 'true' },
    Alpha: { __books: 'RUT', __select: 'true' },
    Empty: { __books: '', __select: 'true' },
    Off: { __books: 'XYZ', __select: 'false' },
  };
  assert.deepEqual(publicationStatus(pubs, isBook), { total: 4, chosen: 3, invalid: 2 });
  const plan = printPlan(pubs, isBook);
  assert.deepEqual(plan.print, ['Alpha', 'Zeta'], 'sorted, as the list shows them');
  assert.deepEqual(plan.skipped, [{ pid: 'Empty', problem: { kind: 'empty' } }]);
  assert.deepEqual(printPlan({}, isBook), { print: [], skipped: [] });
  assert.equal(
    printedSummary([
      { pid: 'Ruth', file: 'TestProj_Ruth_2026-12-03_1601.pdf' },
      { pid: 'Jonah', file: 'TestProj_Jonah_2026-12-03_1602.pdf' },
    ]),
    'Ruth: TestProj_Ruth_2026-12-03_1601.pdf; Jonah: TestProj_Jonah_2026-12-03_1602.pdf',
  );
});

test('engine requests carry the configuration, its unsaved settings, the font and the extras, as Create PDF', () => {
  assert.deepEqual(draftRequest({ config: 'Default', settings: {} }), {
    config: 'Default',
    settings: {},
  });
  assert.deepEqual(
    draftRequest({
      config: 'Large',
      settings: { 'paper/columns': 'False' },
      fontFamily: 'Charis SIL',
      extras: { vars: { maintitle: 'X' } },
    }),
    {
      config: 'Large',
      settings: { 'paper/columns': 'False' },
      overrides: { fontFamily: 'Charis SIL' },
      extras: { vars: { maintitle: 'X' } },
    },
  );
  assert.equal('extras' in draftRequest({ config: 'D', settings: {}, extras: {} }), false);
});

test('magic adjust: one button per PTXprint setting the dialog shows', () => {
  const byKey = settingsByKey(toViewsSchema(JSON.parse(read('../src/ptxprint-views.json'))));
  assert.deepEqual(MAGIC_WHICH, ['spacing', 'top', 'bottom']);
  assert.equal(byKey.get(MAGIC_ADJUST.spacing.key)?.id, 's_linespacing');
  assert.equal(byKey.get(MAGIC_ADJUST.top.key)?.id, 's_topmargin');
  assert.equal(byKey.get(MAGIC_ADJUST.bottom.key)?.id, 's_bottommargin');
  // Find missing characters fills these two
  assert.equal(byKey.get('paragraph/missingchars')?.id, 't_missingChars');
  assert.equal(byKey.get('paragraph/ifusefallback')?.id, 'c_useFallbackFont');
});

test('Import settings: Everything alone, else the ticked ones with the Other box; the bridge offers the same', () => {
  assert.deepEqual(importCategories(['c_impLayout', 'c_impEverything', 'c_oth_Body']), [
    'c_impEverything',
  ]);
  assert.deepEqual(importCategories(['c_impFontsScript', 'c_impLayout']), [
    'c_impLayout',
    'c_impFontsScript',
  ]);
  assert.deepEqual(importCategories(['c_oth_Finish', 'c_impLayout', 'c_oth_Body']), [
    'c_impLayout',
    'c_impOther',
    'c_oth_Body',
    'c_oth_Finish',
  ]);
  assert.deepEqual(importCategories([]), []);
  assert.deepEqual(IMPORT_CATEGORIES, [...IMPORT_MAIN, ...IMPORT_OTHER]);
  // Categories that bring in files are not offered (the copy keeps them to itself)
  for (const c of [
    'c_impPictures',
    'c_impStyles',
    'c_oth_Cover',
    'c_oth_FrontMatter',
    'c_oth_customScript',
  ])
    assert.ok(!IMPORT_CATEGORIES.includes(c), c);
  const bridge = read('../engine/bridge/cmd_actions.py');
  const listed = (bridge.match(/IMPORT_CATEGORIES = \(([^)]*)\)/) ?? ['', ''])[1];
  const offered = [...listed.matchAll(/"(c_\w+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(offered, [...IMPORT_CATEGORIES, 'c_impOther'].sort());
});

test('an import gives back settings, the font and variables as unsaved changes; anything else is dropped', () => {
  assert.deepEqual(
    importedChanges({
      settings: { 'paper/columns': 'True', bad: 4 },
      fontFamily: ' Charis SIL ',
      vars: { maintitle: 'Ruth' },
      skipped: ['x/y', 3],
    }),
    {
      settings: { 'paper/columns': 'True' },
      fontFamily: 'Charis SIL',
      vars: { maintitle: 'Ruth' },
      skipped: ['x/y', '3'],
    },
  );
  assert.deepEqual(importedChanges({ fontFamily: '', settings: [1] }), {
    settings: {},
    vars: {},
    skipped: [],
  });
  assert.deepEqual(mergedVars({ vars: { a: '1', b: '2' } }, { b: '3', c: '4' }), {
    a: '1',
    b: '3',
    c: '4',
  });
  assert.deepEqual(mergedVars(undefined, { c: '4' }), { c: '4' });
});

test("Create list…: the dialog's check boxes as the configuration has them, its numbers checked as the bridge does", () => {
  assert.deepEqual(hyphenStart(undefined), {
    limitBooks: false,
    approvedOnly: true,
    syllables: false,
    minAffix: '3',
    minWord: '7',
    minBlock: '9',
  });
  const saved = hyphenStart({
    'paragraph/ifhyphlimitbks': 'True',
    'paragraph/ifhyphapproved': 'False',
    'paragraph/ifsylhyphens': 'true',
  });
  assert.deepEqual([saved.limitBooks, saved.approvedOnly, saved.syllables], [true, false, true]);
  assert.equal(hyphenNumberProblem(saved), undefined);
  assert.deepEqual(hyphenNumberProblem({ ...saved, minWord: '2' }), {
    name: 'minWord',
    min: 3,
    max: 50,
  });
  assert.deepEqual(hyphenNumberProblem({ ...saved, minAffix: '1.5' })?.name, 'minAffix');
  assert.deepEqual(hyphenNumberProblem({ ...saved, minBlock: '' })?.name, 'minBlock');
  assert.deepEqual(hyphenRequest({ ...saved, minWord: ' 12 ' }), {
    limitBooks: true,
    approvedOnly: false,
    syllables: true,
    minAffix: 3,
    minWord: 12,
    minBlock: 9,
  });
  // The bridge's ranges are the same (cmd_actions.py HYPHEN_NUMBERS)
  const bridge = read('../engine/bridge/cmd_actions.py');
  for (const name of HYPHEN_NUMBER_NAMES) {
    const m = bridge.match(new RegExp(`"${name}": \\((\\d+), (\\d+), (\\d+)\\)`));
    const { start, min, max } = HYPHEN_NUMBERS[name];
    assert.deepEqual(m?.slice(1).map(Number), [start, min, max], name);
  }
  for (const name of HYPHEN_CHECK_NAMES) assert.ok(bridge.includes(`"${name}": "c_`), name);
});

test("the area's engine commands are allow-listed as the bridge has them; only Create list… writes", () => {
  const bridge = read('../engine/bridge/cmd_actions.py');
  const listed = (bridge.match(/^COMMANDS = \{([^}]*)\}/m) ?? ['', ''])[1];
  const names = [...listed.matchAll(/"(\w+)":/g)].map((m) => m[1]);
  assert.equal(names.length, 9);
  for (const name of names) assert.ok(ENGINE_COMMANDS[name], `${name} is allow-listed`);
  const writes = names.filter((name) => ENGINE_COMMANDS[name].access === 'write');
  assert.deepEqual(writes, ['hyphenList'], 'it writes into the project, one at a time with saves');
  // It makes the PDF again, so its limit covers the bridge's own typeset limit (main.ts honours it)
  const childMinutes = Number(
    read('../engine/bridge/ptx_bridge.py').match(/^CHILD_TIMEOUT = (\d+) \* 60/m)?.[1],
  );
  assert.ok(childMinutes >= 1);
  assert.ok(ENGINE_COMMANDS.createArchive.timeoutMs > childMinutes * 60 * 1000);
  const checked = checkEngineRequest({ projectId: 'P', command: 'tidyUp', workDir: 'C:\\x' });
  assert.equal(checked.ok, true);
  assert.equal('workDir' in checked.fields, false, 'never the work folder from the dialog');
});

test('the help link is the one address the bridge opens', () => {
  assert.equal(HELP_URL, 'https://software.sil.org/ptxprint/');
  assert.ok(read('../engine/bridge/cmd_actions.py').includes(`HELP_URL = "${HELP_URL}"`));
});

test('every word the actions panels use is in localizedStrings.json', () => {
  const en = JSON.parse(read('../contributions/localizedStrings.json')).localizedStrings.en;
  const sources = [
    '../src/panels/actions/action-panels.tsx',
    '../src/panels/help/help-panel.tsx',
    '../src/panels/publications/publications-panel.tsx',
    '../src/ptxprint.web-view.tsx',
  ].map(read);
  const keys = new Set(
    sources.flatMap((s) => [...s.matchAll(/\bt\('(act_[A-Za-z0-9_]+)'\)/g)].map((m) => m[1])),
  );
  // Keys made from a name: magic adjust, import categories, Create list…'s options
  MAGIC_WHICH.forEach((w) => keys.add(`act_magic_${w}`).add(`act_magic_${w}_tip`));
  IMPORT_CATEGORIES.forEach((c) => keys.add(`act_imp_${c}`).add(`act_imp_${c}_tip`));
  [...HYPHEN_CHECK_NAMES, ...HYPHEN_NUMBER_NAMES].forEach((n) =>
    keys.add(`act_hyph_${n}`).add(`act_hyph_${n}_tip`),
  );
  assert.ok(keys.size > 100, `${keys.size} keys found`);
  const missing = [...keys].filter((k) => !(`%ptxprintPt10_${k}%` in en));
  assert.deepEqual(missing, []);
  // Sentence case and "…" on the buttons that open something here
  assert.equal(en['%ptxprintPt10_act_imp_open%'], 'Import settings…');
  assert.equal(en['%ptxprintPt10_act_hyph_create%'], 'Create list…');
  assert.equal(en['%ptxprintPt10_act_pub_delete%'], 'Delete…');
  assert.equal(en['%ptxprintPt10_act_help_archive%'], 'Create archive', 'starts at once: no "…"');
});

test('Print selected asks for no preview PDF; Stop reaches Create archive too (main.ts)', () => {
  const main = read('../src/main.ts');
  assert.match(main, /returnPdf: typeof request\.publication !== 'string'/);
  assert.match(main, /if \(includeActions\) runs\.cancelOthers\(projectId\)/);
  const help = read('../src/panels/help/help-panel.tsx');
  assert.match(help, /sendCommand\('ptxprintPt10\.cancel', projectId, true\)/);
  assert.match(help, /id="ptx-help-archive-stop"/);
  assert.match(help, /result\.cancelled/);
  assert.match(help, /result\.pdfError/);
  // A second click before the button re-renders starts nothing
  assert.match(read('../src/panels/actions/action-ui.tsx'), /if \(started\.current\) return;/);
});

test('leaving a tab, or the view level, is disabled while a panel action runs', () => {
  const view = read('../src/ptxprint.web-view.tsx');
  assert.match(view, /disabledExcept=\{actionWork \? activeTab\?\.id : undefined\}/);
  assert.match(view, /id="ptx-tabs-wait"/);
  assert.match(view, /levelDisabled=\{!!actionWork\}/);
  assert.match(read('../src/components/dialog/tab-strip.component.tsx'), /disabled=\{isOff\(id\)\}/);
});

test("a publication's pagecount row: with the cover spine, or when one has it; its start is the cover's pages", () => {
  const base = ['maintitle', 'subtitle'];
  assert.deepEqual(publishableKeys({ 'cover/includespine': 'True' }), [...base, 'pagecount']);
  assert.deepEqual(publishableKeys({ 'cover/includespine': 'False' }), base);
  assert.deepEqual(publishableKeys({}, { A: { __books: 'RUT', pagecount: '120' } }), [
    ...base,
    'pagecount',
  ]);
  assert.deepEqual(
    publishableKeys({ 'cover/includespine': 'true', 'vars.publishable/version': 'true' }),
    [...base, 'version', 'pagecount'],
  );
  assert.equal(publicationDefault('pagecount', { 'cover/totalpages': '96' }, undefined), '96');
  assert.equal(publicationDefault('pagecount', { 'cover/totalpages': '0' }, undefined), '');
  assert.equal(publicationDefault('pagecount', {}, undefined), '');
  assert.equal(publicationDefault('maintitle', SAVED, { vars: { maintitle: 'New' } }), 'New');
  assert.equal(publicationDefault('subtitle', SAVED, undefined), 'Selections');
  // Add copies it into the publication, as PTXprint's onPubAdd does
  const values = { 'cover/includespine': 'True', 'cover/totalpages': '40' };
  const vars = Object.fromEntries(
    publishableKeys(values).map((k) => [k, publicationDefault(k, values, undefined)]),
  );
  assert.equal(
    addPublication({}, { title: 'T', books: 'RUT', vars, newName: 'N' }).pubs.T.pagecount,
    '40',
  );
});

test('syllable-based hyphens are available only when syllable line breaking is on for the script', () => {
  assert.deepEqual([...SYLLABLE_KEYS], ['scripts/indic/syllables', 'scripts/mymr/syllables']);
  assert.equal(
    syllableBreaking(() => false),
    false,
  );
  assert.equal(
    syllableBreaking((k) => k === 'scripts/mymr/syllables'),
    true,
  );
  // The keys are settings the dialog has, with the script they need
  const by = settingsByKey(toViewsSchema(JSON.parse(read('../src/ptxprint-views.json'))));
  SYLLABLE_KEYS.forEach((k) => assert.equal(by.get(k)?.requires?.key, 'document/script', k));
});

test('Print selected asks before skipping invalid publications; Create list… keeps its ticks as unsaved changes', () => {
  const pubs = read('../src/panels/publications/publications-panel.tsx');
  assert.match(pubs, /id="ptx-pub-skip-confirm"/);
  assert.match(pubs, /if \(skipped && !confirmed\)/);
  const panels = read('../src/panels/actions/action-panels.tsx');
  assert.match(panels, /applyChanges\?\.\(\{ settings: ticks \}\)/);
  assert.match(panels, /id="ptx-hyph-syllables-why"/);
});
