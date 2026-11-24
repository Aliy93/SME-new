import type { DocumentModel } from '#core/application/ports/document.port.js';
import type { Settings, SettingValue } from '#core/application/ports/settings.port.js';
import { findFontFiles, fontFor, PdfkitDocumentRenderer } from './pdfkit-document.renderer.js';

const settings = (values: Record<string, SettingValue> = {}): Settings =>
  ({
    all: () => Promise.resolve({ 'company.name': 'Nib International Bank', 'documents.pageSize': 'A4', ...values }),
  }) as unknown as Settings;

/** The fonts a PDF embeds, without pdfkit's six-letter subset prefix ("ABCDEF+Ebrima" → "Ebrima"). */
const embeddedFonts = (pdf: Buffer): Set<string> =>
  new Set([...pdf.toString('latin1').matchAll(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?([^\s/>]+)/g)].map((m) => m[1]!));

describe('fonts for Amharic text', () => {
  it('keeps Latin text in Helvetica, with or without a Unicode font', () => {
    expect(fontFor('Loan statement', 'bold', true)).toBe('Helvetica-Bold');
    expect(fontFor('ETB 1,250.00', 'regular', false)).toBe('Helvetica');
  });

  it('prints text with Ethiopic letters in the Unicode font when one is installed', () => {
    expect(fontFor('አበበ ከበደ', 'regular', true)).toBe('Unicode');
    expect(fontFor('21 ኅዳር 2019 ዓ.ም.', 'bold', true)).toBe('Unicode-Bold');
    // No italic Ethiopic face exists: italic uses the regular one.
    expect(fontFor('ምንም የለም', 'italic', true)).toBe('Unicode');
  });

  it('falls back to Helvetica when no font with Ethiopic letters is installed', () => {
    expect(fontFor('አበበ ከበደ', 'regular', false)).toBe('Helvetica');
  });

  it('takes the first candidate whose regular and bold files both exist', () => {
    const candidates = [
      { regular: '/a/regular.ttf', bold: '/a/missing-bold.ttf' },
      { regular: '/b/regular.otf', bold: '/b/bold.otf' },
    ];
    const present = new Set(['/a/regular.ttf', '/b/regular.otf', '/b/bold.otf']);
    expect(findFontFiles(candidates, (p) => present.has(p))).toEqual(candidates[1]);
    expect(findFontFiles(candidates, () => false)).toBeNull();
  });
});

describe('rendering a document with Amharic text', () => {
  const model: DocumentModel = {
    title: 'Repayment receipt',
    number: 'RCP-000042',
    filename: 'receipt-RCP-000042',
    fields: [
      { label: 'Borrower', value: 'አበበ ከበደ' },
      { label: 'Amount', value: 1250, format: 'money' },
    ],
    sections: [
      {
        kind: 'table',
        title: 'How the payment was applied',
        columns: [
          { key: 'part', label: 'Paid towards' },
          { key: 'amount', label: 'Amount', align: 'end', format: 'money' },
        ],
        rows: [
          { part: 'Interest', amount: 50 },
          { part: 'ወለድ', amount: 0 },
        ],
      },
      { kind: 'text', title: 'Note', text: 'ክፍያው በ21 ኅዳር 2019 ዓ.ም. ተቀብሏል።' },
    ],
  };

  it('produces a PDF, and uses the installed Unicode font only for the Amharic text', async () => {
    const rendered = await new PdfkitDocumentRenderer(settings({ 'documents.footer': 'ሰነዱ በኮምፒውተር የተዘጋጀ ነው።' })).render(
      model,
    );
    expect(rendered.content.subarray(0, 5).toString()).toBe('%PDF-');
    const fonts = embeddedFonts(rendered.content);
    expect(fonts.has('Helvetica')).toBe(true);

    const files = findFontFiles();
    if (files) {
      // Ebrima on Windows, FreeSerif in the container image and in CI.
      expect([...fonts].some((f) => /Ebrima|FreeSerif/i.test(f))).toBe(true);
    } else {
      expect([...fonts].every((f) => f.startsWith('Helvetica'))).toBe(true);
    }
  });

  it('embeds no extra font in a document without Amharic text', async () => {
    const english: DocumentModel = { ...model, fields: [], sections: [] };
    const rendered = await new PdfkitDocumentRenderer(settings()).render(english);
    expect([...embeddedFonts(rendered.content)].every((f) => f.startsWith('Helvetica'))).toBe(true);
  });
});
