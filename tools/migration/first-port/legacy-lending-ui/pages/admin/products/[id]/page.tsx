import { hasPermission } from '@/features/lending/lib/permissions';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import { StatusBadge } from '@/features/lending/components/admin/status-badge';
import { ProductForm } from '@/features/lending/components/admin/product-form';
import { LoanCalculator, TierEditor } from '@/features/lending/components/admin/product-tools';
import { ConfirmButton } from '@/features/lending/components/admin/action-dialog';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Product' };

export default async function ProductDetailPage(props: LendingPageProps) {
  const { canUpdate, docOptions, initial, lists, product, user, values } = await loadView(
    'admin',
    'products/:id',
    props,
  );
  return (
    <>
      <PageHeader
        title={product.name}
        breadcrumbs={[{ label: 'Products', href: '/admin/products' }, { label: product.name }]}
        description={`${product.provider.name} · ${product.code}`}
        actions={
          <>
            <StatusBadge status={product.status} />
            {canUpdate && product.status !== 'ACTIVE' && (
              <ConfirmButton
                label="Activate"
                confirm="Request activation? Borrowers can apply once it is approved."
                endpoint={`/api/admin/products/${product.id}`}
                body={{ action: 'status', status: 'ACTIVE' }}
              />
            )}
            {canUpdate && product.status === 'ACTIVE' && (
              <ConfirmButton
                label="Deactivate"
                confirm="Request deactivation? Existing loans are unaffected; no new applications are accepted once approved."
                endpoint={`/api/admin/products/${product.id}`}
                body={{ action: 'status', status: 'INACTIVE' }}
              />
            )}
          </>
        }
      />

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <ProductForm
          productId={product.id}
          initial={initial}
          providers={[product.provider]}
          lists={lists}
          documentTypes={docOptions.documentTypes}
          bankDocuments={docOptions.bankDocuments}
          canCreateList={hasPermission(user, 'products', 'create')}
          canSubmit={canUpdate}
        />
        <div className="space-y-4">
          <section className="panel p-4">
            <h2 className="mb-1 font-semibold">Calculator</h2>
            <p className="mb-3 text-xs text-muted-foreground">
              Uses the product as it is stored now, with active taxes.
            </p>
            <LoanCalculator
              endpoint={`/api/admin/products/${product.id}`}
              extra={{ action: 'quote' }}
              defaultAmount={values.maxAmount}
            />
          </section>
          <section className="panel p-4">
            <h2 className="mb-1 font-semibold">Amount tiers</h2>
            <p className="mb-3 text-xs text-muted-foreground">
              {product.requiresScoring
                ? 'The most a borrower may take for their score. Ranges must not overlap; a score outside every tier cannot borrow.'
                : 'Scoring is off for this product, so tiers are not used.'}
            </p>
            <TierEditor
              productId={product.id}
              productMax={product.maxAmount.toString()}
              canSubmit={canUpdate}
              initial={product.tiers.map((t) => ({
                minScore: String(t.minScore),
                maxScore: String(t.maxScore),
                maxAmount: t.maxAmount.toString(),
              }))}
            />
          </section>
        </div>
      </div>
    </>
  );
}
