import { Button, Spinner } from 'platform-bible-react';
import type { ReactNode } from 'react';

/**
 * A question asked in place (no separate window): the message, then Cancel on the left and the
 * action's own verb on the right. While the action runs both are disabled; an error shows under
 * it.
 */
export function InlineConfirm({
  id,
  message,
  cancelLabel,
  confirmLabel,
  onCancel,
  onConfirm,
  busy = false,
  destructive = false,
  error,
}: {
  id: string;
  message: ReactNode;
  cancelLabel: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
  destructive?: boolean;
  error?: string;
}) {
  return (
    <div
      id={id}
      role="alertdialog"
      aria-labelledby={`${id}-message`}
      className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-2"
    >
      <span id={`${id}-message`}>{message}</span>
      {error && (
        <span role="alert" className="tw:text-destructive">
          {error}
        </span>
      )}
      <div className="tw:flex tw:items-center tw:gap-2">
        <Button id={`${id}-cancel`} variant="outline" onClick={onCancel} disabled={busy}>
          {cancelLabel}
        </Button>
        <span className="tw:flex-1" />
        {busy && <Spinner className="tw:size-4" />}
        <Button
          id={`${id}-confirm`}
          variant={destructive ? 'destructive' : 'default'}
          onClick={onConfirm}
          disabled={busy}
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
