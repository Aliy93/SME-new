'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { formatDate } from '@/shared/lib/format';
import { useMoney } from '../hooks/use-money';

type PenaltyRule = ApiSchemas['LendingQuote']['penaltyRules'][number];
type FeeRule = ApiSchemas['LendingProviderCredit']['offers'][number]['feeRule'];
type InterestRule = ApiSchemas['LendingProviderCredit']['offers'][number]['interestRule'];

/** A calendar day ("2026-11-30") at noon UTC, so no time zone moves it to another day. */
function dayDate(value: string): Date {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
}

/**
 * A date in the Ethiopian calendar ("21 ኅዳር 2019 ዓ.ም."), the way Amharic
 * readers plan. The era says which calendar it is, so 2019 is never read as a
 * year long past. The SMS use the same form (backend formatDayEthiopic).
 */
export function ethiopicDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = dayDate(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    const parts = new Intl.DateTimeFormat('am-ET-u-ca-ethiopic', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value ?? '';
    return `${part('day')} ${part('month')} ${part('year')} ዓ.ም.`;
  } catch {
    return formatDate(date, 'am');
  }
}

/** Intl locale for times of day in the app's language. */
const timeLocale = (locale: string) => (locale === 'am' ? 'am-ET' : 'en-US');

/** A time of day ("2:30 PM") in the app's language, not the phone's. */
export function useBorrowerTime(): (value: Date | number | string) => string {
  const locale = useLocale();
  return useCallback(
    (value) =>
      new Intl.DateTimeFormat(timeLocale(locale), { hour: '2-digit', minute: '2-digit' }).format(
        new Date(value),
      ),
    [locale],
  );
}

/** Customer dates: the Ethiopian calendar in Amharic, the usual medium date otherwise. */
export function useBorrowerDate(): (value: string | null | undefined) => string {
  const locale = useLocale();
  return useCallback(
    (value) => {
      if (!value) return '—';
      return locale === 'am' ? ethiopicDate(value) : formatDate(dayDate(value), locale);
    },
    [locale],
  );
}

/**
 * Which installments a payment is for: "Installment 2 of 3", "Installments
 * 1–2 of 3" — or, with `lead`, "For installment 2 of 3" as a line on its own.
 */
export function useInstallmentsText(): (
  covered: { from: number; to: number; of: number },
  options?: { lead?: boolean },
) => string {
  const t = useTranslations('lending.app.repay');
  return useCallback(
    ({ from, to, of }, { lead = false } = {}) =>
      from === to
        ? t(lead ? 'forInstallment' : 'installment', { number: from, count: of })
        : t(lead ? 'forInstallments' : 'installments', { from, to, count: of }),
    [t],
  );
}

/** A moment (a payment's arrival): the borrower date and the time of day. */
export function useBorrowerDateTime(): (value: string | null | undefined) => string {
  const locale = useLocale();
  const date = useBorrowerDate();
  return useCallback(
    (value) => {
      if (!value) return '—';
      const time = new Intl.DateTimeFormat(timeLocale(locale), {
        timeStyle: 'short',
      }).format(new Date(value));
      return `${date(value)} · ${time}`;
    },
    [date, locale],
  );
}

/** Whole days from one calendar day to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayDate(to).getTime() - dayDate(from).getTime()) / 86_400_000);
}

/** An amount as typed, without the separators people add ("10,000" → "10000"). */
export function cleanAmount(text: string): string {
  return text.replace(/[\s,]/g, '');
}

/** The typed amount as a number of currency units (NaN when it is not one). */
export function parseAmount(text: string): number {
  const clean = cleanAmount(text);
  return clean === '' ? Number.NaN : Number(clean);
}

/** An account number shown by its last four digits ("••••7890"). */
export function lastFour(account: string | null | undefined): string {
  return account ? `••••${account.slice(-4)}` : '—';
}

/** Why a borrower cannot borrow, in their language; the server's English text otherwise. */
export function useReason(): (
  code: string | null | undefined,
  params: Record<string, string | number> | null | undefined,
  fallback: string,
) => string {
  const t = useTranslations('lending.app.reasons');
  return useCallback(
    (code, params, fallback) => (code && t.has(code) ? t(code, params ?? {}) : fallback),
    [t],
  );
}

/** A product's price in the reader's language ("2% fee", "0.1% a day"). */
export function usePriceText(): {
  fee: (rule: FeeRule) => string;
  interest: (rule: InterestRule) => string;
} {
  const t = useTranslations('lending.app.rules');
  const money = useMoney();
  return {
    fee: (rule) => {
      const value = Number(rule.value);
      if (rule.type === 'FIXED' && value > 0)
        return t('feeFixed', { amount: money(Math.round(value * 100)) });
      if (rule.type === 'PERCENT' && value > 0) return t('feePercent', { value });
      return t('feeNone');
    },
    interest: (rule) => {
      const value = Number(rule.value);
      if (rule.type === 'FIXED_DAILY' && value > 0)
        return t('interestFixedDaily', { amount: money(Math.round(value * 100)) });
      if (rule.type === 'PERCENT_DAILY' && value > 0) {
        return rule.basis === 'COMPOUND'
          ? t('interestPercentDailyCompound', { value })
          : t('interestPercentDaily', { value });
      }
      return t('interestNone');
    },
  };
}

/**
 * Late charges in money for the amount being borrowed: "ETB 100.00 once,
 * then ETB 30.00 a day". Null when the product has none.
 */
export function usePenaltyText(): (rules: PenaltyRule[], principalMinor: number) => string | null {
  const t = useTranslations('lending.app.apply.penalty');
  const money = useMoney();
  return useCallback(
    (rules, principalMinor) => {
      if (!rules.length) return null;
      const parts = [...rules]
        .sort((a, b) => a.fromDay - b.fromDay)
        .map((rule) => {
          const value = Number(rule.value);
          const once = rule.frequency === 'ONCE';
          let text: string;
          if (rule.type === 'PERCENT_BALANCE') {
            text = once ? t('balanceOnce', { value }) : t('balanceDaily', { value });
          } else {
            const minor =
              rule.type === 'FIXED'
                ? Math.round(value * 100)
                : Math.round((principalMinor * value) / 100);
            text = once
              ? t('once', { amount: money(minor) })
              : t('daily', { amount: money(minor) });
          }
          return !once && rule.toDay ? `${text} ${t('until', { day: rule.toDay })}` : text;
        });
      return parts.join(t('then'));
    },
    [money, t],
  );
}
