import { Injectable } from '@nestjs/common';
import type {
  CbsAccount,
  CbsCustomerInfo,
  CbsStatementLine,
  DisbursementCallResult,
} from '#modules/lending/domain/core-banking-data.js';
import type { LendingCoreBanking } from '../application/ports/lending-core-banking.port.js';

/** Deterministic per account, so a simulated borrower scores the same every time. */
function seedOf(accountNumber: string) {
  return Number(accountNumber.replace(/\D/g, '').slice(-6) || '0');
}

/**
 * Simulated core banking (CBS_SIMULATE, development only; always off in
 * production): sample accounts, successful disbursements, and stable customer
 * data and statements for credit scoring. To try a payout the bank does not
 * confirm, ask for an amount ending in .41 (refused) or .42 (no clear answer).
 */
@Injectable()
export class SimulatedLendingCoreBankingAdapter implements LendingCoreBanking {
  readonly simulated = true;

  customerAccounts(phone: string): Promise<CbsAccount[]> {
    const tail = phone.replace(/\D/g, '').slice(-8).padStart(8, '0');
    // A person's name, as the real service returns: it becomes the borrower's name.
    const holder = `Test Customer ${tail.slice(-4)}`;
    return Promise.resolve([
      { accountNumber: `1000${tail}`, accountName: holder, status: 'ACTIVE' },
      { accountNumber: `2000${tail}`, accountName: holder, status: 'ACTIVE' },
    ]);
  }

  disburse(input: { requestId: string; amount: string }): Promise<DisbursementCallResult> {
    const cents = (input.amount.split('.')[1] ?? '').padEnd(2, '0');
    if (cents === '41') {
      return Promise.resolve({
        outcome: 'FAILED',
        reference: null,
        httpStatus: 422,
        responseBody: JSON.stringify({ simulated: true, status: 'Failed', message: 'Simulated refusal' }),
        errorMessage: 'Core banking refused the payout (simulated: an amount ending in .41).',
      });
    }
    if (cents === '42') {
      return Promise.resolve({
        outcome: 'UNKNOWN',
        reference: null,
        httpStatus: 503,
        responseBody: null,
        errorMessage: 'Core banking responded 503 (simulated: an amount ending in .42).',
      });
    }
    return Promise.resolve({
      outcome: 'SUCCEEDED',
      reference: `SIM-${input.requestId.slice(0, 8).toUpperCase()}`,
      httpStatus: 200,
      responseBody: JSON.stringify({ simulated: true }),
      errorMessage: null,
    });
  }

  customerInfo(accountNumber: string): Promise<CbsCustomerInfo> {
    const seed = seedOf(accountNumber);
    return Promise.resolve({
      netMonthlyIncome: 8000 + (seed % 12) * 2500,
      dateOfBirth: `${1970 + (seed % 30)}-0${1 + (seed % 9)}-15`,
      accountOpeningDate: `${2012 + (seed % 12)}-0${1 + (seed % 9)}-01`,
      occupation: ['Trader', 'Farmer', 'Civil servant', 'Driver'][seed % 4] ?? null,
      region: ['Addis Ababa', 'Oromia', 'Amhara', 'Sidama'][seed % 4] ?? null,
      city: ['Addis Ababa', 'Adama', 'Bahir Dar', 'Hawassa'][seed % 4] ?? null,
      branchCode: ['ADD01', 'ADD02', 'BHD01', 'HAW01'][seed % 4] ?? null,
    });
  }

  statement(accountNumber: string, _from: Date, to: Date): Promise<CbsStatementLine[]> {
    const seed = seedOf(accountNumber);
    const lines: CbsStatementLine[] = [];
    let balance = 2000 + (seed % 7) * 1500;
    for (let month = 0; month < 6; month += 1) {
      const date = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - month, 10))
        .toISOString()
        .slice(0, 10);
      const deposit = 6000 + (seed % 9) * 1800 + month * 250;
      balance += deposit;
      lines.push({
        date,
        credit: deposit,
        debit: 0,
        balance,
        counterparty: `Customer ${1 + ((seed + month) % 5)}`,
      });
      const spend = Math.round(deposit * (0.55 + (seed % 4) * 0.1));
      balance -= spend;
      lines.push({ date, credit: 0, debit: spend, balance, counterparty: 'Supplier' });
    }
    return Promise.resolve(lines);
  }
}
