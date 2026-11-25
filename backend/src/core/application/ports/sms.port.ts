/**
 * The SMS transport: no templates, no database, no logging of message text.
 * Templating and the delivery log sit on top (lending notifications); anything
 * whose body must not be written down (a one-time code) calls this directly.
 */
export interface SmsResult {
  ok: boolean;
  error?: string;
}

export interface SmsGateway {
  readonly configured: boolean;
  /** `recipient` in the stored 251XXXXXXXXX form. A missing provider is a failure. */
  send(recipient: string, body: string, subject?: string | null): Promise<SmsResult>;
}

export const SMS_GATEWAY = Symbol('SmsGateway');
