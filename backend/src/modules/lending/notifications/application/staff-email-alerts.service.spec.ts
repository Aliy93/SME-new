import { Logger } from '@nestjs/common';
import type { StaffAlert } from '#modules/lending/kernel/application/ports/staff-alerts.port.js';
import { StaffEmailAlerts } from './staff-email-alerts.service.js';

const ALERT: StaffAlert = {
  template: 'PAYOUT_UNCONFIRMED',
  vars: { loanNumber: 'LN-000201', amount: 'ETB 1,800.41', account: '1000234567890', bankSaid: 'Core banking refused the payout.' },
  about: { entity: 'Loan', entityId: 'l-1', providerId: 'p-1', borrowerId: 'b-1' },
  link: '/admin/disbursements?status=UNCONFIRMED',
};

/** Staff by id: what they are confined to (the scoping attributes) and their address. */
const STAFF: Record<string, { attributes: Record<string, string | null>; email: string; name: string }> = {
  platform: { attributes: { providerId: null, units: null }, email: 'ops@bank.test', name: 'Platform Ops' },
  ownProvider: { attributes: { providerId: 'p-1', units: null }, email: 'p1@bank.test', name: 'Provider One' },
  otherProvider: { attributes: { providerId: 'p-2', units: null }, email: 'p2@bank.test', name: 'Provider Two' },
  ownBranch: { attributes: { providerId: null, units: 'BRANCH:B01' }, email: 'b01@bank.test', name: 'Branch One' },
  otherBranch: { attributes: { providerId: null, units: 'BRANCH:B09' }, email: 'b09@bank.test', name: 'Branch Nine' },
};

function setup(
  options: {
    saved?: { subject: string; body: string; active: boolean } | null;
    holders?: string[];
    failFor?: string;
    /** The website address set under E-mail. */
    website?: string;
  } = {},
) {
  const log = { record: vi.fn((_rows: unknown[]) => Promise.resolve()) };
  const mailer = {
    send: vi.fn((draft: { to: string }) =>
      draft.to === options.failFor ? Promise.reject(new Error('SMTP refused')) : Promise.resolve(),
    ),
  };
  const users = {
    findActiveUserIds: vi.fn(() => Promise.resolve(options.holders ?? Object.keys(STAFF))),
    findContacts: vi.fn((ids: readonly string[]) =>
      Promise.resolve(ids.map((id) => ({ id, username: id, email: STAFF[id]!.email, fullName: STAFF[id]!.name }))),
    ),
  };
  const attributes = {
    scopingKeys: () => ['providerId', 'units'],
    resolve: (id: string) => Promise.resolve(STAFF[id]!.attributes),
    withheld: () => false,
  };
  const service = new StaffEmailAlerts(
    { get: () => Promise.resolve(options.saved ?? null) } as never,
    log as never,
    mailer,
    users as never,
    attributes as never,
    {
      borrower: () => Promise.resolve({ id: 'b-1', name: 'Abebe Kebede', phoneNumber: '251911223344' }),
      providerName: () => Promise.resolve('Addis SME Finance'),
      borrowerBranch: () => Promise.resolve('B01'),
    } as never,
    { app: { publicUrl: 'https://lending.bank.test' } } as never,
    { requestScope: () => Promise.resolve({ providerId: 'p-1', units: ['BRANCH:B01', 'DISTRICT:D1'] }) } as never,
    {
      platformName: () => Promise.resolve('Nib SME'),
      websiteAddress: (server: string) => Promise.resolve(options.website ?? server),
    } as never,
  );
  const logged = () => log.record.mock.calls.flatMap(([rows]) => rows as Array<Record<string, unknown>>);
  return { service, mailer, users, logged };
}

describe('an e-mail to staff about work waiting for them', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('goes to those who could act on it: holding the right, and not confined to another provider or branch', async () => {
    const { service, mailer, users, logged } = setup();
    await expect(service.send(ALERT)).resolves.toBe(3);
    expect(users.findActiveUserIds).toHaveBeenCalledWith({ allPermissions: ['lending.disbursements:update'] }, 200);
    expect(mailer.send.mock.calls.map(([draft]) => draft.to).sort()).toEqual([
      'b01@bank.test',
      'ops@bank.test',
      'p1@bank.test',
    ]);
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Reconcile the payout of LN-000201',
        // The borrower and provider are named from the record.
        paragraphs: [expect.stringContaining('(Abebe Kebede, Addis SME Finance). It said: Core banking refused the payout.'), expect.any(String)],
        action: { label: 'Open in the console', url: 'https://lending.bank.test/admin/disbursements?status=UNCONFIRMED' },
      }),
    );
    expect(logged()).toHaveLength(3);
    expect(logged()[0]).toMatchObject({ status: 'SENT', providerId: 'p-1', branchCode: 'B01', entityId: 'l-1' });
  });

  it('links to the website address set under E-mail, not the server’s own', async () => {
    const { service, mailer } = setup({ website: 'https://sme.nib.test', holders: ['platform'] });
    await service.send(ALERT);
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({
        action: { label: 'Open in the console', url: 'https://sme.nib.test/admin/disbursements?status=UNCONFIRMED' },
      }),
    );
  });

  it('uses the operator’s wording when it was edited', async () => {
    const { service, mailer } = setup({
      saved: { subject: '{platform}: payout {loanNumber} to check', body: 'Please check {loanNumber}.', active: true },
      holders: ['platform'],
    });
    await service.send(ALERT);
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Nib SME: payout LN-000201 to check', paragraphs: ['Please check LN-000201.'] }),
    );
  });

  it('is logged as skipped, and sent to nobody, when switched off', async () => {
    const { service, mailer, logged } = setup({ saved: { subject: 's', body: 'b', active: false } });
    await expect(service.send(ALERT)).resolves.toBe(0);
    expect(mailer.send).not.toHaveBeenCalled();
    expect(logged()).toEqual([expect.objectContaining({ status: 'SKIPPED', recipient: '', error: expect.stringContaining('switched off') })]);
  });

  it('is logged as skipped when nobody could act on it', async () => {
    const { service, mailer, logged } = setup({ holders: ['otherProvider', 'otherBranch'] });
    await expect(service.send(ALERT)).resolves.toBe(0);
    expect(mailer.send).not.toHaveBeenCalled();
    expect(logged()).toEqual([expect.objectContaining({ status: 'SKIPPED', error: expect.stringContaining('Nobody') })]);
  });

  it('logs a refused delivery as failed and still reaches the others', async () => {
    const { service, logged } = setup({ holders: ['platform', 'ownProvider'], failFor: 'p1@bank.test' });
    await expect(service.send(ALERT)).resolves.toBe(1);
    expect(logged()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ recipient: 'ops@bank.test', status: 'SENT' }),
        expect.objectContaining({ recipient: 'p1@bank.test', status: 'FAILED', error: 'SMTP refused' }),
      ]),
    );
  });
});
