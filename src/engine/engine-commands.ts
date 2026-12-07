/**
 * The engine commands the dialog may run through the one `ptxprintPt10.engine` command (main.ts), and
 * how. Later areas add their bridge commands here, in this one place (main.ts stays as it is).
 *
 * No PAPI imports (only types), so it can be unit-tested under plain Node.
 */
import type { PtxEngineResult, PtxFailure, PtxFailureKind, PtxWarning } from 'ptxprint-pt10';
import type { BridgeOutcome, BridgeProgress, BridgeResult } from './bridge-runner';
import type { RunTracker } from './run-tracker';

export type EngineCommandSpec = {
  /**
   * `read`: reads the project or the engine only. `write`: writes the project's PTXprint settings,
   * so it runs one at a time with the project's saves and is never stopped by Stop or closing the
   * dialog.
   */
  access: 'read' | 'write';
  /** A read is stopped after this long, in ms (default 3 minutes); a write is let finish */
  timeoutMs?: number;
  /** A newer request of this command for the project stops an older one still running (read only) */
  supersede?: boolean;
  /**
   * A write that only makes a NEW folder (nothing existing is touched, a stopped run leaves nothing
   * that counts): Stop and closing the dialog stop it, and it has a time limit (`timeoutMs`)
   */
  cancellable?: boolean;
  /**
   * Writes into projects other than the dialog's own: one queue for all of them, so two dialogs
   * never write the same third project at once (a save queues by its own project)
   */
  crossProject?: boolean;
};

export const DEFAULT_ENGINE_TIMEOUT_MS = 3 * 60 * 1000;

export const ENGINE_COMMANDS: Readonly<Record<string, EngineCommandSpec>> = {
  /** What PTXprint's reset buttons put back, the bundled PDFs, Bible modules, front matter templates */
  projectDefaults: { access: 'read' },
  /**
   * Range: a typed list of books and passages read by PTXprint's own parser (books, passages, a
   * summary, or its message); no project is copied
   */
  checkRange: { access: 'read', supersede: true, timeoutMs: 60 * 1000 },
  /** Whether the project's footnote or cross reference callers use a character PTXprint can't print */
  checkCallers: { access: 'read' },
  /** A typed path checked as a configuration may use it, and the form PTXprint stores it in */
  checkPath: { access: 'read' },
  /** Removes a saved configuration's folder */
  deleteConfig: { access: 'write' },
  /** Lock / Unlock: PTXprint's password for a saved configuration (never kept or logged here) */
  lockConfig: { access: 'write' },
  unlockConfig: { access: 'write' },
  /** A configuration's own text files (allow-listed; custom.sty and PrintDraftChanges.txt read only) */
  readConfigFiles: { access: 'read' },
  /** PTXprint's front matter template text (or the project's FRT book) */
  frontMatter: { access: 'read' },
  /** The \zvar variables a front matter uses, and those PTXprint's rescan adds */
  scanVars: { access: 'read' },
  /** The Final SFM, .tex file and XeTeX log the last Create PDF made */
  readRunFiles: { access: 'read' },
  /** The layout's picture list, checklist and picture files (Pictures tab) */
  listPictures: { access: 'read' },
  /** A small PNG of a picture, or of its position on the page */
  pictureThumb: { access: 'read', supersede: true },
  /** Generate…: the picture list made from the text, as a draft (writes nothing) */
  generatePictures: { access: 'read', timeoutMs: 6 * 60 * 1000 },
  /** Refresh list: captions and refs taken from the text, as a draft (writes nothing) */
  refreshCaptions: { access: 'read', timeoutMs: 6 * 60 * 1000 },
  /** The Styles tab's styles (PTXprint's style editor), with the draft's style changes applied */
  listStyles: { access: 'read' },
  /** The markers the chosen books use (the Styles tab's filter) */
  markersInBooks: { access: 'read' },
  /** Help: PTXprint's archive of this configuration (prints again first), into the export folder */
  createArchive: { access: 'read', timeoutMs: 30 * 60 * 1000 },
  /** Help: the report PTXprint wrote with the last PDF */
  typesetReport: { access: 'read' },
  /** Help: removes this extension's old work folders (never a project or an export) */
  tidyUp: { access: 'read' },
  /** Help: opens https://software.sil.org/ptxprint/ in the browser (the engine opens no other) */
  openHelp: { access: 'read' },
  /** File Explorer on an archive this extension put in the export folder */
  openArchiveFolder: { access: 'read' },
  /** Fonts+script: the characters the regular font lacks (PTXprint's Find missing characters) */
  findMissingChars: { access: 'read' },
  /** Layout: PTXprint's magic adjust of line spacing, top or bottom margin */
  magicAdjust: { access: 'read' },
  /** Fonts+script: Create list… writes shared/ptxprint/hyphen-<project>.tex */
  hyphenList: { access: 'write' },
  /** Import settings: an archive, PDF, ptxprint.cfg or a saved configuration, as unsaved changes */
  importSettings: { access: 'read' },
  /** Import settings / Copy configuration: the saved configurations of this or another project */
  listProjectConfigs: { access: 'read' },
  /** Import scripture: the projects only PTXprint uses (and a test run's short project list) */
  listPtxprintProjects: { access: 'read' },
  /** Import settings into another saved configuration or project (writes that configuration's folder) */
  importSettingsInto: { access: 'write', crossProject: true },
  /** Import settings out to a new or empty folder outside every project */
  exportSettingsFolder: { access: 'write', crossProject: true },
  /** Copy configuration to other projects (writes the targets' configuration folders) */
  copyConfig: { access: 'write', crossProject: true },
  /** Import scripture / Install BSB: a new project in the projects folder's _PTXprint folder */
  importScripture: { access: 'write', cancellable: true, crossProject: true, timeoutMs: 8 * 60 * 1000 },
};

