import type { NotifyOutcome } from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';

/** An operator's wording of a staff e-mail; absent until the first edit. */
export interface SavedStaffEmail {
  code: string;
  subject: string;
  body: string;
  active: boolean;
  updatedById: string | null;
  updatedAt: Date;
}

export interface StaffEmailTemplateRepository {
  get(code: string): Promise<SavedStaffEmail | null>;
  all(): Promise<SavedStaffEmail[]>;
  save(code: string, values: { subject: string; body: string; active: boolean }, actorId: string): Promise<void>;
}

export interface StaffEmailLogEntry {
  id: string;
  recipient: string;
  recipientName: string | null;
  template: string;
  subject: string;
  body: string;
  status: string;
  error: string | null;
  entity: string | null;
  entityId: string | null;
  providerId: string | null;
  branchCode: string | null;
  createdAt: Date;
}

export interface StaffEmailLogFilter {
  providerId?: string | null;
  /** Only e-mails about borrowers of these branches. */
  branches?: readonly string[] | null;
  status?: string;
  template?: string;
  /** Part of the address or the name. */
  recipient?: string;
  from?: Date;
  to?: Date;
}

export interface StaffEmailLogRepository {
  record(
    entries: ReadonlyArray<{
      recipient: string;
      recipientName: string | null;
      template: string;
      subject: string;
      body: string;
      status: NotifyOutcome;
      error: string | null;
      entity: string;
      entityId: string;
      providerId: string | null;
      branchCode: string | null;
    }>,
  ): Promise<void>;
  page(
    filter: StaffEmailLogFilter,
    page: number,
    pageSize: number,
  ): Promise<{ rows: StaffEmailLogEntry[]; total: number }>;
  statusCounts(
    since: Date,
    scope: Pick<StaffEmailLogFilter, 'providerId' | 'branches'>,
  ): Promise<Record<string, number>>;
}

export const STAFF_EMAIL_TEMPLATES = Symbol('StaffEmailTemplateRepository');
export const STAFF_EMAIL_LOG = Symbol('StaffEmailLogRepository');
