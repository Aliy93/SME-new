'use client';

import { useTranslations } from 'next-intl';
import { isApiClientError } from '@/shared/errors/api-client-error';
import { describeError } from '@/shared/errors/error-messages';
import { Button } from '@/shared/ui/button';
import { ErrorState } from '@/shared/ui/feedback';

/** A failed query, in place of the content it would have filled, with a retry. */
export function QueryError({ error, onRetry }: Readonly<{ error: unknown; onRetry?: () => void }>) {
  const te = useTranslations('errors');
  const tc = useTranslations('common');
  const { message, correlationId } = describeError(error, te);
  // A record that does not exist (a wrong or old address): no reference, no retry.
  const notFound = isApiClientError(error) && error.kind === 'not_found';
  return (
    <ErrorState
      title={notFound ? te('recordNotFound') : te('title')}
      description={message}
      correlationId={notFound ? undefined : correlationId}
      referenceLabel={tc('reference')}
      action={
        onRetry && !notFound ? (
          <Button variant="outline" onClick={onRetry}>
            {tc('retry')}
          </Button>
        ) : undefined
      }
    />
  );
}
