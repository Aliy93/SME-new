// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp } from '@/testing/render';
import { lp } from '../../permissions';
import { CreditScoringPage } from './credit-scoring-page';
import { DataSets } from './data-sets';
import { operatorsFor, RuleValue } from './rule-value';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Scoring = ApiSchemas['LendingCreditScoring'];

const sector = {
  key: 'Sector',
  label: 'Sector',
  group: 'Uploaded data — Business profile',
  source: 'DATA_SET',
  type: 'text',
  options: ['Retail', 'Food', 'Services'],
  strict: true,
};
const revenue = {
  key: 'Monthly revenue',
  label: 'Monthly revenue',
  group: 'Uploaded data — Business profile',
  source: 'DATA_SET',
  type: 'number',
};

const scoring = (over: Partial<Scoring> = {}): Scoring => ({
  providerId: 'p1',
  model: { parameters: [], split: false },
  catalogue: [sector, revenue],
  dataSets: [
    {
      id: 'ds1',
      name: 'Business profile',
      version: 3,
      rowCount: 120,
      columns: [
        { name: 'Phone', type: 'string', isIdentifier: true },
        {
          name: 'Sector',
          type: 'string',
          isIdentifier: false,
          options: ['Retail', 'Food', 'Services'],
        },
        { name: 'Monthly revenue', type: 'number', isIdentifier: false },
      ],
      recentUploads: [],
    },
  ],
  bankSimulated: false,
  ...over,
});

const area = (action: 'read' | 'create' | 'update' | 'delete') => lp('credit-scoring', action);
const all = [area('read'), area('create'), area('update'), area('delete')];

function dataSets(permissions = all) {
  const api = mockApi({
    'POST /api/lending/credit-scoring/p1/data-sets/sample': {
      columns: [
        { name: 'Mobile', type: 'string', isIdentifier: true, seen: [] },
        { name: 'Sector', type: 'string', isIdentifier: false, seen: ['Food', 'Retail'] },
        { name: 'Monthly revenue', type: 'number', isIdentifier: false, seen: [] },
      ],
      sampledRows: 3,
    },
    'POST /api/lending/credit-scoring/p1/data-sets': { id: 'ds2' },
    'PATCH /api/lending/credit-scoring/data-sets/ds1': { id: 'ds1' },
    'DELETE /api/lending/credit-scoring/data-sets/ds1': { id: 'ds1' },
  });
  renderApp(<DataSets scoring={scoring()} />, { permissions });
  return api;
}

describe('the columns of a data set (as Gebeya data types)', () => {
  it('shows each column with its type, the phone identifier and how many values it lists', () => {
    dataSets();
    const columns = screen.getByRole('list', { name: 'Columns' });
    expect(within(columns).getByText('Phone').parentElement?.textContent).toContain('Phone number');
    expect(within(columns).getByText('Sector').parentElement?.textContent).toContain('3 values');
    expect(within(columns).getByText('Monthly revenue').parentElement?.textContent).toContain(
      'Number',
    );
  });

  it('starts a new data set from a sample file, offering the values it shows', async () => {
    const api = dataSets();
    fireEvent.click(screen.getByRole('button', { name: /New data set/ }));
    const dialog = await screen.findByRole('dialog');
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['Mobile,Sector\n0911223344,Retail\n'], 'customers.csv', {
      type: 'text/csv',
    });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await within(dialog).findByText(/3 columns read from customers.csv/)).toBeTruthy();
    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).value).toBe('customers');
    fireEvent.click(within(dialog).getByRole('button', { name: /Use the 2 values in the sample/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(
        api.calls.some(
          (c) => c.method === 'POST' && c.path === '/api/lending/credit-scoring/p1/data-sets',
        ),
      ).toBe(true),
    );
    const sent = api.calls.find(
      (c) => c.method === 'POST' && c.path === '/api/lending/credit-scoring/p1/data-sets',
    )!.body;
    expect(sent).toEqual({
      name: 'customers',
      columns: [
        { name: 'Mobile', type: 'string', isIdentifier: true },
        { name: 'Sector', type: 'string', isIdentifier: false, options: ['Food', 'Retail'] },
        { name: 'Monthly revenue', type: 'number', isIdentifier: false },
      ],
    });
  });

  it('edits the columns with the version read, and lists values typed by hand', async () => {
    const api = dataSets();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Business profile' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Rows already uploaded keep their values/)).toBeTruthy();
    const values = within(dialog).getByLabelText('Allowed values') as HTMLTextAreaElement;
    expect(values.value).toBe('Retail, Food, Services');
    fireEvent.change(values, { target: { value: 'Retail, Food, Services, retail, Mining' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(api.calls.find((c) => c.method === 'PATCH')!.body).toMatchObject({
      version: 3,
      name: 'Business profile',
      columns: [
        { name: 'Phone', type: 'string', isIdentifier: true },
        { name: 'Sector', options: ['Retail', 'Food', 'Services', 'Mining'] },
        { name: 'Monthly revenue', type: 'number', isIdentifier: false },
      ],
    });
  });

  it('deletes a data set after saying its rows go with it', async () => {
    const api = dataSets();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Business profile' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(
      within(confirm).getByText(/Its 120 rows of borrower data are deleted with it/),
    ).toBeTruthy();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete data set' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('offers no change to someone who may only read', () => {
    dataSets([area('read')]);
    expect(screen.queryByRole('button', { name: /New data set/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit Business profile' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Business profile' })).toBeNull();
  });
});

describe("a rule's value", () => {
  it('offers the conditions of its field type', () => {
    expect(operatorsFor(revenue as never)).toContain('between');
    expect(operatorsFor(revenue as never)).not.toContain('in');
    expect(operatorsFor(sector as never)).toEqual(['==', '!=', 'in']);
  });

  it("is ticked from a column's values for 'one of'", async () => {
    const onChange = vi.fn();
    renderApp(
      <RuleValue field={sector as never} operator="in" value="Retail" onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Value' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Food' }));
    expect(onChange).toHaveBeenLastCalledWith('Retail,Food');
  });

  it("is picked from a column's values for 'equal to'", () => {
    renderApp(<RuleValue field={sector as never} operator="==" value="" onChange={vi.fn()} />);
    expect(screen.getByRole('combobox', { name: 'Value' }).textContent).toContain('Choose a value');
  });

  it('takes a range as two numbers', () => {
    const onChange = vi.fn();
    renderApp(
      <RuleValue field={revenue as never} operator="between" value="1000," onChange={onChange} />,
    );
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '5000' } });
    expect(onChange).toHaveBeenLastCalledWith('1000,5000');
  });
});

describe('the scoring model editor', () => {
  it('lists only the conditions a chosen field takes', async () => {
    mockApi({
      'GET /api/lending/providers': [{ id: 'p1', name: 'Addis SME Finance' }],
      'GET /api/lending/credit-scoring/p1': scoring({
        model: {
          parameters: [
            {
              field: 'Sector',
              weight: 10,
              rules: [{ field: 'Sector', operator: '==', value: 'Retail', score: 10 }],
            },
          ],
          split: false,
        },
      }),
    });
    renderApp(<CreditScoringPage />, { permissions: all });
    const condition = await screen.findByRole('combobox', { name: 'Condition' });
    fireEvent.keyDown(condition, { key: 'ArrowDown' });
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(options).toEqual(['equal to', 'not', 'one of']);
  });
});
