import papi, { logger } from '@papi/backend';
import type {
  ExecutionActivationContext,
  IWebViewProvider,
  OpenWebViewOptions,
  SavedWebViewDefinition,
  WebViewDefinition,
} from '@papi/core';
import type {
  PtxCopyPdfRequest,
  PtxCopyPdfResult,
  PtxEngineRequest,
  PtxEngineResult,
  PtxFailure,
  PtxFontCoverageResult,
  PtxListConfigsResult,
  PtxListFontsResult,
  PtxListProjectsResult,
  PtxOpenPdfResult,
  PtxProgressEvent,
  PtxSaveConfigRequest,
  PtxSaveConfigResult,
  PtxTypesetRequest,
  PtxTypesetResult,
} from 'ptxprint-pt10';
import ptxprintWebView from './ptxprint.web-view?inline';
import ptxprintWebViewStyles from './ptxprint.web-view.css?inline';
import { BridgeProcess, BridgeProgress, runBridge, waitForExit } from './engine/bridge-runner';
import { RunTracker } from './engine/run-tracker';
import { mergeProjects } from './engine/transfer-model';
import {
  asStringArray,
  compareCaseInsensitive,
  isRecord,
  toChapterCounts,
  toConfigs,
  toExportFields,
  toFontCoverage,
  toStringRecord,
} from './engine/panel-model';
import { cleanBookChoice, cleanBookList, cleanChapters } from './engine/export-picker-model';
import {
  MAX_ENGINE_TIMEOUT_MS,
  outcomeToFailure,
  resultToFailure,
  runEngineCommand,
  toWarnings,
} from './engine/engine-commands';
import { decideDialogLayout } from './engine/placement';
import { callersProblem, INVALID_CALLERS_TEXT } from './engine/message-model';

const WEB_VIEW_TYPE = 'ptxprintPt10.panel';
const PANEL_ICON_URL = 'papi-extension://ptxprintPt10/assets/printer.svg';
const PROGRESS_EVENT = 'ptxprintPt10.progress';
/** Typesetting a whole Bible can take many minutes; the default command timeout is far shorter */
const TYPESET_TIMEOUT_MS = 30 * 60 * 1000;
const LIST_TIMEOUT_MS = 3 * 60 * 1000;
const SAVE_TIMEOUT_MS = 6 * 60 * 1000;
/**
 * How long closing Paratext waits for a save going on. Core allows the extension host about 1.5 s
 * to close, then kills it and every process it started, so a longer wait gains nothing.
 */
const SAVE_FINISH_WAIT_MS = 1000;

/** Engine paths relative to the extension root (spawn forces cwd to the extension root) */
const ENGINE_PYTHON_WIN = 'engine\\python\\python.exe';
const ENGINE_BRIDGE_SCRIPT = 'engine/bridge/ptx_bridge.py';

type PanelOptions = OpenWebViewOptions & { projectId?: string };

let activationContext: ExecutionActivationContext | undefined;

/** PDFs this extension produced in this session; only these may be opened in the system viewer */
const producedPdfPaths = new Set<string>();

function failure(error: string, extra: Partial<PtxFailure> = {}): PtxFailure {
  return { ok: false, error, ...extra };
}

function getCreateProcess() {
  if (!activationContext) throw new Error('PTXprint is not activated');
  const { createProcess } = activationContext.elevatedPrivileges;
  if (!createProcess) throw new Error('"createProcess" is missing from elevatedPrivileges');
  return { createProcess, executionToken: activationContext.executionToken };
}

function startBridgeProcess(): BridgeProcess {
  const { createProcess, executionToken } = getCreateProcess();
  if (createProcess.osData.platform !== 'win32')
    throw new Error('The bundled PTXprint engine is only available on Windows in this version.');
  return createProcess.spawn(
    executionToken,
    ENGINE_PYTHON_WIN,
    ['-I', '-X', 'utf8', ENGINE_BRIDGE_SCRIPT],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
  );
}

