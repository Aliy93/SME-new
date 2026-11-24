import type { Prisma } from '#generated/prisma/client.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import {
  dateFromDay,
  dayFromDate,
  dayFromInstant,
  dayStart,
  parseIsoDay,
  today,
  type Day,
} from '#modules/lending/domain/business-date.js';
import { toCents, type Cents } from '#modules/lending/domain/money.js';
import { REPAYMENT_CHANNELS } from '#modules/lending/domain/types.js';
import { collectionAccountFor } from '#modules/lending/infrastructure/integrations/payment-gateway.js';

const LOAN = {
  select: {
    id: true,
    loanNumber: true,
    borrower: { select: { fullName: true, phoneNumber: true } },
    provider: { select: { name: true, collectionAccountNo: true } },
  },
} as const;
interface Row {
  id: string;
  at: Date;
  /** The bank's FT number: typed in for a manual receipt, sent by the gateway for a wallet one. */
  reference: string | null;
  receiptNo: string | null;
  valueDay: Day;
  loan: {
    id: string;
    loanNumber: string;
    borrower: { fullName: string | null; phoneNumber: string };
    provider: { name: string; collectionAccountNo: string | null };
  };
  channel: string;
  /**
   * The collection account the money went into. A wallet payment records it
   * when it is signed; a test or manual one records nothing, so those show
   * where the provider's repayments are collected now.
   */
  creditAccount: string | null;
  amount: Cents;
  portions: {
    principal: Cents;
    interest: Cents;
    fee: Cents;
    penalty: Cents;
    tax: Cents;
    excess: Cents;
  } | null;
  status: string;
  note: string | null;
}

/** Data for admin/repayments/page.tsx (the server component's data loading). */
export async function load({
  searchParams,
}: {
  searchParams: Promise<{
    from?: string;
    to?: string;
    channel?: string;
    status?: string;
    page?: string;
  }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const to = parseIsoDay(params.to, today());
  const from = parseIsoDay(params.from, to - 30);
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 50;
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const status = ['POSTED', 'FAILED', 'REVERSED'].includes(params.status ?? '')
    ? params.status
    : undefined;
  const channel = (REPAYMENT_CHANNELS as readonly string[]).includes(params.channel ?? '')
    ? params.channel
    : undefined;
  const scope = user.providerId ? { loan: { providerId: user.providerId } } : {};
  const where: Prisma.RepaymentWhereInput = {
    valueDate: { gte: dateFromDay(from), lte: dateFromDay(to) },
    ...scope,
    ...(channel ? { channel } : {}),
    ...(status && status !== 'FAILED' ? { status } : {}),
  };
  const failedWhere: Prisma.PaymentIntentWhereInput = {
    status: { in: ['FAILED', 'EXPIRED'] },
    createdAt: { gte: dayStart(from), lt: dayStart(to + 1) },
    ...scope,
    ...(channel ? { channel } : {}),
  };
  const showRepayments = status !== 'FAILED';
  const showFailed = !status || status === 'FAILED';
  const upTo = page * pageSize;
  const [repayments, repaymentCount, failed, failedCount, sums] = await Promise.all([
    showRepayments
      ? prisma.repayment.findMany({
          where,
          include: {
            loan: LOAN,
            paymentIntent: { select: { gatewayReference: true, collectionAccountNo: true } },
          },
          orderBy: { receivedAt: 'desc' },
          take: upTo,
        })
      : [],
    showRepayments ? prisma.repayment.count({ where }) : 0,
    showFailed
      ? prisma.paymentIntent.findMany({
          where: failedWhere,
          include: { loan: LOAN },
          orderBy: { createdAt: 'desc' },
          take: upTo,
        })
      : [],
    showFailed ? prisma.paymentIntent.count({ where: failedWhere }) : 0,
    prisma.repayment.aggregate({ where: { ...where, status: 'POSTED' }, _sum: { amount: true } }),
  ]);
  const rows: Row[] = [
    ...repayments.map((r) => ({
      id: r.id,
      at: r.receivedAt,
      reference: r.externalReference ?? r.paymentIntent?.gatewayReference ?? null,
      receiptNo: r.receiptNo,
      valueDay: dayFromDate(r.valueDate),
      loan: r.loan,
      channel: r.channel,
      creditAccount:
        r.paymentIntent?.collectionAccountNo ??
        collectionAccountFor(r.loan.provider.collectionAccountNo),
      amount: toCents(r.amount),
      portions: {
        principal: toCents(r.principalPortion),
        interest: toCents(r.interestPortion),
        fee: toCents(r.feePortion),
        penalty: toCents(r.penaltyPortion),
        tax: toCents(r.taxPortion),
        excess: toCents(r.excessPortion),
      },
      status: r.status,
      note: null,
    })),
    ...failed.map((p) => ({
      id: p.id,
      at: p.createdAt,
      reference: p.gatewayReference,
      receiptNo: null,
      valueDay: dayFromInstant(p.createdAt),
      loan: p.loan,
      channel: p.channel,
      creditAccount:
        p.collectionAccountNo ?? collectionAccountFor(p.loan.provider.collectionAccountNo),
      amount: toCents(p.amount),
      portions: null,
      status: 'FAILED',
      note: p.status === 'EXPIRED' ? 'Not confirmed by the wallet in time' : p.failureReason,
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice((page - 1) * pageSize, upTo);
  return {
    currency,
    failedCount,
    from,
    page,
    pageSize,
    params,
    repaymentCount,
    rows,
    sums,
    to,
    user,
  };
}
