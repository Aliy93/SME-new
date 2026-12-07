'use client';

import { ArrowLeft, Calculator, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { isApiClientError } from '@/shared/errors/api-client-error';
import { describeError } from '@/shared/errors/error-messages';
import { useSaveFeedback } from '@/shared/hooks/use-save-feedback';
import { formatDate } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import { SubTable } from '@/shared/ui/data-table-detail';
import { Alert, PageSkeleton } from '@/shared/ui/feedback';
import { Input, Label } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { toast } from '@/shared/ui/toaster';
import {
  useProduct,
  useQuoteProduct,
  useReplaceProductTiers,
  useSetProductStatus,
} from '../../hooks/use-catalogue';
import { useMoney } from '../../hooks/use-money';
import { lp } from '../../permissions';
import { ActionDialog } from '../shared/action-dialog';
import { LendingStatus } from '../shared/lending-status';
import { QueryError } from '../shared/query-error';
import { Facts, Section } from '../shared/section';

type Product = ApiSchemas['LendingProduct'];
type Tier = Product['tiers'][number];

/** One product: its pricing and rules, its score tiers, and what a loan would cost. */
export function ProductDetailPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.products');
  const { can } = usePermissions();
  const product = useProduct(id);
  const setStatus = useSetProductStatus();

  if (product.isPending) return <PageSkeleton />;
  if (product.error || !product.data)
    return <QueryError error={product.error} onRetry={() => product.refetch()} />;
  const p = product.data;
  const canUpdate = can(lp('products', 'update'));
  const next = p.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin/products"
              aria-label={t('back')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            {p.name}
            <LendingStatus status={p.status} />
          </span>
        }
        description={<span className="font-mono">{p.code}</span>}
        actions={
          canUpdate ? (
            <>
              <Button variant="outline" asChild>
                <Link href={`/admin/products/${p.id}/edit`}>
                  <Pencil aria-hidden />
                  {t('edit')}
                </Link>
              </Button>
              <ActionDialog
                trigger={{
                  label: next === 'ACTIVE' ? t('status.activate') : t('status.deactivate'),
                  icon: <Power aria-hidden />,
                  tone: next === 'INACTIVE' ? 'danger' : undefined,
                }}
                title={next === 'ACTIVE' ? t('status.activateTitle') : t('status.deactivateTitle')}
                description={
                  next === 'INACTIVE'
                    ? t('status.deactivateHelp')
                    : p.status === 'DRAFT'
                      ? t('status.launchHelp')
                      : t('status.activateHelp')
                }
                needsApproval
                successMessage={t('status.done')}
                fields={[]}
                onSubmit={() => setStatus.mutateAsync({ id, status: next })}
              />
            </>
          ) : undefined
        }
      />
      <div className="space-y-4">
        {p.status === 'DRAFT' ? <Alert tone="info">{t('draftHelp')}</Alert> : null}
        <Overview product={p} />
        <Tiers product={p} editable={canUpdate} />
        <QuoteCalculator product={p} />
      </div>
    </>
  );
}

function Overview({ product: p }: Readonly<{ product: Product }>) {
  const t = useTranslations('lending.products');
  const tc = useTranslations('common');
  const yes = (on: boolean) => (on ? tc('yes') : tc('no'));
  return (
    <Section title={t('editor.sections.pricing')}>
      <Facts
        columns={4}
        items={[
          { label: t('fields.minAmount'), value: p.minAmount },
          { label: t('fields.maxAmount'), value: p.maxAmount },
          { label: t('fields.durationDays'), value: p.durationDays },
          { label: t('fields.installments'), value: p.installmentCount },
          {
            label: t('fields.serviceFee'),
            value:
              p.serviceFeeType === 'NONE'
                ? t('feeTypes.NONE')
                : `${p.serviceFeeValue}${p.serviceFeeType === 'PERCENT' ? '%' : ''}`,
          },
          {
            label: t('fields.interest'),
            value:
              p.interestType === 'NONE'
                ? t('interestTypes.NONE')
                : `${p.interestValue}${p.interestType === 'PERCENT_DAILY' ? '%' : ''} · ${t(`basis.${p.interestBasis}`)}`,
          },
          { label: t('fields.afterMaturity'), value: yes(p.accrueInterestAfterMaturity) },
          { label: t('fields.requiresReview'), value: yes(p.requiresReview) },
          { label: t('fields.concurrent'), value: yes(p.allowConcurrentLoans) },
          { label: t('fields.requiresScoring'), value: yes(p.requiresScoring) },
          { label: t('penaltyCount'), value: p.penaltyRules.length },
          {
            label: t('fields.list'),
            value: p.eligibilityListId ? t('restricted') : t('fields.anyone'),
          },
        ]}
      />
      {p.description ? <p className="mt-4 text-sm text-muted-foreground">{p.description}</p> : null}
    </Section>
  );
}

