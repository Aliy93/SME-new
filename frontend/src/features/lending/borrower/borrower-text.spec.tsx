import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { loadMessages } from '@/infrastructure/i18n/messages';
import type { ApiSchemas } from '@/shared/api';
import { useBorrowerDate, usePenaltyText, usePriceText, useReason } from './borrower-format';

type ReasonCode = ApiSchemas['LendingBorrowerEligibility']['reasonCode'];

/**
 * Every code the API can send. TypeScript refuses this object when the
 * contract gains a code that is not listed here, or loses one that is.
 */
const REASON_CODES: Record<ReasonCode, true> = {
  ELIGIBLE: true,
  PRODUCT_UNAVAILABLE: true,
  APPLICATIONS_PAUSED: true,
  DISBURSEMENTS_PAUSED: true,
  ACCOUNT_BLOCKED: true,
  SERIOUSLY_OVERDUE: true,
  WRITTEN_OFF_BEFORE: true,
  NOT_ON_LIST: true,
  TOO_MANY_OPEN: true,
  ALREADY_OPEN: true,
  APPLICATION_PENDING: true,
  AWAITING_DOCUMENTS: true,
  NOT_ALONGSIDE: true,
  EXCLUSIVE_OPEN: true,
  PROFILE_MISMATCH: true,
  LENDER_NOT_READY: true,
  BANK_CHECKING: true,
  BANK_UNAVAILABLE: true,
  SCORE_TOO_LOW: true,
  PRODUCT_UNAVAILABLE_NOW: true,
  CYCLE_LOCKED: true,
  LIMIT_REACHED: true,
  BELOW_MINIMUM: true,
};

const catalogues = { en: await loadMessages('en'), am: await loadMessages('am') };

/** Runs the hooks inside the app's providers and returns what they produced. */
function texts(
  locale: 'en' | 'am',
  read: () => Record<string, string | null>,
): Record<string, string> {
  const out: Record<string, string> = {};
  function Probe() {
    for (const [key, value] of Object.entries(read())) out[key] = value ?? '';
    return null;
  }
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={catalogues[locale]} timeZone="UTC">
      <QueryClientProvider client={new QueryClient()}>
        <Probe />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return out;
}

const penaltyRules: ApiSchemas['LendingQuote']['penaltyRules'] = [
  { fromDay: 1, toDay: 30, type: 'FIXED', value: '15', frequency: 'DAILY' },
  { fromDay: 1, toDay: null, type: 'PERCENT_PRINCIPAL', value: '2', frequency: 'ONCE' },
];

describe('why a borrower cannot borrow', () => {
  it('has every reason code the API sends, in English and Amharic', () => {
    for (const locale of ['en', 'am'] as const) {
      const reasons = (
        catalogues[locale] as { lending: { app: { reasons: Record<string, string> } } }
      ).lending.app.reasons;
      for (const code of Object.keys(REASON_CODES)) {
        expect(reasons[code], `${locale} ${code}`).toBeTruthy();
      }
    }
  });

  it('words a reason in the reader’s language, with its values', () => {
    const read = () => {
      // eslint-disable-next-line react-hooks/rules-of-hooks -- called inside the Probe component
      const reason = useReason();
      return {
        text: reason('ALREADY_OPEN', { product: 'Quick Advance 14' }, 'English from the server'),
      };
    };
    expect(texts('en', read).text).toContain('Quick Advance 14');
    const am = texts('am', read).text;
    expect(am).toContain('Quick Advance 14');
    // Amharic words, not the English sentence: Ethiopic letters (U+1200–U+137F).
    expect(am).toMatch(/\p{Script=Ethiopic}/u);
    expect(am).not.toBe('English from the server');
  });

  it('falls back to the server’s English sentence for a code it does not know', () => {
    const text = texts('am', () => {
      const reason = useReason();
      return { text: reason('SOMETHING_NEW', {}, 'English from the server') };
    }).text;
    expect(text).toBe('English from the server');
  });
});

describe('prices and late charges in words', () => {
  const read = () => {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- called inside the Probe component
    const price = usePriceText();
    // eslint-disable-next-line react-hooks/rules-of-hooks -- called inside the Probe component
    const penalty = usePenaltyText();
    return {
      fee: price.fee({ type: 'PERCENT', value: '2' }),
      noFee: price.fee({ type: 'NONE', value: '0' }),
      interest: price.interest({ type: 'FIXED_DAILY', value: '5', basis: 'SIMPLE' }),
      penalty: penalty(penaltyRules, 400_000),
      none: penalty([], 400_000),
    };
  };

  it('says what the product costs', () => {
    const en = texts('en', read);
    expect(en.fee).toContain('2');
    expect(en.interest).toMatch(/5\.00/);
    expect(en.noFee).not.toBe(en.fee);
  });

  it('says what paying late adds, in money for the amount borrowed', () => {
    const en = texts('en', read);
    // ETB 15.00 a day, and 2% of ETB 4,000.00 once.
    expect(en.penalty).toMatch(/15\.00/);
    expect(en.penalty).toMatch(/80\.00/);
    expect(en.none).toBe('');
  });
});

describe('dates for the borrower', () => {
  const read = () => {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- called inside the Probe component
    const date = useBorrowerDate();
    return { due: date('2026-11-30'), none: date(null) };
  };

  it('uses the Ethiopian calendar in Amharic', () => {
    expect(texts('am', read)).toEqual({ due: '21 ኅዳር 2019 ዓ.ም.', none: '—' });
  });

  it('uses the usual calendar in English, on the same day', () => {
    expect(texts('en', read).due).toMatch(/30/);
    expect(texts('en', read).due).toMatch(/2026/);
  });
});
