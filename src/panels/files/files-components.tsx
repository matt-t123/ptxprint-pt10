/**
 * The files area's controls: a file's text editor (unsaved edits in `extras.files`), PTXprint's
 * front matter Generate (inline, no dialog) and the user variables table (`extras.vars`).
 */
import {
  Button,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Spinner,
  Textarea,
} from 'platform-bible-react';
import { useEffect, useRef, useState } from 'react';
import type { PanelProps } from '../registry';
import {
  addVarProblem,
  type ConfigFile,
  FRONT_MATTER,
  FRT_TEMPLATES,
  type FrtTemplate,
  fileEdits,
  shownText,
  templateProblem,
  varEdits,
  varMap,
  varRows,
  editIsStale,
  withFileText,
  withoutFileEdit,
  withoutVar,
  withScannedVars,
  withVar,
} from './files-model';

export function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

/** A short visible reason beside a disabled control */
export function Reason({ id, text }: { id: string; text?: string }) {
  if (!text) return undefined;
  return (
    <span id={id} className="tw:text-xs tw:text-muted-foreground">
      {text}
    </span>
  );
}

export type FilesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'ready';
      files: Record<string, ConfigFile>;
      books: string[];
      hasFrt: boolean;
      diglot: boolean;
    }
  | { status: 'error'; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function toConfigFile(value: unknown): ConfigFile {
  const v = isRecord(value) ? value : {};
  return {
    text: typeof v.text === 'string' ? v.text : '',
    exists: v.exists === true,
    editable: v.editable === true,
    ...(typeof v.shownAs === 'string' ? { shownAs: v.shownAs } : {}),
    ...(typeof v.sha === 'string' ? { sha: v.sha } : {}),
    ...(typeof v.intro === 'string' ? { intro: v.intro } : {}),
    ...(v.truncated === true ? { truncated: true } : {}),
    ...(typeof v.error === 'string' ? { error: v.error } : {}),
  };
}

/**
 * The configuration's files `names`, read when `enabled` (again after a Save: the configuration's
 * values change then) and on `reload()`
 */
export function useConfigFiles(
  panel: PanelProps,
  names: readonly string[],
  enabled = true,
): { state: FilesState; reload: () => void } {
  const [state, setState] = useState<FilesState>({ status: 'idle' });
  const [round, setRound] = useState(0);
  const engineRef = useRef(panel.engine);
  engineRef.current = panel.engine;
  const key = names.join('|');
  const { name: configName, values } = panel.config;
  useEffect(() => {
    if (!enabled || !key) return undefined;
    let live = true;
    setState({ status: 'loading' });
    const read = async () => {
      try {
        const res = await engineRef.current('readConfigFiles', {
          config: configName,
          names: key.split('|'),
        });
        if (!live) return;
        if (!res.ok) {
          setState({ status: 'error', message: res.error });
          return;
        }
        const files = isRecord(res.files) ? res.files : {};
        setState({
          status: 'ready',
          files: Object.fromEntries(Object.entries(files).map(([n, f]) => [n, toConfigFile(f)])),
          books: Array.isArray(res.books) ? res.books.filter((b) => typeof b === 'string') : [],
          hasFrt: res.hasFrt === true,
          diglot: res.diglot === true,
        });
      } catch (e) {
        if (live) setState({ status: 'error', message: String(e) });
      }
    };
    read();
    return () => {
      live = false;
    };
  }, [enabled, key, configName, values, round]);
  return { state, reload: () => setRound((r) => r + 1) };
}

/** One file's text: editable (an unsaved change until Save) or read only */
export function FileTextEditor({
  panel,
  id,
  name,
  file,
  loading = false,
  readOnlyReason,
  notUsedReason,
  missingText,
  rows = 14,
}: {
  panel: PanelProps;
  id: string;
  /** The bridge's name of the file */
  name: string;
  file?: ConfigFile;
  loading?: boolean;
  /** Why it can't be changed here (read-only files) */
  readOnlyReason?: string;
  /** Why PTXprint won't use it as the settings are */
  notUsedReason?: string;
  /** What to say when the file is missing and has no starting text */
  missingText?: string;
  rows?: number;
}) {
  const { t, draft, busy } = panel;
  const edits = fileEdits(draft.extras);
  const edited = Object.prototype.hasOwnProperty.call(edits, name);
  const editable = !!file?.editable && !readOnlyReason;
  const text = shownText(name, file, edits);
  let status: string | undefined;
  if (loading) status = t('files_reading');
  else if (file?.error) status = file.error;
  else if (file && !file.exists) {
    if (edited) status = t('files_madeOnSave');
    else if (editable && file.intro) status = t('files_startingText');
    else status = missingText ?? t('files_notThere');
  }
  if (file?.truncated) status = t('files_truncated');
  const stale = edited && editIsStale(edits, name, file);
  const discardReason = (() => {
    if (busy) return t('files_busy');
    if (!edited) return t('files_noChanges');
    return undefined;
  })();
  const label = file?.shownAs ?? name;
  return (
    <div id={id} className="tw:flex tw:flex-col tw:gap-1">
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <span className="tw:font-mono tw:text-xs">{label}</span>
        {edited && (
          <span className="tw:text-xs tw:font-semibold">{t('files_changesNotSaved')}</span>
        )}
        <span className="tw:flex-1" />
        {editable && (
          <Button
            id={`${id}-discard`}
            variant="outline"
            size="sm"
            title={t('files_discardTip')}
            disabled={!!discardReason}
            aria-describedby={discardReason ? `${id}-discard-why` : undefined}
            onClick={() => {
              panel.setExtras('files', withoutFileEdit(edits, name));
              panel.feedback('info', fill(t('files_discarded'), { file: name }));
            }}
          >
            {t('files_discard')}
          </Button>
        )}
      </div>
      {editable && <Reason id={`${id}-discard-why`} text={discardReason} />}
      {stale && (
        <span className="tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:text-xs">
          <span id={`${id}-stale`} role="alert">
            {t('files_stale')}
          </span>
          <Button
            id={`${id}-use-saved`}
            variant="outline"
            size="sm"
            disabled={busy}
            aria-describedby={busy ? `${id}-discard-why` : undefined}
            onClick={() => {
              panel.setExtras('files', withoutFileEdit(edits, name));
              panel.feedback('info', fill(t('files_discarded'), { file: name }));
            }}
          >
            {t('files_useSaved')}
          </Button>
        </span>
      )}
      {status && <span className="tw:text-xs tw:text-muted-foreground">{status}</span>}
      {readOnlyReason && (
        <span className="tw:text-xs tw:text-muted-foreground">{readOnlyReason}</span>
      )}
      {notUsedReason && (
        <span className="tw:text-xs tw:text-muted-foreground">{notUsedReason}</span>
      )}
      <Textarea
        id={`${id}-text`}
        aria-label={name}
        value={text}
        rows={rows}
        readOnly={!editable || busy}
        disabled={loading}
        spellCheck={false}
        wrap="off"
        className="tw:w-full tw:font-mono tw:text-xs"
        onChange={(event) => {
          if (!editable || busy) return;
          panel.setExtras('files', withFileText(edits, name, event.target.value, file));
        }}
      />
      {editable && busy && <Reason id={`${id}-busy`} text={t('files_busy')} />}
    </div>
  );
}

/** PTXprint's Generate for front matter (its dlg_generateFRT, here in place): Cancel / Generate */
export function FrontMatterGenerator({
  panel,
  id,
  context,
  file,
  onClose,
}: {
  panel: PanelProps;
  id: string;
  context: { hasFrt: boolean; diglot: boolean };
  /** The front matter file as read (its text is no change) */
  file?: ConfigFile;
  onClose: () => void;
}) {
  const { t, busy } = panel;
  const [template, setTemplate] = useState<FrtTemplate>('basic');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [pendingVars, setPendingVars] = useState<
    { vars: Record<string, string>; config: string; message: string; detail?: string } | undefined
  >(undefined);
  const latest = useRef(panel);
  latest.current = panel;

  // The variables the rescan adds go in after the front matter is in the draft (one change at a time).
  // Changing a draft clears the dialog's message, so it is said again after.
  useEffect(() => {
    if (!pendingVars) return;
    const p = latest.current;
    if (p.config.name === pendingVars.config) {
      p.setExtras(
        'vars',
        withScannedVars(p.config.values, varEdits(p.draft.extras), pendingVars.vars),
      );
      p.feedback('info', pendingVars.message, pendingVars.detail);
    }
    setPendingVars(undefined);
    onClose();
  }, [pendingVars, onClose]);

  const generateReason = (() => {
    if (working) return t('frt_working');
    if (busy) return t('files_busy');
    if (templateProblem(template, context)) return t('frt_chooseAnother');
    return undefined;
  })();
  const workingId = working ? `${id}-generate-why` : undefined;

  const generate = async () => {
    const forConfig = panel.config.name;
    setWorking(true);
    setError(undefined);
    try {
      const fm = await panel.engine('frontMatter', { template });
      if (latest.current.config.name !== forConfig) return;
      if (!fm.ok) {
        setError(fm.error);
        return;
      }
      const text = typeof fm.text === 'string' ? fm.text : '';
      const rows = varRows(panel.config.values, varEdits(panel.draft.extras));
      const scan = await panel.engine('scanVars', { text, vars: varMap(rows) });
      if (latest.current.config.name !== forConfig) return;
      const added = scan.ok && isRecord(scan.added) ? scan.added : {};
      const addedVars = Object.fromEntries(
        Object.entries(added).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
      const p = latest.current;
      p.setExtras(
        'files',
        withFileText(
          fileEdits(p.draft.extras),
          FRONT_MATTER,
          text,
          file ?? { text: '', exists: false, editable: true },
        ),
      );
      const names = Object.keys(addedVars);
      const message = fill(t('frt_generated'), { template: t(`frt_${template}`).split(':')[0] });
      const detail = names.length ? fill(t('vars_added'), { names: names.join(', ') }) : undefined;
      p.feedback('info', message, detail);
      if (names.length) setPendingVars({ vars: addedVars, config: forConfig, message, detail });
      else onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  };

  return (
    <div
      id={id}
      role="group"
      aria-labelledby={`${id}-title`}
      className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-2"
    >
      <span id={`${id}-title`} className="tw:font-semibold">
        {t('frt_title')}
      </span>
      <RadioGroup
        value={template}
        onValueChange={(v) => {
          const found = FRT_TEMPLATES.find((x) => x === v);
          if (found) setTemplate(found);
        }}
        aria-labelledby={`${id}-title`}
      >
        {FRT_TEMPLATES.map((tpl) => {
          const problem = templateProblem(tpl, context);
          return (
            <div key={tpl} className="tw:flex tw:items-start tw:gap-2">
              <RadioGroupItem
                id={`${id}-${tpl}`}
                value={tpl}
                disabled={!!problem || working}
                aria-describedby={problem ? `${id}-${tpl}-why` : workingId}
              />
              <div className="tw:flex tw:flex-col">
                <Label htmlFor={`${id}-${tpl}`} className="tw:whitespace-pre-line">
                  {t(`frt_${tpl}`)}
                </Label>
                <Reason id={`${id}-${tpl}-why`} text={problem ? t(problem) : undefined} />
              </div>
            </div>
          );
        })}
      </RadioGroup>
      <span className="tw:text-xs tw:text-muted-foreground">{t('frt_replaces')}</span>
      {error && (
        <span role="alert" className="tw:text-destructive">
          {error}
        </span>
      )}
      <div className="tw:flex tw:items-center tw:gap-2">
        <Button
          id={`${id}-cancel`}
          variant="outline"
          onClick={onClose}
          disabled={working}
          aria-describedby={workingId}
        >
          {t('files_cancel')}
        </Button>
        <span className="tw:flex-1" />
        {working && <Spinner className="tw:size-4" />}
        <Button
          id={`${id}-generate`}
          onClick={() => {
            generate();
          }}
          disabled={!!generateReason}
          aria-describedby={generateReason ? `${id}-generate-why` : undefined}
        >
          {t('frt_generate')}
        </Button>
      </div>
      <Reason id={`${id}-generate-why`} text={generateReason} />
    </div>
  );
}

/** PTXprint's \zvar variables (Peripherals): Name / Value, Add, Delete, rescan the front matter */
export function VariablesEditor({
  panel,
  id,
  frontMatterText,
}: {
  panel: PanelProps;
  id: string;
  /** The front matter as it is now (with unsaved edits); undefined when not read yet */
  frontMatterText?: string;
}) {
  const { t, busy, config } = panel;
  const edits = varEdits(panel.draft.extras);
  const rows = varRows(config.values, edits);
  const [newName, setNewName] = useState('');
  const [newValue, setNewValue] = useState('');
  const [emptyFor, setEmptyFor] = useState<string | undefined>(undefined);
  const [scanning, setScanning] = useState(false);
  const latest = useRef(panel);
  latest.current = panel;
  // one reason for every control while PTXprint runs
  const busyId = busy ? `${id}-busy` : undefined;
  const addProblem = addVarProblem(rows, newName, newValue);
  const rescanReason = (() => {
    if (scanning) return t('vars_scanning');
    if (frontMatterText === undefined) return t('files_reading');
    if (!frontMatterText.trim()) return t('vars_noFrontMatter');
    return undefined;
  })();

  const rescan = async () => {
    const forConfig = panel.config.name;
    setScanning(true);
    try {
      const res = await panel.engine('scanVars', { text: frontMatterText, vars: varMap(rows) });
      // the draft may have changed while the engine read the text; another layout's reply is dropped
      const p = latest.current;
      if (p.config.name !== forConfig) return;
      if (!res.ok) {
        p.feedback('error', res.error);
        return;
      }
      const added = isRecord(res.added) ? res.added : {};
      const addedVars = Object.fromEntries(
        Object.entries(added).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
      const names = Object.keys(addedVars);
      if (names.length) {
        p.setExtras('vars', withScannedVars(p.config.values, varEdits(p.draft.extras), addedVars));
        p.feedback('info', fill(t('vars_added'), { names: names.join(', ') }));
      } else p.feedback('info', t('vars_noneMissing'));
    } catch (e) {
      latest.current.feedback('error', String(e));
    } finally {
      setScanning(false);
    }
  };

  return (
    <div id={id} className="tw:flex tw:flex-col tw:gap-2">
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <span className="tw:font-semibold">{t('vars_title')}</span>
        <span className="tw:flex-1" />
        {scanning && <Spinner className="tw:size-4" />}
        <Button
          id={`${id}-rescan`}
          variant="outline"
          size="sm"
          title={t('vars_rescanTip')}
          disabled={busy || !!rescanReason}
          aria-describedby={busyId ?? (rescanReason ? `${id}-rescan-why` : undefined)}
          onClick={() => {
            rescan();
          }}
        >
          {t('vars_rescan')}
        </Button>
      </div>
      <Reason id={`${id}-busy`} text={busy ? t('files_busy') : undefined} />
      <Reason id={`${id}-rescan-why`} text={busy ? undefined : rescanReason} />
      {rows.length === 0 ? (
        <span className="tw:text-muted-foreground">{t('vars_none')}</span>
      ) : (
        <table className="tw:w-full tw:text-sm">
          <thead>
            <tr>
              <th className="tw:text-start tw:font-medium">{t('vars_name')}</th>
              <th className="tw:text-start tw:font-medium">{t('vars_value')}</th>
              <th aria-label={t('vars_delete')} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <td className="tw:pe-2 tw:font-mono tw:text-xs">
                  {row.name}
                  {row.changed && <span className="tw:ms-1">*</span>}
                </td>
                <td className="tw:pe-2">
                  <Input
                    id={`${id}-value-${row.name}`}
                    aria-label={fill(t('vars_valueOf'), { name: row.name })}
                    value={emptyFor === row.name ? '' : row.value}
                    disabled={busy}
                    aria-describedby={busyId}
                    onChange={(event) => {
                      const v = event.target.value;
                      if (!v.trim()) {
                        setEmptyFor(row.name);
                        return;
                      }
                      setEmptyFor(undefined);
                      panel.setExtras('vars', withVar(config.values, edits, row.name, v));
                    }}
                    onBlur={() => setEmptyFor(undefined)}
                  />
                  {emptyFor === row.name && (
                    <span role="alert" className="tw:text-xs">
                      {t('vars_emptyValue')}
                    </span>
                  )}
                </td>
                <td>
                  <Button
                    id={`${id}-delete-${row.name}`}
                    variant="outline"
                    size="sm"
                    title={t('vars_deleteTip')}
                    aria-label={fill(t('vars_deleteNamed'), { name: row.name })}
                    disabled={busy}
                    aria-describedby={busyId}
                    onClick={() => {
                      panel.setExtras('vars', withoutVar(config.values, edits, row.name));
                      panel.feedback('info', fill(t('vars_deleted'), { name: row.name }));
                    }}
                  >
                    {t('vars_delete')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="tw:flex tw:flex-wrap tw:items-end tw:gap-2">
        <div className="tw:flex tw:flex-col tw:gap-1">
          <Label htmlFor={`${id}-new-name`}>{t('vars_name')}</Label>
          <Input
            id={`${id}-new-name`}
            value={newName}
            disabled={busy}
            aria-describedby={busyId}
            onChange={(event) => setNewName(event.target.value)}
          />
        </div>
        <div className="tw:flex tw:flex-col tw:gap-1">
          <Label htmlFor={`${id}-new-value`}>{t('vars_value')}</Label>
          <Input
            id={`${id}-new-value`}
            value={newValue}
            disabled={busy}
            aria-describedby={busyId}
            onChange={(event) => setNewValue(event.target.value)}
          />
        </div>
        <Button
          id={`${id}-add`}
          title={t('vars_addTip')}
          disabled={busy || !!addProblem}
          aria-describedby={busyId ?? (addProblem ? `${id}-add-why` : undefined)}
          onClick={() => {
            const name = newName.trim();
            panel.setExtras('vars', withVar(config.values, edits, name, newValue));
            panel.feedback('info', fill(t('vars_addedOne'), { name }));
            setNewName('');
            setNewValue('');
          }}
        >
          {t('vars_add')}
        </Button>
      </div>
      <Reason
        id={`${id}-add-why`}
        text={!busy && addProblem ? fill(t(addProblem), { name: newName.trim() }) : undefined}
      />
    </div>
  );
}
