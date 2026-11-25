// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp } from '@/testing/render';
import type { StaffUnit } from '../../hooks/use-staff';
import { UnitsDialog } from './units-dialog';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

const PATH = '/api/lending/staff-scopes/u-2/units';
const units = {
  branches: [
    { code: 'ADD01', name: 'Bole Branch', district: 'AA', active: true },
    { code: 'ADD02', name: 'Piassa Branch', district: 'AA', active: true },
    { code: 'BHD01', name: 'Bahir Dar Branch', district: 'AM', active: false },
    { code: 'NEW01', name: 'New Branch', district: null, active: true },
  ],
  districts: [
    { code: 'AA', name: 'Addis Ababa' },
    { code: 'AM', name: 'Amhara' },
  ],
};

function open(current: StaffUnit[] = [], list: unknown = units) {
  const onClose = vi.fn();
  const api = mockApi({
    'GET /api/lending/staff-scopes/units': list,
    [`PUT ${PATH}`]: { userId: 'u-2', providerId: null, providerName: null, units: [] },
  });
  renderApp(
    <UnitsDialog user={{ id: 'u-2', fullName: 'Hana' }} current={current} onClose={onClose} />,
  );
  return { api, onClose };
}
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
const box = (name: RegExp) => screen.findByRole<HTMLButtonElement>('checkbox', { name });
const saved = (api: ReturnType<typeof open>['api']) =>
  api.calls.find((c) => c.method === 'PUT' && c.path === PATH)?.body;

describe('the branches of a staff member', () => {
  it('are every branch until some are chosen', async () => {
    const { api, onClose } = open();
    expect(screen.getByRole('radio', { name: 'Every branch' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(saveButton());
    await waitFor(() => expect(saved(api)).toEqual({ units: [] }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('are the ones ticked', async () => {
    const { api } = open();
    fireEvent.click(screen.getByRole('radio', { name: /Some branches/ }));
    fireEvent.click(await box(/Piassa/));
    fireEvent.click(await box(/New Branch/));
    expect(screen.getByText('2 chosen')).toBeTruthy();
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(saved(api)).toEqual({
        units: [
          { kind: 'BRANCH', code: 'ADD02' },
          { kind: 'BRANCH', code: 'NEW01' },
        ],
      }),
    );
  });

  it('are never saved as none by mistake: that would be every branch', async () => {
    open();
    fireEvent.click(screen.getByRole('radio', { name: /Some branches/ }));
    await box(/Bole/);
    expect(saveButton().disabled).toBe(true);
    expect(screen.getByText('Choose at least one branch or district.')).toBeTruthy();
  });

  it('are covered by a district chosen as a whole', async () => {
    const { api } = open([{ kind: 'DISTRICT', code: 'AA' }]);
    expect((await box(/All of Addis Ababa/)).getAttribute('aria-checked')).toBe('true');
    const bole = await box(/Bole/);
    expect(bole.getAttribute('aria-checked')).toBe('true');
    expect(bole.disabled).toBe(true);
    expect((await box(/Bahir Dar/)).disabled).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() => expect(saved(api)).toEqual({ units: [{ kind: 'DISTRICT', code: 'AA' }] }));
  });

  it('can be searched, by branch or by district', async () => {
    open([{ kind: 'BRANCH', code: 'ADD01' }]);
    await box(/Bole/);
    const search = screen.getByLabelText('Branch or district');
    fireEvent.change(search, { target: { value: 'bahir' } });
    expect(screen.queryByRole('checkbox', { name: /Bole/ })).toBeNull();
    expect(await box(/Bahir Dar.*closed/)).toBeTruthy();
    fireEvent.change(search, { target: { value: 'addis' } });
    expect(await box(/Bole/)).toBeTruthy();
    expect(await box(/Piassa/)).toBeTruthy();
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing matches.')).toBeTruthy();
    // What is chosen stays chosen, whatever is searched for.
    expect(screen.getByText('1 chosen')).toBeTruthy();
  });

  it('keep a branch taken off the list until it is unticked', async () => {
    const { api } = open([
      { kind: 'BRANCH', code: 'OLD01' },
      { kind: 'BRANCH', code: 'ADD01' },
    ]);
    fireEvent.click(await box(/OLD01/));
    fireEvent.click(saveButton());
    await waitFor(() => expect(saved(api)).toEqual({ units: [{ kind: 'BRANCH', code: 'ADD01' }] }));
  });

  it('say where to add branches when there are none', async () => {
    open([], { branches: [], districts: [] });
    fireEvent.click(screen.getByRole('radio', { name: /Some branches/ }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText(/Add them under Reference data/)).toBeTruthy();
  });
});
