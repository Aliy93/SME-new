'use client';

import { Gauge, Plus, Trash2, Upload } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { useSaveFeedback } from '@/shared/hooks/use-save-feedback';
import { formatDateTime } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import { Checkbox, Select } from '@/shared/ui/choice';
import { SubTable } from '@/shared/ui/data-table-detail';
import { Alert, PageSkeleton } from '@/shared/ui/feedback';
import { FileUpload } from '@/shared/ui/file-upload';
import { Input, Label } from '@/shared/ui/input';
import { Dialog, DialogContent } from '@/shared/ui/overlay';
import { PageHeader } from '@/shared/ui/page-header';
import { toast } from '@/shared/ui/toaster';
import { fileToUpload } from '../../hooks/lending-api';
import {
  useCreateDataSet,
  useCreditScoring,
  usePreviewScore,
  useSaveScoringModel,
  useUploadDataSet,
} from '../../hooks/use-catalogue';
import { useUrlState } from '../../hooks/use-url-state';
import { lp } from '../../permissions';
import { ProviderPicker, useProviderChoice } from '../shared/provider-picker';
import { QueryError } from '../shared/query-error';
import { Section } from '../shared/section';
import { useUploadLabels } from '../shared/use-upload-labels';

type Scoring = ApiSchemas['LendingCreditScoring'];
type Parameter = Scoring['model']['parameters'][number];
type Rule = Omit<Parameter['rules'][number], 'field'>;
type DataSet = Scoring['dataSets'][number];

const OPERATORS = ['>', '<', '>=', '<=', '==', '!=', 'between', 'in'] as const;

/**
 * A provider's scoring model (fields, weights and point rules — a change waits
 * for a checker), the borrower data it can read (uploaded data sets), and a
 * preview that scores one borrower with the model on screen.
 */
export function CreditScoringPage() {
  const t = useTranslations('lending.scoring');
  const url = useUrlState();
  const { providerId, providers, loading } = useProviderChoice(url);
  const scoring = useCreditScoring(providerId);

  return (
    <>
      <PageHeader
        icon={<Gauge />}
        title={t('title')}
        description={t('description')}
        actions={<ProviderPicker url={url} providers={providers} providerId={providerId} />}
      />
      {loading || (providerId && scoring.isPending) ? (
        <PageSkeleton />
      ) : !providerId ? (
        <Alert tone="info">{t('noProviders')}</Alert>
      ) : scoring.error || !scoring.data ? (
        <QueryError error={scoring.error} onRetry={() => scoring.refetch()} />
      ) : (
        <ScoringWorkspace key={providerId} scoring={scoring.data} />
      )}
    </>
  );
}

function ScoringWorkspace({ scoring }: Readonly<{ scoring: Scoring }>) {
  const [draft, setDraft] = useState<Parameter[]>(scoring.model.parameters);
  useEffect(() => setDraft(scoring.model.parameters), [scoring.model.parameters]);
  return (
    <div className="space-y-4">
      {scoring.bankSimulated ? <SimulatedNotice /> : null}
      <ModelEditor scoring={scoring} draft={draft} setDraft={setDraft} />
      <Preview providerId={scoring.providerId} draft={draft} />
      <DataSets scoring={scoring} />
    </div>
  );
}

function SimulatedNotice() {
  const t = useTranslations('lending.scoring');
  return <Alert tone="warning">{t('simulated')}</Alert>;
}

