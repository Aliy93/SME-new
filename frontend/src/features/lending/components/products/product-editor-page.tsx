'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useFieldArray, useForm, useFormContext, useWatch, type Resolver } from 'react-hook-form';
import { useSaveFeedback } from '@/shared/hooks/use-save-feedback';
import { Button } from '@/shared/ui/button';
import { Checkbox } from '@/shared/ui/choice';
import { Alert, PageSkeleton } from '@/shared/ui/feedback';
import { Form, FormGrid, FormRootError, SubmitButton, TextField } from '@/shared/ui/form';
import { NumberField, SelectField, SwitchField, TextareaField } from '@/shared/ui/form-fields';
import { Input, Label, Textarea } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { useProduct, useProductFormOptions, useSaveProduct } from '../../hooks/use-catalogue';
import { useMyScope } from '../../hooks/use-my-scope';
import { QueryError } from '../shared/query-error';
import { Section } from '../shared/section';
import {
  CYCLE_METRICS,
  PENALTY_TYPES,
  productBody,
  productDefaults,
  productSchema,
  type ProductFormInput,
  type ProductFormValues,
} from './product-schema';

/**
 * A new product or a change to a draft, saved at once (no borrower sees a
 * draft; its activation is what a checker approves), or a change to a live
 * product, which waits for a checker and applies to new loans only.
 */
export function ProductEditorPage({ id }: Readonly<{ id?: string }>) {
  const product = useProduct(id ?? '');
  const scope = useMyScope();
  if (id && product.isPending) return <PageSkeleton />;
  if (id && (product.error || !product.data)) {
    return <QueryError error={product.error} onRetry={() => product.refetch()} />;
  }
  if (scope.isPending) return <PageSkeleton />;
  return (
    <ProductEditor product={id ? product.data! : null} ownProvider={scope.data?.providerId ?? ''} />
  );
}

function ProductEditor({
  product,
  ownProvider,
}: Readonly<{
  product: NonNullable<ReturnType<typeof useProduct>['data']> | null;
  ownProvider: string;
}>) {
  const t = useTranslations('lending.products');
  const ta = useTranslations('approval');
  const tc = useTranslations('common');
  const tform = useTranslations('lending.form');
  const router = useRouter();
  const feedback = useSaveFeedback();
  const save = useSaveProduct();
  const [reason, setReason] = useState('');
  // A draft is shaped freely; only a live product's changes go to a checker.
  const draft = !product || product.status === 'DRAFT';
  const form = useForm<ProductFormInput, unknown, ProductFormValues>({
    resolver: zodResolver(productSchema) as Resolver<ProductFormInput, unknown, ProductFormValues>,
    defaultValues: productDefaults(product, ownProvider),
  });
  const back = product ? `/admin/products/${product.id}` : '/admin/products';

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <Link
              href={back}
              aria-label={tc('back')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            {product ? t('editor.editTitle', { name: product.name }) : t('editor.newTitle')}
          </span>
        }
        description={
          !product ? t('editor.newHelp') : draft ? t('editor.draftHelp') : t('editor.editHelp')
        }
      />
      <Form
        form={form}
        errorMessage={tform('failed')}
        onSubmit={async (values) => {
          const result = await save.mutateAsync({
            id: product?.id,
            version: product?.version,
            input: productBody(values),
            reason: draft ? undefined : reason,
          });
          feedback(result.data, draft ? t('editor.draftSaved') : t('editor.saved'));
          // A new draft opens on its own page, where it is activated.
          router.push(
            !product && typeof result.data === 'string' ? `/admin/products/${result.data}` : back,
          );
        }}
      >
        <ProductFields editing={!!product} scoped={!!ownProvider} />
        {draft ? null : (
          <Section title={ta('reasonLabel')} description={ta('requiresApproval')}>
            <Label htmlFor="product-reason" className="sr-only">
              {ta('reasonLabel')}
            </Label>
            <Textarea
              id="product-reason"
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={ta('reasonPlaceholder')}
            />
          </Section>
        )}
        <FormRootError referenceLabel={tc('reference')} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => router.push(back)}>
            {tc('cancel')}
          </Button>
          <SubmitButton>{draft ? t('editor.saveDraft') : tform('sendForApproval')}</SubmitButton>
        </div>
      </Form>
    </>
  );
}

