/**
 * The files area's panels: Advanced's Edit… buttons (Text processing & stylesheets), the View+edit
 * tab, and Peripherals' local front matter and variables. Everything is edited in place; an edit is
 * an unsaved change until Save (Create PDF uses it on its work copy).
 */
import {
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from 'platform-bible-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import viewsFile from '../../ptxprint-views.json';
import { findSetting, plainLabel, toViewsSchema } from '../../engine/views-model';
import type { PanelProps } from '../registry';
import {
  FileTextEditor,
  fill,
  FrontMatterGenerator,
  Reason,
  useConfigFiles,
  VariablesEditor,
} from './files-components';
import {
  ADVANCED_FILES,
  FRONT_MATTER,
  FRONT_MATTER_SPEC,
  type FileSpec,
  fileEdits,
  fileUsed,
  type RunFile,
  RUN_FILES,
  shownText,
  startingBook,
  VIEWER_FILES,
  type ViewerFile,
  viewerConfigName,
  viewerFileLevel,
} from './files-model';

const SCHEMA = toViewsSchema(viewsFile);

/** PTXprint's label of a setting, by widget id (from the generated views) */
function settingLabel(id: string | undefined): string {
  if (!id) return '';
  return plainLabel(findSetting(SCHEMA, id)?.label ?? id);
}

function readOnlyReason(name: string, t: PanelProps['t']): string | undefined {
  if (name === 'custom.sty') return t('files_customStyReadOnly');
  if (name === 'PrintDraftChanges.txt') return t('files_printDraftReadOnly');
  return undefined;
}

function notUsedReason(spec: FileSpec, panel: PanelProps): string | undefined {
  if (fileUsed(spec, panel.draft.changes, panel.config.values)) return undefined;
  return fill(panel.t('files_notUsed'), { label: settingLabel(spec.useId) });
}

// #region Advanced

/** Advanced › Text processing & stylesheets: Edit… (View… for read-only files) under the check boxes */
export function AdvancedFilesPanel(props: PanelProps) {
  const { t, level } = props;
  const specs = ADVANCED_FILES.filter((s) => s.level <= level);
  const [open, setOpen] = useState<string[]>([]);
  const { state } = useConfigFiles(
    props,
    specs.map((s) => s.name),
    open.length > 0,
  );
  return (
    <div id="ptx-files-advanced" className="tw:flex tw:flex-col tw:gap-2">
      {specs.map((spec) => {
        const isOpen = open.includes(spec.name);
        const roReason = readOnlyReason(spec.name, t);
        const id = `ptx-files-adv-${spec.name.replace(/[^A-Za-z0-9]/g, '-')}`;
        return (
          <div key={spec.name} className="tw:flex tw:flex-col tw:gap-1">
            <div className="tw:flex tw:items-center tw:gap-2">
              <span className="tw:font-mono tw:text-xs">{spec.name}</span>
              <span className="tw:flex-1" />
              <Button
                id={`${id}-toggle`}
                variant="outline"
                size="sm"
                aria-expanded={isOpen}
                aria-controls={id}
                title={fill(t(spec.editable ? 'files_editTip' : 'files_viewTip'), {
                  file: spec.name,
                })}
                onClick={() =>
                  setOpen((o) => (isOpen ? o.filter((n) => n !== spec.name) : [...o, spec.name]))
                }
              >
                {isOpen ? t('files_close') : t(spec.editable ? 'files_edit' : 'files_view')}
              </Button>
            </div>
            {isOpen && (
              <FileTextEditor
                panel={props}
                id={id}
                name={spec.name}
                file={state.status === 'ready' ? state.files[spec.name] : undefined}
                loading={state.status === 'loading' || state.status === 'idle'}
                readOnlyReason={roReason}
                notUsedReason={notUsedReason(spec, props)}
              />
            )}
          </div>
        );
      })}
      {state.status === 'error' && <span role="alert">{state.message}</span>}
    </div>
  );
}

// #endregion

// #region front matter (Peripherals and View+edit)

/** The local front matter: its text, Generate (in place), and PTXprint's codes for it */
function FrontMatterEditor({
  panel,
  id,
  file,
  loading,
  context,
}: {
  panel: PanelProps;
  id: string;
  file: Parameters<typeof FileTextEditor>[0]['file'];
  loading: boolean;
  context: { hasFrt: boolean; diglot: boolean };
}) {
  const { t, busy } = panel;
  const [generating, setGenerating] = useState(false);
  const close = useCallback(() => setGenerating(false), []);
  const generateReason = (() => {
    if (panel.passwordLockedReason) return panel.passwordLockedReason;
    if (busy) return t('files_busy');
    if (loading) return t('files_reading');
    if (generating) return t('frt_chooseBelow');
    return undefined;
  })();
  return (
    <div className="tw:flex tw:flex-col tw:gap-2">
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <Button
          id={`${id}-generate-open`}
          variant="outline"
          size="sm"
          title={t('viewer_generateTip')}
          disabled={!!generateReason}
          aria-describedby={generateReason ? `${id}-generate-open-why` : undefined}
          onClick={() => setGenerating(true)}
        >
          {t('frt_generateOpen')}
        </Button>
        <Reason id={`${id}-generate-open-why`} text={generateReason} />
      </div>
      {generating && (
        <FrontMatterGenerator
          panel={panel}
          id={`${id}-gen`}
          context={context}
          file={file}
          onClose={close}
        />
      )}
      <FileTextEditor
        panel={panel}
        id={id}
        name={FRONT_MATTER}
        file={file}
        loading={loading}
        notUsedReason={notUsedReason(FRONT_MATTER_SPEC, panel)}
        missingText={t('frt_notThere')}
      />
      <details id={`${id}-codes`}>
        <summary className="tw:cursor-pointer tw:text-xs">{t('frt_codes')}</summary>
        <pre className="tw:whitespace-pre-wrap tw:text-xs">{t('frt_codesText')}</pre>
      </details>
    </div>
  );
}

/** Peripherals: Local front matter's Edit… (in place) and the variables */
export function PeripheralsFilesPanel(props: PanelProps) {
  const { t, draft } = props;
  const [editing, setEditing] = useState(false);
  const { state } = useConfigFiles(props, [FRONT_MATTER]);
  const file = state.status === 'ready' ? state.files[FRONT_MATTER] : undefined;
  const context =
    state.status === 'ready' ? { hasFrt: state.hasFrt, diglot: state.diglot } : undefined;
  const frontMatterText = file ? shownText(FRONT_MATTER, file, fileEdits(draft.extras)) : undefined;
  return (
    <section id="ptx-files-peripherals" className="tw:flex tw:flex-col tw:gap-3">
      <div className="tw:flex tw:items-center tw:gap-2">
        <span>{fill(t('frt_localFrontMatter'), { label: settingLabel('c_frontmatter') })}</span>
        <span className="tw:flex-1" />
        <Button
          id="ptx-files-frt-toggle"
          variant="outline"
          size="sm"
          aria-expanded={editing}
          aria-controls="ptx-files-frt"
          title={fill(t('files_editTip'), { file: FRONT_MATTER })}
          onClick={() => setEditing((e) => !e)}
        >
          {editing ? t('files_close') : t('files_edit')}
        </Button>
      </div>
      {editing && (
        <FrontMatterEditor
          panel={props}
          id="ptx-files-frt"
          file={file}
          loading={state.status !== 'ready'}
          context={context ?? { hasFrt: false, diglot: false }}
        />
      )}
      {state.status === 'error' && <span role="alert">{state.message}</span>}
      <VariablesEditor panel={props} id="ptx-files-vars" frontMatterText={frontMatterText} />
    </section>
  );
}

// #endregion

// #region View+edit

const RUN_LABEL: Partial<Record<ViewerFile, string>> = {
  finalSfm: 'viewer_finalSfm',
  tex: 'viewer_tex',
  log: 'viewer_log',
};

function viewerFileLabel(file: ViewerFile, t: PanelProps['t']): string {
  if (file === 'frontMatter') return t('viewer_frontMatter');
  if (file === 'adjList') return t('viewer_adjList');
  return RUN_LABEL[file] ? t(RUN_LABEL[file] ?? '') : file;
}

type RunState =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; files: Partial<Record<ViewerFile, RunFile>> }
  | { status: 'error'; message: string };

