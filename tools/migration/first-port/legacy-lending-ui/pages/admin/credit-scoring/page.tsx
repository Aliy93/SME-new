import { hasPermission } from '@/features/lending/lib/permissions';
import { formatDateTime } from '@/features/lending/lib/format';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import { FilterBar } from '@/features/lending/components/admin/data-shell';
import { FilterSubmit, SelectFilter } from '@/features/lending/components/admin/filters';
import { ScoringEditor } from '@/features/lending/components/admin/scoring-editor';
import { NewDataSet, UploadData } from '@/features/lending/components/admin/data-sets';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Credit Scoring' };

export default async function CreditScoringPage(props: LendingPageProps) {
  const __view = await loadView('admin', 'credit-scoring', props);
  if (__view.__early === 0)
    return (
      <>
        <PageHeader title="Credit Scoring" />
        <div className="panel p-6 text-sm text-muted-foreground">Create a provider first.</div>
      </>
    );
  const {
    bankSimulated,
    catalogue,
    configColumns,
    configs,
    model,
    pending,
    providerId,
    providers,
    user,
  } = __view;
  return (
    <>
      <PageHeader
        title="Credit Scoring"
        description="Each provider scores borrowers with its own weighted rules. The score picks the product's amount tier. Model changes need approval."
      />
      {!user.providerId && providers.length > 1 && (
        <FilterBar>
          <SelectFilter
            name="providerId"
            label="Provider"
            value={providerId}
            allLabel="Choose…"
            options={providers.map((p) => ({ value: p.id, label: p.name }))}
          />
          <FilterSubmit />
        </FilterBar>
      )}
      {pending > 0 && (
        <div className="mb-4 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          A change to this model is waiting for approval.
        </div>
      )}

      <ScoringEditor
        key={providerId}
        providerId={providerId}
        catalogue={catalogue}
        bankSimulated={bankSimulated}
        canSubmit={hasPermission(user, 'credit-scoring', 'update')}
        wasSplit={model.split}
        initial={model.parameters.map((p) => ({
          field: p.field,
          weight: String(p.weight),
          rules: p.rules.map((r) => ({
            operator: r.operator,
            value: r.value,
            score: String(r.score),
          })),
        }))}
      />

      <div className="mb-3 mt-8 flex items-center justify-between">
        <div>
          <h2 className="font-semibold">Borrower data sets</h2>
          <p className="text-sm text-muted-foreground">
            Spreadsheets of your own borrower attributes. Their number and text columns appear in
            the parameter list above, alongside core banking and loan history.
          </p>
        </div>
        {hasPermission(user, 'credit-scoring', 'create') && <NewDataSet providerId={providerId} />}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {configs.length === 0 && (
          <div className="panel p-4 text-sm text-muted-foreground">No data sets yet.</div>
        )}
        {configs.map((config) => {
          const columns = configColumns[config.id];
          return (
            <section key={config.id} className="panel p-4 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{config.name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {config._count.rows.toLocaleString()} borrowers on file
                  </p>
                </div>
                {hasPermission(user, 'credit-scoring', 'create') && (
                  <UploadData configId={config.id} />
                )}
              </div>
              <p className="mt-2 text-xs">
                {columns!.map((c) => (
                  <span
                    key={c.name}
                    className="mr-1 inline-block rounded bg-surface-muted px-1.5 py-0.5"
                  >
                    {c.name}{' '}
                    <span className="text-muted-foreground">
                      ({c.isIdentifier ? 'phone' : c.type})
                    </span>
                  </span>
                ))}
              </p>
              {config.uploads.length > 0 && (
                <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
                  {config.uploads.map((u) => (
                    <li key={u.id}>
                      {formatDateTime(u.createdAt)} · {u.fileName} · {u.acceptedRows}/{u.totalRows}{' '}
                      rows
                      {u.rejectedRows > 0 && (
                        <span className="text-danger"> · {u.rejectedRows} rejected</span>
                      )}{' '}
                      · {u.uploadedBy}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
