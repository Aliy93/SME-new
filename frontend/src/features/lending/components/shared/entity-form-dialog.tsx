'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { useForm, type DefaultValues, type FieldValues, type Resolver } from 'react-hook-form';
import type { z } from 'zod';
import { useSaveFeedback } from '@/shared/hooks/use-save-feedback';
import { Button } from '@/shared/ui/button';
import { Alert } from '@/shared/ui/feedback';
import { Form, FormRootError, SubmitButton } from '@/shared/ui/form';
import { Label, Textarea } from '@/shared/ui/input';
import { Dialog, DialogContent, type DialogSize } from '@/shared/ui/overlay';
import type { LendingActionResult } from '../../hooks/lending-api';

interface EntityFormProps<TSchema extends z.ZodType<FieldValues>> {
  schema: TSchema;
  defaults: DefaultValues<z.input<TSchema>>;
  /** Shows the four-eyes note and asks for the reason the checker sees. */
  needsApproval?: boolean;
  successMessage: string;
  submitLabel?: string;
  onSubmit: (values: z.output<TSchema>, reason: string) => Promise<LendingActionResult<unknown>>;
  children: () => ReactNode;
}

/**
 * Create or edit a catalogue record (provider, tax, document type, product)
 * in a dialog: a typed form (React Hook Form + Zod), the maker–checker note
 * and the maker's reason for the checker, and the feedback that tells the
 * maker whether the change took effect or waits for approval.
 *
 *   <EntityFormDialog open={open} onOpenChange={setOpen} title={…}
 *     schema={taxSchema} defaults={…} needsApproval
 *     onSubmit={(values, reason) => save.mutateAsync({ …values, reason })}
 *     successMessage={t('saved')}>
 *     {() => <><TextField<TaxValues> name="name" … /> …</>}
 *   </EntityFormDialog>
 *
 * The form is mounted each time the dialog opens, so it always starts from
 * the record as it is now.
 */
export function EntityFormDialog<TSchema extends z.ZodType<FieldValues>>({
  open,
  onOpenChange,
  title,
  description,
  size = 'lg',
  ...form
}: Readonly<
  EntityFormProps<TSchema> & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    description?: ReactNode;
    size?: DialogSize;
  }
>) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size={size} title={title} description={description}>
        {open ? <EntityForm {...form} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function EntityForm<TSchema extends z.ZodType<FieldValues>>({
  schema,
  defaults,
  needsApproval,
  successMessage,
  submitLabel,
  onSubmit,
  children,
  onDone,
}: Readonly<EntityFormProps<TSchema> & { onDone: () => void }>) {
  const t = useTranslations('lending.form');
  const ta = useTranslations('approval');
  const tc = useTranslations('common');
  const feedback = useSaveFeedback();
  const [reason, setReason] = useState('');
  type Input = z.input<TSchema> & FieldValues;
  type Output = z.output<TSchema> & FieldValues;
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(schema as never) as unknown as Resolver<Input, unknown, Output>,
    defaultValues: defaults as DefaultValues<Input>,
  });

  return (
    <Form
      form={form}
      errorMessage={t('failed')}
      onSubmit={async (values) => {
        const result = await onSubmit(values, reason);
        feedback(
          result.data,
          result.status === 202 ? successMessage : (result.message ?? successMessage),
        );
        onDone();
      }}
    >
      {children()}
      {needsApproval ? (
        <div className="space-y-2">
          <Alert tone="info">{ta('requiresApproval')}</Alert>
          <Label htmlFor="change-reason" className="text-xs">
            {ta('reasonLabel')}
          </Label>
          <Textarea
            id="change-reason"
            rows={2}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={ta('reasonPlaceholder')}
          />
        </div>
      ) : null}
      <FormRootError referenceLabel={tc('reference')} />
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="outline" onClick={onDone}>
          {tc('cancel')}
        </Button>
        <SubmitButton>
          {submitLabel ?? (needsApproval ? t('sendForApproval') : tc('save'))}
        </SubmitButton>
      </div>
    </Form>
  );
}
