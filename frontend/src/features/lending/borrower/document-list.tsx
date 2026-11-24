'use client';

import { CheckCircle2, Clock, FileUp, XCircle } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { formatDate } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import { Alert } from '@/shared/ui/feedback';
import { FileUpload } from '@/shared/ui/file-upload';
import { Input, Label } from '@/shared/ui/input';
import { Dialog, DialogContent } from '@/shared/ui/overlay';
import { toast } from '@/shared/ui/toaster';
import { fileToUpload } from '../hooks/lending-api';
import { useUploadLabels } from '../components/shared/use-upload-labels';
import { useSubmitDocument } from './use-borrower-app';

type Item = ApiSchemas['LendingBorrowerDocumentItem'];

const ACCEPT: Record<string, string> = {
  FILE: 'image/png,image/jpeg,image/webp,application/pdf',
  IMAGE: 'image/png,image/jpeg,image/webp',
  PDF: 'application/pdf',
};

/**
 * The documents a borrower is asked for, where each stands, and the way to
 * give one (a file, or a typed value such as a TIN). An approved version stays
 * in use until its replacement is approved.
 */
export function DocumentList({ items }: Readonly<{ items: Item[] }>) {
  const t = useTranslations('lending.app.documents');
  const locale = useLocale();
  const [giving, setGiving] = useState<Item | null>(null);
  return (
    <>
      <ul className="space-y-2">
        {items.map((item) => {
          const Icon = item.satisfied
            ? CheckCircle2
            : item.pending
              ? Clock
              : item.rejected
                ? XCircle
                : FileUp;
          const tone = item.satisfied
            ? 'text-success'
            : item.rejected
              ? 'text-danger'
              : item.pending
                ? 'text-warning'
                : 'text-muted-foreground';
          return (
            <li key={item.typeId} className="rounded-surface border border-border bg-surface p-3">
              <div className="flex items-start gap-3">
                <Icon className={`mt-0.5 size-5 shrink-0 ${tone}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{item.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.providerName ?? t('bank')}
                    {item.approved?.expiresOn
                      ? ` · ${t('validUntil', { date: formatDate(item.approved.expiresOn, locale) })}`
                      : ''}
                  </p>
                  {item.description ? (
                    <p className="mt-1 text-xs text-muted-foreground">{item.description}</p>
                  ) : null}
                  <p className={`mt-1 text-xs font-medium ${tone}`}>{t(`status.${item.status}`)}</p>
                  {item.rejected?.reason ? (
                    <p className="mt-1 text-xs text-danger">{item.rejected.reason}</p>
                  ) : null}
                </div>
                {item.pending && !item.satisfied ? null : (
                  <Button
                    size="sm"
                    variant={item.satisfied ? 'ghost' : 'primary'}
                    onClick={() => setGiving(item)}
                  >
                    {item.satisfied ? t('replace') : t('provide')}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <GiveDocument item={giving} onClose={() => setGiving(null)} />
    </>
  );
}

function GiveDocument({ item, onClose }: Readonly<{ item: Item | null; onClose: () => void }>) {
  const t = useTranslations('lending.app.documents');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const labels = useUploadLabels(t('fileHint'));
  const submit = useSubmitDocument();
  const [files, setFiles] = useState<File[]>([]);
  const [value, setValue] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [error, setError] = useState<string | null>(null);
  const typed = item?.kind === 'TEXT';
  const ready =
    (typed ? value.trim().length > 0 : files.length > 0) && (!item?.requiresExpiry || !!expiresOn);
  const close = () => {
    setFiles([]);
    setValue('');
    setExpiresOn('');
    setError(null);
    onClose();
  };
  return (
    <Dialog open={!!item} onOpenChange={(open) => !open && close()}>
      <DialogContent
        size="sm"
        title={item?.name ?? ''}
        description={item?.description || undefined}
        footer={
          <>
            <Button variant="outline" onClick={close}>
              {tc('cancel')}
            </Button>
            <Button
              loading={submit.isPending}
              disabled={!ready}
              onClick={async () => {
                setError(null);
                try {
                  const result = await submit.mutateAsync({
                    documentTypeId: item!.typeId,
                    file: typed ? null : await fileToUpload(files[0]!),
                    value: typed ? value.trim() : null,
                    expiresOn: expiresOn || null,
                  });
                  toast.success(result.message ?? t('sent'));
                  close();
                } catch (e) {
                  setError(describeError(e, te).message);
                }
              }}
            >
              {t('send')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {typed ? (
            <div className="space-y-1">
              <Label htmlFor="doc-value">{item?.name}</Label>
              <Input
                id="doc-value"
                value={value}
                maxLength={500}
                onChange={(e) => setValue(e.target.value)}
              />
            </div>
          ) : (
            <FileUpload
              value={files}
              onChange={setFiles}
              accept={ACCEPT[item?.kind ?? 'FILE'] ?? ACCEPT.FILE}
              maxSizeBytes={5 * 1024 * 1024}
              labels={labels}
            />
          )}
          {item?.requiresExpiry ? (
            <div className="space-y-1">
              <Label htmlFor="doc-expiry">{t('expiresOn')}</Label>
              <Input
                id="doc-expiry"
                type="date"
                value={expiresOn}
                onChange={(e) => setExpiresOn(e.target.value)}
              />
            </div>
          ) : null}
          {error ? <Alert tone="danger">{error}</Alert> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
