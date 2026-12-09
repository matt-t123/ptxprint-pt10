// Unit tests for what scripts/extract-views.py writes (src/ptxprint-views.json, the bridge's
// view_settings.json), checked against PTXprint's own source where the engine is there.
// Run with `node --test test/extract-views.test.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const generated = path.join(here, '..', 'src', 'ptxprint-views.json');
const bridgeSettings = path.join(here, '..', 'engine', 'bridge', 'view_settings.json');
const pkg = path.join(here, '..', 'engine', 'ptxprint', 'python', 'lib', 'ptxprint');
const gtkview = path.join(pkg, 'gtkview.py');
const modelmap = path.join(pkg, 'modelmap.py');

const noSchema = { skip: !existsSync(generated) };
const schema = existsSync(generated) ? JSON.parse(readFileSync(generated, 'utf8')) : { tabs: [] };
const settings = schema.tabs.flatMap((t) =>
  t.groups.flatMap((g) => g.settings.map((s) => ({ ...s, tab: t.id }))),
);
const byId = new Map(settings.map((s) => [s.id, s]));
const byKey = new Map(settings.map((s) => [s.key, s]));
const notBuilt = schema.tabs.flatMap((t) => t.notBuilt.map((n) => ({ ...n, tab: t.id })));

/** A view list from gtkview.py (`_name = """...""".split()`) */
function viewList(name) {
  const src = readFileSync(gtkview, 'utf8');
  const m = new RegExp(`^${name} = """([\\s\\S]*?)"""`, 'm').exec(src);
  assert.ok(m, `${name} is in gtkview.py`);
  return new Set(m[1].split(/\s+/).filter(Boolean));
}

test(
  "Mini view is PTXprint's _ui_minimal",
  { skip: !existsSync(gtkview) || !existsSync(generated) },
  () => {
    const minimal = viewList('_ui_minimal');
    const inList = (s) =>
      s.kind === 'radio'
        ? (s.options ?? []).some((o) => minimal.has(`${s.id}_${o.value}`))
        : minimal.has(s.id);
    const mini = settings
      .filter((s) => s.level <= 2)
      .map((s) => s.id)
      .sort();
    // every Mini setting is in _ui_minimal, and every built setting _ui_minimal lists on a Mini tab is Mini
    assert.ok(mini.length > 0);
    mini.forEach((id) => assert.ok(inList(byId.get(id)), `${id} is in _ui_minimal`));
    const expected = settings
      .filter((s) => minimal.has(s.tab) && inList(s))
      .map((s) => s.id)
      .sort();
    assert.deepEqual(mini, expected);
  },
);

const PREVIEW_PANE = [
  'autoupdatedelay',
  'shrinktextstep',
  'shrinktextlimit',
  'expandtextstep',
  'expandtextlimit',
  'spaceEms',
  'charSpaceEms',
  'collisionPrecise',
  'paddingwidth',
  'riverthreshold',
  'riverminmaxwidth',
  'riverminwidth',
  'rivergap',
  'riveroverlap',
];

test("TeXpert's Preview pane settings are not built, and say why", noSchema, () => {
  PREVIEW_PANE.forEach((ident) => {
    assert.equal(byKey.get(`texpert/${ident}`), undefined, `texpert/${ident} is not a setting`);
    const nb = notBuilt.find((n) => n.id.endsWith(`_${ident}`));
    assert.equal(nb?.why, "PTXprint's own preview window; not used here", ident);
    assert.equal(nb?.tab, 'tb_Advanced');
  });
  assert.ok(!schema.tabs.some((t) => t.groups.some((g) => g.id === 'ex_texpertPRV')));
  // the other TeXpert categories are still there
  assert.ok(settings.some((s) => s.key.startsWith('texpert/')));
  const { settings: offered } = JSON.parse(readFileSync(bridgeSettings, 'utf8'));
  PREVIEW_PANE.forEach((ident) => assert.equal(offered[`texpert/${ident}`], undefined));
});

// File choosers: the key PTXprint's modelmap.py saves each to, and what it takes
const PATHS = {
  btn_selectWatermarkPDF: ['paper/watermarkpdf', 'pdf'],
  btn_selectDiffPDF: ['document/diffpdf', 'pdf'],
  btn_selectFrontPDFs: ['project/frontincludes', 'pdfs'],
  btn_selectBackPDFs: ['project/backincludes', 'pdfs'],
  btn_selectPageBorderPDF: ['fancy/pageborderpdf', 'pdf'],
  btn_selectSectionHeaderPDF: ['fancy/sectionheaderpdf', 'pdf'],
  btn_selectEndOfBookPDF: ['fancy/endofbookpdf', 'pdf'],
  btn_selectVerseDecorator: ['fancy/versedecoratorpdf', 'pdf'],
  btn_selectFigureFolder: ['document/customfigfolder', 'folder'],
  btn_selectXrFile: ['project/selectxrfile', 'xrf'],
};

