'use client';

import { CheckCircle2, Clock, FileUp, Loader2, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { FileUpload } from '@/shared/ui/file-upload';
import { toast } from '@/shared/ui/toaster';
import { fileToUpload } from '../hooks/lending-api';
import { useUploadLabels } from '../components/shared/use-upload-labels';
import { useBorrowerDate } from './borrower-format';
import { btn, card, MiniSheet, Notice, ToneIcon, type Tone } from './mini/ui';
import { useSubmitDocument } from './use-borrower-app';

type Item = ApiSchemas['LendingBorrowerDocumentItem'];

const ACCEPT: Record<string, string> = {
  FILE: 'image/png,image/jpeg,image/webp,application/pdf',
  IMAGE: 'image/png,image/jpeg,image/webp',
  PDF: 'application/pdf',
};

const FIELD =
  'h-12 w-full rounded-2xl bg-stone-100 px-4 text-[15px] text-stone-900 outline-none ring-1 ring-transparent ring-inset placeholder:text-stone-400 focus:bg-white focus:ring-2 focus:ring-gold-deep';

/** A document's status line, in the colour of its icon. */
const STATUS_TEXT: Record<Tone, string> = {
  green: 'text-emerald-700',
  amber: 'text-amber-800',
  red: 'text-red-700',
  neutral: 'text-stone-600',
  blue: 'text-sky-800',
  brand: 'text-gold-ink',
};

/**
 * The documents a borrower is asked for, where each stands, and the way to
 * give one (a file, or a typed value such as a TIN). An approved version stays
 * in use until its replacement is approved.
 */
export function DocumentList({ items }: Readonly<{ items: Item[] }>) {
  const t = useTranslations('lending.app.documents');
  const date = useBorrowerDate();
  const [giving, setGiving] = useState<Item | null>(null);
  return (
    <>
      <ul className="space-y-2">
        {items.map((item) => {
          const [Icon, tone]: [typeof FileUp, Tone] = item.satisfied
            ? [CheckCircle2, 'green']
            : item.pending
              ? [Clock, 'amber']
              : item.rejected
                ? [XCircle, 'red']
                : [FileUp, 'neutral'];
          return (
            <li key={item.typeId} className={cn(card, 'flex items-start gap-3 p-4')}>
              <ToneIcon tone={tone}>
                <Icon />
              </ToneIcon>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-stone-900">{item.name}</p>
                <p className="text-xs text-stone-500">
                  {item.providerName ?? t('bank')}
                  {item.approved?.expiresOn
                    ? ` · ${t('validUntil', { date: date(item.approved.expiresOn) })}`
                    : ''}
                </p>
                {item.description ? (
                  <p className="mt-1 text-[13px] text-stone-600">{item.description}</p>
                ) : null}
                <p className={cn('mt-1 text-xs font-semibold', STATUS_TEXT[tone])}>
                  {t(`status.${item.status}`)}
                </p>
                {item.rejected?.reason ? (
                  <p className="mt-1 text-xs text-red-700">{item.rejected.reason}</p>
                ) : null}
              </div>
              {item.pending && !item.satisfied ? null : (
                <button
                  type="button"
                  className={cn(item.satisfied ? btn.soft : btn.small, 'h-9 px-4')}
                  onClick={() => setGiving(item)}
                >
                  {item.satisfied ? t('replace') : t('provide')}
                </button>
              )}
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
  const send = async () => {
    if (!item) return;
    setError(null);
    try {
      const result = await submit.mutateAsync({
        documentTypeId: item.typeId,
        file: typed ? null : await fileToUpload(files[0]!),
        value: typed ? value.trim() : null,
        expiresOn: expiresOn || null,
      });
      toast.success(result.message ?? t('sent'));
      close();
    } catch (e) {
      setError(describeError(e, te).message);
    }
  };
  return (
    <MiniSheet
      open={!!item}
      onOpenChange={(open) => (!open && !submit.isPending ? close() : undefined)}
      title={item?.name ?? ''}
      description={item?.description || undefined}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={btn.outline} disabled={submit.isPending} onClick={close}>
            {tc('cancel')}
          </button>
          <button
            type="button"
            className={btn.primary}
            disabled={!ready || submit.isPending}
            onClick={send}
          >
            {submit.isPending ? (
              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
            ) : null}
            {t('send')}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {typed ? (
          <div className="space-y-1.5">
            <label htmlFor="doc-value" className="text-xs font-medium text-stone-500">
              {item?.name}
            </label>
            <input
              id="doc-value"
              className={FIELD}
              value={value}
              maxLength={500}
              autoComplete="off"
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
          <div className="space-y-1.5">
            <label htmlFor="doc-expiry" className="text-xs font-medium text-stone-500">
              {t('expiresOn')}
            </label>
            <input
              id="doc-expiry"
              type="date"
              className={FIELD}
              value={expiresOn}
              onChange={(e) => setExpiresOn(e.target.value)}
            />
          </div>
        ) : null}
        {error ? (
          <Notice tone="red" role="alert">
            {error}
          </Notice>
        ) : null}
      </div>
    </MiniSheet>
  );
}
