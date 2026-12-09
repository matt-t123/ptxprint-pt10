/**
 * Panels the dialog draws with its own code, beside PTXprint's generated settings
 * (src/ptxprint-views.json). An area registers its panel here with one line, e.g. `tb_Styles: {
 * level: 6, component: StylesPanel }`; the web view's `renderTabPanel(tab)` draws a tab's panel
 * after its settings, and a frame's panel after that frame's settings. A tab or frame with a panel
 * shows even when no setting of it does.
 */
import type { PtxConfigInfo, PtxEngineResult } from 'ptxprint-pt10';
import type { ComponentType } from 'react';
import type { PanelSearchEntry } from '../engine/settings-search-model';
import type { ConfigDraft, PanelLevels, ViewGroup, ViewSetting } from '../engine/views-model';
import {
  ComparePanel,
  HyphenListPanel,
  MagicMarginsPanel,
  MagicSpacingPanel,
  MissingCharsPanel,
  RefreshFontsPanel,
} from './actions/action-panels';
import { AdvancedFilesPanel, PeripheralsFilesPanel, ViewerPanel } from './files/files-panels';
import { HelpPanel, SHOW_HELP_TOOLS } from './help/help-panel';
import { PicturesPanel } from './pictures/pictures-panel.component';
import glade from './pictures/pictures-glade.json';
import { PublicationsPanel } from './publications/publications-panel';
import { StylesPanel } from './styles/styles-panel.component';

/** What every panel gets from the dialog */
export type PanelProps = {
  projectId: string;
  /** The configuration chosen, with its saved values and locked keys */
  config: PtxConfigInfo;
  /** Its unsaved changes */
  draft: ConfigDraft;
  /** PTXprint's view level (Mini 2, Basic 4, Regular 5, Full 6) */
  level: number;
  /** PTXprint is running or saving: controls that change things are disabled */
  busy: boolean;
  /** A localised string of this extension, by key without `%ptxprintPt10_…%` */
  t: (key: string) => string;
  /** Sets one kind of extra changes (engine/bridge/extras.py), or drops it with `undefined` */
  setExtras: (name: string, value: unknown) => void;
  /** Changes a ptxprint.cfg setting, as its own control does */
  setSetting: (setting: ViewSetting, value: string) => void;
  /** Runs an engine command on the allow-list (src/engine/engine-commands.ts) for this project */
  engine: (command: string, fields?: Record<string, unknown>) => Promise<PtxEngineResult>;
  /** Says what an action did, in the dialog's message area */
  feedback: (tone: 'info' | 'warn' | 'error', text: string, detail?: string) => void;
  /** The books chosen in What to export, in canon order */
  books?: string[];
  /** What to export: the books chosen and, for one book, its chapters */
  exportChoice?: { books: string[]; chapters?: { from: number; to: number } };
  /**
   * Several unsaved changes at once, made on the draft as it is when they arrive (settings as their
   * controls set them, then extras, then Body text (regular)'s font)
   */
  applyChanges?: (changes: {
    settings?: Array<[ViewSetting, string]>;
    extras?: Record<string, unknown>;
    fontFamily?: string;
  }) => void;
  /**
   * An action of the panel PTXprint is doing (its label), or `undefined` when it ends: meanwhile
   * the dialog waits as for a run (`busy`), so nothing changes under it
   */
  setWorking?: (action: string | undefined) => void;
  /**
   * Why a setting can't be changed now, as its own control says (locked, or PTXprint doesn't use it
   * with the others as they are), else undefined
   */
  settingReason?: (setting: ViewSetting) => string | undefined;
  /**
   * Set while the configuration is locked with a password: why PTXprint blocks Generate and changes
   * to the picture list now (Unlock fixes it)
   */
  passwordLockedReason?: string;
  /** Reads the fonts on this computer again (PTXprint's Refresh font list): how many, which are new */
  reloadFonts?: () => Promise<
    { ok: true; count: number; added: string[] } | { ok: false; error: string }
  >;
  /** The project's saved configurations (layouts), by name */
  layouts?: string[];
};