/**
 * Kills the engine's process tree (PTXprint and XeTeX run under the bridge). The bridge also kills
 * its children when it dies; this is the second line of defence. Resolves once taskkill is done, so
 * the bridge is still alive while taskkill walks its tree.
 */
async function killProcessTree(pid: number): Promise<void> {
  const { createProcess, executionToken } = getCreateProcess();
  if (createProcess.osData.platform !== 'win32') return;
  const killer = createProcess.spawn(
    executionToken,
    'taskkill.exe',
    ['/PID', String(pid), '/T', '/F'],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
  );
  killer.on('error', (e) => logger.warn(`PTXprint: taskkill failed: ${e}`));
  killer.stdin.end();
  await waitForExit(killer, 10_000);
}

/** Every engine run, so Stop, a new run, closing a panel or Paratext can stop it */
const runs = new RunTracker((request, onProgress) => {
  const run = runBridge(startBridgeProcess, request, onProgress, killProcessTree);
  return {
    cancel: run.cancel,
    outcome: run.outcome.then((outcome) => {
      if (outcome.ok && outcome.stderr) logger.warn(`PTXprint engine: ${outcome.stderr}`);
      return outcome;
    }),
  };
});

async function getProjectShortName(projectId: string): Promise<string> {
  const pdp = await papi.projectDataProviders.get('platform.base', projectId);
  const name = await pdp.getSetting('platform.name');
  if (typeof name !== 'string' || !name) throw new Error(`Project ${projectId} has no short name`);
  return name;
}

/** The project's full name; empty when it has none */
async function getProjectFullName(projectId: string): Promise<string> {
  const pdp = await papi.projectDataProviders.get('platform.base', projectId);
  const name = await pdp.getSetting('platform.fullName');
  return typeof name === 'string' ? name : '';
}

type ProgressEmitter = { emit: (event: PtxProgressEvent) => void };

/** Sends a listing's progress (e.g. the engine's first-use preparation) to the project's panel */
function listingProgress(progressEmitter: ProgressEmitter, projectId: string | undefined) {
  return (progress: BridgeProgress) => {
    if (!projectId) return;
    try {
      progressEmitter.emit({
        projectId,
        runId: 0,
        stage: progress.stage,
        message: progress.message,
        listing: true,
      });
    } catch (e) {
      logger.debug(`PTXprint: progress event failed: ${e}`);
    }
  };
}

// #region Commands

/** The project's short name, or an error saying the project could not be read */
async function projectNameOrThrow(projectId: string): Promise<string> {
  try {
    return await getProjectShortName(projectId);
  } catch (e) {
    throw new Error(`Could not read the project: ${e}`);
  }
}

async function listConfigs(
  progressEmitter: ProgressEmitter,
  projectId: string,
): Promise<PtxListConfigsResult> {
  const outcome = await runs.other(
    projectId,
    async () => ({ command: 'listConfigs', projectName: await projectNameOrThrow(projectId) }),
    listingProgress(progressEmitter, projectId),
  );
  if (!outcome.ok) return outcomeToFailure(outcome);
  if (!outcome.result.ok) return resultToFailure(outcome.result);
  return {
    ok: true,
    configs: toConfigs(outcome.result.configs),
    chapters: toChapterCounts(outcome.result.chapters),
    ...(outcome.result.fontsUnreadable === true ? { fontsUnreadable: true } : {}),
  };
}

/**
 * The projects Import settings and Copy configuration list: Paratext's own (names only, nothing
 * else is read). A test run's short list (the engine's `allowed`) leaves out every other project
 * before anything is read from it.
 */
