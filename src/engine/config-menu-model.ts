// The Configuration row's "…" menu and its dialogs: which entries show, why one is off, the Save as
// name rule and what each choice does. Pure, so it is unit-tested (test/config-menu-model.test.mjs).

export const DEFAULT_CONFIG_NAME = 'Default';
/** The View levels (PTXprint's level numbers) from which Import settings… (Basic), Copy… (Regular) and Save as… (Full) show */
export const IMPORT_LEVEL = 4;
export const COPY_LEVEL = 5;
export const SAVE_AS_LEVEL = 6;
/** PTXprint's name rule: Roman letters, digits, parentheses, underscores and hyphens */
const VALID_NAME = /^[A-Za-z0-9()_-]+$/;

export type MenuEntryId = 'reset' | 'delete' | 'lock' | 'importSettings' | 'copyConfig' | 'saveAs';

/** One entry of the "…" menu; `reason` is a localized string key, shown under a disabled entry */
export type MenuEntry = {
  id: MenuEntryId;
  /** A localized string key */
  label: string;
  reason?: string;
  separatorBefore?: boolean;
};

/** Why the Copy configuration entry is off (a string key), or undefined */
export function copyEntryReason(name: string, saved: boolean): string | undefined {
  if (name.trim().toLowerCase() === 'default') return 'copy_default';
  return saved ? undefined : 'copy_notSaved';
}

export const isDefaultConfig = (name: string) => name.toLowerCase() === DEFAULT_CONFIG_NAME.toLowerCase();

/**
 * Why Lock… cannot be chosen, as a localized string key; undefined when it can. Unlock… is always
 * available. `name` is the configuration that would be locked (a typed new name is saved first).
 */
export function lockEntryReason(args: {
  name: string;
  hasPassword: boolean;
  /** A typed name that is not saved yet: Lock saves it first */
  typedNew: boolean;
  nameBreaksRule: boolean;
  /** The project has no saved configuration to lock */
  nothingSaved: boolean;
}): string | undefined {
  const { name, hasPassword, typedNew, nameBreaksRule, nothingSaved } = args;
  if (hasPassword) return undefined;
  if (name.trim().toLowerCase() === 'default') return 'lock_default';
  if (typedNew && nameBreaksRule) return 'saveAs_rule';
  if (nothingSaved && !typedNew) return 'lock_notSaved';
  return undefined;
}

/**
 * The entries of the "…" menu for the chosen configuration (Lock… or Unlock… by whether it has a
 * password), then by View level Import settings… (Basic), Copy configuration to other projects…
 * (Regular) and Save as… (Full).
 */
export function configMenu(args: {
  level: number;
  name: string;
  /** The configuration is saved in the project (a typed new name or an unsaved Default is not) */
  saved: boolean;
  /** Locked with PTXprint's password */
  locked: boolean;
  /** A new name is typed in the Configuration box: Lock saves it first, under that name */
  typedName?: { name: string; breaksRule: boolean };
  /** The project has no saved configuration yet */
  nothingSaved?: boolean;
}): MenuEntry[] {
  const { level, name, saved, locked, typedName, nothingSaved } = args;
  let deleteReason: string | undefined;
  if (!saved) deleteReason = 'delete_notSaved';
  else if (locked) deleteReason = 'delete_locked';
  const lockReason = lockEntryReason({
    name: typedName?.name ?? name,
    hasPassword: locked,
    typedNew: !!typedName,
    nameBreaksRule: !!typedName?.breaksRule,
    nothingSaved: !!nothingSaved,
  });
  const entries: MenuEntry[] = [
    { id: 'reset', label: 'reset' },
    { id: 'delete', label: 'delete', ...(deleteReason ? { reason: deleteReason } : {}) },
    { id: 'lock', label: locked ? 'unlock' : 'lock', ...(lockReason ? { reason: lockReason } : {}) },
  ];
  if (level >= IMPORT_LEVEL)
    entries.push({ id: 'importSettings', label: 'importSettings', separatorBefore: true });
  if (level >= COPY_LEVEL) {
    const reason = copyEntryReason(typedName?.name ?? name, saved);
    entries.push({ id: 'copyConfig', label: 'copyConfig', ...(reason ? { reason } : {}) });
  }
  if (level >= SAVE_AS_LEVEL) entries.push({ id: 'saveAs', label: 'saveAs' });
  return entries;
}

/** What Delete configuration does: PTXprint resets Default and removes any other one */
export function deleteKind(name: string): 'reset' | 'delete' {
  return isDefaultConfig(name) ? 'reset' : 'delete';
}

/** Why Save in the Save as dialog is off, as a string key; undefined when the name can be used */
export function saveAsReason(name: string): 'saveAs_needName' | 'saveAs_rule' | undefined {
  const trimmed = name.trim();
  if (!trimmed) return 'saveAs_needName';
  return VALID_NAME.test(trimmed) ? undefined : 'saveAs_rule';
}

/** Whether a typed Configuration name breaks PTXprint's name rule (a new name is being typed) */
export function typedNameBreaksRule(name: string): boolean {
  const trimmed = name.trim();
  return !!trimmed && !VALID_NAME.test(trimmed);
}

/**
 * What Save as does with a name: save it, or stop with the message to show. A name that is already
 * a configuration needs Replace; Default is never replaced.
 */
export function saveAsOutcome(
  name: string,
  existing: readonly string[],
  replace: boolean,
): 'save' | 'exists' | 'default' {
  const wanted = name.trim().toLowerCase();
  if (!existing.some((n) => n.toLowerCase() === wanted)) return 'save';
  if (isDefaultConfig(wanted)) return 'default';
  return replace ? 'save' : 'exists';
}

/**
 * Unsaved changes per configuration, after switching away from `from`: PTXprint keeps nothing of
 * the configuration that was left.
 */
export function dropChangesOf<T>(drafts: Record<string, T>, from: string): Record<string, T> {
  const next = { ...drafts };
  delete next[from];
  return next;
}

/**
 * Whether Create PDF saves the configuration first: only when there is something to keep (changes,
 * or a new name typed), the name is usable and the configuration is not locked with a password
 * (PTXprint does not save a locked one). Nothing is written for a run that changes nothing.
 */
export function savesBeforeCreate(args: {
  hasChanges: boolean;
  typedNew: boolean;
  nameBreaksRule: boolean;
  locked: boolean;
  bookChoiceBlocked: boolean;
}): boolean {
  const { hasChanges, typedNew, nameBreaksRule, locked, bookChoiceBlocked } = args;
  if (locked || nameBreaksRule || bookChoiceBlocked) return false;
  return hasChanges || typedNew;
}
