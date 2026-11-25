'use client';

import { AlertTriangle, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { cn } from '@/shared/lib/cn';
import { Alert } from '@/shared/ui/feedback';
import type { ApprovalRequest } from '../types';

type Presentation = NonNullable<ApprovalRequest['presentation']>;
type Row = Presentation['rows'][number];
type Value = NonNullable<Row['after']>;

/** One side of a change, drawn by its kind (text, long text, colour, icon, list, table). */
function ValueView({ value, empty }: Readonly<{ value: Value | null; empty: string }>) {
  if (!value) return <span className="text-muted-foreground">{empty}</span>;
  switch (value.type) {
    case 'text':
      return (
        <span
          className={cn(value.mono && 'font-mono text-xs', value.muted && 'text-muted-foreground')}
        >
          {value.text}
        </span>
      );
    case 'file':
      // A file of this application (the backend names an /api/ address); anything else stays text.
      return value.href.startsWith('/api/') ? (
        <a
          href={value.href}
          className="text-primary-text underline-offset-2 hover:underline"
          download
        >
          {value.text}
        </a>
      ) : (
        <span>{value.text}</span>
      );
    case 'long':
      return <p className="whitespace-pre-wrap text-xs">{value.text}</p>;
    case 'color':
      return (
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block size-3.5 rounded-item border border-border"
            style={{ backgroundColor: value.hex }}
            aria-hidden
          />
          <span className="font-mono text-xs">{value.hex}</span>
        </span>
      );
    case 'icon':
      return value.icon.startsWith('data:') ? (
        // eslint-disable-next-line @next/next/no-img-element -- an inline data: URI, not a remote image
        <img src={value.icon} alt="" className="size-5 object-contain" />
      ) : (
        <span className="font-mono text-xs" style={{ color: value.color }}>
          {value.icon}
        </span>
      );
    case 'list':
      return value.items.length ? (
        <ul className="list-disc ps-4 text-xs">
          {value.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : (
        <span className="text-muted-foreground">{empty}</span>
      );
    case 'table':
      return (
        <table className="text-xs">
          <thead>
            <tr>
              {value.columns.map((c) => (
                <th key={c} className="pe-3 text-start font-medium text-muted-foreground">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {value.rows.map((cells, i) => (
              <tr key={i}>
                {cells.map((cell, j) => (
                  <td key={j} className="pe-3 tabular">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
  }
}

/**
 * What the change does, as the feature that owns it describes it for a
 * checker: a sentence, its impact, and labelled before/after rows — compared
 * with the record as it is now when it has moved since the request.
 */
export function ApprovalPresentationView({
  presentation: p,
}: Readonly<{ presentation: Presentation }>) {
  const t = useTranslations('approvals.presentation');
  const hasBefore = p.rows.some((row) => row.before !== null);
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold">{p.sentence}</p>
      {p.subject ? (
        <p className="text-xs text-muted-foreground">
          {p.subject.label}:{' '}
          {p.subject.href ? (
            <Link href={p.subject.href} className="text-primary-text hover:underline">
              {p.subject.name}
            </Link>
          ) : (
            p.subject.name
          )}
        </p>
      ) : null}
      {p.drifted ? (
        <Alert tone="warning" title={t('drifted')}>
          {t('driftedHelp')}
        </Alert>
      ) : null}
      {p.impact.length ? (
        <ul className="space-y-1 rounded-surface border border-warning/40 bg-warning-soft/40 p-3 text-sm">
          {p.impact.map((line) => (
            <li key={line} className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      {p.rows.length ? (
        <div className="overflow-x-auto rounded-surface border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-muted text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{t('field')}</th>
                {hasBefore ? (
                  <th className="px-3 py-2 text-start font-medium">
                    {p.comparedWith === 'NOW' ? t('now') : t('before')}
                  </th>
                ) : null}
                {hasBefore ? <th aria-hidden className="w-4" /> : null}
                <th className="px-3 py-2 text-start font-medium">
                  {hasBefore ? t('after') : t('value')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {p.rows.map((row) => (
                <tr
                  key={row.label}
                  className={cn(row.changed && hasBefore && 'bg-primary-soft/30')}
                >
                  <td className="px-3 py-2 align-top text-xs text-muted-foreground">{row.label}</td>
                  {hasBefore ? (
                    <td className="px-3 py-2 align-top">
                      <ValueView value={row.before} empty={t('empty')} />
                    </td>
                  ) : null}
                  {hasBefore ? (
                    <td className="py-2 align-top text-muted-foreground">
                      {row.changed ? (
                        <ArrowRight className="size-3.5" aria-label={t('changed')} />
                      ) : null}
                    </td>
                  ) : null}
                  <td
                    className={cn(
                      'px-3 py-2 align-top',
                      row.changed && hasBefore && 'font-semibold',
                    )}
                  >
                    <ValueView value={row.after} empty={t('empty')} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {p.reason ? <p className="text-xs text-muted-foreground">{p.reason}</p> : null}
    </div>
  );
}
