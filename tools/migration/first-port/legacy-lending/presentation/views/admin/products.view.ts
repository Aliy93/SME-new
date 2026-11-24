import { productCard } from '#modules/lending/application/product-view.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';

/** Data for admin/products/page.tsx (the server component's data loading). */
export async function load() {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const products = await prisma.loanProduct.findMany({
    where: user.providerId ? { providerId: user.providerId } : {},
    include: {
      provider: { select: { name: true, colorHex: true, icon: true } },
      _count: { select: { loans: true, tiers: true } },
    },
    orderBy: [{ provider: { name: 'asc' } }, { name: 'asc' }],
  });
  const cards = Object.fromEntries(products.map((product) => [product.id, productCard(product)]));
  return { cards, currency, products, user };
}
