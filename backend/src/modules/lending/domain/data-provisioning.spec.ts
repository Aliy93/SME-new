import { describe, expect, it } from 'vitest';
import {
  cleanColumn,
  dataSetChangeProblems,
  dataSetIssues,
  parseColumns,
  parseUpload,
  readCsvRows,
  readSampleColumns,
  UploadError,
  type DataColumn,
} from './data-provisioning.js';
import { SpreadsheetError } from './errors.js';

/** Stands in for the workbook reader: these tests only feed it files it cannot read. */
const unreadable = (): string[][] => {
  throw new SpreadsheetError('The file is not a valid .xlsx workbook.');
};

const columns = [
  { name: 'Phone', type: 'string' as const, isIdentifier: true },
  { name: 'Monthly revenue', type: 'number' as const, isIdentifier: false },
  { name: 'Registered', type: 'date' as const, isIdentifier: false },
  { name: 'Sector', type: 'string' as const, isIdentifier: false },
];

const csv = (text: string) => new TextEncoder().encode(text);

describe('readCsvRows', () => {
  it('handles quotes, doubled quotes and CRLF', () => {
    expect(readCsvRows('a,"b, c","say ""hi"""\r\n1,2,3\r\n')).toEqual([
      ['a', 'b, c', 'say "hi"'],
      ['1', '2', '3'],
    ]);
  });
});

describe('parseUpload', () => {
  it('accepts valid rows and reports each bad row with a reason', () => {
    const result = parseUpload(
      csv(
        [
          'phone,MONTHLY_REVENUE,registered,sector',
          '0911223344,"120,000",2020-01-15,Retail',
          '0911223345,lots,2020-01-15,Retail',
          '12345,1000,2020-01-15,Retail',
          '0911223346,5000,2020-02-30,Food',
          '0911223347,5000,,<script>alert(1)</script>',
          '+251911223344,9000,2021-03-01,Food',
        ].join('\n'),
      ),
      'profiles.csv',
      columns,
      unreadable,
    );
    expect(result.totalRows).toBe(6);
    expect(result.accepted).toEqual([
      {
        borrowerKey: '251911223344',
        data: {
          Phone: '251911223344',
          'Monthly revenue': 120000,
          Registered: '2020-01-15',
          Sector: 'Retail',
        },
      },
    ]);
    expect(result.rejections.map((r) => r.row)).toEqual([3, 4, 5, 6, 7]);
    expect(result.rejections[0]!.reason).toMatch(/must be a number/);
    expect(result.rejections[1]!.reason).toMatch(/phone/);
    expect(result.rejections[2]!.reason).toMatch(/date/);
    expect(result.rejections[3]!.reason).toMatch(/markup/);
    expect(result.rejections[4]!.reason).toMatch(/Duplicate of row 2/);
  });

  it('refuses a file missing a declared column, or of another type', () => {
    expect(() => parseUpload(csv('phone,sector\n0911223344,Retail'), 'x.csv', columns, unreadable)).toThrow(
      UploadError,
    );
    expect(() => parseUpload(csv('anything'), 'x.pdf', columns, unreadable)).toThrow(/xlsx or \.csv/);
  });
});

describe('dataSetIssues', () => {
  it('requires exactly one identifier column and unique names', () => {
    expect(dataSetIssues({ name: 'Profile', columns })).toEqual([]);
    expect(
      dataSetIssues({
        name: 'Profile',
        columns: columns.map((c) => ({ ...c, isIdentifier: false })),
      }),
    ).not.toEqual([]);
    expect(
      dataSetIssues({
        name: 'Profile',
        columns: [
          columns[0]!,
          { name: 'monthly revenue', type: 'number', isIdentifier: false } satisfies DataColumn,
          columns[1]!,
        ],
      }),
    ).not.toEqual([]);
  });
});

