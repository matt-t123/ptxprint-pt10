/**
 * What the panel shows about fonts, from the engine's results: saved configurations (including
 * "this project has no font set"), and which installed fonts have every letter the chosen books use.
 *
 * No PAPI imports (only types), so it can be unit-tested with the fake bridge under plain Node.
 */
import type { PtxConfigInfo, PtxFontCoverage } from 'ptxprint-pt10';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export function compareCaseInsensitive(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

/** A record of string values (non-string values are left out) */
export function toStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/** The `configs` of an engine `listConfigs` result, sorted by name */
export function toConfigs(raw: unknown): PtxConfigInfo[] {
  const list: unknown[] = Array.isArray(raw) ? raw : [];
  return list
    .filter(isRecord)
    .filter((c) => typeof c.name === 'string' && c.name)
    .map((c) => ({
      name: String(c.name),
      fonts: asStringArray(c.fonts),
      // Body and style fonts: a font override replaces both (the engine says which styles it changed)
      missingFonts: [
        ...new Set([...asStringArray(c.missingFonts), ...asStringArray(c.missingStyleFonts)]),
      ],
      ...(c.noFont === true ? { noFont: true } : {}),
      // Every setting's value as ptxprint.cfg stores it, and the settings locked in the project
      values: toStringRecord(c.values),
      locked: asStringArray(c.locked),
      ...(c.hasPassword === true ? { hasPassword: true } : {}),
      // A configuration the project has no saved settings for yet (Default, until it is saved)
      ...(c.saved === false ? { saved: false } : {}),
    }))
    .sort((a, b) => compareCaseInsensitive(a.name, b.name));
}

/** An engine `fontCoverage` result */
export function toFontCoverage(result: Record<string, unknown>): PtxFontCoverage {
  const missing: PtxFontCoverage['missing'] = {};
  if (isRecord(result.missing))
    Object.entries(result.missing).forEach(([font, value]) => {
      if (isRecord(value) && typeof value.count === 'number')
        missing[font] = {
          count: value.count,
          sample: typeof value.sample === 'string' ? value.sample : '',
        };
    });
  return {
    characters: typeof result.characters === 'number' ? result.characters : 0,
    covering: asStringArray(result.covering).sort(compareCaseInsensitive),
    suggested: asStringArray(result.suggested),
    missing,
  };
}

/** True while typesetting must wait for a font: the configuration has none and none is chosen */
export function needsFontChoice(
  config: PtxConfigInfo | undefined,
  chosenFont: string | null | undefined,
): boolean {
  return !!config?.noFont && !chosenFont;
}

export type FontGroups = {
  /** Fonts with every letter the chosen books use, alphabetised */
  covering: string[];
  /** The rest, alphabetised; `missing` is how many of those letters the font lacks, if known */
  other: { name: string; missing?: number }[];
};

/** The font list split by coverage, or undefined while coverage is unknown (one plain list then) */
export function groupFonts(
  fonts: string[],
  coverage: PtxFontCoverage | undefined,
): FontGroups | undefined {
  if (!coverage) return undefined;
  const covering = new Set(coverage.covering.map((f) => f.toLowerCase()));
  const missing = new Map(Object.entries(coverage.missing).map(([f, m]) => [f.toLowerCase(), m]));
  const sorted = [...fonts].sort(compareCaseInsensitive);
  return {
    covering: sorted.filter((f) => covering.has(f.toLowerCase())),
    other: sorted
      .filter((f) => !covering.has(f.toLowerCase()))
      .map((name) => {
        const count = missing.get(name.toLowerCase())?.count;
        return count === undefined ? { name } : { name, missing: count };
      }),
  };
}

export type CoverageWarning = {
  font: string;
  /** How many of the letters the books use the font lacks */
  missing: number;
  /** A few of them */
  sample: string;
  /** Up to 3 installed fonts that have them all, as one-click choices */
  suggestions: string[];
};

/**
 * A warning before typesetting when the chosen font (or, with none chosen, the saved one) lacks
 * letters the chosen books use. Undefined when it has them all, or when that is not known (e.g. the
 * saved font is not installed: the panel says so separately).
 */
export function coverageWarning(
  chosenFont: string | null | undefined,
  savedFont: string | undefined,
  coverage: PtxFontCoverage | undefined,
): CoverageWarning | undefined {
  const font = chosenFont || savedFont;
  if (!font || !coverage) return undefined;
  const entry = Object.entries(coverage.missing).find(
    ([name]) => name.toLowerCase() === font.toLowerCase(),
  );
  if (!entry) return undefined;
  const pool = coverage.suggested.length > 0 ? coverage.suggested : coverage.covering;
  return {
    font,
    missing: entry[1].count,
    sample: entry[1].sample,
    suggestions: pool.filter((f) => f.toLowerCase() !== font.toLowerCase()).slice(0, 3),
  };
}

/**
 * listConfigs' `chapters`: chapter counts by book id (anything malformed is left out). PTXprint's 0
 * and 999 both mean no chapter range can be chosen: both become 0.
 */
export function toChapterCounts(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw)
      .filter(
        (entry): entry is [string, number] =>
          /^[0-9A-Z]{3}$/.test(entry[0]) &&
          typeof entry[1] === 'number' &&
          Number.isInteger(entry[1]) &&
          entry[1] >= 0 &&
          entry[1] <= 999,
      )
      .map(([book, count]) => [book, count === 999 ? 0 : count]),
  );
}

/** A typeset result's export folder fields (strings only) */
export function toExportFields(result: Record<string, unknown>): {
  exportPath?: string;
  exportName?: string;
  exportDir?: string;
  documentsDir?: string;
  exportError?: string;
} {
  const keys = ['exportPath', 'exportName', 'exportDir', 'documentsDir', 'exportError'] as const;
  return Object.fromEntries(
    keys.flatMap((key) => {
      const value = result[key];
      return typeof value === 'string' && value ? [[key, value]] : [];
    }),
  );
}
