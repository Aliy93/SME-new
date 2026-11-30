import type { Principal } from '#core/application/security/principal.js';
import { BorrowerDocuments } from './borrower-documents.service.js';

const reviewer: Principal = {
  userId: 'u-1',
  username: 'reviewer',
  sessionId: 's-1',
  roles: [],
  permissions: [],
  attributes: {},
  mfaVerified: true,
  authMethod: 'password',
};

const pendingDoc = {
  id: 'doc-2',
  borrowerId: 'bor-1',
  documentTypeId: 'type-2',
  providerId: null,
  version: 1,
  status: 'PENDING',
  fileName: 'licence.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 100,
  sha256: 'abc',
  storageName: 'x',
  value: null,
  expiresDay: null,
  submittedAt: new Date('2026-11-30T06:00:00Z'),
  reviewedByName: null,
  reviewedAt: null,
  reviewNote: null,
  typeName: 'Trade licence',
  requiresExpiry: false,
  borrowerPhone: '251911000001',
};

function setup(options: { stillPending?: number; loanWaiting?: boolean; approvedNames?: string[]; lastSent?: Date | null } = {}) {
  const documents = {
    find: vi.fn(() => Promise.resolve(pendingDoc)),
    decide: vi.fn(() => Promise.resolve(true)),
    supersedeApproved: vi.fn(() => Promise.resolve(0)),
    pendingCount: vi.fn(() => Promise.resolve(options.stillPending ?? 0)),
    hasWaitingApplication: vi.fn(() => Promise.resolve(options.loanWaiting ?? false)),
    lastMessageAt: vi.fn(() => Promise.resolve(options.lastSent ?? null)),
    approvedNamesSince: vi.fn((_borrowerId: string, _since: Date) =>
      Promise.resolve(options.approvedNames ?? ['National ID', 'Trade licence']),
    ),
  };
  const notifier = { notify: vi.fn((_message: { template: string }) => Promise.resolve('SENT')) };
  const events = { publish: vi.fn(() => Promise.resolve()), subscribe: vi.fn() };
  const service = new BorrowerDocuments(
    documents as never,
    {} as never,
    notifier as never,
    { acquire: () => Promise.resolve() },
    { run: (fn: () => Promise<unknown>) => fn() } as never,
    {} as never,
    { recordOnCommit: vi.fn() } as never,
    { of: () => Promise.resolve('Reviewer') } as never,
    { seesBorrower: () => Promise.resolve(true) } as never,
    events as never,
  );
  return { service, documents, notifier, events };
}

describe('deciding a borrower document', () => {
  it('sends one message for the documents approved together, once nothing else waits', async () => {
    const { service, notifier, events, documents } = setup();
    await service.review(reviewer, 'doc-2', 'APPROVE', { note: null, expiresOn: null });
    expect(events.publish).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'lending.document-approved', payload: { borrowerId: 'bor-1', documentId: 'doc-2' } }),
    );
    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledWith(
      expect.objectContaining({ template: 'DOCUMENT_APPROVED', vars: { document: 'National ID, Trade licence' } }),
    );
    // Nothing announced before: the last day's approvals are named.
    const since = documents.approvedNamesSince.mock.calls[0]![1];
    expect(Date.now() - since.getTime()).toBeGreaterThan(23 * 3_600_000);
  });

  it('names only what was approved since the last such message', async () => {
    const lastSent = new Date(Date.now() - 2 * 3_600_000);
    const { service, documents } = setup({ lastSent });
    await service.review(reviewer, 'doc-2', 'APPROVE', { note: null, expiresOn: null });
    expect(documents.approvedNamesSince).toHaveBeenCalledWith('bor-1', lastSent);
  });

  it('says nothing yet while another of the borrower’s documents waits for review', async () => {
    const { service, notifier } = setup({ stillPending: 1 });
    await service.review(reviewer, 'doc-2', 'APPROVE', { note: null, expiresOn: null });
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('leaves the news to the application that waited for the documents', async () => {
    const { service, notifier, events } = setup({ loanWaiting: true });
    await service.review(reviewer, 'doc-2', 'APPROVE', { note: null, expiresOn: null });
    expect(events.publish).toHaveBeenCalled();
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('tells the borrower at once when a document is not accepted, and what was approved with it', async () => {
    const { service, notifier, events } = setup({ approvedNames: ['National ID'] });
    await service.review(reviewer, 'doc-2', 'REJECT', { note: 'The photo is unreadable.', expiresOn: null });
    expect(events.publish).not.toHaveBeenCalled();
    expect(notifier.notify.mock.calls.map(([m]) => m.template)).toEqual([
      'DOCUMENT_REJECTED',
      'DOCUMENT_APPROVED',
    ]);
  });
});
