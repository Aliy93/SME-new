// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp, setLocation } from '@/testing/render';
import { lp } from '../../permissions';
import { NotificationsPage } from './notifications-page';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type EmailTemplate = ApiSchemas['LendingStaffEmailTemplate'];

const payout: EmailTemplate = {
  code: 'PAYOUT_UNCONFIRMED',
  name: 'Payout to reconcile',
  trigger: 'Core banking refused a payout or gave no clear answer.',
  recipients: 'Staff who resolve disbursements, for the loan’s provider and branch.',
  placeholders: ['platform', 'loanNumber', 'amount'],
  subject: 'Reconcile the payout of {loanNumber}',
  body: 'Core banking did not confirm the payout of {amount}.',
  active: true,
  defaultSubject: 'Reconcile the payout of {loanNumber}',
  defaultBody: 'Core banking did not confirm the payout of {amount}.',
  updatedAt: null,
};

const ALL = [
  lp('notifications', 'read'),
  lp('notifications.templates', 'read'),
  lp('notifications.templates', 'update'),
  lp('notifications.logs', 'read'),
];

/** The settings as the server lists them: the website address, and others the Email tab leaves out. */
function settings(websiteUrl: string) {
  const def = (key: string, type: string, sensitive: boolean) => ({
    key,
    group: 'mail',
    label: key,
    type,
    sensitive,
    description: null,
    options: null,
    unit: null,
    min: null,
    max: null,
    required: false,
  });
  return {
    groups: ['mail'],
    definitions: [
      def('mail.replyTo', 'email', false),
      def('mail.websiteUrl', 'url', true),
      def('mail.footer', 'text', false),
    ],
    values: { 'mail.replyTo': '', 'mail.websiteUrl': websiteUrl, 'mail.footer': '' },
  };
}

function open(
  search: string,
  { websiteUrl = '', permissions = [] as string[], serverAddress = 'http://localhost:3000' } = {},
) {
  setLocation('/admin/notifications', search);
  const api = mockApi({
    'GET /api/settings': settings(websiteUrl),
    'PATCH /api/settings': settings(websiteUrl),
    'GET /api/lending/notifications/summary': {
      since: '2026-11-01',
      counts: { SENT: 4, FAILED: 0, SKIPPED: 0 },
      smsConfigured: true,
      enabled: true,
      language: 'en',
    },
    'GET /api/lending/notifications/email/summary': {
      since: '2026-11-01',
      counts: { SENT: 7, FAILED: 1, SKIPPED: 2 },
      emailConfigured: false,
      serverAddress,
    },
    'GET /api/lending/notifications/email/templates': [payout],
    'PATCH /api/lending/notifications/email/templates/PAYOUT_UNCONFIRMED': null,
    'GET /api/lending/notifications/email/logs': [
      {
        id: 'e1',
        recipient: 'ops@bank.test',
        recipientName: 'Platform Ops',
        template: 'PAYOUT_UNCONFIRMED',
        subject: 'Reconcile the payout of LN-000201',
        body: 'Core banking did not confirm the payout of ETB 1,800.41.',
        status: 'SENT',
        error: null,
        entity: 'Loan',
        entityId: 'l1',
        createdAt: '2026-12-01T08:00:00Z',
      },
      {
        id: 'e2',
        recipient: '',
        recipientName: null,
        template: 'PAYOUT_UNCONFIRMED',
        subject: 'Reconcile the payout of LN-000202',
        body: '…',
        status: 'SKIPPED',
        error: 'Nobody who could act on it, for this provider and branch, has an active account.',
        entity: 'Loan',
        entityId: 'l2',
        createdAt: '2026-12-01T09:00:00Z',
      },
    ],
  });
  renderApp(<NotificationsPage />, { permissions: [...ALL, ...permissions] });
  return api;
}

describe('where the links in e-mails go', () => {
  afterEach(() => setLocation('/'));
  const permissions = ['settings:read', 'settings:manage'];

  it('warns while they open the server itself, and takes the address staff use', async () => {
    const api = open('tab=email', { permissions });
    expect(await screen.findByText('The links in e-mails open http://localhost:3000')).toBeTruthy();
    const box = screen.getByRole('textbox', { name: /Website address/ }) as HTMLInputElement;
    expect(box.value).toBe('');
    expect(box.placeholder).toBe('https://lending.example.com');
    // Only that setting: the others stay on the settings page.
    expect(screen.queryByRole('textbox', { name: /Reply-to/ })).toBeNull();
    fireEvent.change(box, { target: { value: 'https://sme.nib.test' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        values: { 'mail.websiteUrl': 'https://sme.nib.test' },
      }),
    );
  });

  it('says where they go once it is set', async () => {
    open('tab=email', { permissions, websiteUrl: 'https://sme.nib.test' });
    expect(await screen.findByText('The links in e-mails open https://sme.nib.test.')).toBeTruthy();
    expect(screen.queryByText(/works only on the server itself/)).toBeNull();
  });

  it('is not shown to staff who may not see the settings', async () => {
    const api = open('tab=email');
    expect(await screen.findByText(/E-mail is not set up on the server/)).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /Website address/ })).toBeNull();
    expect(api.calls.some((c) => c.path === '/api/settings')).toBe(false);
  });
});

describe('the Email tab', () => {
  afterEach(() => setLocation('/'));

  it('sits beside the SMS tabs, with its own counts and a warning while e-mail is not set up', async () => {
    open('tab=email');
    expect(screen.getByRole('tab', { name: 'Email' })).toBeTruthy();
    expect(await screen.findByText(/E-mail is not set up on the server/)).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
    // The SMS counts belong to the SMS tabs.
    expect(screen.queryByText('4')).toBeNull();
  });

  it('edits an e-mail’s subject; it applies at once', async () => {
    const api = open('tab=email');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Subject/), {
      target: { value: '{platform}: reconcile {loanNumber}' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Save/ }));
    await waitFor(() =>
      expect(
        api.calls.find(
          (c) => c.path === '/api/lending/notifications/email/templates/PAYOUT_UNCONFIRMED',
        )?.body,
      ).toEqual({
        subject: '{platform}: reconcile {loanNumber}',
        body: 'Core banking did not confirm the payout of {amount}.',
        active: true,
      }),
    );
  });

  it('logs every e-mail, and one nobody could be sent', async () => {
    open('tab=email&view=log');
    expect(await screen.findByText('Platform Ops')).toBeTruthy();
    expect(screen.getByText('ops@bank.test')).toBeTruthy();
    expect(screen.getByText('Nobody')).toBeTruthy();
    expect(screen.getByText(/Nobody who could act on it/)).toBeTruthy();
  });
});
