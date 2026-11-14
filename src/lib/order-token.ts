// Signed links for a buyer without an account: the order page a redirect
// checkout returns to, and the review link sent after delivery.
//
// An order number is short and sequential, so it cannot be the secret. The
// link carries an HMAC of the order number (and its purpose) under the
// session secret; a guessed order number without it opens nothing.
import crypto from 'node:crypto';

const secret = () => process.env.SESSION_SECRET || process.env.ADMIN_SESSION_SECRET || '';

export function orderToken(orderNo: string, purpose = 'order'): string {
  const key = secret();
  if (!key || !orderNo) return '';
  return crypto.createHmac('sha256', key).update(`${purpose}:${orderNo}`).digest('base64url').slice(0, 24);
}

export function checkOrderToken(orderNo: string, token: unknown, purpose = 'order'): boolean {
  const expected = orderToken(orderNo, purpose);
  if (!expected || typeof token !== 'string' || token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}
