// The one Paratext project the real-engine and in-app tests may use (they only read it, or copy it).
// Set per machine: PTX_TEST_PROJECT, else test-project.local.json at the repo root (gitignored; see
// test-project.example.json). Unset: those tests skip.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEST_PROJECT_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'test-project.local.json',
);

export const NO_TEST_PROJECT =
  'no test project set: copy test-project.example.json to test-project.local.json and put a ' +
  "Paratext project's short name in it, or set PTX_TEST_PROJECT";

/** The test project's short name, or undefined when none is set */
export function testProject() {
  const fromEnv = process.env.PTX_TEST_PROJECT?.trim();
  if (fromEnv) return fromEnv;
  if (!existsSync(TEST_PROJECT_FILE)) return undefined;
  const { project } = JSON.parse(readFileSync(TEST_PROJECT_FILE, 'utf8'));
  return typeof project === 'string' && project.trim() ? project.trim() : undefined;
}
