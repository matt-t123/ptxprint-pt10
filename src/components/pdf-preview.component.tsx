import { Button, Checkbox, Label } from 'platform-bible-react';
import { useEffect, useRef, useState } from 'react';
import { getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs';
import { type ContentsEntry, contentsEntries, type OutlineNode } from '../engine/contents-model';
import { shownPages } from '../engine/views-model';

// Web views run in a sandboxed iframe whose CSP is `worker-src 'none'`, so pdf.js cannot start a
// worker. Handing it the worker's message handler makes it run the "fake worker" on this thread
// instead of loading anything.
Object.assign(globalThis, { pdfjsWorker });

/** The PDF's bookmarks with the page of each (pdf.js gives a destination, not a page number) */
async function readOutline(doc: PDFDocumentProxy): Promise<OutlineNode[]> {
  const read = async (
    items: Awaited<ReturnType<PDFDocumentProxy['getOutline']>>,
  ): Promise<OutlineNode[]> =>
    Promise.all(
      (items ?? []).map(async (item) => {
        let page: number | undefined;
        try {
          const dest =
            typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
          const target = dest?.[0];
          if (target && typeof target === 'object') page = (await doc.getPageIndex(target)) + 1;
          else if (typeof target === 'number') page = target + 1;
        } catch {
          page = undefined;
        }
        return { title: item.title, page, items: await read(item.items) };
      }),
    );
  return read(await doc.getOutline());
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export type PdfPreviewStrings = {
  loading: string;
  failed: string;
  /** "Page {page}", the accessible name of a page */
  page: string;
  /** The Contents list's heading, its empty line, and the two page-fixing boxes (drawn, not used) */
  contents: string;
  contentsNone: string;
  adjustments: string;
  paragraphBoxes: string;
  notInCycle: string;
};

type PdfPreviewProps = {
  pdfBase64: string;
  /** The page to show (in Book view, any page of the spread), 1-based */
  page: number;
  /** Facing pages: page 1 alone, then 2-3, 4-5 … */
  bookView: boolean;
  /** Percent: 100 draws a PDF point as one CSS pixel */
  zoom: number;
  strings: PdfPreviewStrings;
  /** The PDF's page count, once pdf.js has read it */
  onPageCount?: (count: number) => void;
  /** Called when pdf.js cannot show the PDF, so the dialog can offer the system viewer instead */
  onFailed?: (message: string) => void;
  /** A Contents entry was clicked: go to its page */
  onJump: (page: number) => void;
};

/** Shows one page of a PDF, or a spread, on canvases using pdf.js (PTXprint's preview) */
export function PdfPreview({
  pdfBase64,
  page,
  bookView,
  zoom,
  strings,
  onPageCount,
  onFailed,
  onJump,
}: PdfPreviewProps) {
  // eslint-disable-next-line no-null/no-null
  const pagesRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [contents, setContents] = useState<ContentsEntry[]>([]);
  const onFailedRef = useRef(onFailed);
  onFailedRef.current = onFailed;
  const onPageCountRef = useRef(onPageCount);
  onPageCountRef.current = onPageCount;

  // Read the PDF
  useEffect(() => {
    let isCurrent = true;
    setDoc(undefined);
    setError(undefined);
    setContents([]);
    pagesRef.current?.replaceChildren();
    const task = getDocument({
      data: base64ToBytes(pdfBase64),
      // The iframe CSP forbids eval; pdf.js then uses its slower but safe font path code
      isEvalSupported: false,
    });
    (async () => {
      try {
        const loaded = await task.promise;
        if (!isCurrent) return;
        setDoc(loaded);
        onPageCountRef.current?.(loaded.numPages);
        // The bookmarks are the Contents list; a PDF without them just has none
        const nodes = await readOutline(loaded).catch(() => []);
        if (isCurrent) setContents(contentsEntries(nodes, loaded.numPages));
      } catch (e) {
        if (!isCurrent) return;
        const message = e instanceof Error ? e.message : String(e);
        setError(message);
        onFailedRef.current?.(message);
      }
    })();
    return () => {
      isCurrent = false;
      task.destroy().catch(() => {});
    };
  }, [pdfBase64]);

  // Draw the page or spread: off screen first, then swapped in, so the old page stays until then
  useEffect(() => {
    const container = pagesRef.current;
    if (!doc || !container) return undefined;
    let isCurrent = true;
    const tasks: RenderTask[] = [];
    const draw = async () => {
      const outputScale = window.devicePixelRatio || 1;
      const pages = await Promise.all(
        shownPages(page, doc.numPages, bookView).map((pageNumber) => doc.getPage(pageNumber)),
      );
      if (!isCurrent) return;
      const canvases = pages.map((pdfPage) => {
        const viewport = pdfPage.getViewport({ scale: (zoom / 100) * outputScale });
        const canvas = document.createElement('canvas');
        canvas.className = 'ptx-pdf-page';
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / outputScale)}px`;
        canvas.style.height = `${Math.floor(viewport.height / outputScale)}px`;
        canvas.setAttribute('role', 'img');
        canvas.setAttribute(
          'aria-label',
          strings.page.replace('{page}', String(pdfPage.pageNumber)),
        );
        const context = canvas.getContext('2d');
        if (!context) throw new Error('This window cannot draw on a canvas');
        tasks.push(pdfPage.render({ canvasContext: context, viewport }));
        return canvas;
      });
      await Promise.all(tasks.map((task) => task.promise));
      if (isCurrent) container.replaceChildren(...canvases);
    };
    draw().catch((e) => {
      if (!isCurrent || (e instanceof Error && e.name === 'RenderingCancelledException')) return;
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      onFailedRef.current?.(message);
    });
    return () => {
      isCurrent = false;
      tasks.forEach((task) => task.cancel());
    };
  }, [doc, page, bookView, zoom, strings.page]);

  return (
    <div className="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col">
      {error && (
        <p className="tw:m-2 tw:rounded-md tw:border tw:border-destructive tw:p-2 tw:text-sm tw:text-destructive">
          {strings.failed} ({error})
        </p>
      )}
      {!error && !doc && (
        <p className="tw:p-4 tw:text-sm tw:text-muted-foreground">{strings.loading}</p>
      )}
      <div className="tw:flex tw:min-h-0 tw:flex-1">
        <nav
          id="ptx-pdf-contents"
          aria-label={strings.contents}
          className="tw:flex tw:w-40 tw:shrink-0 tw:flex-col tw:gap-0.5 tw:overflow-auto tw:border-e tw:p-2"
        >
          <span className="tw:text-xs tw:text-muted-foreground">{strings.contents}</span>
          {contents.length === 0 && doc && (
            <span className="tw:text-xs tw:text-muted-foreground">{strings.contentsNone}</span>
          )}
          {contents.map((entry, index) => (
            <Button
              // Bookmarks have no ids and never reorder
              // eslint-disable-next-line react/no-array-index-key
              key={`${index}-${entry.page}`}
              variant="ghost"
              size="sm"
              className={`tw:h-7 tw:justify-start ${entry.depth > 0 ? 'tw:ps-4' : ''}`}
              data-page={entry.page}
              onClick={() => onJump(entry.page)}
            >
              {entry.title}
            </Button>
          ))}
          <div className="tw:mt-3 tw:flex tw:flex-col tw:gap-2" title={strings.notInCycle}>
            <span className="tw:flex tw:items-center tw:gap-2">
              <Checkbox id="ptx-pdf-adjustments" checked={false} disabled />
              <Label htmlFor="ptx-pdf-adjustments" className="tw:font-normal">
                {strings.adjustments}
              </Label>
            </span>
            <span className="tw:flex tw:items-center tw:gap-2">
              <Checkbox id="ptx-pdf-boxes" checked={false} disabled />
              <Label htmlFor="ptx-pdf-boxes" className="tw:font-normal">
                {strings.paragraphBoxes}
              </Label>
            </span>
          </div>
        </nav>
        <div className="tw:min-h-0 tw:min-w-0 tw:flex-1 tw:overflow-auto tw:bg-muted tw:p-3">
          <div ref={pagesRef} className="ptx-pdf-spread" />
        </div>
      </div>
    </div>
  );
}
