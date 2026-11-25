'use client';

import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type { FileUploadLabels } from '@/shared/ui/file-upload';

/** FileUpload's labels from the shared `upload` catalogue, with a hint of the caller's own. */
export function useUploadLabels(hint: string): FileUploadLabels {
  const t = useTranslations('upload');
  return useMemo(
    () => ({
      prompt: t('prompt'),
      browse: t('browse'),
      hint,
      remove: t('remove'),
      tooLarge: (name, max) => t('tooLarge', { name, max }),
      badType: (name) => t('badType', { name }),
      badName: (name) => t('badName', { name }),
      tooMany: (max) => t('tooMany', { max }),
    }),
    [hint, t],
  );
}
