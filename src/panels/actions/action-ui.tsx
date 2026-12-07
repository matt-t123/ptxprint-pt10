import type { PtxConfigInfo } from 'ptxprint-pt10';
import { Button, Spinner } from 'platform-bible-react';
import { type ReactNode, useRef, useState } from 'react';
import viewsFile from '../../ptxprint-views.json';
import {
  changesToSend,
  type ConfigDraft,
  settingsByKey,
  toViewsSchema,
  type ViewSetting,
} from '../../engine/views-model';
import { draftRequest } from './actions-model';

/** PTXprint's settings by ptxprint.cfg key, for actions that set them as unsaved changes */
export const SETTINGS_BY_KEY: Map<string, ViewSetting> = settingsByKey(toViewsSchema(viewsFile));

export function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

/** The configuration and its unsaved changes, as Create PDF sends them */
export function requestFields(config: PtxConfigInfo, draft: ConfigDraft): Record<string, unknown> {
  return draftRequest({
    config: config.name,
    settings: changesToSend(draft.changes ?? {}, config.locked),
    fontFamily: draft.fontFamily,
    extras: draft.extras,
  });
}

/**
 * A panel's actions: which one is running here, and `run`, which tells the dialog (it waits
 * meanwhile, as for a run) and reports an error thrown
 */
export function useAction(
  setWorking: ((action: string | undefined) => void) | undefined,
  onError: (error: unknown) => void,
) {
  const [running, setRunning] = useState<string | undefined>(undefined);
  // A second click before the first has re-rendered the button must not start another run
  const started = useRef(false);
  const run = async (which: string, label: string, work: () => Promise<void>) => {
    if (started.current) return;
    started.current = true;
    setRunning(which);
    setWorking?.(label);
    try {
      await work();
    } catch (e) {
      onError(e);
    } finally {
      started.current = false;
      setRunning(undefined);
      setWorking?.(undefined);
    }
  };
  return { running, run };
}

/**
 * A button with PTXprint's tooltip; when it can't be used, the reason shows beside it. A spinner
 * while its action runs.
 */
export function ActionButton({
  id,
  label,
  tip,
  reason,
  running = false,
  variant = 'outline',
  onClick,
}: {
  id: string;
  label: string;
  tip?: string;
  /** Why it is disabled (shown beside it); undefined when it can be used */
  reason?: string;
  running?: boolean;
  variant?: 'outline' | 'default' | 'destructive';
  onClick: () => void;
}) {
  const shownReason = running ? undefined : reason;
  return (
    <span className="tw:inline-flex tw:flex-wrap tw:items-center tw:gap-2">
      <Button
        id={id}
        variant={variant}
        size="sm"
        title={tip}
        disabled={!!reason || running}
        aria-describedby={shownReason ? `${id}-reason` : undefined}
        onClick={onClick}
      >
        {running && <Spinner className="tw:size-4" />}
        {label}
      </Button>
      {shownReason && (
        <span id={`${id}-reason`} className="tw:text-sm tw:text-muted-foreground">
          {shownReason}
        </span>
      )}
    </span>
  );
}

/**
 * The options of an action, in place (no separate window): a title, the options, an error if the
 * action failed, then Cancel on the left and the action's own verb on the right
 */
export function ActionForm({
  id,
  title,
  error,
  cancelLabel,
  confirmLabel,
  running,
  reason,
  onCancel,
  onConfirm,
  children,
}: {
  id: string;
  title: string;
  error?: string;
  cancelLabel: string;
  confirmLabel: string;
  running: boolean;
  /** Why the action can't be done yet (shown beside its button) */
  reason?: string;
  onCancel: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-2"
    >
      <span id={`${id}-title`} className="tw:font-medium">
        {title}
      </span>
      {children}
      {error && (
        <span role="alert" className="tw:text-destructive">
          {error}
        </span>
      )}
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <Button
          id={`${id}-cancel`}
          variant="outline"
          size="sm"
          onClick={onCancel}
          disabled={running}
        >
          {cancelLabel}
        </Button>
        <span className="tw:flex-1" />
        <ActionButton
          id={`${id}-confirm`}
          label={confirmLabel}
          variant="default"
          reason={reason}
          running={running}
          onClick={onConfirm}
        />
      </div>
    </section>
  );
}
