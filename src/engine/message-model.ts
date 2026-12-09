/**
 * Which message a failed PDF gets and where it shows (the design's "what is wrong, how to fix it"),
 * and the callers check's text. No PAPI imports, so it can be unit-tested under plain Node.
 */
import type { PtxFailure } from 'ptxprint-pt10';

/** The bridge's refusal when a run has no books (the dialog says it in the design's words) */
export const NO_BOOKS_ERROR = 'No books were chosen to typeset.';

/** Paratext 9's CallerChecker.InvalidCallersToString: the characters a caller may not use */
export const INVALID_CALLERS_TEXT = ' ~ ^ \\ { }';

export type FailureView =
  /** Nothing to say (the run was stopped) */
  | { where: 'none' }
  /** The status line: "No books to print." with its fix, or the bridge's own plain sentence */
  | { where: 'status'; message: 'noBooks' }
  | { where: 'status'; message: 'raw'; raw: string }
  /**
   * An alert: "Failed to create: <pdf name>" with the generated-USFM text or the bridge's sentence,
   * or "Invalid book list or reference" with the fix
   */
  | { where: 'alert'; title: 'failed'; body: 'usfm' | 'raw'; raw: string; pdfName: string }
  | { where: 'alert'; title: 'range'; body: 'range'; raw: string };

/** PTXprint's name for the PDF a run makes (before the bridge says it): project, configuration, books */
export function workPdfName(project: string, config: string, books: readonly string[]): string {
  const part = books.length > 1 ? `${books[0]}-${books[books.length - 1]}` : (books[0] ?? '');
  return `${project}_${config}_${part}_ptxp.pdf`;
}

/**
 * The view of a failed run. `typedList` says the run was asked for a typed list of passages, so an
 * "input" failure is that list; `pdfName` is the fallback when the bridge did not name the PDF.
 */
export function failureView(
  failure: Pick<PtxFailure, 'error' | 'kind' | 'cancelled' | 'pdfName'>,
  context: { typedList: boolean; pdfName: string },
): FailureView {
  if (failure.cancelled) return { where: 'none' };
  const raw = failure.error;
  if (failure.kind === 'input') {
    if (raw === NO_BOOKS_ERROR) return { where: 'status', message: 'noBooks' };
    if (context.typedList) return { where: 'alert', title: 'range', body: 'range', raw };
    return { where: 'status', message: 'raw', raw };
  }
  // A font problem says what to install or choose, and where, in its own sentence
  if (failure.kind === 'font') return { where: 'status', message: 'raw', raw };
  const pdfName = failure.pdfName || context.pdfName;
  if (failure.kind === 'usfm') return { where: 'alert', title: 'failed', body: 'usfm', raw, pdfName };
  return { where: 'alert', title: 'failed', body: 'raw', raw, pdfName };
}

/**
 * What Create PDF / Update PDF does when clicked: while a PDF is being made it says "Printing busy";
 * unsupported callers (Paratext 9's check) stop it with their message; no books or no font says so; else it runs
 */
export function mainClick(state: {
  isRunning: boolean;
  callersBad: boolean;
  noBooks: boolean;
  /** No body font is set yet: it says so (after the callers and books checks, as the design does) */
  noFont?: boolean;
}): 'busy' | 'callers' | 'noBooks' | 'noFont' | 'run' {
  if (state.isRunning) return 'busy';
  if (state.callersBad) return 'callers';
  if (state.noBooks) return 'noBooks';
  if (state.noFont) return 'noFont';
  return 'run';
}

/** What the callers check found: the alert's characters are always the full list, as Paratext 9's */
export function callersProblem(result: { ok: boolean; bad?: unknown }): boolean {
  return result.ok && result.bad === true;
}
