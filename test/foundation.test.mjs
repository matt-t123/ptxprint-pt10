// Unit tests for the foundation: panels registered beside the generated settings, extra
// changes in drafts and requests, path settings, requirements (on/off, several), Reset and the reset
// buttons, and the allow-listed engine command with Delete… through the fake bridge. Run with
// `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBridge } from '../src/engine/bridge-runner.ts';
import { RunTracker, TIMED_OUT_MESSAGE } from '../src/engine/run-tracker.ts';
import {
  checkEngineRequest,
  ENGINE_COMMANDS,
  engineResultFields,
  engineTimeoutMs,
  MAX_ENGINE_TIMEOUT_MS,
  resultToFailure,
  runEngineCommand,
  toFailureKind,
} from '../src/engine/engine-commands.ts';
import {
  describeStoredPath,
  movePath,
  splitPaths,
  toPathCheck,
  withoutPath,
  withPath,
} from '../src/engine/path-field-model.ts';
import { filesFor, RESETS, resetValue, toProjectDefaults } from '../src/engine/resets-model.ts';
import { readFileSync } from 'node:fs';
import {
  buildSaveRequest,
  buildTypesetRequest,
  findSetting,
  hasChanges,
  requirementReason,
  resetChanges,
  settingsByKey,
  toViewsSchema,
  unmetRequirement,
  visibleGroups,
  visibleTabs,
  withExtras,
} from '../src/engine/views-model.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

const SCHEMA = toViewsSchema({
  source: { ptxprintCommit: 'x' },
  levels: [
    { level: 2, label: 'Mini' },
    { level: 6, label: 'Full' },
  ],
  tabs: [
    {
      id: 'tb_Basic',
      label: 'Basic',
      level: 2,
      groups: [
        {
          id: 'fr_savedLayout',
          label: 'Layout configuration',
          level: 2,
          settings: [
            {
              id: 't_configNotes',
              key: 'config/notes',
              kind: 'text',
              label: 'Notes',
              level: 2,
              default: '',
            },
          ],
        },
        {
          id: 'fr_scope',
          label: 'What to print',
          level: 2,
          settings: [
            {
              id: 't_chapfrom',
              key: 'document/chapfrom',
              kind: 'number',
              label: 'From',
              level: 2,
              default: '1',
            },
          ],
        },
        {
          id: 'fr_basic',
          label: 'Basic',
          level: 2,
          settings: [
            {
              id: 'c_lockui',
              key: 'config/lockui4layout',
              kind: 'check',
              label: 'Lock UI layout settings',
              level: 2,
              default: 'False',
            },
            {
              id: 'c_pagegutter',
              key: 'paper/ifaddgutter',
              kind: 'check',
              label: 'Binding gutter',
              level: 2,
              default: 'False',
            },
            {
              id: 's_pagegutter',
              key: 'paper/gutter',
              kind: 'number',
              label: 'Binding gutter (mm)',
              level: 2,
              default: '0',
              requires: { key: 'paper/ifaddgutter', values: ['True'] },
              requiresAlso: [{ key: 'config/lockui4layout', values: ['False'] }, { bad: true }],
            },
            {
              id: 'fcb_size',
              key: 'paper/pagesize',
              kind: 'choice',
              label: 'Page size',
              level: 2,
              default: 'A5',
              options: [
                { value: 'A5', label: 'A5' },
                { value: 'A4', label: 'A4' },
              ],
            },
            {
              id: 'btn_selectWatermarkPDF',
              key: 'paper/watermarkpdf',
              kind: 'path',
              pathKind: 'pdf',
              label: 'Select watermark to apply',
              level: 2,
            },
            {
              id: 'btn_selectFrontPDFs',
              key: 'project/frontincludes',
              kind: 'path',
              pathKind: 'pdfs',
              label: 'Select front matter PDF(s) to import',
              level: 2,
            },
            { id: 'btn_x', key: 'x/y', kind: 'path', pathKind: 'exe', label: 'Odd', level: 2 },
            {
              id: 'bl_fontR',
              key: 'document/fontregular',
              kind: 'font',
              label: 'Body text',
              level: 2,
              default: 'X',
            },
          ],
        },
      ],
    },
    { id: 'tb_Styles', label: 'Styles', level: 6, groups: [] },
    {
      id: 'tb_Peripherals',
      label: 'Peripherals',
      level: 6,
      groups: [{ id: 'fr_variables', label: 'Variables', level: 6, settings: [] }],
    },
  ],
});
const BY_KEY = settingsByKey(SCHEMA);

