/**
 * Path settings (files PTXprint picks with its own chooser): how a stored value reads, a list of
 * paths, and what the engine's `checkPath` answered.
 *
 * No PAPI imports, so it can be unit-tested under plain Node.
 */

/**
 * A stored path as the user reads it: `${prjdir}/figures` is in this project's folder,
 * `${pdfassets}/…` comes with PTXprint, `${settingsdir}/…` is in Paratext's projects folder, and a
 * full path is shown with Windows' backslashes.
 */
export type PathDisplay =
  | { where: 'none' }
  | { where: 'project' | 'projects' | 'ptxprint' | 'output'; path: string }
  | { where: 'full'; path: string };

const WHERE: Record<string, 'project' | 'projects' | 'ptxprint' | 'output'> = {
  prjdir: 'project',
  settingsdir: 'projects',
  pdfassets: 'ptxprint',
  workingdir: 'output',
};

export function describeStoredPath(stored: string): PathDisplay {
  const value = stored.trim();
  if (!value || value === 'None') return { where: 'none' };
  const m = /^\$\{(\w+)\}\/(.*)$/.exec(value);
  if (m && WHERE[m[1]]) return { where: WHERE[m[1]], path: m[2].replace(/\//g, '\\') };
  return { where: 'full', path: value.replace(/\//g, '\\') };
}

/** A list path setting's value (PTXprint stores one path per line) as its paths */
export function splitPaths(value: string): string[] {
  const v = value.trim();
  if (!v || v === 'None') return [];
  return v
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function joinPaths(paths: readonly string[]): string {
  return paths.filter((p) => p.trim()).join('\n');
}

/** The value after a path is added to a list (no duplicates) or removed */
export function withPath(value: string, stored: string): string {
  const paths = splitPaths(value);
  return joinPaths(paths.includes(stored) ? paths : [...paths, stored]);
}

export function withoutPath(value: string, index: number): string {
  return joinPaths(splitPaths(value).filter((_, i) => i !== index));
}

export function movePath(value: string, index: number, by: -1 | 1): string {
  const paths = splitPaths(value);
  const to = index + by;
  if (index < 0 || index >= paths.length || to < 0 || to >= paths.length) return joinPaths(paths);
  [paths[index], paths[to]] = [paths[to], paths[index]];
  return joinPaths(paths);
}

export type PathCheck = { ok: true; stored: string } | { ok: false; reason: string };

/** The engine's `checkPath` answer, checked */
export function toPathCheck(result: unknown): PathCheck {
  const r = result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
  if (r.ok === true && typeof r.stored === 'string' && r.stored) return { ok: true, stored: r.stored };
  const reason = typeof r.error === 'string' && r.error ? r.error : 'That path could not be checked.';
  return { ok: false, reason };
}