export type TabPanelEntry = { level: number; component: ComponentType<PanelProps> };
export type GroupPanelEntry = {
  level: number;
  component: ComponentType<PanelProps & { group: ViewGroup }>;
};

/** By PTXprint's tab id (e.g. `tb_Styles`) */
export const TAB_PANELS: Readonly<Record<string, TabPanelEntry>> = {
  tb_Viewer: { level: 5, component: ViewerPanel },
  tb_Peripherals: { level: 5, component: PeripheralsFilesPanel },
  tb_Pictures: { level: 5, component: PicturesPanel },
  tb_StyleEditor: { level: 5, component: StylesPanel },
  tb_Publications: { level: 6, component: PublicationsPanel },
  tb_Help: { level: 2, component: HelpPanel },
};

/** By PTXprint's frame id (e.g. `fr_variables`) */
export const GROUP_PANELS: Readonly<Record<string, GroupPanelEntry>> = {
  'tb_Advanced-frame8': { level: 5, component: AdvancedFilesPanel },
  fr_pageSetup: { level: 5, component: MagicSpacingPanel },
  fr_margins: { level: 5, component: MagicMarginsPanel },
  fr_FontConfig: { level: 5, component: RefreshFontsPanel },
  fr_fallbackFont: { level: 5, component: MissingCharsPanel },
  fr_hyphenation: { level: 5, component: HyphenListPanel },
  fr_compare: { level: 4, component: ComparePanel },
};

/** The view level each registered panel shows at, for views-model's visibleTabs / visibleGroups */
export function panelLevels(panels: Readonly<Record<string, { level: number }>>): PanelLevels {
  return Object.fromEntries(Object.entries(panels).map(([id, p]) => [id, p.level]));
}

const PICTURE_TEXT: Record<string, { label?: string }> = glade.text;
const pictureText = (id: string): string => PICTURE_TEXT[id]?.label?.replace(/\.\.\.$/, '…') ?? id;

/**
 * Controls the panels above draw themselves, for "Search for settings" (these are not in the
 * generated settings). `label` gets the dialog's `t`; `elementId` is the element to highlight.
 */
export type PanelSearchSpec = Omit<PanelSearchEntry, 'label'> & { label: (t: T) => string };
type T = (key: string) => string;

/** The Help tab's tools, which Search for settings lists only while the Help tab shows them */
const HELP_TOOL_IDS: readonly string[] = ['help-archive', 'help-tidy', 'help-report'];

