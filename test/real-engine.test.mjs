// Runs the bridge runner against the real bundled engine, the way the extension does: python.exe
// from engine/ with the extension root as cwd. Skipped when the engine has not been built, or when
// the test project (see test-project.mjs, the only project tests use) is not set or not installed.
// Writes only to temporary folders: the work folder, and a stand-in for Documents (every typeset
// also puts a copy in Documents\Paratext exports); the bridge never writes into the project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBridge } from '../src/engine/bridge-runner.ts';
import { NO_TEST_PROJECT, testProject } from './test-project.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const python = path.join(root, 'engine', 'python', 'python.exe');
const project = testProject();
const projectDir =
  project &&
  path.join(os.homedir(), '.paratext-10-studio', 'projects', 'Paratext 9 Projects', project);
const skip =
  (!existsSync(python) && 'engine not built') ||
  (!project && NO_TEST_PROJECT) ||
  (!existsSync(projectDir) && `project ${project} not installed`) ||
  false;

const workDir = mkdtempSync(path.join(os.tmpdir(), 'ptxprint-pt10-test-'));
/** Stands in for the user's Documents folder, so no export lands in the real one */
const documentsDir = mkdtempSync(path.join(os.tmpdir(), 'ptxprint-pt10-documents-'));
const start = () =>
  spawn('engine\\python\\python.exe', ['-I', '-X', 'utf8', 'engine/bridge/ptx_bridge.py'], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, PTXPRINT_PT10_DOCUMENTS: documentsDir },
  });

test('real engine: listFonts', { skip, timeout: 120000 }, async () => {
  const outcome = await runBridge(start, { command: 'listFonts', workDir }, () => {}).outcome;
  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(outcome.result.ok, true);
  assert.ok(outcome.result.fonts.length > 10);
});

test('real engine: listConfigs', { skip, timeout: 120000 }, async () => {
  const outcome = await runBridge(
    start,
    { command: 'listConfigs', projectName: project, workDir },
    () => {},
  ).outcome;
  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(outcome.result.ok, true, outcome.result.error);
  assert.ok(outcome.result.configs.some((c) => c.name === 'Default'));
});

test('real engine: typeset returns a PDF with progress', { skip, timeout: 600000 }, async () => {
  const progress = [];
  const outcome = await runBridge(
    start,
    {
      command: 'typeset',
      projectName: project,
      workDir,
      returnPdf: true,
      books: [process.env.PTXPRINT_TEST_BOOK ?? 'RUT'],
      overrides: { fontFamily: process.env.PTXPRINT_TEST_FONT ?? 'Charis SIL' },
    },
    (p) => progress.push(p),
  ).outcome;
  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(outcome.result.ok, true, outcome.result.error);
  assert.ok(progress.length > 0, 'no progress lines');
  assert.ok(outcome.result.pages > 0);
  const pdf = Buffer.from(outcome.result.pdfBase64, 'base64');
  assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
  // The export copy lands in the stand-in Documents, never the real one
  assert.equal(outcome.result.exportError, undefined, outcome.result.exportError);
  assert.ok(
    outcome.result.exportPath?.toLowerCase().startsWith(documentsDir.toLowerCase()),
    outcome.result.exportPath,
  );
  assert.ok(existsSync(outcome.result.exportPath));
  // Keep a copy for the preview harness (test/preview-harness)
  if (process.env.PTXPRINT_SAVE_PDF) writeFileSync(process.env.PTXPRINT_SAVE_PDF, pdf);
});

/** Every process as {pid, ppid, name} (tasklist has no parent ids, so ask CIM) */
function processTable() {
  const out = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId),$($_.ParentProcessId),$($_.Name)" }',
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [pid, ppid, name] = line.split(',');
      return { pid: Number(pid), ppid: Number(ppid), name: name.toLowerCase() };
    });
}

function descendantsOf(rootPid, table) {
  const found = [];
  const queue = [rootPid];
  while (queue.length) {
    const parent = queue.shift();
    table
      .filter((p) => p.ppid === parent && !found.some((f) => f.pid === p.pid))
      .forEach((p) => {
        found.push(p);
        queue.push(p.pid);
      });
  }
  return found;
}

const isAlive = (pid) =>
  execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], {
    encoding: 'utf8',
    windowsHide: true,
  }).includes(` ${pid} `);

test(
  'real engine: Stop mid-typeset leaves no PTXprint or XeTeX process behind',
  { skip, timeout: 300000 },
  async () => {
    let bridge;
    let typesetting = false;
    // Several long books so XeTeX is still running when we stop it
    const run = runBridge(
      () => {
        bridge = start();
        return bridge;
      },
      {
        command: 'typeset',
        projectName: project,
        workDir,
        books: (process.env.PTXPRINT_TEST_LONG_BOOKS ?? 'GEN EXO PSA ISA').split(' '),
        overrides: { fontFamily: process.env.PTXPRINT_TEST_FONT ?? 'Charis SIL' },
      },
      (p) => {
        if (p.stage === 'typeset') typesetting = true;
      },
      // No taskkill: this proves the bridge takes its children down when it is killed
    );
    let tree = [];
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      if (typesetting) {
        tree = descendantsOf(bridge.pid, processTable());
        if (tree.some((p) => p.name === 'xetex.exe')) break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    const names = tree.map((p) => `${p.name}#${p.pid}`).join(', ');
    assert.ok(
      tree.some((p) => p.name === 'xetex.exe') && tree.some((p) => p.name === 'python.exe'),
      `XeTeX never seen running under the bridge (saw: ${names})`,
    );
    run.cancel();
    const outcome = await run.outcome;
    assert.equal(outcome.cancelled, true);
    let survivors = tree;
    const gone = Date.now() + 10000;
    while (survivors.length && Date.now() < gone) {
      await new Promise((r) => setTimeout(r, 250));
      survivors = survivors.filter((p) => isAlive(p.pid));
    }
    survivors.forEach((p) => {
      try {
        process.kill(p.pid);
      } catch {
        // already gone
      }
    });
    assert.deepEqual(
      survivors.map((p) => `${p.name}#${p.pid}`),
      [],
      `still running after Stop (tree was: ${names})`,
    );
  },
);

test.after(() => {
  rmSync(workDir, { recursive: true, force: true });
  rmSync(documentsDir, { recursive: true, force: true });
});
