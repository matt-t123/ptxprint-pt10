// Unit tests for the Styles tab's model (src/panels/styles/styles-model.ts) and its registration.
// Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addProblem,
  checkNumber,
  controlChanged,
  controlDisabled,
  controlLabel,
  controlValue,
  delProblem,
  filterTree,
  firstMatch,
  identityOf,
  newMarkerCode,
  openGroups,
  resetProblem,
  styColour,
  styleOps,
  switchOn,
  toStylesListing,
  treeMarkers,
  withOp,
} from '../src/panels/styles/styles-model.ts';
import { ENGINE_COMMANDS, checkEngineRequest } from '../src/engine/engine-commands.ts';

const SPEC = JSON.parse(
  readFileSync(new URL('../src/ptxprint-styles.json', import.meta.url), 'utf8'),
);
const BRIDGE = JSON.parse(
  readFileSync(new URL('../engine/bridge/style_controls.json', import.meta.url), 'utf8'),
);
const control = (id) => SPEC.controls.find((c) => c.id === id);
const style = (marker, base = {}, sheet = {}, extra = {}) => ({
  marker,
  name: `${marker} - Test`,
  category: 'Other',
  base,
  sheet,
  changed: Object.keys(sheet).filter((k) => sheet[k] !== base[k]),
  inBase: true,
  deletable: false,
  styleType: 'Paragraph',
  nonpublishable: false,
  ...extra,
});

test('the spec has PTXprint style form controls, labels in sentence case, and the bridge the same ids', () => {
  assert.equal(SPEC.level, 5);
  assert.equal(control('s_styFontSize').label, 'Font size factor');
  assert.equal(control('s_styFontSize').labelSwitched, 'Font scale');
  assert.equal(control('c_styAbsoluteLineSpacing').label, 'Use absolute spacing (in pts)');
  assert.equal(control('fcb_stytcVpos').label, 'Vertical position');
  assert.deepEqual(
    control('fcb_styJustification').options.map((o) => o.value),
    ['Justified', 'Left', 'LeftBal', 'Center', 'Right', 'Inner', 'Outer'],
  );
  assert.match(SPEC.buttons.btn_styReset.tooltip, /remove all changes/);
  assert.equal(SPEC.dialog.find((d) => d.key === 'mrktype').options.length, 20);
  for (const c of SPEC.controls) assert.ok(BRIDGE[c.id], c.id);
  assert.equal(SPEC.notBuilt.length, 4);
  assert.ok(!JSON.stringify(SPEC).includes('null'));
});

test('values shown as editMarker shows them: factors, switches, colours, defaults', () => {
  const s1 = style('s1', { fontsize: '12', bold: '', justification: 'Center', spacebefore: '3' });
  assert.equal(controlValue(s1, control('s_styFontSize')), 1);
  assert.equal(controlValue(s1, control('c_styFaceBold')), true);
  assert.equal(controlValue(s1, control('c_styFaceItalic')), false);
  assert.equal(controlValue(s1, control('fcb_styJustification')), 'Center');
  assert.equal(controlValue(s1, control('s_stySpaceBefore')), 0.25);
  assert.equal(controlValue(s1, control('s_styLineSpacing')), 1);
  assert.equal(controlValue(s1, control('s_styNonJustifiedFill')), 0.25);
  const edited = style(
    's1',
    { fontsize: '12', bold: '' },
    { fontsize: '14.4', bold: '-', color: 'x1C71D8' },
  );
  assert.equal(controlValue(edited, control('s_styFontSize')), 1.2);
  assert.equal(controlValue(edited, control('c_styFaceBold')), false);
  assert.equal(controlValue(edited, control('col_styColor')), 'rgb(28,113,216)');
  assert.equal(controlChanged(edited, control('col_styColor')), true);
  assert.equal(controlChanged(edited, control('c_styFaceItalic')), false);
  const fr = style('fr', { fontsize: '12', fontscale: '1' });
  assert.equal(switchOn(fr, 'c_styFontScale'), false); // FontSize wins in the stylesheets
  const scaled = style('xq', { fontscale: '0.8' });
  assert.equal(switchOn(scaled, 'c_styFontScale'), true);
  assert.equal(controlValue(scaled, control('s_styFontSize')), 0.8);
  assert.equal(controlLabel(scaled, control('s_styFontSize')), 'Font scale');
  assert.equal(styColour('0.8 0.8 0.8'), 'rgb(204,204,204)');
  assert.equal(controlValue(style('j', {}), control('fcb_styJustification')), 'Justified');
  assert.equal(
    controlValue(style('j', {}, {}, { nonpublishable: true }), control('c_styTextProperties')),
    false,
  );
});

test('disabled controls say why: \\p sizes, raise under superscript, a non-publishable marker', () => {
  const p = style('p', { fontsize: '12' });
  assert.equal(controlDisabled(p, control('s_styFontSize'), SPEC).reason, 'paragraph');
  assert.equal(controlDisabled(p, control('c_styFaceBold'), SPEC), undefined);
  const v = style('v', { superscript: '' });
  assert.deepEqual(controlDisabled(v, control('s_styRaise'), SPEC), {
    reason: 'superscript',
    label: 'Superscript',
  });
  const np = style('rem', {}, {}, { nonpublishable: true });
  assert.equal(controlDisabled(np, control('c_styFaceBold'), SPEC).reason, 'publishable');
  assert.equal(controlDisabled(np, control('c_styTextProperties'), SPEC), undefined);
  assert.deepEqual(checkNumber(control('s_styFontSize'), '60'), { ok: false, min: 0.1, max: 50 });
  assert.deepEqual(checkNumber(control('s_styFontSize'), '1.234'), { ok: true, value: 1.23 });
  assert.equal(checkNumber(control('s_styRaise'), 'x').ok, false);
});

