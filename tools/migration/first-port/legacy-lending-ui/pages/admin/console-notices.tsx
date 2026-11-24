import Link from 'next/link';
import { loadView } from '@/features/lending/api/views';

/**
 * Notices the SME console shell showed on every page: development switches
 * that are on, the provider a scoped member works for, and changes waiting
 * for this person's approval.
 */
export async function ConsoleNotices() {
  const { pendingApprovals, providerName, devWarnings } = (await loadView(
    'admin',
    '_shell',
    {},
  )) as {
    pendingApprovals: number;
    providerName: string | null;
    devWarnings: string[];
  };
  if (!devWarnings.length && !providerName && !pendingApprovals) return null;
  return (
    <div className="mb-4 space-y-2">
      {devWarnings.length > 0 && (
        <div
          className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm"
          role="status"
        >
          {devWarnings.join(' ')}
        </div>
      )}
      {(providerName || pendingApprovals > 0) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {providerName && (
            <span>
              Working for <strong className="text-foreground">{providerName}</strong>
            </span>
          )}
          {pendingApprovals > 0 && (
            <Link href="/admin/approvals" className="font-medium text-primary hover:underline">
              {pendingApprovals} change request{pendingApprovals === 1 ? '' : 's'} waiting for
              approval
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
