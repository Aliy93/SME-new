'use client';

import { CloudOff, RefreshCw, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { type CSSProperties, type ReactNode, useId, useRef } from 'react';
import { useFormats } from '@/features/settings/hooks/use-settings';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { formatAmount } from '@/shared/lib/money';
import { LENDING_TONES } from '../../components/shared/lending-status';
import { contrastRatio, LIGHT_TEXT, textOn } from '../../lib/colour';

/**
 * The borrower app's building blocks, in gebeya-new's mini-app look: rounded
 * white cards on a warm background, NIB gold (or the lender's colour) with
 * readable text for the main action, bottom sheets for choices.
 */

const BUTTON_BASE =
  'mini-pressable inline-flex items-center justify-center gap-2 rounded-full font-semibold select-none ' +
  'disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:ring-offset-2 [&_svg]:size-4 [&_svg]:shrink-0';

export const btn = {
  primary: `${BUTTON_BASE} h-12 px-6 text-[15px] bg-gold text-stone-900 shadow-sm hover:bg-gold-dark`,
  dark: `${BUTTON_BASE} h-12 px-6 text-[15px] bg-stone-900 text-white hover:bg-stone-800`,
  outline: `${BUTTON_BASE} h-12 px-6 text-[15px] border border-stone-300 bg-white text-stone-900 hover:bg-stone-50`,
  soft: `${BUTTON_BASE} h-10 px-4 text-sm bg-stone-100 text-stone-900 hover:bg-stone-200`,
  ghost: `${BUTTON_BASE} h-10 px-4 text-sm text-stone-700 hover:bg-stone-100`,
  danger: `${BUTTON_BASE} h-12 px-6 text-[15px] text-red-700 hover:bg-red-50`,
  small: `${BUTTON_BASE} h-10 px-5 text-sm bg-gold text-stone-900 hover:bg-gold-dark`,
  /** A quiet text action inside a card ("Change", "Read"). */
  link: 'mini-pressable shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold text-gold-ink hover:bg-gold-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-deep',
  /** A choice chip (an amount to pick). */
  chip: 'mini-pressable rounded-full px-3 py-1.5 text-xs font-semibold tabular-nums ring-1 ring-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-deep',
};

export const card =
  'rounded-3xl bg-white ring-1 ring-stone-200/70 shadow-[0_1px_2px_rgba(28,25,23,0.04)]';

// ── Lender colours ──────────────────────────────────────────────────────────

export const NIB_GOLD = '#FEB914';
const HEX = /^#[0-9a-fA-F]{6}$/;

/** A lender's colour when it is a usable #RRGGBB, NIB gold otherwise. */
export function brandColor(hex: string | null | undefined): string {
  return hex && HEX.test(hex) ? hex : NIB_GOLD;
}

function scaled(hex: string, factor: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number) => Math.round(((n >> shift) & 255) * factor);
  const value = (channel(16) << 16) | (channel(8) << 8) | channel(0);
  return `#${value.toString(16).padStart(6, '0')}`;
}

/** A lender's colour as text on white: deepened until it reads (WCAG AA, 4.5:1). */
export function inkOf(hex: string | null | undefined): string {
  const base = brandColor(hex);
  let ink = base;
  for (let step = 1; step <= 20 && contrastRatio(ink, LIGHT_TEXT) < 4.5; step++) {
    ink = scaled(base, 1 - step * 0.04);
  }
  return ink;
}

/** A lender's colour, see-through (the tile behind its icon). `alpha` from 0 to 1. */
export function tintOf(hex: string | null | undefined, alpha = 0.14): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
  return `${brandColor(hex)}${a.toString(16).padStart(2, '0')}`;
}

/** A button filled with a lender's colour, with whichever text reads on it. */
export function fillOf(hex: string | null | undefined): CSSProperties {
  const color = brandColor(hex);
  return { backgroundColor: color, color: textOn(color) };
}

/** Whether white text is what reads on the colour (for the lines and veils drawn on it). */
export function isDark(hex: string | null | undefined): boolean {
  return textOn(brandColor(hex)) === LIGHT_TEXT;
}

// ── Money ───────────────────────────────────────────────────────────────────

/**
 * An amount in minor units, the currency set smaller, in the product's money
 * format ("ETB 12,712.50" or "12,712.50 ETB"). For a figure that stands
 * alone; amounts inside a sentence stay plain text (useMoney).
 */
