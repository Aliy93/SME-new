import { PageHeader } from '@/features/lending/components/admin/page-header';
import { SettingsForm } from '@/features/lending/components/admin/settings-form';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Settings' };

export default async function SettingsPage(props: LendingPageProps) {
  const {
    canUpdate,
    categories: SETTING_CATEGORIES,
    categoryLabels: CATEGORY_LABELS,
    definitions: SETTING_DEFINITIONS,
    dev,
    values,
  } = await loadView('admin', 'settings', props);
  return (
    <>
      <PageHeader
        title="Settings"
        description="Platform configuration. Tax rules are under Taxes; secrets and integration endpoints live in the server environment, not here."
      />

      {dev.length > 0 && (
        <div className="mb-4 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <strong>Development switches are on:</strong> {dev.join(' ')} They are ignored when
          NODE_ENV is production.
        </div>
      )}

      <SettingsForm
        canUpdate={canUpdate}
        approvalOn={Boolean(values['security.requireApprovalForSettings'])}
        values={Object.fromEntries(SETTING_DEFINITIONS.map((d) => [d.key, values[d.key]!]))}
        groups={SETTING_CATEGORIES.map((category) => ({
          label: CATEGORY_LABELS[category],
          fields: SETTING_DEFINITIONS.filter((d) => d.category === category).map((d) => ({
            key: d.key,
            label: d.label,
            description: d.description,
            type: d.type,
            sensitive: Boolean(d.sensitive),
            unit: d.unit,
            min: d.min,
            max: d.max,
            options: d.options,
          })),
        })).filter((g) => g.fields.length)}
      />
    </>
  );
}