test('path settings parse with their kind (an unknown kind is a PDF)', () => {
  assert.equal(findSetting(SCHEMA, 'btn_selectWatermarkPDF')?.kind, 'path');
  assert.equal(findSetting(SCHEMA, 'btn_selectWatermarkPDF')?.pathKind, 'pdf');
  assert.equal(findSetting(SCHEMA, 'btn_selectFrontPDFs')?.pathKind, 'pdfs');
  assert.equal(findSetting(SCHEMA, 'btn_x')?.pathKind, 'pdf');
});

test('every requirement must hold (requires and requiresAlso); the reason says on or off', () => {
  const gutter = findSetting(SCHEMA, 's_pagegutter');
  assert.equal(gutter.requiresAlso.length, 1, 'a malformed requirement is left out');
  // Binding gutter off: not used, turn it on
  let unmet = unmetRequirement(gutter, BY_KEY, {}, {});
  assert.deepEqual(requirementReason(unmet), { kind: 'on', label: 'Binding gutter' });
  // Gutter on but the layout locked: turn Lock UI layout settings off
  unmet = unmetRequirement(
    gutter,
    BY_KEY,
    {},
    {
      'paper/ifaddgutter': 'True',
      'config/lockui4layout': 'True',
    },
  );
  assert.deepEqual(requirementReason(unmet), { kind: 'off', label: 'Lock UI layout settings' });
  assert.equal(
    unmetRequirement(gutter, BY_KEY, { 'paper/ifaddgutter': 'True' }, {}),
    undefined,
    'both hold',
  );
  // A list needing a value names it by its label; a switch names the side needed
  const size = findSetting(SCHEMA, 'fcb_size');
  assert.deepEqual(requirementReason({ on: size, values: ['A4'] }), {
    kind: 'value',
    label: 'Page size',
    values: ['A4'],
  });
  assert.deepEqual(requirementReason({ on: size, values: ['A4', 'A5'] }).kind, 'values');
  const sw = { kind: 'switch', label: 'Align text to baseline', onLabel: 'Variable line spacing' };
  assert.deepEqual(requirementReason({ on: sw, values: ['True'] }), {
    kind: 'on',
    label: 'Variable line spacing',
  });
  assert.deepEqual(requirementReason({ on: sw, values: ['False'] }), {
    kind: 'on',
    label: 'Align text to baseline',
  });
});