/** Fields the backend sets itself; a request may not set them */
const RESERVED = new Set(['command', 'projectId', 'projectName', 'projectDir', 'workDir', 'type']);

/** At most this much JSON in one request's fields (Paratext's message limit is far larger) */
export const MAX_ENGINE_REQUEST_CHARS = 2 * 1024 * 1024;

export type EngineRequestCheck =
  | { ok: true; command: string; spec: EngineCommandSpec; fields: Record<string, unknown> }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * A dialog's engine request checked: a command on the allow-list, a project, and only plain JSON
 * fields of its own (never the project folder, work folder or command).
 */
export function checkEngineRequest(
  request: unknown,
  commands: Readonly<Record<string, EngineCommandSpec>> = ENGINE_COMMANDS,
): EngineRequestCheck {
  if (!isRecord(request)) return { ok: false, error: 'The request could not be read.' };
  const { command, projectId } = request;
  if (typeof command !== 'string' || !Object.prototype.hasOwnProperty.call(commands, command))
    return { ok: false, error: 'PTXprint can’t do that here.' };
  if (typeof projectId !== 'string' || !projectId) return { ok: false, error: 'No project was given.' };
  const fields = Object.fromEntries(Object.entries(request).filter(([key]) => !RESERVED.has(key)));
  let text: string;
  try {
    text = JSON.stringify(fields);
  } catch {
    return { ok: false, error: 'The request could not be read.' };
  }
  if (text.length > MAX_ENGINE_REQUEST_CHARS)
    return { ok: false, error: 'The request is too large to send at once.' };
  return { ok: true, command, spec: commands[command], fields: JSON.parse(text) };
}

/** The result fields to give back to the dialog: everything but the JSON-lines envelope */
export function engineResultFields(result: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'type' && key !== 'ok'));
}

/** How long the engine may take on a command: reads stop at their limit, writes are let finish */
export function engineTimeoutMs(spec: EngineCommandSpec): number | undefined {
  if (spec.access === 'write') return spec.cancellable ? spec.timeoutMs : undefined;
  return spec.timeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS;
}

/** Writes queue one at a time: by the project's own saves, or all together when they reach other projects */
const writeQueueKey = (spec: EngineCommandSpec, projectId: string) =>
  spec.crossProject ? 'write:other-projects' : `save:${projectId}`;