function ProductFields({ editing, scoped }: Readonly<{ editing: boolean; scoped: boolean }>) {
  const t = useTranslations('lending.products');
  const form = useFormContext<ProductFormInput>();
  const [providerId, feeType, interestType, scoring] = useWatch({
    control: form.control,
    name: ['providerId', 'serviceFeeType', 'interestType', 'requiresScoring'],
  });
  const options = useProductFormOptions({ providerId });
  const opts = options.data;

  return (
    <div className="space-y-4">
      <Section title={t('editor.sections.product')}>
        <FormGrid columns={3}>
          <SelectField<ProductFormInput>
            name="providerId"
            label={t('fields.provider')}
            required
            disabled={editing || scoped}
            options={(opts?.providers ?? []).map((p) => ({ value: p.id, label: p.name }))}
          />
          <TextField<ProductFormInput>
            name="code"
            label={t('fields.code')}
            description={t('fields.codeHelp')}
            required
            disabled={editing}
            className="[&_input]:font-mono"
          />
          <TextField<ProductFormInput> name="name" label={t('fields.name')} required />
          <TextareaField<ProductFormInput>
            name="description"
            label={t('fields.description')}
            className="col-span-full"
            rows={2}
          />
        </FormGrid>
      </Section>

      <Section title={t('editor.sections.pricing')} description={t('editor.pricingHelp')}>
        <FormGrid columns={3}>
          <TextField<ProductFormInput>
            name="minAmount"
            label={t('fields.minAmount')}
            required
            inputMode="decimal"
          />
          <TextField<ProductFormInput>
            name="maxAmount"
            label={t('fields.maxAmount')}
            required
            inputMode="decimal"
          />
          <span />
          <NumberField<ProductFormInput>
            name="durationDays"
            label={t('fields.durationDays')}
            required
          />
          <NumberField<ProductFormInput>
            name="installmentCount"
            label={t('fields.installments')}
            description={t('fields.installmentsHelp')}
            required
          />
          <span />
          <SelectField<ProductFormInput>
            name="serviceFeeType"
            label={t('fields.serviceFee')}
            options={(['NONE', 'FIXED', 'PERCENT'] as const).map((v) => ({
              value: v,
              label: t(`feeTypes.${v}`),
            }))}
          />
          {feeType === 'NONE' ? (
            <span />
          ) : (
            <TextField<ProductFormInput>
              name="serviceFeeValue"
              label={feeType === 'PERCENT' ? t('fields.feePercent') : t('fields.feeAmount')}
              required
              inputMode="decimal"
            />
          )}
          <span />
          <SelectField<ProductFormInput>
            name="interestType"
            label={t('fields.interest')}
            options={(['NONE', 'FIXED_DAILY', 'PERCENT_DAILY'] as const).map((v) => ({
              value: v,
              label: t(`interestTypes.${v}`),
            }))}
          />
          {interestType === 'NONE' ? (
            <span />
          ) : (
            <TextField<ProductFormInput>
              name="interestValue"
              label={
                interestType === 'PERCENT_DAILY' ? t('fields.ratePerDay') : t('fields.amountPerDay')
              }
              required
              inputMode="decimal"
            />
          )}
          {interestType === 'PERCENT_DAILY' ? (
            <SelectField<ProductFormInput>
              name="interestBasis"
              label={t('fields.interestBasis')}
              options={[
                { value: 'SIMPLE', label: t('basis.SIMPLE') },
                { value: 'COMPOUND', label: t('basis.COMPOUND') },
              ]}
            />
          ) : (
            <span />
          )}
          <SwitchField<ProductFormInput>
            name="accrueInterestAfterMaturity"
            label={t('fields.afterMaturity')}
            description={t('fields.afterMaturityHelp')}
            className="col-span-full"
          />
        </FormGrid>
      </Section>

      <PenaltyRules />

      <Section title={t('editor.sections.rules')}>
        <FormGrid columns={2}>
          <SwitchField<ProductFormInput>
            name="requiresReview"
            label={t('fields.requiresReview')}
            description={t('fields.requiresReviewHelp')}
          />
          <SwitchField<ProductFormInput>
            name="allowConcurrentLoans"
            label={t('fields.concurrent')}
            description={t('fields.concurrentHelp')}
          />
          <SwitchField<ProductFormInput>
            name="requiresScoring"
            label={t('fields.requiresScoring')}
            description={t('fields.requiresScoringHelp')}
          />
          <SelectField<ProductFormInput>
            name="eligibilityListId"
            label={t('fields.list')}
            description={t('fields.listHelp')}
            placeholder={t('fields.anyone')}
            options={[
              { value: '', label: t('fields.anyone') },
              ...(opts?.lists ?? [])
                .filter((l) => l.providerId === providerId)
                .map((l) => ({
                  value: l.id,
                  label: t('fields.listOption', { name: l.name, count: l.entryCount }),
                })),
            ]}
          />
        </FormGrid>
      </Section>

      <Documents
        bankDocuments={opts?.bankDocuments ?? []}
        types={(opts?.documentTypes ?? []).filter(
          (d) => d.providerId === providerId && d.status === 'ACTIVE',
        )}
      />
      <DataConditions />
      {scoring ? <LoanCycle /> : null}
    </div>
  );
}