export function Money({
  amount,
  currency,
  className,
}: Readonly<{ amount: number | null | undefined; currency?: string; className?: string }>) {
  const { format } = useFormats();
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return <span className={cn('tabular-nums', className)}>—</span>;
  }
  const code = currency ?? format.currencyCode;
  const figure = formatAmount(amount / 100, format, format.decimals);
  const unit = code ? <span className="text-[0.6em] font-semibold opacity-60">{code}</span> : null;
  return (
    <span className={cn('tabular-nums', className)}>
      {unit && format.currencyPosition === 'before' ? <>{unit} </> : null}
      {figure}
      {unit && format.currencyPosition === 'after' ? <> {unit}</> : null}
    </span>
  );
}

// ── Tones ───────────────────────────────────────────────────────────────────

export type Tone = 'green' | 'amber' | 'blue' | 'red' | 'brand' | 'neutral';

const TONES: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  blue: 'bg-sky-50 text-sky-800 ring-sky-600/15',
  red: 'bg-red-50 text-red-700 ring-red-600/15',
  brand: 'bg-gold-soft text-gold-ink ring-gold-deep/20',
  neutral: 'bg-stone-100 text-stone-700 ring-stone-500/15',
};

const BADGE_TONES: Record<string, Tone> = {
  success: 'green',
  warning: 'amber',
  danger: 'red',
  info: 'blue',
  neutral: 'neutral',
};

/** The tone of a lending status (the console's colour language; a repaid loan reads as good news). */
export function statusTone(status: string): Tone {
  if (status === 'PAID_OFF') return 'green';
  return BADGE_TONES[LENDING_TONES[status] ?? 'neutral'] ?? 'neutral';
}

export function Pill({
  tone = 'neutral',
  children,
  className,
}: Readonly<{ tone?: Tone; children: ReactNode; className?: string }>) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 font-semibold ring-1 ring-inset [&_svg]:size-3',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A round icon on a soft tone, leading a note or a row. */
export function ToneIcon({
  tone = 'neutral',
  children,
  className,
}: Readonly<{ tone?: Tone; children: ReactNode; className?: string }>) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-full ring-1 ring-inset [&_svg]:size-[18px]',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

const NOTICE_TONES: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-900',
  amber: 'bg-amber-50 text-amber-900',
  blue: 'bg-sky-50 text-sky-900',
  red: 'bg-red-50 text-red-900',
  brand: 'bg-gold-soft text-stone-900',
  neutral: 'bg-stone-100 text-stone-800',
};

