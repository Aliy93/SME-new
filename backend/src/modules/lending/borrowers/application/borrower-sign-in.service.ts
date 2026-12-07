import { Inject, Injectable, Logger } from '@nestjs/common';
import { ApiError } from '#modules/lending/domain/errors.js';
import { isValidEthiopianPhone, normalizePhone } from '#modules/lending/domain/format.js';
import { unwrapSuperAppToken } from '#modules/lending/domain/super-app-token.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BORROWER_SESSIONS,
  type BorrowerSessions,
  type IssuedBorrowerSession,
} from '#modules/lending/kernel/application/ports/borrower-sessions.port.js';
import { SUPER_APP, type SuperApp } from '#modules/lending/kernel/application/ports/super-app.port.js';
import type { BorrowerRecord } from '../domain/borrower.js';
import { BorrowerBanking, type AccountLookup } from './bank-accounts.service.js';
import { BorrowerIdentity } from './borrower-identity.service.js';

export interface SignInMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface SignInResult {
  borrowerId: string;
  isNew: boolean;
  isTest: boolean;
  session: IssuedBorrowerSession;
}

/**
 * Borrower sign-in. The super app is the identity provider: its token
 * resolves to a phone number, and that number is the borrower. A first-time
 * number is registered automatically. Every sign-in gets a borrower session —
 * never a staff one (the previous system opened an admin session with no
 * password when a phone matched a staff account).
 */
@Injectable()
export class BorrowerSignIn {
  private readonly logger = new Logger('BorrowerSignIn');

  constructor(
    @Inject(SUPER_APP) private readonly superApp: SuperApp,
    @Inject(BORROWER_SESSIONS) private readonly sessions: BorrowerSessions,
    private readonly identity: BorrowerIdentity,
    private readonly banking: BorrowerBanking,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
  ) {}

  /** Exchanges a super-app token for a borrower session. */
  async connect(rawToken: string, meta: SignInMeta): Promise<SignInResult> {
    const bare = unwrapSuperAppToken(rawToken.replace(/^Bearer\s+/i, ''));
    if (!bare) throw new ApiError(400, 'Super app token is missing.');
    const { phone } = await this.superApp.validateToken(`Bearer ${bare}`);
    const phoneNumber = normalizePhone(phone);
    if (!isValidEthiopianPhone(phoneNumber)) {
      throw new ApiError(401, 'Your super app account does not have a usable phone number.');
    }
    return this.open(phoneNumber, { superAppToken: bare, isTest: false, ...meta });
  }

  /** The development sign-in (ALLOW_TEST_LOGIN; never in production). */
  testLogin(phoneNumber: string, fullName: string | null, meta: SignInMeta): Promise<SignInResult> {
    return this.open(phoneNumber, { superAppToken: '', isTest: true, fullName, ...meta });
  }

  private async open(
    phoneNumber: string,
    input: { superAppToken: string; isTest: boolean; fullName?: string | null } & SignInMeta,
  ): Promise<SignInResult> {
    // Only by the number the borrower uses now. A borrower who changed SIM comes
    // back on the new number (matched to their accounts below, or changed by
    // staff); the number they gave up opens nothing, whoever holds it now.
    const { borrower: existing, retired } = await this.identity.resolveForSignIn(phoneNumber);
    if (retired) {
      throw new ApiError(
        403,
        'This number is no longer linked to a loan account. Open the app with your current number, or contact the bank.',
      );
    }

    // An unknown number may still be a borrower we know: ask core banking whose
    // accounts it holds. A bank that cannot be reached means "not recognised".
    const lookup = existing ? null : await this.banking.lookupForSignIn(phoneNumber);
    const recognised = existing || !lookup ? null : await this.recogniseByBankAccount(phoneNumber, lookup, input);

    let borrower: BorrowerRecord = existing
      ? await this.identity.touch(existing.id)
      : recognised
        ? await this.identity.touch(recognised.id)
        : await this.identity.register(phoneNumber, input.fullName || null);

    if (borrower.status === 'BLOCKED') {
      throw new ApiError(403, 'This account is blocked. Please contact support.');
    }

    // Accounts and name, so the borrower is greeted by name and can apply at once.
    const bank =
      lookup ??
      ((await this.banking.detailsAreStale(borrower))
        ? await this.banking.lookupForSignIn(borrower.phoneNumber)
        : null);
    if (bank) {
      try {
        const { fullName } = await this.banking.applyLookup(borrower, bank, {
          reason: 'SIGN_IN',
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        });
        borrower = { ...borrower, fullName };
      } catch (error) {
        this.logger.error({ err: error }, 'Could not store accounts from core banking');
      }
    }

    void this.banking.prefetch(borrower);

    const session = await this.sessions.create({
      borrowerId: borrower.id,
      phone: borrower.phoneNumber,
      superAppToken: input.superAppToken,
      isTest: input.isTest || undefined,
    });

    await this.audit.record({
      actorId: borrower.phoneNumber,
      actorType: 'BORROWER',
      action: input.isTest
        ? 'BORROWER_TEST_SESSION_STARTED'
        : existing || recognised
          ? 'BORROWER_SESSION_STARTED'
          : 'BORROWER_REGISTERED',
      entity: 'Borrower',
      entityId: borrower.id,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });

    return { borrowerId: borrower.id, isNew: !existing && !recognised, isTest: input.isTest, session };
  }

  /**
   * Recognises a returning borrower whose number changed, by the bank account
   * the new number holds. Conservative, because an account can have more than
   * one holder: bank-confirmed accounts only, exactly one candidate, every link
   * audited; operators can switch it off (lending.linkPhoneByVerifiedAccount).
   */
  private async recogniseByBankAccount(
    phoneNumber: string,
    lookup: AccountLookup,
    input: SignInMeta,
  ): Promise<BorrowerRecord | null> {
    if (!(await this.settings.linkPhoneByVerifiedAccount().catch(() => true))) return null;
    // A simulated lookup answers for any number at all, so it proves nothing.
    if (lookup.simulated) return null;

    const numbers = lookup.accounts.map((a) => a.accountNumber).filter(Boolean);
    const candidates = await this.identity.holdersOfAccounts(numbers);
    if (candidates.length !== 1) {
      if (candidates.length > 1) {
        this.logger.warn('Several borrowers hold the accounts of this number; leaving it to staff');
      }
      return null;
    }
    const borrower = await this.identity.find(candidates[0]!).catch(() => null);
    if (!borrower || borrower.mergedIntoId) return null;

    const previousPhone = borrower.phoneNumber;
    const matched = await this.identity.matchedAccount(borrower.id, numbers);
    try {
      await this.identity.linkPhone(borrower.id, phoneNumber, 'ACCOUNT_MATCH', {
        id: 'SYSTEM',
        name: 'Super app sign-in',
        type: 'SYSTEM',
      });
    } catch (error) {
      this.logger.error({ err: error }, 'Could not link the new number to the borrower');
      return null;
    }
    await this.audit.record({
      actorId: phoneNumber,
      actorType: 'SYSTEM',
      action: 'BORROWER_PHONE_LINKED',
      entity: 'Borrower',
      entityId: borrower.id,
      details: {
        previousPhone,
        newPhone: phoneNumber,
        matchedOnAccount: matched,
        basis: 'CBS verified account',
      },
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    return this.identity.find(borrower.id);
  }
}
