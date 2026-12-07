// Lock / Unlock a configuration (PTXprint's password): which action the menu offers, what the dialog
// sends, how a reply reads and what a locked configuration blocks. Pure, so it is unit-tested
// (test/lock-model.test.mjs). The password is only ever a function argument here: nothing stores,
// logs or returns it.

/** PTXprint's password box takes up to 16 characters (ptxprint.glade dlg_password) */
export const MAX_PASSWORD_LENGTH = 16;
/** The one setting PTXprint greys out for a password-locked configuration (t_configNotes) */
const LOCK_BLOCKED_SETTING = 'config/notes';

export type LockMode = 'lock' | 'unlock';

export const lockMode = (hasPassword: boolean): LockMode => (hasPassword ? 'unlock' : 'lock');

export type LockPlan = { kind: 'needPassword' } | { kind: 'tooLong' } | { kind: 'send' };

/** What to do with what was typed: PTXprint needs a password to lock, and any text may be tried to unlock */
export function planLock(mode: LockMode, password: string): LockPlan {
  if (mode === 'lock' && !password) return { kind: 'needPassword' };
  if (mode === 'lock' && [...password].length > MAX_PASSWORD_LENGTH) return { kind: 'tooLong' };
  return { kind: 'send' };
}

/** Whether Lock saves first: PTXprint saves the configuration as it locks it */
export const savesBeforeLock = (args: { hasChanges: boolean; typedNew: boolean }): boolean =>
  args.hasChanges || args.typedNew;

export type LockOutcome = 'locked' | 'unlocked' | 'wrong' | 'failed';

/** How the engine's reply reads: a wrong password is an answer (still locked), not a failure */
export function lockOutcome(
  mode: LockMode,
  response: { ok: boolean; wrongPassword?: unknown; locked?: unknown },
): LockOutcome {
  if (!response.ok) return 'failed';
  if (response.wrongPassword === true) return 'wrong';
  if (mode === 'lock') return response.locked === true ? 'locked' : 'failed';
  return response.locked === false ? 'unlocked' : 'failed';
}

/**
 * `text` with every copy of the password replaced by "…", for any message that might quote it. A
 * password under 3 characters is left alone: engine messages never quote it (cmd_lock.py builds none
 * from it), and removing "e" from a sentence would garble it.
 */
export function withoutPassword(text: string, password: string): string {
  return [...password].length >= 3 ? text.split(password).join('…') : text;
}

/**
 * Whether the configuration shown is locked now. Typing a new name makes a new configuration with
 * no password (PTXprint clears it then), so Save and Create PDF's save stay possible.
 */
export const lockedNow = (hasPassword: boolean, typedNew: boolean): boolean =>
  hasPassword && !typedNew;

/** Settings PTXprint will not let a password-locked configuration change */
export const settingBlockedByLock = (hasPassword: boolean, key: string): boolean =>
  hasPassword && key === LOCK_BLOCKED_SETTING;
