// Unit tests for the Configuration "…" menu rules (src/engine/config-menu-model.ts). Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  configMenu,
  deleteKind,
  dropChangesOf,
  lockEntryReason,
  saveAsOutcome,
  saveAsReason,
  savesBeforeCreate,
  typedNameBreaksRule,
} from '../src/engine/config-menu-model.ts';

const ids = (entries) => entries.map((e) => e.id);
const entry = (entries, id) => entries.find((e) => e.id === id);

test('the menu holds Reset, Delete… and Lock…; Import settings… from Basic, Copy… from Regular, Save as… at Full', () => {
  const base = { name: 'Draft', saved: true, locked: false };
  assert.deepEqual(ids(configMenu({ ...base, level: 2 })), ['reset', 'delete', 'lock']);
  const basic = configMenu({ ...base, level: 4 });
  assert.deepEqual(ids(basic), ['reset', 'delete', 'lock', 'importSettings']);
  assert.equal(entry(basic, 'importSettings').separatorBefore, true);
  assert.deepEqual(ids(configMenu({ ...base, level: 5 })), [
    'reset',
    'delete',
    'lock',
    'importSettings',
    'copyConfig',
  ]);
  const full = configMenu({ ...base, level: 6 });
  assert.deepEqual(ids(full), ['reset', 'delete', 'lock', 'importSettings', 'copyConfig', 'saveAs']);
  assert.equal(entry(full, 'saveAs').separatorBefore, undefined);
});

test('Copy configuration is off with PTXprint’s reasons for Default and for a configuration not saved', () => {
  const copy = (args) =>
    entry(configMenu({ level: 5, name: 'Draft', saved: true, locked: false, ...args }), 'copyConfig');
  assert.equal(copy({}).reason, undefined);
  assert.equal(copy({ name: 'Default' }).reason, 'copy_default');
  assert.equal(copy({ saved: false }).reason, 'copy_notSaved');
  assert.equal(copy({ typedName: { name: 'Fresh', breaksRule: false }, saved: false }).reason, 'copy_notSaved');
});

test('Delete… is off with a reason when the configuration is not saved or is locked', () => {
  const at = (args) =>
    entry(configMenu({ level: 2, name: 'X', saved: true, locked: false, ...args }), 'delete');
  assert.equal(at({}).reason, undefined);
  assert.equal(at({ saved: false }).reason, 'delete_notSaved');
  assert.equal(at({ locked: true }).reason, 'delete_locked');
  // Not saved comes first: nothing to delete, whatever its lock
  assert.equal(at({ saved: false, locked: true }).reason, 'delete_notSaved');
  // Default is saved and can be "deleted": it is reset
  assert.equal(
    entry(configMenu({ level: 2, name: 'Default', saved: true, locked: false }), 'delete').reason,
    undefined,
  );
});

test('Lock… is on for a saved configuration; Default says why it cannot be locked; Unlock… is always on', () => {
  const lock = (args) => entry(configMenu({ level: 2, saved: true, ...args }), 'lock');
  assert.equal(lock({ name: 'Default', locked: false }).reason, 'lock_default');
  assert.equal(lock({ name: 'Draft', locked: false }).reason, undefined);
  assert.equal(lock({ name: 'Draft', locked: false }).label, 'lock');
  assert.equal(lock({ name: 'Draft', locked: true }).label, 'unlock');
  assert.equal(lock({ name: 'draft', locked: true }).reason, undefined);
  // A typed new name is locked under that name (saved first); a name PTXprint refuses is not
  assert.equal(
    lock({ name: 'Draft', locked: false, typedName: { name: 'New', breaksRule: false } }).reason,
    undefined,
  );
  assert.equal(
    lock({ name: 'Draft', locked: false, typedName: { name: 'default', breaksRule: false } })
      .reason,
    'lock_default',
  );
  assert.equal(
    lock({ name: 'Draft', locked: false, typedName: { name: 'a b', breaksRule: true } }).reason,
    'saveAs_rule',
  );
  assert.equal(lock({ name: 'Default', locked: false, nothingSaved: true }).reason, 'lock_default');
  assert.equal(lock({ name: 'Draft', locked: false, nothingSaved: true }).reason, 'lock_notSaved');
});

