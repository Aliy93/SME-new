'use client';

import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ApiSchemas } from '@/shared/api';
import { Button } from '@/shared/ui/button';
import { Checkbox, Select } from '@/shared/ui/choice';
import { Input } from '@/shared/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover';

export type ScoringField = ApiSchemas['LendingCreditScoring']['catalogue'][number];

export const ALL_OPERATORS = ['>', '<', '>=', '<=', '==', '!=', 'between', 'in'] as const;

/** The conditions that apply to a field (the backend's OPERATORS_BY_TYPE). */
export function operatorsFor(field: ScoringField | undefined): readonly string[] {
  if (!field) return ALL_OPERATORS;
  return field.type === 'number'
    ? ['>=', '>', '<=', '<', 'between', '==', '!=']
    : ['==', '!=', 'in'];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const listOf = (value: string) =>
  value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

/**
 * A rule's value, entered the way its field takes it: a range as two numbers,
 * a number, one of a column's values (picked from its list), several of them
 * for "one of", or free text when the field has no list.
 */
export function RuleValue({
  field,
  operator,
  value,
  disabled,
  onChange,
}: Readonly<{
  field: ScoringField | undefined;
  operator: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}>) {
  const t = useTranslations('lending.scoring.model');
  const number = field?.type === 'number';

  if (operator === 'between') {
    const [from = '', to = ''] = value.split(',').map((v) => v.trim());
    return (
      <div className="grid grid-cols-2 gap-2">
        <Input
          aria-label={t('valueFrom')}
          inputMode="decimal"
          placeholder="20000"
          value={from}
          disabled={disabled}
          onChange={(e) => onChange(`${e.target.value.trim()},${to}`)}
        />
        <Input
          aria-label={t('valueTo')}
          inputMode="decimal"
          placeholder="59999"
          value={to}
          disabled={disabled}
          onChange={(e) => onChange(`${from},${e.target.value.trim()}`)}
        />
      </div>
    );
  }

  const options = !number ? (field?.options ?? []) : [];
  if (options.length && operator === 'in') {
    return (
      <ValueChoices
        options={options}
        chosen={listOf(value)}
        disabled={disabled}
        onChange={(next) => onChange(next.join(','))}
      />
    );
  }
  if (options.length && (operator === '==' || operator === '!=')) {
    // A value off the list stays shown, so it can be seen and corrected.
    const choices = value && !options.some((o) => same(o, value)) ? [value, ...options] : options;
    return (
      <Select
        aria-label={t('value')}
        value={value || undefined}
        placeholder={t('chooseValue')}
        disabled={disabled}
        options={choices.map((o) => ({ value: o, label: o }))}
        onValueChange={onChange}
      />
    );
  }
  return (
    <Input
      aria-label={t('value')}
      value={value}
      disabled={disabled}
      inputMode={number ? 'decimal' : undefined}
      placeholder={operator === 'in' ? 'Retail,Food' : ''}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Several of a column's values, ticked from its list (in the list's order). */
function ValueChoices({
  options,
  chosen,
  disabled,
  onChange,
}: Readonly<{
  options: readonly string[];
  chosen: readonly string[];
  disabled?: boolean;
  onChange: (next: string[]) => void;
}>) {
  const t = useTranslations('lending.scoring.model');
  const offList = chosen.filter((c) => !options.some((o) => same(o, c)));
  const all = [...offList, ...options];
  const isChosen = (o: string) => chosen.some((c) => same(c, o));
  const toggle = (o: string, on: boolean) =>
    onChange(all.filter((x) => (x === o ? on : isChosen(x))));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          aria-label={t('value')}
          className="w-full justify-between font-normal"
        >
          <span className="truncate">{chosen.length ? chosen.join(', ') : t('chooseValues')}</span>
          <ChevronDown className="size-4 opacity-60" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1.5">
        <ul className="max-h-64 space-y-0.5 overflow-auto">
          {all.map((o) => (
            <li key={o}>
              <label className="flex cursor-pointer items-center gap-2 rounded-item px-2 py-1.5 text-sm hover:bg-hover">
                <Checkbox checked={isChosen(o)} onCheckedChange={(on) => toggle(o, on === true)} />
                <span className="truncate">{o}</span>
              </label>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
