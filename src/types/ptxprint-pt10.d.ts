declare module 'ptxprint-pt10' {
  /**
   * Changes on top of a saved PTXprint configuration that the bridge applies itself. `null` or
   * missing keeps the saved value. The panel sends only the font (the bridge sets every font style
   * from it); its other settings travel as `settings`.
   */
  export type PtxOverrides = {
    fontFamily?: string | null;
  };

  /** A saved PTXprint configuration of a project */
  export type PtxConfigInfo = {
    name: string;
    fonts: string[];
    /** Fonts the configuration (or its styles) uses that are not installed on this computer */
    missingFonts: string[];
    /** No font is set (no saved font and no default font in the project's Paratext settings) */
    noFont?: boolean;
    /**
     * The value PTXprint uses for every setting of `src/ptxprint-views.json`, by cfg key
     * (`section/option`), as `ptxprint.cfg` stores it (check boxes "True" / "False")
     */
    values: Record<string, string>;
    /** Cfg keys locked in the project's PTXprint settings (they cannot be changed here) */
    locked: string[];
    /** False for a configuration that is not saved in the project yet (Default, until saved) */
    saved?: boolean;
    /** Locked with PTXprint's password (only that there is one, never the password) */
    hasPassword?: boolean;
  };

  /** Which installed fonts have every letter the chosen books use */
  export type PtxFontCoverage = {
    /** How many different characters the books print */
    characters: number;
    /** Fonts that have them all, alphabetised */
    covering: string[];
    /** Up to 3 of those to offer first (fonts with real bold and italic) */
    suggested: string[];
    /** The other fonts: how many of the characters each lacks, and a few of them */
    missing: Record<string, { count: number; sample: string }>;
  };

  export type PtxFontCoverageResult = ({ ok: true } & PtxFontCoverage) | PtxFailure;

  /** A plain-English warning from a typesetting run */
  export type PtxWarning = {
    level: string;
    message: string;
  };

  export type PtxFailureKind = 'input' | 'font' | 'usfm' | 'typesetting' | 'engine';

  export type PtxFailure = {
    ok: false;
    /** Plain-English description of what went wrong */
    error: string;
    /** Last lines of engine output, for support */
    log?: string;
    /**
     * What sort of failure a typeset was: `input` (the request: no books, a bad range, no such
     * configuration), `font`, `usfm` (XeTeX stopped on an error in the text PTXprint generated),
     * `typesetting` (no PDF for another reason) or `engine` (could not run, took too long, internal
     * error). Missing for other commands.
     */
    kind?: PtxFailureKind;
    /** CopyConfig: the projects written before it failed, and those not written (names) */
    copied?: string[];
    failed?: string[];
    /** True when the bundled engine could not be found in the extension folder */
    engineMissing?: boolean;
    /** True when the run was stopped by the user or replaced by a newer run */
    cancelled?: boolean;
    /** Plain-English warnings gathered before the run failed */
    warnings?: PtxWarning[];
    /** PTXprint's name for the PDF it was making, when it got as far as naming it (typeset) */
    pdfName?: string;
  };

  export type PtxListConfigsResult =
    | {
        ok: true;
        configs: PtxConfigInfo[];
        /** The engine found no fonts at all, so missing fonts could not be worked out */
        fontsUnreadable?: boolean;
        /** How many chapters each of the project's books has, by book id (canon order) */
        chapters: Record<string, number>;
      }
    | PtxFailure;

  export type PtxListFontsResult = { ok: true; fonts: string[] } | PtxFailure;

  /** A project in the Import settings, Copy configuration and Import scripture lists */
  export type PtxProjectInfo = {
    /** Short name */
    name: string;
    fullName: string;
    /** The Paratext project id; absent for a project only PTXprint uses (imported Scripture) */
    id?: string;
    ptxprintOnly?: boolean;
    /** False for a published resource: nothing is written into it */
    editable: boolean;
  };

  export type PtxListProjectsResult = { ok: true; projects: PtxProjectInfo[] } | PtxFailure;

  export type PtxTypesetSuccess = {
    ok: true;
    pdfPath: string;
    pages: number;
    seconds: number;
    warnings: PtxWarning[];
    /** The PDF itself, so the panel can show it without file access; left out for a large PDF */
    pdfBase64?: string;
    /** True when the PDF was too large to send for the preview; use Open PDF */
    previewSkipped?: boolean;
    /** Size of the PDF file */
    pdfBytes?: number;
    /** True when this was a Quick run (one unrefined pass): the export file name ends `_quick` */
    quickRun?: boolean;
    /** The copy in `Documents\Paratext exports\<project>\` (missing if that failed) */
    exportPath?: string;
    /** Its file name, e.g. `TestProj_RUT_2026-12-03_1205.pdf` */
    exportName?: string;
    /** The export folder */
    exportDir?: string;
    /** The user's Documents folder, when known (Save a copy… starts there) */
    documentsDir?: string;
    /** Why the PDF could not be put in the export folder, in plain English (`pdfPath` still works) */
    exportError?: string;
    /** The publication printed (Print selected) */
    publication?: string;
  };

  export type PtxOpenPdfResult = { ok: true } | PtxFailure;

  export type PtxTypesetResult = PtxTypesetSuccess | PtxFailure;

  /** What the panel asks the backend to typeset */
  export type PtxTypesetRequest = {
    projectId: string;
    /** Book IDs, e.g. `['RUT']`; empty when `bookList` is sent */
    books: string[];
    /**
     * A typed list of books and passages in PTXprint's own form (`RUT 2-3; MRK 1:3-5`, `MAT-REV`),
     * sent instead of `books` and `chapters`; the engine checks it with PTXprint's parser
     */
    bookList?: string;
    /** PTXprint's Quick run: one XeTeX pass, quicker and less refined */
    quickRun?: boolean;
    /** Saved configuration name; missing means the project's default configuration */
    config?: string;
    /**
     * Unsaved changes for this PDF only: cfg key (`section/option`) → value as `ptxprint.cfg`
     * stores it
     */
    settings?: Record<string, string>;
    overrides?: PtxOverrides;
    /** Part of the one book chosen; missing means the whole book (only with exactly one book) */
    chapters?: { from: number; to: number };
    /** Changes beyond ptxprint.cfg settings, by applier name (engine/bridge/extras.py) */
    extras?: Record<string, unknown>;
    /** Print selected: a publication of the configuration (PTXprint's -B); its books are printed */
    publication?: string;
  };

  /** The book choice Save stores in the configuration, as PTXprint's own Save does */
  export type PtxBookChoice =
    | { scope: 'single'; book: string; chapterFrom: number; chapterTo: number }
    | { scope: 'multiple'; books: string[] }
    /** A typed list of books and passages, stored as PTXprint stores its book list */
    | { scope: 'portions'; text: string };

  /** Save a copy…: copy a PDF this extension made to a path the user typed */
  export type PtxCopyPdfRequest = {
    pdfPath: string;
    /** A folder, or a folder and a file name */
    target: string;
    /** Replace a file that is already there */
    replace?: boolean;
  };

  export type PtxCopyPdfResult =
    | { ok: true; savedPath: string }
    | (PtxFailure & {
        /** The target is already there: ask, then send again with `replace` */
        exists?: boolean;
      });

  /** Save changes in one of the project's PTXprint configurations (or a new one) */
  export type PtxSaveConfigRequest = {
    projectId: string;
    /** The configuration the changes were made to */
    config: string;
    /** The name to save as: `config` itself, or a new name for a new configuration */
    saveAs: string;
    /** Cfg key (`section/option`) → value as `ptxprint.cfg` stores it */
    settings: Record<string, string>;
    /** A new Body text (regular) font; the bridge sets every font style from it */
    fontFamily?: string;
    /** What to export, stored as PTXprint's book choice */
    bookChoice?: PtxBookChoice;
    /** Save as an existing configuration (not Default, not one with a password): replace it */
    replace?: boolean;
    /** Changes beyond ptxprint.cfg settings, by applier name (engine/bridge/extras.py) */
    extras?: Record<string, unknown>;
  };

  export type PtxSaveConfigResult =
    | {
        ok: true;
        /** The configuration that was written */
        config: string;
        /** True when a new configuration was made */
        created: boolean;
        /** True when an existing configuration was replaced */
        replaced?: boolean;
        message?: string;
      }
    | PtxFailure;

  /**
   * One of the engine's commands on the allow-list in `src/engine/engine-commands.ts`, with its own
   * fields (e.g. `{ projectId, command: 'checkPath', path, kind }`)
   */
  export type PtxEngineRequest = { projectId: string; command: string } & Record<string, unknown>;

  /** The engine's result fields, or a failure in plain English */
  export type PtxEngineResult = ({ ok: true } & Record<string, unknown>) | PtxFailure;

  /** Sent on the `ptxprintPt10.progress` network event while a run is going */
  export type PtxProgressEvent = {
    projectId: string;
    runId: number;
    stage: string;
    message: string;
    /** From a font or configuration listing (e.g. the first-use preparation), not a typeset */
    listing?: boolean;
  };
}