function toRunFile(value: unknown): RunFile {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { exists: false, text: '' };
  const v: Record<string, unknown> = { ...value };
  return {
    exists: v.exists === true,
    text: typeof v.text === 'string' ? v.text : '',
    ...(typeof v.made === 'string' ? { made: v.made } : {}),
    ...(v.truncated === true ? { truncated: true } : {}),
  };
}

/** View+edit: Book in focus, the file, Generate, Discard changes, codes, Edit variables… */
export function ViewerPanel(props: PanelProps) {
  const { t, level, config, busy, draft, engine, feedback } = props;
  const files = useMemo(() => VIEWER_FILES.filter((f) => viewerFileLevel(f) <= level), [level]);
  const [chosen, setChosen] = useState<ViewerFile>('frontMatter');
  // a Full-view file is left for the front matter in a lower view
  useEffect(() => {
    if (!files.includes(chosen)) setChosen('frontMatter');
  }, [files, chosen]);
  const [book, setBook] = useState('');
  const [showVars, setShowVars] = useState(false);
  const [generating, setGenerating] = useState(false);
  const closeGenerate = useCallback(() => setGenerating(false), []);
  const [run, setRun] = useState<RunState>({ status: 'idle' });
  const [runRound, setRunRound] = useState(0);
  const engineRef = useRef(engine);
  engineRef.current = engine;

  // The book list comes with the first read
  const configName = viewerConfigName(chosen, book);
  const names = [FRONT_MATTER, ...(configName && configName !== FRONT_MATTER ? [configName] : [])];
  const { state, reload } = useConfigFiles(props, names);
  // kept while another file is read, so Book in focus stays usable
  const [books, setBooks] = useState<string[]>([]);
  useEffect(() => {
    if (state.status === 'ready') setBooks(state.books);
  }, [state]);
  useEffect(() => {
    if (!book && books.length) setBook(startingBook(config.values, books));
  }, [book, books, config.values]);

  const isRun = RUN_FILES.includes(chosen);
  useEffect(() => {
    if (!isRun || !book || busy) return undefined; // read again when a run finishes
    let live = true;
    setRun({ status: 'loading' });
    const read = async () => {
      try {
        const res = await engineRef.current('readRunFiles', { config: config.name, book });
        if (!live) return;
        if (!res.ok) setRun({ status: 'error', message: res.error });
        else
          setRun({
            status: 'ready',
            files: {
              finalSfm: toRunFile(res.finalSfm),
              tex: toRunFile(res.tex),
              log: toRunFile(res.log),
            },
          });
      } catch (e) {
        if (live) setRun({ status: 'error', message: String(e) });
      }
    };
    read();
    return () => {
      live = false;
    };
  }, [isRun, book, config.name, runRound, busy]);

  const file = configName && state.status === 'ready' ? state.files[configName] : undefined;
  const frontMatter = state.status === 'ready' ? state.files[FRONT_MATTER] : undefined;
  const context =
    state.status === 'ready'
      ? { hasFrt: state.hasFrt, diglot: state.diglot }
      : { hasFrt: false, diglot: false };

  let generateReason: string | undefined;
  if (busy) generateReason = t('files_busy');
  else if (chosen === 'adjList') generateReason = t('viewer_adjListNoGenerate');
  else if (chosen === 'finalSfm') generateReason = t('viewer_finalSfmNoGenerate');
  else if (chosen !== 'frontMatter') generateReason = t('viewer_nothingToGenerate');
  else if (generating) generateReason = t('frt_chooseBelow');
  // the book list comes with the files: a read error (shown below) is also why it is empty
  let bookReason: string | undefined;
  if (!books.length && state.status === 'ready') bookReason = t('viewer_noBooks');
  else if (!books.length && state.status !== 'error') bookReason = t('files_reading');
  const bookReasonId =
    state.status === 'error' ? 'ptx-files-viewer-error' : 'ptx-files-viewer-book-why';

  const runFile = run.status === 'ready' ? run.files[chosen] : undefined;
  const spec = ADVANCED_FILES.find((f) => f.name === chosen);

  return (
    <section id="ptx-files-viewer" className="tw:flex tw:flex-col tw:gap-3">
      <div className="tw:flex tw:flex-wrap tw:items-end tw:gap-3">
        <div className="tw:flex tw:flex-col tw:gap-1" title={t('viewer_bookTip')}>
          <Label htmlFor="ptx-files-viewer-book">{t('viewer_book')}</Label>
          <Select value={book} onValueChange={setBook} disabled={!books.length}>
            <SelectTrigger
              id="ptx-files-viewer-book"
              className="tw:w-28"
              aria-describedby={!books.length ? bookReasonId : undefined}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {books.map((b) => (
                <SelectItem key={b} value={b}>
                  {b}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="tw:flex tw:flex-col tw:gap-1">
          <Label htmlFor="ptx-files-viewer-file">{t('viewer_file')}</Label>
          <Select
            value={chosen}
            onValueChange={(v) => {
              const found = files.find((f) => f === v);
              if (found) {
                setChosen(found);
                setGenerating(false);
              }
            }}
          >
            <SelectTrigger id="ptx-files-viewer-file" className="tw:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {files.map((f) => (
                <SelectItem key={f} value={f}>
                  {viewerFileLabel(f, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <Reason id="ptx-files-viewer-book-why" text={bookReason} />
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <Button
          id="ptx-files-viewer-generate"
          variant="outline"
          size="sm"
          title={t('viewer_generateTip')}
          disabled={!!generateReason}
          aria-describedby={generateReason ? 'ptx-files-viewer-generate-why' : undefined}
          onClick={() => setGenerating(true)}
        >
          {t('viewer_generate')}
        </Button>
        <Button
          id="ptx-files-viewer-reread"
          variant="outline"
          size="sm"
          title={t('viewer_rereadTip')}
          disabled={busy}
          aria-describedby={busy ? 'ptx-files-viewer-reread-why' : undefined}
          onClick={() => {
            if (isRun) setRunRound((r) => r + 1);
            else reload();
            feedback('info', fill(t('viewer_reread'), { file: viewerFileLabel(chosen, t) }));
          }}
        >
          {t('viewer_rereadLabel')}
        </Button>
        {chosen === 'frontMatter' && (
          <Button
            id="ptx-files-viewer-vars"
            variant="outline"
            size="sm"
            title={t('viewer_editVarsTip')}
            aria-expanded={showVars}
            aria-controls="ptx-files-viewer-varlist"
            onClick={() => setShowVars((s) => !s)}
          >
            {showVars ? t('viewer_hideVars') : t('viewer_editVars')}
          </Button>
        )}
      </div>
      <Reason id="ptx-files-viewer-generate-why" text={generateReason} />
      {busy && <Reason id="ptx-files-viewer-reread-why" text={t('files_busy')} />}

      {chosen === 'frontMatter' && generating && (
        <FrontMatterGenerator
          panel={props}
          id="ptx-files-viewer-gen"
          context={context}
          file={frontMatter}
          onClose={closeGenerate}
        />
      )}
      {chosen === 'frontMatter' && showVars && (
        <VariablesEditor
          panel={props}
          id="ptx-files-viewer-varlist"
          frontMatterText={
            frontMatter ? shownText(FRONT_MATTER, frontMatter, fileEdits(draft.extras)) : undefined
          }
        />
      )}

      {isRun ? (
        <div className="tw:flex tw:flex-col tw:gap-1">
          <span className="tw:text-xs tw:text-muted-foreground">
            {(() => {
              if (run.status === 'error') return run.message;
              if (run.status !== 'ready') return t('files_reading');
              if (!runFile?.exists) return t('viewer_noRun');
              return fill(t('viewer_fromRun'), { when: runFile.made ?? '' });
            })()}
          </span>
          {runFile?.truncated && (
            <span className="tw:text-xs tw:text-muted-foreground">{t('viewer_truncated')}</span>
          )}
          {chosen === 'finalSfm' && (
            <span className="tw:text-xs tw:text-muted-foreground">
              {t('viewer_finalSfmReadOnly')}
            </span>
          )}
          <textarea
            id="ptx-files-viewer-run-text"
            aria-label={viewerFileLabel(chosen, t)}
            readOnly
            value={runFile?.text ?? ''}
            rows={18}
            wrap="off"
            spellCheck={false}
            className="tw:w-full tw:rounded-md tw:border tw:p-2 tw:font-mono tw:text-xs"
          />
        </div>
      ) : (
        configName && (
          <FileTextEditor
            panel={props}
            id="ptx-files-viewer-editor"
            name={configName}
            file={file}
            loading={state.status !== 'ready' && state.status !== 'error'}
            readOnlyReason={readOnlyReason(configName, t)}
            notUsedReason={
              chosen === 'frontMatter'
                ? notUsedReason(FRONT_MATTER_SPEC, props)
                : spec && notUsedReason(spec, props)
            }
            missingText={chosen === 'frontMatter' ? t('frt_notThere') : undefined}
            rows={18}
          />
        )
      )}
      {chosen === 'adjList' && (
        <span className="tw:whitespace-pre-line tw:text-xs tw:text-muted-foreground">
          {t('viewer_adjListTip')}
        </span>
      )}
      {chosen === 'frontMatter' && (
        <details id="ptx-files-viewer-codes">
          <summary className="tw:cursor-pointer tw:text-xs">{t('frt_codes')}</summary>
          <pre className="tw:whitespace-pre-wrap tw:text-xs">{t('frt_codesText')}</pre>
        </details>
      )}
      {state.status === 'error' && (
        <span id="ptx-files-viewer-error" role="alert">
          {state.message}
        </span>
      )}
    </section>
  );
}

// #endregion
