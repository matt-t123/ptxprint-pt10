// Import settings…, Copy configuration to other projects… and Import scripture: the project list, what
// each dialog asks, why its button waits, what the bridge is sent and the messages. Pure, so it is
// unit-tested (test/transfer-model.test.mjs).

/** A project in the dialogs' lists: one Paratext knows, or one only PTXprint uses (imported Scripture) */
export type ProjectEntry = {
  name: string;
  fullName: string;
  /** The Paratext project id (absent for a project only PTXprint uses) */
  id?: string;
  ptxprintOnly?: boolean;
  /** A project text may be copied into: not a published resource */
  editable: boolean;
};

type ParatextProject = {
  id: string;
  name?: string;
  fullName?: string;
  isEditable?: boolean;
  unsupportedReason?: string;
};

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/**
 * The projects the dialogs list, sorted by name: Paratext's (those it can open, with a name) and
 * PTXprint's own. A test run's short list (`allowed`) leaves out every other project.
 */
export function mergeProjects(args: {
  paratext: readonly ParatextProject[];
  ptxprintOnly: readonly { name: string; fullName?: string }[];
  allowed?: readonly string[] | null;
}): ProjectEntry[] {
  const allowed = args.allowed ? new Set(args.allowed.map((n) => n.toLowerCase())) : undefined;
  const seen = new Set<string>();
  const out: ProjectEntry[] = [];
  const add = (entry: ProjectEntry) => {
    const key = entry.name.toLowerCase();
    if (!entry.name || seen.has(key) || (allowed && !allowed.has(key))) return;
    seen.add(key);
    out.push(entry);
  };
  args.paratext.forEach((p) => {
    if (!p.name || p.unsupportedReason) return;
    add({ name: p.name, fullName: p.fullName ?? '', id: p.id, editable: p.isEditable !== false });
  });
  args.ptxprintOnly.forEach((p) =>
    add({ name: p.name, fullName: p.fullName ?? '', ptxprintOnly: true, editable: true }),
  );
  return out.sort(byName);
}

/** Names of the projects other than `current`, as the Copy dialog lists them (copyable ones only) */
export function copyTargets(projects: readonly ProjectEntry[], current: string): ProjectEntry[] {
  return projects.filter((p) => p.editable && p.name.toLowerCase() !== current.toLowerCase());
}

// #region Import settings

/** One tick box of PTXprint's Import settings (its widget id, whether it brings in files) */
export type ImportOption = {
  id: string;
  /** PTXprint's widget id */
  widget: string;
  /** Under PTXprint's "Other" box (the bridge is sent `c_impOther` with these) */
  other: boolean;
  /** Brings in files (styles, pictures, front matter…): only into a saved configuration, not into unsaved changes */
  files: boolean;
};

/** The 17 groups, in the design's order (PTXprint 3.1.11's dialog) */
export const IMPORT_OPTIONS: readonly ImportOption[] = [
  { id: 'layout', widget: 'c_impLayout', other: false, files: false },
  { id: 'fonts', widget: 'c_impFontsScript', other: false, files: false },
  { id: 'styles', widget: 'c_impStyles', other: false, files: true },
  { id: 'pictures', widget: 'c_impPictures', other: false, files: true },
  { id: 'body', widget: 'c_oth_Body', other: true, files: false },
  { id: 'notes', widget: 'c_oth_NotesRefs', other: true, files: false },
  { id: 'hf', widget: 'c_oth_HeaderFooter', other: true, files: false },
  { id: 'thumb', widget: 'c_oth_ThumbTabs', other: true, files: false },
  { id: 'frt', widget: 'c_oth_OverwriteFrtMatter', other: true, files: true },
  { id: 'adv', widget: 'c_oth_Advanced', other: true, files: false },
  { id: 'cover', widget: 'c_oth_Cover', other: true, files: true },
  { id: 'front', widget: 'c_oth_FrontMatter', other: true, files: true },
  { id: 'script', widget: 'c_oth_customScript', other: true, files: true },
  { id: 'decor', widget: 'c_oth_Decorate', other: true, files: false },
  { id: 'vars', widget: 'c_oth_Variables', other: true, files: false },
  { id: 'texpert', widget: 'c_oth_Texpert', other: true, files: false },
  { id: 'finish', widget: 'c_oth_Finish', other: true, files: false },
];

export type ImportForm = {
  src: 'pdf' | 'config';
  file: string;
  srcProject: string;
  srcConfig: string;
  tgt: 'folder' | 'prjcfg';
  folder: string;
  tgtProject: string;
  tgtConfig: string;
  everything: boolean;
  on: Record<string, boolean>;
};

/** Where an import goes: PTXprint's unsaved changes, a saved configuration, or an external folder */
export type ImportMode = 'unsaved' | 'write' | 'folder';

export type ImportContext = {
  /** The project the dialog is open for, and its open configuration */
  project: string;
  config: string;
  /** Saved configuration names by project name (loaded for the chosen projects) */
  configsOf: (project: string) => readonly string[] | undefined;
};

