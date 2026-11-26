import type { Viewport } from 'next';
import type { ReactNode } from 'react';
import '@/features/lending/borrower/mini/mini-app.css';

/** The borrower app's entry, in the borrower app's look (see the (borrower) layout). */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#ffffff',
};

export default function ConnectLayout({ children }: Readonly<{ children: ReactNode }>) {
  return children;
}
