// Unit tests for the engine bridge runner against a fake bridge (test/fake-bridge.mjs).
// Run with `npm test` (Node strips the TypeScript types of the imported module).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LineSplitter,
  parseBridgeLine,
  runBridge,
  ENGINE_MISSING_MESSAGE,
} from '../src/engine/bridge-runner.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeBridge = path.join(here, 'fake-bridge.mjs');
const startFake = () =>
  spawn(process.execPath, [fakeBridge], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

test('LineSplitter keeps partial lines until completed', () => {
  const splitter = new LineSplitter();
  assert.deepEqual(splitter.push('{"a":1}\r\n{"b"'), ['{"a":1}']);
  assert.deepEqual(splitter.push(':2}\n'), ['{"b":2}']);
  assert.deepEqual(splitter.push('tail'), []);
  assert.deepEqual(splitter.flush(), ['tail']);
});

test('LineSplitter handles a CRLF split across chunks', () => {
  const splitter = new LineSplitter();
  assert.deepEqual(splitter.push('{"a":1}\r'), []);
  assert.deepEqual(splitter.push('\n{"b":2}\n'), ['{"a":1}', '{"b":2}']);
});

test('LineSplitter is linear on a 40 MB line in 64 KB chunks', () => {
  const splitter = new LineSplitter();
  const chunk = 'A'.repeat(65536);
  const t0 = performance.now();
  for (let i = 0; i < 640; i += 1) assert.deepEqual(splitter.push(chunk), []);
  const lines = splitter.push('B\n');
  const ms = performance.now() - t0;
  assert.equal(lines.length, 1);
  assert.equal(lines[0].length, 640 * 65536 + 1);
  assert.ok(ms < 1500, `took ${ms.toFixed(0)} ms`);
});

test('parseBridgeLine ignores noise and accepts progress/result', () => {
  assert.equal(parseBridgeLine('This is XeTeX'), undefined);
  assert.equal(parseBridgeLine('{not json'), undefined);
  assert.equal(parseBridgeLine('{"type":"other"}'), undefined);
  assert.equal(parseBridgeLine('[1,2]'), undefined);
  assert.deepEqual(parseBridgeLine('{"type":"progress","stage":"typeset","message":"x"}'), {
    type: 'progress',
    stage: 'typeset',
    message: 'x',
  });
  assert.equal(parseBridgeLine('{"type":"result","ok":true,"pages":2}')?.pages, 2);
});

test('typeset: progress forwarded, noise skipped, split UTF-8 result decoded', async () => {
  const progress = [];
  const run = runBridge(startFake, { command: 'typeset', books: ['RUT'] }, (p) => progress.push(p));
  const outcome = await run.outcome;
  assert.equal(outcome.ok, true);
  assert.deepEqual(
    progress.map((p) => p.stage),
    ['prepare', 'typeset'],
  );
  assert.equal(progress[1].message, 'Typesetting Ruth — page 1');
  assert.equal(outcome.result.pages, 8);
  assert.equal(outcome.result.warnings[0].message, 'Fonte manquante — ঈ');
  assert.deepEqual(outcome.result.echo.books, ['RUT']);
});

test('result without trailing newline is still read', async () => {
  const outcome = await runBridge(startFake, { command: 'noTrailingNewline' }, () => {}).outcome;
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.result.fonts, ['Charis SIL']);
});

test("the bridge's own stderr lines come back with a result, so they can be logged", async () => {
  const outcome = await runBridge(startFake, { command: 'stderrNote' }, () => {}).outcome;
  assert.equal(outcome.ok, true);
  assert.match(outcome.stderr, /could not join a kill-on-close job/);
  const quiet = await runBridge(startFake, { command: 'noTrailingNewline' }, () => {}).outcome;
  assert.equal(quiet.stderr, undefined);
});

test('bridge-reported failure is passed through as a result', async () => {
  const outcome = await runBridge(startFake, { command: 'failure' }, () => {}).outcome;
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.ok, false);
  assert.equal(outcome.result.error, 'Plain English failure');
});

test('crash without result reports exit code and stderr tail', async () => {
  const outcome = await runBridge(startFake, { command: 'crash' }, () => {}).outcome;
  assert.equal(outcome.ok, false);
  assert.match(outcome.error, /exit code 3/);
  assert.match(outcome.log, /ValueError: boom/);
});

test('cancel stops a running engine', async () => {
  let started;
  const run = runBridge(
    () => {
      started = startFake();
      return started;
    },
    { command: 'slow' },
    () => run.cancel(),
  );
  const outcome = await run.outcome;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.cancelled, true);
  await new Promise((resolve) => {
    if (started.exitCode !== null || started.signalCode !== null) resolve();
    else started.on('close', resolve);
  });
});

test('a 40 MB result line from the bridge is read quickly', { timeout: 60000 }, async () => {
  const t0 = performance.now();
  const outcome = await runBridge(startFake, { command: 'big' }, () => {}).outcome;
  const ms = performance.now() - t0;
  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(outcome.result.pdfBase64.length, 40 * 1024 * 1024);
  assert.ok(ms < 5000, `took ${ms.toFixed(0)} ms`);
});

const isRunning = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * What the extension does on Windows: taskkill /T, and wait for it. Starts late on purpose, as a
 * spawn through Paratext can: the bridge must still be alive when taskkill walks its tree.
 */
const taskkillTree = async (pid) => {
  await new Promise((r) => setTimeout(r, 500));
  await new Promise((resolve) => {
    const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    killer.on('close', resolve);
    killer.on('error', resolve);
  });
};

test(
  'cancel kills the engine and its own child process',
  { skip: process.platform !== 'win32' && 'taskkill is Windows only', timeout: 30000 },
  async () => {
    let grandchildPid;
    const run = runBridge(
      startFake,
      { command: 'slowWithGrandchild' },
      (p) => {
        grandchildPid = Number(p.message);
        run.cancel();
      },
      taskkillTree,
    );
    const outcome = await run.outcome;
    assert.equal(outcome.cancelled, true);
    assert.ok(grandchildPid > 0, 'grandchild pid not reported');
    const deadline = Date.now() + 5000;
    while (isRunning(grandchildPid) && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 100));
    const alive = isRunning(grandchildPid);
    if (alive) process.kill(grandchildPid); // don't leave it behind
    assert.equal(alive, false, `grandchild ${grandchildPid} survived the cancel`);
  },
);

test('missing engine executable is reported as engineMissing', async () => {
  const outcome = await runBridge(
    () =>
      spawn(path.join(here, 'no-such-engine', 'python.exe'), [], {
        stdio: ['pipe', 'pipe', 'pipe'],
      }),
    { command: 'listFonts' },
    () => {},
  ).outcome;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.engineMissing, true);
  assert.equal(outcome.error, ENGINE_MISSING_MESSAGE);
});
