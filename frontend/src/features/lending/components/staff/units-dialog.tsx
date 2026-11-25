'use client';

import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { describeError } from '@/shared/errors/error-messages';
import { Button } from '@/shared/ui/button';
import { Checkbox, RadioGroup, RadioGroupItem } from '@/shared/ui/choice';
import { Alert, Skeleton } from '@/shared/ui/feedback';
import { Input } from '@/shared/ui/input';
import { Dialog, DialogContent } from '@/shared/ui/overlay';
import { toast } from '@/shared/ui/toaster';
import { useSetStaffUnits, useStaffUnits, type StaffUnit } from '../../hooks/use-staff';
import { QueryError } from '../shared/query-error';

const keyOf = (unit: StaffUnit) => `${unit.kind}:${unit.code}`;

interface Choice {
  unit: StaffUnit;
  name: string;
  /** The district chosen as a whole covers this branch already. */
  covered?: boolean;
  inactive?: boolean;
}

/**
 * The branches and districts a staff member works for. A district chosen as a
 * whole covers its branches, the ones opened later too. "Every branch" and
 * "none chosen" are two different answers, so an empty choice is never saved.
 */
export function UnitsDialog({
  user,
  current,
  onClose,
}: Readonly<{
  user: { id: string; fullName: string };
  current: StaffUnit[];
  onClose: () => void;
}>) {
  const t = useTranslations('lending.staff.units');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const list = useStaffUnits(true);
  const save = useSetStaffUnits();
  const id = useId();
  const [some, setSome] = useState(current.length > 0);
  const [chosen, setChosen] = useState(() => new Map(current.map((u) => [keyOf(u), u])));
  const [search, setSearch] = useState('');

  const toggle = (unit: StaffUnit, on: boolean) =>
    setChosen((before) => {
      const next = new Map(before);
      if (on) next.set(keyOf(unit), { kind: unit.kind, code: unit.code });
      else next.delete(keyOf(unit));
      return next;
    });

  const matches = (code: string, name: string) => {
    const q = search.trim().toLowerCase();
    return !q || code.toLowerCase().includes(q) || name.toLowerCase().includes(q);
  };
  const branches = list.data?.branches ?? [];
  const districts = list.data?.districts ?? [];
  const known = new Set(districts.map((d) => d.code));
  const branchChoice = (b: (typeof branches)[number]): Choice => ({
    unit: { kind: 'BRANCH', code: b.code },
    name: b.name,
    covered: !!b.district && chosen.has(`DISTRICT:${b.district}`),
    inactive: !b.active,
  });
  const groups = [
    ...districts.map((d) => ({
      key: d.code,
      district: { unit: { kind: 'DISTRICT', code: d.code } as StaffUnit, name: d.name },
      branches: branches.filter((b) => b.district === d.code),
    })),
    {
      key: '',
      district: null,
      branches: branches.filter((b) => !b.district || !known.has(b.district)),
    },
  ]
    .map((g) => ({
      ...g,
      branches:
        g.district && matches(g.district.unit.code, g.district.name)
          ? g.branches
          : g.branches.filter((b) => matches(b.code, b.name)),
    }))
    .filter(
      (g) =>
        g.branches.length > 0 || (g.district && matches(g.district.unit.code, g.district.name)),
    );
  // A branch taken off the list since: still theirs until it is unticked.
  const listed = new Set([
    ...branches.map((b) => `BRANCH:${b.code}`),
    ...districts.map((d) => `DISTRICT:${d.code}`),
  ]);
  const unlisted = list.data ? [...chosen.values()].filter((unit) => !listed.has(keyOf(unit))) : [];

  const submit = async () => {
    try {
      const result = await save.mutateAsync({
        userId: user.id,
        units: some ? [...chosen.values()] : [],
      });
      toast.success(result.message ?? t('saved'));
      onClose();
    } catch (error) {
      toast.error(describeError(error, te).message);
    }
  };

  const row = (choice: Choice, strong?: boolean) => {
    const key = keyOf(choice.unit);
    return (
      <label
        key={key}
        className="flex min-h-8 cursor-pointer items-center gap-2 rounded-item px-2 py-1 text-sm hover:bg-surface-muted"
      >
        <Checkbox
          checked={choice.covered || chosen.has(key)}
          disabled={choice.covered}
          onCheckedChange={(on) => toggle(choice.unit, on === true)}
        />
        <span className={strong ? 'font-semibold' : undefined}>
          {strong ? t('wholeDistrict', { name: choice.name }) : choice.name}
        </span>
        <span className="font-mono text-xs text-muted-foreground">{choice.unit.code}</span>
        {choice.inactive ? (
          <span className="text-xs text-muted-foreground">{t('closed')}</span>
        ) : null}
      </label>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md" title={t('title', { name: user.fullName })} description={t('help')}>
        <div className="space-y-4">
          <RadioGroup
            aria-label={t('worksFor')}
            value={some ? 'some' : 'every'}
            onValueChange={(v) => setSome(v === 'some')}
          >
            {(['every', 'some'] as const).map((value) => (
              <label key={value} className="flex cursor-pointer items-center gap-2 text-sm">
                <RadioGroupItem value={value} id={`${id}-${value}`} />
                {t(value)}
              </label>
            ))}
          </RadioGroup>
          {some ? (
            <>
              <Input
                aria-label={t('search')}
                placeholder={t('search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                startAdornment={<Search aria-hidden />}
              />
              {list.error ? (
                <QueryError error={list.error} onRetry={() => list.refetch()} />
              ) : list.isPending ? (
                <Skeleton className="h-40" />
              ) : branches.length === 0 ? (
                <Alert tone="info">{t('noBranches')}</Alert>
              ) : (
                <div className="max-h-72 space-y-2 overflow-y-auto rounded-item border border-border p-2">
                  {groups.map((g) => (
                    <fieldset key={g.key}>
                      <legend className="sr-only">{g.district?.name ?? t('noDistrict')}</legend>
                      {g.district ? row(g.district, true) : null}
                      <div className="ps-5">{g.branches.map((b) => row(branchChoice(b)))}</div>
                    </fieldset>
                  ))}
                  {unlisted.map((unit) => row({ unit, name: unit.code, inactive: true }))}
                  {groups.length === 0 ? (
                    <p className="p-2 text-sm text-muted-foreground">{t('noMatch')}</p>
                  ) : null}
                </div>
              )}
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {chosen.size ? t('chosen', { count: chosen.size }) : t('chooseOne')}
              </p>
            </>
          ) : null}
        </div>
        <div className="mt-4 flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            type="button"
            loading={save.isPending}
            disabled={some && chosen.size === 0}
            onClick={submit}
          >
            {tc('save')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