test('panels: a tab or frame with a panel shows at its level even with no settings', () => {
  // The registry imports the areas' panels (.tsx), which plain Node can't load: its entries are read
  // from its source. Each is a real tab or frame of PTXprint's, at a view level.
  const registry = readFileSync(new URL('../src/panels/registry.ts', import.meta.url), 'utf8');
  const entries = (name) =>
    [
      ...(registry.split(`export const ${name}`)[1] ?? '')
        .split('};')[0]
        .matchAll(/(\w+): \{ level: (\d+)/g),
    ].map((m) => [m[1], Number(m[2])]);
  const real = toViewsSchema(
    JSON.parse(readFileSync(new URL('../src/ptxprint-views.json', import.meta.url), 'utf8')),
  );
  const tabIds = new Set(real.tabs.map((t) => t.id));
  const groupIds = new Set(real.tabs.flatMap((t) => t.groups.map((g) => g.id)));
  for (const [id, level] of entries('TAB_PANELS'))
    assert.ok(tabIds.has(id) && level >= 2 && level <= 6, id);
  for (const [id, level] of entries('GROUP_PANELS'))
    assert.ok(groupIds.has(id) && level >= 2 && level <= 6, id);
  const ids = (tabs) => tabs.map((t) => t.id);
  assert.deepEqual(ids(visibleTabs(SCHEMA, 6)), ['tb_Basic'], 'no panels: only tabs with settings');
  assert.deepEqual(ids(visibleTabs(SCHEMA, 6, { tb_Styles: 6 })), ['tb_Basic', 'tb_Styles']);
  assert.deepEqual(
    ids(visibleTabs(SCHEMA, 5, { tb_Styles: 6 })),
    ['tb_Basic'],
    'not below its level',
  );
  assert.deepEqual(ids(visibleTabs(SCHEMA, 6, {}, { fr_variables: 6 })), [
    'tb_Basic',
    'tb_Peripherals',
  ]);
  const peripherals = SCHEMA.tabs.find((t) => t.id === 'tb_Peripherals');
  assert.deepEqual(visibleGroups(peripherals, 6).length, 0);
  assert.deepEqual(ids(visibleGroups(peripherals, 6, { fr_variables: 6 })), ['fr_variables']);
});

test('extras: an unsaved change, sent with Create PDF and Save, dropped when emptied', () => {
  let draft = withExtras(undefined, 'vars', { maintitle: 'Ruth' });
  assert.equal(hasChanges(draft), true);
  assert.deepEqual(draft, { changes: {}, extras: { vars: { maintitle: 'Ruth' } } });
  const typeset = buildTypesetRequest({ projectId: 'P', books: ['RUT'], draft });
  assert.deepEqual(typeset.extras, { vars: { maintitle: 'Ruth' } });
  const save = buildSaveRequest({ projectId: 'P', config: 'Default', saveAs: 'Default', draft });
  assert.deepEqual(save.extras, { vars: { maintitle: 'Ruth' } });
  draft = withExtras(draft, 'vars', undefined);
  assert.equal(hasChanges(draft), false);
  assert.equal('extras' in draft, false);
  assert.equal('extras' in buildTypesetRequest({ projectId: 'P', books: ['RUT'], draft }), false);
  assert.equal(
    'extras' in buildSaveRequest({ projectId: 'P', config: 'D', saveAs: 'D', draft }),
    false,
  );
  // other changes are kept
  const both = withExtras({ changes: { 'paper/gutter': '5' }, fontFamily: 'X' }, 'vars', {});
  assert.deepEqual(both.changes, { 'paper/gutter': '5' });
  assert.equal(both.fontFamily, 'X');
});

test("Reset: PTXprint's default for every setting as unsaved changes; not locked, fonts, files or the book choice", () => {
  const saved = {
    'paper/ifaddgutter': 'True',
    'paper/gutter': '5',
    'paper/pagesize': 'A4',
    'config/lockui4layout': 'False',
    'document/chapfrom': '3',
    'config/notes': 'mine',
    'paper/watermarkpdf': '${prjdir}/x.pdf',
    'document/fontregular': 'Y',
  };
  assert.deepEqual(resetChanges(SCHEMA, saved, []), {
    'paper/ifaddgutter': 'False',
    'paper/gutter': '0',
    'paper/pagesize': 'A5',
  });
  assert.deepEqual(resetChanges(SCHEMA, saved, ['paper/pagesize']), {
    'paper/ifaddgutter': 'False',
    'paper/gutter': '0',
  });
  assert.deepEqual(resetChanges(SCHEMA, {}, []), {}, 'already the defaults: nothing to change');
  // Unsaved changes to files, settings with no default and locked ones stay; the others are reset
  const unsaved = {
    'paper/watermarkpdf': '${prjdir}/y.pdf',
    'x/y': 'C:/z.pdf',
    'paper/gutter': '7',
    'paper/pagesize': 'A4',
  };
  assert.deepEqual(resetChanges(SCHEMA, saved, ['paper/pagesize'], unsaved), {
    'paper/watermarkpdf': '${prjdir}/y.pdf',
    'x/y': 'C:/z.pdf',
    'paper/ifaddgutter': 'False',
    'paper/gutter': '0',
    'paper/pagesize': 'A4',
  });
  assert.deepEqual(
    resetChanges(SCHEMA, {}, [], { 'paper/gutter': '7' }),
    {},
    'a change to a setting saved at its default goes',
  );
});

/** View_settings.json's checks as the bridge's check_value applies them (ptx_bridge.py) */
function bridgeRefusal(key, value, vs) {
  if (!(key in vs.settings)) return 'not a setting the dialog offers';
  const check = vs.checks[key] ?? {};
  if (check.kind === 'multiline') return value.length > 10000 ? 'too long' : undefined;
  if (value.length > 2000 || /[\r\n]/.test(value)) return 'too long or a line break';
  if (check.kind === 'colour') {
    const m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(value.trim());
    return m && m.slice(1).every((c) => Number(c) <= 255) ? undefined : 'not a colour';
  }
  if (check.kind === 'check' || check.kind === 'switch')
    return /^(true|false)$/i.test(value.trim()) ? undefined : 'not True/False';
  if (check.kind === 'choice') return check.values.includes(value) ? undefined : 'not a choice';
  if (check.kind === 'number') {
    const n = Number(value);
    if (!value.trim() || !Number.isFinite(n)) return 'not a number';
    if ((check.min !== undefined && n < check.min) || (check.max !== undefined && n > check.max))
      return `outside ${check.min}-${check.max}`;
  }
  return undefined;
}

test('every value Reset can put in passes the checks the bridge applies on Create PDF and Save', () => {
  const real = toViewsSchema(
    JSON.parse(readFileSync(new URL('../src/ptxprint-views.json', import.meta.url), 'utf8')),
  );
  const vs = JSON.parse(
    readFileSync(new URL('../engine/bridge/view_settings.json', import.meta.url), 'utf8'),
  );
  // Saved values unlike every default, so Reset puts every default it has in
  const saved = Object.fromEntries([...settingsByKey(real).keys()].map((k) => [k, '\u0001']));
  const reset = resetChanges(real, saved, []);
  assert.ok(Object.keys(reset).length > 200, `${Object.keys(reset).length} settings reset`);
  const refused = Object.entries(reset)
    .map(([key, value]) => [key, value, bridgeRefusal(key, value, vs)])
    .filter(([, , why]) => why);
  assert.deepEqual(refused, []);
  // The three whose glade value is outside the spin button's range get the clamped value, as in GTK
  assert.equal(reset['notes/xrrulelength'], '20');
  assert.equal(reset['notes/xrrulethick'], '0.1');
  assert.equal(reset['studynotes/colgutterfactor'], '1');
});

test("reset buttons: PTXprint's copyright, callers (the project's, else its own), colophon, tab groups", () => {
  const d = toProjectDefaults({
    copyright: '© 2026',
    fnCallersProject: '',
    fnCallersDefault: 'a,b,c',
    xrCallersProject: '†,‡',
    xrCallersDefault: '†,‡,§',
    colophon: '\\pc \\zcopyright\n',
    tabGroups: 'RUT 1SA',
    modules: [{ name: 'm.sfm', stored: '${prjdir}/Modules/m.sfm' }, { bad: 1 }],
    pdfAssets: {
      watermarks: [{ name: 'A5-Draft', stored: '${pdfassets}/watermarks/A5-Draft.pdf' }],
    },
    frtTemplates: ['FRTtemplateBasic.txt', 3],
  });
  assert.deepEqual(resetValue('project/copyright', d, ''), { value: '© 2026' });
  assert.deepEqual(resetValue('project/copyright', { ...d, copyright: '' }, ''), {
    problem: 'noCopyright',
  });
  assert.deepEqual(
    resetValue('notes/fncallers', d, 'x'),
    { value: 'a,b,c' },
    'none in the project',
  );
  assert.deepEqual(resetValue('notes/xrcallers', d, '#'), { value: '†,‡' }, "the project's");
  assert.deepEqual(resetValue('notes/xrcallers', d, '†,‡'), { value: '†,‡,§' }, 'already showing');
  assert.deepEqual(resetValue('project/colophontext', d, ''), { value: '\\pc \\zcopyright\n' });
  assert.deepEqual(resetValue('thumbtabs/groups', d, ''), { value: 'RUT 1SA' });
  assert.equal(resetValue('paper/gutter', d, ''), undefined);
  assert.deepEqual(Object.keys(RESETS).sort(), [
    'notes/fncallers',
    'notes/xrcallers',
    'project/colophontext',
    'project/copyright',
    'thumbtabs/groups',
  ]);
  assert.ok(Object.values(RESETS).every((r) => r.tooltip.startsWith('Clicking this button')));
  assert.deepEqual(d.modules.length, 1);
  assert.deepEqual(d.frtTemplates, ['FRTtemplateBasic.txt']);
  assert.equal(filesFor('paper/watermarkpdf', d)[0].name, 'A5-Draft');
  assert.equal(filesFor('fancy/pageborderpdf', d).length, 0);
  assert.equal(filesFor('project/modulefile', d)[0].stored, '${prjdir}/Modules/m.sfm');
  assert.deepEqual(filesFor('paper/watermarkpdf', undefined), []);
});

test('path fields: stored paths read plainly; lists keep their order; checkPath answers', () => {
  assert.deepEqual(describeStoredPath('${prjdir}/shared/ptxprint/wm.pdf'), {
    where: 'project',
    path: 'shared\\ptxprint\\wm.pdf',
  });
  assert.deepEqual(describeStoredPath('${pdfassets}/watermarks/A5-Draft.pdf').where, 'ptxprint');
  assert.deepEqual(describeStoredPath('${settingsdir}/Other/x.pdf').where, 'projects');
  assert.deepEqual(describeStoredPath('C:/Users/me/x.pdf'), {
    where: 'full',
    path: 'C:\\Users\\me\\x.pdf',
  });
  assert.deepEqual(describeStoredPath('None'), { where: 'none' });
  assert.deepEqual(describeStoredPath(''), { where: 'none' });
  assert.deepEqual(splitPaths('a\r\nb\n\n'), ['a', 'b']);
  assert.equal(withPath('a\nb', 'c'), 'a\nb\nc');
  assert.equal(withPath('a\nb', 'a'), 'a\nb', 'no duplicates');
  assert.equal(withoutPath('a\nb\nc', 1), 'a\nc');
  assert.equal(movePath('a\nb\nc', 2, -1), 'a\nc\nb');
  assert.equal(movePath('a\nb', 0, -1), 'a\nb', 'not past the top');
  assert.deepEqual(toPathCheck({ ok: true, stored: '${prjdir}/x.pdf' }), {
    ok: true,
    stored: '${prjdir}/x.pdf',
  });
  assert.deepEqual(toPathCheck({ ok: false, error: 'There is no file at that path: X' }), {
    ok: false,
    reason: 'There is no file at that path: X',
  });
  assert.equal(toPathCheck(undefined).ok, false);
});

test('the engine command: only allow-listed commands, never the folders or the command from the fields', () => {
  // the foundation's; each area adds its own
  for (const c of ['checkPath', 'deleteConfig', 'projectDefaults'])
    assert.ok(Object.prototype.hasOwnProperty.call(ENGINE_COMMANDS, c), c);
  assert.equal(ENGINE_COMMANDS.deleteConfig.access, 'write');
  assert.equal(checkEngineRequest({ projectId: 'P', command: 'typeset' }).ok, false);
  assert.equal(checkEngineRequest({ projectId: 'P', command: 'toString' }).ok, false);
  assert.equal(checkEngineRequest({ command: 'checkPath' }).ok, false, 'needs a project');
  assert.equal(checkEngineRequest('checkPath').ok, false);
  const checked = checkEngineRequest({
    projectId: 'P',
    command: 'checkPath',
    path: 'C:\\x.pdf',
    projectDir: 'C:\\elsewhere',
    workDir: 'C:\\w',
    projectName: 'Other',
  });
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.fields, { path: 'C:\\x.pdf' });
  assert.equal(
    checkEngineRequest({ projectId: 'P', command: 'checkPath', big: 'x'.repeat(3e6) }).ok,
    false,
  );
  assert.deepEqual(engineResultFields({ type: 'result', ok: true, deleted: 'X' }), {
    deleted: 'X',
  });
});