async function listProjects(
  progressEmitter: ProgressEmitter,
  projectId: string,
): Promise<PtxListProjectsResult> {
  const outcome = await runs.other(
    projectId,
    async () => ({
      command: 'listAllowedProjects',
      projectName: await projectNameOrThrow(projectId),
    }),
    listingProgress(progressEmitter, projectId),
  );
  if (!outcome.ok) return outcomeToFailure(outcome);
  if (!outcome.result.ok) return resultToFailure(outcome.result);
  const allowed = Array.isArray(outcome.result.allowed)
    ? asStringArray(outcome.result.allowed)
    : undefined;
  try {
    const metadata = await papi.projectLookup.getMetadataForAllProjects({
      includeProjectInterfaces: ['platformScripture.USFM_Book'],
    });
    const named = await Promise.all(
      metadata.map(async (m) => {
        let { name } = m;
        // Without a short name in the metadata, ask the project: the open one, or any when it is
        // not a test run (a test run's short list is by name, so no other project is read)
        const isOpen = m.id.toUpperCase() === projectId.toUpperCase();
        if (!name && (isOpen || !allowed))
          name = await getProjectShortName(m.id).catch(() => undefined);
        return { ...m, name };
      }),
    );
    return {
      ok: true,
      projects: mergeProjects({
        paratext: named,
        allowed,
      }),
    };
  } catch (e) {
    return { ok: false, error: `Could not read the project list: ${e}` };
  }
}

async function listFonts(
  progressEmitter: ProgressEmitter,
  projectId?: string,
): Promise<PtxListFontsResult> {
  const outcome = await runs.other(
    projectId,
    async () => {
      let projectName: string | undefined;
      if (projectId) {
        try {
          projectName = await getProjectShortName(projectId);
        } catch {
          // Fonts do not depend on the project
        }
      }
      return { command: 'listFonts', ...(projectName ? { projectName } : {}) };
    },
    listingProgress(progressEmitter, projectId),
  );
  if (!outcome.ok) return outcomeToFailure(outcome);
  if (!outcome.result.ok) return resultToFailure(outcome.result);
  return { ok: true, fonts: asStringArray(outcome.result.fonts).sort(compareCaseInsensitive) };
}

async function fontCoverage(
  progressEmitter: ProgressEmitter,
  projectId: string,
  books: string[],
): Promise<PtxFontCoverageResult> {
  const bookIds = asStringArray(books).filter((b) => /^[0-9A-Z]{3}$/.test(b));
  if (!projectId || bookIds.length === 0) return failure('Choose at least one book.');
  const outcome = await runs.other(
    projectId,
    async () => ({
      command: 'fontCoverage',
      projectName: await projectNameOrThrow(projectId),
      books: bookIds,
    }),
    listingProgress(progressEmitter, projectId),
    // Only the latest choice of books matters: a newer check stops an older one still running
    `fontCoverage:${projectId}`,
  );
  if (!outcome.ok) return outcomeToFailure(outcome);
  if (!outcome.result.ok) return resultToFailure(outcome.result);
  return { ok: true, ...toFontCoverage(outcome.result) };
}

