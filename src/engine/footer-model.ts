/**
 * The footer after a PDF is made: "Created <file name>", then Open PDF, Open folder, Save a copy…
 * and Print…, and the main button (Create PDF, then Update PDF). Which buttons work, why not, and
 * which file each one uses.
 *
 * No PAPI imports (only types), so it can be unit-tested under plain Node.
 */
import type { PtxTypesetSuccess } from 'ptxprint-pt10';

/** Why a footer button is disabled; the panel shows the matching string beside it */
export type FooterReason = 'needsPdf' | 'running' | 'notExported';

export type FooterButton = { enabled: boolean; reason?: FooterReason };

export type FooterState = {
  /** "Create PDF" until a PDF exists, then "Update PDF" */
  mainLabel: 'typeset' | 'update';
  /** The export copy's file name, for "Created <name>" */
  createdName?: string;
  /** The PDF was a Quick run (a draft): the footer says so beside "Created <name>" */
  createdQuick?: boolean;
  /** Why the PDF is not in the export folder (it was still made) */
  exportError?: string;
  /**
   * The file Open PDF, Print… and Save a copy… use: the export copy (the PDF program may not see
   * PTXprint's work folder), else the work copy
   */
  pdfPath?: string;
  /** Open folder's file: the export copy only */
  folderPdfPath?: string;
  openPdf: FooterButton;
  openFolder: FooterButton;
  saveCopy: FooterButton;
  print: FooterButton;
};

type MadePdf = Pick<
  PtxTypesetSuccess,
  'pdfPath' | 'exportPath' | 'exportName' | 'exportError' | 'documentsDir' | 'quickRun'
>;

export function footerState(pdf: MadePdf | undefined, isRunning: boolean): FooterState {
  const pdfPath = pdf ? pdf.exportPath || pdf.pdfPath || undefined : undefined;
  const folderPdfPath = pdf?.exportPath || undefined;
  const button = (path: string | undefined, missing: FooterReason): FooterButton => {
    if (isRunning) return { enabled: false, reason: 'running' };
    return path ? { enabled: true } : { enabled: false, reason: missing };
  };
  const fileButton = button(pdfPath, 'needsPdf');
  return {
    mainLabel: pdf ? 'update' : 'typeset',
    ...(pdf?.exportPath && pdf.exportName ? { createdName: pdf.exportName } : {}),
    ...(pdf?.quickRun ? { createdQuick: true } : {}),
    ...(pdf?.exportError ? { exportError: pdf.exportError } : {}),
    pdfPath,
    folderPdfPath,
    openPdf: fileButton,
    openFolder: button(folderPdfPath, pdf ? 'notExported' : 'needsPdf'),
    saveCopy: fileButton,
    print: fileButton,
  };
}

/** The last part of a Windows or POSIX path */
export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? '';
}

/** Save a copy…'s path to start with: the user's Documents folder and the PDF's file name */
export function defaultCopyTarget(pdf: MadePdf | undefined): string {
  if (!pdf) return '';
  const name = pdf.exportName || fileNameOf(pdf.exportPath || pdf.pdfPath);
  const dir = (pdf.documentsDir ?? '').replace(/[\\/]+$/, '');
  if (!dir) return name;
  return `${dir}\\${name}`;
}
