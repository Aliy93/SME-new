'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Skeleton } from '@/shared/ui/feedback';
import { MAX_PDF_IMAGE_PIXELS, MAX_PDF_PAGES, pageScale } from './pdf-limits';

type Drawn = { total: number; shown: number } | { failed: true } | null;

/**
 * A PDF's pages drawn as images with pdf.js, which is loaded only when a PDF
 * is opened. Within the console's security policy:
 *  - the file is parsed on the page's thread (pdf.js's worker code imported as
 *    a module), so no separate worker script is started;
 *  - no WebAssembly, no eval, no forms (XFA), no scripts in the PDF: pdf.js
 *    only draws, and nothing in the file runs;
 *  - nothing else is fetched: the bytes are the ones the console already loaded;
 *  - nothing drawn is larger than pdf-limits.ts allows, whatever sizes the
 *    file claims, so a crafted PDF cannot freeze the reviewer's browser.
 */
export function PdfPages({ data, fileName }: Readonly<{ data: Uint8Array; fileName: string }>) {
  const t = useTranslations('lending.documents');
  const host = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<Drawn>(null);

  useEffect(() => {
    const target = host.current;
    if (!target) return;
    let cancelled = false;
    let destroy: (() => Promise<void>) | null = null;
    setDrawn(null);

    void (async () => {
      const [pdfjs, worker] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs'),
      ]);
      // What pdf.js looks for to run its worker code on this thread.
      (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= worker;
      // A copy: pdf.js takes over the buffer it is given.
      const task = pdfjs.getDocument({
        data: data.slice(),
        useWasm: false,
        enableXfa: false,
        disableWorkerRendering: true,
        // An image claiming more pixels than this is left out, not unpacked.
        maxImageSize: MAX_PDF_IMAGE_PIXELS,
        // Errors only: running on this thread is intended, not worth a warning.
        verbosity: pdfjs.VerbosityLevel.ERRORS,
      });
      destroy = () => task.destroy();
      const pdf = await task.promise;
      const shown = Math.min(pdf.numPages, MAX_PDF_PAGES);
      const width = target.clientWidth || 800;
      const ratio = window.devicePixelRatio || 1;
      target.replaceChildren();
      for (let number = 1; number <= shown && !cancelled; number++) {
        const page = await pdf.getPage(number);
        const scale = pageScale(page.getViewport({ scale: 1 }), width, ratio);
        if (scale === null) throw new Error(`Page ${number} has no usable size.`);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.className = 'block h-auto w-full bg-white shadow-sm';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute(
          'aria-label',
          t('pdfPage', { name: fileName, page: number, total: pdf.numPages }),
        );
        target.append(canvas);
        await page.render({ canvas, viewport }).promise;
      }
      if (!cancelled) setDrawn({ total: pdf.numPages, shown });
    })().catch(() => {
      if (!cancelled) setDrawn({ failed: true });
    });

    return () => {
      cancelled = true;
      void destroy?.();
    };
  }, [data, fileName, t]);

  return (
    <div className="space-y-2">
      {drawn === null ? (
        <Skeleton className="h-72 w-full" aria-label={t('previewLoading')} />
      ) : null}
      {drawn && 'failed' in drawn ? (
        <p className="text-sm text-muted-foreground">{t('pdfFailed')}</p>
      ) : null}
      <div
        ref={host}
        className="max-h-[80vh] space-y-3 overflow-auto rounded-control border border-border bg-muted/30 p-3 empty:hidden"
      />
      {drawn && 'total' in drawn && drawn.total > drawn.shown ? (
        <p className="text-sm text-muted-foreground">
          {t('pdfMorePages', { shown: drawn.shown, total: drawn.total })}
        </p>
      ) : null}
    </div>
  );
}
