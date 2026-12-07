// Unit tests for the files area: file edits and variables in the draft, which files
// show where, front matter templates, the registered panels and engine commands, and every string the
// panels use. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEngineRequest, ENGINE_COMMANDS } from '../src/engine/engine-commands.ts';
import { buildSaveRequest, buildTypesetRequest, withExtras } from '../src/engine/views-model.ts';
import {
  ADVANCED_FILES,
  addVarProblem,
  adjListName,
  baseText,
  editIsStale,
  fileEdits,
  fileUsed,
  FRONT_MATTER,
  shownText,
  startingBook,
  templateProblem,
  varEdits,
  varRows,
  VIEWER_FILES,
  viewerConfigName,
  viewerFileLevel,
  withFileText,
  withoutFileEdit,
  withoutVar,
  withScannedVars,
  withVar,
} from '../src/panels/files/files-model.ts';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const missing = { text: '', exists: false, editable: true, intro: '# header\n' };
const saved = { text: 'old\n', exists: true, editable: true };

test('files: an edit is kept until it is back to the saved text (or the starting text)', () => {
  assert.equal(baseText(saved), 'old\n');
  assert.equal(baseText(missing), '# header\n', 'a missing file starts from PTXprint’s text');
  let edits = withFileText({}, 'changes.txt', 'new\r\n', saved);
  assert.deepEqual(
    edits,
    { 'changes.txt': 'new\n' },
    'line breaks as PTXprint’s editor holds them',
  );
  assert.equal(shownText('changes.txt', saved, edits), 'new\n');
  assert.equal(shownText('ptxprint-mods.tex', missing, edits), '# header\n');
  assert.equal(withFileText(edits, 'changes.txt', 'old\n', saved), undefined, 'back: no edit');
  assert.equal(withFileText({}, 'x', '# header\n', missing), undefined, 'starting text: no edit');
  edits = withFileText(edits, 'ptxprint-mods.tex', '', missing);
  assert.deepEqual(Object.keys(edits).sort(), ['changes.txt', 'ptxprint-mods.tex']);
  assert.deepEqual(withoutFileEdit(edits, 'changes.txt'), { 'ptxprint-mods.tex': '' });
  assert.equal(withoutFileEdit({ a: 'x' }, 'a'), undefined);
  assert.deepEqual(fileEdits({ files: { a: 'x', b: 3 } }), { a: 'x' }, 'only texts');
  assert.deepEqual(fileEdits(undefined), {});
});

test('files: edits travel as extras with Create PDF and Save', () => {
  const draft = withExtras(undefined, 'files', withFileText({}, 'changes.txt', 'x', saved));
  assert.deepEqual(draft.extras, { files: { 'changes.txt': 'x' } });
  const typeset = buildTypesetRequest({ projectId: 'P', config: 'Default', books: ['RUT'], draft });
  assert.deepEqual(typeset.extras, { files: { 'changes.txt': 'x' } });
  const save = buildSaveRequest({ projectId: 'P', config: 'Default', saveAs: 'Default', draft });
  assert.deepEqual(save.extras, { files: { 'changes.txt': 'x' } });
});

test('files: which files, at which level, and whether PTXprint uses them', () => {
  assert.deepEqual(
    ADVANCED_FILES.map((f) => [f.name, f.level, f.editable]),
    [
      ['changes.txt', 5, true],
      ['PrintDraftChanges.txt', 5, false],
      ['ptxprint-mods.tex', 5, true],
      ['ptxprint-mods.sty', 6, true],
      ['custom.sty', 6, false],
      ['ptxprint-premods.tex', 6, true],
    ],
  );
  assert.equal(viewerConfigName('frontMatter', 'RUT'), FRONT_MATTER);
  assert.equal(viewerConfigName('adjList', 'RUT'), adjListName('RUT'));
  assert.equal(viewerConfigName('adjList', ''), undefined);
  assert.equal(viewerConfigName('finalSfm', 'RUT'), undefined, 'from the last run');
  assert.equal(viewerConfigName('custom.sty', 'RUT'), 'custom.sty');
  assert.deepEqual(VIEWER_FILES.slice(0, 5), ['frontMatter', 'adjList', 'finalSfm', 'tex', 'log']);
  assert.equal(viewerFileLevel('custom.sty'), 6);
  assert.equal(viewerFileLevel('finalSfm'), 5);
  const changes = ADVANCED_FILES[0];
  assert.equal(fileUsed(changes, {}, {}), false, 'PTXprint’s default: off');
  assert.equal(fileUsed(changes, {}, { 'project/usechangesfile': 'True' }), true);
  assert.equal(
    fileUsed(changes, { 'project/usechangesfile': 'False' }, { 'project/usechangesfile': 'True' }),
    false,
  );
});

