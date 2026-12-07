import { Button } from 'platform-bible-react';
import type { ReactNode } from 'react';

/**
 * The footer, top to bottom: what was done with the PDF (the `afterPdf` slot: Created line, Open
 * PDF, Open folder, Save a copy, Print), then Give feedback at the left and Create PDF / Update PDF
 * at the right. The design's Cancel / Close button sits next to Give feedback: Paratext 10 gives an
 * extension no way to close its own window, so the window's × and a hint stand in.
 */
export function ExportFooter({
  afterPdf,
  feedbackLabel,
  feedbackTooltip,
  onFeedback,
  closeHint,
  reason,
  mainLabel,
  mainTooltip,
  mainDisabled,
  onMain,
}: {
  afterPdf: ReactNode;
  feedbackLabel: string;
  feedbackTooltip: string;
  onFeedback: () => void;
  closeHint: string;
  /** Why Create PDF is disabled, if it is */
  reason?: string;
  mainLabel: string;
  mainTooltip: string;
  mainDisabled: boolean;
  onMain: () => void;
}) {
  return (
    <footer className="tw:flex tw:shrink-0 tw:flex-col tw:border-t">
      {afterPdf}
      <div
        id="ptx-footer-main"
        className="tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:px-4 tw:py-2"
      >
        <Button id="ptx-feedback" variant="ghost" onClick={onFeedback} title={feedbackTooltip}>
          {feedbackLabel}
        </Button>
        <span id="ptx-close-hint" className="tw:text-muted-foreground">
          {closeHint}
        </span>
        <span className="tw:flex-1" />
        {reason && (
          <span id="ptx-typeset-reason" className="tw:text-muted-foreground">
            {reason}
          </span>
        )}
        <Button
          id="ptx-create-pdf"
          onClick={onMain}
          disabled={mainDisabled}
          title={mainTooltip}
          aria-describedby={reason ? 'ptx-typeset-reason' : undefined}
        >
          {mainLabel}
        </Button>
      </div>
    </footer>
  );
}
