import type { Viewport } from 'next';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { readBorrowerToken } from '@/features/lending/api/borrower-cookie';
import { BorrowerShell } from '@/features/lending/borrower/borrower-shell';
import '@/features/lending/borrower/mini/mini-app.css';

/** Phone-first: the page reaches under the notch and home bar (safe-area insets). */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#ffffff',
};

/** The borrower app: only with a borrower session (from the super app), never a staff one. */
export default async function BorrowerLayout({ children }: Readonly<{ children: ReactNode }>) {
  if (!(await readBorrowerToken())) redirect('/connect');
  return <BorrowerShell>{children}</BorrowerShell>;
}
