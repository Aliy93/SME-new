'use client';

import { useLendingAction, useLendingData, useLendingPage, type LendingQuery } from './lending-api';

/** Borrowers and their documents (component → hook → /api/lending/borrowers, /documents). */

const seg = encodeURIComponent;

export const useBorrowers = (query: LendingQuery) =>
  useLendingPage<'GET /lending/borrowers'>('/borrowers', query);

export const useBorrower = (id: string) =>
  useLendingData<'GET /lending/borrowers/{id}'>(`/borrowers/${seg(id)}`);

export const useSetBorrowerStatus = () =>
  useLendingAction<
    'PATCH /lending/borrowers/{id}/status',
    { id: string; status: 'ACTIVE' | 'BLOCKED'; reason?: string }
  >(({ id, status, reason }) => ({
    path: `/borrowers/${seg(id)}/status`,
    method: 'PATCH',
    body: { status, reason: reason || null },
  }));

/** Null: the branch core banking names. */
export const useSetBorrowerBranch = () =>
  useLendingAction<'PUT /lending/borrowers/{id}/branch', { id: string; branchCode: string | null }>(
    ({ id, branchCode }) => ({
      path: `/borrowers/${seg(id)}/branch`,
      method: 'PUT',
      body: { branchCode },
    }),
  );

export const useRequestPhoneChange = () =>
  useLendingAction<
    'POST /lending/borrowers/{id}/phone-change',
    { id: string; newPhoneNumber: string; reason: string }
  >(({ id, ...body }) => ({ path: `/borrowers/${seg(id)}/phone-change`, body }));

export const useBorrowerDocuments = (query: LendingQuery) =>
  useLendingPage<'GET /lending/documents'>('/documents', query);

export const useBorrowerDocument = (id: string) =>
  useLendingData<'GET /lending/documents/{id}'>(`/documents/${seg(id)}`);

export const useDecideBorrowerDocument = () =>
  useLendingAction<
    'POST /lending/documents/{id}/decision',
    { id: string; decision: 'APPROVE' | 'REJECT'; note?: string; expiresOn?: string }
  >(({ id, decision, note, expiresOn }) => ({
    path: `/documents/${seg(id)}/decision`,
    body: { decision, note: note || null, expiresOn: expiresOn || null },
  }));
