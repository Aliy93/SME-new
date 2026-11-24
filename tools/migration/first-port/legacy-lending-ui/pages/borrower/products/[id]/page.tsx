import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import type { parsePenaltyRules } from '@/features/lending/lib/lending/terms';
import { alpha, brandStyle, honeycomb } from '@/features/lending/lib/brand';
import { ProviderIcon } from '@/features/lending/components/provider-icon';
import { money } from '@/features/lending/components/money';
import { ApplyFlow } from './apply-flow';
import { CalendarDays, Coins, Percent, ShieldCheck } from 'lucide-react';
import { brandTokens } from '@/features/lending/lib/brand';

const FACT_ICONS = { CalendarDays, Coins, Percent, ShieldCheck };
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Apply' };

function describePenalty(rule: ReturnType<typeof parsePenaltyRules>[number]) {
  const range = rule.toDay ? `days ${rule.fromDay}–${rule.toDay}` : `from day ${rule.fromDay}`;
  const amount =
    rule.type === 'FIXED'
      ? `${Number(rule.value).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
      : `${Number(rule.value)}% of the overdue ${rule.type === 'PERCENT_PRINCIPAL' ? 'amount' : 'amount and unpaid penalty'}`;
  return `${amount} ${rule.frequency === 'ONCE' ? 'once' : 'per day'} (${range} late)`;
}

export default async function ProductPage(props: LendingPageProps) {
  const {
    card,
    currency,
    facts: factsData,
    penalties,
    product,
  } = await loadView('app', 'products/:id', props);
  const facts = (
    factsData as { icon: keyof typeof FACT_ICONS; label: string; value: string }[]
  ).map((f) => ({ ...f, icon: FACT_ICONS[f.icon] }));
  const { foreground } = brandTokens(card.providerColor, { lightText: true });
  return (
    <div className="space-y-4">
      <Link
        href={`/home?lender=${card.providerId}`}
        className="inline-flex items-center text-sm text-muted-foreground"
      >
        <ChevronLeft className="h-4 w-4" /> Back
      </Link>

      <header
        className="brand-surface relative overflow-hidden rounded-2xl p-4 shadow-lg"
        style={brandStyle(card.providerColor, { lightText: true })}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={honeycomb(foreground, 0.22)}
          aria-hidden
        />
        <div className="relative">
          <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide opacity-85">
            <ProviderIcon icon={card.providerIcon} className="h-3.5 w-3.5" />
            {card.providerName}
          </p>
          <h1 className="mt-0.5 text-xl font-bold tracking-tight">{card.name}</h1>
          <p className="num mt-2 text-sm opacity-90">
            {currency} {money(card.minAmount)} – {money(card.maxAmount)}
          </p>
          {card.description && <p className="mt-2 text-sm opacity-90">{card.description}</p>}
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-2">
        {facts.map(({ icon: Icon, label, value }) => (
          <div key={label} className="rounded-xl border border-border bg-surface p-3">
            <dt className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Icon className="h-3.5 w-3.5" style={{ color: card.providerColor }} />
              {label}
            </dt>
            <dd className="mt-0.5 text-sm font-semibold">{value}</dd>
          </div>
        ))}
      </dl>

      {penalties.length > 0 && (
        <section
          className="rounded-xl border p-3 text-xs"
          style={{
            borderColor: alpha(card.providerColor, 0.3),
            backgroundColor: alpha(card.providerColor, 0.07),
          }}
        >
          <h2 className="text-sm font-semibold">If you pay late</h2>
          <ul className="mt-1 list-inside list-disc text-muted-foreground">
            {penalties.map((rule, i) => (
              <li key={i}>{describePenalty(rule)}</li>
            ))}
          </ul>
        </section>
      )}

      <ApplyFlow
        productId={product.id}
        currency={currency}
        requiresReview={product.requiresReview}
        colorHex={card.providerColor}
      />
    </div>
  );
}
