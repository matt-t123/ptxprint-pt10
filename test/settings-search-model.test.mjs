// Unit tests for Search for settings (src/engine/settings-search-model.ts). Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dialogSchema } from '../src/engine/dialog-schema-model.ts';
import {
  buildSearchIndex,
  chooseTarget,
  levelFor,
  moveActive,
  opensSearch,
  searchIsOpen,
  searchSettings,
  shownFrom,
} from '../src/engine/settings-search-model.ts';
import {
  SCOPE_GROUP_ID,
  isDrawnByPanel,
  toViewsSchema,
  visibleGroups,
  visibleSettings,
} from '../src/engine/views-model.ts';

const SCHEMA = dialogSchema(
  toViewsSchema(
    JSON.parse(readFileSync(new URL('../src/ptxprint-views.json', import.meta.url), 'utf8')),
  ),
);
const PANEL = [
  {
    id: 'pic-generate',
    label: 'Generate picture list',
    tabId: 'tb_Pictures',
    level: 5,
    elementId: 'ptx-pic-generate',
  },
  { id: 'help-tidy', label: 'Tidy up', tabId: 'tb_Help', level: 2, elementId: 'ptx-help-tidy' },
  {
    id: 'act-top',
    label: 'Fine tune top margin',
    tabId: 'tb_Layout',
    groupId: 'fr_margins',
    level: 5,
    elementId: 'ptx-act-btn_adjust_top',
  },
  { id: 'lost', label: 'Nowhere', tabId: 'tb_Gone', level: 2, elementId: 'x' },
];
const INDEX = buildSearchIndex(
  SCHEMA,
  PANEL,
  (g, s) => g.id === SCOPE_GROUP_ID || isDrawnByPanel(g, s),
);
const find = (word) => searchSettings(INDEX, word);

test('fewer than two letters list nothing; spaces do not count', () => {
  assert.equal(searchIsOpen('m'), false);
  assert.equal(searchIsOpen(' m '), false);
  assert.equal(searchIsOpen('ma'), true);
  assert.deepEqual(find('m'), []);
});

test('"margin" finds Side margin width on Layout, shown from Basic', () => {
  const hit = find('margin').find((h) => h.id === 's_margins');
  assert.ok(hit);
  assert.equal(hit.label, 'Side margin width (mm)');
  assert.equal(hit.tabId, 'tb_Layout');
  assert.equal(hit.level, 4);
  assert.equal(hit.selector, '[data-ptx-setting="s_margins"]');
  assert.equal(shownFrom(SCHEMA, hit, 2), 'Basic');
  assert.equal(shownFrom(SCHEMA, hit, 4), undefined);
});

test('matching ignores case and surrounding spaces, and is by label only', () => {
  assert.deepEqual(
    find('  MARGIN ').map((h) => h.key),
    find('margin').map((h) => h.key),
  );
  assert.deepEqual(find('zzzzqq'), []);
});

test('every tab with settings is searched, hidden ones too, none twice', () => {
  const tabs = new Set(INDEX.map((h) => h.tabId));
  for (const t of SCHEMA.tabs)
    if (t.groups.some((g) => g.settings.length)) assert.ok(tabs.has(t.id), t.id);
  assert.equal(new Set(INDEX.map((h) => h.key)).size, INDEX.length);
  assert.ok(!tabs.has('tb_Basic'), 'the Basic tab is gone');
  assert.ok(!tabs.has('tb_Gone'), 'a panel entry for a tab the dialog lacks is dropped');
});

test('what the panels draw themselves is found, with its tab and frame', () => {
  const pic = find('picture list')[0];
  assert.equal(pic.tabId, 'tb_Pictures');
  assert.equal(pic.selector, '#ptx-pic-generate');
  assert.equal(pic.level, 5);
  const top = find('top margin')[0];
  assert.equal(top.groupLabel, 'Margins');
  assert.equal(shownFrom(SCHEMA, find('tidy')[0], 2), undefined);
});

test('a hit is listed only when the dialog really draws it at its level', () => {
  const settingsAt = (level) =>
    new Set(
      SCHEMA.tabs.flatMap((t) =>
        visibleGroups(t, level).flatMap((g) =>
          visibleSettings(g, level).map((s) => `${t.id}/${g.id}/${s.id}`),
        ),
      ),
    );
  for (const l of SCHEMA.levels) {
    const drawn = settingsAt(l.level);
    for (const hit of INDEX.filter((h) => !h.key.startsWith('panel/') && h.level <= l.level))
      assert.ok(drawn.has(hit.key), `${hit.key} at ${l.label}`);
  }
});

test('the target level is the lowest that shows it, and only moves up', () => {
  const hit = find('margin').find((h) => h.id === 's_margins');
  assert.deepEqual(chooseTarget(SCHEMA, hit, 2), {
    level: 4,
    switchedTo: 'Basic',
    tabId: 'tb_Layout',
  });
  assert.deepEqual(chooseTarget(SCHEMA, hit, 5), { level: 5, tabId: 'tb_Layout' });
  const pic = find('picture list')[0];
  assert.deepEqual(chooseTarget(SCHEMA, pic, 4), {
    level: 5,
    switchedTo: 'Regular',
    tabId: 'tb_Pictures',
  });
  assert.equal(levelFor(SCHEMA, 3), 4);
  assert.equal(levelFor(SCHEMA, 99), 6);
});

test('arrows stop at the ends of the list', () => {
  assert.equal(moveActive(0, 'ArrowUp', 3), 0);
  assert.equal(moveActive(0, 'ArrowDown', 3), 1);
  assert.equal(moveActive(2, 'ArrowDown', 3), 2);
  assert.equal(moveActive(0, 'ArrowDown', 0), 0);
});

test('no more than 40 are listed', () => {
  assert.ok(find('se').length <= 40);
});

test('Ctrl+F opens the search, but not while a dialog is open', () => {
  const key = (over = {}) => ({
    key: 'f',
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...over,
  });
  assert.equal(opensSearch(key(), false), true);
  assert.equal(opensSearch(key({ key: 'F' }), false), true);
  assert.equal(opensSearch(key({ ctrlKey: false, metaKey: true }), false), true);
  assert.equal(opensSearch(key(), true), false);
  assert.equal(opensSearch(key({ ctrlKey: false }), false), false);
  assert.equal(opensSearch(key({ shiftKey: true }), false), false);
  assert.equal(opensSearch(key({ key: 'g' }), false), false);
});
