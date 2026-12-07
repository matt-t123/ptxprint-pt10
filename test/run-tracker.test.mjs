// Unit tests for the run tracker (src/engine/run-tracker.ts) with the fake bridge: what Stop and
// closing a panel stop, and when. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBridge } from '../src/engine/bridge-runner.ts';
import { RunTracker, STOPPED_MESSAGE } from '../src/engine/run-tracker.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeBridge = path.join(here, 'fake-bridge.mjs');

/** A tracker over the fake bridge that records every engine it starts */
function makeTracker() {
  const started = [];
  const tracker = new RunTracker((request, onProgress) => {
    const child = spawn(process.execPath, [fakeBridge], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const entry = { request, child, startedAt: Date.now() };
    child.on('close', () => {
      entry.closedAt = Date.now();
    });
    started.push(entry);
    return runBridge(() => child, request, onProgress);
  });
  return { tracker, started };
}

/** A promise for a project lookup that the test finishes when it wants */
function deferred(value) {
  let resolve;
  const promise = new Promise((r) => {
    resolve = () => r(value);
  });
  return { promise, resolve };
}

const exited = (child) =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.on('close', resolve);
  });

const pending = Symbol('pending');
const stateAfter = (promise, ms) =>
  Promise.race([promise, new Promise((r) => setTimeout(() => r(pending), ms))]);

test(
  'typeset is tracked before any await: Stop during the project lookup never starts the engine',
  { timeout: 30000 },
  async () => {
    const { tracker, started } = makeTracker();
    const lookup = deferred({ command: 'slow' });
    const outcome = tracker.typeset(
      'P1',
      () => lookup.promise,
      () => {},
    );
    // Synchronously after the call, while the lookup is still going on
    assert.equal(tracker.cancelTypeset('P1'), true);
    lookup.resolve();
    const result = await outcome;
    assert.equal(result.ok, false);
    assert.equal(result.cancelled, true);
    assert.equal(result.error, STOPPED_MESSAGE);
    assert.equal(started.length, 0, 'the engine was started after Stop');
  },
);

test(
  'closing the panel during the project lookup stops the typeset before the engine starts',
  { timeout: 30000 },
  async () => {
    const { tracker, started } = makeTracker();
    const lookup = deferred({ command: 'slow' });
    const outcome = tracker.typeset(
      'P1',
      () => lookup.promise,
      () => {},
    );
    tracker.panelClosed('P1');
    lookup.resolve();
    assert.equal((await outcome).cancelled, true);
    assert.equal(started.length, 0);
  },
);

test('Stop after the engine started stops the engine', { timeout: 30000 }, async () => {
  const { tracker, started } = makeTracker();
  const outcome = tracker.typeset(
    'P1',
    async () => ({ command: 'slow' }),
    () => tracker.cancelTypeset('P1'),
  );
  assert.equal((await outcome).cancelled, true);
  assert.equal(started.length, 1);
  await exited(started[0].child);
});

test(
  'a new typeset stops the one before; Stop for another project does nothing',
  { timeout: 30000 },
  async () => {
    const { tracker, started } = makeTracker();
    let firstStarted;
    const firstRunning = new Promise((r) => {
      firstStarted = r;
    });
    const first = tracker.typeset('P1', async () => ({ command: 'slow' }), firstStarted);
    await Promise.race([firstRunning, first]);
    const second = tracker.typeset(
      'P2',
      async () => ({ command: 'typeset', books: ['RUT'] }),
      () => {},
    );
    assert.equal((await first).cancelled, true);
    assert.equal(tracker.cancelTypeset('P1'), false);
    assert.equal((await second).ok, true);
    assert.equal(started.length, 2);
  },
);

test(
  'closing a panel stops its listings, not those of another project',
  { timeout: 30000 },
  async () => {
    const { tracker, started } = makeTracker();
    const p1 = tracker.other('P1', async () => ({ command: 'slow' }));
    const p2 = tracker.other('P2', async () => ({ command: 'slow' }));
    // Let both engines start
    while (started.length < 2) await new Promise((r) => setTimeout(r, 20));
    tracker.panelClosed('P1');
    const r1 = await p1;
    assert.equal(r1.cancelled, true);
    await exited(started[0].child);
    assert.equal(await stateAfter(p2, 300), pending, "the other project's listing was stopped");
    tracker.stopAll();
    assert.equal((await p2).cancelled, true);
    await exited(started[1].child);
  },
);

