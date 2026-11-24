import { Phone, ShieldCheck } from 'lucide-react';
import { formatDateTime, toLocalPhone } from '@/features/lending/lib/format';
import { money } from '@/features/lending/components/money';
import { brandStyle, honeycomb, PLATFORM_BRAND } from '@/features/lending/lib/brand';
import { ProfileActions } from './profile-actions';
import { ProfileDocuments } from './profile-documents';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Profile' };

function initials(name: string | null, phone: string) {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return phone.slice(-2);
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

export default async function ProfilePage(props: LendingPageProps) {
  const { accounts, borrowed, borrower, currency, documentItems, grouped, support } =
    await loadView('app', 'profile', props);
  const count = (status: string) => grouped.find((l) => l.status === status)?._count ?? 0;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">Profile</h1>

      {/* The platform's gold with white text, matching the credit card on the home screen. */}
      <section
        className="brand-surface relative overflow-hidden rounded-2xl p-4 shadow-lg"
        style={brandStyle(PLATFORM_BRAND, { lightText: true })}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={honeycomb('#FFFFFF', 0.22)}
          aria-hidden
        />
        <div className="relative">
          <div className="flex items-center gap-3">
            <span
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-lg font-bold ring-1 ring-white/40"
              style={{ backgroundColor: 'var(--brand-chip)' }}
            >
              {initials(borrower.fullName, borrower.phoneNumber)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-base font-bold">{borrower.fullName ?? 'Borrower'}</p>
              <p className="num flex items-center gap-1.5 text-sm opacity-90">
                <Phone className="h-3.5 w-3.5" />
                {toLocalPhone(borrower.phoneNumber)}
              </p>
              <p className="mt-0.5 text-[11px] opacity-85">
                Member since {formatDateTime(borrower.createdAt)}
              </p>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
            {[
              ['Active', String(count('ACTIVE'))],
              ['Repaid', String(count('PAID_OFF'))],
              ['Borrowed', money(borrowed)],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-xl p-2"
                style={{ backgroundColor: 'var(--brand-chip)' }}
              >
                <dt className="text-[11px] opacity-85">{label}</dt>
                <dd className="num mt-0.5 text-sm font-bold">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-center text-[11px] opacity-85">Amounts in {currency}.</p>
        </div>
      </section>

      <ProfileDocuments items={documentItems} />

      <ProfileActions
        accounts={accounts.map((a) => ({
          accountNumber: a.accountNumber,
          accountName: a.accountName,
        }))}
      />

      <p className="flex items-start gap-2 px-1 text-[11px] text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Your accounts and your name come from the bank. Nobody can borrow in your name without your
        phone.
      </p>

      {support && (
        <p className="text-center text-xs text-muted-foreground">
          Need help? Call{' '}
          <a href={`tel:${support}`} className="font-medium text-primary underline">
            {support}
          </a>
          .
        </p>
      )}
    </div>
  );
}
