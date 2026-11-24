import type { BorrowerMessage } from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import { SmsBorrowerNotifier } from './borrower-notifier.service.js';

interface Saved {
  bodyEn: string;
  bodyAm: string | null;
  active: boolean;
}

function setup(options: { language: 'en' | 'am'; enabled?: boolean; saved?: Saved | null }) {
  const sent: Array<{ phone: string; body: string }> = [];
  const logged: Array<{ body: string; status: string; error: string | null }> = [];
  const notifier = new SmsBorrowerNotifier(
    { get: () => Promise.resolve(options.saved ?? null) } as never,
    {
      record: (entry: { body: string; status: string; error: string | null }) => {
        logged.push(entry);
        return Promise.resolve();
      },
    } as never,
    {
      send: (phone: string, body: string) => {
        sent.push({ phone, body });
        return Promise.resolve({ ok: true });
      },
    } as never,
    { loan: () => Promise.resolve(null), applicationProvider: () => Promise.resolve(null) } as never,
    {
      notificationsEnabled: () => Promise.resolve(options.enabled ?? true),
      smsLanguage: () => Promise.resolve(options.language),
      platformName: () => Promise.resolve('SME Lending'),
    } as never,
  );
  return { notifier, sent, logged };
}

const reminder: BorrowerMessage = {
  phone: '251911223344',
  template: 'DUE_REMINDER',
  vars: { amount: 'ETB 6,891.25', dueDate: '30 Nov 2026', loanNumber: 'LN-000184' },
  varsAm: { dueDate: '21 ኅዳር 2019 ዓ.ም.' },
  providerId: 'p-1',
};

describe('borrower SMS language', () => {
  it('sends Amharic with the Amharic values (the Ethiopian date)', async () => {
    const { notifier, sent } = setup({ language: 'am' });
    expect(await notifier.notify(reminder)).toBe('SENT');
    expect(sent[0]!.body).toContain('21 ኅዳር 2019 ዓ.ም.');
    expect(sent[0]!.body).toContain('ETB 6,891.25');
    expect(sent[0]!.body).not.toContain('30 Nov 2026');
  });

  it('sends English with the English values, ignoring the Amharic ones', async () => {
    const { notifier, sent } = setup({ language: 'en' });
    await notifier.notify(reminder);
    expect(sent[0]!.body).toBe(
      'SME Lending: ETB 6,891.25 is due on 30 Nov 2026 for loan LN-000184. Please repay on time to avoid penalties.',
    );
  });

  it('falls back to English, with English values, when the edited template has no Amharic text', async () => {
    const { notifier, sent } = setup({
      language: 'am',
      saved: { bodyEn: 'Pay {amount} by {dueDate}.', bodyAm: null, active: true },
    });
    await notifier.notify(reminder);
    expect(sent[0]!.body).toBe('Pay ETB 6,891.25 by 30 Nov 2026.');
  });

  it('logs the message without sending it when borrower SMS is switched off', async () => {
    const { notifier, sent, logged } = setup({ language: 'am', enabled: false });
    expect(await notifier.notify(reminder)).toBe('SKIPPED');
    expect(sent).toEqual([]);
    expect(logged[0]).toMatchObject({ status: 'SKIPPED', error: 'Borrower SMS is switched off in Settings.' });
    expect(logged[0]!.body).toContain('21 ኅዳር 2019 ዓ.ም.');
  });
});
