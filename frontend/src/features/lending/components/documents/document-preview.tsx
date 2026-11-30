'use client';

import { FileText, ImageOff, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { fileObjectUrl } from '@/infrastructure/api/download';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { Button } from '@/shared/ui/button';
import { Skeleton } from '@/shared/ui/feedback';
import { lendingDownloadPath } from '../../hooks/lending-api';

/**
 * What the page may show of an uploaded file: photos only. Uploads are PNG,
 * JPEG or PDF, their type read from the file's own bytes when stored; a PDF
 * downloads instead (showing one in the page would need the browser's PDF
 * viewer, which the console's security policy keeps out).
 */
const SHOWN = new Set(['image/png', 'image/jpeg']);

type Loaded = { url: string } | { error: string } | null;

/**
 * The document as the borrower sent it, so a reviewer can read it without
 * downloading it. Loaded once per visit (each load is recorded as a view, as
 * a download is); a click switches between fitting the page and actual size.
 */
export function DocumentPreview({
  documentId,
  mimeType,
  fileName,
}: Readonly<{ documentId: string; mimeType: string | null; fileName: string }>) {
  const t = useTranslations('lending.documents');
  const te = useTranslations('errors');
  const shown = mimeType !== null && SHOWN.has(mimeType);
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [attempt, setAttempt] = useState(0);
  const [actualSize, setActualSize] = useState(false);

  useEffect(() => {
    if (!shown || !mimeType) return;
    const controller = new AbortController();
    let url: string | null = null;
    setLoaded(null);
    fileObjectUrl(
      lendingDownloadPath(`/documents/${encodeURIComponent(documentId)}/file`),
      mimeType,
      controller.signal,
    )
      .then((objectUrl) => {
        url = objectUrl;
        setLoaded({ url: objectUrl });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoaded({ error: describeError(error, te).message });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [documentId, mimeType, shown, attempt, te]);

  if (!shown) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <FileText className="size-4 shrink-0" aria-hidden />
        {t('previewPdf')}
      </p>
    );
  }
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