describe('a text column that lists its values (as Gebeya data types do)', () => {
  const sector = {
    name: 'Sector',
    type: 'string' as const,
    isIdentifier: false,
    options: ['Retail', 'Food'],
  };
  const listed = [columns[0]!, sector];

  it('is checked on upload, the cell kept as the list writes it', () => {
    const result = parseUpload(
      csv(['phone,sector', '0911223344,retail', '0911223355,Mining', '0911223366,'].join('\n')),
      'data.csv',
      listed,
      unreadable,
    );
    expect(result.accepted.map((a) => a.data)).toEqual([
      { Phone: '251911223344', Sector: 'Retail' },
      { Phone: '251911223366' },
    ]);
    expect(result.rejections).toEqual([
      { row: 3, reason: 'Sector must be one of Retail, Food (got "Mining").' },
    ]);
  });

  it('lists text values only, each once, without markup', () => {
    const issues = (column: DataColumn) =>
      dataSetIssues({ name: 'Profile', columns: [columns[0]!, column] });
    expect(issues(sector)).toEqual([]);
    expect(issues({ ...sector, type: 'number' })).not.toEqual([]);
    expect(issues({ ...sector, options: ['Retail', 'retail'] })).not.toEqual([]);
    expect(issues({ ...sector, options: ['<b>Retail</b>'] })).not.toEqual([]);
    expect(
      dataSetIssues({ name: 'Profile', columns: [{ ...columns[0]!, options: ['x'] }, sector] }),
    ).not.toEqual([]);
  });

  it('is kept trimmed, with no empty list', () => {
    expect(cleanColumn({ ...sector, name: ' Sector ', options: [' Retail ', '', 'Food'] })).toEqual(
      sector,
    );
    expect(cleanColumn({ ...sector, options: [] })).not.toHaveProperty('options');
    expect(parseColumns(JSON.stringify([columns[0], sector]))).toEqual([columns[0], sector]);
  });
});

describe('reading the columns of a sample file', () => {
  it('names them from the header, guesses each type and finds the phone column', () => {
    const sample = readSampleColumns(
      csv(
        [
          'Customer name,Mobile,Monthly revenue,Registered,Sector,Sector',
          'Abebe,0911223344,"120,000",2020-01-15,Retail,A',
          'Kebede,+251 911 22 33 55,95000.5,2021-03-02,food,B',
          'Almaz,911223366,,2019-11-30,Retail,',
        ].join('\n'),
      ),
      'sample.csv',
      unreadable,
    );
    expect(sample.sampledRows).toBe(3);
    expect(sample.columns).toEqual([
      {
        name: 'Customer name',
        type: 'string',
        isIdentifier: false,
        seen: ['Abebe', 'Almaz', 'Kebede'],
      },
      { name: 'Mobile', type: 'string', isIdentifier: true, seen: [] },
      { name: 'Monthly revenue', type: 'number', isIdentifier: false, seen: [] },
      { name: 'Registered', type: 'date', isIdentifier: false, seen: [] },
      { name: 'Sector', type: 'string', isIdentifier: false, seen: ['food', 'Retail'] },
      { name: 'Sector 2', type: 'string', isIdentifier: false, seen: ['A', 'B'] },
    ]);
  });

  it('refuses a file with no header row', () => {
    expect(() => readSampleColumns(csv('\n\n'), 'sample.csv', unreadable)).toThrow(UploadError);
    expect(() => readSampleColumns(csv('a,b'), 'sample.txt', unreadable)).toThrow(UploadError);
  });
});

describe('changing a data set the scoring model reads', () => {
  const before: DataColumn[] = [
    columns[0]!,
    { name: 'Sector', type: 'string', isIdentifier: false },
    { name: 'Monthly revenue', type: 'number', isIdentifier: false },
    { name: 'Notes', type: 'string', isIdentifier: false },
  ];
  const rules = [
    { field: 'sector', operator: 'in', value: 'Retail,Food' },
    { field: 'monthlyRevenue', operator: '>=', value: '10000' },
  ];

  it('lets columns the model does not read change freely', () => {
    const after = [
      before[0]!,
      before[1]!,
      before[2]!,
      { name: 'Remarks', type: 'date' as const, isIdentifier: false },
    ];
    expect(dataSetChangeProblems(before, after, rules)).toEqual([]);
    expect(dataSetChangeProblems(before, null, [])).toEqual([]);
  });

  it('refuses to remove, rename or retype a column the model reads', () => {
    expect(dataSetChangeProblems(before, [before[0]!, before[1]!], rules)).toEqual([
      '"Monthly revenue" is scored by the model: take it out of the model before removing or renaming it.',
    ]);
    expect(
      dataSetChangeProblems(
        before,
        [before[0]!, { ...before[1]!, type: 'date' }, before[2]!],
        rules,
      ),
    ).toEqual(['"Sector" is scored by the model: its type cannot change while the model uses it.']);
    expect(dataSetChangeProblems(before, null, rules)).toHaveLength(2);
  });

  it('refuses a list of values that leaves out a value a rule picks', () => {
    const listed = (options: string[]) => [before[0]!, { ...before[1]!, options }, before[2]!];
    expect(dataSetChangeProblems(before, listed(['retail', 'Food', 'Services']), rules)).toEqual(
      [],
    );
    expect(dataSetChangeProblems(before, listed(['Retail']), rules)).toEqual([
      '"Sector" is scored by the model with Food, which is not in its list of values.',
    ]);
  });
});
