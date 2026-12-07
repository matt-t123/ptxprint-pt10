import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from 'platform-bible-react';
import { useState } from 'react';
import { scriptureReason } from '../../engine/transfer-model';
import useReturnFocus from './use-return-focus';

/** PTXprint's own links for downloading a Scripture text bundle */
export const DBL_URL = 'https://app.library.bible/content?licenseType=open';
export const OPEN_BIBLE_URL = 'https://open.bible/bibles/';

/**
 * PTXprint's Import scripture window: Install BSB (the Berean Standard Bible PTXprint bundles), or
 * a Scripture text bundle (.zip) from an online repository with a name for the new project. Import
 * waits, with the reason, until the file and a new name are typed. Mounted only while open.
 */
export function ImportScriptureDialog({
  t,
  existing,
  bsbInstalled,
  busy,
  error,
  onInstallBsb,
  onImport,
  onOpenLink,
  onStop,
  onCancel,
}: {
  t: (key: string) => string;
  /** Names of the projects that exist (a new project can't use one of them) */
  existing: readonly string[];
  bsbInstalled: boolean;
  busy: boolean;
  error?: string;
  onInstallBsb: () => void;
  onImport: (file: string, name: string) => void;
  onOpenLink: (url: string) => void;
  /** Stops an import that is running (it removes what it had made) */
  onStop: () => void;
  onCancel: () => void;
}) {
  useReturnFocus();
  const [file, setFile] = useState('');
  const [name, setName] = useState('');
  const reasonKey = scriptureReason(file, name, existing);
  let reason = reasonKey ? t(reasonKey) : undefined;
  if (busy) reason = t('scripture_working');
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent id="ptx-scripture-dialog" className="tw:sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('scripture_title')}</DialogTitle>
          <DialogDescription className="tw:sr-only">{t('scripture_description')}</DialogDescription>
        </DialogHeader>
        <div className="tw:flex tw:flex-col tw:gap-3 tw:text-sm">
          <div className="tw:flex tw:items-center tw:gap-2">
            <span title={t('scripture_bsb_tip')}>{t('scripture_bsb')}</span>
            <Button
              id="ptx-scripture-bsb"
              variant="outline"
              size="sm"
              disabled={busy || bsbInstalled}
              title={bsbInstalled ? t('scripture_bsbHave') : undefined}
              onClick={onInstallBsb}
            >
              {t('scripture_installBsb')}
            </Button>
          </div>
          <span className="tw:text-muted-foreground">{t('scripture_or')}</span>
          <div className="tw:flex tw:flex-col tw:gap-1">
            <b>{t('scripture_step1')}</b>
            <span>{t('scripture_step1_text')}</span>
            <span className="tw:flex tw:gap-3">
              <Button
                id="ptx-scripture-dbl"
                variant="link"
                size="sm"
                className="tw:h-auto tw:p-0"
                onClick={() => onOpenLink(DBL_URL)}
              >
                {t('scripture_dbl')}
              </Button>
              <Button
                id="ptx-scripture-openbible"
                variant="link"
                size="sm"
                className="tw:h-auto tw:p-0"
                onClick={() => onOpenLink(OPEN_BIBLE_URL)}
              >
                {t('scripture_openBible')}
              </Button>
            </span>
          </div>
          <div className="tw:flex tw:flex-col tw:gap-1">
            <b>{t('scripture_step2')}</b>
            <Label htmlFor="ptx-scripture-file" className="tw:font-normal">
              {t('scripture_file')}
            </Label>
            <Input
              id="ptx-scripture-file"
              autoComplete="off"
              title={t('scripture_file_tip')}
              disabled={busy}
              value={file}
              onChange={(event) => setFile(event.target.value)}
            />
          </div>
          <div className="tw:flex tw:flex-col tw:gap-1">
            <b>{t('scripture_step3')}</b>
            <Label htmlFor="ptx-scripture-name" className="tw:font-normal">
              {t('scripture_name')}
            </Label>
            <Input
              id="ptx-scripture-name"
              autoComplete="off"
              title={t('scripture_name_tip')}
              disabled={busy}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <span className="tw:text-xs tw:text-muted-foreground">{t('scripture_nameNote')}</span>
          </div>
          <p className="tw:text-xs tw:text-muted-foreground">{t('scripture_notInList')}</p>
          {error && (
            <p id="ptx-scripture-error" role="alert" className="tw:text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="tw:items-center">
          {reason && (
            <span id="ptx-scripture-why" className="tw:me-auto tw:text-xs tw:text-muted-foreground">
              {reason}
            </span>
          )}
          {busy ? (
            <Button id="ptx-scripture-stop" type="button" variant="outline" onClick={onStop}>
              {t('scripture_stop')}
            </Button>
          ) : (
            <Button id="ptx-scripture-cancel" type="button" variant="outline" onClick={onCancel}>
              {t('cancel')}
            </Button>
          )}
          <Button
            id="ptx-scripture-ok"
            type="button"
            disabled={!!reason}
            aria-describedby={reason ? 'ptx-scripture-why' : undefined}
            onClick={() => onImport(file.trim(), name.trim())}
          >
            {t('scripture_import')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
