import {
  checkStaffEmailText,
  STAFF_EMAIL_DEFINITIONS,
  STAFF_EMAILS_BY_CODE,
  staffEmailParagraphs,
} from './staff-email-templates.js';

const payout = STAFF_EMAILS_BY_CODE.get('PAYOUT_UNCONFIRMED')!;

describe('staff e-mail templates', () => {
  it('use only their own placeholders in their default wording', () => {
    for (const definition of STAFF_EMAIL_DEFINITIONS) {
      expect(checkStaffEmailText(definition, definition.subject, 'Subject', 200), definition.code).toBeNull();
      expect(checkStaffEmailText(definition, definition.body, 'Text', 2000), definition.code).toBeNull();
    }
  });

  it('refuse a placeholder the e-mail does not have, naming the ones it has', () => {
    expect(checkStaffEmailText(payout, 'Loan {loanNo}', 'The subject', 200)).toMatch(
      /uses \{loanNo\}.*Available: \{platform\}, \{loanNumber\}/,
    );
    expect(checkStaffEmailText(payout, '   ', 'The subject', 200)).toBe('The subject cannot be empty.');
    expect(checkStaffEmailText(payout, 'x'.repeat(201), 'The subject', 200)).toMatch(/longer than 200/);
  });

  it('fill in a body as paragraphs, split on blank lines', () => {
    expect(staffEmailParagraphs('Loan {loanNumber}  is waiting.\n\n\nCheck {missing} it.', { loanNumber: 'LN-1' })).toEqual([
      'Loan LN-1 is waiting.',
      'Check it.',
    ]);
  });
});