test('file choosers are path settings with a kind and the ptxprint.cfg key', noSchema, () => {
  const paths = settings.filter((s) => s.kind === 'path');
  assert.deepEqual(paths.map((s) => s.id).sort(), Object.keys(PATHS).sort());
  const { settings: offered, checks } = JSON.parse(readFileSync(bridgeSettings, 'utf8'));
  const map = existsSync(modelmap) ? readFileSync(modelmap, 'utf8') : undefined;
  paths.forEach((s) => {
    const [key, pathKind] = PATHS[s.id];
    assert.equal(s.key, key, s.id);
    assert.equal(s.pathKind, pathKind, s.id);
    assert.ok(['pdf', 'pdfs', 'folder', 'xrf', 'sfm'].includes(s.pathKind));
    assert.ok(
      s.label && !/select\.\.\.|choose\.\.\./i.test(s.label),
      `${s.id} has a label: ${s.label}`,
    );
    assert.ok(s.tooltip, `${s.id} has a tooltip`);
    assert.equal(s.default, undefined);
    assert.ok(!notBuilt.some((n) => n.id === s.id), `${s.id} is no longer under notBuilt`);
    assert.equal(offered[key], s.label.replace(/:$/, ''));
    assert.deepEqual(checks[key], { kind: 'path', pathKind });
    // the key PTXprint's own Save writes for this control
    if (map) assert.match(map, new RegExp(`"${key}":\\s*\\("${s.id}"`), `${key} saves ${s.id}`);
  });
  assert.equal(byId.get('btn_selectWatermarkPDF').label, 'Select watermark to apply');
  assert.equal(byId.get('btn_selectDiffPDF').label, 'Compare with a previous PDF:');
});

test(
  'the six small settings the design leaves out are not built, and are not in the dialog',
  noSchema,
  () => {
    // Lines per page (read-out) and Layout only (c_noupdate) have no ptxprint.cfg key: no schema entry at all
    for (const id of ['c_useEngLinks', 'c_noInternet', 'c_testrecording', 'btn_runTutorial'])
      assert.ok(
        notBuilt.some((n) => n.id === id),
        `${id} is under notBuilt`,
      );
    for (const id of [
      'c_useEngLinks',
      'c_noInternet',
      'c_testrecording',
      'btn_runTutorial',
      'c_noupdate',
      'l_linesOnPage',
      'l_linesOnPageLabel',
    ])
      assert.ok(!byId.has(id), `${id} is not a setting in the dialog`);
    // Unbalanced lines (max) IS built, so it is not one of the six
    assert.ok(byId.has('s_bottomrag'));
    const ui = readFileSync(
      path.join(here, '..', 'contributions', 'localizedStrings.json'),
      'utf8',
    );
    assert.ok(!/Layout only|Lines per page|English links|internet use|Test recording/i.test(ui));
  },
);

test(
  "Strong's index, Cover wizard, Printers and custom scripts are not built, and say why",
  noSchema,
  () => {
    const why = (id) => notBuilt.find((n) => n.id === id)?.why;
    assert.equal(
      why('btn_strongsGenerate'),
      'Not built: writes a book into the project',
    );
    assert.equal(why('btn_coverGenerate'), 'Deferred');
    const printers = notBuilt.filter((n) => n.tab === 'tb_Printers');
    assert.ok(printers.length > 0);
    printers.forEach((n) => assert.equal(n.why, 'Deferred', n.id));
    assert.ok(!settings.some((s) => s.tab === 'tb_Printers'));
    assert.match(why('btn_selectScript'), /custom scripts never run/);
    // Custom scripts never run, and a Bible module would never be printed (What to export chooses)
    ['c_processScript', 'r_when2processScript'].forEach((id) => {
      assert.equal(
        why(id),
        "Custom scripts don't run in Paratext 10 (they could run any program)",
        id,
      );
      assert.ok(!settings.some((s) => s.id === id), id);
    });
    assert.match(why('btn_chooseBibleModule'), /What to export chooses the books/);
    assert.ok(!settings.some((s) => s.key === 'project/modulefile'));
  },
);

