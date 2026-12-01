'use client';

import { FileSpreadsheet, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { formatDateTime } from '@/shared/lib/format';
import { Tag } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Checkbox, Select } from '@/shared/ui/choice';
import { Alert } from '@/shared/ui/feedback';
import { FileUpload } from '@/shared/ui/file-upload';
import { Input, Label, Textarea } from '@/shared/ui/input';
import { ConfirmDialog, Dialog, DialogContent } from '@/shared/ui/overlay';
import { toast } from '@/shared/ui/toaster';
import { fileToUpload } from '../../hooks/lending-api';
import {
  useCreateDataSet,
  useDeleteDataSet,
  useSampleColumns,
  useUpdateDataSet,
  useUploadDataSet,
} from '../../hooks/use-catalogue';
import { lp } from '../../permissions';
import { Section } from '../shared/section';
import { useUploadLabels } from '../shared/use-upload-labels';

type Scoring = ApiSchemas['LendingCreditScoring'];
type DataSet = Scoring['dataSets'][number];
type ColumnType = 'string' | 'number' | 'date';

const TYPES: ColumnType[] = ['string', 'number', 'date'];

interface ColumnDraft {
  name: string;
  type: ColumnType;
  isIdentifier: boolean;
  /** The allowed values as typed: separated by commas or new lines. */
  values: string;
  /** Values a sample file showed, offered as the list. */
  seen: string[];
}

/** "Retail, Food\nServices" → the distinct values, as written first. */
function valuesOf(text: string): string[] {
  const out = new Map<string, string>();
  for (const value of text.split(/[,\n]/).map((v) => v.trim())) {
    if (value && !out.has(value.toLowerCase())) out.set(value.toLowerCase(), value);
  }
  return [...out.values()];
}

const draftOf = (c: DataSet['columns'][number]): ColumnDraft => ({
  name: c.name,
  type: (TYPES as string[]).includes(c.type) ? (c.type as ColumnType) : 'string',
  isIdentifier: c.isIdentifier,
  values: (c.options ?? []).join(', '),
  seen: [],
});

/** What is sent: a list of values only on a text column that is not the phone number. */
const columnOf = (c: ColumnDraft) => {
  const options = c.type === 'string' && !c.isIdentifier ? valuesOf(c.values) : [];
  return {
    name: c.name.trim(),
    type: c.type,
    isIdentifier: c.isIdentifier,
    ...(options.length ? { options } : {}),
  };
};

/**
 * The borrower data a provider uploads for scoring, as Gebeya's data types:
 * each data set declares its columns (type, the phone-number identifier, and
 * for text the values it may hold), can be started from a sample file, and is
 * edited or deleted here. Uploads are checked against the columns.
 */
