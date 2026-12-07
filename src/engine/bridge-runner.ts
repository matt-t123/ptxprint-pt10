/**
 * Runs one request through the bundled PTXprint engine bridge (`engine/bridge/ptx_bridge.py`).
 *
 * Protocol (see docs/bridge-contract.md): one JSON request line on stdin; JSON lines back on
 * stdout, zero or more `{"type":"progress"}` lines then one `{"type":"result"}` line. Anything on
 * stdout that is not a JSON object with a `type` is ignored, so stray prints from PTXprint cannot
 * break a run.
 *
 * This module has no PAPI imports so it can be unit-tested with a fake bridge under plain Node.
 */
import type { ChildProcessByStdio } from 'child_process';
import type { Readable, Writable } from 'stream';

export type BridgeProcess = ChildProcessByStdio<Writable, Readable, Readable>;

export type BridgeProgress = { type: 'progress'; stage: string; message: string };

export type BridgeResult = { [key: string]: unknown; type: 'result'; ok: boolean };

export type BridgeMessage = BridgeProgress | BridgeResult;

/** What a run resolves to. Failures never reject; they resolve with `ok: false`. */
export type BridgeOutcome =
  | {
      ok: true;
      result: BridgeResult;
      /** The bridge's own messages (stderr), if it wrote any, e.g. that it could not join its job */
      stderr?: string;
    }
  | {
      ok: false;
      error: string;
      log?: string;
      engineMissing?: boolean;
      cancelled?: boolean;
    };

export type BridgeRun = {
  outcome: Promise<BridgeOutcome>;
  /** Stop the engine. The outcome resolves with `cancelled: true` unless a result already came. */
  cancel: () => void;
};

const STDERR_TAIL_LINES = 40;

/**
 * Splits a stream of text into complete lines, keeping a partial last line until more arrives.
 *
 * Only each new chunk is scanned for a newline, so a very long line (a PDF sent as base64 arrives
 * as one line of tens of megabytes) costs linear time, not a re-split of the whole buffer per chunk.
 */
export class LineSplitter {
  private pending: string[] = [];

  push(chunk: string): string[] {
    const lastNewline = chunk.lastIndexOf('\n');
    if (lastNewline < 0) {
      if (chunk) this.pending.push(chunk);
      return [];
    }
    const text = this.pending.join('') + chunk.slice(0, lastNewline);
    this.pending = lastNewline + 1 < chunk.length ? [chunk.slice(lastNewline + 1)] : [];
    return text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  }

  flush(): string[] {
    const rest = this.pending.join('');
    this.pending = [];
    return rest.trim() ? [rest] : [];
  }
}

/** Parse one stdout line. Returns undefined for anything that is not a bridge message. */
export function parseBridgeLine(line: string): BridgeMessage | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  // eslint-disable-next-line no-type-assertion/no-type-assertion
  const obj = parsed as Record<string, unknown>;
  if (obj.type === 'progress') {
    return {
      type: 'progress',
      stage: typeof obj.stage === 'string' ? obj.stage : '',
      message: typeof obj.message === 'string' ? obj.message : '',
    };
  }
  if (obj.type === 'result' && typeof obj.ok === 'boolean') {
    // eslint-disable-next-line no-type-assertion/no-type-assertion
    return obj as BridgeResult;
  }
  return undefined;
}

function tail(lines: string[], count: number): string {
  return lines.slice(-count).join('\n');
}

function isEnoent(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    // eslint-disable-next-line no-type-assertion/no-type-assertion
    (error as { code?: unknown }).code === 'ENOENT'
  );
}

export const ENGINE_MISSING_MESSAGE =
  'The PTXprint engine was not found in this extension. Please reinstall the PTXprint extension.';

/** How long to wait for an extra tree kill (e.g. taskkill) before killing the bridge itself */
const KILL_TREE_TIMEOUT_MS = 10_000;

/** Resolves when `process` exits or fails to start, or after `timeoutMs`, whichever is first. */
export function waitForExit(
  process: { on(event: 'close' | 'error', listener: () => void): unknown; exitCode: number | null },
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve) => {
    // eslint-disable-next-line no-null/no-null
    if (process.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, timeoutMs);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    process.on('close', done);
    process.on('error', done);
  });
}

/**
 * Start the bridge and send it one request.
 *
 * @param startProcess Creates the bridge process (in Paratext 10 this wraps `createProcess.spawn`).
 *   May throw; a throw is reported as a failed outcome.
 * @param request The JSON request object (written as one line)
 * @param onProgress Called for every progress line
 * @param killProcessTree Optional extra kill run before the bridge itself is killed (e.g. `taskkill
 *   /T` on Windows). It must finish first: once the bridge is dead its children can no longer be
 *   found through it. The bridge also kills its own children when it dies (a Windows Job Object).
 */
