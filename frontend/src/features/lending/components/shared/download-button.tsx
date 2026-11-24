'use client';

import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { downloadFromApi } from '@/infrastructure/api/download';
import { describeError } from '@/shared/errors/error-messages';
import { Button, type ButtonProps } from '@/shared/ui/button';
import { toast } from '@/shared/ui/toaster';
import { cleanQuery, lendingDownloadPath, type LendingQuery } from '../../hooks/lending-api';

/** Downloads a lending file (CSV export, borrower document) through the BFF. */
export function DownloadButton({
  path,
  query,
  fallbackName,
  children,
  variant = 'outline',
  size = 'sm',
}: Readonly<{
  /** Path under /api/lending, e.g. "/reports/export". */
  path: string;
  query?: LendingQuery;
  fallbackName: string;
  children: React.ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
}>) {
  const te = useTranslations('errors');
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await downloadFromApi(
            lendingDownloadPath(path),
            new URLSearchParams(cleanQuery(query)),
            fallbackName,
          );
        } catch (error) {
          toast.error(describeError(error, te).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Download aria-hidden />
      {children}
    </Button>
  );
}
