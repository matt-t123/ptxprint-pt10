import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  Printer,
  Save,
} from 'lucide-react';
import { Button, Checkbox, Input, Label } from 'platform-bible-react';
import { type ReactNode, useEffect, useState } from 'react';
import { clampZoom, lastPage, nextPage, previousPage, spreadStart } from '../engine/views-model';

export type PdfToolbarStrings = {
  first: string;
  previous: string;
  next: string;
  last: string;
  pageNumber: string;
  pageInput: string;
  /** "Pages: {count}": the number of pages; the current one is in the page box */
  position: string;
  zoom: string;
  bookView: string;
  bookViewTooltip: string;
  update: string;
  updateTooltip: string;
  /** The four icon buttons: PTXprint's own names and tooltips */
  openPdf: string;
  openPdfTooltip: string;
  openFolder: string;
  openFolderTooltip: string;
  saveCopy: string;
  saveCopyTooltip: string;
  print: string;
  printTooltip: string;
};

/** One of the file buttons: what it does, and whether it can (with the reason's id when not) */
export type ToolbarFileButton = { onClick: () => void; enabled: boolean };

/** PTXprint's preview tools: pages, zoom, Book view, Update PDF, and Open / folder / copy / print */
export function PdfToolbar({
  page,
  pageCount,
  bookView,
  zoom,
  onPage,
  onZoom,
  onBookView,
  onUpdate,
  canUpdate,
  updateReason,
  files,
  fileReasonId,
  strings,
}: {
  page: number;
  pageCount: number;
  bookView: boolean;
  zoom: number;
  onPage: (page: number) => void;
  onZoom: (zoom: number) => void;
  onBookView: (bookView: boolean) => void;
  onUpdate: () => void;
  canUpdate: boolean;
  /** Why Update PDF is disabled (shown beside it), e.g. while PTXprint is running */
  updateReason?: string;
  /** The file buttons, as the footer's (the same reasons when off) */
  files: {
    openPdf: ToolbarFileButton;
    openFolder: ToolbarFileButton;
    saveCopy: ToolbarFileButton;
    print: ToolbarFileButton;
  };
  /** The element that says why the file buttons are off */
  fileReasonId?: string;
  strings: PdfToolbarStrings;
}) {
  const [zoomText, setZoomText] = useState(String(zoom));
  useEffect(() => setZoomText(String(zoom)), [zoom]);
  const start = spreadStart(page, pageCount, bookView);
  const last = lastPage(pageCount, bookView);
  const iconButton = (
    id: string,
    label: string,
    icon: ReactNode,
    target: number,
    disabled: boolean,
  ) => (
    <Button
      id={id}
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onPage(target)}
    >
      {icon}
    </Button>
  );
  const fileButton = (
    id: string,
    label: string,
    tooltip: string,
    icon: ReactNode,
    button: ToolbarFileButton,
  ) => (
    <Button
      id={id}
      variant="ghost"
      size="icon"
      aria-label={label}
      title={tooltip}
      onClick={button.onClick}
      disabled={!button.enabled}
      aria-describedby={!button.enabled ? fileReasonId : undefined}
    >
      {icon}
    </Button>
  );
  return (
    <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-x-2 tw:gap-y-1 tw:border-b tw:p-2">
      {iconButton('ptx-pdf-first', strings.first, <ChevronFirst />, 1, start <= 1)}
      {iconButton(
        'ptx-pdf-prev',
        strings.previous,
        <ChevronLeft />,
        previousPage(page, pageCount, bookView),
        start <= 1,
      )}
      <Input
        id="ptx-pdf-page"
        type="number"
        min={1}
        max={Math.max(1, pageCount)}
        value={start || ''}
        aria-label={strings.pageNumber}
        title={strings.pageInput}
        onChange={(event) => {
          const typed = Number(event.target.value);
          if (Number.isInteger(typed) && typed >= 1) onPage(Math.min(typed, pageCount));
        }}
        className="tw:w-16"
      />
      {iconButton(
        'ptx-pdf-next',
        strings.next,
        <ChevronRight />,
        nextPage(page, pageCount, bookView),
        start >= last,
      )}
      {iconButton('ptx-pdf-last', strings.last, <ChevronLast />, last, start >= last)}
      <span id="ptx-pdf-position" className="tw:whitespace-nowrap">
        {strings.position.replace('{count}', String(pageCount))}
      </span>
      <span className="tw:flex tw:items-center tw:gap-1" title={strings.zoom}>
        <Label htmlFor="ptx-pdf-zoom">{strings.zoom}</Label>
        <Input
          id="ptx-pdf-zoom"
          type="number"
          min={50}
          max={200}
          step={10}
          // Typed text is kept until it is a zoom in range ("1" on the way to "150")
          value={zoomText}
          onChange={(event) => {
            setZoomText(event.target.value);
            const typed = Number(event.target.value);
            if (typed >= 50 && typed <= 200) onZoom(clampZoom(typed));
          }}
          onBlur={() => setZoomText(String(zoom))}
          className="tw:w-20"
        />
        %
      </span>
      <span className="tw:flex tw:items-center tw:gap-2" title={strings.bookViewTooltip}>
        <Checkbox
          id="ptx-pdf-bookview"
          checked={bookView}
          onCheckedChange={(checked) => onBookView(checked === true)}
        />
        <Label htmlFor="ptx-pdf-bookview">{strings.bookView}</Label>
      </span>
      <span className="tw:flex-1" />
      {!canUpdate && updateReason && (
        <span id="ptx-update-reason" className="tw:text-muted-foreground">
          {updateReason}
        </span>
      )}
      <Button
        id="ptx-update-pdf"
        variant="outline"
        size="sm"
        title={strings.updateTooltip}
        onClick={onUpdate}
        disabled={!canUpdate}
        aria-describedby={!canUpdate && updateReason ? 'ptx-update-reason' : undefined}
      >
        {strings.update}
      </Button>
      {fileButton(
        'ptx-open-pdf',
        strings.openPdf,
        strings.openPdfTooltip,
        <ExternalLink />,
        files.openPdf,
      )}
      {fileButton(
        'ptx-tool-open-folder',
        strings.openFolder,
        strings.openFolderTooltip,
        <FolderOpen />,
        files.openFolder,
      )}
      {fileButton(
        'ptx-tool-save-copy',
        strings.saveCopy,
        strings.saveCopyTooltip,
        <Save />,
        files.saveCopy,
      )}
      {fileButton('ptx-tool-print', strings.print, strings.printTooltip, <Printer />, files.print)}
    </div>
  );
}