export function DataSets({ scoring }: Readonly<{ scoring: Scoring }>) {
  const t = useTranslations('lending.scoring');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const locale = useLocale();
  const { can } = usePermissions();
  const remove = useDeleteDataSet();
  const [uploadTo, setUploadTo] = useState<DataSet | null>(null);
  const [editing, setEditing] = useState<DataSet | 'new' | null>(null);
  const [deleting, setDeleting] = useState<DataSet | null>(null);
  const canCreate = can(lp('credit-scoring', 'create'));
  const canUpdate = can(lp('credit-scoring', 'update'));
  const canDelete = can(lp('credit-scoring', 'delete'));

  return (
    <Section
      title={t('data.title')}
      description={t('data.help')}
      actions={
        canCreate ? (
          <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
            <Plus aria-hidden />
            {t('data.new')}
          </Button>
        ) : undefined
      }
    >
      {scoring.dataSets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('data.empty')}</p>
      ) : (
        <div className="space-y-3">
          {scoring.dataSets.map((set) => (
            <div key={set.id} className="rounded-control border border-border p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">{set.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('data.rows', { count: set.rowCount })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {canCreate ? (
                    <Button size="sm" variant="outline" onClick={() => setUploadTo(set)}>
                      <Upload aria-hidden />
                      {t('data.upload')}
                    </Button>
                  ) : null}
                  {canUpdate ? (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('data.editNamed', { name: set.name })}
                      onClick={() => setEditing(set)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                  ) : null}
                  {canDelete ? (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="text-danger"
                      aria-label={t('data.deleteNamed', { name: set.name })}
                      onClick={() => setDeleting(set)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                </div>
              </div>
              <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t('data.columns')}>
                {set.columns.map((c) => (
                  <li key={c.name}>
                    <Tag title={c.options?.join(', ')}>
                      <span>{c.name}</span>
                      <span className="text-muted-foreground">
                        ·{' '}
                        {c.isIdentifier
                          ? t('data.identifier')
                          : t(
                              `data.types.${(TYPES as string[]).includes(c.type) ? c.type : 'string'}`,
                            )}
                        {c.options?.length
                          ? ` · ${t('data.valueCount', { count: c.options.length })}`
                          : ''}
                      </span>
                    </Tag>
                  </li>
                ))}
              </ul>
              {set.recentUploads.length ? (
                <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                  {set.recentUploads.map((u) => (
                    <li key={u.id}>
                      {formatDateTime(u.createdAt, locale)} · {u.fileName} ·{' '}
                      {t('data.uploadResult', {
                        accepted: u.acceptedRows,
                        rejected: u.rejectedRows,
                      })}
                      {u.uploadedBy ? ` · ${u.uploadedBy}` : ''}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
        </div>
      )}
      <UploadDataDialog set={uploadTo} onClose={() => setUploadTo(null)} />
      <DataSetDialog
        key={editing === 'new' ? 'new' : (editing?.id ?? 'closed')}
        providerId={scoring.providerId}
        dataSet={editing === 'new' ? null : editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('data.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('data.deleteBody', { rows: deleting?.rowCount ?? 0 })}
        confirmLabel={t('data.delete')}
        cancelLabel={tc('cancel')}
        loading={remove.isPending}
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await remove.mutateAsync({ id: deleting.id });
            toast.success(t('data.deleted', { name: deleting.name }));
          } catch (error) {
            toast.error(describeError(error, te).message);
          }
          setDeleting(null);
        }}
      />
    </Section>
  );
}

function UploadDataDialog({
  set,
  onClose,
}: Readonly<{ set: DataSet | null; onClose: () => void }>) {
  const t = useTranslations('lending.scoring');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const labels = useUploadLabels(t('data.fileHint'));
  const upload = useUploadDataSet();
  const [files, setFiles] = useState<File[]>([]);
  const [result, setResult] = useState<ApiSchemas['LendingDataUploadResult'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setFiles([]);
    setResult(null);
    setError(null);
    onClose();
  };
  return (
    <Dialog open={!!set} onOpenChange={(open) => !open && close()}>
      <DialogContent
        size="md"
        title={t('data.uploadTo', { name: set?.name ?? '' })}
        description={t('data.uploadHelp')}
        footer={
          <>
            <Button variant="outline" onClick={close}>
              {result ? tc('close') : tc('cancel')}
            </Button>
            {result ? null : (
              <Button
                loading={upload.isPending}
                disabled={!files[0]}
                onClick={async () => {
                  setError(null);
                  try {
                    const res = await upload.mutateAsync({
                      id: set!.id,
                      file: await fileToUpload(files[0]!),
                    });
                    setResult(res.data as ApiSchemas['LendingDataUploadResult']);
                  } catch (e) {
                    setError(describeError(e, te).message);
                  }
                }}
              >
                {t('data.upload')}
              </Button>
            )}
          </>
        }
      >
        {result ? (
          <div className="space-y-2 text-sm">
            <Alert tone={result.rejected ? 'warning' : 'success'}>
              {t('data.uploadResult', { accepted: result.accepted, rejected: result.rejected })}
            </Alert>
            {result.rejections.length ? (
              <ul className="max-h-48 overflow-auto text-xs text-muted-foreground">
                {result.rejections.map((r) => (
                  <li key={r.row}>{t('data.rejection', { row: r.row, reason: r.reason })}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <FileUpload
              value={files}
              onChange={setFiles}
              accept=".xlsx,.csv"
              maxSizeBytes={10 * 1024 * 1024}
              labels={labels}
            />
            {error ? <Alert tone="danger">{error}</Alert> : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * A data set's name and columns, new or edited. The columns may be read from
 * a sample file (names from its header row, types guessed, the phone column
 * found); each text column may list the values it holds.
 */
function DataSetDialog({
  providerId,
  dataSet,
  open,
  onClose,
}: Readonly<{ providerId: string; dataSet: DataSet | null; open: boolean; onClose: () => void }>) {
  const t = useTranslations('lending.scoring');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const create = useCreateDataSet();
  const update = useUpdateDataSet();
  const sample = useSampleColumns();
  const labels = useUploadLabels(t('data.sampleHint'));
  const [name, setName] = useState(dataSet?.name ?? '');
  const [columns, setColumns] = useState<ColumnDraft[]>(
    dataSet
      ? dataSet.columns.map(draftOf)
      : [{ name: 'Phone', type: 'string', isIdentifier: true, values: '', seen: [] }],
  );
  const [sampleFiles, setSampleFiles] = useState<File[]>([]);
  const [read, setRead] = useState<{ file: string; count: number; rows: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = (i: number, patch: Partial<ColumnDraft>) =>
    setColumns(
      columns.map((c, j) =>
        j === i ? { ...c, ...patch } : patch.isIdentifier ? { ...c, isIdentifier: false } : c,
      ),
    );

  const readSample = async (files: File[]) => {
    setSampleFiles(files);
    setError(null);
    setRead(null);
    const file = files[0];
    if (!file) return;
    try {
      const res = await sample.mutateAsync({ providerId, file: await fileToUpload(file) });
      const result = res.data as ApiSchemas['LendingSampleColumns'];
      setColumns(
        result.columns.map((c) => ({
          name: c.name,
          type: (TYPES as string[]).includes(c.type) ? (c.type as ColumnType) : 'string',
          isIdentifier: c.isIdentifier,
          values: '',
          seen: c.seen,
        })),
      );
      if (!name.trim()) setName(file.name.replace(/\.[^.]+$/, '').slice(0, 80));
      setRead({ file: file.name, count: result.columns.length, rows: result.sampledRows });
    } catch (e) {
      setError(describeError(e, te).message);
    }
  };

  const ready =
    name.trim().length >= 2 &&
    columns.length >= 2 &&
    columns.every((c) => c.name.trim()) &&
    columns.filter((c) => c.isIdentifier).length === 1;
  const saving = create.isPending || update.isPending;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        size="lg"
        title={dataSet ? t('data.editNamed', { name: dataSet.name }) : t('data.new')}
        description={dataSet ? t('data.editHelp') : t('data.newHelp')}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button
              loading={saving}
              disabled={!ready}
              onClick={async () => {
                setError(null);
                try {
                  const body = { name: name.trim(), columns: columns.map(columnOf) };
                  if (dataSet) {
                    await update.mutateAsync({ id: dataSet.id, version: dataSet.version, ...body });
                    toast.success(t('data.saved'));
                  } else {
                    await create.mutateAsync({ providerId, ...body });
                    toast.success(t('data.created'));
                  }
                  onClose();
                } catch (e) {
                  setError(describeError(e, te).message);
                }
              }}
            >
              {dataSet ? tc('save') : tc('create')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="dataset-name">{t('data.name')}</Label>
            <Input
              id="dataset-name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <FileSpreadsheet className="size-4 text-muted-foreground" aria-hidden />
              {t('data.sample')}
            </p>
            <FileUpload
              value={sampleFiles}
              onChange={(files) => void readSample(files)}
              accept=".xlsx,.csv"
              maxSizeBytes={10 * 1024 * 1024}
              disabled={sample.isPending}
              labels={labels}
            />
            {read ? (
              <Alert tone="info">
                {t('data.sampleRead', { count: read.count, file: read.file, rows: read.rows })}
              </Alert>
            ) : null}
          </div>

          {dataSet ? <Alert tone="warning">{t('data.editNote')}</Alert> : null}

          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">{t('data.columns')}</legend>
            {columns.map((column, i) => (
              <div key={i} className="space-y-2 rounded-control border border-border p-2.5">
                <div className="grid grid-cols-[1fr_8rem_auto_auto] items-center gap-2">
                  <Input
                    aria-label={t('data.column')}
                    value={column.name}
                    maxLength={60}
                    onChange={(e) => set(i, { name: e.target.value })}
                  />
                  <Select
                    aria-label={t('data.type')}
                    value={column.type}
                    disabled={column.isIdentifier}
                    options={TYPES.map((v) => ({ value: v, label: t(`data.types.${v}`) }))}
                    onValueChange={(type) => set(i, { type: type as ColumnType })}
                  />
                  <label className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                    <Checkbox
                      checked={column.isIdentifier}
                      onCheckedChange={(on) =>
                        set(
                          i,
                          on === true
                            ? { isIdentifier: true, type: 'string' }
                            : { isIdentifier: false },
                        )
                      }
                    />
                    {t('data.identifier')}
                  </label>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('data.removeColumn')}
                    disabled={columns.length === 1}
                    onClick={() => setColumns(columns.filter((_, j) => j !== i))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                {column.type === 'string' && !column.isIdentifier ? (
                  <div className="space-y-1">
                    <Label htmlFor={`values-${i}`} className="text-xs text-muted-foreground">
                      {t('data.values')}
                    </Label>
                    <Textarea
                      id={`values-${i}`}
                      rows={1}
                      value={column.values}
                      placeholder={t('data.valuesPlaceholder')}
                      onChange={(e) => set(i, { values: e.target.value })}
                    />
                    {column.seen.length && !column.values.trim() ? (
                      <button
                        type="button"
                        className="text-start text-xs font-medium text-primary-text hover:underline"
                        onClick={() => set(i, { values: column.seen.join(', ') })}
                      >
                        {t('data.useSeen', {
                          count: column.seen.length,
                          values: column.seen.slice(0, 6).join(', '),
                        })}
                      </button>
                    ) : (
                      <p className="text-xs text-muted-foreground">{t('data.valuesHint')}</p>
                    )}
                  </div>
                ) : null}
              </div>
            ))}
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setColumns([
                  ...columns,
                  { name: '', type: 'string', isIdentifier: false, values: '', seen: [] },
                ])
              }
            >
              <Plus aria-hidden />
              {t('data.addColumn')}
            </Button>
          </fieldset>
          {error ? <Alert tone="danger">{error}</Alert> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
