/** Pdf.js ships its worker as an untyped ES module; only the handler is used (see pdf-preview) */
declare module 'pdfjs-dist/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown;
}
