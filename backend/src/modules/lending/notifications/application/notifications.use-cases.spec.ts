import { TEMPLATE_DEFINITIONS } from '#modules/lending/domain/notification-templates.js';
import { NotificationsUseCases } from './notifications.use-cases.js';

describe('the message templates staff edit', () => {
  it('name every placeholder a message may use, {platform} included, as saving allows', async () => {
    const useCases = new NotificationsUseCases(
      { all: () => Promise.resolve([]) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const list = await useCases.templateList();
    expect(list).toHaveLength(TEMPLATE_DEFINITIONS.length);
    const repayment = list.find((t) => t.code === 'REPAYMENT_RECEIVED')!;
    expect(repayment.placeholders).toEqual(['platform', 'amount', 'loanNumber', 'receiptNo', 'balance']);
    // Every standard wording only uses what its message lists.
    for (const t of list) {
      const used = [...t.defaultEn.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      expect(t.placeholders, t.code).toEqual(expect.arrayContaining(used));
    }
  });
});
