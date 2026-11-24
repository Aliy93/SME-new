/**
 * Human-readable references (LN-000123, AP-000123, RC-0000123, JE-00000123).
 * A rolled-back transaction may leave a gap, as bank references do; nothing
 * uses them for arithmetic and every row also carries its own id.
 */
export type DocumentSequence = 'loan' | 'application' | 'receipt' | 'journal';

export interface DocumentNumbers {
  next(kind: DocumentSequence): Promise<string>;
}

export const DOCUMENT_NUMBERS = Symbol('DocumentNumbers');
