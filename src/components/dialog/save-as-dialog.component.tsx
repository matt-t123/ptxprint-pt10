import {
  Button,
  Checkbox,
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
import { saveAsReason } from '../../engine/config-menu-model';
import useReturnFocus from './use-return-focus';

/**
 * PTXprint's Save current configuration as… window: a name (PTXprint's rule), Replace it if it
 * already exists, Cancel and Save. Save waits, with the reason, until the name can be used. Mounted
 * only while open.
 */
export function SaveAsDialog({
  t,
  onSave,
  onCancel,
}: {
  t: (key: string) => string;
  onSave: (name: string, replace: boolean) => void;
  onCancel: () => void;
}) {
  useReturnFocus();
  const [name, setName] = useState('');
  const [replace, setReplace] = useState(false);
  const reasonKey = saveAsReason(name);
  const reason = reasonKey ? t(reasonKey) : undefined;
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent id="ptx-saveas-dialog" className="tw:sm:max-w-md">
        <form
          className="tw:flex tw:flex-col tw:gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason) onSave(name.trim(), replace);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('saveAs_title')}</DialogTitle>
            <DialogDescription className="tw:sr-only">{t('saveAs_description')}</DialogDescription>
          </DialogHeader>
          <div className="tw:flex tw:flex-col tw:gap-2">
            <Label htmlFor="ptx-saveas-name" title={t('configName_tooltip')}>
              {t('saveAs_name')}
            </Label>
            <Input
              id="ptx-saveas-name"
              autoComplete="off"
              autoFocus
              title={t('configName_tooltip')}
              aria-describedby="ptx-saveas-note"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <p id="ptx-saveas-note" className="tw:text-xs tw:text-muted-foreground">
              {t('saveAs_note')}
            </p>
          </div>
          <span
            className="tw:inline-flex tw:items-center tw:gap-2 tw:text-sm"
            title={t('saveAs_replaceTooltip')}
          >
            <Checkbox
              id="ptx-saveas-replace"
              checked={replace}
              onCheckedChange={(value) => setReplace(value === true)}
            />
            <Label htmlFor="ptx-saveas-replace" className="tw:font-normal">
              {t('saveAs_replace')}
            </Label>
          </span>
          <DialogFooter className="tw:items-center">
            {reason && (
              <span id="ptx-saveas-why" className="tw:me-auto tw:text-xs tw:text-muted-foreground">
                {reason}
              </span>
            )}
            <Button id="ptx-saveas-cancel" type="button" variant="outline" onClick={onCancel}>
              {t('cancel')}
            </Button>
            <Button
              id="ptx-saveas-ok"
              type="button"
              disabled={!!reason}
              onClick={() => !reason && onSave(name.trim(), replace)}
              aria-describedby={reason ? 'ptx-saveas-why' : undefined}
            >
              {t('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