function ModelEditor({
  scoring,
  draft,
  setDraft,
}: Readonly<{ scoring: Scoring; draft: Parameter[]; setDraft: (next: Parameter[]) => void }>) {
  const t = useTranslations('lending.scoring');
  const ta = useTranslations('approval');
  const te = useTranslations('errors');
  const { can } = usePermissions();
  const feedback = useSaveFeedback();
  const save = useSaveScoringModel();
  const [reason, setReason] = useState('');
  const editable = can(lp('credit-scoring', 'update'));
  const totalWeight = draft.reduce((sum, p) => sum + p.weight, 0);
  const fieldOptions = scoring.catalogue.map((f) => ({
    value: f.key,
    label: `${f.label}${f.unit ? ` (${f.unit})` : ''} · ${f.group}`,
  }));
  const setParam = (i: number, patch: Partial<Parameter>) =>
    setDraft(draft.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const setRule = (i: number, r: number, patch: Partial<Rule>) =>
    setParam(i, {
      rules: draft[i]!.rules.map((rule, k) => (k === r ? { ...rule, ...patch } : rule)),
    });
  const changed = JSON.stringify(draft) !== JSON.stringify(scoring.model.parameters);

  return (
    <Section
      title={t('model.title')}
      description={t('model.help', { weight: totalWeight })}
      actions={
        editable ? (
          <Button
            size="sm"
            variant="outline"
            disabled={draft.length >= 20}
            onClick={() => setDraft([...draft, { field: '', weight: 10, rules: [] }])}
          >
            <Plus aria-hidden />
            {t('model.addParameter')}
          </Button>
        ) : undefined
      }
    >
      {draft.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('model.empty')}</p>
      ) : (
        <div className="space-y-3">
          {draft.map((param, i) => (
            <div key={i} className="space-y-2 rounded-control border border-border p-3">
              <div className="grid grid-cols-[1fr_7rem_auto] items-end gap-2">
                <div>
                  <Label className="text-xs">{t('model.field')}</Label>
                  <Select
                    aria-label={t('model.field')}
                    value={param.field || undefined}
                    placeholder={t('model.chooseField')}
                    disabled={!editable}
                    options={fieldOptions}
                    onValueChange={(field) => setParam(i, { field })}
                  />
                </div>
                <div>
                  <Label className="text-xs">{t('model.weight')}</Label>
                  <Input
                    type="number"
                    value={param.weight}
                    disabled={!editable}
                    onChange={(e) => setParam(i, { weight: e.target.valueAsNumber || 0 })}
                  />
                </div>
                {editable ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('model.removeParameter')}
                    onClick={() => setDraft(draft.filter((_, j) => j !== i))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                ) : null}
              </div>
              {param.rules.map((rule, r) => (
                <div
                  key={r}
                  className="grid grid-cols-[8rem_1fr_6rem_auto] items-center gap-2 ps-4"
                >
                  <Select
                    aria-label={t('model.operator')}
                    value={rule.operator}
                    disabled={!editable}
                    options={OPERATORS.map((o) => ({ value: o, label: t(`operators.${o}`) }))}
                    onValueChange={(operator) => setRule(i, r, { operator })}
                  />
                  <Input
                    aria-label={t('model.value')}
                    value={rule.value}
                    disabled={!editable}
                    placeholder={
                      rule.operator === 'between'
                        ? '20000,59999'
                        : rule.operator === 'in'
                          ? 'Retail,Food'
                          : ''
                    }
                    onChange={(e) => setRule(i, r, { value: e.target.value })}
                  />
                  <Input
                    aria-label={t('model.points')}
                    type="number"
                    value={rule.score}
                    disabled={!editable}
                    onChange={(e) => setRule(i, r, { score: e.target.valueAsNumber || 0 })}
                  />
                  {editable ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('model.removeRule')}
                      onClick={() => setParam(i, { rules: param.rules.filter((_, k) => k !== r) })}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                </div>
              ))}
              {editable ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ms-4"
                  onClick={() =>
                    setParam(i, {
                      rules: [
                        ...param.rules,
                        { field: param.field, operator: '>=', value: '', score: 0 },
                      ],
                    })
                  }
                >
                  <Plus aria-hidden />
                  {t('model.addRule')}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {editable && changed ? (
        <div className="mt-4 space-y-2">
          <Alert tone="info">{ta('requiresApproval')}</Alert>
          <Label htmlFor="model-reason" className="text-xs">
            {ta('reasonLabel')}
          </Label>
          <Input
            id="model-reason"
            value={reason}
            maxLength={1000}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDraft(scoring.model.parameters)}>
              {t('model.discard')}
            </Button>
            <Button
              loading={save.isPending}
              onClick={async () => {
                try {
                  const result = await save.mutateAsync({
                    providerId: scoring.providerId,
                    parameters: draft.map((p) => ({
                      field: p.field,
                      weight: p.weight,
                      rules: p.rules.map(({ operator, value, score }) => ({
                        operator,
                        value,
                        score,
                      })),
                    })),
                    reason,
                  });
                  feedback(result.data, t('model.saved'));
                } catch (error) {
                  toast.error(describeError(error, te).message);
                }
              }}
            >
              {t('model.save')}
            </Button>
          </div>
        </div>
      ) : null}
    </Section>
  );
}

function Preview({ providerId, draft }: Readonly<{ providerId: string; draft: Parameter[] }>) {
  const t = useTranslations('lending.scoring');
  const te = useTranslations('errors');
  const preview = usePreviewScore();
  const [phone, setPhone] = useState('');
  const result = preview.data?.data as ApiSchemas['LendingScorePreview'] | undefined;
  return (
    <Section title={t('preview.title')} description={t('preview.help')}>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await preview.mutateAsync({
              providerId,
              phone,
              parameters: draft.map((p) => ({
                field: p.field,
                weight: p.weight,
                rules: p.rules.map(({ operator, value, score }) => ({ operator, value, score })),
              })),
            });
          } catch (error) {
            toast.error(describeError(error, te).message);
          }
        }}
      >
        <div>
          <Label htmlFor="preview-phone" className="text-xs">
            {t('preview.phone')}
          </Label>
          <Input
            id="preview-phone"
            className="w-44"
            placeholder="0911223344"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          loading={preview.isPending}
          disabled={!phone.trim()}
        >
          {t('preview.run')}
        </Button>
      </form>
      {result ? (
        <div className="mt-4">
          <SubTable
            caption={t('preview.title')}
            data={result.breakdown}
            getRowId={(b) => b.parameter}
            columns={[
              { id: 'parameter', header: t('model.field'), cell: (b) => b.parameter },
              {
                id: 'rule',
                header: t('preview.matched'),
                className: 'text-xs text-muted-foreground',
                cell: (b) => b.matchedRule ?? t('preview.none'),
              },
              {
                id: 'points',
                header: t('model.points'),
                align: 'end',
                cell: (b) => `${b.points}/${b.weight}`,
              },
            ]}
            footer={
              <span className="font-semibold tabular">
                {t('preview.total', { total: result.total, max: result.maxPossible })}
              </span>
            }
          />
        </div>
      ) : null}
    </Section>
  );
}

