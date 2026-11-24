import type { SessionUser } from '#modules/lending/domain/types.js';
import { verifyBorrowerSession } from '#modules/lending/infrastructure/borrower-session.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { currentCall } from '../http/call-context.js';

/**
 * What a view's data loading may ask about the page it serves.
 *
 * Views are the data half of the console and borrower pages (see
 * tools/migration/split-pages.mjs). They were written as server components,
 * against `getCurrentUser`, `requireBorrowerPage`, `notFound` and `redirect`;
 * these are the same calls, answered from the lending call context.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each view declares its own input
export type ViewLoader = (input: any) => Promise<Record<string, unknown>>;

/** A view decided the page should go elsewhere (the page redirects). */
export class ViewRedirect extends Error {
  constructor(readonly location: string) {
    super(`Redirect to ${location}`);
    this.name = 'ViewRedirect';
  }
}

/** A view decided the record does not exist (the page shows its 404). */
export class ViewNotFound extends Error {
  constructor() {
    super('Not found');
    this.name = 'ViewNotFound';
  }
}

export function redirect(location: string): never {
  throw new ViewRedirect(location);
}

export function notFound(): never {
  throw new ViewNotFound();
}

/** The staff member viewing the page (the page guard has already admitted them). */
export function getCurrentUser(_options?: { allowRefresh?: boolean }): Promise<SessionUser | null> {
  return Promise.resolve(currentCall()?.staff ?? null);
}

/**
 * The signed-in borrower for a borrower page, or a redirect through /connect.
 * The session handed to the page never carries the super-app token.
 */
export async function requireBorrowerPage() {
  const call = currentCall();
  const verified = await verifyBorrowerSession(call?.borrowerToken);
  if (!verified) {
    redirect(`/connect?next=${encodeURIComponent(call?.pagePath ?? '/home')}`);
  }
  const { session } = verified;
  const borrower = await prisma.borrower.findUnique({ where: { id: session.borrowerId } });
  if (!borrower || borrower.phoneNumber !== session.phone || borrower.status === 'BLOCKED') {
    redirect('/connect');
  }
  return { session: { ...session, superAppToken: '' }, borrower };
}
