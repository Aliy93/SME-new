'use client';

import { useTranslations } from 'next-intl';
import { describeError } from '@/shared/errors/error-messages';
import { Button } from '@/shared/ui/button';
import { ErrorState } from '@/shared/ui/feedback';

/** A failed query, in place of the content it would have filled, with a retry. */
export function QueryError({ error, onRetry }: Readonly<{ error: unknown; onRetry?: () => void }>) {
  const te = useTranslations('errors');
  const tc = useTranslations('common');
  const { message, correlationId } = describeError(error, te);
  return (
    <ErrorState
      title={te('title')}
      description={message}
      correlationId={correlationId}
      referenceLabel={tc('reference')}
      action={
        onRetry ? (
          <Button variant="outline" onClick={onRetry}>
            {tc('retry')}
          </Button>
        ) : undefined
      }
    />
  );
}
