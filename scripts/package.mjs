// Builds the extension and assembles release/ptxprint-pt10/: the folder Paratext 10 loads from its
// installed-extensions directory (manifest.json at the root), plus the bundled engine if built.
//
// Usage: npm run package            (production build, then assemble)
//        npm run package -- --no-build   (assemble from the existing dist/)
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const engine = path.join(root, 'engine');
const release = path.join(root, 'release', 'ptxprint-pt10');

if (!process.argv.includes('--no-build')) {
  console.log('Building (production)…');
  execSync('npm run build:production', { cwd: root, stdio: 'inherit' });
}

for (const required of ['manifest.json', 'package.json', path.join('src', 'main.js')]) {
  if (!existsSync(path.join(dist, required)))
    throw new Error(`dist/${required} is missing; the build did not finish`);
}

rmSync(release, { recursive: true, force: true });
mkdirSync(release, { recursive: true });

// dist/ already holds exactly what Paratext 10 reads: manifest, package.json, src/main.js (with the
// web view inlined), src/types, assets and contributions.
cpSync(dist, release, { recursive: true });

const enginePython = path.join(engine, 'python', 'python.exe');
const engineBridge = path.join(engine, 'bridge', 'ptx_bridge.py');
if (existsSync(enginePython) && existsSync(engineBridge)) {
  console.log('Copying the bundled engine…');
  cpSync(engine, path.join(release, 'engine'), { recursive: true });
} else {
  console.warn(
    'WARNING: the engine is not built (engine/python/python.exe or engine/bridge/ptx_bridge.py is ' +
      'missing). The release will load in Paratext 10 but cannot typeset.',
  );
}

function folderSize(folder) {
  return readdirSync(folder, { withFileTypes: true }).reduce((total, entry) => {
    const full = path.join(folder, entry.name);
    return total + (entry.isDirectory() ? folderSize(full) : statSync(full).size);
  }, 0);
}

console.log(`\n${path.relative(root, release)}:`);
for (const entry of readdirSync(release, { withFileTypes: true })) {
  const full = path.join(release, entry.name);
  const size = entry.isDirectory() ? folderSize(full) : statSync(full).size;
  console.log(
    `  ${entry.name}${entry.isDirectory() ? '/' : ''}  ${(size / 1048576).toFixed(1)} MB`,
  );
}
console.log(`  total  ${(folderSize(release) / 1048576).toFixed(1)} MB`);
