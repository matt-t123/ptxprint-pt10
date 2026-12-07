// Unit tests for where the PDF dialog opens (src/engine/placement.ts). Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideDialogLayout } from '../src/engine/placement.ts';

test('the dialog floats over the text, centred, 1200 × 760, in every mode', () => {
  assert.deepEqual(decideDialogLayout(), {
    type: 'float',
    position: 'center',
    floatSize: { width: 1200, height: 760 },
  });
});

test('every call gives its own layout object (core may change what it is given)', () => {
  const a = decideDialogLayout();
  a.floatSize.width = 1;
  assert.equal(decideDialogLayout().floatSize.width, 1200);
});
