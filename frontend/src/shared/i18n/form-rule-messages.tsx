'use client';

import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { z } from 'zod';

type Translate = (key: string, values?: Record<string, string | number>) => string;

const isNumber = (origin: unknown) => origin === 'number' || origin === 'bigint';
const isList = (origin: unknown) => origin === 'array' || origin === 'set';

/**
 * A plain message, in the person's language, for a form rule written without
 * one of its own (`.min(2)`, `.int()`, …). Zod's own read "Too small: expected
 * string to have >=2 characters", in English whatever the language. Undefined
 * leaves Zod's message; a message written in the schema is used before this.
 */
export function formRuleMessage(issue: z.core.$ZodRawIssue, t: Translate): string | undefined {
  switch (issue.code) {
    case 'too_small': {
      const min = Number(issue.minimum);
      if (issue.origin === 'string') return min <= 1 ? t('required') : t('textMin', { min });
      if (isList(issue.origin)) return t('itemsMin', { min });
      if (isNumber(issue.origin))
        return issue.inclusive === false ? t('numberAbove', { min }) : t('numberMin', { min });
      return undefined;
    }
    case 'too_big': {
      const max = Number(issue.maximum);
      if (issue.origin === 'string') return t('textMax', { max });
      if (isList(issue.origin)) return t('itemsMax', { max });
      if (isNumber(issue.origin))
        return issue.inclusive === false ? t('numberBelow', { max }) : t('numberMax', { max });
      return undefined;
    }
    case 'invalid_type': {
      const input = issue.input;
      // An empty number box reads as NaN.
      const empty = input === undefined || input === null || input === '' || Number.isNaN(input);
      if (empty) return t('required');
      if (issue.expected === 'int') return t('wholeNumber');
      if (issue.expected === 'number') return t('number');
      return undefined;
    }
    case 'invalid_format':
      return issue.format === 'email' ? t('email') : t('format');
    case 'invalid_value':
      return t('choice');
    case 'not_multiple_of':
      return t('multipleOf', { step: Number(issue.divisor) });
    default:
      return undefined;
  }
}

/** Puts the messages above in place for the current language (mounted once, under the i18n provider). */
export function FormRuleMessages() {
  const t = useTranslations('formRules');
  useEffect(() => {
    z.config({ customError: (issue) => formRuleMessage(issue, t) });
  }, [t]);
  return null;
}
