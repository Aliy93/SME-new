import type { ApiClient, ApiReply } from './api.js';

/** A borrower-app call bound to a borrower session (see the lending specs). */
export type BorrowerCall = <T>(method: string, path: string, body?: unknown) => Promise<ApiReply<T>>;

interface DocumentItem {
  typeId: string;
  kind: string;
  requiresExpiry: boolean;
  providerName: string | null;
  satisfied: boolean;
  pending: unknown;
}

const PDF = Buffer.from('%PDF-1.4\n% e2e document\n%%EOF\n').toString('base64');

/**
 * Gives the borrower every bank document the shared test database happens to
 * ask for (other runs, or the demo data, may have left bank document types
 * behind) and has bank staff approve them — so a spec's own product decides
 * whether the borrower may apply. `documentsPath` is the borrower-app route.
 */
export async function satisfyBankDocuments(
  borrower: BorrowerCall,
  bankStaff: ApiClient,
  documentsPath = '/api/v1/lending/app/documents',
): Promise<number> {
  const list = await borrower<DocumentItem[]>('GET', documentsPath);
  let approved = 0;
  for (const item of list.body.data ?? []) {
    if (item.providerName !== null || item.satisfied) continue;
    const sent = await borrower<{ id: string }>('POST', documentsPath, {
      documentTypeId: item.typeId,
      ...(item.kind === 'TEXT' ? { value: '0012345678' } : { file: { name: 'scan.pdf', content: PDF } }),
      ...(item.requiresExpiry ? { expiresOn: '2099-12-31' } : {}),
    });
    if (sent.status !== 200) throw new Error(`Bank document not accepted: ${JSON.stringify(sent.body)}`);
    const decision = await bankStaff.post(`/api/v1/lending/documents/${sent.body.data.id}/decision`, {
      decision: 'APPROVE',
    });
    if (decision.status !== 200) throw new Error(`Bank document not approved: ${JSON.stringify(decision.body)}`);
    approved += 1;
  }
  return approved;
}
