'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Banknote } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { useSaveFeedback } from '@/shared/hooks/use-save-feedback';
import { formatDate } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import { Alert } from '@/shared/ui/feedback';
import { FileUpload } from '@/shared/ui/file-upload';
import { Form, FormGrid, FormRootError, SubmitButton, TextField } from '@/shared/ui/form';
import { SelectField, TextareaField } from '@/shared/ui/form-fields';
import { Label } from '@/shared/ui/input';
import { Dialog, DialogContent } from '@/shared/ui/overlay';
import { fileToUpload } from '../../hooks/lending-api';
import { useMoney } from '../../hooks/use-money';
import {
  usePaymentDate,
  useRequestManualRepayment,
  useUploadRepaymentReceipt,
} from '../../hooks/use-servicing';
import { isoToday } from '../../lib/format';
import { useUploadLabels } from '../shared/use-upload-labels';

const SOURCES = ['CASH', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'] as const;
/** FT, five digits (year and day), five letters or digits: the bank's reference of a transfer. */
const BANK_REFERENCE = /^FT\d{5}[A-Z0-9]{5}$/i;
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Money received outside the wallet: how much, how and when it was paid, the
 * bank's or teller's reference and the slip that proves it. A payment made
 * earlier is recorded on its own day, so the form shows what the loan owed
 * then. Always a request a second person approves.
 */
export function RecordRepaymentDialog({
  loanId,
  currency,
  owedToday,
}: Readonly<{ loanId: string; currency: string; owedToday: number }>) {
  const t = useTranslations('lending.loans.repay');
  const tf = useTranslations('lending.fields');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Banknote aria-hidden />
        {t('action')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="md" title={t('title')} description={t('help')}>
          {open ? (
            <RepaymentForm
              loanId={loanId}
              amountLabel={tf('amountIn', { currency })}
              currency={currency}
              owedToday={owedToday}
              onDone={() => setOpen(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RepaymentForm({
  loanId,
  amountLabel,
  currency,
  owedToday,
  onDone,
}: Readonly<{
  loanId: string;
  amountLabel: string;
  currency: string;
  owedToday: number;
  onDone: () => void;
}>) {
  const t = useTranslations('lending.loans.repay');
  const tl = useTranslations('lending.form');
  const tf = useTranslations('lending.fields');
  const ta = useTranslations('approval');
  const tc = useTranslations('common');
  const locale = useLocale();
  const money = useMoney();
  const feedback = useSaveFeedback();
  const request = useRequestManualRepayment();
  const upload = useUploadRepaymentReceipt();
  const uploadLabels = useUploadLabels(t('receiptHint'));
  const [files, setFiles] = useState<File[]>([]);
  const today = isoToday();

  const schema = z
    .object({
      source: z.enum(SOURCES, t('sourceRequired')),
      paidOn: z
        .string()
        .min(1, tl('required'))
        .refine((v) => v <= today, t('future')),
      amount: z
        .string()
        .trim()
        .refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0, tl('amount')),
      reference: z
        .string()
        .trim()
        .min(3, tl('tooShort', { min: 3 }))
        .max(60, tl('tooLong')),
      note: z.string().trim().max(500, tl('tooLong')),
    })
    .refine(
      (v) => v.source !== 'BANK_TRANSFER' || BANK_REFERENCE.test(v.reference.replace(/\s+/g, '')),
      { path: ['reference'], message: t('bankReference') },
    );
  type Values = z.input<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    // How it was paid is chosen, never assumed: it decides which reference is accepted.
    defaultValues: { source: undefined, paidOn: today, amount: '', reference: '', note: '' },
  });
  const [source, paidOn, amount] = useWatch({
    control: form.control,
    name: ['source', 'paidOn', 'amount'],
  });
  const earlier = /^\d{4}-\d{2}-\d{2}$/.test(paidOn) && paidOn < today;
  // The days this loan takes payments for, and what it owed on the one chosen.
  const limits = usePaymentDate(loanId, today, true).data;
  const day = usePaymentDate(loanId, paidOn, earlier);
  const from = limits
    ? t(`earliest.${limits.earliestReason}`, { date: formatDate(limits.earliest, locale) })
    : undefined;
  const tooEarly = earlier && !!limits && paidOn < limits.earliest;
  // What the loan owed on the day it was paid (null while that is asked for): never more than that.
  const owed = earlier ? (day.data?.owed ?? null) : owedToday;
  const aboveOwed = owed !== null && Math.round(Number(amount) * 100) > owed;

  return (
    <Form
      form={form}
      errorMessage={tl('failed')}
      onSubmit={async (values) => {
        const file = files[0];
        const receipt = file
          ? await upload.mutateAsync({ loanId, file: await fileToUpload(file) })
          : null;
        const result = await request.mutateAsync({
          id: loanId,
          amount: values.amount,
          reference: values.reference.replace(/\s+/g, ''),
          source: values.source,
          paidOn: values.paidOn,
          evidenceId: (receipt?.data as { id?: string } | undefined)?.id ?? null,
          note: values.note || undefined,
        });
        feedback(result.data, t('done'));
        onDone();
      }}
    >
      <Alert tone="info">{ta('requiresApproval')}</Alert>
      <FormGrid columns={2}>
        <SelectField<Values>
          name="source"
          label={t('source')}
          required
          placeholder={t('sourcePlaceholder')}
          options={SOURCES.map((s) => ({ value: s, label: t(`sources.${s}`) }))}
        />
        <TextField<Values>
          name="paidOn"
          label={t('paidOn')}
          type="date"
          required
          min={limits?.earliest}
          max={today}
          description={tooEarly ? undefined : from}
        />
        <TextField<Values>
          name="amount"
          label={amountLabel}
          inputMode="decimal"
          autoComplete="off"
          required
          description={
            earlier && owed !== null
              ? t('owedOn', { amount: money(owed, currency) })
              : t('owedToday', { amount: money(owedToday, currency) })
          }
        />
        <TextField<Values>
          name="reference"
          label={t('reference')}
          autoComplete="off"
          required
          placeholder={source === 'BANK_TRANSFER' ? 'FT26330ABCDE' : undefined}
          description={source === 'BANK_TRANSFER' ? t('bankReference') : undefined}
        />
      </FormGrid>
      {aboveOwed ? (
        <Alert tone="danger">
          {t(earlier ? 'aboveOwedThen' : 'aboveOwed', { amount: money(owed, currency) })}
        </Alert>
      ) : null}
      {tooEarly ? (
        <Alert tone="warning">{from}</Alert>
      ) : earlier ? (
        <Alert tone="info">{t('backdated')}</Alert>
      ) : null}
      <div className="space-y-1">
        <Label>{t('receipt')}</Label>
        <FileUpload
          value={files}
          onChange={setFiles}
          accept=".pdf,.jpg,.jpeg,.png"
          maxSizeBytes={MAX_BYTES}
          labels={uploadLabels}
        />
      </div>
      <TextareaField<Values> name="note" label={tf('note')} rows={2} />
      <FormRootError referenceLabel={tc('reference')} />
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="outline" onClick={onDone}>
          {tc('cancel')}
        </Button>
        <SubmitButton disabled={tooEarly || aboveOwed}>{tl('sendForApproval')}</SubmitButton>
      </div>
    </Form>
  );
}