async function typeset(
  progressEmitter: ProgressEmitter,
  request: PtxTypesetRequest,
): Promise<PtxTypesetResult> {
  if (!request?.projectId) return failure('No project was given.');
  // A typed list of books and passages replaces books and chapters; the engine reads it with PTXprint's parser
  const bookList = cleanBookList(request.bookList);
  if (request.bookList !== undefined && !bookList)
    return failure('The books and passages to print could not be read.');
  const books = bookList ? [] : asStringArray(request.books).filter((b) => /^[0-9A-Z]{3}$/.test(b));
  if (!bookList && books.length === 0) return failure('Choose at least one book to typeset.');
  const chapters = bookList ? undefined : cleanChapters(request.chapters, books);
  if (!bookList && request.chapters !== undefined && !chapters)
    return failure('The chapters to print could not be read. Check From chapter and To.');

  const { projectId } = request;
  const emit = (runId: number, stage: string, message: string) => {
    try {
      progressEmitter.emit({ projectId, runId, stage, message });
    } catch (e) {
      logger.debug(`PTXprint: progress event failed: ${e}`);
    }
  };

  // One engine at a time: a new run replaces the old one. The run is tracked before the project
  // lookup, so Stop during the lookup stops it before the engine starts.
  let projectName = projectId;
  const outcome = await runs.typeset(
    projectId,
    async () => {
      projectName = await projectNameOrThrow(projectId);
      return {
        command: 'typeset',
        projectName,
        // The preview shows one PDF; Print selected makes several that nobody previews
        returnPdf: typeof request.publication !== 'string',
        ...(bookList ? { bookList } : { books }),
        ...(chapters ? { chapters } : {}),
        ...(request.quickRun === true ? { quickRun: true } : {}),
        ...(request.config ? { config: request.config } : {}),
        // Unsaved changes for this PDF only (cfg key → value); the font travels as an override
        settings: toStringRecord(request.settings),
        overrides: request.overrides ?? {},
        ...(isRecord(request.extras) ? { extras: request.extras } : {}),
        // Print selected: one publication of the configuration (the engine reads its books)
        ...(typeof request.publication === 'string' ? { publication: request.publication } : {}),
      };
    },
    (progress, runId) => emit(runId, progress.stage, progress.message),
    (runId) => {
      emit(runId, 'prepare', 'Starting PTXprint…');
      logger.info(`PTXprint: run ${runId} for ${projectName} ${bookList ?? books.join(' ')}`);
    },
  );
  if (!outcome.ok) return outcomeToFailure(outcome);
  const { result } = outcome;
  if (!result.ok) return resultToFailure(result);

  const pdfPath = typeof result.pdfPath === 'string' ? result.pdfPath : '';
  if (pdfPath) producedPdfPaths.add(pdfPath.toLowerCase());
  const exportFields = toExportFields(result);
  if (exportFields.exportPath) producedPdfPaths.add(exportFields.exportPath.toLowerCase());
  return {
    ok: true,
    pdfPath,
    pages: typeof result.pages === 'number' ? result.pages : 0,
    seconds: typeof result.seconds === 'number' ? result.seconds : 0,
    warnings: toWarnings(result.warnings),
    ...(typeof result.pdfBase64 === 'string' ? { pdfBase64: result.pdfBase64 } : {}),
    ...(result.previewSkipped === true ? { previewSkipped: true } : {}),
    ...(typeof result.pdfBytes === 'number' ? { pdfBytes: result.pdfBytes } : {}),
    ...(typeof result.publication === 'string' ? { publication: result.publication } : {}),
    ...(result.quickRun === true ? { quickRun: true } : {}),
    ...exportFields,
  };
}

/** Only PDFs this extension wrote may be opened or printed, so neither can launch anything else */
function isProducedPdf(pdfPath: unknown): pdfPath is string {
  return (
    typeof pdfPath === 'string' &&
    pdfPath.toLowerCase().endsWith('.pdf') &&
    producedPdfPaths.has(pdfPath.toLowerCase())
  );
}

async function openPdf(pdfPath: string, print = false): Promise<PtxOpenPdfResult> {
  if (!isProducedPdf(pdfPath))
    return failure('PTXprint can only open PDFs it made in this session.');
  // The engine checks the file is still there (old runs are cleaned up) and opens or prints it
  const outcome = await runs.other(undefined, async () => ({
    command: 'openPdf',
    pdfPath,
    ...(print ? { print: true } : {}),
  }));
  if (!outcome.ok) return outcomeToFailure(outcome);
  if (!outcome.result.ok) return resultToFailure(outcome.result);
  return { ok: true };
}

/** Opens File Explorer on a PDF's folder with the PDF selected */
async function openFolder(pdfPath: string): Promise<PtxOpenPdfResult> {
  if (!isProducedPdf(pdfPath))
    return failure('PTXprint can only open the folder of a PDF it made in this session.');
  const outcome = await runs.other(undefined, async () => ({ command: 'openFolder', pdfPath }));
  if (!outcome.ok) return outcomeToFailure(outcome);
  if (!outcome.result.ok) return resultToFailure(outcome.result);
  return { ok: true };
}

/**
 * Save a copy…: the engine checks the typed path (never into a project) and never overwrites
 * unasked
 */
