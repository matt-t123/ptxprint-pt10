// Copies release/ptxprint-pt10/ into Paratext 10's installed-extensions folder, replacing any
// earlier copy. Paratext 10 loads every sub-folder there that has a manifest.json at its root.
//
// Usage: npm run package && npm run sideload
//        npm run sideload -- --allow-running   (copy even though Paratext 10 is open)
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'release', 'ptxprint-pt10');
const installedExtensions = path.join(os.homedir(), '.paratext-10-studio', 'installed-extensions');
const target = path.join(installedExtensions, 'ptxprint-pt10');

if (!existsSync(path.join(source, 'manifest.json')))
  throw new Error('release/ptxprint-pt10 is missing; run "npm run package" first');
if (!existsSync(installedExtensions))
  throw new Error(`${installedExtensions} does not exist; is Paratext 10 installed for this user?`);

function isParatext10Running() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execSync('tasklist /FI "IMAGENAME eq Paratext 10.exe" /NH', { encoding: 'utf8' });
    return out.toLowerCase().includes('paratext 10.exe');
  } catch {
    return false;
  }
}

if (isParatext10Running() && !process.argv.includes('--allow-running')) {
  console.error(
    'Paratext 10 is running. Close it first (its engine files may be in use), or pass --allow-running.',
  );
  process.exit(1);
}

// Only ever delete this extension's own folder
if (path.basename(target) !== 'ptxprint-pt10' || path.dirname(target) !== installedExtensions)
  throw new Error(`Refusing to replace unexpected path ${target}`);
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(source, target, { recursive: true });
console.log(`Side-loaded to ${target}`);
console.log(
  'Start Paratext 10; the menu item is ≡ > Export or print > "PDF" in a Scripture editor.',
);
