'use client';

import { MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ReferenceSelect } from '@/features/reference-data/components/reference-select';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { Button } from '@/shared/ui/button';
import { Label } from '@/shared/ui/input';
import { Dialog, DialogContent } from '@/shared/ui/overlay';
import { toast } from '@/shared/ui/toaster';
import { useSetBorrowerBranch } from '../../hooks/use-borrowers';
import { useMyScope } from '../../hooks/use-my-scope';

type Branch = ApiSchemas['LendingBorrowerDetail']['branch'];

/** The branch a borrower belongs to, and who said so. */
export function BranchName({ branch }: Readonly<{ branch: Branch }>) {
  const t = useTranslations('lending.borrowers.branch');
  if (!branch) return <span className="text-muted-foreground">{t('unknown')}</span>;
  return (
    <span>
      {branch.name ?? branch.code}{' '}
      <span className="text-xs text-muted-foreground">
        {branch.source === 'STAFF' ? t('byStaff') : t('byBank')}
      </span>
    </span>
  );
}

/**
 * Says which branch a borrower belongs to, when core banking does not or is
 * wrong. Everything they borrow belongs to it, so staff confined to some
 * branches are not offered it.
 */
export function ChangeBranch({
  borrowerId,
  branch,
}: Readonly<{ borrowerId: string; branch: Branch }>) {
  const t = useTranslations('lending.borrowers.branch');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const scope = useMyScope();
  const save = useSetBorrowerBranch();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<string | null>(null);

  if (!scope.data || scope.data.providerId || scope.data.units.length) return null;
  const submit = async (branchCode: string | null) => {
    try {
      const result = await save.mutateAsync({ id: borrowerId, branchCode });
      toast.success(result.message ?? t('saved'));
      setOpen(false);
    } catch (error) {
      toast.error(describeError(error, te).message);
    }
  };
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          setCode(branch?.code ?? null);
          setOpen(true);
        }}
      >
        <MapPin aria-hidden />
        {t('action')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm" title={t('title')} description={t('help')}>
          <div className="space-y-1.5">
            <Label htmlFor={id}>{t('label')}</Label>
            <ReferenceSelect id={id} type="branches" value={code} onChange={setCode} />
          </div>
          <div className="mt-4 flex justify-end gap-2 border-t border-border pt-4">
            {branch?.source === 'STAFF' ? (
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending}
                onClick={() => submit(null)}
              >
                {t('giveBack')}
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button
              type="button"
              loading={save.isPending}
              disabled={!code}
              onClick={() => submit(code)}
            >
              {tc('save')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