async function copyPdf(request: PtxCopyPdfRequest): Promise<PtxCopyPdfResult> {
  if (!isProducedPdf(request?.pdfPath))
    return failure('PTXprint can only copy PDFs it made in this session.');
  const target = typeof request.target === 'string' ? request.target.trim() : '';
  if (!target)
    return failure('Type where to save the copy: a folder, or a folder and a file name.');
  const outcome = await runs.other(undefined, async () => ({
    command: 'copyPdf',
    pdfPath: request.pdfPath,
    target,
    ...(request.replace === true ? { replace: true } : {}),
  }));
  if (!outcome.ok) return outcomeToFailure(outcome);
  const { result } = outcome;
  if (!result.ok)
    return { ...resultToFailure(result), ...(result.exists === true ? { exists: true } : {}) };
  return { ok: true, savedPath: typeof result.savedPath === 'string' ? result.savedPath : target };
}

/** Writes the project's PTXprint settings: the only command that writes to the project */
async function saveConfig(
  progressEmitter: ProgressEmitter,
  request: PtxSaveConfigRequest,
): Promise<PtxSaveConfigResult> {
  if (!request?.projectId) return failure('No project was given.');
  const config = typeof request.config === 'string' ? request.config.trim() : '';
  const saveAs = typeof request.saveAs === 'string' ? request.saveAs.trim() : '';
  if (!config || !saveAs) return failure('Give the layout configuration a name.');
  const { projectId } = request;
  const fontFamily = typeof request.fontFamily === 'string' ? request.fontFamily : '';
  const bookChoice = cleanBookChoice(request.bookChoice);
  // Not tied to the dialog, and let finish: closing the dialog must not stop a save. One project's
  // saves run one at a time (a dialog opened again can press Save while the last one still runs).
  const outcome = await runs.other(
    undefined,
    async () => ({
      command: 'saveConfig',
      projectName: await projectNameOrThrow(projectId),
      config,
      saveAs,
      settings: toStringRecord(request.settings),
      overrides: fontFamily ? { fontFamily } : {},
      ...(bookChoice ? { bookChoice } : {}),
      ...(request.replace === true ? { replace: true } : {}),
      ...(isRecord(request.extras) ? { extras: request.extras } : {}),
    }),
    listingProgress(progressEmitter, projectId),
    undefined,
    { finishOnStop: true, queueKey: `save:${projectId}` },
  );
  if (!outcome.ok) return outcomeToFailure(outcome);
  if (!outcome.result.ok) return resultToFailure(outcome.result);
  logger.info(`PTXprint: saved configuration ${saveAs} (from ${config})`);
  return {
    ok: true,
    config: typeof outcome.result.config === 'string' ? outcome.result.config : saveAs,
    created: outcome.result.created === true,
    ...(outcome.result.replaced === true ? { replaced: true } : {}),
    ...(typeof outcome.result.message === 'string' ? { message: outcome.result.message } : {}),
  };
}

/**
 * One of the engine's commands on the allow-list (src/engine/engine-commands.ts). Those that write
 * to the project run one at a time with its saves and are let finish, like Save.
 */
async function engine(
  progressEmitter: ProgressEmitter,
  request: PtxEngineRequest,
): Promise<PtxEngineResult> {
  return runEngineCommand(runs, request, {
    projectName: projectNameOrThrow,
    onProgress: (projectId) => listingProgress(progressEmitter, projectId),
    onWriteDone: (command, projectId) =>
      logger.info(`PTXprint: ${command} done for project ${projectId}`),
  });
}

async function resolveProjectId(webViewIdOrProjectId?: string): Promise<string | undefined> {
  if (webViewIdOrProjectId) {
    try {
      const definition = await papi.webViews.getOpenWebViewDefinition(webViewIdOrProjectId);
      if (definition) return definition.projectId;
    } catch {
      // Not a web view id
    }
    return webViewIdOrProjectId;
  }
  return papi.dialogs.selectProject({
    title: '%ptxprintPt10_selectProject_title%',
    prompt: '%ptxprintPt10_selectProject_prompt%',
    includeProjectInterfaces: ['platformScripture.USFM_Book'],
  });
}

