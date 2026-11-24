import { displayPhone } from '../../lib/format';

/** A borrower in a table cell: name over phone number. */
export function BorrowerCell({
  borrower,
}: Readonly<{ borrower: { fullName: string | null; phoneNumber: string } }>) {
  return (
    <div className="min-w-0">
      <p className="truncate">{borrower.fullName ?? '—'}</p>
      <p className="text-xs text-muted-foreground">{displayPhone(borrower.phoneNumber)}</p>
    </div>
  );
}
