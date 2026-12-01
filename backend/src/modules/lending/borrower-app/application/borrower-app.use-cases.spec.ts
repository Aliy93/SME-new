import { Logger } from '@nestjs/common';
import type { BorrowerSession } from './borrower-app.use-cases.js';
import { BorrowerAppUseCases, exampleAmount } from './borrower-app.use-cases.js';

describe('the amount an offer’s cost example is worked out for', () => {
  it('is ETB 1,000 when the product allows it', () => {
    expect(exampleAmount(50_000, 2_000_000)).toBe(100_000);
  });

  it('moves up to the product minimum, or down to its maximum', () => {
    expect(exampleAmount(500_000, 2_000_000)).toBe(500_000);
    expect(exampleAmount(10_000, 50_000)).toBe(50_000);
  });
});

const offer = (id: string, minAmount: number, maxAmount: number) => ({ id, minAmount, maxAmount, name: id });

function setup(quote: (productId: string, amount: number) => Promise<{ totalRepayable: number }>) {
  const quotes = vi.fn(quote);
  const unused = {} as never;
  const app = new BorrowerAppUseCases(
    { providers: () => Promise.resolve([{ id: 'prov-1' }]) } as never,
    unused,
    unused,
    unused,
    { phoneNumbers: () => Promise.resolve(['251911223344']) } as never,
    unused,
    unused,
    unused,
    { quote: quotes } as never,
    {
      providerCredit: () =>
        Promise.resolve({
          providerId: 'prov-1',
          currency: 'ETB',
          offers: [offer('small', 50_000, 2_000_000), offer('large', 500_000, 900_000)],
        }),
    } as never,
    unused,
    unused,
    unused,
    unused,
  );
  return { app, quotes };
}

const session = { borrower: { id: 'b-1' }, isTest: true, superAppToken: '' } as unknown as BorrowerSession;

describe('offers with a cost example', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  it('gives each offer what its example amount costs, in minor units', async () => {
    const { app, quotes } = setup((_id, amount) => Promise.resolve({ totalRepayable: amount + 5_750 }));
    const credit = await app.providerCredit(session, 'prov-1');
    expect(credit.offers.map((o) => o.example)).toEqual([
      { amount: 100_000, totalRepayable: 105_750 },
      { amount: 500_000, totalRepayable: 505_750 },
    ]);
    expect(quotes).toHaveBeenCalledWith('small', 100_000, { activeOnly: true });
  });

  it('reuses a worked-out example instead of quoting again on the next visit', async () => {
    const { app, quotes } = setup((_id, amount) => Promise.resolve({ totalRepayable: amount }));
    await app.providerCredit(session, 'prov-1');
    await app.providerCredit(session, 'prov-1');
    expect(quotes).toHaveBeenCalledTimes(2);
  });

  it('leaves the example out when the quote fails, and tries again next time', async () => {
    const { app, quotes } = setup(() => Promise.reject(new Error('Product not found.')));
    const credit = await app.providerCredit(session, 'prov-1');
    expect(credit.offers.every((o) => o.example === null)).toBe(true);
    await app.providerCredit(session, 'prov-1');
    expect(quotes).toHaveBeenCalledTimes(4);
  });

  it('refuses a lender the borrower is not offered', async () => {
    const { app } = setup(() => Promise.resolve({ totalRepayable: 0 }));
    await expect(app.providerCredit(session, 'someone-else')).rejects.toMatchObject({ status: 404 });
  });
});
