/**
 * The super-app payment gateway: wallet repayments. We sign the payment
 * request with the merchant key; the gateway signs its callback with the same
 * key. The callback signature is the only part of a callback a borrower cannot
 * produce (the bearer token it carries is an ordinary customer token).
 */
export interface GatewayConfig {
  accountNo: string;
  companyName: string;
  callbackUrl: string;
  paymentUrl: string;
  key: string;
}

export interface CallbackSignatureResult {
  valid: boolean;
  matched: string | null;
}

export interface PaymentGateway {
  /** Where a provider's repayments land: its own collection account, else the platform-wide one. */
  collectionAccountFor(providerAccountNo?: string | null): string | null;
  /** The gateway settings for a provider's collection account, or what is missing. */
  configFor(collectionAccountNo?: string | null): {
    config: GatewayConfig | null;
    missing: string[];
  };
  /**
   * Unset means strict: a callback whose signature does not verify is refused.
   * Off only while confirming the signature format against a live gateway.
   */
  readonly strictCallbacks: boolean;
  /** yyyyMMddHHmmss in the business timezone, the format the gateway signs. */
  timestamp(now?: Date): string;
  /** Asks the gateway to charge a borrower's wallet; returns the token the webview needs. */
  initiate(input: {
    config: GatewayConfig;
    transactionId: string;
    transactionTime: string;
    amount: string;
    superAppToken: string;
  }): Promise<{ paymentToken: string }>;
  /** Recomputes an inbound callback's signature against every plausible arrangement. */
  verifyCallback(
    body: Record<string, unknown>,
    config: GatewayConfig,
    context?: { transactionId?: string | null; transactionTime?: string | null },
  ): CallbackSignatureResult;
}

export const PAYMENT_GATEWAY = Symbol('PaymentGateway');
