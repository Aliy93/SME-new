/**
 * A stand-in for the super app and its payment gateway, on 127.0.0.1:
 *
 *   GET  /validate   the super app's token check (TOKEN_VALIDATION_API_URL):
 *                    a token this run handed out → { phone }
 *   POST /pay        the gateway's payment initiation (PAYMENT_URL): records
 *                    the transaction, as the real gateway does, and answers
 *                    with a checkout token
 *   POST /sms        the SMS provider (SMS_API_URL): counts the messages, so
 *                    receipts and reminders make their outbound call as in
 *                    production without reaching a phone
 *
 * and the gateway's side of a payment: the signed confirmation, sent several
 * times at once and again after a refusal or a 5xx, as a gateway that
 * retries does. Signatures follow buildSignature() in
 * src/modules/lending/kernel/infrastructure/http-payment-gateway.adapter.ts.
 */
import { createHash, randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

export const GATEWAY = {
  key: 'stress-gateway-key-0123456789abcdef',
  accountNo: '1000000000001',
  companyName: 'NIB',
  callbackUrl: 'http://localhost/api/payment/callback',
};

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

export async function startGateway({ latencyMs = 0 } = {}) {
  const phones = new Map();
  const initiations = new Map();
  let validations = 0;
  let sms = 0;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (latencyMs > 0) await sleep(latencyMs);
    res.setHeader('content-type', 'application/json');
    const bearer = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (req.method === 'GET' && req.url?.startsWith('/validate')) {
      validations += 1;
      const phone = phones.get(bearer);
      res.statusCode = phone ? 200 : 401;
      res.end(JSON.stringify(phone ? { phone } : { message: 'Invalid token' }));
      return;
    }
    if (req.method === 'POST' && req.url?.startsWith('/pay')) {
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        // Answered below.
      }
      if (!phones.has(body.token) || !body.transactionId) {
        res.statusCode = 400;
        res.end(JSON.stringify({ message: 'Unknown token or transaction' }));
        return;
      }
      initiations.set(body.transactionId, {
        amount: String(body.amount),
        transactionTime: String(body.transactionTime),
        accountNo: String(body.accountNo ?? GATEWAY.accountNo),
        token: body.token,
        phone: phones.get(body.token),
      });
      res.end(
        JSON.stringify({
          status: 'Success',
          token: `checkout-${String(body.transactionId).slice(0, 8)}`,
        }),
      );
      return;
    }
    if (req.method === 'POST' && req.url?.startsWith('/sms')) {
      sms += 1;
      res.end(JSON.stringify({ status: 'sent' }));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    validateUrl: `http://127.0.0.1:${port}/validate`,
    payUrl: `http://127.0.0.1:${port}/pay`,
    smsUrl: `http://127.0.0.1:${port}/sms`,
    register: (token, phone) => phones.set(token, phone),
    initiations,
    get validations() {
      return validations;
    },
    get sms() {
      return sms;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The gateway's confirmation of one payment. `fault`: undefined (paid),
 * 'failed' (the gateway reports a failure) or 'mismatch' (it reports another
 * amount — signed, so only the amount check can catch it).
 */
export function callbackBody(transactionId, initiation, fault) {
  const paidAmount =
    fault === 'mismatch' ? (Number(initiation.amount) + 1).toFixed(2) : initiation.amount;
  const base = [
    `accountNo=${initiation.accountNo}`,
    `amount=${paidAmount}`,
    `callBackURL=${GATEWAY.callbackUrl}`,
    `companyName=${GATEWAY.companyName}`,
    `Key=${GATEWAY.key}`,
    `token=${initiation.token}`,
    `transactionId=${transactionId}`,
    `transactionTime=${initiation.transactionTime}`,
  ].join('&');
  return {
    accountNo: initiation.accountNo,
    paidAmount,
    paidByNumber: initiation.phone,
    token: initiation.token,
    transactionId,
    transactionTime: initiation.transactionTime,
    txnRef: transactionId,
    ...(fault === 'failed' ? { status: 'FAILED' } : {}),
    Signature: sha256(base),
  };
}

/**
 * Sends `copies` identical confirmations at once from the gateway's
 * addresses (spread over all of them, as one gateway's traffic is). Each copy
 * is retried while the backend answers 429, 5xx or nothing, backing off from
 * half a second to eight (about 30 s in all), as a gateway that retries does.
 * Resolves to what the backend last answered each copy, and whether any copy
 * was accepted (200).
 */
export async function confirmPayment(api, gateway, transactionId, { copies, fault, ips }) {
  const initiation = gateway.initiations.get(transactionId);
  if (!initiation) throw new Error(`The gateway never saw transaction ${transactionId}.`);
  const body = callbackBody(transactionId, initiation, fault);
  const first = randomInt(0, ips.length);
  const one = async (copy) => {
    for (let attempt = 1; ; attempt += 1) {
      // The backend answers the gateway inside the envelope; the BFF passes
      // `httpStatus` on, so that is the status the gateway sees.
      const reply = await api.call('gateway.callback', 'POST', '/api/v1/lending/payment/callback', {
        body,
        ip: ips[(first + copy * 7 + attempt) % ips.length],
        headers: { 'x-lending-authorization': `Bearer ${initiation.token}` },
        statusOf: (status, envelope) =>
          status === 200 && typeof envelope?.data?.httpStatus === 'number'
            ? envelope.data.httpStatus
            : status,
      });
      const retry = reply.effective === 0 || reply.effective === 429 || reply.effective >= 500;
      if (!retry || attempt >= 6) {
        return { status: reply.effective, message: reply.data?.message ?? null, attempts: attempt };
      }
      await sleep(Math.min(8_000, 500 * 2 ** (attempt - 1)) * (0.75 + Math.random() / 2));
    }
  };
  const answers = await Promise.all(Array.from({ length: copies }, (_, copy) => one(copy)));
  return { answers, accepted: answers.some((a) => a.status === 200) };
}
