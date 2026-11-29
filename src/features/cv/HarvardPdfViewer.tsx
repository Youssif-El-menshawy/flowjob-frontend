import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import { cn } from '@/shared/lib/utils';
import { Spinner } from '@/shared/ui/Spinner';

// Render PDF pages ourselves (as canvases) so the browser's native PDF toolbar never
// appears. The worker is bundled locally by Vite — no CDN, no paid service. Declared once
// here and shared by every viewer (CV Builder live preview and My CVs preview modal).
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

export type HarvardPdfStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Presentational, read-only Harvard PDF viewer: paints the given PDF `blob` onto canvases
 * as clean white A4 pages on a neutral background — no native PDF controls. Responsive
 * fit-to-width (× optional `scale`), multi-page vertical scrolling, loading/error overlays.
 *
 * It only *displays* a blob; fetching/caching/race-safety belong to the caller. The caller
 * should change `blob` only on a successful generation, so the previous page stays visible
 * while a new one loads. react-pdf tears the document down on unmount (resource cleanup).
 */
export function HarvardPdfViewer({
  blob,
  status,
  scale = 1,
  errorText = 'Could not generate the preview. Please try again.',
  className,
  onDocumentError,
}: {
  blob: Blob | null;
  status: HarvardPdfStatus;
  scale?: number;
  errorText?: string;
  className?: string;
  onDocumentError?: () => void;
}) {
  const [numPages, setNumPages] = useState(0);
  const [baseWidth, setBaseWidth] = useState(560);
  const frameRef = useRef<HTMLDivElement>(null);

  // Fit pages to the container width (responsive, never clipped). Observing width changes
  // re-rasterizes pages but does NOT reload the document (no PDF.js re-parse).
  useLayoutEffect(() => {
    const el = frameRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setBaseWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Size pages in whole DEVICE pixels, so the canvas maps 1:1 onto the screen at 125 % / 150 % scaling too.
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const pageWidth = Math.floor(Math.max(220, (baseWidth - 32) * scale) * dpr) / dpr;

  // A canvas that sits half a device pixel off the screen grid (or is stretched by a fraction of a pixel) is
  // resampled by the browser, which looks like two slightly offset copies of the CV. Pin every page to the grid.
  const pinPages = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const ratio = window.devicePixelRatio || 1;
    frame.querySelectorAll<HTMLElement>('[data-pdf-page]').forEach((wrap) => {
      const canvas = wrap.querySelector('canvas');
      if (canvas && canvas.width > 0) {
        canvas.style.width = `${canvas.width / ratio}px`;
        canvas.style.height = `${canvas.height / ratio}px`;
      }
      wrap.style.transform = '';
      const r = wrap.getBoundingClientRect();
      const dx = Math.round(r.left * ratio) / ratio - r.left;
      const dy = Math.round(r.top * ratio) / ratio - r.top;
      if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) wrap.style.transform = `translate(${dx}px, ${dy}px)`;
    });
  }, []);

  useEffect(() => {
    let frameId = 0;
    const schedule = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(pinPages);
    };
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true); // page and preview scrolling can land between pixels
    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [pinPages]);

  return (
    <div
      ref={frameRef}
      role="region"
      aria-label="CV PDF document"
      tabIndex={blob ? 0 : undefined}
      className={cn('relative h-full w-full overflow-auto overscroll-contain bg-[#e9ebef]', className)}
    >
      <div className="flex min-h-full w-max min-w-full flex-col items-center gap-4 p-4">
        {blob && (
          <Document
            file={blob}
            loading={null}
            error={null}
            onLoadError={onDocumentError}
            onSourceError={onDocumentError}
            onLoadSuccess={({ numPages: n }) => setNumPages(n)}
          >
            {Array.from({ length: numPages }, (_, i) => (
              <div key={i} data-pdf-page className="mb-4 shadow-[0_6px_24px_rgb(0_0_0/0.18)] last:mb-0">
                <Page
                  pageNumber={i + 1}
                  width={pageWidth}
                  devicePixelRatio={dpr}
                  onRenderSuccess={pinPages}
                  onRenderError={onDocumentError}
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                  loading={null}
                />
              </div>
            ))}
          </Document>
        )}
      </div>

      {/* Overlay only when there is nothing to show yet; once a blob exists it stays
          visible (the caller keeps the previous blob while a newer one loads). */}
      {!blob && (
        <div className="absolute inset-0 grid place-items-center">
          {status === 'error' ? (
            <p role="alert" className="px-6 text-center text-sm text-soft">{errorText}</p>
          ) : (
            <Spinner />
          )}
        </div>
      )}
    </div>
  );
}
