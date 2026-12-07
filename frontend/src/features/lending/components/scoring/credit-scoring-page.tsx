'use client';

import { Gauge, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { useSaveFeedback } from '@/shared/hooks/use-save-feedback';
import { Button } from '@/shared/ui/button';
import { Select } from '@/shared/ui/choice';
import { SubTable } from '@/shared/ui/data-table-detail';
import { Alert, PageSkeleton } from '@/shared/ui/feedback';
import { Input, Label } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { toast } from '@/shared/ui/toaster';
import { useCreditScoring, usePreviewScore, useSaveScoringModel } from '../../hooks/use-catalogue';
import { useUrlState } from '../../hooks/use-url-state';
import { lp } from '../../permissions';
import { ProviderPicker, useProviderChoice } from '../shared/provider-picker';
import { QueryError } from '../shared/query-error';
import { Section } from '../shared/section';
import { DataSets } from './data-sets';
import { operatorsFor, RuleValue } from './rule-value';

type Scoring = ApiSchemas['LendingCreditScoring'];
type Parameter = Scoring['model']['parameters'][number];
type Rule = Omit<Parameter['rules'][number], 'field'>;

/**
 * A provider's scoring model (fields, weights and point rules — a change waits
 * for a checker), the borrower data it can read (uploaded data sets, whose
 * columns are configured as in Gebeya), and a preview that scores one borrower
 * with the model on screen.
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
  const fieldOf = (key: string) => scoring.catalogue.find((f) => f.key === key);
  /** A new field keeps the rules it can take; a condition it cannot take is reset. */
  const chooseField = (i: number, field: string) => {
    const allowed = operatorsFor(fieldOf(field));
    setParam(i, {
      field,
      rules: draft[i]!.rules.map((rule) =>
        allowed.includes(rule.operator)
          ? { ...rule, field }
          : { ...rule, field, operator: allowed[0]!, value: '' },
      ),
    });
  };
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
                    onValueChange={(field) => chooseField(i, field)}
                  />
                </div>
                <div>
                  <Label className="text-xs">{t('model.weight')}</Label>
                  <Input
                    type="number"
                    aria-label={t('model.weight')}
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
                    options={operatorsFor(fieldOf(param.field)).map((o) => ({
                      value: o,
                      label: t(`operators.${o}`),
                    }))}
                    onValueChange={(operator) =>
                      // A range and a list are written differently: start the value afresh.
                      setRule(i, r, {
                        operator,
                        ...(operator === 'between' ||
                        rule.operator === 'between' ||
                        operator === 'in' ||
                        rule.operator === 'in'
                          ? { value: '' }
                          : {}),
                      })
                    }
                  />
                  <RuleValue
                    field={fieldOf(param.field)}
                    operator={rule.operator}
                    value={rule.value}
                    disabled={!editable}
                    onChange={(value) => setRule(i, r, { value })}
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
                        {
                          field: param.field,
                          operator: operatorsFor(fieldOf(param.field))[0]!,
                          value: '',
                          score: 0,
                        },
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
