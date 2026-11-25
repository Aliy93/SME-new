import type { NotifyOutcome } from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';

/** An operator's wording of a message; absent until the first edit. */
export interface SavedTemplate {
  code: string;
  bodyEn: string;
  bodyAm: string | null;
  active: boolean;
  updatedById: string | null;
  updatedAt: Date;
}

export interface TemplateRepository {
  get(code: string): Promise<SavedTemplate | null>;
  all(): Promise<SavedTemplate[]>;
  save(code: string, values: { bodyEn: string; bodyAm: string | null; active: boolean }, actorId: string): Promise<void>;
}

export interface NotificationLogEntry {
  id: string;
  recipient: string;
  template: string;
  body: string;
  status: string;
  error: string | null;
  entity: string | null;
  entityId: string | null;
  providerId: string | null;
  createdAt: Date;
}

export interface LogFilter {
  providerId?: string | null;
  /** Only messages to borrowers of these branches. */
  branches?: readonly string[] | null;
  status?: string;
  template?: string;
  recipient?: string;
  from?: Date;
  to?: Date;
}

export interface NotificationLogRepository {
  record(entry: {
    recipient: string;
    template: string;
    body: string;
    status: NotifyOutcome;
    error: string | null;
    entity?: string;
    entityId?: string;
    providerId: string | null;
  }): Promise<void>;
  page(filter: LogFilter, page: number, pageSize: number): Promise<{ rows: NotificationLogEntry[]; total: number }>;
  statusCounts(
    since: Date,
    scope: Pick<LogFilter, 'providerId' | 'branches'>,
  ): Promise<Record<string, number>>;
}

export const NOTIFICATION_TEMPLATES = Symbol('TemplateRepository');
export const NOTIFICATION_LOG = Symbol('NotificationLogRepository');
