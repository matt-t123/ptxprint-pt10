import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  RadioGroup,
  RadioGroupItem,
} from 'platform-bible-react';
import { useState } from 'react';
import {
  COPY_MODES,
  type CopyMode,
  copyReason,
  type ProjectEntry,
} from '../../engine/transfer-model';
import useReturnFocus from './use-return-focus';

/**
 * PTXprint's Copy configuration to… window: one tick box per other project, what to do if the
 * configuration is already there, and whether each project keeps its own language-specific
 * variables. Copy waits, with the reason, until a project is ticked. Mounted only while open.
 */
export function CopyConfigDialog({
  t,
  targets,
  busy,
  error,
  onCopy,
  onCancel,
}: {
  t: (key: string) => string;
  /** The other projects a configuration may be copied to; undefined while they load */
  targets: ProjectEntry[] | undefined;
  busy: boolean;
  error?: string;
  onCopy: (projects: string[], mode: CopyMode, keepVariables: boolean) => void;
  onCancel: () => void;
}) {
  useReturnFocus();
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<CopyMode>('noReplace');
  const [keepVariables, setKeepVariables] = useState(true);
  const reasonKey = copyReason(selected);
  let reason = reasonKey ? t(reasonKey) : undefined;
  if (busy) reason = t('copyDlg_working');
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent id="ptx-copy-dialog" className="tw:sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('copyDlg_title')}</DialogTitle>
          <DialogDescription>{t('copyDlg_description')}</DialogDescription>
        </DialogHeader>
        <div
          id="ptx-copy-projects"
          className="tw:flex tw:max-h-60 tw:flex-col tw:gap-2 tw:overflow-auto"
        >
          {targets === undefined && (
            <p className="tw:text-muted-foreground">{t('copyDlg_loading')}</p>
          )}
          {targets?.length === 0 && <p className="tw:text-muted-foreground">{t('copyDlg_none')}</p>}
          {targets?.map((p) => (
            <span key={p.name} className="tw:inline-flex tw:items-center tw:gap-2 tw:text-sm">
              <Checkbox
                id={`ptx-copy-p-${p.name}`}
                checked={selected.includes(p.name)}
                disabled={busy}
                onCheckedChange={(v) =>
                  setSelected(
                    v === true ? [...selected, p.name] : selected.filter((n) => n !== p.name),
                  )
                }
              />
              <Label htmlFor={`ptx-copy-p-${p.name}`} className="tw:font-normal">
                {p.fullName && p.fullName !== p.name ? `${p.name} – ${p.fullName}` : p.name}
              </Label>
            </span>
          ))}
        </div>
        <fieldset className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-3">
          <legend className="tw:px-1 tw:text-sm tw:font-medium">{t('copyDlg_exists')}</legend>
          <RadioGroup
            value={mode}
            onValueChange={(v) => setMode(COPY_MODES.find((m) => m === v) ?? 'noReplace')}
            className="tw:gap-2"
          >
            {COPY_MODES.map((m) => (
              <span
                key={m}
                className="tw:inline-flex tw:items-center tw:gap-2 tw:text-sm"
                title={t(`copyDlg_${m}_tip`)}
              >
                <RadioGroupItem id={`ptx-copy-mode-${m}`} value={m} disabled={busy} />
                <Label htmlFor={`ptx-copy-mode-${m}`} className="tw:font-normal">
                  {t(`copyDlg_${m}`)}
                </Label>
              </span>
            ))}
          </RadioGroup>
        </fieldset>
        <span
          className="tw:inline-flex tw:items-center tw:gap-2 tw:text-sm"
          title={t('copyDlg_skipVars_tip')}
        >
          <Checkbox
            id="ptx-copy-skipvars"
            checked={keepVariables}
            disabled={busy}
            onCheckedChange={(v) => setKeepVariables(v === true)}
          />
          <Label htmlFor="ptx-copy-skipvars" className="tw:font-normal">
            {t('copyDlg_skipVars')}
          </Label>
        </span>
        {error && (
          <p id="ptx-copy-error" role="alert" className="tw:text-sm tw:text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="tw:items-center">
          {reason && (
            <span id="ptx-copy-why" className="tw:me-auto tw:text-xs tw:text-muted-foreground">
              {reason}
            </span>
          )}
          <Button
            id="ptx-copy-cancel"
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            {t('cancel')}
          </Button>
          <Button
            id="ptx-copy-ok"
            type="button"
            disabled={!!reason}
            aria-describedby={reason ? 'ptx-copy-why' : undefined}
            onClick={() => onCopy(selected, mode, keepVariables)}
          >
            {t('copyDlg_copy')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