/** The backend's engine command (main.ts runs the same function) against the fake bridge */
function makeEngine(commands) {
  const tracker = new RunTracker((request, onProgress) =>
    runBridge(
      () =>
        spawn(process.execPath, [path.join(here, 'fake-bridge.mjs')], {
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        }),
      request,
      onProgress,
    ),
  );
  const engine = (request) =>
    runEngineCommand(tracker, request, { projectName: async () => 'TestProj', commands });
  return { tracker, engine };
}

test('Delete… runs queued with the project saves, is not stopped by closing the dialog, and says what it did', async () => {
  const { tracker, engine } = makeEngine();
  const refused = await engine({ projectId: 'P', command: 'deleteConfig', config: 'Default' });
  assert.deepEqual(refused, { ok: false, error: 'PTXprint never deletes the Default layout.' });
  const deleting = engine({
    projectId: 'P',
    command: 'deleteConfig',
    config: 'Draft',
    projectDir: 'C:\\x',
  });
  // A save to the same project waits for it
  const order = [];
  const save = tracker
    .other(undefined, async () => ({ command: 'slowSave' }), undefined, undefined, {
      finishOnStop: true,
      queueKey: 'save:P',
    })
    .then(() => order.push('save'));
  tracker.panelClosed('P');
  const deleted = await deleting;
  order.push('delete');
  await save;
  assert.equal(deleted.ok, true);
  assert.equal(deleted.message, 'Deleted configuration “Draft”.');
  assert.equal(deleted.echo.projectName, 'TestProj', 'the backend names the project');
  assert.ok(!deleted.echo.keys.includes('projectDir'), 'never a folder from the dialog');
  assert.deepEqual(order, ['delete', 'save']);
  const path1 = await engine({ projectId: 'P', command: 'checkPath', path: '\\\\server\\x.pdf' });
  assert.deepEqual(toPathCheck(path1), { ok: false, reason: 'No network drives.' });
  const defaults = await engine({ projectId: 'P', command: 'projectDefaults' });
  assert.equal(toProjectDefaults(defaults).pdfAssets.watermarks.length, 1);
});

