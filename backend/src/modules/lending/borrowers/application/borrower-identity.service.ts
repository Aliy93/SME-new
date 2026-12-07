import { Inject, Injectable } from '@nestjs/common';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  LENDING_LOCKS,
  type LendingLocks,
} from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import {
  homeAfterMerge,
  type BorrowerRecord,
  type MergeResult,
  type PhoneLinkSource,
} from '../domain/borrower.js';
import { BORROWERS, type BorrowerRepository } from './ports/borrower.repository.js';

/**
 * Recognising a borrower who comes back on a different phone number.
 *
 * The super app gives us a phone number and nothing else. People change SIM
 * cards, and a loan does not end because a number did: look a borrower up by
 * their current number alone and a returning borrower arrives as a stranger,
 * with their live loan invisible and unpayable. Every loan hangs off the
 * immutable borrower id, so nothing is rewritten when a number changes — the
 * record takes the new number and keeps the old one in its history.
 */
@Injectable()
export class BorrowerIdentity {
  constructor(
    @Inject(BORROWERS) private readonly borrowers: BorrowerRepository,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly audit: LendingAuditTrail,
  ) {}

  /**
   * The borrower this number belongs to — the number they use now or one they
   * used before — following a merge to the surviving record.
   */
  async resolveByPhone(phoneNumber: string): Promise<BorrowerRecord | null> {
    const found =
      (await this.borrowers.findByPhone(phoneNumber)) ??
      (await this.borrowers.findByHistoricPhone(phoneNumber));
    return found ? this.followMerge(found) : null;
  }

  /**
   * Who signs in with this number: only a borrower whose number it is now
   * (following a merge). A number a borrower gave up (an approved change, or a
   * new SIM matched to their accounts) no longer opens their loans: the
   * operator may have given it to someone else. `retired` says it was one.
   */
  async resolveForSignIn(phoneNumber: string): Promise<{ borrower: BorrowerRecord | null; retired: boolean }> {
    const current = await this.borrowers.findByPhone(phoneNumber);
    if (current) return { borrower: await this.followMerge(current), retired: false };
    const former = await this.borrowers.findByHistoricPhone(phoneNumber);
    return { borrower: null, retired: former !== null };
  }

  async find(id: string): Promise<BorrowerRecord> {
    const borrower = await this.borrowers.findById(id);
    if (!borrower) throw new ApiError(404, 'Borrower not found.');
    return borrower;
  }

  /** A merged record forwards to the one that absorbed it (bounded against a hand-made cycle). */
  private async followMerge(borrower: BorrowerRecord): Promise<BorrowerRecord> {
    let current = borrower;
    for (let hops = 0; current.mergedIntoId && hops < 5; hops += 1) {
      const next = await this.borrowers.findById(current.mergedIntoId);
      if (!next) break;
      current = next;
    }
    return current;
  }

  /**
   * Every number this borrower has used, current one first. Uploaded scoring
   * data is keyed by number, so it is looked up against all of them.
   */
  async phoneNumbers(borrower: { id: string; phoneNumber: string }): Promise<string[]> {
    const numbers = new Set<string>([borrower.phoneNumber]);
    for (const n of await this.borrowers.phoneNumbers(borrower.id)) numbers.add(n);
    return [...numbers];
  }

  /** A borrower nobody has seen before, with their first number on record. */
  register(phoneNumber: string, fullName: string | null): Promise<BorrowerRecord> {
    return this.tx.run(async () => {
      const created = await this.borrowers.create(phoneNumber, fullName);
      await this.ensureCurrentPhoneRecorded(created.id, phoneNumber, 'REGISTRATION');
      return created;
    }, RETRY_DEADLOCKS);
  }

  /** Ensures a borrower's current number is in their phone history. */
  async ensureCurrentPhoneRecorded(borrowerId: string, phoneNumber: string, linkedBy: PhoneLinkSource) {
    const existing = await this.borrowers.phoneEntry(phoneNumber);
    if (existing && existing.borrowerId !== borrowerId) {
      throw new ApiError(409, 'That phone number already belongs to another borrower.');
    }
    if (existing?.isCurrent) return;
    await this.borrowers.makeCurrentPhone(borrowerId, phoneNumber, existing ? null : linkedBy);
  }

  /** Records a number against a borrower and makes it the one they sign in with. */
  private async adoptPhoneNumber(borrowerId: string, phoneNumber: string, linkedBy: PhoneLinkSource) {
    const owner = await this.borrowers.phoneEntry(phoneNumber);
    if (owner && owner.borrowerId !== borrowerId) {
      throw new ApiError(409, 'That phone number already belongs to another borrower.');
    }
    const clash = await this.borrowers.findByPhone(phoneNumber);
    if (clash && clash.id !== borrowerId) {
      throw new ApiError(409, 'That phone number already belongs to another borrower.');
    }
    await this.borrowers.makeCurrentPhone(borrowerId, phoneNumber, linkedBy);
    await this.borrowers.setPhoneNumber(borrowerId, phoneNumber);
  }

