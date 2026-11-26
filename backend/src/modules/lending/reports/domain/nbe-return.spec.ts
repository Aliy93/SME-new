import {
  facilityType,
  NBE_RETURN_COLUMNS,
  nbeIdentifier,
  nbeIdentifiers,
  nbeReturnRow,
} from './nbe-return.js';
import type { RegulatoryRow } from './report-figures.js';

describe('the National Bank loan return', () => {
  it('keeps the regulator’s template, column for column', () => {
    expect(NBE_RETURN_COLUMNS.map((c) => c.header)).toEqual([
      'First Name',
      'Middle Name',
      'Last Name',
      'Gender',
      'Personal Income Level',
      'National ID/Fayda No',
      'TIN',
      'Other ID No',
      'Region',
      'Zone',
      'Sub-city',
      'Woreda',
      'Kebele',
      'House No',
      'Tel. No',
      'Personal Loan',
      'Working Capital Loan',
      'Buy Now Pay Later',
      'Revolving Credit',
      'MSME Loans',
      'Other',
      'Application Amount',
      'Purpose of Loan',
      'Loan Account Ref No',
      'Approved/Disbursed Amount',
      'Disbursement Date',
      'Repayment Frequency',
      'Duration (Days)',
      'Outstanding Balance',
      'Settlement Date',
      'Loan Status/Classification',
      'Loan Cycle',
      'Interest Rate',
      'Service Charge',
      'Credit Score',
    ]);
  });

  it.each([
    ['BNPL 30 days', 'BNPL'],
    ['Buy now pay later', 'BNPL'],
    ['Personal loan', 'PERSONAL'],
    ['Consumer goods', 'PERSONAL'],
    ['Merchant working capital', 'WORKING_CAPITAL'],
    ['Revolving trade line', 'REVOLVING'],
    ['SME growth loan', 'MSME'],
    ['Micro enterprise', 'MSME'],
    ['Quick loan', 'OTHER'],
  ])('reports “%s” as %s', (name, type) => {
    expect(facilityType(name)).toBe(type);
  });

  it('files the bank’s typed documents under the identifier columns', () => {
    expect(nbeIdentifier('National ID (Fayda)')).toBe('NATIONAL_ID');
    expect(nbeIdentifier('Fayda number')).toBe('NATIONAL_ID');
    expect(nbeIdentifier('TIN')).toBe('TIN');
    expect(nbeIdentifier('Taxpayer identification number')).toBe('TIN');
    expect(nbeIdentifier('Trade licence number')).toBe('OTHER');
    const types = [
      { id: 't1', name: 'TIN' },
      { id: 't2', name: 'Fayda ID' },
      { id: 't3', name: 'Trade licence' },
    ];
    expect(nbeIdentifiers({ t1: ' 0012 ', t2: 'FAN-9', t3: 'TL-1' }, types, '1000001')).toEqual({
      nationalId: 'FAN-9',
      tin: '0012',
      otherIdNo: 'TL-1',
    });
    // No other identifier: the account the loan was paid to, as the pilot reported.
    expect(nbeIdentifiers({ t1: '0012' }, types, '1000001').otherIdNo).toBe('1000001');
  });

  it('fills a row in template order, the facility amount under its own type only', () => {
    const row = {
      loanId: 'l1',
      loanNumber: 'LN-7',
      status: 'ACTIVE',
      provider: 'Lender One',
      product: 'Merchant working capital',
      facility: 'WORKING_CAPITAL',
      firstName: 'Abebe',
      middleName: 'Kebede',
      lastName: 'Tesfaye',
      phoneNumber: '251911000001',
      account: '1000001',
      region: 'Addis Ababa',
      city: 'Bole',
      occupation: '',
      monthlyIncome: 15000,
      documents: {},
      applicationAmount: 120_000,
      approvedAmount: 100_000,
      disbursementDate: '2026-10-01',
      maturityDate: '2026-10-31',
      durationDays: 30,
      repaymentFrequency: 'Single payment',
      interestRate: '0.1% per day',
      serviceCharge: '2%',
      outstanding: 40_000,
      daysPastDue: 0,
      classification: 'Pass',
      settlementDate: null,
      loanCycle: 2,
      creditScore: 72,
    } satisfies RegulatoryRow;
    const cells = nbeReturnRow(row, { nationalId: 'FAN-9', tin: '', otherIdNo: '1000001' });
    expect(cells.map((c) => c.key)).toEqual(NBE_RETURN_COLUMNS.map((c) => c.key));
    const value = Object.fromEntries(cells.map((c) => [c.key, c.value.value]));
    expect(value).toMatchObject({
      firstName: 'Abebe',
      gender: '',
      personalIncomeLevel: 15000,
      nationalId: 'FAN-9',
      subCity: 'Bole',
      woreda: '',
      phoneNo: '251911000001',
      PERSONAL: null,
      WORKING_CAPITAL: 100_000,
      OTHER: null,
      applicationAmount: 120_000,
      purposeOfLoan: 'Merchant working capital',
      loanAccountRefNo: 'LN-7',
      outstandingBalance: 40_000,
      settlementDate: '',
      classification: 'Pass',
      loanCycle: 2,
      creditScore: 72,
    });
  });
});