function DataSets({ scoring }: Readonly<{ scoring: Scoring }>) {
  const t = useTranslations('lending.scoring');
  const locale = useLocale();
  const { can } = usePermissions();
  const [uploadTo, setUploadTo] = useState<DataSet | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <Section
      title={t('data.title')}
      description={t('data.help')}
      actions={
        can(lp('credit-scoring', 'create')) ? (
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">{set.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('data.rows', { count: set.rowCount })} ·{' '}
                    {set.columns.map((c) => `${c.name}${c.isIdentifier ? ' *' : ''}`).join(', ')}
                  </p>
                </div>
                {can(lp('credit-scoring', 'create')) ? (
                  <Button size="sm" variant="outline" onClick={() => setUploadTo(set)}>
                    <Upload aria-hidden />
                    {t('data.upload')}
                  </Button>
                ) : null}
              </div>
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
      <NewDataSetDialog
        providerId={scoring.providerId}
        open={creating}
        onClose={() => setCreating(false)}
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

interface ColumnDraft {
  name: string;
  type: 'string' | 'number' | 'date';
  isIdentifier: boolean;
}

function NewDataSetDialog({
  providerId,
  open,
  onClose,
}: Readonly<{ providerId: string; open: boolean; onClose: () => void }>) {
  const t = useTranslations('lending.scoring');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const create = useCreateDataSet();
  const [name, setName] = useState('');
  const [columns, setColumns] = useState<ColumnDraft[]>([
    { name: 'Phone', type: 'string', isIdentifier: true },
  ]);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<ColumnDraft>) =>
    setColumns(
      columns.map((c, j) =>
        j === i ? { ...c, ...patch } : patch.isIdentifier ? { ...c, isIdentifier: false } : c,
      ),
    );
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        size="lg"
        title={t('data.new')}
        description={t('data.newHelp')}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button
              loading={create.isPending}
              disabled={name.trim().length < 2 || columns.some((c) => !c.name.trim())}
              onClick={async () => {
                setError(null);
                try {
                  await create.mutateAsync({ providerId, name: name.trim(), columns });
                  toast.success(t('data.created'));
                  setName('');
                  onClose();
                } catch (e) {
                  setError(describeError(e, te).message);
                }
              }}
            >
              {tc('create')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="dataset-name">{t('data.name')}</Label>
            <Input
              id="dataset-name"
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          {columns.map((column, i) => (
            <div key={i} className="grid grid-cols-[1fr_8rem_auto_auto] items-center gap-2">
              <Input
                aria-label={t('data.column')}
                value={column.name}
                onChange={(e) => set(i, { name: e.target.value })}
              />
              <Select
                aria-label={t('data.type')}
                value={column.type}
                options={(['string', 'number', 'date'] as const).map((v) => ({
                  value: v,
                  label: t(`data.types.${v}`),
                }))}
                onValueChange={(type) => set(i, { type: type as ColumnDraft['type'] })}
              />
              <label className="flex items-center gap-1.5 text-xs">
                <Checkbox
                  checked={column.isIdentifier}
                  onCheckedChange={(on) => set(i, { isIdentifier: on === true })}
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
          ))}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setColumns([...columns, { name: '', type: 'string', isIdentifier: false }])
            }
          >
            <Plus aria-hidden />
            {t('data.addColumn')}
          </Button>
          {error ? <Alert tone="danger">{error}</Alert> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
