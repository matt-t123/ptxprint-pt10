import type { WebViewProps } from '@papi/core';
import papi from '@papi/frontend';
import { useLocalizedStrings, useProjectSetting, useSetting } from '@papi/frontend/react';
import { Canon } from '@sillsdev/scripture';
import { ChevronDown, Lock } from 'lucide-react';
import type { LocalizeKey } from 'platform-bible-utils';
import type {
  PtxConfigInfo,
  PtxFontCoverage,
  PtxProgressEvent,
  PtxTypesetResult,
  PtxTypesetSuccess,
} from 'ptxprint-pt10';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  Spinner,
  Tabs,
  TabsContent,
  useEvent,
} from 'platform-bible-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import localizedStringsFile from '../contributions/localizedStrings.json';
import viewsFile from './ptxprint-views.json';
import { FontComboBox } from './components/font-combo-box.component';
import { InlineConfirm } from './components/fields/inline-confirm.component';
import type { PathSupport } from './components/fields/path-field.component';
import { BottomBar } from './components/dialog/bottom-bar.component';
import { ConfigMenu } from './components/dialog/config-menu.component';
import { ExportFooter } from './components/dialog/footer.component';
import { ProgressBar } from './components/dialog/progress-bar.component';
import { SplitView } from './components/dialog/split-view.component';
import { StatusLine } from './components/dialog/status-line.component';
import { SettingsSearch } from './components/dialog/settings-search.component';
import { TabStrip } from './components/dialog/tab-strip.component';
import { MessageDialog } from './components/dialog/message-dialog.component';
import { LockDialog } from './components/dialog/lock-dialog.component';
import { SaveAsDialog } from './components/dialog/save-as-dialog.component';
import { type TransferKind, TransferDialogs } from './components/dialog/transfer-dialogs.component';
import { SelectBooksDialog } from './components/dialog/select-books-dialog.component';
import { TopRows } from './components/dialog/top-rows.component';
import { WhatToExport } from './components/dialog/what-to-export.component';
import { Notice } from './components/notice.component';
import { PdfPreview } from './components/pdf-preview.component';
import { PdfToolbar } from './components/pdf-toolbar.component';
import { SettingControl } from './components/setting-control.component';
import { dialogSchema } from './engine/dialog-schema-model';
import { savedNoteCleared } from './engine/saved-note-model';
import {
  buildSearchIndex,
  chooseTarget,
  opensSearch,
  type SettingHit,
} from './engine/settings-search-model';
import { coverageWarning, groupFonts, needsFontChoice } from './engine/panel-model';
import { PROGRESS_STEPS, type ProgressStep, progressStep } from './engine/progress-model';
import { DEFAULT_SPLIT } from './engine/split-model';
import { toPathCheck } from './engine/path-field-model';
import {
  filesFor,
  type ProjectDefaults,
  RESETS,
  resetValue,
  toProjectDefaults,
} from './engine/resets-model';
import {
  GROUP_PANELS,
  PANEL_SEARCH,
  type PanelProps,
  panelLevels,
  TAB_PANELS,
} from './panels/registry';
import {
  type BookChoiceProblem,
  bookChoiceProblem,
  type ChapterCounts,
  type ExportPicker,
  hasNoChapters,
  initialPicker,
  orderBooks,
  samePicker,
  singleBook,
  toBookChoice,
  toPicker,
  toTypeset,
  withBooks,
  withPickerChange,
  withPickerNow,
} from './engine/export-picker-model';
import { cleanSeps, namesInMessage } from './engine/range-model';
import {
  callersProblem,
  failureView,
  INVALID_CALLERS_TEXT,
  mainClick,
  workPdfName,
} from './engine/message-model';
import {
  configMenu,
  deleteKind,
  dropChangesOf,
  type MenuEntryId,
  saveAsOutcome,
  savesBeforeCreate,
  typedNameBreaksRule,
} from './engine/config-menu-model';
import {
  lockMode,
  lockOutcome,
  planLock,
  lockedNow,
  savesBeforeLock,
  settingBlockedByLock,
  withoutPassword,
} from './engine/lock-model';
import {
  defaultCopyTarget,
  type FooterReason,
  fileNameOf,
  footerState,
} from './engine/footer-model';
import {
  BODY_FONT_ID,
  buildSaveRequest,
  buildTypesetRequest,
  type ConfigDraft,
  describeFont,
  draftAfterSave,
  effectiveValue,
  findSetting,
  fontFamilyOf,
  hasChanges,
  isLocked,
  plainLabel,
  matchConfigName,
  MINI_VIEW_LEVEL,
  orderConfigNames,
  isDrawnByPanel,
  requirementReason,
  resetChanges,
  SCOPE_GROUP_ID,
  settingsByKey,
  spreadStart,
  toViewLevel,
  toViewsSchema,
  type ViewGroup,
  type ViewSetting,
  type ViewTab,
  unmetRequirement,
  visibleGroups,
  visibleSettings,
  visibleTabs,
  withChange,
  withExtras,
} from './engine/views-model';

/** The setting Search for settings chose */
const HIT_CSS =
  '[data-ptx-hit] { outline: 2px solid var(--ring); outline-offset: 3px; border-radius: 6px; background: color-mix(in oklab, var(--ring) 14%, transparent); }';
const PROGRESS_EVENT = 'ptxprintPt10.progress';
/** PTXprint's own feedback form (opened in the web browser) */
const FEEDBACK_URL = 'https://tiny.cc/ptxprintfeedback';
/** Panel actions that change the draft: Save and Create PDF wait for them */
const COUNTED_ENGINE_COMMANDS = new Set([
  'frontMatter',
  'scanVars',
  'generatePictures',
  'refreshCaptions',
]);
/** How long the book choice must stay unchanged before the font coverage is checked */
const COVERAGE_DEBOUNCE_MS = 400;
/** The configuration a project without saved PTXprint settings gets */
const DEFAULT_CONFIG = 'Default';
/** The tab "Why is the front matter not listed?" opens */
const PERIPHERALS_TAB = 'tb_Peripherals';

/** PTXprint's settings window, generated from PTXprint's source (English; not localised) */
const SCHEMA = dialogSchema(toViewsSchema(viewsFile));
const BODY_FONT = findSetting(SCHEMA, BODY_FONT_ID);
const BY_KEY = settingsByKey(SCHEMA);
/** Tabs and frames with a panel of the dialog's own (src/panels/registry.ts) */
const TAB_LEVELS = panelLevels(TAB_PANELS);
const GROUP_LEVELS = panelLevels(GROUP_PANELS);
/** The tab that holds Body text (regular), for the font notices */
const FONT_TAB =
  SCHEMA.tabs.find((t) => t.groups.some((g) => g.settings.some((s) => s.id === BODY_FONT_ID)))
    ?.label ?? '';

const ENGLISH: Record<string, string> = localizedStringsFile.localizedStrings.en;
const STRING_KEYS = Object.keys(ENGLISH).filter(
  (key): key is LocalizeKey => key.startsWith('%') && key.endsWith('%'),
);

type ListState<T> =
  | { status: 'loading' }
  | { status: 'ready'; items: T[] }
  | { status: 'error'; message: string; engineMissing?: boolean };

type Feedback = { tone: 'info' | 'warn' | 'error'; text: string; detail?: string };

const compareCaseInsensitive = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: 'base' });

function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

function booksFromBooksPresent(booksPresent: unknown): string[] {
  if (typeof booksPresent !== 'string') return [];
  const ids: string[] = [];
  for (let i = 0; i < booksPresent.length; i += 1) {
    if (booksPresent[i] === '1') {
      const id = Canon.bookNumberToId(i + 1, '');
      if (id) ids.push(id);
    }
  }
  return ids;
}

/** A saved configuration's stand-in when the project has none yet */
const NO_SAVED_CONFIG: PtxConfigInfo = {
  name: DEFAULT_CONFIG,
  fonts: [],
  missingFonts: [],
  values: {},
  locked: [],
};

