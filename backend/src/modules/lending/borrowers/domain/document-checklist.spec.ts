import { DocumentType } from '#modules/lending/catalogue/domain/document-type.entity.js';
import { askedBy, checklistItem, waitingOnBorrower, type DocumentVersion, type RequiredDocumentType } from './document-checklist.js';

const TODAY = 20_000;

const type = (id: string, askAboveAmount: number | null = null): RequiredDocumentType => ({
  id,
  scope: 'GLOBAL',
  providerId: null,
  providerName: null,
  name: id,
  description: '',
  kind: 'FILE',
  requiresExpiry: false,
  askAboveAmount,
});

const version = (typeId: string, status: string, extra: Partial<DocumentVersion> = {}): DocumentVersion => ({
  id: `${typeId}-${status}`,
  documentTypeId: typeId,
  version: 1,
  status,
  fileName: 'f.pdf',
  sizeBytes: 1,
  sha256: 'x',
  value: null,
  expiresDay: null,
  submittedAt: new Date(),
  reviewedByName: null,
  reviewedAt: null,
  reviewNote: null,
  ...extra,
});

describe('what a borrower still has to send', () => {
  it('is what is neither approved nor waiting for review', () => {
    const items = [
      checklistItem(type('approved'), [version('approved', 'APPROVED')], TODAY),
      checklistItem(type('pending'), [version('pending', 'PENDING')], TODAY),
      checklistItem(type('rejected'), [version('rejected', 'REJECTED')], TODAY),
      checklistItem(type('expired'), [version('expired', 'APPROVED', { expiresDay: TODAY - 1 })], TODAY),
      checklistItem(type('renewing'), [version('renewing', 'APPROVED', { expiresDay: TODAY - 1 }), version('renewing', 'PENDING', { version: 2 })], TODAY),
      checklistItem(type('missing'), [], TODAY),
    ];
    expect(waitingOnBorrower(items).map((i) => i.type.id)).toEqual(['rejected', 'expired', 'missing']);
  });
});

describe('a document asked only by larger products', () => {
  it('is asked by a product lending more than its amount, not by one lending that much or less', () => {
    expect(askedBy(type('id'), 100_000)).toBe(true);
    expect(askedBy(type('licence', 1_000_000), 1_000_001)).toBe(true);
    expect(askedBy(type('licence', 1_000_000), 1_000_000)).toBe(false);
    expect(askedBy(type('licence', 1_000_000), 500_000)).toBe(false);
  });

  it('takes a positive amount, or none', () => {
    const details = {
      scope: 'GLOBAL' as const,
      providerId: null,
      kind: 'FILE' as const,
      name: 'Trade licence',
      description: '',
      requiresExpiry: true,
      status: 'ACTIVE' as const,
      sortOrder: 0,
    };
    expect(DocumentType.create({ ...details, askAboveAmount: ' 10000 ' }, null).askAboveAmount).toBe('10000');
    expect(DocumentType.create({ ...details, askAboveAmount: '' }, null).askAboveAmount).toBeNull();
    expect(() => DocumentType.create({ ...details, askAboveAmount: '0' }, null)).toThrow();
    expect(() => DocumentType.create({ ...details, askAboveAmount: '12.345' }, null)).toThrow();
  });
});