test('a read stops at its time limit and says so; a write is let finish (timeoutMs)', async () => {
  assert.equal(engineTimeoutMs(ENGINE_COMMANDS.listStyles), 3 * 60 * 1000, 'the default');
  assert.equal(engineTimeoutMs(ENGINE_COMMANDS.generatePictures), 6 * 60 * 1000);
  assert.equal(engineTimeoutMs(ENGINE_COMMANDS.deleteConfig), undefined, 'a write is let finish');
  assert.equal(MAX_ENGINE_TIMEOUT_MS, 30 * 60 * 1000, 'the longest: Create archive');
  const { engine } = makeEngine({
    slow: { access: 'read', timeoutMs: 300 },
    slowSave: { access: 'write', timeoutMs: 300 },
  });
  const started = Date.now();
  const slow = await engine({ projectId: 'P', command: 'slow' });
  assert.deepEqual(slow, { ok: false, error: TIMED_OUT_MESSAGE });
  assert.ok(Date.now() - started < 20000, 'stopped, not waited out (the fake waits 60 s)');
  const saved = await engine({ projectId: 'P', command: 'slowSave' });
  assert.equal(saved.ok, true, 'the write took 1.5 s, past its 300 ms, and finished');
});

test('checkRange is a read on the allow-list, and a failure keeps its kind', () => {
  const checked = checkEngineRequest({ projectId: 'P', command: 'checkRange', text: 'RUT 2-3' });
  assert.equal(checked.ok, true);
  assert.equal(ENGINE_COMMANDS.checkRange.access, 'read');
  assert.equal(toFailureKind('input'), 'input');
  assert.equal(toFailureKind('usfm'), 'usfm');
  assert.equal(toFailureKind('whatever'), undefined);
  assert.equal(toFailureKind(undefined), undefined);
  assert.deepEqual(
    resultToFailure({ ok: false, error: 'RUT only has 4 chapters', kind: 'input' }),
    {
      ok: false,
      error: 'RUT only has 4 chapters',
      kind: 'input',
    },
  );
  assert.equal('kind' in resultToFailure({ ok: false, error: 'x', kind: 'bogus' }), false);
});

