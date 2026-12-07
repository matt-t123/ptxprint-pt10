import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from 'platform-bible-react';
import { useState } from 'react';
import {
  describeStoredPath,
  movePath,
  type PathCheck,
  splitPaths,
  withoutPath,
  withPath,
} from '../../engine/path-field-model';
import type { StoredFile } from '../../engine/resets-model';
import type { PathKind } from '../../engine/views-model';
import { ListEditor, type ListEditorStrings } from './list-editor.component';

export type PathStrings = {
  /** Under the box: what to type */
  hintFile: string;
  hintFolder: string;
  /** The button that checks and uses the typed path */
  use: string;
  /** The button that adds the typed PDF to a list */
  add: string;
  clear: string;
  checking: string;
  /** The list of files that come with PTXprint (or the project's modules) */
  files: string;
  filesPlaceholder: string;
  /** Where a stored path is: {path} is filled in */
  inProject: string;
  inProjects: string;
  withPtxprint: string;
  inOutput: string;
  none: string;
  list: ListEditorStrings;
};

/** What a path field needs from the dialog: the engine's checkPath, and files offered by name */
export type PathSupport = {
  check: (path: string, kind: PathKind) => Promise<PathCheck>;
  files: readonly StoredFile[];
  strings: PathStrings;
};

/** A stored path as the user reads it */
export function pathText(stored: string, strings: PathStrings): string {
  const d = describeStoredPath(stored);
  if (d.where === 'none') return strings.none;
  const template = {
    project: strings.inProject,
    projects: strings.inProjects,
    ptxprint: strings.withPtxprint,
    output: strings.inOutput,
    full: '{path}',
  }[d.where];
  return template.replaceAll('{path}', d.path);
}

/**
 * A file or folder PTXprint uses, by typed path (Paratext 10 offers extensions no file chooser):
 * the engine checks it and gives the form PTXprint stores it in. Files that come with PTXprint are
 * offered by name. A list of PDFs (`pdfs`) is kept in the order the user sets.
 */
export function PathField({
  id,
  value,
  kind,
  disabled,
  support,
  describedBy,
  onChange,
}: {
  id: string;
  /** As ptxprint.cfg stores it; one path per line for `pdfs` */
  value: string;
  kind: PathKind;
  disabled: boolean;
  support: PathSupport;
  describedBy?: string;
  onChange: (value: string) => void;
}) {
  const { strings } = support;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<string | undefined>(undefined);
  const list = kind === 'pdfs';
  const useLabel = list ? strings.add : strings.use;

  const use = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setReason(undefined);
    try {
      const checked = await support.check(text, list ? 'pdf' : kind);
      if (!checked.ok) setReason(checked.reason);
      else {
        onChange(list ? withPath(value, checked.stored) : checked.stored);
        setText('');
      }
    } catch (e) {
      setReason(String(e));
    } finally {
      setBusy(false);
    }
  };

  const typed = (
    <div className="tw:flex tw:flex-col tw:gap-1">
      <div className="tw:flex tw:items-center tw:gap-2">
        <Input
          id={id}
          value={text}
          placeholder={kind === 'folder' ? strings.hintFolder : strings.hintFile}
          onChange={(event) => {
            setText(event.target.value);
            setReason(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') use();
          }}
          disabled={disabled || busy}
          spellCheck={false}
          aria-describedby={[describedBy, reason ? `${id}-reason` : undefined]
            .filter(Boolean)
            .join(' ')}
          className="tw:flex-1"
        />
        <Button
          id={`${id}-use`}
          variant="outline"
          onClick={use}
          disabled={disabled || busy || !text.trim()}
        >
          {busy && <Spinner className="tw:size-4" />}
          {busy ? strings.checking : useLabel}
        </Button>
      </div>
      {reason && (
        <span id={`${id}-reason`} role="alert" className="tw:text-xs tw:text-destructive">
          {reason}
        </span>
      )}
    </div>
  );

  const files =
    support.files.length > 0 ? (
      <Select
        value=""
        onValueChange={(stored) => onChange(list ? withPath(value, stored) : stored)}
        disabled={disabled}
      >
        <SelectTrigger id={`${id}-files`} className="tw:w-full" aria-label={strings.files}>
          <SelectValue placeholder={strings.filesPlaceholder} />
        </SelectTrigger>
        <SelectContent>
          {[...support.files]
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
            .map((f) => (
              <SelectItem key={f.stored} value={f.stored}>
                {f.name}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    ) : undefined;

  if (list)
    return (
      <ListEditor
        id={`${id}-list`}
        items={splitPaths(value).map((p) => pathText(p, strings))}
        strings={strings.list}
        disabled={disabled}
        onRemove={(index) => onChange(withoutPath(value, index))}
        onMove={(index, by) => onChange(movePath(value, index, by))}
        adder={
          <>
            {typed}
            {files}
          </>
        }
      />
    );

  return (
    <div className="tw:flex tw:flex-col tw:gap-1">
      <div className="tw:flex tw:items-center tw:gap-2">
        <span id={`${id}-current`} className="tw:min-w-0 tw:flex-1 tw:break-all">
          {pathText(value, strings)}
        </span>
        {describeStoredPath(value).where !== 'none' && (
          <Button variant="ghost" size="sm" onClick={() => onChange('')} disabled={disabled}>
            {strings.clear}
          </Button>
        )}
      </div>
      {typed}
      {files}
    </div>
  );
}
