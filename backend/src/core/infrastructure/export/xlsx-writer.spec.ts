import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readXlsxRows } from '#modules/lending/kernel/infrastructure/xlsx-reader.js';
import { AmountCell, buildWorkbook, buildXlsx, columnName } from './xlsx-writer.js';

/** One entry of a workbook, as text. */
function part(workbook: Buffer, name: string): string {
  const at = workbook.indexOf(Buffer.from(name, 'utf8'));
  const local = at - 30;
  const size = workbook.readUInt32LE(local + 18);
  const from = at + Buffer.byteLength(name);
  return inflateRawSync(workbook.subarray(from, from + size)).toString('utf8');
}

describe('an Excel export', () => {
  it('reads back as it was written, Amharic included', () => {
    const workbook = buildXlsx(
      ['Name', 'Loans', 'Amount', 'Open'],
      [
        ['አበበ በቀለ', 3, new AmountCell('1234567.50'), true],
        ['a < b & "c"', null, new AmountCell('-5.00'), false],
      ],
      'Loan book',
    );
    const rows = readXlsxRows(workbook);
    expect(rows[0]).toEqual(['Name', 'Loans', 'Amount', 'Open']);
    expect(rows[1]!.slice(0, 3)).toEqual(['አበበ በቀለ', '3', '1234567.50']);
    expect(rows[2]![0]).toBe('a < b & "c"');
    expect(rows[2]![2]).toBe('-5.00');
  });

  it('keeps amounts exact, as numbers Excel can add up', () => {
    // 0.1 + 0.2, and more digits than a float keeps
    const sheet = part(buildXlsx(['A'], [[new AmountCell('90071992547409.93')]]), 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<c r="A2" s="2"><v>90071992547409.93</v></c>');
    expect(() => new AmountCell('1e5')).toThrow();
    expect(() => new AmountCell('12.5')).toThrow();
  });

  it.each(['=1+1', '+1', '-1+1', '@SUM(A1)', '=HYPERLINK("https://evil.example")', '\t=1'])(
    'never writes a formula: %s',
    (text) => {
      const sheet = part(buildXlsx(['A'], [[text]]), 'xl/worksheets/sheet1.xml');
      expect(sheet).not.toContain('<f>');
      expect(sheet).toContain('t="inlineStr"');
    },
  );

  it('writes no character that would corrupt the file', () => {
    const sheet = part(buildXlsx(['A'], [['x\u0000\u0008y￿z\uD800']]), 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('>xyz<');
  });

  it('gives the same file for the same data', () => {
    const build = () => buildXlsx(['A'], [['x']], 'Sheet');
    expect(build().equals(build())).toBe(true);
  });

  it('names sheets as Excel allows', () => {
    const workbook = part(buildXlsx(['A'], [], "a/b\\c?d*e[f]g:h'i".repeat(4)), 'xl/workbook.xml');
    const name = /<sheet name="([^"]*)"/.exec(workbook)![1]!;
    expect(name.length).toBeLessThanOrEqual(31);
    expect(name).not.toMatch(/[\\/?*[\]:']/);
  });

  it('writes several reports into one workbook, a tab each, with names Excel accepts once', () => {
    const workbook = buildWorkbook([
      { name: 'Loans', header: ['Loan', 'Amount'], rows: [['LN-1', new AmountCell('100.00')]] },
      { name: 'Collections', header: ['Date'], rows: [['2026-11-01'], ['2026-11-02']] },
      { name: 'loans', header: ['Again'], rows: [] },
    ]);
    const book = part(workbook, 'xl/workbook.xml');
    expect([...book.matchAll(/<sheet name="([^"]*)" sheetId="(\d+)" r:id="(rId\d+)"\/>/g)].map((m) => m.slice(1))).toEqual([
      ['Loans', '1', 'rId1'],
      ['Collections', '2', 'rId2'],
      ['loans (2)', '3', 'rId3'],
    ]);
    expect(book).toContain(`localSheetId="1" hidden="1">'Collections'!$A$1:$A$3<`);
    expect(part(workbook, 'xl/_rels/workbook.xml.rels')).toContain('Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"');
    expect(part(workbook, '[Content_Types].xml')).toContain('/xl/worksheets/sheet3.xml');
    expect(part(workbook, 'xl/worksheets/sheet2.xml')).toContain('2026-11-02');
    // The first tab is what a reader of one sheet sees.
    expect(readXlsxRows(workbook)).toEqual([
      ['Loan', 'Amount'],
      ['LN-1', '100.00'],
    ]);
    expect(() => buildWorkbook([])).toThrow();
  });

  it('numbers columns as Excel does', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  });
});