/** A short message in a soft tinted box (a reason, a warning, a confirmation). */
export function Notice({
  tone = 'amber',
  icon,
  title,
  children,
  action,
  role,
  className,
}: Readonly<{
  tone?: Tone;
  icon?: ReactNode;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  role?: 'status' | 'alert';
  className?: string;
}>) {
  return (
    <div
      role={role}
      className={cn(
        'flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[13px] leading-snug',
        NOTICE_TONES[tone],
        className,
      )}
    >
      {icon ? (
        <span className="mt-px shrink-0 [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn(title ? 'mt-0.5' : undefined)}>{children}</div> : null}
        {action ? <div className="mt-2.5">{action}</div> : null}
      </div>
    </div>
  );
}

// ── Layout pieces ───────────────────────────────────────────────────────────

export function Skeleton({ className }: Readonly<{ className?: string }>) {
  return (
    <div
      className={cn(
        'animate-pulse rounded-xl bg-stone-200/70 motion-reduce:animate-none',
        className,
      )}
      aria-hidden
    />
  );
}

export function EmptyState({
  icon,
  title,
  text,
  action,
  tone = 'brand',
}: Readonly<{
  icon: ReactNode;
  title: string;
  text?: ReactNode;
  action?: ReactNode;
  tone?: Tone;
}>) {
  return (
    <div className="mini-rise flex flex-col items-center px-6 py-14 text-center">
      <span
        aria-hidden
        className={cn(
          'mb-5 flex size-20 items-center justify-center rounded-full ring-1 ring-inset [&_svg]:size-8',
          TONES[tone],
        )}
      >
        {icon}
      </span>
      <h2 className="text-lg font-semibold text-stone-900">{title}</h2>
      {text ? <div className="mt-1.5 max-w-sm text-sm text-stone-600">{text}</div> : null}
      {action ? <div className="mt-6 w-full max-w-xs">{action}</div> : null}
    </div>
  );
}

export function SectionHeading({
  title,
  subtitle,
  action,
  className,
}: Readonly<{ title: ReactNode; subtitle?: ReactNode; action?: ReactNode; className?: string }>) {
  return (
    <div className={cn('mb-3 flex items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        <h2 className="truncate text-[17px] font-bold tracking-tight text-stone-900">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-[13px] text-stone-500">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** A label–value line in a summary. */
export function Row({
  label,
  value,
  strong,
  className,
}: Readonly<{ label: ReactNode; value: ReactNode; strong?: boolean; className?: string }>) {
  return (
    <div
      className={cn(
        'flex items-baseline justify-between gap-4',
        strong ? 'text-base font-bold text-stone-900' : 'text-sm',
        className,
      )}
    >
      <dt className={strong ? undefined : 'text-stone-500'}>{label}</dt>
      <dd className="text-end text-stone-900 tabular-nums">{value}</dd>
    </div>
  );
}

/** The lender card's honeycomb, drawn in the text colour at low opacity. */
export function HexPattern({ className }: Readonly<{ className?: string }>) {
  const id = `hex-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg
      className={cn('pointer-events-none absolute inset-0 size-full', className)}
      aria-hidden
      focusable="false"
    >
      <defs>
        <pattern id={id} patternUnits="userSpaceOnUse" width="40" height="69.28">
          <polygon
            points="20,0 40,17.32 40,51.96 20,69.28 0,51.96 0,17.32"
            stroke="currentColor"
            strokeWidth="1.5"
            fill="none"
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

/**
 * A panel that slides up from the bottom, for choices and confirmations on a
 * phone. `required` hides the close button and keeps it open until the
 * caller closes it.
 */
export function MiniSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  required,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  required?: boolean;
}>) {
  const t = useTranslations('common');
  const content = useRef<HTMLDivElement>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-stone-950/40 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          ref={content}
          tabIndex={-1}
          className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[92dvh] w-full max-w-2xl flex-col rounded-t-[28px] bg-white text-stone-900 shadow-[0_-8px_30px_rgba(28,25,23,0.12)] outline-none duration-300 data-[state=closed]:animate-out data-[state=closed]:slide-out-to-bottom data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom"
          // The sheet itself takes focus (its title is read out), not its first
          // choice: a ring on that would read as an answer picked already.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            content.current?.focus();
          }}
          onInteractOutside={required ? (e) => e.preventDefault() : undefined}
          onEscapeKeyDown={required ? (e) => e.preventDefault() : undefined}
        >
          <div
            className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-stone-300"
            aria-hidden
          />
          <div className="flex shrink-0 items-start gap-3 px-5 pt-3 pb-1">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="text-lg font-bold text-stone-900">
                {title}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description
                className={description ? 'mt-1 text-sm text-stone-600' : 'sr-only'}
              >
                {description ?? title}
              </DialogPrimitive.Description>
            </div>
            {required ? null : (
              <DialogPrimitive.Close
                aria-label={t('close')}
                className="mini-pressable -me-1.5 flex size-9 shrink-0 items-center justify-center rounded-full text-stone-500 hover:bg-stone-100 focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none"
              >
                <X className="size-5" aria-hidden />
              </DialogPrimitive.Close>
            )}
          </div>
          {children ? (
            <div
              className={cn(
                'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3',
                footer ? 'pb-5' : 'pb-[calc(1.25rem+env(safe-area-inset-bottom))]',
              )}
            >
              {children}
            </div>
          ) : (
            <div className="h-3 shrink-0" aria-hidden />
          )}
          {footer ? (
            <div className="shrink-0 border-t border-stone-100 bg-white px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              {footer}
            </div>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** A green check that draws itself: a loan or a payment went through. */
export function SuccessMark({ className }: Readonly<{ className?: string }>) {
  return (
    <span
      className={cn(
        'mini-pop flex size-16 items-center justify-center rounded-full bg-emerald-600 shadow-lg shadow-emerald-600/25',
        className,
      )}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" className="mini-check size-8" fill="none">
        <path
          d="M5 12.5l4.5 4.5L19 7.5"
          stroke="white"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

/** A failed query, in place of the content it would have filled, with a retry. */
export function MiniQueryError({
  error,
  onRetry,
}: Readonly<{ error: unknown; onRetry?: () => void }>) {
  const te = useTranslations('errors');
  const tc = useTranslations('common');
  const { message, correlationId } = describeError(error, te);
  return (
    <EmptyState
      tone="red"
      icon={<CloudOff />}
      title={te('title')}
      text={
        <>
          {message}
          {correlationId ? (
            <span className="mt-2 block font-mono text-[11px] text-stone-500 select-all">
              {tc('reference')}: {correlationId}
            </span>
          ) : null}
        </>
      }
      action={
        onRetry ? (
          <button type="button" className={cn(btn.primary, 'w-full')} onClick={onRetry}>
            <RefreshCw aria-hidden />
            {tc('retry')}
          </button>
        ) : undefined
      }
    />
  );
}
