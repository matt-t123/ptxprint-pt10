/**
 * PTXprint's reset buttons beside a setting (copyright, note callers, colophon, tab groups) and the
 * lists the path fields offer, from the engine's `projectDefaults`.
 *
 * No PAPI imports, so it can be unit-tested under plain Node.
 */

/** A file PTXprint offers by name, with the form it is stored in (e.g. `${pdfassets}/watermarks/…`) */
export type StoredFile = { name: string; stored: string };

export type ProjectDefaults = {
  /** The Paratext project's copyright statement, tidied as PTXprint does; empty when there is none */
  copyright: string;
  /** The project's own footnote / cross-reference callers (its LDML), comma-separated; may be empty */
  fnCallersProject: string;
  fnCallersDefault: string;
  xrCallersProject: string;
  xrCallersDefault: string;
  colophon: string;
  tabGroups: string;
  modules: StoredFile[];
  pdfAssets: { watermarks: StoredFile[]; borderArt: StoredFile[] };
  frtTemplates: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');

function files(value: unknown): StoredFile[] {
  return (Array.isArray(value) ? value : [])
    .filter(isRecord)
    .filter((f) => typeof f.stored === 'string' && f.stored)
    .map((f) => ({ name: str(f.name) || str(f.stored), stored: str(f.stored) }));
}

/** The engine's `projectDefaults` result, checked */
export function toProjectDefaults(raw: unknown): ProjectDefaults {
  const r = isRecord(raw) ? raw : {};
  const assets = isRecord(r.pdfAssets) ? r.pdfAssets : {};
  return {
    copyright: str(r.copyright),
    fnCallersProject: str(r.fnCallersProject),
    fnCallersDefault: str(r.fnCallersDefault),
    xrCallersProject: str(r.xrCallersProject),
    xrCallersDefault: str(r.xrCallersDefault),
    colophon: str(r.colophon),
    tabGroups: str(r.tabGroups),
    modules: files(r.modules),
    pdfAssets: { watermarks: files(assets.watermarks), borderArt: files(assets.borderArt) },
    frtTemplates: (Array.isArray(r.frtTemplates) ? r.frtTemplates : []).filter(
      (n): n is string => typeof n === 'string',
    ),
  };
}

/**
 * The settings PTXprint has a reset button beside: its tooltip (word for word, its line breaks as
 * spaces) and the key of the dialog's "done" message.
 */
export const RESETS: Readonly<Record<string, { tooltip: string; done: string }>> = {
  'project/copyright': {
    tooltip:
      'Clicking this button will reload the Copyright Statement from the Paratext project settings.',
    done: 'reset_copyright_done',
  },
  'notes/fncallers': {
    tooltip:
      'Clicking this button will reload the footnote callers from the Paratext project settings. If the callers have not been defined in the Paratext project, or are already showing, then a default set will appear.',
    done: 'reset_callers_done',
  },
  'notes/xrcallers': {
    tooltip:
      'Clicking this button will reload the cross-ref callers from the Paratext project settings. If the callers have not been defined in the Paratext project, or are already showing, then a default set will appear.',
    done: 'reset_callers_done',
  },
  'project/colophontext': {
    tooltip:
      'Clicking this button will reload the default Colophon text markers which include the Copyright statement tag, the License statement tag, and the Illustration credits tag. Your current colophon text will be replaced.',
    done: 'reset_colophon_done',
  },
  'thumbtabs/groups': {
    tooltip: 'Clicking this button will replace the Grouped Tabs list with the default groups.',
    done: 'reset_tabGroups_done',
  },
};

export type ResetOutcome = { value: string } | { problem: 'noCopyright' };

/**
 * What a reset button puts in its setting, as PTXprint's handler does (gtkview.py
 * onResetCopyrightClicked, onResetFNcallersClicked, onResetXRcallersClicked, onColophonResetClicked,
 * onResetTabGroupsClicked); undefined for a setting with no reset button.
 */
export function resetValue(
  key: string,
  defaults: ProjectDefaults,
  current: string,
): ResetOutcome | undefined {
  const callers = (project: string, fallback: string) =>
    // The project's callers; PTXprint's set when it has none or they are already showing
    ({ value: !project || current === project ? fallback : project });
  switch (key) {
    case 'project/copyright':
      return defaults.copyright ? { value: defaults.copyright } : { problem: 'noCopyright' };
    case 'notes/fncallers':
      return callers(defaults.fnCallersProject, defaults.fnCallersDefault);
    case 'notes/xrcallers':
      return callers(defaults.xrCallersProject, defaults.xrCallersDefault);
    case 'project/colophontext':
      return { value: defaults.colophon };
    case 'thumbtabs/groups':
      return { value: defaults.tabGroups };
    default:
      return undefined;
  }
}

/** The bundled files a path setting offers by name (PTXprint opens its chooser in that folder) */
export function filesFor(key: string, defaults: ProjectDefaults | undefined): StoredFile[] {
  if (!defaults) return [];
  if (key === 'paper/watermarkpdf') return defaults.pdfAssets.watermarks;
  if (/^fancy\/(pageborder|sectionheader|endofbook|versedecorator)pdf$/.test(key))
    return defaults.pdfAssets.borderArt;
  if (key === 'project/modulefile') return defaults.modules;
  return [];
}
