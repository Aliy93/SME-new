import { prisma } from '#modules/lending/infrastructure/db.js';
import {
  handle,
  isBorrowerFailure,
  requireBorrower,
} from '#modules/lending/presentation/http/api.js';
import { productCard } from '#modules/lending/application/product-view.js';
import { borrowerPhoneNumbers } from '#modules/lending/application/borrower-identity.js';
import { visibleToBorrower } from '#modules/lending/application/eligibility-lists.js';

export async function GET() {
  const ctx = await requireBorrower();
  if (isBorrowerFailure(ctx)) return ctx.response;
  return handle(async () => {
    const numbers = await borrowerPhoneNumbers(prisma, ctx.borrower);
    const products = await prisma.loanProduct.findMany({
      where: { status: 'ACTIVE', provider: { status: 'ACTIVE' }, ...visibleToBorrower(numbers) },
      include: {
        provider: { select: { name: true, colorHex: true, icon: true, displayOrder: true } },
      },
      orderBy: [{ provider: { displayOrder: 'asc' } }, { name: 'asc' }],
    });
    return { products: products.map(productCard) };
  });
}
