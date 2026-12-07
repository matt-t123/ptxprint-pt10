// Unit tests for what the panel shows about fonts (src/engine/panel-model.ts), fed by the fake
// bridge through the real runner and run tracker, as the backend does. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBridge } from '../src/engine/bridge-runner.ts';
import { RunTracker } from '../src/engine/run-tracker.ts';
import {
  coverageWarning,
  groupFonts,
  needsFontChoice,
  toChapterCounts,
  toConfigs,
  toExportFields,
  toFontCoverage,
} from '../src/engine/panel-model.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeBridge = path.join(here, 'fake-bridge.mjs');

const tracker = new RunTracker((request, onProgress) =>
  runBridge(
    () =>
      spawn(process.execPath, [fakeBridge], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }),
    request,
    onProgress,
  ),
);

test('a project with no font: listConfigs says so and typesetting waits for a font', async () => {
  const progress = [];
  const outcome = await tracker.other(
    'P1',
    async () => ({ command: 'listConfigs', projectName: 'TEST' }),
    (p) => progress.push(p.message),
  );
  assert.equal(outcome.ok, true);
  assert.deepEqual(
    progress,
    ['Preparing PTXprint for first use…'],
    'listing progress reaches the panel',
  );
  const configs = toConfigs(outcome.result.configs);
  assert.deepEqual(
    configs.map((c) => [c.name, c.noFont === true]),
    [
      ['Default', true],
      ['Draft', false],
    ],
  );
  const noFontConfig = configs[0];
  assert.equal(needsFontChoice(noFontConfig, undefined), true, 'Typeset disabled with no font');
  assert.equal(needsFontChoice(noFontConfig, null), true);
  assert.equal(needsFontChoice(noFontConfig, 'Nirmala UI'), false, 'enabled once a font is picked');
  assert.equal(needsFontChoice(configs[1], undefined), false, 'a configuration with a font');
  assert.equal(needsFontChoice(undefined, undefined), false);
});

test('fonts that cover the letters come first; others say how many letters they miss', async () => {
  const outcome = await tracker.other('P1', async () => ({
    command: 'fontCoverage',
    projectName: 'TEST',
    books: ['LUK'],
  }));
  assert.equal(outcome.ok, true);
  const coverage = toFontCoverage(outcome.result);
  assert.deepEqual(coverage.covering, ['Nirmala Text', 'Nirmala UI'], 'alphabetised');
  assert.equal(coverage.missing.Broken, undefined, 'a malformed entry is dropped');

  const groups = groupFonts(
    ['Lucida Sans Unicode', 'nirmala ui', 'Arial', 'Nirmala Text', 'Picked Earlier'],
    coverage,
  );
  assert.deepEqual(groups.covering, ['Nirmala Text', 'nirmala ui'], 'case-insensitive match');
  assert.deepEqual(groups.other, [
    { name: 'Arial', missing: 68 },
    { name: 'Lucida Sans Unicode', missing: 68 },
    { name: 'Picked Earlier' },
  ]);
  assert.equal(groupFonts(['Arial'], undefined), undefined, 'one plain list while unknown');

  // Chosen font lacks letters: warn before typesetting, offering covering fonts
  const warning = coverageWarning('Lucida Sans Unicode', 'Noto Serif Bengali Medium', coverage);
  assert.deepEqual(warning, {
    font: 'Lucida Sans Unicode',
    missing: 68,
    sample: '।॥ঁংঃঅআই',
    suggestions: ['Nirmala UI', 'Nirmala Text'],
  });
  // No font chosen: the saved font is checked
  assert.equal(coverageWarning(undefined, 'Arial', coverage)?.font, 'Arial');
  // A covering font, or a saved font that is not installed (reported separately): no warning
  assert.equal(coverageWarning('Nirmala UI', undefined, coverage), undefined);
  assert.equal(coverageWarning(undefined, 'Noto Serif Bengali Medium', coverage), undefined);
  assert.equal(coverageWarning('Arial', undefined, undefined), undefined, 'coverage unknown');
  // The chosen covering font is never suggested to itself
  const own = coverageWarning('Arial', undefined, {
    ...coverage,
    suggested: ['Arial', 'Nirmala UI'],
  });
  assert.deepEqual(own.suggestions, ['Nirmala UI']);
});

