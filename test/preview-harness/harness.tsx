// Renders the panel's PdfPreview outside Paratext 10, inside a page that carries the same
// Content-Security-Policy as a Paratext 10 web view (no workers, no eval). See README in index.html.
import { createRoot } from 'react-dom/client';
import { PdfPreview } from '../../src/components/pdf-preview.component';

const pdfBase64 = String(Reflect.get(globalThis, 'PDF_BASE64') ?? '');
const status = document.getElementById('status');
const container = document.getElementById('root');
if (container && status) {
  createRoot(container).render(
    <PdfPreview
      pdfBase64={pdfBase64}
      page={1}
      bookView={false}
      zoom={100}
      strings={{ loading: 'Loading…', failed: 'FAILED', page: 'Page {page}' }}
      onFailed={(message) => {
        status.textContent = `FAILED: ${message}`;
      }}
    />,
  );
}
