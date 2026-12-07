// Unit tests for Lock / Unlock (src/engine/lock-model.ts). Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PASSWORD_LENGTH,
  lockMode,
  lockOutcome,
  planLock,
  lockedNow,
  savesBeforeLock,
  settingBlockedByLock,
  withoutPassword,
} from '../src/engine/lock-model.ts';

// A throwaway string for these tests only
const PW = 'test-pw-1';

test('the action follows whether the configuration has a password', () => {
  assert.equal(lockMode(false), 'lock');
  assert.equal(lockMode(true), 'unlock');
});

test('Lock needs a password of at most 16 characters; Unlock tries whatever was typed', () => {
  assert.deepEqual(planLock('lock', ''), { kind: 'needPassword' });
  assert.deepEqual(planLock('lock', PW), { kind: 'send' });
  assert.equal(MAX_PASSWORD_LENGTH, 16);
  assert.deepEqual(planLock('lock', 'x'.repeat(16)), { kind: 'send' });
  assert.deepEqual(planLock('lock', 'x'.repeat(17)), { kind: 'tooLong' });
  // Characters, not UTF-16 units
  assert.deepEqual(planLock('lock', '😀'.repeat(16)), { kind: 'send' });
  assert.deepEqual(planLock('unlock', ''), { kind: 'send' });
  assert.deepEqual(planLock('unlock', 'x'.repeat(40)), { kind: 'send' });
});

test('Lock saves first, as PTXprint does, when there are changes or a new name', () => {
  assert.equal(savesBeforeLock({ hasChanges: false, typedNew: false }), false);
  assert.equal(savesBeforeLock({ hasChanges: true, typedNew: false }), true);
  assert.equal(savesBeforeLock({ hasChanges: false, typedNew: true }), true);
});

test('the reply: a wrong password is still locked, not a failure', () => {
  assert.equal(lockOutcome('lock', { ok: true, locked: true }), 'locked');
  assert.equal(lockOutcome('unlock', { ok: true, locked: false }), 'unlocked');
  assert.equal(lockOutcome('unlock', { ok: true, locked: true, wrongPassword: true }), 'wrong');
  assert.equal(lockOutcome('unlock', { ok: false }), 'failed');
  assert.equal(lockOutcome('lock', { ok: true }), 'failed');
  assert.equal(lockOutcome('unlock', { ok: true }), 'failed');
});

test('a message never quotes the password', () => {
  assert.equal(withoutPassword(`could not use ${PW} here (${PW})`, PW), 'could not use … here (…)');
  assert.equal(withoutPassword('The configuration failed', 'e'), 'The configuration failed', 'a short one');
  assert.equal(withoutPassword('nothing to remove', PW), 'nothing to remove');
  assert.equal(withoutPassword('anything', ''), 'anything');
});

test('a locked configuration: Save is off, a typed new name saves a new one; Notes are blocked', () => {
  assert.equal(lockedNow(true, false), true);
  assert.equal(lockedNow(true, true), false);
  assert.equal(lockedNow(false, false), false);
  assert.equal(settingBlockedByLock(true, 'config/notes'), true);
  assert.equal(settingBlockedByLock(false, 'config/notes'), false);
  assert.equal(settingBlockedByLock(true, 'paper/fontfactor'), false);
});
