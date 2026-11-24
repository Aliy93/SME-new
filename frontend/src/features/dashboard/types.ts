import type { AuditLogEntry } from '@/features/audit/types';

/** Screen-shaped dashboard payload aggregated by the BFF. */
export interface DashboardSummary {
  /** null when the user may not read users. */
  userStats: { total: number; active: number; locked: number; disabled: number } | null;
  /** null when the user may not read the audit trail. */
  recentActivity: AuditLogEntry[] | null;
  sessionEndsAt: string;
}

/** Query key shared by the client hook and server prefetch. */
export const dashboardQueryKey = ['dashboard'] as const;
