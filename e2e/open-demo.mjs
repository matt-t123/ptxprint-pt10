// Opens Paratext 10 normally (no debugging port) and shows the PTXprint panel for a project.
// Leaves Paratext 10 running for the user. Usage: node open-demo.mjs [ProjectShortName]
// (default: the test project, from test-project.local.json or PTX_TEST_PROJECT)
import { spawn } from 'node:child_process';
import {
  NO_TEST_PROJECT,
  PT10_EXE,
  log,
  papiCommand,
  projectId,
  runningPt10Pids,
  testProject,
  waitForCommand,
} from './lib/pt10.mjs';

const shortName = process.argv[2] ?? testProject();
if (!shortName) {
  log(`Name a project (node open-demo.mjs <short name>), or set one: ${NO_TEST_PROJECT}`);
  process.exit(1);
}

if (runningPt10Pids().length === 0) {
  log(`starting ${PT10_EXE}`);
  spawn(PT10_EXE, [], { detached: true, stdio: 'ignore' }).unref();
} else {
  log('Paratext 10 is already running; using it');
}
await waitForCommand('ptxprintPt10.open', { timeoutMs: 180_000 });
const id = await papiCommand('ptxprintPt10.open', projectId(shortName));
log(`PTXprint panel open for ${shortName}: ${id}`);
process.exit(0);
