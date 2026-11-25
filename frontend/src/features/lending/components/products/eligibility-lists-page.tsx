'use client';

import { ArrowLeft, ListChecks, Plus, Trash2, Upload } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { formatDateTime } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { FileUpload } from '@/shared/ui/file-upload';
import { Alert } from '@/shared/ui/feedback';
import { Input, Label } from '@/shared/ui/input';
import { ConfirmDialog, Dialog, DialogContent } from '@/shared/ui/overlay';
import { PageHeader } from '@/shared/ui/page-header';
import { RadioGroup, RadioGroupItem } from '@/shared/ui/choice';
import { toast } from '@/shared/ui/toaster';
import { fileToUpload } from '../../hooks/lending-api';
import {
  useCreateEligibilityList,
  useDeleteEligibilityList,
  useEligibilityLists,
  useImportEligibilityList,
} from '../../hooks/use-catalogue';
import { useUrlState } from '../../hooks/use-url-state';
import { lp } from '../../permissions';
import { DownloadButton } from '../shared/download-button';
import { ExportMenu } from '../shared/export-menu';
import { LendingTable } from '../shared/lending-table';
import { ProviderPicker, useProviderChoice } from '../shared/provider-picker';
import { useUploadLabels } from '../shared/use-upload-labels';

type List = ApiSchemas['LendingEligibilityList'];
type ImportResult = ApiSchemas['LendingListImport'];

