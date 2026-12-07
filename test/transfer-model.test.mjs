// Unit tests for Import settings, Copy configuration and Import scripture (src/engine/transfer-model.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  COPY_MODES,
  copyReason,
  copyTargets,
  IMPORT_OPTIONS,
  importCategoryList,
  importNeedsConfirm,
  importPlan,
  importSource,
  initialImportForm,
  isUnreadableSource,
  mergeProjects,
  optionOff,
  scriptureReason,
  skippedNames,
  toCopyResult,
} from '../src/engine/transfer-model.ts';

const configs = { sep: ['Default', 'Workshop'], smp2: ['Booklet', 'Default'] };
const ctx = {
  project: 'SEP',
  config: 'Workshop',
  configsOf: (p) => configs[p.toLowerCase()],
};
const start = () => initialImportForm('SEP', 'Workshop', ctx.configsOf);

test('the project list: Paratext\u2019s with a name, PTXprint\u2019s own, sorted, one of each name', () => {
  const list = mergeProjects({
    paratext: [
      { id: 'a', name: 'smp2', fullName: 'Sample Two' },
      { id: 'b', name: 'SEP', fullName: 'Sample English' },
      { id: 'c' },
      { id: 'd', name: 'Hidden', unsupportedReason: '%x%' },
      { id: 'e', name: 'Pub', isEditable: false },
    ],
    ptxprintOnly: [
      { name: 'BSB', fullName: 'Berean' },
      { name: 'SEP' },
    ],
  });
  assert.deepEqual(
    list.map((p) => p.name),
    ['BSB', 'Pub', 'SEP', 'smp2'],
  );
  assert.equal(list[0].ptxprintOnly, true);
  assert.equal(list.find((p) => p.name === 'Pub').editable, false);
  assert.equal(list.find((p) => p.name === 'SEP').id, 'b');
});

test('a test run\u2019s short list leaves out every other project', () => {
  const list = mergeProjects({
    paratext: [
      { id: '1', name: 'TestProj' },
      { id: '2', name: 'Other' },
    ],
    ptxprintOnly: [{ name: 'E2EScratch' }, { name: 'BSB' }],
    allowed: ['testproj', 'E2EScratch'],
  });
  assert.deepEqual(
    list.map((p) => p.name),
    ['E2EScratch', 'TestProj'],
  );
});

test('Copy lists the other editable projects only', () => {
  const all = mergeProjects({
    paratext: [
      { id: '1', name: 'SEP' },
      { id: '2', name: 'SMP2' },
      { id: '3', name: 'Res', isEditable: false },
    ],
    ptxprintOnly: [],
  });
  assert.deepEqual(
    copyTargets(all, 'sep').map((p) => p.name),
    ['SMP2'],
  );
});

test('Import starts on a saved configuration of this project, into the open one, with Everything', () => {
  const form = start();
  assert.equal(form.src, 'config');
  assert.equal(form.srcProject, 'SEP');
  assert.equal(form.srcConfig, 'Default');
  assert.equal(form.tgtConfig, 'Workshop');
  assert.equal(form.everything, true);
  const plan = importPlan(form, ctx);
  assert.equal(plan.mode, 'unsaved');
  assert.equal(plan.reason, undefined);
  assert.equal(importNeedsConfirm(plan), false);
});

test('Import\u2019s button waits with a reason until the choices make sense', () => {
  const reason = (patch) => importPlan({ ...start(), ...patch }, ctx).reason;
  assert.equal(reason({ src: 'pdf', file: '  ' }), 'importDlg_needFile');
  assert.equal(reason({ src: 'pdf', file: 'C:\\a.pdf' }), undefined);
  assert.equal(reason({ srcConfig: '' }), 'importDlg_noSource');
  assert.equal(reason({ tgtConfig: ' ' }), 'importDlg_needConfig');
  assert.equal(reason({ srcConfig: 'Workshop' }), 'importDlg_self');
  assert.equal(reason({ everything: false }), 'importDlg_needCat');
  assert.equal(reason({ everything: false, on: { layout: true } }), undefined);
  assert.equal(reason({ tgt: 'folder', folder: '' }), undefined, 'an empty folder is answered with PTXprint\u2019s message');
});