export function runBridge(
  startProcess: () => BridgeProcess,
  request: object,
  onProgress: (progress: BridgeProgress) => void,
  killProcessTree?: (pid: number) => Promise<void> | void,
): BridgeRun {
  let child: BridgeProcess | undefined;
  let settled = false;
  let cancelled = false;
  let resolveOutcome: (outcome: BridgeOutcome) => void = () => {};
  const outcome = new Promise<BridgeOutcome>((resolve) => {
    resolveOutcome = resolve;
  });
  const settle = (value: BridgeOutcome) => {
    if (settled) return;
    settled = true;
    resolveOutcome(value);
  };

  const killChild = async () => {
    // eslint-disable-next-line no-null/no-null
    if (!child || child.exitCode !== null) return;
    const { pid } = child;
    if (pid !== undefined && killProcessTree) {
      try {
        await Promise.race([
          Promise.resolve(killProcessTree(pid)),
          new Promise((resolve) => {
            setTimeout(resolve, KILL_TREE_TIMEOUT_MS);
          }),
        ]);
      } catch {
        // Fall through to the plain kill below
      }
    }
    try {
      child.kill();
    } catch {
      // Already gone
    }
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    // Settles once the engine is gone (or the kill gave up), so "stopped" means stopped
    killChild().finally(() => settle({ ok: false, cancelled: true, error: 'The run was stopped.' }));
  };

  try {
    child = startProcess();
  } catch (error) {
    settle(
      isEnoent(error)
        ? { ok: false, engineMissing: true, error: ENGINE_MISSING_MESSAGE }
        : { ok: false, error: `Could not start the PTXprint engine: ${String(error)}` },
    );
    return { outcome, cancel };
  }

  const stdoutLines = new LineSplitter();
  const stderrLines = new LineSplitter();
  const stderrKept: string[] = [];
  const stdoutNoise: string[] = [];
  let result: BridgeResult | undefined;

  const handleStdoutLine = (line: string) => {
    const message = parseBridgeLine(line);
    if (!message) {
      if (line.trim()) stdoutNoise.push(line);
      if (stdoutNoise.length > STDERR_TAIL_LINES) stdoutNoise.shift();
      return;
    }
    if (message.type === 'progress') {
      if (!settled && !cancelled) onProgress(message);
      return;
    }
    result = message;
  };
  const handleStderrLine = (line: string) => {
    stderrKept.push(line);
    if (stderrKept.length > STDERR_TAIL_LINES) stderrKept.shift();
  };

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => stdoutLines.push(chunk).forEach(handleStdoutLine));
  child.stderr.on('data', (chunk: string) => stderrLines.push(chunk).forEach(handleStderrLine));

  child.on('error', (error) => {
    if (isEnoent(error)) {
      settle({ ok: false, engineMissing: true, error: ENGINE_MISSING_MESSAGE });
    } else {
      settle({ ok: false, error: `The PTXprint engine could not run: ${String(error)}` });
    }
  });

  // 'close' fires after stdio has ended, so every line has been seen by now
  child.on('close', (code) => {
    stdoutLines.flush().forEach(handleStdoutLine);
    stderrLines.flush().forEach(handleStderrLine);
    if (cancelled) {
      settle({ ok: false, cancelled: true, error: 'The run was stopped.' });
      return;
    }
    if (result) {
      settle({
        ok: true,
        result,
        ...(stderrKept.some((line) => line.trim())
          ? { stderr: tail(stderrKept, STDERR_TAIL_LINES) }
          : {}),
      });
      return;
    }
    // Python itself started but the bridge script is missing: the engine folder is incomplete
    if (stderrKept.some((line) => /can't open file .*ptx_bridge/i.test(line))) {
      settle({ ok: false, engineMissing: true, error: ENGINE_MISSING_MESSAGE });
      return;
    }
    settle({
      ok: false,
      error:
        code === 0
          ? 'The PTXprint engine finished without giving a result.'
          : `The PTXprint engine stopped unexpectedly (exit code ${code ?? 'unknown'}).`,
      log: tail([...stdoutNoise, ...stderrKept], STDERR_TAIL_LINES),
    });
  });

  // The bridge may exit before reading stdin (e.g. a startup crash); that write error is reported
  // through 'close' instead.
  child.stdin.on('error', () => {});
  child.stdin.end(`${JSON.stringify(request)}\n`, 'utf8');

  return { outcome, cancel };
}