test('listConfigs: chapter counts by book (malformed entries dropped; 0 and 999 = no chapter range)', async () => {
  const outcome = await tracker.other('P1', async () => ({
    command: 'listConfigs',
    projectName: 'TestProj',
  }));
  assert.equal(outcome.ok, true);
  assert.deepEqual(toChapterCounts(outcome.result.chapters), {
    RUT: 4,
    MAT: 28,
    FRT: 0,
    XXA: 0,
  });
  assert.deepEqual(toChapterCounts(undefined), {});
});

test('typeset: the chapters go to the engine, the export copy comes back', async () => {
  const outcome = await tracker.typeset(
    'P1',
    async () => ({
      command: 'typeset',
      projectName: 'TestProj',
      books: ['RUT'],
      chapters: { from: 2, to: 3 },
    }),
    () => {},
  );
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.result.echo.chapters, { from: 2, to: 3 });
  assert.deepEqual(toExportFields(outcome.result), {
    exportPath: String.raw`C:\Docs\Paratext exports\TestProj\TestProj_RUT2-3_2026-12-03_1205.pdf`,
    exportName: 'TestProj_RUT2-3_2026-12-03_1205.pdf',
    exportDir: String.raw`C:\Docs\Paratext exports\TestProj`,
    documentsDir: String.raw`C:\Docs`,
  });
});

test('typeset: a PDF that could not be exported still comes back, with the reason', async () => {
  const outcome = await tracker.typeset(
    'P1',
    async () => ({ command: 'typesetExportFailed' }),
    () => {},
  );
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.ok, true);
  const fields = toExportFields(outcome.result);
  assert.equal(fields.exportPath, undefined);
  assert.match(fields.exportError, /could not be put in Documents\\Paratext exports/);
  assert.equal(fields.documentsDir, String.raw`C:\Docs`);
});

test('openFolder and copyPdf: plain results, "already there" until replace', async () => {
  const pdfPath = String.raw`C:\Docs\Paratext exports\TestProj\x.pdf`;
  const folder = await tracker.other(undefined, async () => ({ command: 'openFolder', pdfPath }));
  assert.equal(folder.ok, true);
  assert.equal(folder.result.ok, true);
  assert.equal(folder.result.echo.pdfPath, pdfPath);

  const copy = (target, replace) =>
    tracker.other(undefined, async () => ({
      command: 'copyPdf',
      pdfPath,
      target,
      ...(replace ? { replace: true } : {}),
    }));
  const exists = await copy(String.raw`C:\Temp\exists.pdf`);
  assert.equal(exists.result.ok, false);
  assert.equal(exists.result.exists, true);
  assert.match(exists.result.error, /already a file called “exists\.pdf”/);
  const replaced = await copy(String.raw`C:\Temp\exists.pdf`, true);
  assert.deepEqual(
    [replaced.result.ok, replaced.result.savedPath],
    [true, String.raw`C:\Temp\exists.pdf`],
  );
  const refused = await copy(String.raw`C:\My Paratext 9 Projects\project\x.pdf`);
  assert.equal(refused.result.ok, false);
  assert.equal(refused.result.exists, undefined);
});

test('toConfigs keeps only whether a configuration has a password', () => {
  const [a, b] = toConfigs([
    { name: 'Locked', fonts: [], missingFonts: [], values: {}, locked: [], hasPassword: true },
    { name: 'Open', fonts: [], missingFonts: [], values: {}, locked: [], hasPassword: 'yes' },
  ]);
  assert.equal(a.hasPassword, true);
  assert.equal(b.hasPassword, undefined);
});

test('toConfigs says when a configuration is not saved in the project yet', () => {
  const [a, b] = toConfigs([
    { name: 'Default', fonts: [], missingFonts: [], values: {}, locked: [], saved: false },
    { name: 'Draft', fonts: [], missingFonts: [], values: {}, locked: [], saved: true },
  ]);
  assert.equal(a.saved, false);
  assert.equal(b.saved, undefined);
});