  /** Borrowers who hold one of these accounts, as core banking confirmed. */
  holdersOfAccounts(accountNumbers: readonly string[]): Promise<string[]> {
    return this.borrowers.holdersOfAccounts(accountNumbers);
  }

  matchedAccount(borrowerId: string, accountNumbers: readonly string[]) {
    return this.borrowers.matchedAccount(borrowerId, accountNumbers);
  }

  /**
   * Folds a duplicate record into the borrower it was always the same person
   * as. Everything keyed by borrower id moves to the survivor; the duplicate is
   * kept, marked MERGED and pointing at its successor. A restriction on either
   * record survives: a merge must never be a way to shed one.
   */
  private async merge(sourceId: string, targetId: string, actor: LendingActor): Promise<MergeResult> {
    if (sourceId === targetId) throw new ApiError(400, 'That is the same borrower.');
    const [source, target] = await Promise.all([this.find(sourceId), this.find(targetId)]);
    if (source.mergedIntoId) throw new ApiError(409, 'That borrower has already been merged.');

    const moved = await this.borrowers.moveDependents(sourceId, targetId);
    const movedAccounts = await this.borrowers.moveAccounts(sourceId, targetId);
    await this.borrowers.movePhones(sourceId, targetId);

    const restricted = source.isNpl || target.isNpl;
    const blocked = source.status === 'BLOCKED' || target.status === 'BLOCKED';
    await this.borrowers.updateAfterMerge(targetId, {
      isNpl: restricted,
      nplSince: restricted ? (target.nplSince ?? source.nplSince ?? new Date()) : null,
      status: blocked ? 'BLOCKED' : target.status,
      fullName: target.fullName ?? source.fullName,
      firstSeenAt: source.firstSeenAt < target.firstSeenAt ? source.firstSeenAt : target.firstSeenAt,
      ...homeAfterMerge(target, source),
    });
    await this.borrowers.markMerged(sourceId, targetId);

    this.audit.recordOnCommit({
      actorId: actor.id,
      actorName: actor.name,
      actorType: actor.type,
      action: 'BORROWER_MERGED',
      entity: 'Borrower',
      entityId: targetId,
      details: {
        mergedFrom: sourceId,
        mergedFromPhone: source.phoneNumber,
        intoPhone: target.phoneNumber,
        movedLoans: moved.loans,
        movedApplications: moved.applications,
        restrictionCarried: restricted,
      },
    });
    return {
      movedLoans: moved.loans,
      movedApplications: moved.applications,
      movedIntents: moved.intents,
      movedAccounts,
      movedAcceptances: moved.acceptances,
    };
  }

  /**
   * Moves a borrower onto a new number, absorbing any record that number
   * already created for them (the approved phone change and account matching).
   */
  linkPhone(
    borrowerId: string,
    newPhoneNumber: string,
    linkedBy: PhoneLinkSource,
    actor: LendingActor,
  ): Promise<{ merge: MergeResult | null }> {
    return this.tx.run(async () => {
      await this.locks.acquire(lockNames.borrower(borrowerId));
      const target = await this.find(borrowerId);
      if (target.mergedIntoId) {
        throw new ApiError(409, 'That borrower has already been merged into another record.');
      }
      const occupant = await this.resolveByPhone(newPhoneNumber);
      let merge: MergeResult | null = null;
      if (occupant && occupant.id !== borrowerId) {
        await this.locks.acquire(lockNames.borrower(occupant.id));
        // The borrower already used the app on the new number: fold that record in.
        merge = await this.merge(occupant.id, borrowerId, actor);
      }
      await this.adoptPhoneNumber(borrowerId, newPhoneNumber, linkedBy);
      return { merge };
    }, RETRY_DEADLOCKS);
  }

  setStatus(borrowerId: string, status: 'ACTIVE' | 'BLOCKED'): Promise<void> {
    return this.borrowers.setStatus(borrowerId, status);
  }

  setBranch(borrowerId: string, branchCode: string | null): Promise<void> {
    return this.borrowers.setBranch(borrowerId, branchCode);
  }

  touch(borrowerId: string): Promise<BorrowerRecord> {
    return this.borrowers.touchLastSeen(borrowerId);
  }

  loanCount(borrowerId: string): Promise<number> {
    return this.borrowers.loanCount(borrowerId);
  }
}
