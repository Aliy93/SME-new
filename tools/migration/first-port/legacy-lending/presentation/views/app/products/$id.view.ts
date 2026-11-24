import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { requireBorrowerPage } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { productCard } from '#modules/lending/application/product-view.js';
import { parsePenaltyRules } from '#modules/lending/domain/terms.js';
import { borrowerPhoneNumbers } from '#modules/lending/application/borrower-identity.js';
import { visibleToBorrower } from '#modules/lending/application/eligibility-lists.js';

/** Data for (borrower)/products/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const { borrower } = await requireBorrowerPage();
  const { id } = await params;
  const numbers = await borrowerPhoneNumbers(prisma, borrower);
  const product = await prisma.loanProduct.findFirst({
    where: { id, ...visibleToBorrower(numbers) },
    include: {
      provider: { select: { id: true, name: true, colorHex: true, icon: true, status: true } },
    },
  });
  if (!product || product.status !== 'ACTIVE' || product.provider.status !== 'ACTIVE') notFound();
  const card = productCard(product);
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const penalties = parsePenaltyRules(product.penaltyRules);
  const facts: {
    icon: 'CalendarDays' | 'Coins' | 'Percent' | 'ShieldCheck';
    label: string;
    value: string;
  }[] = [
    {
      icon: 'CalendarDays',
      label: 'Term',
      value: `${card.durationDays} days${card.installmentCount > 1 ? `, ${card.installmentCount} installments` : ', one repayment'}`,
    },
    { icon: 'Coins', label: 'Service fee', value: card.serviceFee },
    { icon: 'Percent', label: 'Interest', value: card.interest },
    {
      icon: 'ShieldCheck',
      label: 'Decision',
      value: card.requiresReview ? 'Reviewed by an officer' : 'Instant',
    },
  ];
  return { card, currency, facts, penalties, product };
}
