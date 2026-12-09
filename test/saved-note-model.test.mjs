// Unit tests for the saved notice (src/engine/saved-note-model.ts) and its Dismiss button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { savedNoteCleared } from '../src/engine/saved-note-model.ts';

const note = { name: 'Workshop' };
const same = { isDirty: false, typedNew: false, configName: 'Workshop' };

test('the notice stays while nothing changes', () => {
  assert.equal(savedNoteCleared(note, same), false);
  assert.equal(savedNoteCleared(undefined, { ...same, isDirty: true }), false);
});

test('the notice clears when a setting changes, a new name is typed or another configuration is chosen', () => {
  assert.equal(savedNoteCleared(note, { ...same, isDirty: true }), true);
  assert.equal(savedNoteCleared(note, { ...same, typedNew: true }), true);
  assert.equal(savedNoteCleared(note, { ...same, configName: 'Booklet' }), true);
});

test('Dismiss clears the notice and moves focus to the name box', () => {
  const source = readFileSync(new URL('../src/ptxprint.web-view.tsx', import.meta.url), 'utf8');
  const button = source.slice(source.indexOf('id="ptx-config-saved-dismiss"'));
  const handler = button.slice(0, button.indexOf('</Button>'));
  assert.match(handler, /setSavedNote\(undefined\)/);
  assert.match(handler, /getElementById\('ptx-config-name'\)\?\.focus\(\)/);
  assert.match(source, /savedNoteCleared\(savedNote,/);
});
