import { PageHeader } from '@/features/lending/components/admin/page-header';
import { ProductForm } from '@/features/lending/components/admin/product-form';
import { blankProduct } from '@/features/lending/components/admin/product-form-values';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'New product' };

export default async function NewProductPage(props: LendingPageProps) {
  const { docOptions, lists, providers } = await loadView('admin', 'products/new', props);
  return (
    <>
      <PageHeader
        title="New product"
        breadcrumbs={[{ label: 'Products', href: '/admin/products' }, { label: 'New' }]}
        description="Created as a draft once approved. Add amount tiers, then activate it."
      />
      {providers.length === 0 ? (
        <div className="panel p-6 text-sm text-muted-foreground">Create a provider first.</div>
      ) : (
        <ProductForm
          initial={blankProduct(providers[0]!.id)}
          providers={providers}
          lists={lists}
          documentTypes={docOptions.documentTypes}
          bankDocuments={docOptions.bankDocuments}
          canCreateList
          canSubmit
        />
      )}
    </>
  );
}