/** The longest any command on the allow-list may take (the PAPI command must wait longer) */
export const MAX_ENGINE_TIMEOUT_MS = Math.max(
  DEFAULT_ENGINE_TIMEOUT_MS,
  ...Object.values(ENGINE_COMMANDS).map((spec) => spec.timeoutMs ?? 0),
);

// #region Bridge results as the dialog gets them

export function toWarnings(value: unknown): PtxWarning[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isRecord)
    .filter((w) => typeof w.message === 'string' && w.message)
    .map((w) => ({
      level: typeof w.level === 'string' ? w.level : 'warn',
      message: String(w.message),
    }));
}

export function outcomeToFailure(outcome: Extract<BridgeOutcome, { ok: false }>): PtxFailure {
  return {
    ok: false,
    error: outcome.error,
    ...(outcome.log !== undefined ? { log: outcome.log } : {}),
    ...(outcome.engineMissing !== undefined ? { engineMissing: outcome.engineMissing } : {}),
    ...(outcome.cancelled !== undefined ? { cancelled: outcome.cancelled } : {}),
  };
}

/** The bridge's failure `kind`, if it is one of the known kinds */
export function toFailureKind(value: unknown): PtxFailureKind | undefined {
  return value === 'input' ||
    value === 'font' ||
    value === 'usfm' ||
    value === 'typesetting' ||
    value === 'engine'
    ? value
    : undefined;
}

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string');

export function resultToFailure(result: BridgeResult): PtxFailure {
  const warnings = toWarnings(result.warnings);
  return {
    ok: false,
    error: typeof result.error === 'string' ? result.error : 'PTXprint could not finish.',
    ...(typeof result.log === 'string' ? { log: result.log } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(toFailureKind(result.kind) ? { kind: toFailureKind(result.kind) } : {}),
    ...(isStringList(result.copied) ? { copied: result.copied } : {}),
    ...(isStringList(result.failed) ? { failed: result.failed } : {}),
    ...(typeof result.pdfName === 'string' && result.pdfName ? { pdfName: result.pdfName } : {}),
  };
}

// #endregion

/**
 * The backend's `ptxprintPt10.engine` (main.ts): one allow-listed command for a project. A write runs
 * queued with the project's saves and is let finish (Stop and closing the dialog don't stop it); a
 * read is tied to the project's dialog and stopped at its time limit.
 */
export async function runEngineCommand(
  runs: RunTracker,
  request: unknown,
  options: {
    /** The project's short name (the bridge finds its folder from it) */
    projectName: (projectId: string) => Promise<string>;
    onProgress?: (projectId: string) => (progress: BridgeProgress) => void;
    onWriteDone?: (command: string, projectId: string) => void;
    commands?: Readonly<Record<string, EngineCommandSpec>>;
  },
): Promise<PtxEngineResult> {
  const checked = checkEngineRequest(request, options.commands);
  if (!checked.ok) return { ok: false, error: checked.error };
  const { command, spec, fields } = checked;
  const projectId = String((request as Record<string, unknown>).projectId);
  const write = spec.access === 'write';
  const outcome = await runs.other(
    write && !spec.cancellable ? undefined : projectId,
    async () => ({ ...fields, command, projectName: await options.projectName(projectId) }),
    options.onProgress?.(projectId),
    write || !spec.supersede ? undefined : `${command}:${projectId}`,
    write
      ? spec.cancellable
        ? { queueKey: writeQueueKey(spec, projectId), timeoutMs: engineTimeoutMs(spec) }
        : { finishOnStop: true, queueKey: writeQueueKey(spec, projectId) }
      : { timeoutMs: engineTimeoutMs(spec) },
  );
  if (!outcome.ok) return outcomeToFailure(outcome);
  if (!outcome.result.ok) return resultToFailure(outcome.result);
  if (write) options.onWriteDone?.(command, projectId);
  return { ok: true, ...engineResultFields(outcome.result) };
}
