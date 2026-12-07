import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from 'platform-bible-react';
import useReturnFocus from './use-return-focus';

/**
 * The question asked before anything is written into another project (or to a folder): it names
 * what will be written and where, and its buttons name the action, never "OK".
 */
export function ConfirmWriteDialog({
  title,
  lines,
  confirmLabel,
  cancelLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  lines: string[];
  confirmLabel: string;
  cancelLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useReturnFocus();
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent id="ptx-confirm-write" className="tw:sm:max-w-lg">
        <DialogHeader>
          <DialogTitle id="ptx-confirm-write-title">{title}</DialogTitle>
          <DialogDescription id="ptx-confirm-write-text" className="tw:whitespace-pre-wrap">
            {lines.join('\n')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            id="ptx-confirm-write-cancel"
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </Button>
          <Button id="ptx-confirm-write-go" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