test('a new target configuration or a folder forces Everything', () => {
  const form = { ...start(), everything: false, on: { layout: true } };
  assert.equal(importPlan(form, ctx).everything, false);
  const fresh = importPlan({ ...form, tgtConfig: 'Brand-new' }, ctx);
  assert.equal(fresh.forcedEverything, true);
  assert.equal(fresh.everything, true);
  assert.equal(fresh.replacesExisting, false);
  assert.deepEqual(importCategoryList({ ...form, tgtConfig: 'Brand-new' }, fresh), ['c_impEverything']);
  const folder = importPlan({ ...form, tgt: 'folder', folder: 'C:\\out' }, ctx);
  assert.equal(folder.mode, 'folder');
  assert.equal(folder.everything, true);
});

test('the mode: the open configuration is unsaved changes; another configuration or project is written', () => {
  const plan = (patch) => importPlan({ ...start(), ...patch }, ctx);
  assert.equal(plan({}).mode, 'unsaved');
  assert.equal(plan({ tgtConfig: 'default' }).mode, 'write');
  assert.equal(plan({ tgtProject: 'SMP2', tgtConfig: 'Workshop' }).mode, 'write');
  assert.equal(plan({ tgtProject: 'SEP', tgtConfig: 'Default' }).replacesExisting, true);
  assert.equal(plan({ tgtProject: 'SMP2', tgtConfig: 'Default' }).otherProject, true);
});

test('the user is asked first before writing into another project, over a configuration or to a folder', () => {
  const need = (patch) => importNeedsConfirm(importPlan({ ...start(), ...patch }, ctx));
  assert.equal(need({}), false, 'unsaved changes write nothing');
  assert.equal(need({ tgtConfig: 'Fresh' }), false, 'a new configuration in this project');
  assert.equal(need({ tgtConfig: 'Default' }), true, 'over an existing one');
  assert.equal(need({ tgtProject: 'SMP2', tgtConfig: 'Fresh' }), true, 'another project');
  assert.equal(need({ tgt: 'folder', folder: 'C:\\out' }), true, 'a folder');
});

test('groups that bring in files are off for the open configuration, and not sent', () => {
  const form = { ...start(), everything: false, on: { layout: true, styles: true, pictures: true, vars: true } };
  const plan = importPlan(form, ctx);
  const off = IMPORT_OPTIONS.filter((o) => optionOff(o, plan)).map((o) => o.id);
  assert.deepEqual(off, ['styles', 'pictures', 'frt', 'cover', 'front', 'script']);
  assert.deepEqual(importCategoryList(form, plan), ['c_impLayout', 'c_impOther', 'c_oth_Variables']);
  const written = importPlan({ ...form, tgtConfig: 'Default' }, ctx);
  assert.deepEqual(importCategoryList({ ...form, tgtConfig: 'Default' }, written), [
    'c_impLayout',
    'c_impStyles',
    'c_impPictures',
    'c_impOther',
    'c_oth_Variables',
  ]);
});

test('the 17 groups are PTXprint\u2019s, with the sketch\u2019s labels and tooltips', () => {
  assert.equal(IMPORT_OPTIONS.length, 17);
  const strings = JSON.parse(readFileSync(new URL('../contributions/localizedStrings.json', import.meta.url))).localizedStrings.en;
  const labels = IMPORT_OPTIONS.map((o) => strings[`%ptxprintPt10_importDlg_opt_${o.id}%`]);
  assert.deepEqual(labels, [
    'Layout',
    'Fonts+script',
    'Styles',
    'Pictures',
    'Body tab settings',
    'Notes+refs settings',
    'Header+footer settings',
    'Thumb tabs settings',
    'Overwrite front matter',
    'Advanced settings',
    'Cover settings',
    'Front +back matter',
    'Custom script',
    'Borders + decorations',
    'Variables + meta data',
    'Texpert hacks',
    'Finishing settings',
  ]);
  IMPORT_OPTIONS.forEach((o) => assert.ok(strings[`%ptxprintPt10_importDlg_opt_${o.id}_tip%`], o.id));
});

