import { today } from '#modules/lending/domain/business-date.js';
import { documentDto } from './documents.controller.js';

const stored = (status: string, expiresDay: number | null) =>
  ({
    id: 'd1',
    borrowerId: 'b1',
    documentTypeId: 't1',
    providerId: null,
    version: 1,
    status,
    fileName: 'licence.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    sha256: null,
    value: null,
    expiresDay,
    submittedAt: new Date('2026-12-01T08:00:00Z'),
    reviewedByName: 'Hanna Girma',
    reviewedAt: new Date('2026-12-01T09:00:00Z'),
    reviewNote: null,
    borrower: { id: 'b1', fullName: 'Tewodros Assefa', phoneNumber: '251910000007' },
    typeName: 'Trade licence',
    providerName: null,
    replacesApproved: false,
    loanWaiting: false,
  }) as never;

describe('a document as staff see it', () => {
  it('is expired once an approved one is past its expiry, as the borrower is told', () => {
    expect(documentDto(stored('APPROVED', today() - 1)).status).toBe('EXPIRED');
  });

  it('stays approved until then, and keeps every other status', () => {
    expect(documentDto(stored('APPROVED', today())).status).toBe('APPROVED');
    expect(documentDto(stored('APPROVED', null)).status).toBe('APPROVED');
    expect(documentDto(stored('PENDING', today() - 1)).status).toBe('PENDING');
    expect(documentDto(stored('REJECTED', today() - 1)).status).toBe('REJECTED');
  });
});