test('variables: saved, changed, added and deleted, as the vars applier takes them', () => {
  const values = { 'vars/maintitle': 'Ruth', 'vars/subtitle': 'Story', 'paper/x': '1' };
  assert.deepEqual(varRows(values, {}), [
    { name: 'maintitle', value: 'Ruth', changed: false },
    { name: 'subtitle', value: 'Story', changed: false },
  ]);
  let edits = withVar(values, {}, 'maintitle', 'Naomi');
  edits = withVar(values, edits, 'extra', 'x');
  edits = withoutVar(values, edits, 'subtitle');
  assert.deepEqual(edits, { maintitle: 'Naomi', extra: 'x', subtitle: '' }, '"" deletes on Save');
  assert.deepEqual(varRows(values, edits), [
    { name: 'maintitle', value: 'Naomi', changed: true },
    { name: 'extra', value: 'x', changed: true },
  ]);
  assert.deepEqual(
    withoutVar(values, edits, 'extra'),
    { maintitle: 'Naomi', subtitle: '' },
    'a new one just goes',
  );
  assert.equal(
    withVar(values, { maintitle: 'Naomi' }, 'maintitle', 'Ruth'),
    undefined,
    'back: no change',
  );
  assert.deepEqual(varEdits({ vars: { a: 'x', b: 1 } }), { a: 'x' });
  const rows = varRows(values, {});
  assert.equal(addVarProblem(rows, '', 'x'), 'vars_needName');
  assert.equal(addVarProblem(rows, 'bad name', 'x'), 'vars_badName');
  assert.equal(addVarProblem(rows, 'maintitle', 'x'), 'vars_exists');
  assert.equal(addVarProblem(rows, 'my-var', ' '), 'vars_needValue');
  assert.equal(addVarProblem(rows, 'my-var', 'a\nb'), 'vars_tooLong');
  assert.equal(addVarProblem(rows, 'my_var-2', 'x'), undefined);
  // rescan: PTXprint's additions merged; a deleted one comes back
  assert.deepEqual(
    withScannedVars(values, { subtitle: '' }, { subtitle: '<Type Value Here>', 'bad name': 'x' }),
    { subtitle: '<Type Value Here>' },
  );
});

test('front matter: templates PTXprint disables, and the book in focus to start on', () => {
  const ctx = { hasFrt: false, diglot: false };
  assert.equal(templateProblem('basic', ctx), undefined);
  assert.equal(templateProblem('paratext', ctx), 'frt_noFrtBook');
  assert.equal(templateProblem('diglot', ctx), 'frt_notDiglot');
  assert.equal(templateProblem('paratext', { hasFrt: true, diglot: false }), undefined);
  const books = ['GEN', 'RUT', 'FRT'];
  assert.equal(
    startingBook({ 'project/bookscope': 'single', 'project/book': 'RUT' }, books),
    'RUT',
  );
  assert.equal(
    startingBook({ 'project/bookscope': 'multiple', 'project/booklist': 'RUT GEN' }, books),
    'RUT',
  );
  assert.equal(startingBook({}, ['FRT', 'GEN']), 'GEN', 'not FRT when there is another');
  assert.equal(
    startingBook({ 'project/book': 'XXX', 'project/bookscope': 'single' }, books),
    'GEN',
  );
});

test('files: panels registered, engine commands allowed (read only)', () => {
  const registry = read('src/panels/registry.ts');
  assert.match(registry, /tb_Viewer: \{ level: 5, component: ViewerPanel \}/);
  assert.match(registry, /tb_Peripherals: \{ level: 5, component: PeripheralsFilesPanel \}/);
  assert.match(registry, /'tb_Advanced-frame8': \{ level: 5, component: AdvancedFilesPanel \}/);
  for (const command of ['readConfigFiles', 'frontMatter', 'scanVars', 'readRunFiles']) {
    assert.equal(ENGINE_COMMANDS[command]?.access, 'read', command);
    assert.equal(checkEngineRequest({ projectId: 'P', command, config: 'Default' }).ok, true);
  }
  const bridge = read('engine/bridge/ptx_bridge.py');
  assert.match(bridge, /AREA_MODULES = \[[^\]]*"cmd_files"/s);
});

test('files: every string the panels use is in localizedStrings.json', () => {
  const en = JSON.parse(read('contributions/localizedStrings.json')).localizedStrings.en;
  const used = new Set();
  for (const f of ['files-components.tsx', 'files-panels.tsx', 'files-model.ts']) {
    const src = read(`src/panels/files/${f}`);
    for (const m of src.matchAll(/\bt\('([A-Za-z_]+)'\)/g)) used.add(m[1]);
    for (const m of src.matchAll(/'((?:files|frt|vars|viewer)_[A-Za-z]+)'/g)) used.add(m[1]);
  }
  for (const tpl of ['basic', 'advanced', 'diglot', 'paratext']) used.add(`frt_${tpl}`);
  const absent = [...used].filter((k) => !(`%ptxprintPt10_${k}%` in en));
  assert.deepEqual(absent, []);
  assert.ok(used.size > 50);
});

test('files: an edit remembers the file it started from, and notices the file changed since', () => {
  const read = { text: 'old\n', exists: true, editable: true, sha: 'a'.repeat(64) };
  const edits = withFileText({}, 'changes.txt', 'new', read);
  assert.deepEqual(edits, { 'changes.txt': 'new', '#base:changes.txt': 'a'.repeat(64) });
  assert.equal(editIsStale(edits, 'changes.txt', read), false);
  assert.equal(editIsStale(edits, 'changes.txt', { ...read, sha: 'b'.repeat(64) }), true);
  assert.equal(editIsStale({}, 'changes.txt', read), false, 'no edit: nothing to be stale');
  const again = withFileText(edits, 'changes.txt', 'newer', { ...read, sha: 'b'.repeat(64) });
  assert.equal(again['#base:changes.txt'], 'a'.repeat(64), 'the first base stays');
  assert.equal(
    withFileText(edits, 'changes.txt', 'old\n', read),
    undefined,
    'back: no edit, no base',
  );
  assert.equal(withoutFileEdit(edits, 'changes.txt'), undefined, 'Use the saved file drops both');
});