const ACCEPT = '.xlsx,.csv';
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Customer lists: the phone numbers allowed to take a product (a payroll, a
 * cooperative's members). Uploaded as a spreadsheet; attaching a list to a
 * product is a product change, and waits for a checker.
 */
export function EligibilityListsPage() {
  const t = useTranslations('lending.lists');
  const te = useTranslations('errors');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { can } = usePermissions();
  const url = useUrlState();
  const { providerId, providers } = useProviderChoice(url);
  const lists = useEligibilityLists(providerId);
  const remove = useDeleteEligibilityList();
  const [uploading, setUploading] = useState<List | 'new' | null>(null);
  const [deleting, setDeleting] = useState<List | null>(null);

  const columns: DataTableColumn<List>[] = [
    {
      id: 'name',
      header: t('name'),
      hideable: false,
      cell: (l) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{l.name}</p>
          {l.description ? (
            <p className="truncate text-xs text-muted-foreground">{l.description}</p>
          ) : null}
        </div>
      ),
    },
    {
      id: 'entries',
      header: t('numbers'),
      align: 'end',
      cell: (l) => <span className="tabular">{l.entryCount}</span>,
    },
    {
      id: 'products',
      header: t('products'),
      align: 'end',
      hideOnMobile: true,
      cell: (l) => l.productCount,
    },
    {
      id: 'updated',
      header: t('updated'),
      hideOnMobile: true,
      cell: (l) => (
        <span className="text-xs text-muted-foreground">
          {formatDateTime(l.updatedAt, locale)}
          {l.updatedBy ? ` · ${l.updatedBy}` : ''}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        icon={<ListChecks />}
        title={
          <span className="flex items-center gap-2">
            <Link
              href="/admin/products"
              aria-label={t('back')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            {t('title')}
          </span>
        }
        description={t('description')}
        actions={
          <>
            <DownloadButton
              path="/eligibility-lists/template"
              fallbackName="customer-list-template.xlsx"
            >
              {t('template')}
            </DownloadButton>
            {can(lp('products', 'create')) && providerId ? (
              <Button onClick={() => setUploading('new')}>
                <Plus aria-hidden />
                {t('new')}
              </Button>
            ) : null}
          </>
        }
      />
      <LendingTable
        caption={t('title')}
        query={lists}
        columns={columns}
        getRowId={(l) => l.id}
        emptyTitle={t('empty')}
        filters={<ProviderPicker url={url} providers={providers} providerId={providerId} />}
        rowActions={(l) => (
          <span className="flex items-center gap-1">
            <ExportMenu
              path={`/eligibility-lists/${l.id}/export`}
              fallbackName={l.name}
              variant="ghost"
            >
              {t('export')}
            </ExportMenu>
            {can(lp('products', 'update')) ? (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('import')}
                onClick={() => setUploading(l)}
              >
                <Upload aria-hidden />
              </Button>
            ) : null}
            {can(lp('products', 'delete')) ? (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('delete')}
                disabled={l.productCount > 0}
                title={l.productCount > 0 ? t('inUse') : undefined}
                onClick={() => setDeleting(l)}
              >
                <Trash2 aria-hidden />
              </Button>
            ) : null}
          </span>
        )}
      />
      <UploadDialog target={uploading} providerId={providerId} onClose={() => setUploading(null)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('deleteTitle', { name: deleting?.name ?? '' })}
        description={t('deleteHelp')}
        confirmLabel={t('delete')}
        cancelLabel={tc('cancel')}
        tone="danger"
        loading={remove.isPending}
        onConfirm={async () => {
          try {
            await remove.mutateAsync(deleting!.id);
            toast.success(t('deleted'));
            setDeleting(null);
          } catch (error) {
            toast.error(describeError(error, te).message);
          }
        }}
      />
    </>
  );
}

function UploadDialog({
  target,
  providerId,
  onClose,
}: Readonly<{ target: List | 'new' | null; providerId: string; onClose: () => void }>) {
  const t = useTranslations('lending.lists');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const labels = useUploadLabels(t('fileHint'));
  const create = useCreateEligibilityList();
  const load = useImportEligibilityList();
  const [files, setFiles] = useState<File[]>([]);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'replace' | 'append'>('replace');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isNew = target === 'new';
  const busy = create.isPending || load.isPending;
  const close = () => {
    setFiles([]);
    setName('');
    setResult(null);
    setError(null);
    onClose();
  };

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        size="md"
        title={isNew ? t('new') : t('importInto', { name: target?.name ?? '' })}
        description={t('fileHelp')}
        footer={
          <>
            <Button variant="outline" onClick={close}>
              {result ? tc('close') : tc('cancel')}
            </Button>
            {result ? null : (
              <Button
                loading={busy}
                disabled={!files[0] || (isNew && name.trim().length < 2)}
                onClick={async () => {
                  setError(null);
                  try {
                    const file = await fileToUpload(files[0]!);
                    const res =
                      target === 'new'
                        ? await create.mutateAsync({ providerId, name: name.trim(), file })
                        : await load.mutateAsync({ id: target!.id, mode, file });
                    setResult(res.data as ImportResult);
                  } catch (e) {
                    setError(describeError(e, te).message);
                  }
                }}
              >
                {t('upload')}
              </Button>
            )}
          </>
        }
      >
        {result ? (
          <div className="space-y-3 text-sm">
            <Alert tone="success" title={t('loaded', { count: result.list.entryCount })}>
              {t('summary', {
                total: result.summary.total,
                added: result.summary.added,
                removed: result.summary.removed,
                duplicates: result.summary.duplicatesInFile,
                rejected: result.summary.rejected,
              })}
            </Alert>
            {result.rejections.length ? (
              <ul className="max-h-48 space-y-0.5 overflow-auto text-xs text-muted-foreground">
                {result.rejections.map((r) => (
                  <li key={`${r.row}-${r.value}`}>
                    {t('rejection', { row: r.row, value: r.value, reason: r.reason })}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <div className="space-y-4">
            {isNew ? (
              <div className="space-y-1">
                <Label htmlFor="list-name">{t('name')}</Label>
                <Input
                  id="list-name"
                  value={name}
                  maxLength={100}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            ) : (
              <RadioGroup value={mode} onValueChange={(v) => setMode(v as 'replace' | 'append')}>
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="replace" /> {t('replace')}
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="append" /> {t('append')}
                </label>
              </RadioGroup>
            )}
            <FileUpload
              value={files}
              onChange={setFiles}
              accept={ACCEPT}
              maxSizeBytes={MAX_BYTES}
              labels={labels}
            />
            {error ? <Alert tone="danger">{error}</Alert> : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