test(
  'closing the panel during the project lookup stops a listing before it starts',
  { timeout: 30000 },
  async () => {
    const { tracker, started } = makeTracker();
    const lookup = deferred({ command: 'slow' });
    const outcome = tracker.other('P1', () => lookup.promise);
    tracker.panelClosed('P1');
    lookup.resolve();
    assert.equal((await outcome).cancelled, true);
    assert.equal(started.length, 0);
  },
);

test(
  'a failed project lookup is reported, and nothing is left tracked',
  { timeout: 30000 },
  async () => {
    const { tracker, started } = makeTracker();
    const outcome = await tracker.typeset(
      'P1',
      async () => {
        throw new Error('Could not read the project: gone');
      },
      () => {},
    );
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, 'Could not read the project: gone');
    assert.equal(tracker.cancelTypeset(), false);
    assert.equal(started.length, 0);
  },
);

test(
  'a newer run with the same supersede key stops the older one; other keys are left alone',
  { timeout: 30000 },
  async () => {
    const { tracker, started } = makeTracker();
    const first = tracker.other('P1', async () => ({ command: 'slow' }), undefined, 'cov:P1');
    const otherProject = tracker.other(
      'P2',
      async () => ({ command: 'slow' }),
      undefined,
      'cov:P2',
    );
    await new Promise((r) => setTimeout(r, 300));
    const second = tracker.other(
      'P1',
      async () => ({ command: 'fontCoverage' }),
      undefined,
      'cov:P1',
    );
    assert.equal((await first).cancelled, true);
    assert.equal((await second).ok, true);
    assert.equal(await stateAfter(otherProject, 200), pending);
    tracker.stopAll();
    assert.equal((await otherProject).cancelled, true);
    await Promise.all(started.map((s) => exited(s.child)));
  },
);

test(
  'a save is let finish: Stop, a panel closing and the extension stopping leave it running; stopping waits for it',
  { timeout: 30000 },
  async () => {
    const { tracker, started } = makeTracker();
    const save = tracker.other(
      undefined,
      async () => ({ command: 'slowSave' }),
      undefined,
      undefined,
      {
        finishOnStop: true,
      },
    );
    const listing = tracker.other('P1', async () => ({ command: 'slow' }));
    while (started.length < 2) await new Promise((r) => setTimeout(r, 20));
    tracker.panelClosed('P1');
    tracker.cancelOthers();
    tracker.stopAll();
    assert.equal((await listing).cancelled, true);
    const t0 = Date.now();
    await tracker.savesFinished(20000);
    const outcome = await stateAfter(save, 50);
    assert.notEqual(outcome, pending, 'savesFinished returned before the save finished');
    assert.equal(outcome.ok, true);
    assert.equal(outcome.result.config, 'Saved');
    assert.ok(Date.now() - t0 < 15000);
    await Promise.all(started.map((s) => exited(s.child)));
    // Nothing left to wait for
    const t1 = Date.now();
    await tracker.savesFinished(5000);
    assert.ok(Date.now() - t1 < 1000);
  },
);

test(
  'saves to one project run one at a time; another project saves meanwhile',
  { timeout: 30000 },
  async () => {
    const { tracker, started } = makeTracker();
    const save = (projectId) =>
      tracker.other(
        undefined,
        async () => ({ command: 'slowSave', projectId }),
        undefined,
        undefined,
        {
          finishOnStop: true,
          queueKey: `save:${projectId}`,
        },
      );
    const first = save('P1');
    const second = save('P1');
    const otherProject = save('P2');
    await new Promise((r) => setTimeout(r, 700));
    assert.deepEqual(
      started.map((s) => s.request.projectId),
      ['P1', 'P2'],
      'the second save to P1 started before the first finished',
    );
    assert.equal(await stateAfter(second, 0), pending);
    assert.equal((await first).ok, true);
    assert.equal((await second).ok, true);
    assert.equal((await otherProject).ok, true);
    assert.deepEqual(
      started.map((s) => s.request.projectId),
      ['P1', 'P2', 'P1'],
    );
    // the second started only once the first's engine had exited
    assert.ok(started[0].closedAt !== undefined && started[2].startedAt >= started[0].closedAt);
    await Promise.all(started.map((s) => exited(s.child)));
  },
);

test('the engine passthrough lets a newer picture preview stop an older one (supersede)', async () => {
  const { ENGINE_COMMANDS } = await import('../src/engine/engine-commands.ts');
  assert.equal(ENGINE_COMMANDS.pictureThumb.supersede, true);
  assert.equal(ENGINE_COMMANDS.listPictures.supersede, undefined);
});
