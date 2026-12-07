import { describe, expect, it } from 'vitest';
import type { TransactionManager } from '#core/application/ports/transaction.port.js';
import type { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import type { LendingLocks } from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import type { BorrowerRecord, PhoneLinkSource } from '../domain/borrower.js';
import { BorrowerIdentity } from './borrower-identity.service.js';
import type { BorrowerRepository } from './ports/borrower.repository.js';

/**
 * A borrower's phone number changes; what they owe does not. Loans hang off
 * the borrower id, so recognising the person is the whole job — and getting it
 * wrong either strands a live loan on a number nobody uses, or hands one
 * person another person's debt.
 */

const OLD = '251911111111';
const NEW = '251922222222';

function record(id: string, phoneNumber: string, extra: Partial<BorrowerRecord> = {}): BorrowerRecord {
  const at = new Date('2026-01-01T00:00:00Z');
  return {
    id,
    phoneNumber,
    fullName: null,
    status: 'ACTIVE',
    isNpl: false,
    nplSince: null,
    mergedIntoId: null,
    branchCode: null,
    branchSource: null,
    firstSeenAt: at,
    lastSeenAt: at,
    createdAt: at,
    ...extra,
  };
}

/** Just enough of the borrower table, phone history and loan ownership. */
function memory() {
  const borrowers = new Map<string, BorrowerRecord>();
  const phones = new Map<string, { borrowerId: string; isCurrent: boolean; linkedBy: string }>();
  const loans = new Map<string, string>(); // loanId → borrowerId
  const repo: Partial<BorrowerRepository> = {
    findById: (id) => Promise.resolve(borrowers.get(id) ?? null),
    findByPhone: (phone) => Promise.resolve([...borrowers.values()].find((b) => b.phoneNumber === phone) ?? null),
    findByHistoricPhone: (phone) => {
      const entry = phones.get(phone);
      return Promise.resolve(entry ? (borrowers.get(entry.borrowerId) ?? null) : null);
    },
    phoneEntry: (phone) => {
      const entry = phones.get(phone);
      return Promise.resolve(entry ? { borrowerId: entry.borrowerId, isCurrent: entry.isCurrent } : null);
    },
    phoneNumbers: (borrowerId) =>
      Promise.resolve([...phones].filter(([, e]) => e.borrowerId === borrowerId).map(([n]) => n)),
    makeCurrentPhone: (borrowerId, phone, linkedBy: PhoneLinkSource | null) => {
      for (const e of phones.values()) if (e.borrowerId === borrowerId) e.isCurrent = false;
      const existing = phones.get(phone);
      phones.set(phone, { borrowerId, isCurrent: true, linkedBy: linkedBy ?? existing?.linkedBy ?? 'REGISTRATION' });
      return Promise.resolve();
    },
    setPhoneNumber: (borrowerId, phone) => {
      borrowers.get(borrowerId)!.phoneNumber = phone;
      return Promise.resolve();
    },
    moveDependents: (source, target) => {
      let moved = 0;
      for (const [loan, owner] of loans) {
        if (owner === source) {
          loans.set(loan, target);
          moved += 1;
        }
      }
      return Promise.resolve({ loans: moved, applications: 0, intents: 0, acceptances: 0 });
    },
    moveAccounts: () => Promise.resolve(0),
    movePhones: (source, target) => {
      for (const e of phones.values()) {
        if (e.borrowerId === source) {
          e.borrowerId = target;
          e.isCurrent = false;
        }
      }
      return Promise.resolve();
    },
    updateAfterMerge: (targetId, values) => {
      Object.assign(borrowers.get(targetId)!, values);
      return Promise.resolve();
    },
    markMerged: (sourceId, targetId) => {
      Object.assign(borrowers.get(sourceId)!, {
        status: 'MERGED',
        mergedIntoId: targetId,
        phoneNumber: `merged:${sourceId}`,
        isNpl: false,
        nplSince: null,
      });
      return Promise.resolve();
    },
  };
  const tx: Partial<TransactionManager> = { run: (work) => work() };
  const locks: LendingLocks = { acquire: () => Promise.resolve() };
  const audit = { recordOnCommit: () => undefined } as unknown as LendingAuditTrail;
  const identity = new BorrowerIdentity(
    repo as BorrowerRepository,
    locks,
    tx as TransactionManager,
    audit,
  );
  const system = { id: 'SYSTEM', name: 'test', type: 'SYSTEM' as const };
  return { borrowers, phones, loans, identity, system };
}

describe('resolving a borrower by phone number', () => {
  it('finds them by the number they use now', async () => {
    const m = memory();
    m.borrowers.set('b1', record('b1', NEW));
    expect((await m.identity.resolveByPhone(NEW))?.id).toBe('b1');
  });

  it('finds them by a number they used before, so a changed SIM is not a new borrower', async () => {
    const m = memory();
    m.borrowers.set('b1', record('b1', NEW));
    m.phones.set(OLD, { borrowerId: 'b1', isCurrent: false, linkedBy: 'REGISTRATION' });
    expect((await m.identity.resolveByPhone(OLD))?.id).toBe('b1');
  });

  it('follows a merged record to the one that absorbed it', async () => {
    const m = memory();
    m.borrowers.set('dup', record('dup', OLD, { mergedIntoId: 'b1', status: 'MERGED' }));
    m.borrowers.set('b1', record('b1', NEW));
    expect((await m.identity.resolveByPhone(OLD))?.id).toBe('b1');
  });

  it('returns nobody for a number never seen', async () => {
    expect(await memory().identity.resolveByPhone(NEW)).toBeNull();
  });

  it('lists every number, so scoring data keyed to an old one is still found', async () => {
    const m = memory();
    m.phones.set(OLD, { borrowerId: 'b1', isCurrent: false, linkedBy: 'REGISTRATION' });
    expect(await m.identity.phoneNumbers({ id: 'b1', phoneNumber: NEW })).toEqual([NEW, OLD]);
  });
});

describe('signing in by phone number', () => {
  it('opens the account of the borrower whose number it is now', async () => {
    const m = memory();
    m.borrowers.set('b1', record('b1', NEW));
    m.phones.set(NEW, { borrowerId: 'b1', isCurrent: true, linkedBy: 'APPROVAL' });
    expect(await m.identity.resolveForSignIn(NEW)).toEqual({ borrower: expect.objectContaining({ id: 'b1' }), retired: false });
  });

  it('opens nothing with a number the borrower gave up, and says it was one', async () => {
    const m = memory();
    m.borrowers.set('b1', record('b1', NEW));
    m.phones.set(OLD, { borrowerId: 'b1', isCurrent: false, linkedBy: 'REGISTRATION' });
    expect(await m.identity.resolveForSignIn(OLD)).toEqual({ borrower: null, retired: true });
    // The phone history still knows it (resolveByPhone, used for staff checks and scoring data).
    expect((await m.identity.resolveByPhone(OLD))?.id).toBe('b1');
  });

  it('leaves a number never seen to the usual new-customer path', async () => {
    expect(await memory().identity.resolveForSignIn('251999999999')).toEqual({ borrower: null, retired: false });
  });
});

describe('moving a borrower onto a new number', () => {
  it('makes the new number current and keeps the old one on record', async () => {
    const m = memory();
    m.borrowers.set('b1', record('b1', OLD));
    m.phones.set(OLD, { borrowerId: 'b1', isCurrent: true, linkedBy: 'REGISTRATION' });
    const { merge } = await m.identity.linkPhone('b1', NEW, 'APPROVAL', m.system);
    expect(merge).toBeNull();
    expect(m.borrowers.get('b1')!.phoneNumber).toBe(NEW);
    expect(m.phones.get(NEW)).toMatchObject({ borrowerId: 'b1', isCurrent: true, linkedBy: 'APPROVAL' });
    expect(m.phones.get(OLD)).toMatchObject({ borrowerId: 'b1', isCurrent: false });
  });

  it('folds in the record the new number already created, moving its loans', async () => {
    const m = memory();
    m.borrowers.set('b1', record('b1', OLD));
    m.borrowers.set('dup', record('dup', NEW));
    m.loans.set('loan-on-dup', 'dup');
    const { merge } = await m.identity.linkPhone('b1', NEW, 'ACCOUNT_MATCH', m.system);
    expect(merge?.movedLoans).toBe(1);
    expect(m.loans.get('loan-on-dup')).toBe('b1');
    expect(m.borrowers.get('dup')).toMatchObject({ status: 'MERGED', mergedIntoId: 'b1' });
    expect(m.borrowers.get('b1')!.phoneNumber).toBe(NEW);
  });

  it('carries a restriction across, so merging is never a way to shed one', async () => {
    const m = memory();
    m.borrowers.set('b1', record('b1', OLD));
    m.borrowers.set('dup', record('dup', NEW, { isNpl: true, nplSince: new Date('2026-02-01'), status: 'BLOCKED' }));
    await m.identity.linkPhone('b1', NEW, 'APPROVAL', m.system);
    expect(m.borrowers.get('b1')).toMatchObject({ isNpl: true, status: 'BLOCKED' });
  });

  it('refuses a borrower already merged into another record', async () => {
    const m = memory();
    m.borrowers.set('b1', record('b1', OLD, { mergedIntoId: 'other' }));
    await expect(m.identity.linkPhone('b1', NEW, 'APPROVAL', m.system)).rejects.toThrow(/already been merged/);
  });
});