test('the frames PTXprint opens for a style', () => {
  assert.deepEqual([...openGroups(style('f', {}, {}, { styleType: 'Note' }))].sort(), [
    'ex_styChar',
    'ex_styNote',
    'ex_styPara',
  ]);
  assert.deepEqual(
    [...openGroups(style('bd', {}, {}, { styleType: 'Character' }))],
    ['ex_styChar'],
  );
  assert.ok(openGroups(style('tc1', {}, {}, { styleType: 'Character' })).has('ex_styTable'));
  const sb = openGroups(style('cat:people|esb', {}, {}, { styleType: 'Paragraph' }));
  assert.ok(sb.has('ex_stySB') && !sb.has('ex_styPara'));
});

test('the draft keeps one change per box typed into; Reset drops what it undoes; a new style deleted is gone', () => {
  let ops = withOp([], { op: 'set', marker: 's1', control: 's_styFontSize', value: 1.1 });
  ops = withOp(ops, { op: 'set', marker: 's1', control: 's_styFontSize', value: 1.2 });
  assert.equal(ops.length, 1);
  assert.equal(ops[0].value, 1.2);
  ops = withOp(ops, { op: 'set', marker: 'f', control: 't_styCallerStyle', value: 'v' });
  ops = withOp(ops, { op: 'reset', marker: 's1' });
  assert.deepEqual(
    ops.map((o) => `${o.op}:${o.marker}`),
    ['set:f', 'reset:s1'],
  );
  const add = {
    op: 'add',
    marker: 'zpeople',
    from: 'nd',
    name: 'zpeople - People',
    description: '',
    endMarker: '',
    type: 'char',
  };
  let more = withOp(ops, add);
  more = withOp(more, { op: 'set', marker: 'zpeople', control: 'c_styFaceBold', value: true });
  more = withOp(more, { op: 'del', marker: 'zpeople' });
  assert.deepEqual(more, ops);
  assert.equal(withOp([add], { op: 'del', marker: 'zpeople' }), undefined);
  assert.deepEqual(styleOps({ styles: ops }), ops);
  assert.deepEqual(styleOps({}), []);
});

test("search and the markers-in-books filter work on PTXprint's tree", () => {
  const tree = [
    {
      label: 'Paragraphs',
      children: [
        {
          label: 'p - Paragraph - Normal',
          marker: 'p',
          children: [
            {
              label: 'pi - Paragraph - Indented',
              marker: 'pi',
              children: [{ label: 'pi1 - Indented 1', marker: 'pi1' }],
            },
          ],
        },
        { label: 'm - Paragraph - Margin', marker: 'm' },
      ],
    },
    { label: 'Footnotes', children: [{ label: 'f...f* - Footnote', marker: 'f' }] },
  ];
  assert.deepEqual(treeMarkers(filterTree(tree, '\\pi')), ['p', 'pi', 'pi1']);
  assert.deepEqual(treeMarkers(filterTree(tree, 'footnote')), ['f']);
  assert.equal(firstMatch(tree, '\\M'), 'm');
  assert.equal(firstMatch(tree, 'indented'), 'pi');
  // a marker under a parent the books don't use is hidden with it, as in PTXprint
  const inBooks = filterTree(tree, '', new Set(['p', 'pi1', 'f']));
  assert.deepEqual(treeMarkers(inBooks), ['p', 'f']);
  assert.deepEqual(
    inBooks.map((r) => r.label),
    ['Paragraphs', 'Footnotes'],
  );
});

test('Add and Edit: the marker PTXprint makes, refusals, the fields filled in', () => {
  const styles = [style('p'), style('zpeople')];
  assert.equal(newMarkerCode(' \\zpeople2 '), 'zpeople2');
  assert.equal(newMarkerCode('\\a\\b'), 'a|b');
  assert.equal(addProblem('', styles), 'empty');
  assert.equal(addProblem('\\zpeople', styles), 'exists');
  assert.equal(addProblem('z people', styles), 'spaces');
  assert.equal(addProblem('zplace', styles), undefined);
  const id = identityOf(
    style('zx', { name: 'zx - Old' }, { name: 'zx - New', description: 'd', mrktype: 'char' }),
  );
  assert.deepEqual(id, { name: 'zx - New', description: 'd', endMarker: '', type: 'char' });
});

test('engine commands: listStyles and markersInBooks are read commands; a reply becomes a listing', () => {
  assert.deepEqual(ENGINE_COMMANDS.listStyles, { access: 'read' });
  assert.deepEqual(ENGINE_COMMANDS.markersInBooks, { access: 'read' });
  const r = checkEngineRequest({
    command: 'listStyles',
    projectId: 'x',
    config: 'Default',
    styles: [],
    projectDir: 'C:\\x',
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.fields, { config: 'Default', styles: [] });
  assert.equal(toStylesListing({ ok: true }), undefined);
  assert.equal(toStylesListing({ styles: [], tree: [] }).styles.length, 0);
});

test('Del and Reset say why they are unavailable: not added here, not in the stylesheets, no changes', () => {
  assert.equal(delProblem(style('p')), 'notYours');
  assert.equal(delProblem(style('zpeople', {}, {}, { deletable: true, inBase: false })), undefined);
  assert.equal(resetProblem(style('zpeople', {}, {}, { inBase: false })), 'notInBase');
  assert.equal(resetProblem(style('p')), 'noChanges');
  assert.equal(resetProblem(style('p', {}, { bold: '' })), undefined);
});