test('Delete resets Default (any case) and removes any other configuration', () => {
  assert.equal(deleteKind('Default'), 'reset');
  assert.equal(deleteKind('default'), 'reset');
  assert.equal(deleteKind('Draft'), 'delete');
});

test('Save as names follow PTXprint: letters, digits, parentheses, underscores, hyphens', () => {
  assert.equal(saveAsReason(''), 'saveAs_needName');
  assert.equal(saveAsReason('   '), 'saveAs_needName');
  assert.equal(saveAsReason('Draft A5'), 'saveAs_rule');
  assert.equal(saveAsReason('Draft.A5'), 'saveAs_rule');
  assert.equal(saveAsReason('Entwurf-é'), 'saveAs_rule');
  assert.equal(saveAsReason(' Draft_A5(2)-b '), undefined);
  assert.equal(typedNameBreaksRule('Draft A5'), true);
  assert.equal(typedNameBreaksRule(' '), false);
  assert.equal(typedNameBreaksRule('Draft-1'), false);
});

test('Save as an existing name needs Replace; Default is never replaced', () => {
  const have = ['Default', 'Draft', 'Workshop'];
  assert.equal(saveAsOutcome('New', have, false), 'save');
  assert.equal(saveAsOutcome('draft', have, false), 'exists');
  assert.equal(saveAsOutcome('Draft', have, true), 'save');
  assert.equal(saveAsOutcome('Default', have, true), 'default');
  assert.equal(saveAsOutcome('default', have, false), 'default');
  assert.equal(saveAsOutcome(' Workshop ', have, false), 'exists');
});

test('switching configuration drops the left one’s unsaved changes only', () => {
  const drafts = { A: { changes: { a: '1' } }, B: { changes: { b: '2' } } };
  const next = dropChangesOf(drafts, 'A');
  assert.deepEqual(Object.keys(next), ['B']);
  assert.deepEqual(Object.keys(drafts), ['A', 'B']);
  assert.deepEqual(dropChangesOf({}, 'A'), {});
});

test('Create PDF saves first only when there is something to keep and it may be saved', () => {
  const ok = {
    hasChanges: false,
    typedNew: false,
    nameBreaksRule: false,
    locked: false,
    bookChoiceBlocked: false,
  };
  assert.equal(savesBeforeCreate(ok), false);
  assert.equal(savesBeforeCreate({ ...ok, hasChanges: true }), true);
  assert.equal(savesBeforeCreate({ ...ok, typedNew: true }), true);
  assert.equal(savesBeforeCreate({ ...ok, hasChanges: true, locked: true }), false);
  assert.equal(savesBeforeCreate({ ...ok, typedNew: true, nameBreaksRule: true }), false);
  assert.equal(savesBeforeCreate({ ...ok, hasChanges: true, bookChoiceBlocked: true }), false);
});

test('Lock… is off for Default, a refused new name and a project with nothing saved', () => {
  const base = {
    name: 'Draft',
    hasPassword: false,
    typedNew: false,
    nameBreaksRule: false,
    nothingSaved: false,
  };
  assert.equal(lockEntryReason(base), undefined);
  assert.equal(lockEntryReason({ ...base, name: 'default' }), 'lock_default');
  assert.equal(lockEntryReason({ ...base, typedNew: true, nameBreaksRule: true }), 'saveAs_rule');
  assert.equal(lockEntryReason({ ...base, nothingSaved: true }), 'lock_notSaved');
  assert.equal(lockEntryReason({ ...base, nothingSaved: true, typedNew: true }), undefined);
  // Unlock… is always possible
  assert.equal(lockEntryReason({ ...base, hasPassword: true, nothingSaved: true }), undefined);
});
