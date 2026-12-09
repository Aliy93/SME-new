import { ConflictError } from '#core/domain/errors/app-error.js';
import type { Principal } from '#core/application/security/principal.js';
import { ReferenceDataController } from './reference-data.controller.js';

const principal = { userId: 'u-1', username: 'admin' } as Principal;

function setup(approvalNeeded: boolean) {
  const refdata = {
    importItems: vi.fn((_p: unknown, _type: string, rows: Array<{ index: number }>) =>
      Promise.resolve(rows.map(({ index }) => ({ index, status: 'created' as const, id: `id-${index}` }))),
    ),
  };
  const gate = { isRequired: vi.fn(() => approvalNeeded) };
  return { controller: new ReferenceDataController(refdata as never, gate as never), refdata, gate };
}

describe('importing the items of a file', () => {
  it('is refused where adding an item needs approval, so a file cannot get round the checker', async () => {
    const { controller, refdata, gate } = setup(true);
    await expect(
      controller.importItems(principal, 'branches', { rows: [{ code: 'ET0010001', label: 'Head Office' }] }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(gate.isRequired).toHaveBeenCalledWith('reference-data.items.create');
    expect(refdata.importItems).not.toHaveBeenCalled();
  });

  it('adds the valid rows and reports the others in file order, with what is wrong', async () => {
    const { controller, refdata } = setup(false);
    const result = await controller.importItems(principal, 'branches', {
      rows: [
        { code: 'ET0010001', label: 'NIB Head Office' },
        { code: 'ET0010002' },
        { code: 'ET0010003', label: 'Sholla Branch', parentCode: '01' },
      ],
    });
    expect(refdata.importItems).toHaveBeenCalledWith(principal, 'branches', [
      { index: 0, input: expect.objectContaining({ code: 'ET0010001', label: 'NIB Head Office' }) },
      { index: 2, input: expect.objectContaining({ code: 'ET0010003', parentCode: '01' }) },
    ]);
    expect(result.data).toMatchObject({ total: 3, created: 2, failed: 1 });
    expect(result.data.results.map((r) => [r.index, r.status])).toEqual([
      [0, 'created'],
      [1, 'failed'],
      [2, 'created'],
    ]);
    expect(result.data.results[1]!.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [expect.objectContaining({ field: 'label' })],
    });
  });
});
