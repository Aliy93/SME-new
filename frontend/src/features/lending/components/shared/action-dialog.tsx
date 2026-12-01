'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { z } from 'zod';
import { useSaveFeedback } from '@/shared/hooks/use-save-feedback';
import { Button, type ButtonProps } from '@/shared/ui/button';
import type { SelectOption } from '@/shared/ui/choice';
import { Alert } from '@/shared/ui/feedback';
import { Form, FormRootError, SubmitButton, TextField } from '@/shared/ui/form';
import { SelectField, TextareaField } from '@/shared/ui/form-fields';
import { Dialog, DialogContent, type DialogSize } from '@/shared/ui/overlay';
import type { LendingActionResult } from '../../hooks/lending-api';

export interface ActionField {
  name: string;
  label: string;
  /** amount: positive money with at most two decimals. */
  kind?: 'text' | 'amount' | 'textarea' | 'select' | 'date';
  required?: boolean;
  help?: ReactNode;
  placeholder?: string;
  defaultValue?: string;
  options?: SelectOption[];
  /** Shortest accepted text (a reason of five characters, a reference of three). */
  minLength?: number;
  maxLength?: number;
  /**
   * Shown (and checked, and sent) only while another field has this value;
   * otherwise it is hidden and sent empty.
   */
  showWhen?: { field: string; equals: string };
}

type Values = Record<string, string>;

const isShown = (field: ActionField, values: Values) =>
  !field.showWhen || values[field.showWhen.field] === field.showWhen.equals;

/**
 * A small form in a dialog for one action on a record — record a repayment,
 * write a loan off, reject an application. Most of these are maker–checker
 * changes: the dialog says so, sends the request, and tells the maker whether
 * it took effect or is waiting for a checker (useSaveFeedback).
 *
 *   <ActionDialog
 *     trigger={{ label: t('writeOff'), tone: 'danger' }}
 *     title={t('writeOffTitle')} description={t('writeOffHelp')}
 *     fields={[{ name: 'reason', label: t('reason'), kind: 'textarea', required: true, minLength: 5 }]}
 *     needsApproval
 *     onSubmit={(v) => writeOff.mutateAsync({ id, reason: v.reason })}
 *     successMessage={t('writtenOff')}
 *   />
 *
 * Field errors the backend reports land on the fields; anything else shows
 * above the buttons with its reference.
 */
