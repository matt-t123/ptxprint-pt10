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
import { MAX_PASSWORD_LENGTH, type LockMode } from '../../engine/lock-model';
import useReturnFocus from './use-return-focus';

/**
 * PTXprint's Lock/unlock configuration window: a masked password box (16 characters at most),
 * Cancel and Lock or Unlock. Mounted only while open. The password lives in this component's state
 * only: it is cleared the moment it is handed on or the window closes, and is never logged.
 */
export function LockDialog({
  mode,
  t,
  onSubmit,
  onCancel,
}: {
  mode: LockMode;
  t: (key: string) => string;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}) {
  useReturnFocus();
  const [password, setPassword] = useState('');
  const hand = () => {
    const typed = password;
    setPassword('');
    onSubmit(typed);
  };
  const cancel = () => {
    setPassword('');
    onCancel();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent id="ptx-lock-dialog" className="tw:sm:max-w-sm">
        <form
          className="tw:flex tw:flex-col tw:gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            hand();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('lock_title')}</DialogTitle>
            <DialogDescription className="tw:sr-only">
              {t(mode === 'lock' ? 'lock_descriptionLock' : 'lock_descriptionUnlock')}
            </DialogDescription>
          </DialogHeader>
          <div className="tw:flex tw:flex-col tw:gap-2">
            <Label htmlFor="ptx-lock-password" title={t('lock_tooltip')}>
              {t('lock_label')}
            </Label>
            <Input
              id="ptx-lock-password"
              type="password"
              maxLength={MAX_PASSWORD_LENGTH}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              title={t('lock_tooltip')}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button id="ptx-lock-cancel" type="button" variant="outline" onClick={cancel}>
              {t('cancel')}
            </Button>
            <Button id="ptx-lock-ok" type="button" onClick={hand}>
              {t(mode === 'lock' ? 'lock_confirm' : 'unlock_confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
