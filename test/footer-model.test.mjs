// Unit tests for the footer after a PDF is made (src/engine/footer-model.ts). Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultCopyTarget, fileNameOf, footerState } from '../src/engine/footer-model.ts';

const WORK = 'C:\\Users\\u\\AppData\\Local\\ptxprint-pt10\\work\\run-1\\TestProj_Default_RUT_ptxp.pdf';
const EXPORTED = {
  pdfPath: WORK,
  exportPath: 'C:\\Users\\u\\Documents\\Paratext exports\\TestProj\\TestProj_RUT_2026-12-03_1205.pdf',
  exportName: 'TestProj_RUT_2026-12-03_1205.pdf',
  exportDir: 'C:\\Users\\u\\Documents\\Paratext exports\\TestProj',
  documentsDir: 'C:\\Users\\u\\Documents',
};
const NOT_EXPORTED = {
  pdfPath: WORK,
  documentsDir: 'C:\\Users\\u\\Documents',
  exportError:
    'The PDF was made, but it could not be put in Documents\\Paratext exports: Access is denied.',
};

test('before any PDF: Create PDF, every file button disabled with the same reason', () => {
  const f = footerState(undefined, false);
  assert.equal(f.mainLabel, 'typeset');
  assert.equal(f.createdName, undefined);
  for (const b of [f.openPdf, f.openFolder, f.saveCopy, f.print])
    assert.deepEqual(b, { enabled: false, reason: 'needsPdf' });
});

test('a Quick run is marked beside "Created <name>"', () => {
  assert.equal(footerState(EXPORTED, false).createdQuick, undefined);
  const f = footerState(
    { ...EXPORTED, exportName: 'TestProj_RUT_2026-12-03_1205_quick.pdf', quickRun: true },
    false,
  );
  assert.equal(f.createdQuick, true);
  assert.match(f.createdName, /_quick\.pdf$/);
});

test('after a PDF: Update PDF, "Created <name>", and every button uses the export copy', () => {
  const f = footerState(EXPORTED, false);
  assert.equal(f.mainLabel, 'update');
  assert.equal(f.createdName, EXPORTED.exportName);
  assert.equal(
    f.pdfPath,
    EXPORTED.exportPath,
    'Open PDF, Print… and Save a copy… use the export copy',
  );
  assert.equal(f.folderPdfPath, EXPORTED.exportPath);
  for (const b of [f.openPdf, f.openFolder, f.saveCopy, f.print])
    assert.deepEqual(b, { enabled: true });
});

test('export failed: the error is shown, Open folder says why, the rest use the work copy', () => {
  const f = footerState(NOT_EXPORTED, false);
  assert.equal(f.exportError, NOT_EXPORTED.exportError);
  assert.equal(f.createdName, undefined);
  assert.equal(f.pdfPath, WORK);
  assert.deepEqual(f.openFolder, { enabled: false, reason: 'notExported' });
  assert.deepEqual(f.saveCopy, { enabled: true });
  assert.deepEqual(f.openPdf, { enabled: true });
  assert.deepEqual(f.print, { enabled: true });
});

test('while PTXprint runs, the buttons wait', () => {
  const f = footerState(EXPORTED, true);
  for (const b of [f.openPdf, f.openFolder, f.saveCopy, f.print])
    assert.deepEqual(b, { enabled: false, reason: 'running' });
});

test('Save a copy… starts in Documents with the PDF file name', () => {
  assert.equal(
    defaultCopyTarget(EXPORTED),
    'C:\\Users\\u\\Documents\\TestProj_RUT_2026-12-03_1205.pdf',
  );
  assert.equal(
    defaultCopyTarget(NOT_EXPORTED),
    'C:\\Users\\u\\Documents\\TestProj_Default_RUT_ptxp.pdf',
  );
  assert.equal(
    defaultCopyTarget({ ...EXPORTED, documentsDir: 'D:\\Docs\\' }),
    'D:\\Docs\\TestProj_RUT_2026-12-03_1205.pdf',
  );
  assert.equal(defaultCopyTarget({ pdfPath: WORK }), 'TestProj_Default_RUT_ptxp.pdf');
  assert.equal(defaultCopyTarget(undefined), '');
  assert.equal(fileNameOf('C:/a/b.pdf'), 'b.pdf');
});