/**
 * Paratext 9's check, as the design has it: callers PTXprint can't print mean nothing opens, only
 * the message. True when the message was shown; false when there is no problem or the message could
 * not be shown (the dialog then opens and says it itself).
 */
async function stopForCallers(
  progressEmitter: ProgressEmitter,
  projectId: string,
): Promise<boolean> {
  try {
    const response = await engine(progressEmitter, { projectId, command: 'checkCallers' });
    if (!callersProblem(response)) return false;
    const [title, template, project] = await Promise.all([
      papi.localization.getLocalizedString({ localizeKey: '%ptxprintPt10_callers_title%' }),
      papi.localization.getLocalizedString({ localizeKey: '%ptxprintPt10_callers_message%' }),
      getProjectShortName(projectId),
    ]);
    const message = template
      .replaceAll('{project}', project)
      .replaceAll('{characters}', INVALID_CALLERS_TEXT);
    await papi.notifications.send({
      message: `${title}

${message}`,
      severity: 'warning',
    });
    return true;
  } catch (e) {
    logger.warn(`PTXprint: the callers check or its message failed: ${String(e)}`);
    return false;
  }
}

async function openPanel(
  progressEmitter: ProgressEmitter,
  webViewIdOrProjectId?: string,
): Promise<string | undefined> {
  let projectId = await resolveProjectId(webViewIdOrProjectId);
  // The menu was used from a web view that has no project: ask for one
  if (!projectId && webViewIdOrProjectId) projectId = await resolveProjectId(undefined);
  if (!projectId) return undefined;

  // One PDF dialog per project: bring an existing one to the front. It floats over the text
  // in both interface modes.
  const openViews = await papi.webViews.getAllOpenWebViewDefinitions();
  const existing = openViews.find(
    (view) => view.webViewType === WEB_VIEW_TYPE && view.projectId === projectId,
  );
  if (!existing && (await stopForCallers(progressEmitter, projectId))) return undefined;
  const options: PanelOptions = { projectId, existingId: existing?.id, bringToFront: true };
  return papi.webViews.openWebView(WEB_VIEW_TYPE, decideDialogLayout(), options);
}

// #endregion

const webViewProvider: IWebViewProvider = {
  async getWebView(
    savedWebView: SavedWebViewDefinition,
    getWebViewOptions: PanelOptions,
  ): Promise<WebViewDefinition | undefined> {
    if (savedWebView.webViewType !== WEB_VIEW_TYPE)
      throw new Error(`PTXprint cannot provide a web view of type ${savedWebView.webViewType}`);
    const projectId = getWebViewOptions.projectId || savedWebView.projectId || undefined;
    let title = 'PTXprint';
    if (projectId) {
      try {
        const projectName = await getProjectShortName(projectId);
        const template = await papi.localization.getLocalizedString({
          localizeKey: '%ptxprintPt10_dialogTitle%',
        });
        const fullName = await getProjectFullName(projectId).catch(() => '');
        title = template
          .replaceAll('{projectName}', projectName)
          .replaceAll('{fullName}', fullName);
        // A project with no full name: "Export to PDF – Project SEP"
        if (!fullName) title = title.replace(/ · $/, '');
      } catch {
        // Keep the plain title
      }
    }
    return {
      title,
      ...savedWebView,
      // Its own icon (the printer) on the dialog's tab
      iconUrl: PANEL_ICON_URL,
      projectId,
      content: ptxprintWebView,
      styles: ptxprintWebViewStyles,
    };
  },
};

