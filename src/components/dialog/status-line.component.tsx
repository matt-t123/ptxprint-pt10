import { CircleAlert, Info } from 'lucide-react';
import { Alert, AlertDescription, Button } from 'platform-bible-react';

export type StatusMessage = { tone: 'info' | 'warn' | 'error'; text: string; detail?: string };

/** The latest message of the settings side (the newest replaces the old), with Dismiss */
export function StatusLine({
  status,
  dismissLabel,
  onDismiss,
}: {
  status: StatusMessage | undefined;
  dismissLabel: string;
  onDismiss: () => void;
}) {
  if (!status) return undefined;
  const Icon = status.tone === 'info' ? Info : CircleAlert;
  return (
    <Alert
      id="ptx-status"
      role={status.tone === 'info' ? 'status' : 'alert'}
      variant={status.tone === 'error' ? 'destructive' : 'default'}
      className="tw:w-auto tw:grid-cols-[auto_1fr_auto] tw:items-center"
    >
      <Icon />
      <AlertDescription className="tw:col-start-2">
        <b>{status.text}</b>
        {status.detail ? ` ${status.detail}` : ''}
      </AlertDescription>
      <Button
        id="ptx-status-dismiss"
        variant="ghost"
        size="sm"
        className="tw:col-start-3"
        onClick={onDismiss}
      >
        {dismissLabel}
      </Button>
    </Alert>
  );
}