export function initialImportForm(
  project: string,
  config: string,
  configsOf: ImportContext['configsOf'],
): ImportForm {
  const others = (configsOf(project) ?? []).filter((n) => n !== config);
  return {
    src: 'config',
    file: '',
    srcProject: project,
    srcConfig: others[0] ?? '',
    tgt: 'prjcfg',
    folder: '',
    tgtProject: project,
    tgtConfig: config,
    everything: true,
    on: {},
  };
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export type ImportPlan = {
  mode: ImportMode;
  /** The target configuration is new (or the target is a folder): Everything is imported */
  forcedEverything: boolean;
  everything: boolean;
  /** A localized string key for why Import waits; undefined when it can be clicked */
  reason?: string;
  /** The target configuration already exists (an import replaces what it has for the ticked groups) */
  replacesExisting: boolean;
  otherProject: boolean;
};

export function importPlan(form: ImportForm, ctx: ImportContext): ImportPlan {
  const tgtConfigs = form.tgt === 'prjcfg' ? (ctx.configsOf(form.tgtProject) ?? []) : [];
  const tgtName = form.tgtConfig.trim();
  const exists = tgtConfigs.some((n) => sameName(n, tgtName));
  const newTarget = form.tgt === 'prjcfg' && !exists;
  const forced = newTarget || form.tgt === 'folder';
  const everything = form.everything || forced;
  let mode: ImportMode = 'write';
  if (form.tgt === 'folder') mode = 'folder';
  else if (sameName(form.tgtProject, ctx.project) && sameName(tgtName, ctx.config)) mode = 'unsaved';
  const otherProject = form.tgt === 'prjcfg' && !sameName(form.tgtProject, ctx.project);
  let reason: string | undefined;
  if (form.src === 'pdf' && !form.file.trim()) reason = 'importDlg_needFile';
  else if (form.src === 'config' && !form.srcConfig) reason = 'importDlg_noSource';
  else if (form.tgt === 'prjcfg' && !tgtName) reason = 'importDlg_needConfig';
  else if (
    form.src === 'config' &&
    form.tgt === 'prjcfg' &&
    sameName(form.srcProject, form.tgtProject) &&
    sameName(form.srcConfig, tgtName)
  )
    reason = 'importDlg_self';
  else if (!everything && !IMPORT_OPTIONS.some((o) => form.on[o.id])) reason = 'importDlg_needCat';
  return {
    mode,
    forcedEverything: forced,
    everything,
    replacesExisting: form.tgt === 'prjcfg' && exists,
    otherProject,
    ...(reason ? { reason } : {}),
  };
}

/** Whether a group's box is off in this mode (a group that brings in files can't go into unsaved changes) */
export function optionOff(option: ImportOption, plan: ImportPlan): boolean {
  return plan.mode === 'unsaved' && option.files;
}

/** The categories the bridge is sent: Everything alone, else the ticked groups with PTXprint's Other box */
export function importCategoryList(form: ImportForm, plan: ImportPlan): string[] {
  if (plan.everything) return ['c_impEverything'];
  const ticked = IMPORT_OPTIONS.filter((o) => form.on[o.id] && !optionOff(o, plan));
  const main = ticked.filter((o) => !o.other).map((o) => o.widget);
  const other = ticked.filter((o) => o.other).map((o) => o.widget);
  return [...main, ...(other.length ? ['c_impOther', ...other] : [])];
}

/** The source as the bridge takes it, with the project it is in (a file has none) */
export function importSource(form: ImportForm): {
  source: Record<string, string>;
  sourceProject?: string;
} {
  if (form.src === 'pdf') return { source: { path: form.file.trim() } };
  return { source: { config: form.srcConfig }, sourceProject: form.srcProject };
}

/** Whether Import needs the user's confirmation first: it writes into another project, over an existing configuration, or to a folder */
export function importNeedsConfirm(plan: ImportPlan): boolean {
  return plan.mode === 'folder' || (plan.mode === 'write' && (plan.otherProject || plan.replacesExisting));
}

/** Whether a failure to read the source is PTXprint's "no settings in that file" case */
export function isUnreadableSource(error: string): boolean {
  return /No PTXprint settings could be read|Choose a PTXprint archive|ptxprint\.cfg/i.test(error);
}

// #endregion

// #region Copy configuration

export type CopyMode = 'noReplace' | 'merge' | 'overwrite';
export const COPY_MODES: readonly CopyMode[] = ['noReplace', 'merge', 'overwrite'];

/** Why Copy waits (a localized string key), or undefined */
export function copyReason(selected: readonly string[]): string | undefined {
  return selected.length ? undefined : 'copyDlg_needProject';
}

export type CopyResult = {
  copied: { project: string }[];
  skipped: { project: string; reason: 'exists' | 'locked' }[];
};

export function toCopyResult(result: Record<string, unknown>): CopyResult {
  const list = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value)
      ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
      : [];
  return {
    copied: list(result.copied).map((c) => ({ project: String(c.project) })),
    skipped: list(result.skipped).map((s) => ({
      project: String(s.project),
      reason: s.reason === 'locked' ? 'locked' : 'exists',
    })),
  };
}

/** The projects of one kind of skip, joined as the status line names them */
export function skippedNames(result: CopyResult, reason: 'exists' | 'locked'): string {
  return result.skipped
    .filter((s) => s.reason === reason)
    .map((s) => s.project)
    .join(', ');
}

// #endregion

// #region Import scripture

/** PTXprint's name rule for a new project (no spaces or special characters) */
const SCRIPTURE_NAME = /^[A-Za-z0-9()_-]+$/;

/** Why Import waits (a string key), or undefined */
export function scriptureReason(
  file: string,
  name: string,
  existing: readonly string[],
): string | undefined {
  const trimmed = name.trim();
  if (!file.trim()) return 'scripture_needFile';
  if (!trimmed) return 'scripture_needName';
  if (!SCRIPTURE_NAME.test(trimmed) || existing.some((n) => sameName(n, trimmed)))
    return 'scripture_badName';
  return undefined;
}

// #endregion