export async function activate(context: ExecutionActivationContext): Promise<void> {
  logger.info('PTXprint is activating');
  activationContext = context;

  const progressEmitter = papi.network.createNetworkEventEmitter<PtxProgressEvent>(PROGRESS_EVENT);

  const registrations = await Promise.all([
    papi.webViewProviders.registerWebViewProvider(WEB_VIEW_TYPE, webViewProvider),
    papi.commands.registerCommand('ptxprintPt10.open', (webViewIdOrProjectId?: string) =>
      openPanel(progressEmitter, webViewIdOrProjectId),
    ),
    papi.commands.registerCommand(
      'ptxprintPt10.listConfigs',
      (projectId: string) => listConfigs(progressEmitter, projectId),
      undefined,
      { timeoutMilliseconds: LIST_TIMEOUT_MS },
    ),
    papi.commands.registerCommand(
      'ptxprintPt10.listProjects',
      (projectId: string) => listProjects(progressEmitter, projectId),
      undefined,
      { timeoutMilliseconds: LIST_TIMEOUT_MS },
    ),
    papi.commands.registerCommand(
      'ptxprintPt10.listFonts',
      (projectId?: string) => listFonts(progressEmitter, projectId),
      undefined,
      { timeoutMilliseconds: LIST_TIMEOUT_MS },
    ),
    papi.commands.registerCommand(
      'ptxprintPt10.fontCoverage',
      (projectId: string, books: string[]) => fontCoverage(progressEmitter, projectId, books),
      undefined,
      { timeoutMilliseconds: LIST_TIMEOUT_MS },
    ),
    papi.commands.registerCommand(
      'ptxprintPt10.typeset',
      (request: PtxTypesetRequest) => typeset(progressEmitter, request),
      undefined,
      { timeoutMilliseconds: TYPESET_TIMEOUT_MS },
    ),
    // `includeActions`: also stops the project's panel actions (Create archive), never a save
    papi.commands.registerCommand(
      'ptxprintPt10.cancel',
      async (projectId: string, includeActions?: boolean) => {
        const stopped = runs.cancelTypeset(projectId);
        if (includeActions) runs.cancelOthers(projectId);
        return stopped;
      },
    ),
    papi.commands.registerCommand('ptxprintPt10.openPdf', (pdfPath: string) => openPdf(pdfPath)),
    papi.commands.registerCommand('ptxprintPt10.printPdf', (pdfPath: string) =>
      openPdf(pdfPath, true),
    ),
    papi.commands.registerCommand('ptxprintPt10.openFolder', (pdfPath: string) =>
      openFolder(pdfPath),
    ),
    papi.commands.registerCommand('ptxprintPt10.copyPdf', (request: PtxCopyPdfRequest) =>
      copyPdf(request),
    ),
    papi.commands.registerCommand(
      'ptxprintPt10.saveConfig',
      (request: PtxSaveConfigRequest) => saveConfig(progressEmitter, request),
      undefined,
      // Longer than the engine's own 5-minute limit on a save, so a slow save is never reported failed
      { timeoutMilliseconds: SAVE_TIMEOUT_MS },
    ),
    papi.commands.registerCommand(
      'ptxprintPt10.engine',
      (request: PtxEngineRequest) => engine(progressEmitter, request),
      undefined,
      // Longer than any command's own limit, and than a delete queued behind a save
      { timeoutMilliseconds: Math.max(SAVE_TIMEOUT_MS, MAX_ENGINE_TIMEOUT_MS) + 60_000 },
    ),
  ]);

  // Closing the dialog stops its run and its listings
  const closeSubscription = papi.webViews.onDidCloseWebView(({ webView }) => {
    if (webView.webViewType === WEB_VIEW_TYPE && webView.projectId)
      runs.panelClosed(webView.projectId);
  });

  context.registrations.add(...registrations, closeSubscription, progressEmitter);
  logger.info('PTXprint is activated');
}

export async function deactivate(): Promise<boolean> {
  runs.stopAll();
  // Paratext kills the extension host and the engine soon after this; a save cut off is lost (no
  // partial configuration is left), so only one about to finish gets a moment
  await runs.savesFinished(SAVE_FINISH_WAIT_MS);
  return true;
}
