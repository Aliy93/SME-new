/**
 * The named demo accounts of the development seed, by the name the demo and
 * the tests call them. Staff sign in with their mobile number: these are
 * made-up numbers in the 0911 000 0xx range. The seed refuses to run against
 * production.
 */
export const DEMO_PHONES = {
  admin: '0911000010',
  useradmin: '0911000011',
  manager: '0911000012',
  auditor: '0911000013',
  jdoe: '0911000001',
  'mfa.demo': '0911000014',
  officer: '0911000015',
  credit: '0911000016',
  finance: '0911000017',
  approver: '0911000018',
} as const;

export type DemoAccount = keyof typeof DEMO_PHONES;

/** The number a demo account signs in with; anything else is taken as a sign-in name already. */
export function demoSignIn(account: string): string {
  return (DEMO_PHONES as Record<string, string>)[account] ?? account;
}