function Tiers({ product, editable }: Readonly<{ product: Product; editable: boolean }>) {
  const t = useTranslations('lending.products');
  const ta = useTranslations('approval');
  const te = useTranslations('errors');
  const feedback = useSaveFeedback();
  const replace = useReplaceProductTiers();
  const [draft, setDraft] = useState<Tier[] | null>(null);
  // Each box carries its column's name, so a screen reader says what it is.
  const fieldId = useId();
  // What the server found wrong with each box ("1.minScore"), shown under it.
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  // A draft product's tiers are saved at once; a live product's wait for a checker.
  const isDraft = product.status === 'DRAFT';
  const rows = draft ?? product.tiers;
  const set = (i: number, patch: Partial<Tier>) =>
    setDraft(rows.map((row, j) => (j === i ? { ...row, ...patch } : row)));

  return (
    <Section
      title={t('tiers.title')}
      description={product.requiresScoring ? t('tiers.help') : t('tiers.unused')}
      actions={
        editable && !draft ? (
          <Button size="sm" variant="outline" onClick={() => setDraft(product.tiers)}>
            <Pencil aria-hidden />
            {t('tiers.edit')}
          </Button>
        ) : undefined
      }
    >
      {draft ? (
        <div className="space-y-3">
          {rows.map((row, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
              <div>
                <Label htmlFor={`${fieldId}-${i}-min`} className="text-xs">
                  {t('tiers.minScore')}
                </Label>
                <Input
                  id={`${fieldId}-${i}-min`}
                  aria-invalid={issues[`${i}.minScore`] ? true : undefined}
                  aria-describedby={issues[`${i}.minScore`] ? `${fieldId}-${i}-min-err` : undefined}
                  type="number"
                  value={row.minScore}
                  onChange={(e) => set(i, { minScore: e.target.valueAsNumber || 0 })}
                />
                <TierIssue id={`${fieldId}-${i}-min-err`} message={issues[`${i}.minScore`]} />
              </div>
              <div>
                <Label htmlFor={`${fieldId}-${i}-max`} className="text-xs">
                  {t('tiers.maxScore')}
                </Label>
                <Input
                  id={`${fieldId}-${i}-max`}
                  aria-invalid={issues[`${i}.maxScore`] ? true : undefined}
                  aria-describedby={issues[`${i}.maxScore`] ? `${fieldId}-${i}-max-err` : undefined}
                  type="number"
                  value={row.maxScore}
                  onChange={(e) => set(i, { maxScore: e.target.valueAsNumber || 0 })}
                />
                <TierIssue id={`${fieldId}-${i}-max-err`} message={issues[`${i}.maxScore`]} />
              </div>
              <div>
                <Label htmlFor={`${fieldId}-${i}-amount`} className="text-xs">
                  {t('tiers.maxAmount')}
                </Label>
                <Input
                  id={`${fieldId}-${i}-amount`}
                  aria-invalid={issues[`${i}.maxAmount`] ? true : undefined}
                  aria-describedby={
                    issues[`${i}.maxAmount`] ? `${fieldId}-${i}-amount-err` : undefined
                  }
                  inputMode="decimal"
                  value={row.maxAmount}
                  onChange={(e) => set(i, { maxAmount: e.target.value })}
                />
                <TierIssue id={`${fieldId}-${i}-amount-err`} message={issues[`${i}.maxAmount`]} />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('tiers.remove')}
                onClick={() => {
                  setDraft(rows.filter((_, j) => j !== i));
                  setIssues({});
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setDraft([
                ...rows,
                {
                  minScore: (rows[rows.length - 1]?.maxScore ?? -1) + 1,
                  maxScore: 100,
                  maxAmount: product.maxAmount,
                },
              ])
            }
          >
            <Plus aria-hidden />
            {t('tiers.add')}
          </Button>
          {isDraft ? null : (
            <div className="space-y-1">
              <Label htmlFor="tiers-reason" className="text-xs">
                {ta('reasonLabel')}
              </Label>
              <Input
                id="tiers-reason"
                value={reason}
                maxLength={1000}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setDraft(null);
                setIssues({});
              }}
            >
              {t('tiers.cancel')}
            </Button>
            <Button
              loading={replace.isPending}
              onClick={async () => {
                setIssues({});
                try {
                  const result = await replace.mutateAsync({
                    id: product.id,
                    tiers: rows,
                    reason: isDraft ? undefined : reason,
                  });
                  feedback(result.data, t('tiers.saved'));
                  setDraft(null);
                } catch (error) {
                  const byField = isApiClientError(error)
                    ? Object.fromEntries(
                        error.fieldIssues.map((issue) => [issue.field, issue.message]),
                      )
                    : {};
                  setIssues(byField);
                  // The boxes say what is wrong; the toast says that something is.
                  toast.error(describeError(error, te).message);
                }
              }}
            >
              {isDraft ? t('tiers.saveDraft') : t('tiers.save')}
            </Button>
          </div>
        </div>
      ) : (
        <SubTable
          caption={t('tiers.title')}
          data={product.tiers}
          getRowId={(r) => `${r.minScore}-${r.maxScore}`}
          emptyText={t('tiers.none')}
          columns={[
            {
              id: 'range',
              header: t('tiers.scores'),
              cell: (r) => `${r.minScore} – ${r.maxScore}`,
            },
            {
              id: 'max',
              header: t('tiers.maxAmount'),
              align: 'end',
              cell: (r) => <span className="tabular">{r.maxAmount}</span>,
            },
          ]}
        />
      )}
    </Section>
  );
}

function QuoteCalculator({ product }: Readonly<{ product: Product }>) {
  const t = useTranslations('lending.products');
  const te = useTranslations('errors');
  const locale = useLocale();
  const money = useMoney();
  const quote = useQuoteProduct();
  const [amount, setAmount] = useState(product.minAmount);
  const result = quote.data?.data as ApiSchemas['LendingQuote'] | undefined;
  return (
    <Section title={t('quote.title')} description={t('quote.help')}>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await quote.mutateAsync({ id: product.id, amount });
          } catch (error) {
            toast.error(describeError(error, te).message);
          }
        }}
      >
        <div>
          <Label htmlFor="quote-amount" className="text-xs">
            {t('quote.amount')}
          </Label>
          <Input
            id="quote-amount"
            inputMode="decimal"
            className="w-40"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" loading={quote.isPending}>
          <Calculator aria-hidden />
          {t('quote.run')}
        </Button>
      </form>
      {result ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Facts
            columns={2}
            items={[
              {
                label: t('quote.principal'),
                value: money(result.principal, result.currency),
              },
              { label: t('quote.fee'), value: money(result.fee) },
              { label: t('quote.taxOnFee'), value: money(result.taxOnFee) },
              { label: t('quote.interest'), value: money(result.interest) },
              { label: t('quote.taxOnInterest'), value: money(result.taxOnInterest) },
              {
                label: t('quote.total'),
                value: <strong>{money(result.totalRepayable)}</strong>,
              },
              { label: t('quote.disbursed'), value: formatDate(result.disbursementDate, locale) },
              { label: t('quote.maturity'), value: formatDate(result.maturityDate, locale) },
            ]}
          />
          <SubTable
            caption={t('quote.schedule')}
            data={result.schedule}
            getRowId={(r) => String(r.number)}
            columns={[
              { id: 'n', header: '#', cell: (r) => r.number },
              { id: 'due', header: t('quote.due'), cell: (r) => formatDate(r.dueDate, locale) },
              {
                id: 'principal',
                header: t('quote.principal'),
                align: 'end',
                cell: (r) => money(r.principal),
              },
              {
                id: 'payment',
                header: t('quote.payment'),
                align: 'end',
                cell: (r) => money(r.amount),
              },
            ]}
          />
        </div>
      ) : null}
    </Section>
  );
}

/** The server's message about one tier box, under it. */
function TierIssue({ id, message }: Readonly<{ id: string; message?: string }>) {
  return message ? (
    <p id={id} role="alert" className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  ) : null;
}
