import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import am from './am.json';
import en from './en.json';
import { formRuleMessage } from './form-rule-messages';

/** next-intl's interpolation, enough for these messages. */
const translator =
  (messages: Record<string, string>) => (key: string, values: Record<string, string | number> = {}) =>
    messages[key]!.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]));

const first = (schema: z.ZodType, value: unknown) => schema.safeParse(value).error?.issues[0]?.message;

describe('form rules without a message of their own', () => {
  beforeAll(() => {
    z.config({ customError: (issue) => formRuleMessage(issue, translator(en.formRules)) });
  });
  afterAll(() => {
    z.config({ customError: undefined });
  });

  it('read plainly instead of as Zod’s defaults', () => {
    expect(first(z.string().trim().min(2), 'X')).toBe('Enter at least 2 characters.');
    expect(first(z.string().trim().min(1), ' ')).toBe('Required.');
    expect(first(z.string().max(3), 'abcd')).toBe('Enter at most 3 characters.');
    expect(first(z.number().int().min(1).max(3650), 0)).toBe('Enter 1 or more.');
    expect(first(z.number().int().min(1).max(3650), 4000)).toBe('Enter 3650 or less.');
    expect(first(z.number().positive(), 0)).toBe('Enter a number above 0.');
    expect(first(z.number().int(), 1.5)).toBe('Enter a whole number.');
    expect(first(z.number(), Number.NaN)).toBe('Required.');
    expect(first(z.number(), 'abc')).toBe('Enter a number.');
    expect(first(z.email(), 'x')).toBe('Enter a valid e-mail address.');
    expect(first(z.string().regex(/^a$/), 'b')).toBe('This is not in the expected format.');
    expect(first(z.enum(['A', 'B']), 'C')).toBe('Choose one of the options.');
    expect(first(z.array(z.string()).min(1), [])).toBe('Choose at least 1.');
  });

  it('leave a message written in the schema as it is', () => {
    expect(first(z.string().regex(/^#[0-9a-f]{6}$/, 'A colour such as #0E7C66.'), 'red')).toBe(
      'A colour such as #0E7C66.',
    );
  });

  it('exist in Amharic too, with the same placeholders', () => {
    expect(Object.keys(am.formRules).sort()).toEqual(Object.keys(en.formRules).sort());
    for (const [key, text] of Object.entries(en.formRules)) {
      const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(names(am.formRules[key as keyof typeof am.formRules]), key).toEqual(names(text));
    }
  });
});