declare module 'papi-shared-types' {
  import type {
    PtxCopyPdfRequest,
    PtxCopyPdfResult,
    PtxEngineRequest,
    PtxEngineResult,
    PtxFontCoverageResult,
    PtxListConfigsResult,
    PtxListFontsResult,
    PtxListProjectsResult,
    PtxOpenPdfResult,
    PtxSaveConfigRequest,
    PtxSaveConfigResult,
    PtxTypesetRequest,
    PtxTypesetResult,
  } from 'ptxprint-pt10';

  /** Quick run (PTXprint's box): remembered for this user */
  export interface SettingTypes {
    'ptxprintPt10.quickRun': boolean;
  }

  export interface CommandHandlers {
    /**
     * Open the PDF dialog. Accepts the id of the web view the menu was used from, or a project id;
     * with neither, asks the user to pick a project.
     *
     * @returns The id of the PTXprint web view, or `undefined` if none was opened
     */
    'ptxprintPt10.open': (webViewIdOrProjectId?: string) => Promise<string | undefined>;
    /** List the saved PTXprint configurations of a project */
    'ptxprintPt10.listConfigs': (projectId: string) => Promise<PtxListConfigsResult>;
    /**
     * The projects Paratext 10 knows (those it can open) and those only PTXprint uses, for Import
     * settings, Copy configuration and Import scripture. Reads names only.
     */
    'ptxprintPt10.listProjects': (projectId: string) => Promise<PtxListProjectsResult>;
    /** List the fonts installed on this computer, sorted case-insensitively */
    'ptxprintPt10.listFonts': (projectId?: string) => Promise<PtxListFontsResult>;
    /** Which installed fonts have every letter the chosen books of a project use */
    'ptxprintPt10.fontCoverage': (
      projectId: string,
      books: string[],
    ) => Promise<PtxFontCoverageResult>;
    /** Typeset with the bundled PTXprint engine. Stops any run already going. */
    'ptxprintPt10.typeset': (request: PtxTypesetRequest) => Promise<PtxTypesetResult>;
    /** Stop the run going for this project, if any. Returns true if one was stopped. */
    'ptxprintPt10.cancel': (projectId: string, includeActions?: boolean) => Promise<boolean>;
    /** Open a PDF produced by this extension in the system's PDF viewer */
    'ptxprintPt10.openPdf': (pdfPath: string) => Promise<PtxOpenPdfResult>;
    /**
     * Open a PDF produced by this extension in the PDF program, for the user to print there
     * (Ctrl+P)
     */
    'ptxprintPt10.printPdf': (pdfPath: string) => Promise<PtxOpenPdfResult>;
    /** Open File Explorer on the folder of a PDF this extension made, with the PDF selected */
    'ptxprintPt10.openFolder': (pdfPath: string) => Promise<PtxOpenPdfResult>;
    /** Save a copy of a PDF this extension made to a path the user typed */
    'ptxprintPt10.copyPdf': (request: PtxCopyPdfRequest) => Promise<PtxCopyPdfResult>;
    /**
     * Save changes in a project's PTXprint configuration, or as a new configuration. This writes
     * the project's PTXprint settings (`shared/ptxprint/<name>/ptxprint.cfg`).
     */
    'ptxprintPt10.saveConfig': (request: PtxSaveConfigRequest) => Promise<PtxSaveConfigResult>;
    /**
     * Run one of the engine's commands on the allow-list in `src/engine/engine-commands.ts`
     * (`projectDefaults`, `checkPath`, `deleteConfig`, …). Those that write to the project run one
     * at a time with its saves.
     */
    'ptxprintPt10.engine': (request: PtxEngineRequest) => Promise<PtxEngineResult>;
  }
}