function PenaltyRules() {
  const t = useTranslations('lending.products');
  const form = useFormContext<ProductFormInput>();
  const rules = useFieldArray({ control: form.control, name: 'penaltyRules' });
  return (
    <Section
      title={t('editor.sections.penalties')}
      description={t('editor.penaltiesHelp')}
      actions={
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={rules.fields.length >= 10}
          onClick={() =>
            rules.append({ fromDay: 1, toDay: null, type: 'FIXED', value: '0', frequency: 'DAILY' })
          }
        >
          <Plus aria-hidden />
          {t('editor.addRule')}
        </Button>
      }
    >
      {rules.fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('editor.noPenalties')}</p>
      ) : (
        <div className="space-y-3">
          {rules.fields.map((field, i) => (
            <div
              key={field.id}
              className="grid grid-cols-2 items-end gap-3 rounded-control border border-border p-3 md:grid-cols-6"
            >
              <NumberField<ProductFormInput>
                name={`penaltyRules.${i}.fromDay`}
                label={t('penalty.fromDay')}
                required
              />
              <NumberField<ProductFormInput>
                name={`penaltyRules.${i}.toDay`}
                label={t('penalty.toDay')}
                description={t('penalty.toDayHelp')}
              />
              <SelectField<ProductFormInput>
                name={`penaltyRules.${i}.type`}
                label={t('penalty.type')}
                options={PENALTY_TYPES.map((v) => ({ value: v, label: t(`penaltyTypes.${v}`) }))}
              />
              <TextField<ProductFormInput>
                name={`penaltyRules.${i}.value`}
                label={t('penalty.value')}
                inputMode="decimal"
                required
              />
              <SelectField<ProductFormInput>
                name={`penaltyRules.${i}.frequency`}
                label={t('penalty.frequency')}
                options={[
                  { value: 'DAILY', label: t('penalty.daily') },
                  { value: 'ONCE', label: t('penalty.once') },
                ]}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('editor.removeRule')}
                onClick={() => rules.remove(i)}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

/**
 * The product's own documents, chosen from its provider's, under what the bank
 * asks: of every borrower, and — by the size of the product as typed — of
 * borrowers of larger loans only.
 */
function Documents({
  bankDocuments,
  types,
}: Readonly<{
  bankDocuments: Array<{ name: string; askAboveAmount: string | null }>;
  types: Array<{ id: string; name: string }>;
}>) {
  const t = useTranslations('lending.products');
  const form = useFormContext<ProductFormInput>();
  const selected = useWatch({ control: form.control, name: 'documentTypeIds' });
  const maxAmount = Number(useWatch({ control: form.control, name: 'maxAmount' })) || 0;
  const always = bankDocuments.filter((d) => d.askAboveAmount === null).map((d) => d.name);
  const limited = bankDocuments.filter((d) => d.askAboveAmount !== null);
  const above = limited.filter((d) => maxAmount > Number(d.askAboveAmount)).map((d) => d.name);
  const below = limited.filter((d) => maxAmount <= Number(d.askAboveAmount)).map((d) => d.name);
  const toggle = (id: string, on: boolean) =>
    form.setValue('documentTypeIds', on ? [...selected, id] : selected.filter((d) => d !== id), {
      shouldDirty: true,
    });
  return (
    <Section title={t('editor.sections.documents')} description={t('editor.documentsHelp')}>
      {always.length || above.length || below.length ? (
        <div className="mb-3 space-y-1 text-xs text-muted-foreground">
          {always.length ? <p>{t('editor.bankDocuments', { names: always.join(', ') })}</p> : null}
          {above.length ? (
            <p>{t('editor.bankDocumentsAbove', { names: above.join(', ') })}</p>
          ) : null}
          {below.length ? (
            <p>{t('editor.bankDocumentsBelow', { names: below.join(', ') })}</p>
          ) : null}
        </div>
      ) : null}
      {types.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('editor.noProviderDocuments')}</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {types.map((type) => (
            <label
              key={type.id}
              className="flex items-center gap-2 rounded-control border border-border px-3 py-2 text-sm"
            >
              <Checkbox
                checked={selected.includes(type.id)}
                onCheckedChange={(on) => toggle(type.id, on === true)}
              />
              {type.name}
            </label>
          ))}
        </div>
      )}
    </Section>
  );
}

function DataConditions() {
  const t = useTranslations('lending.products');
  const form = useFormContext<ProductFormInput>();
  const rows = useFieldArray({ control: form.control, name: 'eligibilityFilter' });
  return (
    <Section
      title={t('editor.sections.conditions')}
      description={t('editor.conditionsHelp')}
      actions={
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => rows.append({ field: '', values: '' })}
        >
          <Plus aria-hidden />
          {t('editor.addCondition')}
        </Button>
      }
    >
      {rows.fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('editor.noConditions')}</p>
      ) : (
        <div className="space-y-2">
          {rows.fields.map((field, i) => (
            <div key={field.id} className="grid grid-cols-[1fr_2fr_auto] items-end gap-2">
              <TextField<ProductFormInput>
                name={`eligibilityFilter.${i}.field`}
                label={t('editor.conditionField')}
              />
              <TextField<ProductFormInput>
                name={`eligibilityFilter.${i}.values`}
                label={t('editor.conditionValues')}
                placeholder="Retail, Food"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('editor.removeCondition')}
                onClick={() => rows.remove(i)}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

/** Score grades down, cycles across: the share of the tier amount a borrower may take. */
function LoanCycle() {
  const t = useTranslations('lending.products');
  const form = useFormContext<ProductFormInput>();
  const [enabled, starts, grades] = useWatch({
    control: form.control,
    name: ['cycleEnabled', 'cycleStarts', 'cycleGrades'],
  });
  const errors = form.formState.errors;
  const setStarts = (next: number[], nextGrades = grades) => {
    form.setValue('cycleStarts', next, { shouldDirty: true, shouldValidate: true });
    form.setValue('cycleGrades', nextGrades, { shouldDirty: true });
  };
  const addCycle = () =>
    setStarts(
      [...starts, (starts[starts.length - 1] ?? 0) + 2],
      grades.map((g) => ({
        ...g,
        percents: [...g.percents, g.percents[g.percents.length - 1] ?? 100],
      })),
    );
  const removeCycle = (index: number) =>
    setStarts(
      starts.filter((_, i) => i !== index),
      grades.map((g) => ({ ...g, percents: g.percents.filter((_, i) => i !== index) })),
    );
  const setGrades = (next: typeof grades) =>
    form.setValue('cycleGrades', next, { shouldDirty: true });

  return (
    <Section title={t('cycle.title')} description={t('cycle.help')}>
      <FormGrid columns={3}>
        <SwitchField<ProductFormInput> name="cycleEnabled" label={t('cycle.enabled')} />
        <SelectField<ProductFormInput>
          name="cycleMetric"
          label={t('cycle.metric')}
          options={CYCLE_METRICS.map((m) => ({ value: m, label: t(`cycle.metrics.${m}`) }))}
        />
        <SwitchField<ProductFormInput> name="cycleLateSetsBack" label={t('cycle.lateSetsBack')} />
      </FormGrid>
      {enabled ? (
        <div className="mt-4 overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th className="p-1 text-start text-xs text-muted-foreground">{t('cycle.grade')}</th>
                <th className="p-1 text-start text-xs text-muted-foreground">
                  {t('cycle.minScore')}
                </th>
                {starts.map((start, i) => (
                  <th key={i} className="p-1 text-xs font-normal text-muted-foreground">
                    <span className="flex items-center gap-1">
                      {t('cycle.from')}
                      <Input
                        aria-label={t('cycle.startOf', { n: i + 1 })}
                        type="number"
                        className="h-8 w-16 text-end"
                        value={start}
                        disabled={i === 0}
                        onChange={(e) =>
                          setStarts(
                            starts.map((s, j) => (j === i ? e.target.valueAsNumber || 0 : s)),
                          )
                        }
                      />
                      {i > 0 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('cycle.removeCycle')}
                          onClick={() => removeCycle(i)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      ) : null}
                    </span>
                  </th>
                ))}
                <th className="p-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={starts.length >= 10}
                    onClick={addCycle}
                  >
                    <Plus aria-hidden />
                    {t('cycle.addCycle')}
                  </Button>
                </th>
              </tr>
            </thead>
            <tbody>
              {grades.map((grade, g) => (
                <tr key={g}>
                  <td className="p-1">
                    <Input
                      aria-label={t('cycle.grade')}
                      className="h-8 w-28"
                      value={grade.label}
                      onChange={(e) =>
                        setGrades(
                          grades.map((row, j) =>
                            j === g ? { ...row, label: e.target.value } : row,
                          ),
                        )
                      }
                    />
                  </td>
                  <td className="p-1">
                    <Input
                      aria-label={t('cycle.minScore')}
                      type="number"
                      className="h-8 w-20 text-end"
                      value={grade.minScore}
                      onChange={(e) =>
                        setGrades(
                          grades.map((row, j) =>
                            j === g ? { ...row, minScore: e.target.valueAsNumber || 0 } : row,
                          ),
                        )
                      }
                    />
                  </td>
                  {starts.map((_, c) => (
                    <td key={c} className="p-1">
                      <span className="flex items-center gap-1">
                        <Input
                          aria-label={t('cycle.percentOf', { grade: grade.label, n: c + 1 })}
                          type="number"
                          className="h-8 w-20 text-end"
                          value={grade.percents[c] ?? 100}
                          onChange={(e) =>
                            setGrades(
                              grades.map((row, j) =>
                                j === g
                                  ? {
                                      ...row,
                                      percents: starts.map((__, k) =>
                                        k === c
                                          ? e.target.valueAsNumber || 0
                                          : (row.percents[k] ?? 100),
                                      ),
                                    }
                                  : row,
                              ),
                            )
                          }
                        />
                        %
                      </span>
                    </td>
                  ))}
                  <td className="p-1">
                    {grades.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('cycle.removeGrade')}
                        onClick={() => setGrades(grades.filter((_, j) => j !== g))}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-2"
            disabled={grades.length >= 10}
            onClick={() =>
              setGrades([
                ...grades,
                {
                  label: '',
                  minScore: (grades[grades.length - 1]?.minScore ?? 0) + 10,
                  percents: starts.map(() => 100),
                },
              ])
            }
          >
            <Plus aria-hidden />
            {t('cycle.addGrade')}
          </Button>
          {errors.cycleStarts || errors.cycleGrades ? (
            <Alert tone="danger" className="mt-2">
              {t('cycle.invalid')}
            </Alert>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}
