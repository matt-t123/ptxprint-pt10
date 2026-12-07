/**
 * Keeps track of the engine runs the extension starts, so Stop, a new typeset, closing a panel or
 * closing Paratext stops them. Every run is tracked from the moment it is asked for, before any
 * await, so a stop that comes while the project is still being looked up stops it before the engine
 * starts.
 *
 * No PAPI imports (only types), so it can be unit-tested with the fake bridge under plain Node.
 */
import type { BridgeOutcome, BridgeProgress, BridgeRun } from './bridge-runner';

export const STOPPED_MESSAGE = 'The run was stopped.';
export const TIMED_OUT_MESSAGE = 'PTXprint took too long, so it was stopped. Try again.';

/** Starts one bridge run (in Paratext 10: `runBridge` with the bundled engine) */
export type StartRun = (request: object, onProgress: (progress: BridgeProgress) => void) => BridgeRun;

type Tracked = {
  projectId?: string;
  supersedeKey?: string;
  /** Not stopped by Stop, a panel closing or the extension stopping (a save) */
  finishOnStop?: boolean;
  cancel: () => void;
  done?: Promise<unknown>;
};

const noop = () => {};

function stoppedOutcome(): BridgeOutcome {
  return { ok: false, cancelled: true, error: STOPPED_MESSAGE };
}

export class RunTracker {
  private readonly startRun: StartRun;

  /** The one typesetting run allowed at a time */
  private typesetRun: (Tracked & { runId: number }) | undefined;

  /** Font and configuration listings and Open PDF requests going on */
  private readonly otherRuns = new Map<number, Tracked>();

  /** The last run asked for under each queue key */
  private readonly queues = new Map<string, Promise<BridgeOutcome>>();

  private nextRunId = 1;

  constructor(startRun: StartRun) {
    this.startRun = startRun;
  }

  /**
   * Runs a typeset. A new one stops the one before. `prepare` builds the request (it may await,
   * e.g. to look up the project); if it throws, its message is the failure.
   *
   * @param onStarted Called once the engine has been started
   */
  async typeset(
    projectId: string,
    prepare: (runId: number) => Promise<object>,
    onProgress: (progress: BridgeProgress, runId: number) => void,
    onStarted?: (runId: number) => void,
  ): Promise<BridgeOutcome> {
    this.cancelTypeset();
    const runId = this.takeRunId();
    let stopped = false;
    let cancelEngine: (() => void) | undefined;
    this.typesetRun = {
      runId,
      projectId,
      cancel: () => {
        stopped = true;
        cancelEngine?.();
      },
    };
    try {
      let request: object;
      try {
        request = await prepare(runId);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      if (stopped) return stoppedOutcome();
      const run = this.startRun(request, (progress) => onProgress(progress, runId));
      cancelEngine = run.cancel;
      onStarted?.(runId);
      return await run.outcome;
    } finally {
      if (this.typesetRun?.runId === runId) this.typesetRun = undefined;
    }
  }

  /**
   * Runs any other request (listings, Open PDF); `projectId` ties it to that project's panel.
   *
   * @param onProgress Called for the engine's progress lines (e.g. its first-use preparation)
   * @param supersedeKey A new run with the same key stops this one (e.g. a font coverage check for
   *   books that are no longer the chosen ones)
   * @param options.finishOnStop Nothing stops it once asked for: a save is let finish
   * @param options.queueKey Runs with the same key run one after another, never at once (saves to
   *   one project)
   * @param options.timeoutMs Stopped after this long (`TIMED_OUT_MESSAGE`); never a run let finish
   */
  async other(
    projectId: string | undefined,
    prepare: () => Promise<object>,
    onProgress?: (progress: BridgeProgress) => void,
    supersedeKey?: string,
    options: { finishOnStop?: boolean; queueKey?: string; timeoutMs?: number } = {},
  ): Promise<BridgeOutcome> {
    const { finishOnStop = false, queueKey, timeoutMs } = options;
    if (supersedeKey)
      [...this.otherRuns.values()]
        .filter((run) => run.supersedeKey === supersedeKey)
        .forEach((run) => run.cancel());
    const id = this.takeRunId();
    let stopped = false;
    let cancelEngine: (() => void) | undefined;
    const tracked: Tracked = {
      projectId,
      supersedeKey,
      finishOnStop,
      cancel: () => {
        stopped = true;
        cancelEngine?.();
      },
    };
    this.otherRuns.set(id, tracked);
    const before = queueKey ? this.queues.get(queueKey) : undefined;
    const work = (async (): Promise<BridgeOutcome> => {
      if (before) await before.then(noop, noop);
      let request: object;
      try {
        request = await prepare();
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      if (stopped) return stoppedOutcome();
      const run = this.startRun(request, (progress) => onProgress?.(progress));
      cancelEngine = run.cancel;
      return run.outcome;
    })();
    tracked.done = work;
    if (queueKey) this.queues.set(queueKey, work);
    let timedOut = false;
    const timer =
      timeoutMs && !finishOnStop
        ? setTimeout(() => {
            timedOut = true;
            tracked.cancel();
          }, timeoutMs)
        : undefined;
    try {
      const outcome = await work;
      return timedOut && !outcome.ok ? { ok: false, error: TIMED_OUT_MESSAGE } : outcome;
    } finally {
      if (timer) clearTimeout(timer);
      this.otherRuns.delete(id);
      if (queueKey && this.queues.get(queueKey) === work) this.queues.delete(queueKey);
    }
  }

  /** Stops the typeset (only if it is for `projectId`, when given). True if there was one. */
  cancelTypeset(projectId?: string): boolean {
    const run = this.typesetRun;
    if (!run || (projectId && run.projectId !== projectId)) return false;
    this.typesetRun = undefined;
    run.cancel();
    return true;
  }

  /** Stops the other runs (only those for `projectId`, when given), except saves */
  cancelOthers(projectId?: string): void {
    [...this.otherRuns.values()]
      .filter((run) => !run.finishOnStop && (!projectId || run.projectId === projectId))
      .forEach((run) => run.cancel());
  }

  /** A project's panel closed: stop its typeset and its listings */
  panelClosed(projectId: string): void {
    this.cancelTypeset(projectId);
    this.cancelOthers(projectId);
  }

  /** The extension is stopping: stop everything but saves */
  stopAll(): void {
    this.cancelTypeset();
    this.cancelOthers();
  }

  /** Resolves when the saves going on have finished, or after `timeoutMs` */
  async savesFinished(timeoutMs: number): Promise<void> {
    const saves = [...this.otherRuns.values()].filter((run) => run.finishOnStop).map((run) => run.done);
    if (saves.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(saves),
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
  }

  private takeRunId(): number {
    const id = this.nextRunId;
    this.nextRunId += 1;
    return id;
  }
}
