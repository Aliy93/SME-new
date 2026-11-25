'use client';

import { ChevronDown, Download, FileSpreadsheet, FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { downloadFromApi } from '@/infrastructure/api/download';
import { describeError } from '@/shared/errors/error-messages';
import { Button, type ButtonProps } from '@/shared/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/ui/menu';
import { toast } from '@/shared/ui/toaster';
import { cleanQuery, lendingDownloadPath, type LendingQuery } from '../../hooks/lending-api';

const FORMATS = [
  { key: 'xlsx', icon: FileSpreadsheet },
  { key: 'csv', icon: FileText },
] as const;

/** Downloads a table through the BFF as Excel or CSV. */
export function ExportMenu({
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
  /** Without its extension. */
  fallbackName: string;
  children: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
}>) {
  const t = useTranslations('lending.export');
  const te = useTranslations('errors');
  const [busy, setBusy] = useState(false);

  const download = async (format: (typeof FORMATS)[number]['key']) => {
    setBusy(true);
    try {
      await downloadFromApi(
        lendingDownloadPath(path),
        new URLSearchParams(cleanQuery({ ...query, format })),
        `${fallbackName}.${format}`,
      );
    } catch (error) {
      toast.error(describeError(error, te).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant={variant} size={size} loading={busy}>
          <Download aria-hidden />
          {children}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {FORMATS.map(({ key, icon: Icon }) => (
          <DropdownMenuItem key={key} onSelect={() => void download(key)}>
            <Icon aria-hidden />
            {t(key)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
