import { Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { card, ToneIcon } from './mini/ui';

/** The bank's records are being read: progress, not a refusal. The page asks again by itself. */
export function BankChecking({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <div role="status" className={cn(card, 'mini-rise flex items-start gap-3 p-4')}>
      <ToneIcon tone="blue">
        <Loader2 className="animate-spin motion-reduce:animate-none" />
      </ToneIcon>
      <div className="min-w-0 space-y-0.5 pt-0.5">
        <p className="text-[15px] font-semibold text-stone-900">{title}</p>
        <p className="text-[13px] leading-snug text-stone-600">{children}</p>
      </div>
    </div>
  );
}