export function ActionDialog({
  trigger,
  title,
  description,
  fields,
  submitLabel,
  successMessage,
  needsApproval,
  warning,
  size = 'sm',
  onSubmit,
  onDone,
  open: controlledOpen,
  onOpenChange,
}: Readonly<{
  /** The button that opens the dialog; omit to control `open` from outside (row menus). */
  trigger?: {
    label: string;
    icon?: ReactNode;
    variant?: ButtonProps['variant'];
    size?: ButtonProps['size'];
    tone?: 'danger';
  };
  title: string;
  description?: ReactNode;
  fields: ActionField[];
  submitLabel?: string;
  /** Toast when the change took effect at once (the backend's message wins when it sends one). */
  successMessage: string;
  /** Says up front that a second person must approve. */
  needsApproval?: boolean;
  /** A caution shown above the fields (irreversible or far-reaching actions). */
  warning?: ReactNode;
  size?: DialogSize;
  onSubmit: (values: Values) => Promise<LendingActionResult<unknown>>;
  onDone?: (outcome: 'saved' | 'pending') => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>) {
  const t = useTranslations('lending.form');
  const ta = useTranslations('approval');
  const tc = useTranslations('common');
  const feedback = useSaveFeedback();
  const [innerOpen, setInnerOpen] = useState(false);
  const open = controlledOpen ?? innerOpen;

  const schema = useMemo(() => {
    const shape: Record<string, z.ZodType<string>> = {};
    const conditional: ActionField[] = [];
    for (const field of fields) {
      let rule = z
        .string()
        .trim()
        .max(field.maxLength ?? 1000, t('tooLong'));
      if (field.showWhen) {
        // Checked below, only while it is shown.
        conditional.push(field);
        shape[field.name] = rule;
        continue;
      }
      if (field.required)
        rule = rule.min(
          field.minLength ?? 1,
          field.minLength ? t('tooShort', { min: field.minLength }) : t('required'),
        );
      shape[field.name] =
        field.kind === 'amount'
          ? rule.refine(
              (v) => (!v && !field.required) || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0),
              t('amount'),
            )
          : rule;
    }
    return z.object(shape).superRefine((values: Values, ctx) => {
      for (const field of conditional) {
        if (!field.required || !isShown(field, values)) continue;
        const min = field.minLength ?? 1;
        if ((values[field.name] ?? '').trim().length < min) {
          ctx.addIssue({
            code: 'custom',
            path: [field.name],
            message: field.minLength ? t('tooShort', { min }) : t('required'),
          });
        }
      }
    });
  }, [fields, t]);

  const defaults = useMemo(
    () => Object.fromEntries(fields.map((f) => [f.name, f.defaultValue ?? ''])),
    [fields],
  );
  const form = useForm<Values>({
    resolver: zodResolver(schema) as unknown as Resolver<Values>,
    defaultValues: defaults,
  });
  // Only the fields others depend on are watched, so typing elsewhere does not re-render.
  const controlling = useMemo(
    () => [...new Set(fields.flatMap((f) => (f.showWhen ? [f.showWhen.field] : [])))],
    [fields],
  );
  const watchedValues = form.watch(controlling);
  const watched: Values = Object.fromEntries(
    controlling.map((name, i) => [name, watchedValues[i] ?? '']),
  );

  const setOpen = (next: boolean) => {
    if (next) form.reset(defaults);
    setInnerOpen(next);
    onOpenChange?.(next);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger ? (
        <Button
          type="button"
          size={trigger.size ?? 'sm'}
          variant={trigger.variant ?? (trigger.tone === 'danger' ? 'danger' : 'outline')}
          appearance={trigger.tone === 'danger' && !trigger.variant ? 'outline' : undefined}
          onClick={() => setOpen(true)}
        >
          {trigger.icon}
          {trigger.label}
        </Button>
      ) : null}
      <DialogContent size={size} title={title} description={description} tone={trigger?.tone}>
        {open ? (
          <Form
            form={form}
            errorMessage={t('failed')}
            onSubmit={async (values) => {
              // A hidden field is sent empty, whatever was typed before it was hidden.
              const sent = Object.fromEntries(
                fields.map((f) => [f.name, isShown(f, values) ? (values[f.name] ?? '') : '']),
              );
              const result = await onSubmit({ ...values, ...sent });
              const outcome = feedback(
                result.data,
                result.status === 202 ? successMessage : (result.message ?? successMessage),
              );
              setOpen(false);
              onDone?.(outcome);
            }}
          >
            {warning ? <Alert tone="warning">{warning}</Alert> : null}
            {needsApproval ? <Alert tone="info">{ta('requiresApproval')}</Alert> : null}
            {fields.map((field) => {
              if (!isShown(field, watched)) return null;
              const common = {
                name: field.name,
                label: field.label,
                required: field.required,
                description: field.help,
              };
              if (field.kind === 'textarea') {
                return (
                  <TextareaField<Values>
                    key={field.name}
                    {...common}
                    rows={3}
                    placeholder={field.placeholder}
                  />
                );
              }
              if (field.kind === 'select') {
                return (
                  <SelectField<Values>
                    key={field.name}
                    {...common}
                    options={field.options ?? []}
                    placeholder={field.placeholder}
                  />
                );
              }
              return (
                <TextField<Values>
                  key={field.name}
                  {...common}
                  type={field.kind === 'date' ? 'date' : 'text'}
                  inputMode={field.kind === 'amount' ? 'decimal' : undefined}
                  autoComplete="off"
                  placeholder={field.placeholder}
                />
              );
            })}
            <FormRootError referenceLabel={tc('reference')} />
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {tc('cancel')}
              </Button>
              <SubmitButton variant={trigger?.tone === 'danger' ? 'danger' : undefined}>
                {submitLabel ?? (needsApproval ? t('sendForApproval') : tc('save'))}
              </SubmitButton>
            </div>
          </Form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
