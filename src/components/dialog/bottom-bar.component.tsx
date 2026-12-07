import type { ReactNode } from 'react';
import { Button, Checkbox, Label, Spinner } from 'platform-bible-react';

/**
 * The bar under the settings: Search for settings, Quick run, and Save at the right with what it
 * would do.
 */
export function BottomBar({
  search,
  quickRun,
  onQuickRun,
  quickRunLabel,
  quickRunTooltip,
  quickRunNote,
  quickRunDisabled,
  saveLabel,
  saveTooltip,
  saveState,
  canSave,
  isSaving,
  onSave,
}: {
  /** The Search for settings box */
  search?: ReactNode;
  quickRun: boolean;
  onQuickRun: (on: boolean) => void;
  quickRunLabel: string;
  quickRunTooltip: string;
  /**
   * Shown beside the box while it is ticked: it stays ticked for every later PDF until it is
   * cleared
   */
  quickRunNote: string;
  quickRunDisabled?: boolean;
  saveLabel: string;
  saveTooltip: string;
  saveState?: string;
  canSave: boolean;
  isSaving: boolean;
  onSave: () => void;
}) {
  return (
    <div
      id="ptx-bottom-bar"
      className="tw:flex tw:shrink-0 tw:flex-wrap tw:items-center tw:gap-3 tw:border-t tw:p-2"
    >
      {search}
      <span className="tw:inline-flex tw:items-center tw:gap-2" title={quickRunTooltip}>
        <Checkbox
          id="ptx-quick-run"
          checked={quickRun}
          onCheckedChange={(checked) => onQuickRun(checked === true)}
          disabled={quickRunDisabled}
        />
        <Label htmlFor="ptx-quick-run" className="tw:font-normal">
          {quickRunLabel}
        </Label>
        {quickRun && (
          <span id="ptx-quick-run-note" className="tw:text-xs tw:text-muted-foreground">
            {quickRunNote}
          </span>
        )}
      </span>
      <span className="tw:ms-auto tw:flex tw:items-center tw:gap-2">
        <span id="ptx-save-state" className="tw:text-muted-foreground">
          {saveState}
        </span>
        <Button
          id="ptx-save"
          variant="outline"
          onClick={onSave}
          disabled={!canSave}
          title={saveTooltip}
        >
          {isSaving && <Spinner className="tw:size-4" />}
          {saveLabel}
        </Button>
      </span>
    </div>
  );
}
