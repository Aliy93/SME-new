import Link from 'next/link';
import { formatDateTime } from '@/features/lending/lib/format';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import { StatusBadge } from '@/features/lending/components/admin/status-badge';
import { ProviderForm } from '@/features/lending/components/admin/provider-form';
import { ProviderBadge } from '@/features/lending/components/provider-icon';
import { ActionDialog } from '@/features/lending/components/admin/action-dialog';
import { StatCard, StatGrid } from '@/features/lending/components/admin/stat-card';
import { moneyCents } from '@/features/lending/components/money';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Provider' };

export default async function ProviderDetailPage(props: LendingPageProps) {
  const { activeTerms, canUpdate, currency, funds, provider, providerInitial } = await loadView(
    'admin',
    'providers/:id',
    props,
  );
  return (
    <>
      <PageHeader
        title={provider.name}
        icon={
          <ProviderBadge
            icon={provider.icon}
            color={provider.colorHex}
            className="h-11 w-11 rounded-xl"
            iconClassName="h-6 w-6"
          />
        }
        breadcrumbs={[{ label: 'Providers', href: '/admin/providers' }, { label: provider.name }]}
        description={[
          `Code ${provider.code}`,
          provider.collectionAccountNo && `collects into ${provider.collectionAccountNo}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={<StatusBadge status={provider.status} />}
      />

      <StatGrid>
        <StatCard label="Fund cash" value={moneyCents(funds.cash, currency)} />
        <StatCard label="Reserved for disbursement" value={moneyCents(funds.reserved, currency)} />
        <StatCard
          label="Available to lend"
          value={moneyCents(funds.available, currency)}
          tone="primary"
        />
        <StatCard label="Products" value={provider.products.length} href="/admin/products" />
      </StatGrid>

      <section className="panel mt-6 p-4">
        <h2 className="mb-4 font-semibold">Details</h2>
        <ProviderForm providerId={provider.id} initial={providerInitial} canSubmit={canUpdate} />
      </section>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <section className="panel p-4 text-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Terms &amp; conditions</h2>
            {canUpdate && (
              <ActionDialog
                label="Publish new version"
                title="Publish terms & conditions"
                description="Borrowers must accept the new version on their next application. Needs approval."
                endpoint={`/api/admin/providers/${provider.id}`}
                extra={{ action: 'publish-terms' }}
                submitLabel="Send for approval"
                fields={[
                  {
                    name: 'content',
                    label: 'Terms',
                    type: 'textarea',
                    required: true,
                    defaultValue: activeTerms?.content ?? '',
                  },
                ]}
              />
            )}
          </div>
          {activeTerms ? (
            <>
              <p className="text-xs text-muted-foreground">
                Version {activeTerms.version}, published {formatDateTime(activeTerms.publishedAt)}
              </p>
              <p className="mt-2 whitespace-pre-wrap rounded-md bg-surface-muted/50 p-3">
                {activeTerms.content}
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">
              No terms published. Borrowers are not asked to accept any.
            </p>
          )}
        </section>
        <section className="panel p-4 text-sm">
          <h2 className="mb-3 font-semibold">Products</h2>
          <ul className="divide-y divide-border">
            {provider.products.length === 0 && (
              <li className="py-2 text-muted-foreground">No products yet.</li>
            )}
            {provider.products.map((p) => (
              <li key={p.id} className="flex items-center justify-between py-2">
                <Link href={`/admin/products/${p.id}`} className="text-primary hover:underline">
                  {p.name} <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                </Link>
                <StatusBadge status={p.status} />
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
