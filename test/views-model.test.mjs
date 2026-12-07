// Unit tests for PTXprint's settings window, data-driven (src/engine/views-model.ts): what shows at
// each view level, values and unsaved changes, what Create PDF and Save send, and the PDF's page
// maths. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  plainLabel,
  buildSaveRequest,
  buildTypesetRequest,
  changesToSend,
  checkValue,
  clampZoom,
  colourHex,
  colourText,
  colourToRecord,
  describeFont,
  effectiveValue,
  findSetting,
  fontFamilyOf,
  hasChanges,
  isChecked,
  isLocked,
  lastPage,
  matchConfigName,
  MINI_VIEW_LEVEL,
  nextPage,
  orderConfigNames,
  pagePosition,
  parseColour,
  previousPage,
  sameValue,
  savedValue,
  settingsByKey,
  shownPages,
  spreadStart,
  toViewLevel,
  toViewsSchema,
  unmetRequirement,
  visibleGroups,
  visibleOptions,
  visibleSettings,
  visibleTabs,
  withChange,
} from '../src/engine/views-model.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

/** A small schema in the generated file's shape */
const RAW = {
  source: { ptxprintCommit: '486e63b' },
  levels: [
    { level: 6, label: 'Full', ptxLabel: 'Full View' },
    { level: 2, label: 'Mini', ptxLabel: 'Mini View' },
    { level: 4, label: 'Basic', ptxLabel: 'Basic View' },
    { level: 5, label: 'Regular', ptxLabel: 'Regular View' },
  ],
  tabs: [
    {
      id: 'tb_Basic',
      label: 'Basic',
      ptxLabel: 'Basic',
      level: 2,
      groups: [
        {
          id: 'fr_projCopyLcns',
          label: 'Project',
          ptxLabel: 'Project',
          level: 2,
          settings: [
            {
              id: 'fcb_project',
              key: 'project/id',
              kind: 'choice',
              label: 'Project ID',
              ptxLabel: 'Project ID:',
              level: 2,
            },
            {
              id: 'ecb_licenseText',
              key: 'meta/licensetext',
              kind: 'text',
              label: 'Copyright',
              ptxLabel: 'Copyright:',
              level: 5,
            },
          ],
        },
        {
          id: 'fr_savedLayout',
          label: 'Layout configuration',
          ptxLabel: 'Layout Configuration',
          level: 2,
          settings: [
            {
              id: 'ecb_savedConfig',
              key: 'config/name',
              kind: 'choice',
              label: 'Name',
              ptxLabel: 'Name:',
              level: 2,
            },
            {
              id: 't_invisiblePassword',
              key: 'config/password',
              kind: 'text',
              label: 'Password',
              ptxLabel: '',
              level: 2,
            },
            {
              id: 't_configNotes',
              key: 'config/notes',
              kind: 'text',
              label: 'Notes',
              ptxLabel: 'Notes:',
              level: 4,
            },
          ],
        },
        {
          id: 'fr_scope',
          label: 'What to print',
          ptxLabel: 'What to Print',
          level: 2,
          settings: [
            {
              id: 'r_book',
              key: 'project/bookscope',
              kind: 'radio',
              label: 'Scope',
              ptxLabel: '',
              level: 2,
              options: [
                { value: 'single', label: 'Single book', ptxLabel: 'Single Book:' },
                {
                  value: 'multiple',
                  label: 'Portions or multiple books',
                  ptxLabel: 'Portions or Multiple Books:',
                },
                { value: 'module', label: 'Bible module', ptxLabel: 'Bible Module:', level: 6 },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'tb_Layout',
      label: 'Layout',
      ptxLabel: 'Layout',
      level: 2,
      groups: [
        {
          id: 'fr_pageSetup',
          label: 'Page setup',
          ptxLabel: 'Page Setup',
          level: 2,
          settings: [
            {
              id: 'ecb_pagesize',
              key: 'paper/pagesize',
              kind: 'choice',
              label: 'Page size',
              ptxLabel: 'Page Size:',
              tooltip:
                'Type required page width and height, for example: 148mm, 208mm or select from the list of preset values.',
              level: 2,
              default: '148mm, 210mm (A5)',
              editable: true,
              options: [
                {
                  value: '148mm, 210mm (A5)',
                  label: '148mm, 210mm (A5)',
                  ptxLabel: '148mm, 210mm (A5)',
                },
                {
                  value: '210mm, 297mm (A4)',
                  label: '210mm, 297mm (A4)',
                  ptxLabel: '210mm, 297mm (A4)',
                },
              ],
            },
            {
              id: 's_fontsize',
              key: 'paper/fontfactor',
              kind: 'number',
              label: 'Base font size (pt)',
              ptxLabel: 'Base Font Size (pt):',
              level: 2,
              default: '12',
              min: 4,
              max: 40,
              step: 0.5,
              digits: 1,
            },
            {
              id: 'c_doublecolumn',
              key: 'paper/columns',
              kind: 'check',
              label: 'Two column layout',
              ptxLabel: 'Two Column Layout',
              level: 2,
              default: 'True',
            },
            {
              id: 's_bad',
              key: 'x/y',
              kind: 'slider',
              label: 'Unknown kind',
              ptxLabel: '',
              level: 2,
            },
            {
              id: 's_margins',
              key: 'paper/margins',
              kind: 'number',
              label: 'Side margin width (mm)',
              ptxLabel: '',
              level: 4,
              default: '12',
            },
          ],
        },
      ],
    },
    {
      id: 'tb_Body',
      label: 'Body',
      ptxLabel: 'Body',
      level: 4,
      groups: [
        {
          id: 'fr_empty',
          label: 'Only at Full',
          ptxLabel: '',
          level: 4,
          settings: [{ id: 'c_x', key: 'a/b', kind: 'check', label: 'X', ptxLabel: '', level: 6 }],
        },
      ],
    },
    {
      id: 'tb_Font',
      label: 'Fonts+Script',
      ptxLabel: 'Fonts+Script',
      level: 2,
      groups: [
        {
          id: 'fr_fontConfig',
          label: 'Font configuration',
          ptxLabel: 'Font Configuration',
          level: 2,
          settings: [
            {
              id: 'bl_fontR',
              key: 'document/fontregular',
              kind: 'font',
              label: 'Body text (regular)',
              ptxLabel: 'Body Text (Regular):',
              tooltip: 'Click to select the main font for the publication.',
              level: 2,
            },
            {
              id: 'bl_fontB',
              key: 'document/fontbold',
              kind: 'font',
              label: 'Bold',
              ptxLabel: 'Bold:',
              level: 4,
            },
          ],
        },
      ],
    },
    { id: '', label: 'No id', groups: [] },
  ],
};

const schema = toViewsSchema(RAW);

test('the schema is checked: levels sorted, unknown kinds and malformed tabs left out', () => {
  assert.deepEqual(
    schema.levels.map((l) => [l.level, l.label]),
    [
      [2, 'Mini'],
      [4, 'Basic'],
      [5, 'Regular'],
      [6, 'Full'],
    ],
  );
  assert.equal(schema.source.ptxprintCommit, '486e63b');
  assert.deepEqual(
    schema.tabs.map((t) => t.id),
    ['tb_Basic', 'tb_Layout', 'tb_Body', 'tb_Font'],
  );
  const pageSetup = schema.tabs[1].groups[0];
  assert.equal(
    pageSetup.settings.some((s) => s.id === 's_bad'),
    false,
    'unknown kind dropped',
  );
  assert.deepEqual(findSetting(schema, 's_fontsize'), {
    id: 's_fontsize',
    key: 'paper/fontfactor',
    kind: 'number',
    label: 'Base font size (pt)',
    ptxLabel: 'Base Font Size (pt):',
    level: 2,
    default: '12',
    min: 4,
    max: 40,
    step: 0.5,
    digits: 1,
  });
  assert.equal(findSetting(schema, 'ecb_pagesize').editable, true);
  assert.equal(settingsByKey(schema).get('paper/columns').id, 'c_doublecolumn');
  assert.deepEqual(toViewsSchema(undefined), {
    source: { ptxprintCommit: '' },
    levels: [],
    tabs: [],
  });
});

test('the view level: Mini view first, an unknown level falls back to it', () => {
  assert.equal(MINI_VIEW_LEVEL, 2);
  assert.equal(toViewLevel(schema, 5), 5);
  assert.equal(toViewLevel(schema, 3), 2);
  assert.equal(toViewLevel(schema, 'x'), 2);
});

test('Mini view shows Basic, Layout and Fonts+Script; Body only once it has something to show', () => {
  assert.deepEqual(
    visibleTabs(schema, 2).map((t) => t.label),
    ['Basic', 'Layout', 'Fonts+Script'],
  );
  assert.deepEqual(
    visibleTabs(schema, 4).map((t) => t.label),
    ['Basic', 'Layout', 'Fonts+Script'],
    'Body is level 4 but its only setting is Full view',
  );
  assert.deepEqual(
    visibleTabs(schema, 6).map((t) => t.label),
    ['Basic', 'Layout', 'Body', 'Fonts+Script'],
  );
});

test('settings filter by level; the panel draws the special frames itself', () => {
  const [basic, layout, , fonts] = schema.tabs;
  assert.deepEqual(
    visibleGroups(basic, 2).map((g) => g.id),
    ['fr_projCopyLcns', 'fr_savedLayout'],
    'special frames show even with no schema setting to draw; What to print is What to export, at the top',
  );
  const [project, config, scope] = basic.groups;
  assert.deepEqual(visibleSettings(project, 2), [], 'the project id is drawn by the panel');
  assert.deepEqual(
    visibleSettings(project, 5).map((s) => s.id),
    ['ecb_licenseText'],
  );
  assert.deepEqual(
    visibleSettings(config, 6).map((s) => s.id),
    ['t_configNotes'],
    'no name, lock or password',
  );
  assert.deepEqual(visibleSettings(scope, 6), [], 'What to print is drawn by the panel');
  assert.deepEqual(
    visibleSettings(layout.groups[0], 2).map((s) => s.id),
    ['ecb_pagesize', 's_fontsize', 'c_doublecolumn'],
  );
  assert.deepEqual(
    visibleSettings(layout.groups[0], 4).map((s) => s.id),
    ['ecb_pagesize', 's_fontsize', 'c_doublecolumn', 's_margins'],
  );
  assert.deepEqual(
    visibleSettings(fonts.groups[0], 2).map((s) => s.id),
    ['bl_fontR'],
  );
  const radio = scope.settings[0];
  assert.deepEqual(
    visibleOptions(radio, 2).map((o) => o.value),
    ['single', 'multiple'],
  );
  assert.deepEqual(
    visibleOptions(radio, 6).map((o) => o.value),
    ['single', 'multiple', 'module'],
  );
});

test('values: the change, else the saved value, else PTXprint default', () => {
  const size = findSetting(schema, 's_fontsize');
  assert.equal(savedValue(size, undefined), '12', 'the default');
  assert.equal(savedValue(size, { 'paper/fontfactor': '11' }), '11');
  assert.equal(
    effectiveValue(size, { 'paper/fontfactor': '10' }, { 'paper/fontfactor': '11' }),
    '10',
  );
  assert.equal(effectiveValue(findSetting(schema, 't_configNotes'), {}, {}), '', 'no default');
  assert.equal(isChecked('True'), true);
  assert.equal(isChecked('true'), true);
  assert.equal(isChecked('False'), false);
  assert.equal(isChecked(''), false);
  assert.equal(checkValue(true), 'True');
  assert.equal(checkValue(false), 'False');
});

test('unsaved changes keep only values that differ from the saved ones', () => {
  const size = findSetting(schema, 's_fontsize');
  const columns = findSetting(schema, 'c_doublecolumn');
  const values = { 'paper/fontfactor': '11', 'paper/columns': 'true' };
  let changes = withChange({}, size, values, '12');
  assert.deepEqual(changes, { 'paper/fontfactor': '12' });
  changes = withChange(changes, size, values, '11.0');
  assert.deepEqual(changes, {}, '11.0 is the saved 11');
  changes = withChange(changes, columns, values, 'True');
  assert.deepEqual(changes, {}, 'True is the saved true');
  changes = withChange(changes, columns, values, 'False');
  assert.deepEqual(changes, { 'paper/columns': 'False' });
  assert.equal(sameValue('number', '', '0'), false, 'an empty number is not 0');
  assert.equal(sameValue('text', ' a ', 'a'), true);
  // A space or line break typed at the end of a text is a change, so it stays in the box
  const text = { id: 't_x', key: 'project/x', kind: 'text', label: 'X', level: 2 };
  const area = { ...text, key: 'project/copyright', kind: 'multiline' };
  const saved = { 'project/x': 'Hello', 'project/copyright': 'Line\r\nTwo' };
  assert.deepEqual(withChange({}, text, saved, 'Hello '), { 'project/x': 'Hello ' });
  assert.deepEqual(withChange({ 'project/x': 'Hello ' }, text, saved, 'Hello'), {});
  assert.deepEqual(withChange({}, area, saved, 'Line\nTwo\n'), {
    'project/copyright': 'Line\nTwo\n',
  });
  assert.deepEqual(withChange({}, area, saved, 'Line\nTwo'), {}, '\\r\\n is \\n');
  assert.equal(hasChanges(undefined), false);
  assert.equal(hasChanges({ changes: {} }), false);
  assert.equal(hasChanges({ changes: {}, fontFamily: 'Charis SIL' }), true);
  assert.equal(hasChanges({ changes: { 'paper/columns': 'False' } }), true);
  assert.equal(hasChanges({ changes: {}, bookChoice: true }), true, 'What to export changed');
});

test('locked settings: shown disabled, never sent', () => {
  const size = findSetting(schema, 's_fontsize');
  assert.equal(isLocked(size, ['paper/fontfactor']), true);
  assert.equal(isLocked(size, ['s_fontsize']), true, 'by widget id too');
  assert.equal(isLocked(size, []), false);
  assert.equal(isLocked(size, undefined), false);
  assert.deepEqual(
    changesToSend({ 'paper/fontfactor': '9', 'paper/columns': 'False' }, ['paper/fontfactor']),
    { 'paper/columns': 'False' },
  );
});

test('Create PDF sends the changes as settings and the font as an override', () => {
  assert.deepEqual(
    buildTypesetRequest({
      projectId: 'p1',
      books: ['RUT'],
      config: 'Default',
      draft: {
        changes: { 'paper/columns': 'False', 'paper/fontfactor': '9' },
        fontFamily: 'Charis SIL',
      },
      locked: ['paper/fontfactor'],
    }),
    {
      projectId: 'p1',
      books: ['RUT'],
      config: 'Default',
      settings: { 'paper/columns': 'False' },
      overrides: { fontFamily: 'Charis SIL' },
    },
  );
  assert.deepEqual(buildTypesetRequest({ projectId: 'p1', books: ['GEN', 'EXO'] }), {
    projectId: 'p1',
    books: ['GEN', 'EXO'],
    settings: {},
  });
});

test('Save sends the changes to the configuration, or to a new name', () => {
  const draft = { changes: { 'paper/columns': 'False' }, fontFamily: 'Nirmala UI' };
  assert.deepEqual(
    buildSaveRequest({ projectId: 'p1', config: 'Default', saveAs: 'Default', draft }),
    {
      projectId: 'p1',
      config: 'Default',
      saveAs: 'Default',
      settings: { 'paper/columns': 'False' },
      fontFamily: 'Nirmala UI',
    },
  );
  assert.deepEqual(
    buildSaveRequest({ projectId: 'p1', config: 'Default', saveAs: '  Draft A5 ' }),
    {
      projectId: 'p1',
      config: 'Default',
      saveAs: 'Draft A5',
      settings: {},
    },
  );
  // Save as with Replace sends replace; without it the field is absent
  assert.equal(
    buildSaveRequest({ projectId: 'p1', config: 'Default', saveAs: 'Draft', replace: true })
      .replace,
    true,
  );
  assert.equal(
    'replace' in buildSaveRequest({ projectId: 'p1', config: 'Default', saveAs: 'Draft' }),
    false,
  );
  assert.equal(
    buildSaveRequest({ projectId: 'p1', config: 'Default', saveAs: ' ' }).saveAs,
    'Default',
  );
});

test('Save sends the book choice only when What to export was changed for this configuration', () => {
  const bookChoice = { scope: 'multiple', books: ['MAT', 'MRK', 'LUK', 'JHN'] };
  const base = { projectId: 'p1', config: 'Shared', saveAs: 'Shared', bookChoice };
  // A font change only: the configuration's saved book choice is kept (nothing sent for it)
  const fontOnly = { changes: {}, fontFamily: 'Charis SIL' };
  assert.equal('bookChoice' in buildSaveRequest({ ...base, draft: fontOnly }), false);
  assert.equal('bookChoice' in buildSaveRequest(base), false, 'no draft at all');
  // A change the user made to What to export is sent (export-picker.test.mjs: withPickerChange)
  const changed = { ...fontOnly, bookChoice: true };
  assert.deepEqual(buildSaveRequest({ ...base, draft: changed }).bookChoice, bookChoice);
  // Changing only What to export is a change to save
  const pickerOnly = { changes: {}, bookChoice: true };
  assert.equal(hasChanges(pickerOnly), true);
  assert.deepEqual(buildSaveRequest({ ...base, draft: pickerOnly }), {
    projectId: 'p1',
    config: 'Shared',
    saveAs: 'Shared',
    settings: {},
    bookChoice,
  });
  // A Typeset never sends it
  assert.equal(
    'bookChoice' in buildTypesetRequest({ projectId: 'p1', books: ['RUT'], draft: pickerOnly }),
    false,
  );
});

test('configuration names: Default first, then alphabetical; typed names match any case', () => {
  assert.deepEqual(orderConfigNames(['zeta', 'Draft', 'default', 'alpha']), [
    'default',
    'alpha',
    'Draft',
    'zeta',
  ]);
  assert.equal(matchConfigName(['Default', 'Draft'], ' draft '), 'Draft');
  assert.equal(matchConfigName(['Default'], 'New one'), undefined);
  assert.equal(matchConfigName(['Default'], ''), undefined);
});

test('fonts: PTXprint stores family|style|…', () => {
  assert.equal(describeFont('Noto Serif Bengali| Bold|false|false|'), 'Noto Serif Bengali Bold');
  assert.equal(describeFont('Charis SIL||false|false|'), 'Charis SIL');
  assert.equal(describeFont(''), '');
  assert.equal(fontFamilyOf('Noto Serif Bengali|Medium|false|false|'), 'Noto Serif Bengali');
});

test('pages: one at a time, or spreads in Book view (1, then 2-3, 4-5 …)', () => {
  assert.deepEqual(shownPages(1, 5, false), [1]);
  assert.deepEqual(shownPages(3, 5, false), [3]);
  assert.deepEqual(shownPages(1, 5, true), [1]);
  assert.deepEqual(shownPages(2, 5, true), [2, 3]);
  assert.deepEqual(shownPages(3, 5, true), [2, 3]);
  assert.deepEqual(shownPages(4, 4, true), [4], 'a last even page stands alone');
  assert.deepEqual(shownPages(9, 5, false), [5], 'clamped');
  assert.deepEqual(shownPages(1, 0, true), []);
  assert.equal(spreadStart(5, 5, true), 4);

  assert.deepEqual(pagePosition(1, 5, true), { index: 1, count: 3 });
  assert.deepEqual(pagePosition(3, 5, true), { index: 2, count: 3 });
  assert.deepEqual(pagePosition(5, 5, true), { index: 3, count: 3 });
  assert.deepEqual(pagePosition(4, 4, true), { index: 3, count: 3 });
  assert.deepEqual(pagePosition(2, 2, true), { index: 2, count: 2 });
  assert.deepEqual(pagePosition(3, 5, false), { index: 3, count: 5 });
  assert.deepEqual(pagePosition(1, 0, false), { index: 0, count: 0 });

  assert.equal(nextPage(1, 5, true), 2);
  assert.equal(nextPage(2, 5, true), 4);
  assert.equal(nextPage(4, 5, true), 4, 'already at the last spread');
  assert.equal(nextPage(4, 5, false), 5);
  assert.equal(nextPage(5, 5, false), 5);
  assert.equal(previousPage(4, 5, true), 2);
  assert.equal(previousPage(2, 5, true), 1);
  assert.equal(previousPage(1, 5, true), 1);
  assert.equal(previousPage(3, 5, false), 2);
  assert.equal(lastPage(5, true), 4);
  assert.equal(lastPage(6, true), 6);
  assert.equal(lastPage(6, false), 6);
  assert.equal(lastPage(0, false), 0);

  assert.equal(clampZoom(10), 50);
  assert.equal(clampZoom(250), 200);
  assert.equal(clampZoom(Number.NaN), 100);
  assert.equal(clampZoom(120.4), 120);
});

// The generated file, once it is there: it parses, and Mini view has PTXprint's Mini tabs
const generated = path.join(here, '..', 'src', 'ptxprint-views.json');
test('the generated schema parses and opens in Mini view', { skip: !existsSync(generated) }, () => {
  const real = toViewsSchema(JSON.parse(readFileSync(generated, 'utf8')));
  assert.ok(
    real.levels.some((l) => l.level === MINI_VIEW_LEVEL),
    'Mini view is a level',
  );
  const mini = visibleTabs(real, MINI_VIEW_LEVEL).map((t) => t.label);
  // PTXprint's Mini View (gtkview.py _ui_minimal): Basic, Layout, Fonts+Script (Help has no settings)
  assert.deepEqual(mini, ['Basic', 'Layout', 'Fonts+script']);
  const miniIds = real.tabs
    .flatMap((t) => t.groups.flatMap((g) => g.settings))
    .filter((s) => s.level <= MINI_VIEW_LEVEL)
    .map((s) => s.id)
    .sort();
  assert.deepEqual(miniIds, [
    'bl_fontR',
    'c_doublecolumn',
    'c_verticalrule',
    'ecb_pagesize',
    'r_book',
    's_fontsize',
    't_chapfrom',
    't_chapto',
  ]);
  const page = findSetting(real, 'ecb_pagesize');
  assert.equal(page?.label, 'Page size:');
  assert.equal(page?.default, '148mm, 210mm (A5)');
  assert.ok(findSetting(real, 'bl_fontR'), 'Body text (regular) is there');
});

// The bridge accepts only the settings the dialog offers, and names them by the dialog's labels
const bridgeSettings = path.join(here, '..', 'engine', 'bridge', 'view_settings.json');
test(
  "the bridge's setting list is the dialog's: same keys, same labels",
  { skip: !existsSync(generated) },
  () => {
    const raw = JSON.parse(readFileSync(generated, 'utf8'));
    const fromSchema = Object.fromEntries(
      raw.tabs.flatMap((t) =>
        t.groups.flatMap((g) => g.settings.map((s) => [s.key, s.label.replace(/:$/, '')])),
      ),
    );
    const { settings } = JSON.parse(readFileSync(bridgeSettings, 'utf8'));
    assert.deepEqual(settings, fromSchema);
    assert.equal(settings['config/pwd'], undefined);
    assert.equal(settings['config/texperthacks'], undefined);
  },
);

// the kinds PTXprint draws in code or with its own widgets
const EXTRA = toViewsSchema({
  source: { ptxprintCommit: 'x' },
  levels: [{ level: 2, label: 'Mini', ptxLabel: 'Mini View' }],
  tabs: [
    {
      id: 'tb_Layout',
      label: 'Layout',
      level: 2,
      groups: [
        {
          id: 'fr_pageSetup',
          label: 'Page setup',
          level: 2,
          settings: [
            {
              id: 'c_noGrid',
              key: 'document/nogrid',
              kind: 'switch',
              label: 'Align text to baseline',
              onLabel: 'Variable line spacing',
              level: 2,
              default: 'False',
              alsoSets: ['document/varlinespacing', 'paper/allowunbalanced'],
            },
            {
              id: 'c_variableLineSpacing',
              key: 'document/varlinespacing',
              kind: 'check',
              label: 'Fill columns',
              level: 2,
              default: 'False',
              requires: { key: 'document/nogrid', values: ['True'] },
            },
            {
              id: 'c_allowUnbalanced',
              key: 'paper/allowunbalanced',
              kind: 'check',
              label: 'Allow unbalanced columns',
              level: 2,
              default: 'False',
            },
            {
              id: 'col_thumbback',
              key: 'thumbtabs/background',
              kind: 'colour',
              label: 'Tab color',
              level: 2,
              default: 'rgb(0,0,0)',
            },
            {
              id: 'textv_copyright',
              key: 'project/copyright',
              kind: 'multiline',
              label: 'Copyright text',
              level: 2,
            },
          ],
        },
        {
          id: 'scr_complexScripts',
          label: 'Complex scripts',
          level: 2,
          expandable: true,
          settings: [
            {
              id: 'fcb_script',
              key: 'document/script',
              kind: 'choice',
              label: 'Text script',
              level: 2,
              default: 'Latn',
              options: [
                { value: 'Latn', label: 'Latin' },
                { value: 'Mymr', label: 'Myanmar (Burmese)' },
              ],
            },
            {
              id: 'c_scrmymrSyllable',
              key: 'scripts/mymr/syllables',
              kind: 'check',
              label: 'Syllable line breaking',
              level: 2,
              default: 'False',
              requires: { key: 'document/script', values: ['Mymr'] },
            },
          ],
        },
      ],
    },
  ],
});
const S2 = settingsByKey(EXTRA);

test('extra kinds parse: switch, colour, text area, requirements, linked keys, expandable groups', () => {
  const sw = findSetting(EXTRA, 'c_noGrid');
  assert.equal(sw?.kind, 'switch');
  assert.equal(sw?.onLabel, 'Variable line spacing');
  assert.deepEqual(sw?.alsoSets, ['document/varlinespacing', 'paper/allowunbalanced']);
  assert.equal(findSetting(EXTRA, 'col_thumbback')?.kind, 'colour');
  assert.equal(findSetting(EXTRA, 'textv_copyright')?.kind, 'multiline');
  assert.deepEqual(findSetting(EXTRA, 'c_variableLineSpacing')?.requires, {
    key: 'document/nogrid',
    values: ['True'],
  });
  assert.equal(EXTRA.tabs[0].groups[1].expandable, true);
  assert.equal(EXTRA.tabs[0].groups[0].expandable, undefined);
});

test('colours: typed as #rrggbb, #rgb or rgb(), kept in PTXprint form rgb(r,g,b)', () => {
  assert.equal(parseColour('#1C71D8'), 'rgb(28,113,216)');
  assert.equal(parseColour('#fff'), 'rgb(255,255,255)');
  assert.equal(parseColour(' rgb( 26, 95 ,180 ) '), 'rgb(26,95,180)');
  assert.equal(parseColour('rgb(256,0,0)'), undefined);
  assert.equal(parseColour('red'), undefined);
  assert.equal(parseColour('#12345'), undefined);
  assert.equal(colourHex('rgb(28,113,216)'), '#1c71d8');
  assert.equal(colourHex('nope'), undefined);
  assert.ok(sameValue('colour', '#000000', 'rgb(0,0,0)'));
  assert.ok(!sameValue('colour', '#000001', 'rgb(0,0,0)'));
  assert.ok(sameValue('multiline', 'a\r\nb\n', 'a\nb'));
  assert.ok(sameValue('switch', 'true', 'True'));
});

test('a colour box: #rrggbb can be typed (no #rgb on the way is recorded, nor shown as rgb())', () => {
  // Typing #1c71d8 one key at a time: only the whole colour is recorded
  const typed = ['#', '#1', '#1c', '#1c7', '#1c71', '#1c71d', '#1c71d8'];
  assert.deepEqual(
    typed.map((t) => colourToRecord(t, false)),
    [undefined, undefined, undefined, undefined, undefined, undefined, 'rgb(28,113,216)'],
  );
  assert.equal(colourToRecord('#1c7', true), 'rgb(17,204,119)', 'a #rgb is recorded on leaving');
  assert.equal(colourToRecord('rgb(1,2,3)', false), 'rgb(1,2,3)');
  assert.equal(colourToRecord('nope', true), undefined);
  // The recorded value comes back as rgb(): the box keeps what was typed
  assert.equal(colourText('#1c71d8', 'rgb(28,113,216)'), '#1c71d8');
  assert.equal(colourText('#1c7', 'rgb(17,204,119)'), '#1c7');
  // Another colour (a swatch, Reset) or a half-typed one: the box shows the value
  assert.equal(colourText('#1c71d8', 'rgb(0,0,0)'), 'rgb(0,0,0)');
  assert.equal(colourText('#1c7', 'rgb(28,113,216)'), 'rgb(28,113,216)');
  assert.equal(colourText('#1c71', 'rgb(28,113,216)'), 'rgb(28,113,216)');
});

test('the baseline switch sets Fill columns and Allow unbalanced columns with it, as PTXprint does', () => {
  const sw = findSetting(EXTRA, 'c_noGrid');
  const on = withChange({}, sw, {}, 'True', S2);
  assert.deepEqual(on, {
    'document/nogrid': 'True',
    'document/varlinespacing': 'True',
    'paper/allowunbalanced': 'True',
  });
  // back off: a value equal to the saved one is no change (Allow unbalanced is saved as True here)
  assert.deepEqual(withChange(on, sw, { 'paper/allowunbalanced': 'True' }, 'False', S2), {
    'paper/allowunbalanced': 'False',
  });
  // without the key map nothing else changes
  assert.deepEqual(withChange({}, sw, {}, 'True'), { 'document/nogrid': 'True' });
});

test('a setting PTXprint uses only with another one says which, and is used once that changes', () => {
  const fill = findSetting(EXTRA, 'c_variableLineSpacing');
  const off = unmetRequirement(fill, S2, {}, {});
  assert.equal(off?.on.id, 'c_noGrid');
  assert.deepEqual(off?.values, ['True']);
  assert.equal(unmetRequirement(fill, S2, { 'document/nogrid': 'True' }, {}), undefined);
  assert.equal(unmetRequirement(fill, S2, {}, { 'document/nogrid': 'true' }), undefined);
  const myanmar = findSetting(EXTRA, 'c_scrmymrSyllable');
  assert.equal(unmetRequirement(myanmar, S2, {}, {})?.on.label, 'Text script');
  assert.equal(unmetRequirement(myanmar, S2, {}, { 'document/script': 'Mymr' }), undefined);
  assert.equal(unmetRequirement(findSetting(EXTRA, 'col_thumbback'), S2, {}, {}), undefined);
});

test(
  'the generated schema has what PTXprint builds in code',
  { skip: !existsSync(generated) },
  () => {
    const raw = JSON.parse(readFileSync(generated, 'utf8'));
    const real = toViewsSchema(raw);
    const tab = (id) => real.tabs.find((t) => t.id === id);
    // TeXpert: Advanced tab, Regular view, one expandable group per category (texpert.py)
    const texpert = tab('tb_Advanced').groups.filter((g) => g.id.startsWith('ex_texpert'));
    assert.equal(texpert.length, 10); // Preview pane hidden: it configures PTXprint's own preview window
    assert.ok(texpert.every((g) => g.expandable && g.level === 5));
    const pff = findSetting(real, 's_pagefullfactor');
    assert.equal(pff?.key, 'texpert/pagefullfactor');
    assert.equal(pff?.label, 'Page full factor');
    assert.equal(pff?.default, '0.65');
    assert.deepEqual([pff?.min, pff?.max], [0.3, 0.9]);
    assert.equal(findSetting(real, 'fcb_bookstartpage')?.options?.length, 3);
    // Complex scripts on Fonts+script, each for its scripts
    const scripts = tab('tb_Font').groups.find((g) => g.id === 'scr_complexScripts');
    assert.ok(scripts?.expandable);
    assert.deepEqual(findSetting(real, 'c_scrmymrSyllable')?.requires, {
      key: 'document/script',
      values: ['Mymr'],
    });
    assert.ok(
      (findSetting(real, 'fcb_script')?.options?.length ?? 0) > 100,
      'every script PTXprint lists',
    );
    // the other kinds, and the switch's side effects
    ['col_thumbback', 'col_ndiffColor', 'col_odiffColor', 'col_spotColor', 'col_noteLines'].forEach(
      (id) => assert.equal(findSetting(real, id)?.kind, 'colour', id),
    );
    assert.equal(findSetting(real, 'textv_copyright')?.key, 'project/copyright');
    assert.equal(findSetting(real, 'textv_colophon')?.key, 'project/colophontext');
    assert.deepEqual(findSetting(real, 'c_noGrid')?.alsoSets, [
      'document/varlinespacing',
      'paper/allowunbalanced',
    ]);
    // PTXprint never shows the cross-reference source radios (a hidden, disabled box)
    assert.ok(!JSON.stringify(raw).includes('xrSource'));
    const { checks } = JSON.parse(readFileSync(bridgeSettings, 'utf8'));
    assert.equal(checks['project/copyright'].kind, 'multiline');
    assert.equal(checks['thumbtabs/background'].kind, 'colour');
    assert.deepEqual(checks['texpert/bookstartpage'].values, ['page', 'multi', 'odd']);
  },
);

test('Save clears only what it sent; a change made meanwhile stays', async () => {
  const { draftAfterSave } = await import('../src/engine/views-model.ts');
  const sent = {
    changes: { a: '1', b: '2' },
    fontFamily: 'Charis SIL',
    extras: { vars: { x: 'y' } },
  };
  assert.equal(draftAfterSave(sent, sent), undefined, 'all sent: nothing left');
  assert.equal(draftAfterSave(undefined, sent), undefined);
  const later = {
    changes: { a: '1', b: '3', c: '4' },
    fontFamily: 'Gentium',
    extras: { vars: { x: 'y' }, files: { 'changes.txt': 'z' } },
  };
  assert.deepEqual(draftAfterSave(later, sent), {
    changes: { b: '3', c: '4' },
    fontFamily: 'Gentium',
    extras: { files: { 'changes.txt': 'z' } },
  });
});

test("plainLabel leaves PTXprint's trailing colon off a label used inside a sentence", () => {
  assert.equal(plainLabel('Page size:'), 'Page size');
  assert.equal(plainLabel('Bold italic'), 'Bold italic');
  assert.equal(plainLabel('Colon (ch:vs)'), 'Colon (ch:vs)');
});
