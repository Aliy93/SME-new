'use client';

import { BellOff, BellRing } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { describeError } from '@/shared/errors/error-messages';
import { Button } from '@/shared/ui/button';
import { toast } from '@/shared/ui/toaster';
import { useBorrowerOffers, useSetBorrowerOffers } from '../../hooks/use-messaging';

/** Whether the borrower wants offers by SMS, recorded for someone who asks the branch. */
export function OffersChoice({ borrowerId }: Readonly<{ borrowerId: string }>) {
  const t = useTranslations('lending.borrowers.offers');
  const te = useTranslations('errors');
  const offers = useBorrowerOffers(borrowerId);
  const save = useSetBorrowerOffers();
  if (!offers.data) return null;
  const { accepts } = offers.data;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      loading={save.isPending}
      aria-pressed={accepts}
      onClick={async () => {
        try {
          const result = await save.mutateAsync({ id: borrowerId, accepts: !accepts });
          toast.success(result.message ?? t('saved'));
        } catch (error) {
          toast.error(describeError(error, te).message);
        }
      }}
    >
      {accepts ? <BellRing aria-hidden /> : <BellOff aria-hidden />}
      {accepts ? t('on') : t('off')}
    </Button>
  );
}