globalThis.webViewComponent = function PtxprintWebView({
  projectId,
  useWebViewState,
  useWebViewScrollGroupScrRef,
}: WebViewProps) {
  const [localized] = useLocalizedStrings(STRING_KEYS);
  const t = useCallback(
    (key: string) => {
      const fullKey: LocalizeKey = `%ptxprintPt10_${key}%`;
      const value: string | undefined = localized[fullKey];
      return value && value !== fullKey ? value : (ENGLISH[fullKey] ?? key);
    },
    [localized],
  );

  const [shortName] = useProjectSetting(projectId, 'platform.name', '');
  const [booksPresent] = useProjectSetting(projectId, 'platformScripture.booksPresent', '');
  // The project's Scripture Reference Settings (read-only here): the Range box types and shows them
  const [chapterVerseSeparator] = useProjectSetting(
    projectId,
    'platformScripture.chapterVerseSeparator',
    '.',
  );
  const [verseRangeSeparator] = useProjectSetting(
    projectId,
    'platformScripture.verseRangeSeparator',
    '-',
  );
  const refSeps = useMemo(
    () => cleanSeps(chapterVerseSeparator, verseRangeSeparator),
    [chapterVerseSeparator, verseRangeSeparator],
  );
  const [scrRef] = useWebViewScrollGroupScrRef();

  // Remembered for this dialog: PTXprint's view level (Mini view the first time), the tab, the
  // configuration, each configuration's unsaved changes, what to export and how the PDF shows
  const [savedLevel, setViewLevel] = useWebViewState<number>('viewLevel', MINI_VIEW_LEVEL);
  const viewLevel = toViewLevel(SCHEMA, savedLevel);
  const [tabId, setTabId] = useWebViewState<string>('tab', '');
  const [configName, setConfigName] = useWebViewState<string>('config', '');
  const [drafts, setDrafts] = useWebViewState<Record<string, ConfigDraft>>('drafts', {});
  const [savedPicker, setPicker] = useWebViewState<ExportPicker>('exportPicker', {
    books: [],
    list: '',
  });
  const picker = useMemo(() => toPicker(savedPicker), [savedPicker]);
  const [zoom, setZoom] = useWebViewState<number>('zoom', 100);
  const [bookView, setBookView] = useWebViewState<boolean>('bookView', false);
  const [splitPercent, setSplitPercent] = useWebViewState<number>('split', DEFAULT_SPLIT);
  // Quick run is PTXprint's own per-user option: remembered between sessions (a user setting)
  const [quickRunSaved, saveQuickRun] = useSetting('ptxprintPt10.quickRun', false);
  const [quickRunPicked, setQuickRunPicked] = useState<boolean | undefined>(undefined);
  const quickRun = quickRunPicked ?? quickRunSaved === true;
  const setQuickRun = (on: boolean) => {
    setQuickRunPicked(on);
    saveQuickRun?.(on)?.catch(() => {});
  };

  const [configs, setConfigs] = useState<ListState<PtxConfigInfo>>({ status: 'loading' });
  const [chapterCounts, setChapterCounts] = useState<ChapterCounts>({});
  const [fonts, setFonts] = useState<ListState<string>>({ status: 'loading' });
  const [isRunning, setIsRunning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  /** A panel's action PTXprint is doing (its button's label): the dialog waits, as for a run */
  const [actionWork, setActionWork] = useState<string | undefined>(undefined);
  const [progress, setProgress] = useState('');
  const [step, setStep] = useState<ProgressStep>(PROGRESS_STEPS.processing);
  /** Progress of the listings, e.g. the engine's one-time preparation on first use */
  const [listingProgress, setListingProgress] = useState('');
  const [coverage, setCoverage] = useState<PtxFontCoverage | undefined>(undefined);
  /** The last run's outcome (shown under the tabs) and the last PDF made (shown on the right) */
  const [result, setResult] = useState<PtxTypesetResult | undefined>(undefined);
  const [pdf, setPdf] = useState<PtxTypesetSuccess | undefined>(undefined);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | undefined>(undefined);
  /** "Saved “X”." after a Save, shown under the Configuration controls until something changes */
  const [savedNote, setSavedNote] = useState<(Feedback & { name: string }) | undefined>(undefined);
  /** A message in its own window (title, text): a failed PDF, a typed list, the callers */
  const [alertMessage, setAlertMessage] = useState<
    { title: string; text: string } | 'callers' | undefined
  >(undefined);
  /** The project's footnote or cross reference callers use a character PTXprint can't print */
  const [callersBad, setCallersBad] = useState(false);
  /** What the footer's last action did (Open PDF, Open folder, Save a copy…, Print…) */
  const [footerFeedback, setFooterFeedback] = useState<Feedback | undefined>(undefined);
  /** Save a copy…'s inline panel: the typed path, and whether that file is already there */
  const [copyPanel, setCopyPanel] = useState<
    { target: string; exists?: string; error?: string; busy?: boolean } | undefined
  >(undefined);
  const [nameText, setNameText] = useState('');
  /** What PTXprint's reset buttons put back, and the files path settings offer by name */
  const [defaults, setDefaults] = useState<ProjectDefaults | undefined>(undefined);
  const [defaultsFailed, setDefaultsFailed] = useState(false);
  /** Panel actions going on that Save, Create PDF and Delete… must wait for (not listings) */
  const [panelWork, setPanelWork] = useState(0);
  /** Delete…'s inline question */
  const [deleting, setDeleting] = useState<{ busy?: boolean; error?: string } | undefined>(
    undefined,
  );
  /** Save as…'s window */
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  /** Lock… / Unlock…'s window, and which action is running (the password is never kept here) */
  const [lockOpen, setLockOpen] = useState(false);
  const [locking, setLocking] = useState(false);
  /** Import settings… or Copy configuration…, whichever window is open */
  const [transferOpen, setTransferOpen] = useState<TransferKind | undefined>(undefined);
  const say = (tone: Feedback['tone'], text: string, detail?: string) =>
    setFeedback({ tone, text, ...(detail ? { detail } : {}) });
  /** Search for settings: what is typed, the box, and the setting last chosen (highlighted) */
  const [searchTyped, setSearchTyped] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement | undefined>(undefined);
  const [searchHit, setSearchHit] = useState<{ selector: string; n: number } | undefined>(
    undefined,
  );
  const searchIndex = useMemo(
    () =>
      buildSearchIndex(
        SCHEMA,
        PANEL_SEARCH.map((entry) => ({ ...entry, label: entry.label(t) })),
        (group, setting) => group.id === SCOPE_GROUP_ID || isDrawnByPanel(group, setting),
      ),
    [t],
  );
  // Ctrl+F while this dialog is open (Paratext 10 has no extension key binding)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!opensSearch(event, !!document.querySelector('[role="dialog"]'))) return;
      event.preventDefault();
      setSearchOpen(true);
      searchInput.current?.focus();
      searchInput.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Highlight the chosen setting once its tab is drawn: open its frame, scroll to it
  useEffect(() => {
    document.querySelectorAll('[data-ptx-hit]').forEach((e) => e.removeAttribute('data-ptx-hit'));
    if (!searchHit) return undefined;
    let tries = 0;
    let timer: number | undefined;
    const attempt = () => {
      const el = document.querySelector(searchHit.selector);
      if (el) {
        const frame = el.closest('details');
        if (frame) frame.open = true;
        el.setAttribute('data-ptx-hit', '');
        el.scrollIntoView({ block: 'center' });
      } else if (tries < 15) {
        tries += 1;
        timer = window.setTimeout(attempt, 80);
      }
    };
    timer = window.setTimeout(attempt, 40);
    return () => window.clearTimeout(timer);
  }, [searchHit]);

  const runSequence = useRef(0);
  /** Save a copy…'s requests: a reply after the panel closed, or after a new run started, is ignored */
  const copySequence = useRef(0);

  // #region What to export

  const presentBooks = useMemo(() => booksFromBooksPresent(booksPresent), [booksPresent]);
  const bookName = useCallback((id: string) => Canon.bookIdToEnglishName(id) || id, []);

  // Start with the book the user is in; after that the user's choice is kept
  const booksInitialised = useRef(picker.books.length > 0);
  useEffect(() => {
    if (booksInitialised.current || presentBooks.length === 0) return;
    booksInitialised.current = true;
    setPicker(initialPicker(presentBooks, scrRef?.book));
  }, [presentBooks, scrRef?.book, setPicker]);

  const selectedBooks = useMemo(
    () => orderBooks(picker.books, presentBooks),
    [picker.books, presentBooks],
  );
  const oneBook = singleBook(picker, presentBooks);
  // FRT, INT, GLO …: PTXprint takes no chapters from them, so the Range is off for them
  const noChapters = !!oneBook && hasNoChapters(oneBook, chapterCounts);
  const [booksDialogOpen, setBooksDialogOpen] = useState(false);
  const [rangeAlert, setRangeAlert] = useState<string | undefined>(undefined);

  // #endregion

  // #region Saved configurations and fonts

  /** The project's saved PTXprint configurations, with every setting's value */
  const fetchConfigs = useCallback(async (): Promise<ListState<PtxConfigInfo>> => {
    if (!projectId) return { status: 'loading' };
    try {
      const response = await papi.commands.sendCommand('ptxprintPt10.listConfigs', projectId);
      if (response.ok) {
        setChapterCounts(response.chapters ?? {});
        return { status: 'ready', items: response.configs };
      }
      return { status: 'error', message: response.error, engineMissing: response.engineMissing };
    } catch (e) {
      return { status: 'error', message: String(e) };
    }
  }, [projectId]);

  useEffect(() => {
    let isCurrent = true;
    setConfigs({ status: 'loading' });
    (async () => {
      const listed = await fetchConfigs();
      if (isCurrent) setConfigs(listed);
    })();
    return () => {
      isCurrent = false;
    };
  }, [fetchConfigs]);

  useEffect(() => {
    let isCurrent = true;
    (async () => {
      try {
        const response = await papi.commands.sendCommand('ptxprintPt10.listFonts', projectId);
        if (!isCurrent) return;
        if (response.ok)
          setFonts({ status: 'ready', items: [...response.fonts].sort(compareCaseInsensitive) });
        else setFonts({ status: 'error', message: response.error });
      } catch (e) {
        if (isCurrent) setFonts({ status: 'error', message: String(e) });
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [projectId]);

  /** Refresh font list (a panel's button): the fonts read again, and which are new */
  const reloadFonts = async (): Promise<
    { ok: true; count: number; added: string[] } | { ok: false; error: string }
  > => {
    const before = new Set(fonts.status === 'ready' ? fonts.items.map((f) => f.toLowerCase()) : []);
    try {
      const response = await papi.commands.sendCommand('ptxprintPt10.listFonts', projectId);
      if (!response.ok) return { ok: false, error: response.error };
      const items = [...response.fonts].sort(compareCaseInsensitive);
      setFonts({ status: 'ready', items });
      const added = before.size ? items.filter((f) => !before.has(f.toLowerCase())) : [];
      return { ok: true, count: items.length, added };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  };

  /** One of the engine's allow-listed commands (src/engine/engine-commands.ts) for this project */
  const engine = useCallback(
    async (command: string, fields: Record<string, unknown> = {}) => {
      if (!projectId) return { ok: false as const, error: 'No project was given.' };
      return papi.commands.sendCommand('ptxprintPt10.engine', { ...fields, projectId, command });
    },
    [projectId],
  );

  // Paratext 9's check, once for this project: callers PTXprint can't print stop Create PDF (the message comes first)
  useEffect(() => {
    let isCurrent = true;
    setCallersBad(false);
    (async () => {
      try {
        const response = await engine('checkCallers');
        if (isCurrent && callersProblem(response)) {
          setCallersBad(true);
          setAlertMessage('callers');
        }
      } catch {
        // A check that can't run stops nothing
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [engine]);

  /** The engine for the panels: an action that changes the draft counts as work to wait for */
  const panelEngine = useCallback(
    async (command: string, fields: Record<string, unknown> = {}) => {
      if (!COUNTED_ENGINE_COMMANDS.has(command)) return engine(command, fields);
      setPanelWork((n) => n + 1);
      try {
        return await engine(command, fields);
      } finally {
        setPanelWork((n) => n - 1);
      }
    },
    [engine],
  );

  // Which fonts have every letter the chosen books use (for the font list and a warning). Asked
  // once the book choice settles, so ticking several books starts one check, not one per tick; a
  // newer check also stops an older one still running (see main.ts).
  const booksKey = selectedBooks.join(' ');
  useEffect(() => {
    if (!projectId || !booksKey) {
      setCoverage(undefined);
      return undefined;
    }
    let isCurrent = true;
    const timer = setTimeout(async () => {
      try {
        const response = await papi.commands.sendCommand(
          'ptxprintPt10.fontCoverage',
          projectId,
          booksKey.split(' '),
        );
        if (isCurrent) setCoverage(response.ok ? response : undefined);
      } catch {
        if (isCurrent) setCoverage(undefined);
      }
    }, COVERAGE_DEBOUNCE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [projectId, booksKey]);

  const configItems = useMemo(() => (configs.status === 'ready' ? configs.items : []), [configs]);
  const configNames = useMemo(
    () => orderConfigNames(configItems.map((c) => c.name)),
    [configItems],
  );
  // The chosen configuration if it still exists, else the project's "Default", else the first one
  const config = useMemo(() => {
    if (configItems.length === 0) return NO_SAVED_CONFIG;
    const name =
      matchConfigName(configNames, configName) ??
      matchConfigName(configNames, DEFAULT_CONFIG) ??
      configNames[0];
    return configItems.find((c) => c.name === name) ?? configItems[0];
  }, [configItems, configNames, configName]);
  // What the reset buttons put back, for the chosen layout (the colophon differs for a diglot)
  useEffect(() => {
    let isCurrent = true;
    setDefaults(undefined);
    setDefaultsFailed(false);
    (async () => {
      try {
        const response = await engine('projectDefaults', { config: config.name });
        if (!isCurrent) return;
        if (response.ok) setDefaults(toProjectDefaults(response));
        else setDefaultsFailed(true);
      } catch {
        if (isCurrent) setDefaultsFailed(true);
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [engine, config.name]);
  // The book choice flag is checked against the picker now: it is shared by every configuration
  const draft: ConfigDraft = withPickerNow(drafts[config.name], picker) ?? { changes: {} };
  // The drafts as last set, so two changes in one event (a panel's setExtras, then setSetting) both stay
  const latestDrafts = useRef(drafts);
  latestDrafts.current = drafts;
  const setDraft = useCallback(
    (name: string, next: ConfigDraft) => {
      const all = { ...latestDrafts.current };
      if (hasChanges(next)) all[name] = next;
      else delete all[name];
      latestDrafts.current = all;
      setDrafts(all);
    },
    [setDrafts],
  );
  const latestDraft = (): ConfigDraft =>
    withPickerNow(latestDrafts.current[config.name], picker) ?? { changes: {} };
  // A change the user makes to What to export is an unsaved change of this configuration: Save then
  // stores it as PTXprint's book choice (the starting book is not a change; nor is going back to it)
  const pickerStartWhileLoading = useRef<ExportPicker | undefined>(undefined);
  const changePicker = (next: ExportPicker) => {
    if (samePicker(next, picker)) return;
    setPicker(next);
    setFeedback(undefined);
    // Until the configurations are listed the one chosen isn't known (the effect below flags it)
    if (configs.status !== 'ready') pickerStartWhileLoading.current ??= picker;
    else setDraft(config.name, withPickerChange(draft, picker, next));
  };
  useEffect(() => {
    const start = pickerStartWhileLoading.current;
    if (configs.status !== 'ready' || !start) return;
    pickerStartWhileLoading.current = undefined;
    setDraft(config.name, withPickerChange(drafts[config.name], start, picker));
  }, [configs.status, config.name, drafts, picker, setDraft]);
  const useBooks = (values: string[]) => {
    setBooksDialogOpen(false);
    changePicker(withBooks(values, presentBooks));
  };
  /** PTXprint's own check of a list with verses (the parts the dialog's reading can't know) */
  const confirmList = async (list: string): Promise<string | undefined> => {
    try {
      const response = await engine('checkRange', { text: list });
      if (response.ok || response.kind !== 'input') return undefined;
      return namesInMessage(response.error, bookName);
    } catch {
      // Closed, not open: a list PTXprint could not check is not accepted
      return t('rangeErr_checkFailed');
    }
  };

  // The Name box shows the configuration; typing a new name there means "save as"
  useEffect(() => setNameText(config.name), [config.name]);
  // Delete…'s question is about one configuration: choosing another closes it
  useEffect(() => setDeleting(undefined), [config.name]);
  const typedNew = !matchConfigName([config.name], nameText) && !!nameText.trim();
  const nameProblem = typedNew && typedNameBreaksRule(nameText);
  // PTXprint's password lock; a new name typed makes a new configuration with no password
  const passwordLocked = lockedNow(!!config.hasPassword, typedNew);
  // Choosing another configuration drops the unsaved changes of the one left (as PTXprint does)
  const commitName = (text: string) => {
    const match = matchConfigName(configNames, text);
    if (match) {
      if (match !== config.name) {
        const left = dropChangesOf(latestDrafts.current, config.name);
        latestDrafts.current = left;
        setDrafts(left);
        setConfigName(match);
        setFeedback({ tone: 'info', text: fill(t('configLoaded'), { name: match }) });
      }
      setNameText(match);
    } else if (!text.trim()) setNameText(config.name);
  };

  // #endregion

  // #region Typesetting

  const progressEvent = useMemo(
    () => papi.network.getNetworkEvent<PtxProgressEvent>(PROGRESS_EVENT),
    [],
  );
  useEvent(
    progressEvent,
    useCallback(
      (event: PtxProgressEvent) => {
        if (event.projectId !== projectId || !event.message) return;
        if (event.listing) setListingProgress(event.message);
        else {
          setProgress(event.message);
          const next = progressStep(event.stage, event.message);
          // A later pass of the same run does not move the bar back
          setStep((prev) => (prev.percent > next.percent ? prev : next));
        }
      },
      [projectId],
    ),
  );

  const engineMissing = configs.status === 'error' && !!configs.engineMissing;
  // A panel action or Delete… is working: Save, Create PDF and Delete… wait for it
  const workBusy = panelWork > 0 || !!actionWork || !!deleting?.busy || locking;
  // Another progress line from a panel action must not linger for the next listing
  useEffect(() => {
    if (configs.status !== 'loading' && !workBusy) setListingProgress('');
  }, [configs.status, workBusy]);
  const fontNeeded = needsFontChoice(config, draft.fontFamily);
  // Create PDF / Update PDF stay clickable while a PDF is being made (it says "Printing busy"), with
  // no books chosen and with no font set (they say so); the other reasons switch them off, with the reason beside them
  const canClickMain =
    !!projectId && !isSaving && !workBusy && !engineMissing && configs.status !== 'loading';
  // Why Create PDF / Update PDF is disabled, unless a notice already says (no font, no engine) or it
  // is running
  let noBooksReason: string | undefined;
  if (!isRunning && configs.status === 'loading') noBooksReason = t('savedSettings_loading');
  else if (!isRunning && isSaving) noBooksReason = t('saving_wait');
  else if (!isRunning && workBusy)
    noBooksReason = actionWork ? fill(t('act_waitFor'), { action: actionWork }) : t('panel_wait');

  const closeCopyPanel = () => {
    copySequence.current += 1;
    setCopyPanel(undefined);
  };

  const stop = async () => {
    if (!projectId) return;
    await papi.commands.sendCommand('ptxprintPt10.cancel', projectId);
  };

  const footer = footerState(pdf, isRunning);
  const footerFileName = footer.createdName || fileNameOf(footer.pdfPath ?? '');
  const exportFolderLabel = `Documents\\Paratext exports\\${typeof shortName === 'string' ? shortName : ''}`;

  /** Open PDF and Print…: the export copy (the PDF program may not see the work folder) */
  const sendPdf = async (command: 'ptxprintPt10.openPdf' | 'ptxprintPt10.printPdf') => {
    if (!footer.pdfPath) return;
    setFooterFeedback(undefined);
    try {
      const response = await papi.commands.sendCommand(command, footer.pdfPath);
      if (!response.ok) setFooterFeedback({ tone: 'warn', text: response.error });
      else if (command === 'ptxprintPt10.printPdf')
        setFooterFeedback({
          tone: 'info',
          text: fill(t('opened'), { name: footerFileName }),
          detail: t('printed'),
        });
      else setFooterFeedback({ tone: 'info', text: fill(t('opened'), { name: footerFileName }) });
    } catch (e) {
      setFooterFeedback({ tone: 'warn', text: String(e) });
    }
  };

  const openFolder = async () => {
    if (!footer.folderPdfPath) return;
    setFooterFeedback(undefined);
    try {
      const response = await papi.commands.sendCommand(
        'ptxprintPt10.openFolder',
        footer.folderPdfPath,
      );
      setFooterFeedback(
        response.ok
          ? {
              tone: 'info',
              text: fill(t('openFolder_done'), { folder: exportFolderLabel, name: footerFileName }),
            }
          : { tone: 'warn', text: response.error },
      );
    } catch (e) {
      setFooterFeedback({ tone: 'warn', text: String(e) });
    }
  };

  /** Save a copy…: from the export copy (else the work copy) to the typed path */
  const copyPdf = async (replace: boolean) => {
    if (!footer.pdfPath || !copyPanel || isRunning) return;
    const { target } = copyPanel;
    copySequence.current += 1;
    const sequence = copySequence.current;
    const run = runSequence.current;
    // Like typeset's: a reply after the panel closed or a new run started belongs to an old PDF
    const isCurrent = () => sequence === copySequence.current && run === runSequence.current;
    setCopyPanel({ target, busy: true });
    try {
      const response = await papi.commands.sendCommand('ptxprintPt10.copyPdf', {
        pdfPath: footer.pdfPath,
        target,
        ...(replace ? { replace: true } : {}),
      });
      if (!isCurrent()) return;
      if (response.ok) {
        setCopyPanel(undefined);
        setFooterFeedback({
          tone: 'info',
          text: fill(t('saveCopy_done'), { path: response.savedPath }),
        });
      } else if (response.exists) {
        const name = /“([^”]+)”/.exec(response.error)?.[1] ?? fileNameOf(target);
        setCopyPanel({ target, exists: name });
      } else setCopyPanel({ target, error: response.error });
    } catch (e) {
      if (isCurrent()) setCopyPanel({ target, error: String(e) });
    }
  };

  // #endregion

  // #region Save

  const isDirty = hasChanges(draft);
  // The saved notice stays until the user changes something or moves to another configuration
  useEffect(() => {
    if (savedNoteCleared(savedNote, { isDirty, typedNew, configName: config.name }))
      setSavedNote(undefined);
  }, [savedNote, isDirty, typedNew, config.name]);
  // What to export only stops Save when Save would store it
  const describeBookChoiceProblem = (problem: BookChoiceProblem) => {
    return problem.kind === 'noBooks' ? t('noBooks') : '';
  };
  const bookChoiceIssue = draft.bookChoice ? bookChoiceProblem(picker, presentBooks) : undefined;
  const saveBookChoiceReason = bookChoiceIssue
    ? describeBookChoiceProblem(bookChoiceIssue)
    : undefined;
  const canSaveNow =
    !!projectId &&
    !isSaving &&
    !isRunning &&
    !workBusy &&
    !saveBookChoiceReason &&
    configs.status === 'ready';
  const canSave = canSaveNow && (isDirty || typedNew) && !nameProblem && !passwordLocked;

  /**
   * Saves the settings (under `as` for Save as…, else the chosen or typed name). Returns the name
   * saved, or undefined when nothing was saved (the feedback says why).
   */
  const saveSettings = async (as?: {
    name: string;
    replace: boolean;
  }): Promise<string | undefined> => {
    if (!projectId || !canSaveNow) return undefined;
    const saveAs = as?.name ?? (typedNew ? nameText.trim() : config.name);
    // What is sent; only this is cleared afterwards
    const sentDraft = draft;
    const sentBookChoice = toBookChoice(picker, presentBooks, chapterCounts);
    setIsSaving(true);
    setFeedback(undefined);
    setSavedNote(undefined);
    try {
      const response = await papi.commands.sendCommand(
        'ptxprintPt10.saveConfig',
        buildSaveRequest({
          projectId,
          config: config.name,
          saveAs,
          draft,
          locked: config.locked,
          // What to export, if changed here, is saved as PTXprint's book choice
          bookChoice: sentBookChoice,
          replace: as?.replace,
        }),
      );
      if (!response.ok) {
        setFeedback({ tone: 'error', text: t('save_failed'), detail: response.error });
        return undefined;
      }
      // The changes are in the saved values now: read them back, then show that configuration
      const listed = await fetchConfigs();
      if (listed.status !== 'loading') setConfigs(listed);
      const all = { ...latestDrafts.current };
      const rest = draftAfterSave(withPickerNow(all[config.name], picker), sentDraft);
      if (rest) all[config.name] = rest;
      else delete all[config.name];
      if (response.config !== config.name) delete all[response.config];
      latestDrafts.current = all;
      setDrafts(all);
      setConfigName(response.config);
      setNameText(response.config);
      // PTXprint keeps only letters, digits, - _ ( ) in a name: say so when the name changed
      const detail = [
        response.config !== saveAs && response.message ? response.message : '',
        sentDraft.bookChoice ? t('saved_keptChoice') : t('saved_keptSavedChoice'),
      ]
        .filter(Boolean)
        .join(' ');
      setSavedNote({
        tone: 'info',
        text: fill(t('saved'), { name: response.config }),
        detail,
        name: response.config,
      });
      return response.config;
    } catch (e) {
      setFeedback({ tone: 'error', text: t('save_failed'), detail: String(e) });
      return undefined;
    } finally {
      setIsSaving(false);
    }
  };
  const save = async () => {
    if (canSave) await saveSettings();
  };

  /**
   * Save as…: the name is checked here; an existing one needs Replace, and Default is never
   * replaced
   */
  const saveAsNamed = async (name: string, replace: boolean) => {
    setSaveAsOpen(false);
    const outcome = saveAsOutcome(name, configNames, replace);
    if (outcome === 'exists')
      say('warn', fill(t('saveAs_exists'), { name }), t('saveAs_existsFix'));
    else if (outcome === 'default') say('warn', t('saveAs_default'), t('saveAs_defaultFix'));
    else await saveSettings({ name, replace });
  };

  // The main button: Create PDF saves the settings first, then makes the PDF
  const typeset = async () => {
    if (!projectId || !canClickMain) return;
    const click = mainClick({
      isRunning,
      callersBad,
      noBooks: selectedBooks.length === 0,
      noFont: fontNeeded,
    });
    if (click === 'busy') {
      say('warn', t('busy'), t('busy_fix'));
      return;
    }
    if (click === 'callers') {
      setAlertMessage('callers');
      return;
    }
    if (click === 'noBooks') {
      say('warn', t('noBooks'), t('noBooks_fix'));
      return;
    }
    if (click === 'noFont') {
      say('warn', t('noFont'), t('noFont_fix'));
      return;
    }
    // Create PDF saves the configuration first, as PTXprint does; a locked one is left as it is
    let savedName: string | undefined;
    if (
      savesBeforeCreate({
        hasChanges: isDirty,
        typedNew,
        nameBreaksRule: nameProblem,
        locked: passwordLocked,
        bookChoiceBlocked: !!saveBookChoiceReason,
      })
    ) {
      savedName = await saveSettings();
      if (!savedName) {
        // saveSettings says why when it tried; it stays silent when saving was not possible at all
        if (!canSaveNow) say('warn', t('save_notNow'));
        return;
      }
    }
    runSequence.current += 1;
    const sequence = runSequence.current;
    setIsRunning(true);
    setProgress(t('starting'));
    setStep(PROGRESS_STEPS.processing);
    setResult(undefined);
    setFeedback(undefined);
    setFooterFeedback(undefined);
    closeCopyPanel();
    const toRun = toTypeset(picker, presentBooks);
    try {
      const response = await papi.commands.sendCommand(
        'ptxprintPt10.typeset',
        buildTypesetRequest({
          projectId,
          ...toRun,
          config: savedName ?? (configItems.length > 0 ? config.name : undefined),
          draft,
          locked: config.locked,
          quickRun,
        }),
      );
      if (sequence !== runSequence.current) return;
      setResult(response);
      if (response.ok) {
        setPdf(response);
        setPreviewFailed(false);
        if (!response.pdfBase64) setPageCount(response.pages);
      } else {
        const view = failureView(response, {
          typedList: !!toRun.bookList,
          pdfName: workPdfName(
            typeof shortName === 'string' ? shortName : '',
            savedName ?? config.name,
            toRun.books.length > 0 ? toRun.books : selectedBooks,
          ),
        });
        if (view.where === 'status') {
          if (view.message === 'noBooks') say('warn', t('noBooks'), t('noBooks_fix'));
          else say('warn', view.raw);
        } else if (view.where === 'alert') {
          setAlertMessage(
            view.title === 'range'
              ? {
                  title: t('rangeErr_title'),
                  text: `${namesInMessage(view.raw, bookName)}\n\n${t('rangeErr_fix')}`,
                }
              : {
                  title: fill(t('failed_title'), { name: view.pdfName }),
                  text: view.body === 'usfm' ? t('failed_usfm') : view.raw,
                },
          );
        }
      }
    } catch (e) {
      if (sequence === runSequence.current) setResult({ ok: false, error: String(e) });
    } finally {
      if (sequence === runSequence.current) {
        setIsRunning(false);
        setProgress('');
      }
    }
  };

  // #endregion

  // #region Fonts

  const savedFont =
    config.fonts[0] ??
    (BODY_FONT ? fontFamilyOf(effectiveValue(BODY_FONT, {}, config.values)) : '');
  const currentFont = draft.fontFamily || savedFont || undefined;
  const fontNames = useMemo(() => {
    const names = fonts.status === 'ready' ? fonts.items : [];
    // A font in use that is not installed still shows as the current font
    const extra = [savedFont, draft.fontFamily].filter(
      (f): f is string => !!f && !names.some((n) => n.toLowerCase() === f.toLowerCase()),
    );
    return extra.length ? [...names, ...extra].sort(compareCaseInsensitive) : names;
  }, [fonts, savedFont, draft.fontFamily]);
  const fontGroups = useMemo(() => groupFonts(fontNames, coverage), [fontNames, coverage]);
  const fontGroupLabels = useMemo(
    () => ({
      covering: t('font_covering'),
      other: t('font_other'),
      missing: (count: number) =>
        count === 1 ? t('font_missingLetter') : fill(t('font_missingLetters'), { count }),
    }),
    [t],
  );
  const notInstalled = useMemo(
    () => ({ fonts: config.missingFonts, label: t('font_notInstalled') }),
    [config.missingFonts, t],
  );
  const chooseFont = (font: string) => {
    const same = savedFont && font.toLowerCase() === savedFont.toLowerCase();
    setDraft(config.name, { ...draft, fontFamily: same ? undefined : font });
    setFeedback(undefined);
  };
  const fontWarning = coverageWarning(draft.fontFamily, savedFont, coverage);

  // #endregion

  if (!projectId) {
    return <div className="tw:p-4 tw:text-sm">{t('noProject')}</div>;
  }

  // The panels' own work is not "busy" to them (they say what they are doing); everything else waits for it
  const panelBusy = isRunning || isSaving || !!deleting?.busy;
  const busy = panelBusy || workBusy;
  let busyText = actionWork ? fill(t('act_waitFor'), { action: actionWork }) : t('panel_wait');
  if (isRunning) busyText = t('footer_running');
  else if (isSaving) busyText = t('saving_wait');
  const lockedReason = t('locked');
  const chooseFound = (found: SettingHit) => {
    const target = chooseTarget(SCHEMA, found, viewLevel);
    if (target.switchedTo) setViewLevel(target.level);
    setTabId(target.tabId);
    setSearchTyped('');
    setSearchHit((previous) => ({ selector: found.selector, n: (previous?.n ?? 0) + 1 }));
    if (target.switchedTo) say('info', fill(t('search_switched'), { level: target.switchedTo }));
    else setFeedback(undefined);
  };
  const tabs = visibleTabs(SCHEMA, viewLevel, TAB_LEVELS, GROUP_LEVELS);
  const activeTab = tabs.find((tab) => tab.id === tabId) ?? tabs[0];

  const changeSetting = (setting: ViewSetting, value: string) => {
    const current = latestDraft();
    setDraft(config.name, {
      ...current,
      changes: withChange(current.changes, setting, config.values, value, BY_KEY),
    });
    setFeedback(undefined);
  };

  /** Why PTXprint doesn't use a setting with the others as they are (it disables it), if so */
  const unusedReason = (setting: ViewSetting) => {
    const unmet = unmetRequirement(setting, BY_KEY, draft.changes, config.values);
    if (!unmet) return undefined;
    const why = requirementReason(unmet);
    if (!('values' in why))
      return fill(t(why.kind === 'on' ? 'requiresOn' : 'requiresOff'), {
        label: plainLabel(why.label),
      });
    return why.kind === 'value'
      ? fill(t('requiresValue'), { label: plainLabel(why.label), value: why.values[0] })
      : fill(t('requiresValues'), { label: plainLabel(why.label), values: why.values.join(', ') });
  };

  const setExtras = (name: string, value: unknown) => {
    setDraft(config.name, withExtras(latestDraft(), name, value));
    setFeedback(undefined);
  };
  /** Why a password-locked configuration can't change a setting (PTXprint greys its Notes box) */
  const settingLockReason = (setting: ViewSetting) =>
    settingBlockedByLock(passwordLocked, setting.key) ? t('lock_blocked') : undefined;
  const panelProps: PanelProps = {
    projectId,
    config,
    draft,
    level: viewLevel,
    busy: panelBusy,
    t,
    setExtras,
    setSetting: (setting, value) => changeSetting(setting, value),
    engine: panelEngine,
    feedback: say,
    books: selectedBooks,
    exportChoice: { books: selectedBooks },
    // A panel's action ends after an await: its changes go on the draft as it is then
    applyChanges: ({ settings = [], extras = {}, fontFamily }) => {
      let next = latestDraft();
      settings.forEach(([setting, value]) => {
        next = {
          ...next,
          changes: withChange(next.changes, setting, config.values, value, BY_KEY),
        };
      });
      Object.entries(extras).forEach(([name, value]) => {
        next = withExtras(next, name, value);
      });
      if (fontFamily) {
        const same = !!savedFont && fontFamily.toLowerCase() === savedFont.toLowerCase();
        next = { ...next, fontFamily: same ? undefined : fontFamily };
      }
      setDraft(config.name, next);
      setFeedback(undefined);
    },
    setWorking: setActionWork,
    passwordLockedReason: passwordLocked ? t('lock_blocked') : undefined,
    settingReason: (setting) =>
      isLocked(setting, config.locked)
        ? lockedReason
        : (settingLockReason(setting) ?? unusedReason(setting)),
    reloadFonts,
    layouts: configNames,
  };
  const renderTabPanel = (tab: ViewTab) => {
    const panel = TAB_PANELS[tab.id];
    if (!panel || panel.level > viewLevel) return undefined;
    const Panel = panel.component;
    return <Panel {...panelProps} />;
  };
  const renderGroupPanel = (group: ViewGroup) => {
    const panel = GROUP_PANELS[group.id];
    if (!panel || panel.level > viewLevel) return undefined;
    const Panel = panel.component;
    return <Panel {...panelProps} group={group} />;
  };

  /** Path settings: the engine checks a typed path; PTXprint's own files are offered by name */
  const pathStrings = {
    hintFile: t('path_hintFile'),
    hintFolder: t('path_hintFolder'),
    use: t('path_use'),
    add: t('path_add'),
    clear: t('path_clear'),
    checking: t('path_checking'),
    files: t('path_files'),
    filesPlaceholder: t('path_filesPlaceholder'),
    inProject: t('path_inProject'),
    inProjects: t('path_inProjects'),
    withPtxprint: t('path_withPtxprint'),
    inOutput: t('path_inOutput'),
    none: t('path_none'),
    list: {
      remove: t('list_remove'),
      moveUp: t('list_moveUp'),
      moveDown: t('list_moveDown'),
      empty: t('list_empty'),
    },
  };
  const pathSupport = (setting: ViewSetting): PathSupport => ({
    check: async (path, kind) =>
      toPathCheck(await engine('checkPath', { path, kind, config: config.name })),
    files: filesFor(setting.key, defaults),
    strings: pathStrings,
  });

  /** PTXprint's reset button beside a setting: puts its default in, as an unsaved change */
  const resetButton = (setting: ViewSetting, locked: string | undefined) => {
    const reset = RESETS[setting.key];
    if (!reset) return undefined;
    const press = () => {
      if (!defaults) return;
      const current = effectiveValue(setting, draft.changes, config.values);
      const outcome = resetValue(setting.key, defaults, current);
      if (!outcome) return;
      if ('problem' in outcome) {
        say('warn', t('reset_noCopyright'));
        return;
      }
      changeSetting(setting, outcome.value);
      say('info', fill(t(reset.done), { label: plainLabel(setting.label) }));
    };
    let why: string | undefined;
    if (!defaults) why = defaultsFailed ? t('reset_unavailable') : t('reset_loading');
    else if (busy) why = busyText;
    return (
      <span className="tw:flex tw:items-center tw:gap-2">
        <Button
          id={`ptx-reset-${setting.id}`}
          variant="outline"
          size="sm"
          onClick={press}
          disabled={busy || !!locked || !defaults}
          title={reset.tooltip}
          aria-describedby={why ? `ptx-reset-${setting.id}-why` : undefined}
        >
          {t('reset_setting')}
        </Button>
        {why && (
          <span id={`ptx-reset-${setting.id}-why`} className="tw:text-xs tw:text-muted-foreground">
            {why}
          </span>
        )}
      </span>
    );
  };
  const colourStrings = {
    hint: t('colourHint'),
    bad: t('colourBad'),
    swatches: t('colourSwatches'),
  };

  const renderSetting = (setting: ViewSetting) => {
    const locked = isLocked(setting, config.locked) ? lockedReason : settingLockReason(setting);
    if (setting.kind === 'font') {
      if (setting.id === BODY_FONT_ID)
        return (
          <div key={setting.id} className="tw:flex tw:flex-col tw:gap-1">
            <FontComboBox
              id="ptx-font"
              label={fonts.status === 'loading' ? t('font_loading') : setting.label}
              tooltip={setting.tooltip}
              value={currentFont}
              fonts={fontNames}
              notInstalled={notInstalled}
              groups={fontGroups}
              groupLabels={fontGroupLabels}
              onChange={chooseFont}
              disabled={busy || fonts.status !== 'ready' || !!locked}
              placeholder={t('font_choose')}
              searchPlaceholder={t('font_search')}
              emptyMessage={t('font_none')}
            />
            {locked && <span className="tw:text-xs tw:text-muted-foreground">{locked}</span>}
          </div>
        );
      // Bold, italic …: PTXprint sets them from Body text (regular) when that font changes
      const saved = describeFont(effectiveValue(setting, {}, config.values));
      return (
        <div key={setting.id} className="tw:flex tw:flex-col tw:gap-1" title={setting.tooltip}>
          <span className="tw:font-medium">{setting.label}</span>
          <span id={`ptx-set-${setting.id}`}>
            {draft.fontFamily ? fill(t('fontFollows'), { font: draft.fontFamily }) : saved || '—'}
          </span>
        </div>
      );
    }
    return (
      <SettingControl
        key={setting.id}
        setting={setting}
        value={effectiveValue(setting, draft.changes, config.values)}
        level={viewLevel}
        lockedReason={locked}
        unusedReason={unusedReason(setting)}
        disabled={busy}
        rangeMessage={t('numberRange')}
        colourStrings={colourStrings}
        path={setting.kind === 'path' ? pathSupport(setting) : undefined}
        action={resetButton(setting, locked)}
        onChange={(value) => changeSetting(setting, value)}
      />
    );
  };

  /** A setting in a box the search can find and highlight */
  const renderFoundable = (setting: ViewSetting) => (
    <div key={setting.id} data-ptx-setting={setting.id}>
      {renderSetting(setting)}
    </div>
  );

  // The "…" menu: Reset (PTXprint's defaults, unsaved), Delete…, Lock… and, at Full, Save as…
  const configSaved =
    configItems.length > 0 && config.saved !== false && !typedNew && !deleting?.busy;
  const menuEntries = configMenu({
    level: viewLevel,
    name: config.name,
    saved: configSaved,
    locked: passwordLocked,
    ...(typedNew ? { typedName: { name: nameText.trim(), breaksRule: nameProblem } } : {}),
    nothingSaved: configItems.length === 0 || config.saved === false,
  });
  const deleteConfig = async () => {
    const { name } = config;
    const resetting = deleteKind(name) === 'reset';
    setDeleting({ busy: true });
    try {
      const response = resetting
        ? // PTXprint resets Default instead of deleting it: put every setting back and save it
          await papi.commands.sendCommand(
            'ptxprintPt10.saveConfig',
            buildSaveRequest({
              projectId,
              config: name,
              saveAs: name,
              draft: {
                changes: resetChanges(SCHEMA, config.values, config.locked, {}),
              },
              locked: config.locked,
            }),
          )
        : await engine('deleteConfig', { config: name });
      if (!response.ok) {
        setDeleting({ error: response.error });
        return;
      }
      setDeleting(undefined);
      const listed = await fetchConfigs();
      if (listed.status !== 'loading') setConfigs(listed);
      const all = { ...latestDrafts.current };
      delete all[name];
      latestDrafts.current = all;
      setDrafts(all);
      if (resetting) {
        say('info', t('delete_defaultReset'));
        return;
      }
      setConfigName(DEFAULT_CONFIG);
      setNameText(DEFAULT_CONFIG);
      say('info', fill(t('delete_done'), { name, next: DEFAULT_CONFIG }));
    } catch (e) {
      setDeleting({ error: String(e) });
    }
  };
  const resetConfig = () => {
    if (busy) return;
    // Unsaved font, path, file and other changes Reset doesn't touch stay (PTXprint leaves them alone)
    setDraft(config.name, {
      ...draft,
      changes: resetChanges(SCHEMA, config.values, config.locked, draft.changes),
    });
    say('info', fill(t('reset_done'), { name: config.name }), t('reset_done_fix'));
  };
  /**
   * Lock… / Unlock…: PTXprint saves the configuration as it locks it. The password goes straight to
   * the engine and is not kept, logged or shown (an error quoting it is scrubbed).
   */
  const submitLock = async (password: string) => {
    setLockOpen(false);
    const mode = lockMode(passwordLocked);
    const plan = planLock(mode, password);
    if (plan.kind === 'needPassword') {
      say('warn', t('lock_needPassword'), t('lock_needPasswordFix'));
      return;
    }
    if (plan.kind === 'tooLong') {
      say('warn', t('lock_tooLong'), t('lock_tooLongFix'));
      return;
    }
    let { name } = config;
    if (mode === 'lock' && savesBeforeLock({ hasChanges: isDirty, typedNew })) {
      const savedName = await saveSettings();
      if (!savedName) {
        if (!canSaveNow) say('warn', t('save_notNow'));
        return;
      }
      name = savedName;
    }
    setLocking(true);
    setFeedback(undefined);
    const failed = (detail: string) =>
      say(
        'error',
        t(mode === 'lock' ? 'lock_failed' : 'unlock_failed'),
        withoutPassword(detail, password),
      );
    try {
      const response = await engine(mode === 'lock' ? 'lockConfig' : 'unlockConfig', {
        config: name,
        password,
      });
      const outcome = lockOutcome(mode, response);
      if (outcome === 'failed') {
        failed(response.ok ? '' : response.error);
        return;
      }
      const listed = await fetchConfigs();
      if (listed.status !== 'loading') setConfigs(listed);
      if (outcome === 'wrong') say('warn', t('unlock_wrong'), t('unlock_wrongFix'));
      else say('info', t(outcome === 'locked' ? 'lock_done' : 'unlock_done'));
    } catch (e) {
      failed(String(e));
    } finally {
      setLocking(false);
    }
  };
  const chooseMenuEntry = (id: MenuEntryId) => {
    if (id === 'reset') resetConfig();
    else if (id === 'delete') setDeleting({});
    else if (id === 'saveAs') setSaveAsOpen(true);
    else if (id === 'lock') setLockOpen(true);
    else if (id === 'importSettings') setTransferOpen('import');
    else if (id === 'copyConfig') setTransferOpen('copy');
  };

  // The Name box's tooltip says where Notes starts to show, below that level (as the design does)
  const notesLevel = SCHEMA.tabs
    .flatMap((tab) => tab.groups)
    .flatMap((g) => g.settings)
    .find((setting) => setting.id === 't_configNotes')?.level;
  const notesLevelLabel = SCHEMA.levels.find((l) => l.level === notesLevel)?.label;
  const nameTooltip =
    notesLevel !== undefined && notesLevelLabel && viewLevel < notesLevel
      ? `${t('configName_tooltip')}

${fill(t('configName_notesFrom'), { level: notesLevelLabel })}`
      : t('configName_tooltip');
  /** The Configuration row's controls: its name, the saved ones, the lock mark and the "…" menu */
  const configurationControls = (
    <>
      <div className="tw:flex tw:items-center tw:gap-2">
        <div className="tw:flex tw:items-center tw:gap-1">
          <Input
            id="ptx-config-name"
            value={nameText}
            title={nameTooltip}
            onChange={(event) => {
              setNameText(event.target.value);
              setFeedback(undefined);
            }}
            onBlur={(event) => commitName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitName(event.currentTarget.value);
            }}
            disabled={busy || configs.status !== 'ready'}
            className="tw:w-56"
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                id="ptx-config-list"
                variant="outline"
                size="icon"
                aria-label={t('configList')}
                title={t('configList_tooltip')}
                disabled={busy || configNames.length === 0}
              >
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {configNames.map((name) => (
                <DropdownMenuItem key={name} onSelect={() => commitName(name)}>
                  {name}
                  {hasChanges(withPickerNow(drafts[name], picker))
                    ? ` (${t('changesNotSaved')})`
                    : ''}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {passwordLocked && (
          <span
            id="ptx-config-locked"
            className="tw:inline-flex"
            title={t('configLocked')}
            aria-label={t('configLocked')}
          >
            <Lock className="tw:size-4 tw:text-muted-foreground" />
          </span>
        )}
        <ConfigMenu
          entries={menuEntries}
          t={t}
          disabled={busy || configs.status !== 'ready' || !!deleting}
          disabledReason={busy ? busyText : undefined}
          onChoose={chooseMenuEntry}
        />
      </div>
      {/* The live region exists before its text, so screen readers announce the notice */}
      <div id="ptx-config-saved-region" role="status">
        {savedNote && (
          <p
            id="ptx-config-saved"
            className="tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:text-xs tw:text-foreground"
          >
            <span>
              <b>{savedNote.text}</b>
              {savedNote.detail ? ` ${savedNote.detail}` : ''}
            </span>
            <Button
              id="ptx-config-saved-dismiss"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSavedNote(undefined);
                // The button goes with the notice: keep the keyboard focus in the row
                document.getElementById('ptx-config-name')?.focus();
              }}
            >
              {t('dismiss')}
            </Button>
          </p>
        )}
      </div>
      {configs.status === 'loading' && (
        <p className="tw:flex tw:items-center tw:gap-2 tw:text-muted-foreground">
          <Spinner className="tw:size-4" />
          {listingProgress || t('savedSettings_loading')}
        </p>
      )}
      {configs.status === 'ready' && configItems.length === 0 && (
        <p className="tw:text-muted-foreground">{t('savedSettings_none')}</p>
      )}
      {typedNew && (
        <p id="ptx-config-new" className="tw:text-muted-foreground">
          {nameProblem ? t('saveAs_rule') : fill(t('configName_new'), { name: nameText.trim() })}
        </p>
      )}
      {deleting && (
        <InlineConfirm
          id="ptx-config-delete-confirm"
          message={`${fill(t('delete_confirm'), { name: config.name })} ${t('delete_confirm_detail')}`}
          cancelLabel={t('cancel')}
          confirmLabel={t('delete_confirmButton')}
          onCancel={() => setDeleting(undefined)}
          onConfirm={deleteConfig}
          busy={!!deleting.busy}
          destructive
          error={deleting.error}
        />
      )}
    </>
  );

  const { missingFonts } = config;
  const runFailure = result && !result.ok ? result : undefined;
  const runSuccess = result?.ok ? result : undefined;

  const footerReasonText: Record<FooterReason, string> = {
    needsPdf: t('print_needsPdf'),
    running: t('footer_running'),
    notExported: t('openFolder_notExported'),
  };
  // One reason for the file buttons together (before a PDF, while running); Open folder may add its own
  const fileReason = footer.openPdf.reason ? footerReasonText[footer.openPdf.reason] : undefined;
  const folderReason =
    footer.openFolder.reason === 'notExported' ? footerReasonText.notExported : undefined;
  let folderReasonId: string | undefined;
  if (fileReason) folderReasonId = 'ptx-print-reason';
  else if (folderReason) folderReasonId = 'ptx-folder-reason';
  let copyReasonId: string | undefined;
  if (fileReason) copyReasonId = 'ptx-print-reason';
  else if (copyPanel?.busy) copyReasonId = 'ptx-copy-busy';
  let saveState: string | undefined;
  if (passwordLocked) saveState = t('save_locked');
  else if ((isDirty || typedNew) && saveBookChoiceReason) saveState = saveBookChoiceReason;
  else if ((isDirty || typedNew) && workBusy) saveState = t('panel_wait');
  else if (isDirty) saveState = t('changesNotSaved');
  else if (!typedNew) saveState = t('noChanges');

  const peripheralsLevel = SCHEMA.levels.find((l) =>
    visibleTabs(SCHEMA, l.level, TAB_LEVELS, GROUP_LEVELS).some(
      (tab) => tab.id === PERIPHERALS_TAB,
    ),
  );
  const whatToExport = (
    <WhatToExport
      t={t}
      present={presentBooks}
      nameOf={bookName}
      seps={refSeps}
      picker={picker}
      counts={chapterCounts}
      disabled={busy}
      noChaptersBook={noChapters}
      onChoose={changePicker}
      onSeveral={() => setBooksDialogOpen(true)}
      onInvalid={setRangeAlert}
      confirmList={confirmList}
    />
  );

  const settingsSide = (
    <Tabs
      value={activeTab?.id}
      onValueChange={setTabId}
      className="tw:flex tw:min-h-0 tw:min-w-0 tw:flex-1 tw:flex-col tw:gap-0"
    >
      <TabStrip
        tabs={tabs}
        value={activeTab?.id}
        moreLabel={t('moreTabs')}
        listLabel={t('tabsLabel')}
        disabledExcept={actionWork ? activeTab?.id : undefined}
        disabledReasonId={actionWork ? 'ptx-tabs-wait' : undefined}
        onChange={setTabId}
      />
      {actionWork && (
        <span
          id="ptx-tabs-wait"
          role="status"
          className="tw:border-b tw:px-3 tw:py-1 tw:text-sm tw:text-muted-foreground"
        >
          {fill(t('act_stayFor'), { action: actionWork })}
        </span>
      )}

      {tabs.map((tab) => (
        <TabsContent
          key={tab.id}
          value={tab.id}
          className="tw:mt-0 tw:min-h-0 tw:flex-1 tw:overflow-auto tw:p-3"
        >
          <div className="tw:flex tw:flex-col tw:gap-4">
            {visibleGroups(tab, viewLevel, GROUP_LEVELS).map((group) => {
              const settings = visibleSettings(group, viewLevel);
              const groupPanel = renderGroupPanel(group);
              // The Configuration frame has moved to the top rows: nothing left to draw at this level
              if (!group.expandable && settings.length === 0 && !groupPanel) return undefined;
              // A frame titled like its only check box ("Two column layout") needs no title
              const showTitle =
                !!group.label &&
                !(
                  settings.length === 1 &&
                  settings[0].label.toLowerCase() === group.label.toLowerCase()
                );
              // PTXprint's expanders (TeXpert) and small dialogs (Complex scripts): closed at first
              if (group.expandable)
                return (
                  <details
                    key={`${tab.id}/${group.id}`}
                    id={`ptx-group-${group.id}`}
                    className="tw:rounded-md tw:border tw:p-3"
                  >
                    <summary className="tw:cursor-pointer tw:text-sm tw:font-semibold">
                      {group.label}
                    </summary>
                    <div className="tw:mt-3 tw:flex tw:flex-col tw:gap-3">
                      {settings.map(renderFoundable)}
                      {groupPanel}
                    </div>
                  </details>
                );
              return (
                <section
                  key={`${tab.id}/${group.id || 'none'}`}
                  className="tw:flex tw:flex-col tw:gap-3 tw:rounded-md tw:border tw:p-3"
                >
                  {showTitle && <h3 className="tw:text-sm tw:font-semibold">{group.label}</h3>}
                  {settings.map(renderFoundable)}
                  {groupPanel}
                </section>
              );
            })}
            {renderTabPanel(tab)}
          </div>
        </TabsContent>
      ))}

      {/* Messages: what needs attention, and what the last action did */}
      <div className="tw:flex tw:max-h-[40%] tw:flex-col tw:gap-2 tw:overflow-auto tw:border-t tw:p-2 tw:empty:hidden">
        {configs.status === 'error' && <Notice tone="error">{configs.message}</Notice>}
        {fonts.status === 'error' && <Notice tone="warn">{fonts.message}</Notice>}
        {fontNeeded && <Notice tone="warn">{`${t('noFont')} ${t('noFont_fix')}`}</Notice>}
        {missingFonts.length > 0 && (
          <Notice tone="warn">
            {draft.fontFamily
              ? fill(t('savedSettings_fontReplaced'), {
                  fonts: missingFonts.join(', '),
                  font: draft.fontFamily,
                })
              : fill(t('savedSettings_missingFonts'), {
                  fonts: missingFonts.join(', '),
                  tab: FONT_TAB,
                })}
          </Notice>
        )}
        {fontWarning && (
          <Notice tone="warn">
            {fill(t('coverage_warning'), {
              font: fontWarning.font,
              count: fontWarning.missing,
              sample: [...fontWarning.sample].join(' '),
            })}
            {fontWarning.suggestions.length > 0 && (
              <span className="tw:mt-2 tw:flex tw:flex-wrap tw:items-center tw:gap-2">
                {t('coverage_suggestions')}
                {fontWarning.suggestions.map((font) => (
                  <Button
                    key={font}
                    variant="outline"
                    size="sm"
                    onClick={() => chooseFont(font)}
                    disabled={busy}
                  >
                    {font}
                  </Button>
                ))}
              </span>
            )}
          </Notice>
        )}
        {runFailure &&
          (runFailure.cancelled ? (
            <Notice tone="info">{t('stopped')}</Notice>
          ) : (
            <Notice tone="error">
              <strong className="tw:block">{t('error_title')}</strong>
              {runFailure.error}
              {runFailure.warnings && runFailure.warnings.length > 0 && (
                <ul className="tw:mt-2 tw:list-disc tw:ps-5">
                  {runFailure.warnings.map((warning, index) => (
                    // Warnings have no ids and never reorder
                    // eslint-disable-next-line react/no-array-index-key
                    <li key={index}>{warning.message}</li>
                  ))}
                </ul>
              )}
              {runFailure.log && (
                <details className="tw:mt-2">
                  <summary className="tw:cursor-pointer">{t('error_details')}</summary>
                  <pre className="tw:mt-1 tw:max-h-64 tw:overflow-auto tw:whitespace-pre-wrap tw:text-xs">
                    {runFailure.log}
                  </pre>
                </details>
              )}
            </Notice>
          ))}
        {runSuccess && (
          <div className="tw:flex tw:flex-col tw:gap-1" role="status">
            <span>
              {fill(runSuccess.pages === 1 ? t('result_onePage') : t('result_pages'), {
                pages: runSuccess.pages,
                seconds: runSuccess.seconds.toFixed(1),
              })}
            </span>
            {runSuccess.warnings.length > 0 && (
              <>
                <strong>{t('warnings')}</strong>
                <ul className="tw:flex tw:list-disc tw:flex-col tw:gap-1 tw:ps-5">
                  {runSuccess.warnings.map((warning, index) => (
                    // Warnings have no ids and never reorder
                    // eslint-disable-next-line react/no-array-index-key
                    <li key={index}>{warning.message}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>

      <StatusLine
        status={feedback}
        dismissLabel={t('dismiss')}
        onDismiss={() => setFeedback(undefined)}
      />
      <BottomBar
        quickRun={quickRun}
        onQuickRun={setQuickRun}
        quickRunLabel={t('quickRun')}
        quickRunTooltip={t('quickRun_tooltip')}
        quickRunNote={t('quickRun_on')}
        quickRunDisabled={busy}
        saveLabel={isSaving ? t('saving') : t('save')}
        saveTooltip={passwordLocked ? t('save_locked') : t('save_tooltip')}
        saveState={saveState}
        canSave={canSave}
        isSaving={isSaving}
        onSave={save}
      />
    </Tabs>
  );

  /** Save a copy…: open its panel, or close it */
  const toggleCopyPanel = () => {
    setFooterFeedback(undefined);
    if (copyPanel) closeCopyPanel();
    else setCopyPanel({ target: defaultCopyTarget(pdf) });
  };

  // The PDF, as PTXprint's preview shows it; the last one stays while PTXprint makes the next
  const pdfSide = (
    <>
      {!pdf && !isRunning && (
        <div className="tw:m-auto tw:flex tw:max-w-xs tw:flex-col tw:gap-2 tw:p-4 tw:text-center tw:text-muted-foreground">
          <p>{t('noPdf')}</p>
          <p>{t('noPdf_flow')}</p>
        </div>
      )}
      {pdf && (
        <>
          <PdfToolbar
            page={page}
            pageCount={pageCount}
            bookView={bookView}
            zoom={zoom}
            onPage={setPage}
            onZoom={setZoom}
            onBookView={(on) => {
              setBookView(on);
              setPage(spreadStart(page, pageCount, on) || 1);
            }}
            onUpdate={typeset}
            canUpdate={canClickMain}
            updateReason={noBooksReason}
            files={{
              openPdf: {
                enabled: footer.openPdf.enabled,
                onClick: () => sendPdf('ptxprintPt10.openPdf'),
              },
              openFolder: { enabled: footer.openFolder.enabled, onClick: openFolder },
              saveCopy: {
                enabled: footer.saveCopy.enabled && !copyPanel?.busy,
                onClick: toggleCopyPanel,
              },
              print: {
                enabled: footer.print.enabled,
                onClick: () => sendPdf('ptxprintPt10.printPdf'),
              },
            }}
            fileReasonId={fileReason ? 'ptx-print-reason' : undefined}
            strings={{
              first: t('pdf_first'),
              previous: t('pdf_previous'),
              next: t('pdf_next'),
              last: t('pdf_last'),
              pageNumber: t('pdf_pageNumber'),
              pageInput: t('pdf_pageInput'),
              position: t('pdf_pages'),
              zoom: t('pdf_zoom'),
              bookView: t('pdf_bookView'),
              bookViewTooltip: t('pdf_bookView_tooltip'),
              update: t('update'),
              updateTooltip: t('update_tooltip'),
              openPdf: t('toolbar_openPdf'),
              openPdfTooltip: t('toolbar_openPdf_tooltip'),
              openFolder: t('toolbar_openFolder'),
              openFolderTooltip: t('toolbar_openFolder_tooltip'),
              saveCopy: t('toolbar_saveCopy'),
              saveCopyTooltip: t('toolbar_saveCopy_tooltip'),
              print: t('toolbar_print'),
              printTooltip: t('toolbar_print_tooltip'),
            }}
          />
          {pdf.pdfBase64 ? (
            <PdfPreview
              pdfBase64={pdf.pdfBase64}
              page={page}
              bookView={bookView}
              zoom={zoom}
              strings={{
                loading: t('preview_loading'),
                failed: t('preview_failed'),
                page: t('pdf_page'),
                contents: t('pdf_contents'),
                contentsNone: t('pdf_contentsNone'),
                adjustments: t('pdf_adjustments'),
                paragraphBoxes: t('pdf_paragraphBoxes'),
                notInCycle: t('pdf_notInCycle'),
              }}
              onJump={setPage}
              onPageCount={(count) => {
                setPageCount(count);
                setPage((current) => Math.min(Math.max(1, current), Math.max(1, count)));
              }}
              onFailed={() => setPreviewFailed(true)}
            />
          ) : (
            <div className="tw:m-4 tw:flex tw:flex-col tw:items-start tw:gap-2">
              <Notice tone="info">
                {fill(t('preview_tooLarge'), {
                  size: ((pdf.pdfBytes ?? 0) / (1024 * 1024)).toFixed(0),
                })}
              </Notice>
              {!isRunning && (
                <Button onClick={() => sendPdf('ptxprintPt10.openPdf')}>{t('openPdf')}</Button>
              )}
            </div>
          )}
          {previewFailed && !isRunning && (
            <div className="tw:m-2">
              <Button onClick={() => sendPdf('ptxprintPt10.openPdf')}>{t('openPdf')}</Button>
            </div>
          )}
        </>
      )}
    </>
  );

  // After the PDF is made: what was made and what to do with it
  const afterPdf = (
    <div className="tw:flex tw:flex-col tw:gap-2 tw:px-4 tw:pt-2">
      {footer.exportError && (
        <Notice tone="warn">
          <span id="ptx-export-error">{footer.exportError}</span>
        </Notice>
      )}
      {copyPanel && (
        <div
          id="ptx-copy-panel"
          className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-2"
          role="group"
          aria-label={t('saveCopy')}
        >
          <Label htmlFor="ptx-copy-target">{t('saveCopy_label')}</Label>
          <Input
            id="ptx-copy-target"
            value={copyPanel.target}
            onChange={(event) => setCopyPanel({ target: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !copyPanel.exists && copyPanel.target.trim())
                copyPdf(false);
              if (event.key === 'Escape') closeCopyPanel();
            }}
            disabled={copyPanel.busy}
            spellCheck={false}
          />
          <span className="tw:text-muted-foreground">{t('saveCopy_hint')}</span>
          {copyPanel.exists && (
            <span id="ptx-copy-exists">
              {fill(t('saveCopy_exists'), { name: copyPanel.exists })}
            </span>
          )}
          {copyPanel.error && <Notice tone="error">{copyPanel.error}</Notice>}
          <div className="tw:flex tw:items-center tw:gap-2">
            <Button
              id="ptx-copy-cancel"
              variant="outline"
              onClick={closeCopyPanel}
              disabled={copyPanel.busy}
            >
              {t('cancel')}
            </Button>
            <span className="tw:flex-1" />
            {copyPanel.busy && <Spinner className="tw:size-4" />}
            {isRunning && (
              <span id="ptx-copy-running" className="tw:text-muted-foreground">
                {t('footer_running')}
              </span>
            )}
            {copyPanel.exists ? (
              <Button
                id="ptx-copy-replace"
                onClick={() => copyPdf(true)}
                disabled={copyPanel.busy || isRunning}
                aria-describedby={isRunning ? 'ptx-copy-running' : undefined}
              >
                {t('saveCopy_replace')}
              </Button>
            ) : (
              <Button
                id="ptx-copy-save"
                onClick={() => copyPdf(false)}
                disabled={copyPanel.busy || isRunning || !copyPanel.target.trim()}
                aria-describedby={isRunning ? 'ptx-copy-running' : undefined}
              >
                {t('saveCopy_save')}
              </Button>
            )}
          </div>
          {!copyPanel.target.trim() && (
            <span className="tw:text-muted-foreground">{t('saveCopy_needsPath')}</span>
          )}
        </div>
      )}
      {footerFeedback && (
        <div id="ptx-footer-feedback" role="status">
          <Notice tone={footerFeedback.tone}>
            {footerFeedback.text}
            {footerFeedback.detail ? ` ${footerFeedback.detail}` : ''}
          </Notice>
        </div>
      )}
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        {footer.createdName && (
          <span id="ptx-created" role="status" className="tw:font-medium">
            {fill(t('created'), { name: footer.createdName })}
          </span>
        )}
        {footer.createdName && footer.createdQuick && (
          <span id="ptx-created-quick" className="tw:text-muted-foreground">
            {t('created_quick')}
          </span>
        )}
        <Button
          id="ptx-footer-open-pdf"
          variant="outline"
          onClick={() => sendPdf('ptxprintPt10.openPdf')}
          disabled={!footer.openPdf.enabled}
          title={t('openPdf_tooltip')}
          aria-describedby={fileReason ? 'ptx-print-reason' : undefined}
        >
          {t('openPdf')}
        </Button>
        <Button
          id="ptx-open-folder"
          variant="outline"
          onClick={openFolder}
          disabled={!footer.openFolder.enabled}
          title={fill(t('openFolder_tooltip'), { folder: exportFolderLabel })}
          aria-describedby={folderReasonId}
        >
          {t('openFolder')}
        </Button>
        {folderReason && !fileReason && (
          <span id="ptx-folder-reason" className="tw:text-muted-foreground">
            {folderReason}
          </span>
        )}
        <Button
          id="ptx-save-copy"
          variant="outline"
          onClick={toggleCopyPanel}
          disabled={!footer.saveCopy.enabled || !!copyPanel?.busy}
          title={t('saveCopy_tooltip')}
          aria-expanded={!!copyPanel}
          aria-describedby={copyReasonId}
        >
          {t('saveCopy')}
        </Button>
        {copyPanel?.busy && !fileReason && (
          <span id="ptx-copy-busy" className="tw:text-muted-foreground">
            {t('saveCopy_busy')}
          </span>
        )}
        <Button
          id="ptx-print"
          variant="outline"
          onClick={() => sendPdf('ptxprintPt10.printPdf')}
          disabled={!footer.print.enabled}
          title={pdf ? t('print_tooltip') : t('print_needsPdf')}
          aria-describedby={fileReason ? 'ptx-print-reason' : undefined}
        >
          {t('print')}
        </Button>
        {fileReason && (
          <span id="ptx-print-reason" className="tw:text-muted-foreground">
            {fileReason}
          </span>
        )}
      </div>
    </div>
  );

  const openFeedback = () => {
    window.open(FEEDBACK_URL, '_blank', 'noopener,noreferrer');
    say('info', t('feedback_opened'));
  };

  return (
    <div className="tw:flex tw:h-screen tw:flex-col tw:text-sm">
      <style>{HIT_CSS}</style>
      <TopRows
        whatToExport={whatToExport}
        configurationLabel={t('configuration')}
        configuration={configurationControls}
        configurationNote={t('configNote')}
        viewLevelLabel={t('viewLevel')}
        levels={SCHEMA.levels}
        level={viewLevel}
        onLevel={(level) => {
          setViewLevel(toViewLevel(SCHEMA, level));
          setFeedback(undefined);
        }}
        levelDisabled={!!actionWork}
        levelReasonId={actionWork ? 'ptx-tabs-wait' : undefined}
        search={
          <SettingsSearch
            expanded={searchOpen}
            onExpandedChange={setSearchOpen}
            openLabel={t('search_open')}
            inputRef={searchInput}
            schema={SCHEMA}
            index={searchIndex}
            level={viewLevel}
            typed={searchTyped}
            onTyped={(typed) => {
              setSearchTyped(typed);
              if (typed) setSearchHit(undefined);
            }}
            onChoose={chooseFound}
            onEscapeWhenEmpty={() => setSearchHit(undefined)}
            placeholder={t('search_placeholder')}
            listLabel={t('search_results')}
            emptyText={(word) => fill(t('search_empty'), { word })}
            shownFromText={(level) => fill(t('search_shownFrom'), { level })}
          />
        }
      />
      <SplitView
        percent={splitPercent}
        onPercent={setSplitPercent}
        label={t('splitLabel')}
        left={settingsSide}
        right={pdfSide}
      />
      {isRunning && (
        <ProgressBar
          word={t(`progress_${step.word}`)}
          percent={step.percent}
          detail={progress}
          stopLabel={t('stop')}
          onStop={stop}
        />
      )}
      <ExportFooter
        afterPdf={afterPdf}
        feedbackLabel={t('feedback')}
        feedbackTooltip={t('feedback_tooltip')}
        onFeedback={openFeedback}
        closeHint={t('closeHint')}
        reason={noBooksReason}
        mainLabel={footer.mainLabel === 'update' ? t('update') : t('typeset')}
        mainTooltip={footer.mainLabel === 'update' ? t('update_tooltip') : t('typeset_tooltip')}
        mainDisabled={!canClickMain}
        onMain={typeset}
      />
      {booksDialogOpen && (
        <SelectBooksDialog
          t={t}
          present={presentBooks}
          nameOf={bookName}
          initial={selectedBooks}
          frontMatterLevel={
            tabs.some((tab) => tab.id === PERIPHERALS_TAB)
              ? undefined
              : (peripheralsLevel?.label ?? '')
          }
          onUse={useBooks}
          onCancel={() => setBooksDialogOpen(false)}
          onFrontMatter={() => {
            setBooksDialogOpen(false);
            setTabId(PERIPHERALS_TAB);
          }}
        />
      )}
      {lockOpen && (
        <LockDialog
          mode={lockMode(passwordLocked)}
          t={t}
          onSubmit={submitLock}
          onCancel={() => setLockOpen(false)}
        />
      )}
      {saveAsOpen && (
        <SaveAsDialog t={t} onSave={saveAsNamed} onCancel={() => setSaveAsOpen(false)} />
      )}
      <TransferDialogs
        t={t}
        projectId={projectId}
        project={typeof shortName === 'string' ? shortName : ''}
        open={transferOpen}
        onClose={() => setTransferOpen(undefined)}
        panel={panelProps}
        savedConfigs={configItems.filter((c) => c.saved !== false).map((c) => c.name)}
        onReset={resetConfig}
        onSaved={async () => {
          const listed = await fetchConfigs();
          if (listed.status !== 'loading') setConfigs(listed);
        }}
      />
      {alertMessage && (
        <MessageDialog
          title={alertMessage === 'callers' ? t('callers_title') : alertMessage.title}
          message={
            alertMessage === 'callers'
              ? fill(t('callers_message'), {
                  project: typeof shortName === 'string' ? shortName : '',
                  characters: INVALID_CALLERS_TEXT,
                })
              : alertMessage.text
          }
          closeLabel={t('message_close')}
          onClose={() => setAlertMessage(undefined)}
        />
      )}
      {rangeAlert !== undefined && (
        <MessageDialog
          title={t('rangeErr_title')}
          message={rangeAlert}
          closeLabel={t('rangeErr_close')}
          onClose={() => setRangeAlert(undefined)}
        />
      )}
    </div>
  );
};
