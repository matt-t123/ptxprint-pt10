// Unit tests for the dialog frame's models: tab overflow, the divider, the tabs the design draws.
// Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fitTabs } from '../src/engine/tab-overflow-model.ts';
import {
  clampSplit,
  DEFAULT_SPLIT,
  splitAfterKey,
  splitFromPointer,
} from '../src/engine/split-model.ts';
import { dialogSchema } from '../src/engine/dialog-schema-model.ts';
import { progressStep } from '../src/engine/progress-model.ts';
import { toViewsSchema, visibleGroups, visibleTabs } from '../src/engine/views-model.ts';

const IDS = ['a', 'b', 'c', 'd', 'e'];
const WIDTHS = [96, 96, 96, 96, 96]; // 100 each with the gap

test('every tab fits: no More tabs menu', () => {
  assert.deepEqual(fitTabs(IDS, WIDTHS, 600, 'a'), { shown: IDS, hidden: [] });
});

test('a narrow row keeps the first tabs and moves the rest to More tabs', () => {
  const fit = fitTabs(IDS, WIDTHS, 350, 'a');
  assert.deepEqual(fit.shown, ['a', 'b', 'c']);
  assert.deepEqual(fit.hidden, ['d', 'e']);
});

test('the selected tab is always visible, taking the last place', () => {
  const fit = fitTabs(IDS, WIDTHS, 350, 'e');
  assert.deepEqual(fit.shown, ['a', 'b', 'e']);
  assert.deepEqual(fit.hidden, ['c', 'd']);
});

test('even a tiny row shows one tab: the selected one', () => {
  assert.deepEqual(fitTabs(IDS, WIDTHS, 20, 'c'), { shown: ['c'], hidden: ['a', 'b', 'd', 'e'] });
  assert.deepEqual(fitTabs(IDS, WIDTHS, 20, undefined).shown, ['a']);
});

test('the divider starts at 55/45 and either side can go to nothing', () => {
  assert.equal(DEFAULT_SPLIT, 55);
  assert.equal(splitFromPointer(-50, 0, 1000), 0);
  assert.equal(splitFromPointer(5000, 0, 1000), 100);
  assert.equal(splitFromPointer(300, 100, 1000), 20);
  assert.equal(splitFromPointer(300, 100, 0), DEFAULT_SPLIT);
  assert.equal(clampSplit(Number.NaN), DEFAULT_SPLIT);
});

test('arrow keys move the divider in steps and stop at the ends', () => {
  assert.equal(splitAfterKey(55, 'ArrowLeft'), 50);
  assert.equal(splitAfterKey(55, 'ArrowRight'), 60);
  assert.equal(splitAfterKey(2, 'ArrowLeft'), 0);
  assert.equal(splitAfterKey(98, 'ArrowRight'), 100);
  assert.equal(splitAfterKey(55, 'a'), 55);
});

const generated = new URL('../src/ptxprint-views.json', import.meta.url);
test('the design draws no Basic tab and no Transcelerator group', () => {
  const real = dialogSchema(toViewsSchema(JSON.parse(readFileSync(generated, 'utf8'))));
  const ids = real.tabs.map((t) => t.id);
  assert.ok(!ids.includes('tb_Basic'));
  assert.equal(ids[0], 'tb_Layout', 'Layout is the first tab');
  assert.ok(
    !real.tabs.some((t) => t.groups.some((g) => g.id === 'fr_txlQuestions')),
    'no Transcelerator group',
  );
  assert.deepEqual(
    visibleTabs(real, 2).map((t) => t.label),
    ['Layout', 'Fonts+script'],
  );
  const layout = real.tabs[0];
  assert.equal(layout.groups[0].id, 'fr_savedLayout', 'Notes at the top of Layout');
  assert.equal(layout.groups.at(-1)?.id, 'ex_copyright', 'Copyright and licensing at the end');
  assert.ok(visibleGroups(layout, 5).some((g) => g.id === 'ex_copyright'));
  assert.ok(!visibleGroups(layout, 4).some((g) => g.id === 'ex_copyright'));
});

test('the bridge stages map to the four progress words', () => {
  assert.equal(progressStep(undefined).word, 'processing');
  assert.equal(progressStep('prepare', 'Copying SEP to a work folder').word, 'processing');
  assert.equal(progressStep('typeset', 'Running PTXprint (XeTeX)').word, 'layingOut');
  assert.equal(progressStep('typeset', 'XeTeX pass finished').word, 'makingPdf');
  assert.equal(progressStep('finish', 'Reading the results').word, 'finishing');
  const percents = [
    progressStep('prepare'),
    progressStep('typeset', 'Running'),
    progressStep('typeset', 'XeTeX pass finished'),
    progressStep('finish'),
  ].map((s) => s.percent);
  assert.deepEqual(percents, [25, 55, 80, 100]);
});