/** The setting a requirement names, and its values */
function req(id, which = 'requires') {
  const s = byId.get(id);
  assert.ok(s, `${id} is a setting`);
  const r = which === 'requires' ? s.requires : s.requiresAlso;
  return r;
}

test("PTXprint's enable/disable rules are requirements on the right control", noSchema, () => {
  const on = (id) => byKey.get(req(id).key)?.id;
  // _sensitivities: a check box enables
  assert.equal(on('s_pagegutter'), 'c_pagegutter');
  assert.deepEqual(req('s_pagegutter').values, ['True']);
  assert.match(req('s_pagegutter').source, /^gtkview\.py:\d+$/);
  assert.equal(on('c_verticalrule'), 'c_doublecolumn');
  assert.equal(on('btn_selectWatermarkPDF'), 'c_applyWatermark');
  assert.equal(on('btn_selectFrontPDFs'), 'c_inclFrontMatter');
  // the innermost first; the others PTXprint also needs follow
  assert.equal(on('t_fncallers'), 'c_fnautocallers');
  assert.deepEqual(
    req('t_fncallers', 'also').map((r) => byKey.get(r.key)?.id),
    ['c_includeFootnotes'],
  );
  // a radio button's list: the radio group with that value; every button of a group: the group
  assert.equal(on('btn_selectPageBorderPDF'), 'r_border');
  assert.deepEqual(req('btn_selectPageBorderPDF').values, ['pdf']);
  assert.deepEqual(
    req('btn_selectPageBorderPDF', 'also').map((r) => byKey.get(r.key)?.id),
    ['c_inclPageBorder', 'c_useOrnaments'],
  );
  assert.equal(on('r_CVsep'), 'c_rangeShowVerse');
  // a container (gr_mainBodyText) disables the settings in it
  assert.equal(on('c_justify'), 'c_mainBodyText');
  // _nonsensitivities: a check box disables
  assert.equal(on('c_hangpoetry'), 'c_marginalverses');
  assert.deepEqual(req('c_hangpoetry').values, ['False']);
  // both tables on one radio group: Space between notes is off only for Blend
  assert.equal(on('s_internote'), 'r_xrpos');
  assert.ok(!req('s_internote').values.includes('blend'));
  assert.ok(
    req('s_internote').values.includes('centre') && req('s_internote').values.includes('below'),
  );
  // rules in PTXprint's handlers
  assert.equal(on('c_variableLineSpacing'), 'c_noGrid');
  assert.equal(on('col_spotColor'), 'fcb_outputFormat');
  assert.equal(on('btn_selectXrFile'), 'fcb_xRefExtListSource');
  assert.deepEqual(req('btn_selectXrFile').values, ['custom']);
  assert.deepEqual(req('c_strongsShowNums').values, ['strongs_all', 'strongs_proj']);
  // every requirement names a built setting and a value it can have
  settings.forEach((s) =>
    [s.requires, ...(s.requiresAlso ?? [])].filter(Boolean).forEach((r) => {
      const c = byKey.get(r.key);
      assert.ok(c, `${s.id} depends on a setting: ${r.key}`);
      assert.notEqual(c.id, s.id);
      assert.ok(r.values.length > 0);
      if (c.kind === 'check' || c.kind === 'switch')
        r.values.forEach((v) => assert.ok(['True', 'False'].includes(v), `${s.id}: ${v}`));
      if (c.kind === 'radio' || (c.kind === 'choice' && c.options))
        r.values.forEach((v) =>
          assert.ok(
            c.options.some((o) => o.value === v),
            `${s.id}: ${v}`,
          ),
        );
    }),
  );
});

test('rules that cannot be expressed are listed with their gtkview.py line', noSchema, () => {
  const rows = schema.rulesNotApplied;
  assert.ok(Array.isArray(rows) && rows.length > 0);
  rows.forEach((r) => {
    assert.match(r.source, /^gtkview\.py:\d+$/);
    assert.ok(r.why);
  });
  const fnpos = rows.find((r) => r.controller === 'c_doublecolumn');
  assert.deepEqual(fnpos?.targets, ['r_fnpos_column']);
  if (existsSync(gtkview)) {
    const lines = readFileSync(gtkview, 'utf8').split(/\r?\n/);
    const n = Number(fnpos.source.split(':')[1]);
    assert.match(lines[n - 1], /"c_doublecolumn"/);
  }
});
