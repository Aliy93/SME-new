'use client';

import { Eye, EyeOff, ImageOff, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { fileBytes, fileObjectUrl } from '@/infrastructure/api/download';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { Button } from '@/shared/ui/button';
import { Skeleton } from '@/shared/ui/feedback';
import { lendingDownloadPath } from '../../hooks/lending-api';
import { PdfPages } from './pdf-pages';

/**
 * What the page shows of an uploaded file. Uploads are PNG, JPEG or PDF, their
 * type read from the file's own bytes when stored: a photo is shown as an
 * image, a PDF's pages are drawn by pdf.js (the browser's own PDF viewer is
 * kept out by the console's security policy).
 */
const PHOTOS = new Set(['image/png', 'image/jpeg']);
const PDF = 'application/pdf';

type Loaded = { url: string } | { pdf: Uint8Array } | { error: string } | null;

/**
 * The document as the borrower sent it, so a reviewer can read it without
 * downloading it. Closed until the reviewer opens it: nothing is fetched, and
 * no view is recorded, before that (each opening is recorded as a view, as a
 * download is). Closing it lets go of the file.
 */
export function DocumentPreview({
  documentId,
  mimeType,
  fileName,
}: Readonly<{ documentId: string; mimeType: string | null; fileName: string }>) {
  const t = useTranslations('lending.documents');
  const [open, setOpen] = useState(false);
  const area = useId();
  if (mimeType === null || !(PHOTOS.has(mimeType) || mimeType === PDF)) return null;
  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={open}
        aria-controls={open ? area : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        {open ? t('previewHide') : t('previewShow')}
      </Button>
      {open ? (
        <div id={area}>
          <FilePreview documentId={documentId} mimeType={mimeType} fileName={fileName} />
        </div>
      ) : null}
    </div>
  );
}

/** The opened file: fetched when shown, let go of when closed. A click switches a photo between fitting the page and actual size. */
function FilePreview({
  documentId,
  mimeType,
  fileName,
}: Readonly<{ documentId: string; mimeType: string; fileName: string }>) {
  const t = useTranslations('lending.documents');
  const te = useTranslations('errors');
  const photo = PHOTOS.has(mimeType);
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [attempt, setAttempt] = useState(0);
  const [actualSize, setActualSize] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    setLoaded(null);
    const path = lendingDownloadPath(`/documents/${encodeURIComponent(documentId)}/file`);
    const load: Promise<Exclude<Loaded, null>> = photo
      ? fileObjectUrl(path, mimeType, controller.signal).then((objectUrl) => {
          url = objectUrl;
          return { url: objectUrl };
        })
      : fileBytes(path, controller.signal).then((pdf) => ({ pdf }));
    load
      .then((result) => {
        if (!controller.signal.aborted) setLoaded(result);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoaded({ error: describeError(error, te).message });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [documentId, mimeType, photo, attempt, te]);

  if (loaded === null) {
    return <Skeleton className="h-72 w-full" aria-label={t('previewLoading')} />;
  }
  if ('error' in loaded) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <ImageOff className="size-4 shrink-0" aria-hidden />
        <span>
          {t('previewFailed')} {loaded.error}
        </span>
        <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          <RefreshCw aria-hidden />
          {t('previewRetry')}
        </Button>
      </div>
    );
  }
  if ('pdf' in loaded) return <PdfPages data={loaded.pdf} fileName={fileName} />;
  return (
    <div
      className={cn(
        'overflow-auto rounded-control border border-border bg-muted/30',
        actualSize && 'max-h-[80vh]',
      )}
    >
      <button
        type="button"
        aria-pressed={actualSize}
        title={actualSize ? t('previewFit') : t('previewActualSize')}
        onClick={() => setActualSize((v) => !v)}
        className={cn(
          'block w-full focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none',
          actualSize ? 'cursor-zoom-out' : 'cursor-zoom-in',
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a blob: URL of the borrower's own upload, not a remote image */}
        <img
          src={loaded.url}
          alt={t('previewAlt', { name: fileName })}
          className={
            actualSize ? 'max-w-none' : 'mx-auto max-h-[70vh] w-auto max-w-full object-contain'
          }
        />
      </button>
    </div>
  );
}
