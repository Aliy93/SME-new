import { Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card } from '@/shared/ui/card';

/** The bank's records are being read: progress, not a refusal. The page asks again by itself. */
export function BankChecking({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <Card role="status" className="flex items-start gap-3 p-4">
      <Loader2
        className="mt-0.5 size-5 shrink-0 animate-spin text-primary-text motion-reduce:animate-none"
        aria-hidden
      />
      <div className="space-y-1">
        <p className="font-semibold">{title}</p>
        <p className="text-sm text-muted-foreground">{children}</p>
      </div>
    </Card>
  );
}
