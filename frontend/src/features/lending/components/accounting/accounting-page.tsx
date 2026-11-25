'use client';

import {
  BookOpenCheck,
  CheckCircle2,
  Coins,
  Landmark,
  Receipt,
  TriangleAlert,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { formatDate } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { SubTable } from '@/shared/ui/data-table-detail';
import { Alert, PageSkeleton } from '@/shared/ui/feedback';
import { Input, Label } from '@/shared/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/menu';
import { PageHeader } from '@/shared/ui/page-header';
import { StatStrip } from '@/shared/ui/stat-strip';
import { toast } from '@/shared/ui/toaster';
import {
  useAccountingOverview,
  useAccountingProviders,
  useJournals,
  useLedgerAccounts,
  useLedgerVerification,
  useRequestCapital,
  useRequestTaxRemittance,
  useRunAccruals,
  useTrialBalance,
} from '../../hooks/use-accounting';
import { useMoney } from '../../hooks/use-money';
import { useUrlState, type UrlState } from '../../hooks/use-url-state';
import { isoToday } from '../../lib/format';
import { lp } from '../../permissions';
import { ActionDialog } from '../shared/action-dialog';
import { DateRangeFilter, rangeOf } from '../shared/date-range-filter';
import { ExportMenu } from '../shared/export-menu';
import { FilterSelect } from '../shared/filter-select';
import { LendingTable } from '../shared/lending-table';
import { JournalEntry } from '../loans/loan-detail-page';
import { Money } from '../shared/money';
import { QueryError } from '../shared/query-error';
import { Section } from '../shared/section';
import { CollectionTransfers } from './collection-transfers';

const TABS = ['accounts', 'journals', 'transfers', 'trial-balance', 'verification'] as const;
const JOURNAL_TYPES = [
  'CAPITAL',
  'DISBURSEMENT',
  'ACCRUAL',
  'REPAYMENT',
  'REVERSAL',
  'WRITE_OFF',
  'REFUND',
  'TAX_REMITTANCE',
  'ADJUSTMENT',
  'COLLECTION',
  'COLLECTION_TRANSFER',
] as const;

/**
 * The books of one provider: chart of accounts, journals, trial balance and
 * the checks that prove the ledger matches the loans, and the register of
 * collected income transferred out. Journals never change; corrections are
 * reversing entries. Capital, remittances and transfers wait for a checker.
 */
export function AccountingPage() {
  const t = useTranslations('lending.accounting');
  const te = useTranslations('errors');
  const { can } = usePermissions();
  const money = useMoney();
  const url = useUrlState();
  const providers = useAccountingProviders();
  const list = providers.data ?? [];
  const chosen = url.get('providerId');
  const providerId = list.some((p) => p.id === chosen) ? chosen : (list[0]?.id ?? '');
  useEffect(() => {
    if (!chosen && providerId) url.set({ providerId });
  }, [chosen, providerId, url]);
  const overview = useAccountingOverview(providerId);
  const capital = useRequestCapital();
  const remit = useRequestTaxRemittance();
  const accrue = useRunAccruals();
  const tab = (TABS as readonly string[]).includes(url.get('tab')) ? url.get('tab') : 'accounts';
  const funds = overview.data?.funds;

  if (providers.isPending) return <PageSkeleton />;
  if (providers.error) {
    return <QueryError error={providers.error} onRetry={() => providers.refetch()} />;
  }
  if (!providerId) return <Alert tone="info">{t('noProviders')}</Alert>;

  return (
    <>
      <PageHeader
        icon={<BookOpenCheck />}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            {list.length > 1 ? (
              <FilterSelect
                label={t('provider')}
                value={providerId}
                onChange={(next) => url.set({ providerId: next })}
                options={list.map((p) => ({ value: p.id, label: p.name }))}
                className="w-56"
              />
            ) : null}
            {can(lp('accounting', 'create')) ? (
              <>
                <ActionDialog
                  trigger={{ label: t('capital.action'), icon: <Coins aria-hidden /> }}
                  title={t('capital.title')}
                  description={t('capital.help')}
                  needsApproval
                  successMessage={t('capital.done')}
                  fields={[
                    {
                      name: 'direction',
                      label: t('capital.direction'),
                      kind: 'select',
                      required: true,
                      defaultValue: 'INJECT',
                      options: [
                        { value: 'INJECT', label: t('capital.inject') },
                        { value: 'WITHDRAW', label: t('capital.withdraw') },
                      ],
                    },
                    { name: 'amount', label: t('amount'), kind: 'amount', required: true },
                    {
                      name: 'reference',
                      label: t('capital.reference'),
                      required: true,
                      minLength: 3,
                      maxLength: 60,
                    },
                    { name: 'note', label: t('note'), maxLength: 500 },
                  ]}
                  onSubmit={(v) =>
                    capital.mutateAsync({
                      providerId,
                      direction: v.direction as 'INJECT' | 'WITHDRAW',
                      amount: v.amount!,
                      reference: v.reference!,
                      note: v.note || undefined,
                    })
                  }
                />
                <ActionDialog
                  trigger={{ label: t('tax.action'), icon: <Receipt aria-hidden /> }}
                  title={t('tax.title')}
                  description={t('tax.help', { amount: money(overview.data?.taxPayable) })}
                  needsApproval
                  successMessage={t('tax.done')}
                  fields={[
                    { name: 'amount', label: t('amount'), kind: 'amount', required: true },
                    {
                      name: 'reference',
                      label: t('tax.reference'),
                      required: true,
                      minLength: 3,
                      maxLength: 60,
                    },
                  ]}
                  onSubmit={(v) =>
                    remit.mutateAsync({ providerId, amount: v.amount!, reference: v.reference! })
                  }
                />
              </>
            ) : null}
            {can(lp('accounting', 'update')) ? (
              <Button
                variant="outline"
                loading={accrue.isPending}
                onClick={async () => {
                  try {
                    const result = await accrue.mutateAsync();
                    toast.success(result.message ?? t('accrued'));
                  } catch (error) {
                    toast.error(describeError(error, te).message);
                  }
                }}
              >
                {t('runAccruals')}
              </Button>
            ) : null}
          </>
        }
      />

      <StatStrip
        className="mb-4"
        items={[
          { id: 'cash', label: t('cash'), value: money(funds?.cash), icon: <Wallet /> },
          {
            id: 'reserved',
            label: t('reserved'),
            value: money(funds?.reserved),
            icon: <Landmark />,
          },
          {
            id: 'available',
            label: t('available'),
            value: money(funds?.available),
            icon: <Coins />,
            tone: 'success',
          },
          {
            id: 'tax',
            label: t('taxPayable'),
            value: money(overview.data?.taxPayable),
            icon: <Receipt />,
          },
        ]}
      />

      <Tabs
        value={tab}
        onValueChange={(next) =>
          url.set({ tab: next, page: null, status: null, component: null, type: null })
        }
      >
        <TabsList className="mb-4 overflow-x-auto">
          {TABS.map((key) => (
            <TabsTrigger key={key} value={key}>
              {t(`tabs.${key}`)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {tab === 'accounts' ? <Accounts providerId={providerId} /> : null}
      {tab === 'journals' ? <Journals providerId={providerId} url={url} /> : null}
      {tab === 'transfers' ? <CollectionTransfers providerId={providerId} url={url} /> : null}
      {tab === 'trial-balance' ? <TrialBalance providerId={providerId} url={url} /> : null}
      {tab === 'verification' ? <Verification providerId={providerId} /> : null}
    </>
  );
}

type Account = ApiSchemas['LendingLedgerAccount'];

function Accounts({ providerId }: Readonly<{ providerId: string }>) {
  const t = useTranslations('lending.accounting');
  const accounts = useLedgerAccounts(providerId);
  const columns: DataTableColumn<Account>[] = [
    {
      id: 'code',
      header: t('code'),
      width: 100,
      cell: (a) => <span className="font-mono">{a.code}</span>,
    },
    {
      id: 'name',
      header: t('account'),
      hideable: false,
      cell: (a) => (
        <Link
          href={`/admin/accounting/accounts/${a.id}`}
          className="text-primary-text hover:underline"
        >
          {a.name}
        </Link>
      ),
    },
    { id: 'type', header: t('type'), cell: (a) => t(`accountTypes.${a.type}`) },
    {
      id: 'balance',
      header: t('balance'),
      align: 'end',
      cell: (a) => <Money value={a.balance} strong muted />,
    },
  ];
  return (
    <LendingTable
      caption={t('tabs.accounts')}
      query={accounts}
      columns={columns}
      getRowId={(a) => a.id}
      emptyTitle={t('noAccounts')}
    />
  );
}

function Journals({ providerId, url }: Readonly<{ providerId: string; url: UrlState }>) {
  const t = useTranslations('lending.accounting');
  const tc = useTranslations('common');
  const locale = useLocale();
  const defaults = { from: isoToday(-30), to: isoToday() };
  const range = rangeOf(url, defaults);
  const journals = useJournals({
    providerId,
    ...range,
    type: url.get('type'),
    page: url.page,
    pageSize: url.pageSize,
  });
  const items = journals.data?.items ?? [];
  return (
    <Section
      title={t('tabs.journals')}
      actions={
        <span className="flex flex-wrap items-center gap-2">
          <DateRangeFilter url={url} defaults={defaults} />
          <FilterSelect
            label={t('type')}
            value={url.get('type')}
            onChange={(type) => url.filter({ type })}
            allLabel={tc('all')}
            options={JOURNAL_TYPES.map((v) => ({ value: v, label: t(`journalTypes.${v}`) }))}
          />
        </span>
      }
    >
      {journals.isPending ? (
        <PageSkeleton />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noJournals')}</p>
      ) : (
        <div className="space-y-2">
          {items.map((j) => (
            <div key={j.id}>
              <JournalEntry journal={j} locale={locale} />
              {j.loan ? (
                <Link
                  href={`/admin/loans/${j.loan.id}`}
                  className="ms-3 text-xs text-primary-text hover:underline"
                >
                  {j.loan.loanNumber}
                </Link>
              ) : null}
            </div>
          ))}
          {journals.data && journals.data.pagination.totalPages > 1 ? (
            <div className="flex items-center justify-end gap-2 text-xs">
              <Button
                size="sm"
                variant="outline"
                disabled={url.page <= 1}
                onClick={() => url.set({ page: url.page - 1 })}
              >
                {tc('back')}
              </Button>
              {url.page} / {journals.data.pagination.totalPages}
              <Button
                size="sm"
                variant="outline"
                disabled={url.page >= journals.data.pagination.totalPages}
                onClick={() => url.set({ page: url.page + 1 })}
              >
                {tc('next')}
              </Button>
            </div>
          ) : null}
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        {formatDate(range.from, locale)} – {formatDate(range.to, locale)}
      </p>
    </Section>
  );
}

function TrialBalance({ providerId, url }: Readonly<{ providerId: string; url: UrlState }>) {
  const t = useTranslations('lending.accounting');
  const asOf = url.get('asOf') || isoToday();
  const rows = useTrialBalance(providerId, asOf);
  const data = rows.data ?? [];
  const totals = data.reduce(
    (sum, r) => ({ debit: sum.debit + r.debit, credit: sum.credit + r.credit }),
    { debit: 0, credit: 0 },
  );
  return (
    <Section
      title={t('tabs.trial-balance')}
      actions={
        <span className="flex items-center gap-2">
          <Label htmlFor="tb-as-of" className="text-xs">
            {t('asOf')}
          </Label>
          <Input
            id="tb-as-of"
            type="date"
            className="h-[30px] w-36"
            value={asOf}
            onChange={(e) => url.set({ asOf: e.target.value })}
          />
          <ExportMenu
            path="/accounting/trial-balance/export"
            query={{ providerId, asOf }}
            fallbackName="trial-balance"
          >
            {t('export')}
          </ExportMenu>
        </span>
      }
      flush
    >
      <SubTable
        caption={t('tabs.trial-balance')}
        data={data}
        loading={rows.isPending}
        getRowId={(r) => r.accountId}
        columns={[
          {
            id: 'code',
            header: t('code'),
            cell: (r) => <span className="font-mono">{r.code}</span>,
          },
          { id: 'name', header: t('account'), cell: (r) => r.name },
          { id: 'type', header: t('type'), cell: (r) => t(`accountTypes.${r.type}`) },
          {
            id: 'debit',
            header: t('debit'),
            align: 'end',
            cell: (r) => (r.debit ? <Money value={r.debit} /> : ''),
          },
          {
            id: 'credit',
            header: t('credit'),
            align: 'end',
            cell: (r) => (r.credit ? <Money value={r.credit} /> : ''),
          },
        ]}
        footer={
          <span
            className={
              totals.debit === totals.credit
                ? 'font-semibold tabular'
                : 'font-semibold tabular text-danger'
            }
          >
            <Money value={totals.debit} /> · <Money value={totals.credit} />
          </span>
        }
      />
    </Section>
  );
}

function Verification({ providerId }: Readonly<{ providerId: string }>) {
  const t = useTranslations('lending.accounting');
  const checks = useLedgerVerification(providerId);
  const data = checks.data ?? [];
  const failed = data.filter((c) => !c.ok);
  return (
    <Section title={t('tabs.verification')} description={t('verificationHelp')} flush>
      {checks.data ? (
        failed.length ? (
          <Alert
            tone="danger"
            title={t('checksFailed', { count: failed.length })}
            className="m-3"
          />
        ) : (
          <Alert tone="success" title={t('checksPassed', { count: data.length })} className="m-3" />
        )
      ) : null}
      <SubTable
        caption={t('tabs.verification')}
        data={data}
        loading={checks.isPending}
        getRowId={(c) => c.check}
        columns={[
          {
            id: 'ok',
            header: '',
            width: 32,
            cell: (c) =>
              c.ok ? (
                <CheckCircle2 className="size-4 text-success" aria-label={t('ok')} />
              ) : (
                <TriangleAlert className="size-4 text-danger" aria-label={t('failed')} />
              ),
          },
          { id: 'check', header: t('check'), cell: (c) => c.check },
          {
            id: 'expected',
            header: t('expected'),
            align: 'end',
            cell: (c) => <Money value={c.expected} />,
          },
          {
            id: 'actual',
            header: t('actual'),
            align: 'end',
            cell: (c) => <Money value={c.actual} />,
          },
        ]}
      />
    </Section>
  );
}