const ALL_PANEL_SEARCH: readonly PanelSearchSpec[] = [
  {
    id: 'pic-generate',
    label: (t) => t('pic_generate'),
    tabId: 'tb_Pictures',
    level: 5,
    elementId: 'ptx-pic-generate',
  },
  {
    id: 'pic-add',
    label: (t) => t('pic_addPicture'),
    tabId: 'tb_Pictures',
    level: 5,
    elementId: 'ptx-pic-add',
  },
  {
    id: 'pic-delete',
    label: () => pictureText('btn_plDel'),
    tabId: 'tb_Pictures',
    level: 5,
    elementId: 'ptx-pic-del',
  },
  {
    id: 'pic-refresh',
    label: () => pictureText('btn_refreshCaptions'),
    tabId: 'tb_Pictures',
    level: 5,
    elementId: 'ptx-pic-refresh',
  },
  {
    id: 'sty-search',
    label: (t) => t('styles_tree'),
    tabId: 'tb_StyleEditor',
    level: 5,
    elementId: 'sty-search',
  },
  {
    id: 'sty-filter',
    label: (t) => t('styles_filter'),
    tabId: 'tb_StyleEditor',
    level: 5,
    elementId: 'sty-filter',
  },
  {
    id: 'viewer-book',
    label: (t) => t('viewer_book'),
    tabId: 'tb_Viewer',
    level: 5,
    elementId: 'ptx-files-viewer-book',
  },
  {
    id: 'viewer-generate',
    label: (t) => t('viewer_generate'),
    tabId: 'tb_Viewer',
    level: 5,
    elementId: 'ptx-files-viewer-generate',
  },
  {
    id: 'viewer-reread',
    label: (t) => t('viewer_rereadLabel'),
    tabId: 'tb_Viewer',
    level: 5,
    elementId: 'ptx-files-viewer-reread',
  },
  {
    id: 'frt-edit',
    label: (t) => t('frt_title'),
    tabId: 'tb_Peripherals',
    level: 5,
    elementId: 'ptx-files-peripherals',
  },
  {
    id: 'pub-add',
    label: (t) => t('act_pub_add'),
    tabId: 'tb_Publications',
    level: 6,
    elementId: 'ptx-pub-add',
  },
  {
    id: 'pub-duplicate',
    label: (t) => t('act_pub_duplicate'),
    tabId: 'tb_Publications',
    level: 6,
    elementId: 'ptx-pub-duplicate',
  },
  {
    id: 'pub-delete',
    label: (t) => t('act_pub_delete'),
    tabId: 'tb_Publications',
    level: 6,
    elementId: 'ptx-pub-delete',
  },
  {
    id: 'pub-print',
    label: (t) => t('act_pub_print'),
    tabId: 'tb_Publications',
    level: 6,
    elementId: 'ptx-pub-print',
  },
  {
    id: 'help-home',
    label: (t) => t('act_help_link_label'),
    tabId: 'tb_Help',
    level: 2,
    elementId: 'ptx-help-link',
  },
  {
    id: 'help-archive',
    label: (t) => t('act_help_archive'),
    tabId: 'tb_Help',
    level: 2,
    elementId: 'ptx-help-archive',
  },
  {
    id: 'help-tidy',
    label: (t) => t('act_help_tidy'),
    tabId: 'tb_Help',
    level: 2,
    elementId: 'ptx-help-tidy',
  },
  {
    id: 'help-report',
    label: (t) => t('act_help_report_label'),
    tabId: 'tb_Help',
    level: 2,
    elementId: 'ptx-help-report',
  },
  {
    id: 'act-spacing',
    label: (t) => t('act_magic_spacing'),
    tabId: 'tb_Layout',
    groupId: 'fr_pageSetup',
    level: 5,
    elementId: 'ptx-act-btn_adjust_spacing',
  },
  {
    id: 'act-top',
    label: (t) => t('act_magic_top'),
    tabId: 'tb_Layout',
    groupId: 'fr_margins',
    level: 5,
    elementId: 'ptx-act-btn_adjust_top',
  },
  {
    id: 'act-bottom',
    label: (t) => t('act_magic_bottom'),
    tabId: 'tb_Layout',
    groupId: 'fr_margins',
    level: 5,
    elementId: 'ptx-act-btn_adjust_bottom',
  },
  {
    id: 'act-fonts',
    label: (t) => t('act_fonts_refresh'),
    tabId: 'tb_Font',
    groupId: 'fr_FontConfig',
    level: 5,
    elementId: 'ptx-act-refreshfonts',
  },
  {
    id: 'act-missing',
    label: (t) => t('act_missing'),
    tabId: 'tb_Font',
    groupId: 'fr_fallbackFont',
    level: 5,
    elementId: 'ptx-act-missingchars',
  },
  {
    id: 'act-hyphen',
    label: (t) => t('act_hyph_create'),
    tabId: 'tb_Font',
    groupId: 'fr_hyphenation',
    level: 5,
    elementId: 'ptx-act-hyphenlist',
  },
  {
    id: 'act-compare',
    label: (t) => t('act_compare'),
    tabId: 'tb_Finishing',
    groupId: 'fr_compare',
    level: 4,
    elementId: 'ptx-act-compare',
  },
];

export const PANEL_SEARCH: readonly PanelSearchSpec[] = SHOW_HELP_TOOLS
  ? ALL_PANEL_SEARCH
  : ALL_PANEL_SEARCH.filter((entry) => !HELP_TOOL_IDS.includes(entry.id));