test('Import scripture can be stopped and has a time limit; other writes are still let finish', async () => {
  assert.equal(ENGINE_COMMANDS.importScripture.cancellable, true);
  assert.equal(engineTimeoutMs(ENGINE_COMMANDS.importScripture), 8 * 60 * 1000);
  assert.equal(ENGINE_COMMANDS.copyConfig.cancellable, undefined);
  const { tracker, engine } = makeEngine({
    slowSave: { access: 'write', cancellable: true, timeoutMs: 300 },
  });
  const running = engine({ projectId: 'P', command: 'slowSave' });
  tracker.panelClosed('P');
  const stopped = await running;
  assert.equal(stopped.ok, false, 'closing the dialog stopped it');
  const slow = await engine({ projectId: 'P', command: 'slowSave' });
  assert.deepEqual(slow, { ok: false, error: TIMED_OUT_MESSAGE }, 'and its time limit stops it');
});

test('writes into other projects share one queue; a failed copy keeps its lists', () => {
  for (const name of [
    'copyConfig',
    'importSettingsInto',
    'exportSettingsFolder',
    'importScripture',
  ])
    assert.equal(ENGINE_COMMANDS[name].crossProject, true, name);
  assert.equal(ENGINE_COMMANDS.saveConfig?.crossProject, undefined);
  assert.deepEqual(
    resultToFailure({ ok: false, error: 'x', copied: ['TGTA'], failed: ['TGTB', 3] }),
    { ok: false, error: 'x', copied: ['TGTA'] },
    'only lists of names are passed on',
  );
  assert.deepEqual(resultToFailure({ ok: false, error: 'x', copied: ['A'], failed: ['B'] }), {
    ok: false,
    error: 'x',
    copied: ['A'],
    failed: ['B'],
  });
});