test('the source as the bridge takes it', () => {
  assert.deepEqual(importSource({ ...start(), src: 'pdf', file: ' C:\\a.pdf ' }), {
    source: { path: 'C:\\a.pdf' },
  });
  assert.deepEqual(importSource({ ...start(), srcProject: 'SMP2', srcConfig: 'Booklet' }), {
    source: { config: 'Booklet' },
    sourceProject: 'SMP2',
  });
});

test('a file with no settings in it is PTXprint\u2019s "PDF/ZIP import config error" case', () => {
  assert.equal(isUnreadableSource('No PTXprint settings could be read from a.pdf.'), true);
  assert.equal(isUnreadableSource('There is no file at that path: C:\\x.zip'), false);
});

test('Copy waits until a project is ticked; its three modes and results', () => {
  assert.equal(copyReason([]), 'copyDlg_needProject');
  assert.equal(copyReason(['SMP2']), undefined);
  assert.deepEqual([...COPY_MODES], ['noReplace', 'merge', 'overwrite']);
  const result = toCopyResult({
    copied: [{ project: 'SMP2' }],
    skipped: [
      { project: 'SMP3', reason: 'exists' },
      { project: 'SMP4', reason: 'locked' },
      { project: 'SMP5', reason: 'exists' },
    ],
  });
  assert.equal(skippedNames(result, 'exists'), 'SMP3, SMP5');
  assert.equal(skippedNames(result, 'locked'), 'SMP4');
  assert.deepEqual(toCopyResult({}), { copied: [], skipped: [] });
});

test('Import scripture\u2019s reasons are the sketch\u2019s, in its order', () => {
  const have = ['SEP', 'BSB'];
  assert.equal(scriptureReason('', 'X', have), 'scripture_needFile');
  assert.equal(scriptureReason('C:\\b.zip', ' ', have), 'scripture_needName');
  assert.equal(scriptureReason('C:\\b.zip', 'Has Space', have), 'scripture_badName');
  assert.equal(scriptureReason('C:\\b.zip', 'bsb', have), 'scripture_badName');
  assert.equal(scriptureReason('C:\\b.zip', 'New_1(a)-b', have), undefined);
});

test('the strings the three dialogs show are the sketch\u2019s', () => {
  const s = JSON.parse(readFileSync(new URL('../contributions/localizedStrings.json', import.meta.url))).localizedStrings.en;
  const get = (k) => s[`%ptxprintPt10_${k}%`];
  assert.equal(get('importDlg_title'), 'PTXprint: Import settings');
  assert.equal(get('copyDlg_title'), 'PTXprint: Copy configuration to…');
  assert.equal(get('scripture_title'), 'PTXprint: Import scripture');
  assert.equal(get('import_done'), 'Imported Settings into: {project}::{config}');
  assert.equal(get('import_exported'), 'Exported Settings to: {folder}');
  assert.equal(get('import_noFolder'), 'Undefined target folder. Could not export settings!');
  assert.equal(get('copy_default'), 'The Default configuration can\u2019t be copied.');
  assert.equal(get('copy_notSaved'), 'Save first: the saved files are copied.');
  assert.equal(get('scripture_bsbDone'), 'Installed the Berean Standard Bible as the project BSB.');
  assert.equal(get('scripture_done'), 'Imported the Scripture bundle as the project {name}.');
  assert.equal(get('importDlg_needFile'), 'Type the PDF or ZIP file to import from.');
  assert.equal(get('scripture_needFile'), 'Type where the .zip file is.');
});
